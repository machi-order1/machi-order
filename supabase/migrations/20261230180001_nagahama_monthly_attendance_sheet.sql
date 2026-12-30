-- The existing live-pay check resolves the store and role from the caller's own session.
create function payroll_private.nagahama_month_sheet(p_month date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  stamp timestamptz := statement_timestamp();
  today date := (stamp at time zone 'Asia/Tokyo')::date;
  next_month date;
  sheet jsonb;
begin
  perform payroll_private.nagahama_live_pay(true);
  if p_month is null or not isfinite(p_month) or extract(day from p_month) <> 1
     or extract(year from p_month) not between 1 and 9999 then
    raise exception using errcode='22023', message='対象月を選んでください。';
  end if;
  next_month := (p_month + interval '1 month')::date;

  with staff as (
    select r.id, r.auth_user_id, r.display_name, term.employment_type, term.hourly_wage, term.monthly_salary,
        exists(select 1 from public.staff_store_assignments a where a.store_id=1 and a.staff_id=r.id and a.active)
          and r.active and coalesce(r.joined_on,(r.created_at at time zone 'Asia/Tokyo')::date)<next_month
          and (r.left_on is null or r.left_on>=p_month) as assigned
    from public.staff_roster r
    join public.brands b on b.company_id=r.company_id
    join public.stores s on s.brand_id=b.id and s.id=1
    left join lateral (
      select h.employment_type,h.hourly_wage,h.monthly_salary from public.staff_monthly_pay_terms h
      where h.staff_id=r.id and h.effective_month<=p_month order by h.effective_month desc limit 1
    ) term on true
  ), punches as (
    select w.id,w.shift_date,w.clock_in,w.clock_in_recorded_at,w.clock_out,
      coalesce(r.id::text, 'unlinked-'||w.id) as person,
      case when r.employment_type='part_time' then coalesce(w.hourly_wage_snapshot,r.hourly_wage) end as rate,
      w.pay_start_review in ('early_work','clock_delay','check_time') as review,
      coalesce(w.break_minutes,0) as closed_breaks, br.started_at,
      case when w.clock_out is not null then 'finished' when w.shift_date<>today then 'missing'
           when br.started_at is not null then 'break' else 'working' end as state
    from public.work_shifts w
    left join staff r on r.id=w.roster_staff_id or (w.roster_staff_id is null and w.user_id=r.auth_user_id)
    left join lateral (
      select k.started_at from public.work_breaks k where k.shift_id=w.id and k.ended_at is null
        and w.clock_out is null order by k.started_at limit 1
    ) br on true
    where w.store_id=1 and w.shift_date>=p_month and w.shift_date<next_month
      and w.status<>'cancelled' and w.clock_in is not null
  ), measured as (
    select p.*,case when state<>'missing' then greatest(0,round(extract(epoch from
      (coalesce(clock_out,started_at,stamp)-clock_in))/60)::int-closed_breaks) end as minutes
    from punches p
  ), records as (
    select person, jsonb_agg(jsonb_build_object(
      'date',shift_date,'start',clock_in,'arrival',coalesce(clock_in_recorded_at,clock_in),'end',clock_out,
      'state',state,'review',coalesce(review,false),'minutes',minutes,
      'rest',case when state<>'missing' then closed_breaks+case when state='break'
        then greatest(0,round(extract(epoch from stamp-started_at)/60)::int) else 0 end end,
      'amount',case when rate>0 then round(minutes::numeric*rate/60) end
    ) order by shift_date,clock_in,id) as shifts
    from measured group by person
  ), people as (
    select coalesce(r.id::text,d.person) as id,coalesce(r.display_name,'名簿未連携') as name,
      r.employment_type as kind,case when r.employment_type='fixed_salary' then r.monthly_salary end as salary,
      coalesce(d.shifts,'[]'::jsonb) as shifts
    from staff r full join records d on d.person=r.id::text
    where r.assigned or d.person is not null
  )
  select jsonb_build_object('from',p_month,'to',next_month-1,'today',today,'as_of',stamp,
     'staff',coalesce(jsonb_agg(to_jsonb(p) order by (jsonb_array_length(shifts)>0) desc,name,id),'[]'::jsonb))
    into sheet from people p;
  return sheet;
end;
$$;

create function public.nagahama_month_sheet(p_month date)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select payroll_private.nagahama_month_sheet(p_month);
$$;
revoke all on function public.nagahama_month_sheet(date), payroll_private.nagahama_month_sheet(date) from public, anon, authenticated;
grant execute on function public.nagahama_month_sheet(date), payroll_private.nagahama_month_sheet(date) to authenticated;
