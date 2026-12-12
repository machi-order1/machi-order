-- Quantities in the December worksheet are historical. Only its catalogue is seeded.
alter table public.inventory_items add column forecast_basis text not null default 'recipe'
  check (forecast_basis in ('recipe','servings'));
with seed(name,unit,grp,kind,seq) as (values
  ('茹で卵（殻付き）','個','冷蔵庫仕込み在庫','prepared',1029),
  ('高菜（カット済・炒め前）','容器','冷蔵庫仕込み在庫','prepared',1039),
  ('ごはん（炊飯セット）','合','メイン食材在庫','raw',4059),
  ('冷凍餃子（ストッカー）','袋','冷凍食材在庫','frozen',3031),
  ('枝豆（ストッカー）','袋','冷凍食材在庫','frozen',3051),
  ('売上伝票','束','備品','supply',7501),('領収書','冊','備品','supply',7502))
insert into public.inventory_items(company_id,name,unit,inventory_group,item_type,sort_order,inventory_class)
select c.id,s.name,s.unit,s.grp,s.kind,s.seq,case s.kind when 'supply' then 'supplies' when 'prepared' then 'prepared_food' else 'food' end
from public.companies c cross join seed s where c.name='株式会社MACHI'
on conflict (company_id,(lower(name))) do nothing;

update public.inventory_items i set check_frequency='as_needed'
from public.companies c where c.id=i.company_id and c.name='株式会社MACHI'
and i.name in ('食器用洗剤','ラップ','売上伝票','領収書');

update public.inventory_items i set forecast_basis='servings'
from public.companies c where c.id=i.company_id and c.name='株式会社MACHI'
and i.name in ('青ネギ（カット済）','桜えび');

create table public.inventory_serving_products (
  inventory_item_id bigint references public.inventory_items(id) not null,
  product_id bigint references public.products(id) not null,
  primary key(inventory_item_id,product_id)
);
insert into public.inventory_serving_products
select i.id,p.id from public.inventory_items i join public.brands b on b.company_id=i.company_id
join public.companies c on c.id=i.company_id join public.products p on p.brand_id=b.id
where c.name='株式会社MACHI' and i.name='青ネギ（カット済）' and p.active and p.name like '%油そば%';

create table public.inventory_count_reviews (
  id bigint generated always as identity primary key,
  store_id bigint not null references public.stores(id), inventory_item_id bigint not null references public.inventory_items(id),
  count_id bigint not null references public.inventory_counts(id),
  request_id uuid, recorded_at timestamptz not null, business_date date not null, count_session text not null,
  actual numeric not null, expected numeric, unit text not null, anchor_id bigint references public.inventory_counts(id),
  observed_usage numeric, servings numeric, learned boolean not null, note text, recorded_by uuid not null,
  unique(store_id,request_id)
);
create index inventory_review_item_time on public.inventory_count_reviews(store_id,inventory_item_id,recorded_at desc);
create index inventory_review_latest on public.inventory_count_reviews(count_id,id desc);
create table public.inventory_supply_flags (
  store_id bigint not null references public.stores(id), inventory_item_id bigint not null references public.inventory_items(id),
  level text not null check (level in ('low','out')), reported_at timestamptz not null default now(),reported_by uuid not null,
  primary key(store_id,inventory_item_id)
);
alter table public.inventory_count_reviews enable row level security;
alter table public.inventory_supply_flags enable row level security;
alter table public.inventory_serving_products enable row level security;
revoke all on public.inventory_count_reviews,public.inventory_supply_flags,public.inventory_serving_products from public,anon,authenticated;
grant select,insert,update,delete on public.inventory_count_reviews,public.inventory_supply_flags,public.inventory_serving_products to service_role;

-- Always select the last revision before checking its eligibility for learning.
create view public.inventory_learning_samples with (security_invoker=true) as
select r.* from public.inventory_count_reviews r
where r.learned and not exists (select 1 from public.inventory_count_reviews later where later.count_id=r.count_id and later.id>r.id);
revoke all on public.inventory_learning_samples from public,anon,authenticated;
grant select on public.inventory_learning_samples to service_role;

create function public.inventory_forecast_window(p_store bigint,p_item bigint,p_end timestamptz,p_skip bigint default null,p_servings numeric default null)
returns table(anchor_id bigint,anchor_at timestamptz,book numeric,expected numeric,servings numeric,rate numeric,can_learn boolean,source text)
language sql stable set search_path='' as $$
with item as (select * from public.inventory_items where id=p_item),
anchor as (select c.* from public.inventory_counts c where c.store_id=p_store and c.inventory_item_id=p_item and c.counted_at<=p_end
  and c.id is distinct from p_skip order by c.counted_at desc,c.id desc limit 1),
moves as (select coalesce(sum(quantity),0) as qty, count(*) as n,
  coalesce(bool_or(movement_type='usage'),false) as used,coalesce(bool_or(movement_type='adjustment'),false) as adjusted
  from public.inventory_movements where store_id=p_store and inventory_item_id=p_item and occurred_at<=p_end
  and occurred_at>coalesce((select counted_at from anchor),'-infinity'::timestamptz)),
mapped as (select product_id from public.inventory_serving_products where inventory_item_id=p_item),
sold as (select oi.product_id,oi.quantity,oi.id from anchor a join public.orders o on o.store_id=p_store and o.served_at>a.counted_at and o.served_at<=p_end
  and o.served_at is not null and o.voided_at is null and o.status not in ('cancelled','voided')
  join public.order_items oi on oi.order_id=o.id),
sales as (select coalesce(sum(s.quantity) filter(where s.product_id in (select product_id from mapped)),0) bowls,
  coalesce(sum(s.quantity*r.quantity),0) consumed,
  coalesce(bool_or(not exists(select 1 from public.product_recipe_components any_r where any_r.product_id=s.product_id)
     or exists(select 1 from public.order_item_options x where x.order_item_id=s.id)),false) incomplete
  from sold s left join public.product_recipe_components r on r.product_id=s.product_id and r.inventory_item_id=p_item),
history as (select sum(h.observed_usage)/nullif(sum(h.servings),0) as rate from public.inventory_learning_samples h
  where h.store_id=p_store and h.inventory_item_id=p_item and h.recorded_at >= p_end-interval '28 days'
    and h.recorded_at<=p_end and h.count_id is distinct from p_skip and h.unit=(select unit from item)),
basis as (select a.id,a.counted_at,case when a.id is not null or m.n>0 then coalesce(a.quantity,0)+m.qty end as book,
  case when p_servings is not null then p_servings when exists(select 1 from mapped) then s.bowls end as bowls,
  h.rate,s.consumed,i.forecast_basis='servings' as flexible,
  case when i.check_frequency='as_needed' then 'supply' when a.id is null then 'no_count'
    when m.used then 'usage_recorded' when i.forecast_basis='servings' and h.rate is null then 'calibrating'
    when i.forecast_basis='servings' and p_servings is null and not exists(select 1 from mapped) then 'manual_sales'
    when i.forecast_basis='recipe' and (not exists(select 1 from public.product_recipe_components r where r.inventory_item_id=p_item) or s.incomplete)
      then 'missing_recipe' else 'ready' end as status,
  a.id is not null and i.forecast_basis='servings' and not m.used and not m.adjusted as can_learn
  from item i cross join moves m cross join history h cross join sales s left join anchor a on true)
select id,counted_at,book,case when status='ready' then book-case when flexible then rate*bowls else consumed end end,
  bowls,rate,can_learn,status from basis
$$;

create function public.record_inventory_review(p_store bigint,p_item bigint,p_day date,p_session text,p_actual numeric,
  p_user uuid,p_request uuid,p_servings numeric,p_learn boolean,p_note text)
returns jsonb language plpgsql set search_path='' as $$
declare prior public.inventory_counts%rowtype; existing public.inventory_count_reviews%rowtype;
  target_id bigint; checked_at timestamptz; f record; item_unit text; eligible boolean;
begin
  if p_actual is null or p_actual<0 or p_session not in ('opening','midday','night') or p_servings<0 or trunc(p_servings)<>p_servings then
    raise exception '数量または棚卸タイミングを確認してください'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_store::text||'/inventory/'||p_item::text,0));
  select * into existing from public.inventory_count_reviews where store_id=p_store and request_id=p_request;
  if found then return to_jsonb(existing); end if;
  select i.unit into strict item_unit from public.inventory_items i join public.brands b on b.company_id=i.company_id
    join public.stores s on s.brand_id=b.id where s.id=p_store and i.id=p_item and i.active;
  select * into prior from public.inventory_counts where store_id=p_store and inventory_item_id=p_item order by counted_at desc,id desc limit 1;
  select id into target_id from public.inventory_counts where store_id=p_store and inventory_item_id=p_item and business_date=p_day and count_session=p_session;
  if (target_id is not null and target_id<>prior.id) or p_day<prior.business_date then raise exception 'より新しい棚卸があります。最新の棚卸を確認してください'; end if;
  checked_at:=clock_timestamp();
  select * into f from public.inventory_forecast_window(p_store,p_item,checked_at,target_id,p_servings);
  eligible:=p_learn and f.can_learn and coalesce(f.servings,0)>0 and f.book>=p_actual;
  if p_learn and not coalesce(eligible,false) then raise exception '実績に使うには前回の棚卸、正の販売数、入出庫確認が必要です。確認を外すと棚卸だけ保存できます'; end if;
  insert into public.inventory_counts(store_id,inventory_item_id,business_date,count_session,quantity,counted_by,counted_at)
  values(p_store,p_item,p_day,p_session,p_actual,p_user,checked_at)
  on conflict(store_id,inventory_item_id,business_date,count_session) do update set quantity=excluded.quantity,counted_by=excluded.counted_by,counted_at=excluded.counted_at
  returning id into target_id;
  insert into public.inventory_count_reviews(store_id,inventory_item_id,count_id,request_id,recorded_at,business_date,count_session,actual,expected,unit,anchor_id,observed_usage,servings,learned,note,recorded_by)
  values(p_store,p_item,target_id,p_request,checked_at,p_day,p_session,p_actual,f.expected,item_unit,f.anchor_id,
    case when f.anchor_id is not null then f.book-p_actual end,f.servings,eligible,nullif(left(p_note,240),''),p_user)
  returning * into existing;
  return to_jsonb(existing);
end $$;
revoke all on function public.inventory_forecast_window(bigint,bigint,timestamptz,bigint,numeric),public.record_inventory_review(bigint,bigint,date,text,numeric,uuid,uuid,numeric,boolean,text) from public,anon,authenticated;
grant execute on function public.inventory_forecast_window(bigint,bigint,timestamptz,bigint,numeric),public.record_inventory_review(bigint,bigint,date,text,numeric,uuid,uuid,numeric,boolean,text) to service_role;

insert into public.inventory_serving_products
select i.id,p.id from public.inventory_items i join public.brands b on b.company_id=i.company_id
join public.companies c on c.id=i.company_id join public.products p on p.brand_id=b.id
where c.name='株式会社MACHI' and i.name='桜えび' and p.active and p.name like '%えび塩油そば%';
alter table public.inventory_items add column forecast_note text;
update public.inventory_items i set forecast_note=case i.name
 when '桜えび' then 'えび塩油そば系に大さじ1杯。袋単位で棚卸。'
 else '油そば全種の杯数で換算。チャーシュー丼・水餃子の薬味も消費実績に含む。' end
from public.companies c where c.id=i.company_id and c.name='株式会社MACHI' and i.name in ('青ネギ（カット済）','桜えび');

create function public.inventory_store_forecasts(p_store bigint)
returns table(item_id bigint,anchor_at timestamptz,book numeric,expected numeric,servings numeric,rate numeric,source text)
language sql stable set search_path='' as $$
select i.id,w.anchor_at,w.book,w.expected,w.servings,w.rate,w.source
from public.stores s join public.brands b on b.id=s.brand_id join public.inventory_items i on i.company_id=b.company_id
cross join lateral public.inventory_forecast_window(s.id,i.id,now()) w where s.id=p_store and i.active
$$;

create function public.inventory_weekly_learning(p_store bigint)
returns table(item_id bigint,week_of date,used numeric,servings numeric,rate numeric,samples bigint)
language sql stable set search_path='' as $$
select inventory_item_id,date_trunc('week',business_date)::date,sum(observed_usage),sum(servings),sum(observed_usage)/nullif(sum(servings),0),count(*)
from public.inventory_learning_samples h where store_id=p_store and business_date>=current_date-56
and h.unit=(select i.unit from public.inventory_items i where i.id=h.inventory_item_id)
group by 1,2 order by 2 desc,1
$$;

create function public.inventory_flag_supply(p_store bigint,p_item bigint,p_level text,p_user uuid,p_seen timestamptz)
returns void language plpgsql set search_path='' as $$
begin
 if not exists(select 1 from public.inventory_items i join public.brands b on b.company_id=i.company_id
   join public.stores s on s.brand_id=b.id where s.id=p_store and i.id=p_item and i.active and (i.check_frequency='as_needed' or p_level='done'))
   then raise exception 'この備品の設定を確認してください'; end if;
 if p_level='done' then
   delete from public.inventory_supply_flags where store_id=p_store and inventory_item_id=p_item and reported_at=p_seen;
   if not found and exists(select 1 from public.inventory_supply_flags where store_id=p_store and inventory_item_id=p_item)
     then raise exception '新しい報告があります。再読み込みしてください'; end if;
 elsif p_level in ('low','out') then
   insert into public.inventory_supply_flags(store_id,inventory_item_id,level,reported_by)
     values(p_store,p_item,p_level,p_user)
     on conflict(store_id,inventory_item_id) do update set level=case when inventory_supply_flags.level='out' then 'out' else excluded.level end,
       reported_at=clock_timestamp(),reported_by=excluded.reported_by;
 else raise exception '報告内容を確認してください'; end if;
end $$;
revoke all on function public.inventory_store_forecasts(bigint),public.inventory_weekly_learning(bigint),public.inventory_flag_supply(bigint,bigint,text,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.inventory_store_forecasts(bigint),public.inventory_weekly_learning(bigint),public.inventory_flag_supply(bigint,bigint,text,uuid,timestamptz) to service_role;
