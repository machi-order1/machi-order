-- Store policy versions are effective from a local business date; existing shifts keep their IDs.
create function public.valid_evening_counts(counts jsonb) returns boolean
language plpgsql immutable strict set search_path='' as $$
declare
  slot text;
begin
  if jsonb_typeof(counts)<>'object' or
     counts - array['lead','trainer','support','trainee'] <> '{}'::jsonb then return false; end if;
  foreach slot in array array['lead','trainer','support','trainee'] loop
    if not counts ? slot or jsonb_typeof(counts->slot)<>'number'
       or (counts->>slot) !~ '^(0|[1-9][0-9]{0,3})$' then return false; end if;
  end loop;
  return (counts->>'lead')::int + (counts->>'trainer')::int > 0
    and ((counts->>'trainee')::int = 0 or (counts->>'trainer')::int > 0);
end;
$$;
revoke all on function public.valid_evening_counts(jsonb) from public,anon,authenticated;
grant execute on function public.valid_evening_counts(jsonb) to service_role;

alter table public.evening_staffing_rules add column role_counts jsonb
  check (role_counts is null or (mode in ('solo','training','pair') and public.valid_evening_counts(role_counts)));

create table public.evening_staffing_templates (
  store_id bigint not null references public.stores(id),
  mode text not null check (mode in ('solo','training','pair')),
  effective_on date not null,
  role_counts jsonb not null check (public.valid_evening_counts(role_counts)),
  revision integer not null default 1,
  primary key (store_id, mode, effective_on)
);
alter table public.evening_staffing_templates enable row level security;
revoke all on public.evening_staffing_templates from public, anon, authenticated;
grant select,insert,update on public.evening_staffing_templates to service_role;

create function public.evening_staffing_week_v2(p_store bigint,p_start date)
returns table (work_date date, mode text, starts time, ends time, source text,
  date_revision integer, weekday_revision integer, trading_enabled boolean,
  templates jsonb, role_counts jsonb, custom_counts boolean)
language sql stable security invoker set search_path='' as $$
  select w.*, plans.templates, coalesce(r.role_counts,plans.templates->w.mode->'counts','{}'::jsonb),
         r.role_counts is not null
  from public.evening_staffing_week(p_store,p_start) w
  cross join lateral (
    select jsonb_object_agg(defaults.mode, jsonb_build_object(
      'counts',coalesce(t.role_counts,defaults.counts),
      'revision',case when t.effective_on=w.work_date then t.revision else 0 end)) as templates
    from (values
      ('solo','{"lead":1,"trainer":0,"support":0,"trainee":0}'::jsonb),
      ('training','{"lead":0,"trainer":1,"support":0,"trainee":1}'::jsonb),
      ('pair','{"lead":1,"trainer":0,"support":1,"trainee":0}'::jsonb)
    ) defaults(mode,counts)
    left join lateral (
      select t1.role_counts,t1.effective_on,t1.revision from public.evening_staffing_templates t1
      where t1.store_id=p_store and t1.mode=defaults.mode and t1.effective_on<=w.work_date
      order by t1.effective_on desc limit 1
    ) t on true
  ) plans
  left join lateral (
    select x.role_counts from public.evening_staffing_rules x
    where x.store_id=p_store and x.scope=w.source and (x.effective_on=w.work_date or (
      w.source='weekday' and x.effective_on<w.work_date and extract(isodow from x.effective_on)=extract(isodow from w.work_date)))
    order by x.effective_on desc limit 1
  ) r on true
  order by w.work_date;
$$;
revoke all on function public.evening_staffing_week_v2(bigint,date) from public,anon,authenticated;
grant execute on function public.evening_staffing_week_v2(bigint,date) to service_role;

create or replace function public.save_evening_staffing(p_store bigint,p_actor uuid,p_body jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare
  expected int := (p_body->>'revision')::int;
  target_date date;
  target_staff bigint;
  saved int;
  company bigint;
begin
  select b.company_id into company from public.stores s join public.brands b on b.id=s.brand_id where s.id=p_store;
  if not exists(select 1 from public.store_memberships m join public.stores s on s.id=m.store_id
    join public.brands b on b.id=s.brand_id where m.user_id=p_actor and m.active and b.company_id=company
    and (m.role in ('admin','owner') or (m.role='manager' and m.store_id=p_store))) then
    raise exception '店舗の店長権限が必要です';
  end if;
  if expected is null or expected<0 then raise exception '画面を更新してください'; end if;
  if p_body->>'action' in ('evening_rule','evening_template') then
    if p_body->'counts' is not null and not public.valid_evening_counts(p_body->'counts') then
      raise exception '担当ごとの人数を確認してください。夜は責任者か指導担当が必要で、新人には指導担当が必要です';
    end if;
    target_date := (p_body->>'date')::date;
    if target_date is null or target_date<(now() at time zone 'Asia/Tokyo')::date then raise exception '本日以降を選んでください'; end if;
    if p_body->>'action'='evening_template' then
      if p_body->'counts' is null then raise exception '担当ごとの人数を入力してください'; end if;
      if expected=0 then
        insert into public.evening_staffing_templates(store_id,mode,effective_on,role_counts)
        values(p_store,p_body->>'mode',target_date,p_body->'counts')
        on conflict do nothing returning revision into saved;
      else
        update public.evening_staffing_templates set role_counts=p_body->'counts',revision=revision+1
        where store_id=p_store and mode=p_body->>'mode' and effective_on=target_date and revision=expected
        returning revision into saved;
      end if;
    elsif expected=0 then
      insert into public.evening_staffing_rules(store_id,effective_on,scope,mode,starts,ends,role_counts)
      values(p_store,target_date,p_body->>'scope',p_body->>'mode',(p_body->>'starts')::time,(p_body->>'ends')::time,p_body->'counts')
      on conflict do nothing returning revision into saved;
    else
      update public.evening_staffing_rules set mode=p_body->>'mode', starts=(p_body->>'starts')::time,
        ends=(p_body->>'ends')::time, role_counts=p_body->'counts', revision=revision+1 where store_id=p_store and effective_on=target_date
        and scope=p_body->>'scope' and revision=expected returning revision into saved;
    end if;
  elsif p_body->>'action'='evening_skill' then
    target_staff := (p_body->>'staff_id')::bigint;
    perform 1 from public.staff_store_assignments a join public.staff_roster r on r.id=a.staff_id
      where a.staff_id=target_staff and a.store_id=p_store and a.active and r.active and r.company_id=company for share of a,r;
    if not found then raise exception '在籍スタッフを選んでください'; end if;
    if expected=0 then
      insert into public.evening_staff_skills(store_id,staff_id,skill) values(p_store,target_staff,p_body->>'skill')
      on conflict do nothing returning revision into saved;
    else
      update public.evening_staff_skills set skill=p_body->>'skill',revision=revision+1
        where store_id=p_store and staff_id=target_staff and revision=expected returning revision into saved;
    end if;
  else raise exception '操作を確認してください';
  end if;
  if saved is null then raise exception '別の端末で更新されました。最新の内容を確認してください'; end if;
  insert into public.audit_logs(company_id,store_id,user_id,action,entity_type,entity_id,details)
  values(company,p_store,p_actor,p_body->>'action','evening_staffing',coalesce(target_date::text,target_staff::text),
    jsonb_build_object('scope',p_body->>'scope','mode',p_body->>'mode','starts',p_body->>'starts','ends',p_body->>'ends','skill',p_body->>'skill','revision',saved,'counts',p_body->'counts'));
end;
$$;
create or replace function public.assign_evening_shift(p_store bigint,p_actor uuid,p_body jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  target_date date := (p_body->>'shift_date')::date;
  staff bigint := (p_body->>'staff_id')::bigint;
  assigned_role text := p_body->>'evening_role';
  level text;
  day_plan record;
begin
  if target_date is null or target_date<(now() at time zone 'Asia/Tokyo')::date then raise exception '本日以降を選んでください'; end if;
  select * into day_plan from public.evening_staffing_week_v2(p_store,target_date) limit 1;
  select coalesce(k.skill, case when c.allowed then 'solo' else 'unset' end) into level
    from public.staff_roster r join public.staff_store_assignments a on a.staff_id=r.id and a.store_id=p_store and a.active
    left join public.evening_staff_skills k on k.store_id=p_store and k.staff_id=r.id
    left join public.staff_shift_capabilities c on c.store_id=p_store and c.user_id=r.auth_user_id and c.capability_code='night_solo'
    where r.id=staff and r.active for share of r,a;
  if not coalesce(case
    when assigned_role in ('ワンオペ担当','責任者') then (day_plan.role_counts->>'lead')::int>0 and level in ('solo','trainer')
    when assigned_role='指導担当' then (day_plan.role_counts->>'trainer')::int>0 and level='trainer'
    when assigned_role='新人' then (day_plan.role_counts->>'trainee')::int>0 and level='trainee'
    when assigned_role='通常スタッフ' then (day_plan.role_counts->>'support')::int>0 and level in ('support','solo','trainer')
    else false end,false)
  then raise exception '最新の夜の体制とスタッフの担当資格を確認してください'; end if;
  if (p_body->>'scheduled_start')::time >= day_plan.ends or (p_body->>'scheduled_end')::time <= day_plan.starts
  then raise exception '夜の勤務枠に重なる時刻を選んでください'; end if;
  return public.manage_roster_shift(p_actor,p_body || jsonb_build_object('action','shift_create','store_id',p_store,'note','夜シフト・'||assigned_role));
end;
$$;
