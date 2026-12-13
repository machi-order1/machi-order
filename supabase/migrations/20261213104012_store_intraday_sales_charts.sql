-- Aggregate only the store's on-premise order records; never expose order or visit identifiers.
create function app_private.store_intraday_sales(p_store bigint, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.store_memberships m where m.store_id = p_store
      and m.user_id = (select auth.uid()) and m.active and m.role in ('owner','manager','admin','viewer')) then
    raise exception 'この店舗の売上チャートを開く権限がありません' using errcode='42501';
  end if;
  if p_from is null or p_to is null or p_to - p_from not between 0 and 30 then
    raise exception '対象期間は31日以内で指定してください' using errcode='22023';
  end if;

  return (with eligible as materialized (
    select o.id, o.check_group_id, o.business_date, o.ordered_at, o.payment_status,
      o.total, o.paid_at,
      extract(hour from o.ordered_at at time zone 'Asia/Tokyo')::int * 2
        + floor(extract(minute from o.ordered_at at time zone 'Asia/Tokyo') / 30)::int as slot
    from public.orders o where o.store_id = p_store and o.business_date between p_from and p_to
      and o.order_channel_code = 'dine_in' and o.voided_at is null
      and o.status <> 'cancelled' and o.payment_status <> 'void'
  ), visit_groups as (
    select distinct check_group_id from eligible where check_group_id is not null
  ), first_visits as (
    select first_order.id, g.guest_count
    from visit_groups v join public.check_groups g on g.store_id = p_store and g.id = v.check_group_id
    cross join lateral (
      select o.id from public.orders o where o.check_group_id = v.check_group_id and o.store_id = p_store
        and o.order_channel_code = 'dine_in' and o.voided_at is null
        and o.status <> 'cancelled' and o.payment_status <> 'void'
      order by o.ordered_at, o.id limit 1
    ) first_order
  ), buckets as (
    select e.business_date as day, e.slot, count(*) as orders,
      count(*) filter (where e.payment_status='unpaid') as unpaid,
      count(*) filter (where e.check_group_id is null) as ungrouped,
      count(v.id) as parties, coalesce(sum(v.guest_count),0) as guests,
      sum(case when e.payment_status = 'paid' then greatest(0, e.total - coalesce((
        select sum(r.amount) from public.refunds r
        where r.order_id = e.id and r.store_id = p_store and r.status = 'completed'
          and ((r.payment_transaction_id is null and r.created_at >= e.paid_at) or exists (
            select 1 from public.payment_transactions t where t.id = r.payment_transaction_id
              and t.store_id = p_store and t.order_id = e.id and t.status = 'completed'
          ))
      ),0)) else 0 end) as sales
    from eligible e left join first_visits v on v.id = e.id
    group by e.business_date, e.slot
  ) select jsonb_build_object('rows', coalesce(jsonb_agg(to_jsonb(b) order by b.day,b.slot),'[]'::jsonb))
    from buckets b);
end;
$$;
revoke all on function app_private.store_intraday_sales(bigint,date,date) from public, anon, authenticated;
grant execute on function app_private.store_intraday_sales(bigint,date,date) to authenticated;

create function public.read_store_intraday_sales(p_store bigint, p_from date, p_to date)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select app_private.store_intraday_sales(p_store,p_from,p_to)
$$;
revoke all on function public.read_store_intraday_sales(bigint,date,date) from public, anon, authenticated;
grant execute on function public.read_store_intraday_sales(bigint,date,date) to authenticated;
