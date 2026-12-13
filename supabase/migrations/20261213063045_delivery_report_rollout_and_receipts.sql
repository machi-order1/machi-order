-- Availability in the daily report is independent of tablet order acceptance.
create table public.delivery_report_routes (
  store_id bigint not null references public.stores(id),
  channel text not null check (channel in ('uber_eats','rocket_now')),
  available_from date,
  auto_from date,
  camel_store text,
  camel_medium text,
  primary key (store_id,channel),
  unique(camel_store,camel_medium),
  check (auto_from is null or (available_from is not null and auto_from>=available_from
    and coalesce(length(trim(camel_store)),0)>0 and coalesce(length(trim(camel_medium)),0)>0))
);
alter table public.delivery_report_routes enable row level security;
revoke all on public.delivery_report_routes from public,anon,authenticated;
insert into public.delivery_report_routes(store_id,channel,available_from)
values (1,'rocket_now','-infinity'),(1,'uber_eats',null),
       (2,'rocket_now','-infinity'),(2,'uber_eats','-infinity');

create table public.delivery_report_orders (
  store_id bigint not null references public.stores(id), channel text, order_ref uuid not null,
  ordered_at timestamptz not null,
  business_date date generated always as ((ordered_at at time zone 'Asia/Tokyo')::date) stored,
  last_event timestamptz not null,
  cancelled boolean not null,
  item_sales bigint not null check(item_sales between 0 and 1000000000),
  primary key (store_id,order_ref),
  check (cancelled or channel is not null),
  foreign key (store_id,channel) references public.delivery_report_routes(store_id,channel)
);
alter table public.delivery_report_orders enable row level security;
revoke all on public.delivery_report_orders from public,anon,authenticated;
grant select on public.delivery_report_routes to service_role;
grant select,insert,update on public.delivery_report_orders to service_role;
create index delivery_report_orders_store_date on public.delivery_report_orders(store_id,business_date);

-- The provider adapter verifies the signature and fetches the order before calling this.
create function public.record_delivery_report_order(p_store_ref text,p_medium text,p_order_ref uuid,
  p_ordered_at timestamptz,p_event_at timestamptz,p_cancelled boolean,p_item_sales bigint)
returns text language plpgsql security invoker set search_path='' as $$
declare route public.delivery_report_routes%rowtype;
begin
  if p_cancelled then
    -- The signed cancellation contains the store and order IDs even when order details
    -- cannot be retrieved. A cancellation arriving first also blocks a delayed finish.
    insert into public.delivery_report_orders as o(store_id,channel,order_ref,ordered_at,last_event,cancelled,item_sales)
    select distinct r.store_id,null,p_order_ref,p_event_at,p_event_at,true,0 from public.delivery_report_routes r
      where r.camel_store=p_store_ref and r.auto_from<=(p_event_at at time zone 'Asia/Tokyo')::date
    on conflict(store_id,order_ref) do update set cancelled=true,item_sales=0,last_event=greatest(o.last_event,excluded.last_event)
      where not o.cancelled;
    return 'received';
  end if;
  select * into route from public.delivery_report_routes where camel_store=p_store_ref and camel_medium=p_medium;
  if not found or route.auto_from is null
     or (p_ordered_at at time zone 'Asia/Tokyo')::date < route.auto_from then return 'inactive'; end if;
  insert into public.delivery_report_orders as o(store_id,channel,order_ref,ordered_at,last_event,cancelled,item_sales)
  values(route.store_id,route.channel,p_order_ref,p_ordered_at,p_event_at,false,p_item_sales)
  on conflict(store_id,order_ref) do update
     set last_event=excluded.last_event,item_sales=excluded.item_sales
   where not o.cancelled and o.channel=excluded.channel and excluded.last_event>o.last_event;
  return 'received';
end $$;
revoke all on function public.record_delivery_report_order(text,text,uuid,timestamptz,timestamptz,boolean,bigint)
  from public,anon,authenticated;
grant execute on function public.record_delivery_report_order(text,text,uuid,timestamptz,timestamptz,boolean,bigint) to service_role;

alter table public.period_sales_reports drop constraint period_sales_reports_check1,
  add constraint period_sales_store_slot check (store_id=1 or (store_id=2 and period<>'idle'));

-- Switch at a business-day boundary. This keeps already reported manual totals intact.
create function public.guard_delivery_cutover() returns trigger language plpgsql set search_path='' as $$
begin
  if old.auto_from is not null and old.auto_from <= (now() at time zone 'Asia/Tokyo')::date and
    (new.auto_from,new.camel_store,new.camel_medium) is distinct from (old.auto_from,old.camel_store,old.camel_medium)
  then raise exception '開始済みの連携を変更するには過去分の照合が必要です'; end if;
  if new.auto_from is distinct from old.auto_from and new.auto_from <= (now() at time zone 'Asia/Tokyo')::date then
    raise exception '自動連携は翌営業日以降から設定してください'; end if;
  return new;
end $$;
create trigger guard_delivery_cutover before update on public.delivery_report_routes
for each row execute function public.guard_delivery_cutover();
revoke all on function public.guard_delivery_cutover() from public,anon,authenticated;

create or replace function public.period_paid_orders(p_store bigint,p_from date,p_to date)
returns table(business_date date,period text,cash bigint,paypay bigint,takeout bigint,uber bigint,rocket bigint,paid_count bigint)
language sql stable set search_path = '' as $$
  with hours as (
    select min(start_time) filter(where name like '%夜%') as dinner_start
    from public.business_periods where store_id=p_store
  ), paid as (
    select o.business_date,
      case when bp.name like '%昼%' then 'lunch'
           when bp.name like '%夜%' then 'dinner'
           when p_store=1 and bp.name like '%アイドル%' then 'idle'
           when (o.ordered_at at time zone 'Asia/Tokyo')::time >= coalesce(h.dinner_start,time '18:00') then 'dinner'
           when p_store=1 and (o.ordered_at at time zone 'Asia/Tokyo')::time >= time '15:00' then 'idle'
           else 'lunch' end as slot,
      o.order_channel_code as channel,o.payment_method as method,
      greatest(0,o.total-coalesce((
        select sum(r.amount) from public.refunds r
        where r.store_id=o.store_id and r.order_id=o.id and r.status='completed'
          and (exists (select 1 from public.payment_transactions t where t.id=r.payment_transaction_id
                 and t.store_id=o.store_id and t.order_id=o.id and t.status='completed')
               or (r.payment_transaction_id is null and r.created_at>=o.paid_at))
      ),0)) as amount
    from public.orders o cross join hours h
    left join public.business_periods bp on bp.id=o.business_period_id and bp.store_id=o.store_id
    where o.store_id=p_store and o.business_date between p_from and p_to
      and o.payment_status='paid' and o.status<>'cancelled' and o.voided_at is null
      and ((o.order_channel_code in ('dine_in','takeout') and o.payment_method in ('cash','paypay'))
           or exists(select 1 from public.delivery_report_routes r where r.store_id=p_store
             and r.channel=o.order_channel_code and r.available_from<=o.business_date
             and (r.auto_from is null or r.auto_from>o.business_date)))
    union all
    select d.business_date,
      case when (d.ordered_at at time zone 'Asia/Tokyo')::time >= coalesce(h.dinner_start,time '18:00') then 'dinner'
           when p_store=1 and (d.ordered_at at time zone 'Asia/Tokyo')::time >= time '15:00' then 'idle'
           else 'lunch' end,
      d.channel,null,d.item_sales
    from public.delivery_report_orders d
    join public.delivery_report_routes r on r.store_id=d.store_id and r.channel=d.channel cross join hours h
    where d.store_id=p_store and d.business_date between p_from and p_to
      and r.auto_from<=d.business_date and not d.cancelled
  )
  select business_date,slot,
    coalesce(sum(amount) filter(where channel in ('dine_in','takeout') and method='cash'),0)::bigint,
    coalesce(sum(amount) filter(where channel in ('dine_in','takeout') and method='paypay'),0)::bigint,
    coalesce(sum(amount) filter(where channel='takeout'),0)::bigint,
    coalesce(sum(amount) filter(where channel='uber_eats'),0)::bigint,
    coalesce(sum(amount) filter(where channel='rocket_now'),0)::bigint,count(*)
  from paid group by business_date,slot
$$;

create or replace function public.read_period_sales(p_store bigint,p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not exists (select 1 from public.store_memberships where user_id=auth.uid() and store_id=p_store
    and active and role in ('owner','admin','manager','staff')) then
    raise exception 'この店舗の日計表を開く権限がありません' using errcode='42501';
  end if;
  if p_from is null or p_to is null or p_to-p_from not between 0 and 30 then
    raise exception '営業日の範囲を確認してください';
  end if;
  return (with pos as materialized (select * from public.period_paid_orders(p_store,p_from,p_to)),
    reports as (
      select r.business_date,r.period,(to_jsonb(r)-'recorded_by') ||
        case when r.pos_extras is null then '{}'::jsonb else a.amounts || jsonb_build_object(
          'total',(a.amounts->>'cash')::bigint+(a.amounts->>'paypay')::bigint+
                  (a.amounts->>'uber')::bigint+(a.amounts->>'rocket')::bigint+coalesce(r.ticket_amount,0),
          'difference',r.envelope-(a.amounts->>'cash')::bigint) end as report
      from public.period_sales_reports r left join pos using(business_date,period)
      cross join lateral (select public.period_combined_amounts(r.pos_extras,to_jsonb(pos)) as amounts) a
      where r.store_id=p_store and r.business_date between p_from and p_to
    )
    select jsonb_build_object(
      'delivery', (select jsonb_object_agg(channel,jsonb_build_object(
          'available',coalesce(available_from<=p_to,false),'automatic',coalesce(auto_from<=p_from,false)))
        from public.delivery_report_routes where store_id=p_store),
      'reporter',(select display_name from public.staff_profiles where user_id=auth.uid() and active),
      'reports',coalesce((select jsonb_agg(report order by business_date,period) from reports),'[]'::jsonb),
      'pos',coalesce((select jsonb_agg(to_jsonb(pos) order by business_date,period) from pos),'[]'::jsonb)
    ));
end $fn$;


create or replace function public.save_period_sales(p_store bigint,p_day date,p_period text,p_revision integer,p_entry jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  actor uuid := auth.uid();
  actor_role text;
  auto_mode boolean := coalesce((p_entry->>'pos_auto')::boolean,false);
  extras jsonb;
  pos jsonb;
  saved public.period_sales_reports%rowtype;
  prior public.period_sales_reports%rowtype;
begin
  select role into actor_role from public.store_memberships where user_id=actor and store_id=p_store and active;
  if actor_role is null or actor_role not in ('owner','admin','manager','staff') then
    raise exception 'この店舗の日計表を変更する権限がありません' using errcode='42501';
  end if;
  if p_day is null or p_day>(now() at time zone 'Asia/Tokyo')::date or p_revision is null or p_revision<0 then
    raise exception '営業日または版を確認してください';
  end if;
  select * into prior from public.period_sales_reports
    where store_id=p_store and business_date=p_day and period=p_period for update;
  if found then
    if prior.revision<>p_revision then raise exception '別の報告が保存されています。読み直してください'; end if;
    if actor_role='staff' and prior.recorded_by<>actor then
      raise exception 'この報告は記入者または店長が訂正できます' using errcode='42501';
    end if;
  elsif p_revision<>0 then
    raise exception '報告が見つかりません。読み直してください';
  end if;

  if prior.revision is not null and auto_mode <> (prior.pos_extras is not null) then
    raise exception '報告の集計方式が異なります。日計表を開き直してください';
  end if;
  if exists(select 1 from public.delivery_report_routes r where r.store_id=p_store
    and coalesce((p_entry->>(case r.channel when 'uber_eats' then 'uber' else 'rocket' end))::bigint,0)<>0
    and (r.available_from is null or r.available_from>p_day or r.auto_from<=p_day)) then
    raise exception '準備中または自動集計中の配達売上は手入力できません';
  end if;
  if not auto_mode and exists(select 1 from public.delivery_report_routes where store_id=p_store and auto_from<=p_day) then
    raise exception '配達連携が始まっています。日計表を開き直してください';
  end if;
  if auto_mode then
    select jsonb_object_agg(f,(p_entry->>f)::bigint) into extras
      from unnest(array['cash','paypay','takeout','uber','rocket']) as f;
    if exists (select 1 from jsonb_each_text(extras)
               where value is null or value::bigint not between 0 and 2000000000)
       or (extras->>'takeout')::bigint > (extras->>'cash')::bigint + (extras->>'paypay')::bigint then
      raise exception 'レジ未登録分の売上とテイクアウト内数を確認してください';
    end if;
    select to_jsonb(p) into pos from public.period_paid_orders(p_store,p_day,p_day) p where p.period=p_period;
    p_entry := p_entry || public.period_combined_amounts(extras,pos);
  end if;

  insert into public.period_sales_reports(store_id,business_date,period,reporter,guests,cash,paypay,takeout,uber,rocket,envelope,note,recorded_by,
    ticket_amount,ticket_cases,ticket_bowls,pos_extras)
    values(p_store,p_day,p_period,trim(p_entry->>'reporter'),(p_entry->>'guests')::integer,
      (p_entry->>'cash')::bigint,(p_entry->>'paypay')::bigint,(p_entry->>'takeout')::bigint,
      (p_entry->>'uber')::bigint,(p_entry->>'rocket')::bigint,(p_entry->>'envelope')::bigint,
      coalesce(trim(p_entry->>'note'),''),actor,
      case when p_entry ? 'ticket_amount' then (p_entry->>'ticket_amount')::bigint else prior.ticket_amount end,
      case when p_entry ? 'ticket_cases' then (p_entry->>'ticket_cases')::integer else prior.ticket_cases end,
      case when p_entry ? 'ticket_bowls' then (p_entry->>'ticket_bowls')::integer else prior.ticket_bowls end,extras)
  on conflict (store_id,business_date,period) do update set
    reporter=excluded.reporter,guests=excluded.guests,cash=excluded.cash,paypay=excluded.paypay,
    takeout=excluded.takeout,uber=excluded.uber,rocket=excluded.rocket,envelope=excluded.envelope,
    ticket_amount=excluded.ticket_amount,ticket_cases=excluded.ticket_cases,ticket_bowls=excluded.ticket_bowls,
    pos_extras=excluded.pos_extras,note=excluded.note,updated_at=clock_timestamp(),revision=prior.revision+1
    where public.period_sales_reports.revision=p_revision
  returning * into saved;
  if not found then raise exception '別の報告が保存されています。読み直してください'; end if;
  insert into public.audit_logs(store_id,user_id,action,entity_type,entity_id,details)
    values(p_store,actor,'period_sales_saved','period_sales_report',p_day::text||'/'||p_period,
      jsonb_build_object('previous',case when prior.revision is not null then to_jsonb(prior) end,'report',to_jsonb(saved)));
  return to_jsonb(saved)-'recorded_by';
end $fn$;
