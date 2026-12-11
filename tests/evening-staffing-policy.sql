-- Run in a transaction and roll back. All changes are for an isolated test date.
do $test$
declare
  store bigint;
  actor uuid;
  first_day date;
  counts jsonb := '{"lead":1,"trainer":0,"support":2,"trainee":0}';
  workshop jsonb := '{"lead":0,"trainer":1,"support":0,"trainee":2}';
  rule jsonb;
  actual record;
  before_days jsonb;
  other_store bigint;
begin
  select m.store_id,m.user_id into strict store,actor from public.store_memberships m
    where m.active and m.role in ('owner','admin','manager') and exists
    (select 1 from public.business_periods b where b.store_id=m.store_id and b.name='夜営業' and b.active)
    limit 1;
  select min(id) into other_store from public.stores where id<>store;
  first_day := greatest((now() at time zone 'Asia/Tokyo')::date+365,
    coalesce((select max(effective_on)+14 from public.evening_staffing_rules where store_id=store),current_date),
    coalesce((select max(effective_on)+14 from public.evening_staffing_templates where store_id=store),current_date));
  select jsonb_agg(to_jsonb(w) order by w.work_date) into before_days
    from public.evening_staffing_week_v2(store,first_day-7) w;
  if public.valid_evening_counts('{"lead":1,"trainer":0,"support":0,"trainee":1}')
    or public.valid_evening_counts('{"lead":0,"trainer":0,"support":0,"trainee":0}')
    or public.valid_evening_counts('{"lead":1,"support":-1,"trainee":0,"trainer":1}')
    or public.valid_evening_counts('{"lead":"1","support":2,"trainee":0,"trainer":1}')
    or public.valid_evening_counts('{"lead":1}') then raise exception 'invalid counts accepted'; end if;
  rule:=jsonb_build_object('action','evening_template','mode','solo','date',first_day,'counts',counts,'revision',0);
  perform public.save_evening_staffing(store,actor,rule);
  begin
    perform public.save_evening_staffing(store,actor,rule);
    raise exception 'stale write accepted';
  exception when others then
    if sqlerrm not like '別の端末%' then raise; end if;
  end;
  if other_store is not null and exists(select 1 from public.evening_staffing_templates
    where store_id=other_store and effective_on=first_day and role_counts=counts) then raise exception 'store leak'; end if;
  rule:=jsonb_build_object('action','evening_rule','date',first_day,'mode','solo','scope','weekday',
    'starts','18:00','ends','22:00','revision',0);
  perform public.save_evening_staffing(store,actor,rule);
  select * into actual from public.evening_staffing_week_v2(store,first_day) limit 1;
  if actual.role_counts<>counts or actual.custom_counts then raise exception 'store policy missing'; end if;
  perform public.save_evening_staffing(store,actor,rule||jsonb_build_object('revision',1,'counts',workshop));
  select * into actual from public.evening_staffing_week_v2(store,first_day+7) limit 1;
  if actual.role_counts<>workshop or not actual.custom_counts then raise exception 'weekday override missing'; end if;
  perform public.save_evening_staffing(store,actor,rule||jsonb_build_object('scope','date','date',first_day+7,'mode','pair'));
  select * into actual from public.evening_staffing_week_v2(store,first_day+7) limit 1;
  if actual.role_counts<>actual.templates->'pair'->'counts' or actual.custom_counts then raise exception 'date precedence'; end if;
  perform public.save_evening_staffing(store,actor,rule||jsonb_build_object('scope','date','date',first_day+7,'mode','inherit','revision',1));
  select * into actual from public.evening_staffing_week_v2(store,first_day+7) limit 1;
  if actual.role_counts<>workshop then raise exception 'restore weekday'; end if;
  if (select jsonb_agg(to_jsonb(w) order by w.work_date) from public.evening_staffing_week_v2(store,first_day-7) w)
     is distinct from before_days then raise exception 'history altered'; end if;
end;
$test$;
