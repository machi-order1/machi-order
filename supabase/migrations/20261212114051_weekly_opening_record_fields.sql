create or replace function public.assign_weekly_openings(p_store bigint,p_actor uuid,p_staff bigint,p_slots jsonb)
returns integer language plpgsql security invoker set search_path='' as $$
declare
  company bigint; member_skill text; s record; run jsonb; runs jsonb := '[]';
  prior_day date; first_day date; prior_end time; seen integer; required integer;
  covered integer; has_trainee boolean; has_trainer boolean; shift_body jsonb;
begin
  select b.company_id into company from public.stores t join public.brands b on b.id=t.brand_id where t.id=p_store;
  if not exists(select 1 from public.store_memberships m join public.stores t on t.id=m.store_id
    join public.brands b on b.id=t.brand_id where m.user_id=p_actor and m.active and b.company_id=company
    and (m.role in ('owner','admin') or (m.role='manager' and m.store_id=p_store))) then
    raise exception 'この店舗の店長権限が必要です'; end if;
  if jsonb_typeof(p_slots) is distinct from 'array' then raise exception '募集枠を選んでください'; end if;
  if jsonb_array_length(p_slots) not between 1 and 512 then raise exception '表示中の週の募集枠を選んでください'; end if;
  select coalesce(k.skill,'unset') into member_skill from public.staff_roster r
    join public.staff_store_assignments a on a.staff_id=r.id and a.store_id=p_store and a.active
    left join public.evening_staff_skills k on k.store_id=p_store and k.staff_id=r.id
    where r.id=p_staff and r.active and r.company_id=company for update of r;
  if not found then raise exception 'この店舗の在籍スタッフを選んでください'; end if;

  for s in select (item->>'date')::date as work_date, (item->>'start')::time as starts_at,
      (item->>'end')::time as ends_at, item->>'period' as period, item->>'role' as role,
      (item->>'occupied')::integer as occupied from jsonb_array_elements(p_slots) as selected(item)
      order by work_date,starts_at,ends_at loop
    if s.work_date is null or not isfinite(s.work_date) or s.starts_at is null or s.ends_at is null or s.starts_at>=s.ends_at
       or s.period is null or s.period not in ('lunch','evening') or s.role is null or s.occupied is null then
       raise exception '選んだ募集枠を確認してください'; end if;
    first_day := coalesce(first_day,s.work_date);
    if s.work_date-first_day>6 or (prior_day=s.work_date and s.starts_at<prior_end) then raise exception '同じ週の重ならない枠を選んでください'; end if;
    if prior_day is distinct from s.work_date then
      -- Serialize competing assignments from this board in chronological order.
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('weekly-openings:'||p_store),s.work_date-date '2000-01-01');
      if exists(select 1 from public.staff_store_payslips where staff_id=p_staff and store_id=p_store
            and pay_month=date_trunc('month',s.work_date)::date) then raise exception '給与明細を発行済みの月です'; end if;
    end if;
    select count(*) into seen from public.work_shifts w where w.store_id=p_store and w.shift_date=s.work_date
      and w.status in ('working','scheduled','completed') and w.scheduled_start<s.ends_at and w.scheduled_end>s.starts_at;
    if seen<>s.occupied then raise exception 'ほかの配置が入りました。最新の表を読み込んでください'; end if;
    if s.period='lunch' then
      if s.role not in ('スタッフ','指導担当') or (s.role='指導担当' and member_skill<>'trainer') then
        raise exception 'この枠には指導担当が必要です'; end if;
      with rules as (
        select start_time,end_time,required_skill_code,required_staff,0 priority from public.shift_requirements
          where store_id=p_store and active and day_of_week=extract(dow from s.work_date) and start_time<time '16:00'
        union all
        select start_time,end_time,required_skill_code,required_staff,1 from public.shift_requirement_overrides
          where store_id=p_store and work_date=s.work_date and status='active' and start_time<time '16:00'
      ), effective as (
        select distinct on(start_time,end_time,required_skill_code) * from rules
          order by start_time,end_time,required_skill_code,priority desc
      )
      select coalesce(sum(required_staff),0) into required from effective where required_staff>0 and start_time<=s.starts_at and end_time>=s.ends_at;
      select count(distinct r.id),coalesce(bool_or(k.skill='trainee'),false),coalesce(bool_or(k.skill='trainer'),false)
        into covered,has_trainee,has_trainer from public.work_shifts w
        join public.staff_roster r on (r.id=w.roster_staff_id or (w.roster_staff_id is null and r.auth_user_id=w.user_id))
        join public.staff_store_assignments a on a.staff_id=r.id and a.store_id=p_store and a.active
        left join public.evening_staff_skills k on k.staff_id=r.id and k.store_id=p_store
        where r.active and w.store_id=p_store and w.shift_date=s.work_date and w.status in ('scheduled','working','completed')
          and w.scheduled_start<=s.starts_at and w.scheduled_end>=s.ends_at;
      if required=0 or (covered>=required and not (s.role='指導担当' and has_trainee and not has_trainer))
        or (has_trainee and not has_trainer and member_skill<>'trainer') then
        raise exception '昼の募集状況が変わりました。最新の表を確認してください'; end if;
    elsif not exists(select 1 from public.evening_staffing_week_v2(p_store,s.work_date) n where n.work_date=s.work_date
      and n.trading_enabled and n.mode<>'closed' and n.starts<=s.starts_at and n.ends>=s.ends_at) then
      raise exception '夜の営業日・時間を確認してください'; end if;

    if prior_day=s.work_date and prior_end=s.starts_at and run->>'period'=s.period and (s.period='lunch' or run->>'role'=s.role) then
      run:=run||jsonb_build_object('end',s.ends_at);
    else
      if run is not null then runs:=runs||jsonb_build_array(run); end if;
      run:=jsonb_build_object('date',s.work_date,'start',s.starts_at,'end',s.ends_at,'period',s.period,'role',s.role);
    end if;
    prior_day:=s.work_date; prior_end:=s.ends_at;
  end loop;
  runs:=runs||jsonb_build_array(run);
  for run in select value from jsonb_array_elements(runs) loop
    shift_body:=jsonb_build_object('action','shift_create','staff_id',p_staff,'store_id',p_store,'shift_date',run->>'date',
      'scheduled_start',run->>'start','scheduled_end',run->>'end','note','週間表から配置');
    if run->>'period'='evening' then
      perform public.assign_evening_shift(p_store,p_actor,shift_body||jsonb_build_object('evening_role',run->>'role'));
    else perform public.manage_roster_shift(p_actor,shift_body); end if;
  end loop;
  return jsonb_array_length(runs);
end;
$$;
revoke all on function public.assign_weekly_openings(bigint,uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.assign_weekly_openings(bigint,uuid,bigint,jsonb) to service_role;
