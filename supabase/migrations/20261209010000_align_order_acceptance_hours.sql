-- Business periods are order acceptance windows. The stores close at 15:00,
-- but the last order is at 14:30. Keep inactive night periods for history.
alter table public.business_periods
  add column if not exists active boolean not null default true;

update public.business_periods
set start_time = '11:30'::time, end_time = '14:30'::time
where store_id in (select id from public.stores where name in ('長浜店', '白木原店')) and name = '昼営業';

update public.business_periods
set active = false
where store_id in (select id from public.stores where name in ('長浜店', '白木原店')) and name = '夜営業';

-- Preserve the existing pricing/option logic in the order function and add
-- the active-period check at its single period lookup.
do $migration$
declare
  definition text;
  needle text := 'bp.store_id=v_store.id and';
begin
  definition := pg_get_functiondef('public.place_customer_order(uuid,jsonb)'::regprocedure);
  if md5(definition) <> 'a2fb25857ab9976e549b114c3ca126c1' then
    raise exception 'place_customer_order changed since this migration was prepared';
  end if;
  if (length(definition) - length(replace(definition, needle, ''))) <> length(needle) then
    raise exception 'Expected exactly one business period lookup';
  end if;
  execute replace(definition, needle, 'bp.store_id=v_store.id and bp.active=true and');
end;
$migration$;
