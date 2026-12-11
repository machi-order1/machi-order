-- Recurring rules take effect on this weekday from effective_on onwards.
-- A date exception has priority over the recurring rule; inherit releases it.
create table public.evening_staffing_rules (
  store_id bigint not null references public.stores(id),
  effective_on date not null,
  scope text not null check (scope in ('date','weekday')),
  mode text not null check (mode in ('solo','training','pair','closed','inherit')),
  starts time not null,
  ends time not null check (ends > starts),
  revision integer not null default 1,
  primary key (store_id, effective_on, scope)
);
create table public.evening_staff_skills (
  store_id bigint not null,
  staff_id bigint not null,
  skill text not null check (skill in ('trainee','support','solo','trainer','unset')),
  revision integer not null default 1,
  primary key (store_id, staff_id),
  foreign key (staff_id, store_id) references public.staff_store_assignments(staff_id,store_id)
);
alter table public.evening_staffing_rules enable row level security;
alter table public.evening_staff_skills enable row level security;
revoke all on public.evening_staffing_rules, public.evening_staff_skills from public,anon,authenticated;
grant select, insert, update on public.evening_staffing_rules, public.evening_staff_skills to service_role;

create function public.evening_staffing_week(p_store bigint, p_start date)
returns table (work_date date, mode text, starts time, ends time, source text,
  date_revision integer, weekday_revision integer, trading_enabled boolean)
language sql stable security invoker set search_path='' as $$
  with days as (select p_start + i as d from generate_series(0,6) i),
  trading as (select exists(select 1 from public.business_periods
    where store_id=p_store and name='夜営業' and active) as enabled)
  select days.d, coalesce(chosen.mode,case when trading.enabled then 'solo' else 'closed' end),
    coalesce(chosen.starts,base.start_time,time '18:00'),coalesce(chosen.ends,base.end_time,time '22:00'),
    coalesce(chosen.scope,'default'),coalesce(dx.revision,0),coalesce(wx.revision,0),trading.enabled
  from days cross join trading
  left join public.evening_staffing_rules dx on dx.store_id=p_store and dx.effective_on=d and dx.scope='date'
  left join public.evening_staffing_rules wx on wx.store_id=p_store and wx.effective_on=d and wx.scope='weekday'
  left join lateral (select r.* from public.evening_staffing_rules r where r.store_id=p_store
    and r.effective_on<=d and extract(isodow from r.effective_on)=extract(isodow from d)
    and r.scope='weekday' order by r.effective_on desc limit 1) recurring on true
  left join lateral (select dx.mode,dx.starts,dx.ends,dx.scope where dx.mode<>'inherit'
    union all select recurring.mode,recurring.starts,recurring.ends,recurring.scope
    where (dx.mode is null or dx.mode='inherit') and recurring.mode<>'inherit') chosen on true
  left join lateral (select r.start_time,r.end_time from public.shift_requirements r
    where r.store_id=p_store and r.day_of_week=extract(dow from d) and r.required_skill_code='night_solo'
    and r.active order by r.start_time limit 1) base on true
  order by days.d;
$$;

create function public.save_evening_staffing(p_store bigint,p_actor uuid,p_body jsonb)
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
  if p_body->>'action'='evening_rule' then
    target_date := (p_body->>'date')::date;
    if target_date is null or target_date<(now() at time zone 'Asia/Tokyo')::date then raise exception '本日以降を選んでください'; end if;
    if expected=0 then
      insert into public.evening_staffing_rules(store_id,effective_on,scope,mode,starts,ends)
      values(p_store,target_date,p_body->>'scope',p_body->>'mode',(p_body->>'starts')::time,(p_body->>'ends')::time)
      on conflict do nothing returning revision into saved;
    else
      update public.evening_staffing_rules set mode=p_body->>'mode', starts=(p_body->>'starts')::time,
        ends=(p_body->>'ends')::time, revision=revision+1 where store_id=p_store and effective_on=target_date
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
    jsonb_build_object('scope',p_body->>'scope','mode',p_body->>'mode','starts',p_body->>'starts','ends',p_body->>'ends','skill',p_body->>'skill','revision',saved));
end;
$$;
revoke all on function public.evening_staffing_week(bigint,date),public.save_evening_staffing(bigint,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.evening_staffing_week(bigint,date),public.save_evening_staffing(bigint,uuid,jsonb) to service_role;

-- Re-use the standard shift writer and overlap check in the same transaction.
create function public.assign_evening_shift(p_store bigint,p_actor uuid,p_body jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  target_date date := (p_body->>'shift_date')::date;
  staff bigint := (p_body->>'staff_id')::bigint;
  assigned_role text := p_body->>'evening_role';
  level text;
  day_plan record;
begin
  if target_date is null or target_date<(now() at time zone 'Asia/Tokyo')::date then raise exception '本日以降を選んでください'; end if;
  select * into day_plan from public.evening_staffing_week(p_store,target_date) limit 1;
  select coalesce(k.skill, case when c.allowed then 'solo' else 'unset' end) into level
    from public.staff_roster r join public.staff_store_assignments a on a.staff_id=r.id and a.store_id=p_store and a.active
    left join public.evening_staff_skills k on k.store_id=p_store and k.staff_id=r.id
    left join public.staff_shift_capabilities c on c.store_id=p_store and c.user_id=r.auth_user_id and c.capability_code='night_solo'
    where r.id=staff and r.active for share of r,a;
  if not coalesce(case
    when day_plan.mode='solo' and assigned_role='ワンオペ担当' then level in ('solo','trainer')
    when day_plan.mode='training' and assigned_role='指導担当' then level='trainer'
    when day_plan.mode='training' and assigned_role='新人' then level='trainee'
    when day_plan.mode='pair' and assigned_role='責任者' then level in ('solo','trainer')
    when day_plan.mode='pair' and assigned_role='通常スタッフ' then level in ('support','solo','trainer')
    else false end,false)
  then raise exception '最新の夜の体制とスタッフの担当資格を確認してください'; end if;
  if (p_body->>'scheduled_start')::time >= day_plan.ends or (p_body->>'scheduled_end')::time <= day_plan.starts
  then raise exception '夜の勤務枠に重なる時刻を選んでください'; end if;
  return public.manage_roster_shift(p_actor,p_body || jsonb_build_object('action','shift_create','store_id',p_store,'note','夜シフト・'||assigned_role));
end;
$$;
revoke all on function public.assign_evening_shift(bigint,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.assign_evening_shift(bigint,uuid,jsonb) to service_role;
