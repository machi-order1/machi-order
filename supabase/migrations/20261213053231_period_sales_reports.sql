create table public.period_sales_reports (
  store_id bigint not null references public.stores(id),
  business_date date not null,
  period text not null check (period in ('lunch','idle','dinner')),
  reporter text not null check (length(trim(reporter)) between 1 and 60),
  guests integer check (guests between 0 and 100000),
  cash bigint not null check (cash between 0 and 1000000000),
  paypay bigint not null check (paypay between 0 and 1000000000),
  takeout bigint not null check (takeout between 0 and cash + paypay),
  uber bigint not null check (uber between 0 and 1000000000),
  rocket bigint not null check (rocket between 0 and 1000000000),
  envelope bigint not null check (envelope between 0 and 1000000000),
  total bigint generated always as (cash + paypay + uber + rocket) stored,
  difference bigint generated always as (envelope - cash) stored,
  note text not null default '' check (length(note) <= 500),
  recorded_by uuid not null,
  revision integer not null default 1,
  updated_at timestamptz not null default now(),
  primary key (store_id,business_date,period),
  check ((store_id=1 and uber=0) or (store_id=2 and period<>'idle'))
);
alter table public.period_sales_reports enable row level security;
revoke all on public.period_sales_reports from public, anon, authenticated;
-- Access through the two store-scoped functions. The actor is obtained from the session.
create function public.read_period_sales(p_store bigint,p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
begin
  if not exists (select 1 from public.store_memberships where user_id=auth.uid() and store_id=p_store
    and active and role in ('owner','admin','manager','staff')) then
    raise exception 'この店舗の日計表を開く権限がありません' using errcode='42501';
  end if;
  if p_from is null or p_to is null or p_to-p_from not between 0 and 30 then
    raise exception '営業日の範囲を確認してください';
  end if;
  return jsonb_build_object(
    'reporter', (select display_name from public.staff_profiles where user_id=auth.uid() and active),
    'reports', (select coalesce(jsonb_agg(to_jsonb(r)-'recorded_by' order by business_date,period),'[]'::jsonb)
      from public.period_sales_reports r where store_id=p_store and business_date between p_from and p_to)
  );
end $fn$;

create function public.save_period_sales(p_store bigint,p_day date,p_period text,p_revision integer,p_entry jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  actor uuid := auth.uid();
  actor_role text;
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

  insert into public.period_sales_reports(store_id,business_date,period,reporter,guests,cash,paypay,takeout,uber,rocket,envelope,note,recorded_by)
    values(p_store,p_day,p_period,trim(p_entry->>'reporter'),(p_entry->>'guests')::integer,
      (p_entry->>'cash')::bigint,(p_entry->>'paypay')::bigint,(p_entry->>'takeout')::bigint,
      (p_entry->>'uber')::bigint,(p_entry->>'rocket')::bigint,(p_entry->>'envelope')::bigint,
      coalesce(trim(p_entry->>'note'),''),actor)
  on conflict (store_id,business_date,period) do update set
    reporter=excluded.reporter,guests=excluded.guests,cash=excluded.cash,paypay=excluded.paypay,
    takeout=excluded.takeout,uber=excluded.uber,rocket=excluded.rocket,envelope=excluded.envelope,
    note=excluded.note,updated_at=clock_timestamp(),revision=prior.revision+1
    where public.period_sales_reports.revision=p_revision
  returning * into saved;
  if not found then raise exception '別の報告が保存されています。読み直してください'; end if;
  insert into public.audit_logs(store_id,user_id,action,entity_type,entity_id,details)
    values(p_store,actor,'period_sales_saved','period_sales_report',p_day::text||'/'||p_period,
      jsonb_build_object('previous',case when prior.revision is not null then to_jsonb(prior) end,'report',to_jsonb(saved)));
  return to_jsonb(saved)-'recorded_by';
end $fn$;
revoke all on function public.read_period_sales(bigint,date,date), public.save_period_sales(bigint,date,text,integer,jsonb) from public, anon, authenticated;
grant execute on function public.read_period_sales(bigint,date,date), public.save_period_sales(bigint,date,text,integer,jsonb) to authenticated;
