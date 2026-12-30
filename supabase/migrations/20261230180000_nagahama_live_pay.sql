-- Both the home shortcut and the report use the current signed-in identity.
create schema if not exists payroll_private;
revoke all on schema payroll_private from public, anon, authenticated;
grant usage on schema payroll_private to authenticated;

create function payroll_private.nagahama_live_pay(p_access_only boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  as_of timestamptz := statement_timestamp();
  work_day date := (as_of at time zone 'Asia/Tokyo')::date;
  company bigint;
  result jsonb;
begin
  select b.company_id into company
  from public.store_memberships m
  join public.stores s on s.id = m.store_id
  join public.brands b on b.id = s.brand_id
  join public.staff_roster r on r.company_id = b.company_id and r.auth_user_id = m.user_id and r.active
  where m.user_id = (select auth.uid()) and m.store_id = 1 and m.active and m.role in ('owner','manager');

  if company is null then
    raise exception using errcode = '42501', message = '長浜店の店長・オーナーの個人アカウントで開いてください。';
  end if;
  if p_access_only then return jsonb_build_object('allowed', true); end if;

  with shifts as (
    select w.id, r.id as person, r.display_name, t.employment_type, t.monthly_salary,
           coalesce(w.hourly_wage_snapshot, t.hourly_wage) as rate,
           w.clock_out is null as active, br.started_at is not null as on_break,
           w.pay_start_review in ('early_work','clock_delay','check_time') as needs_review,
           greatest(0, round(extract(epoch from
             (coalesce(w.clock_out, br.started_at, as_of) - w.clock_in)) / 60)
             - coalesce(w.break_minutes, 0))::int as minutes
    from public.work_shifts w
    left join public.staff_roster r on r.company_id = company and (r.id = w.roster_staff_id
      or (w.roster_staff_id is null and r.auth_user_id = w.user_id))
    left join lateral (
      select h.employment_type,h.monthly_salary,h.hourly_wage
      from public.staff_monthly_pay_terms h where h.staff_id = r.id
        and h.effective_month <= work_day order by h.effective_month desc limit 1
    ) t on true
    left join lateral (
      select b.started_at from public.work_breaks b
      where b.shift_id = w.id and b.ended_at is null and w.clock_out is null
      order by b.started_at limit 1
    ) br on true
    where w.store_id = 1 and w.shift_date = work_day and w.status <> 'cancelled' and w.clock_in is not null
  ), people as (
    select coalesce(display_name, '名簿未連携') as name, employment_type, monthly_salary,
           case when bool_or(active and not on_break) then 'working'
                when bool_or(on_break) then 'break' else 'finished' end as state,
           sum(minutes) as minutes, bool_or(coalesce(needs_review, false)) as needs_review,
           case when employment_type = 'part_time' and bool_and(coalesce(rate,0) > 0)
             then sum(round(minutes::numeric * rate / 60)) end as amount
    from shifts
    group by person, case when person is null then id end, display_name, employment_type, monthly_salary
  )
  select jsonb_build_object('day',work_day,'as_of',as_of,
    'hourly_total',coalesce(sum(amount),0),
    'incomplete',coalesce(bool_or(employment_type is null or
      (employment_type = 'part_time' and amount is null)),false),
    'staff',coalesce(jsonb_agg(to_jsonb(p) order by case state when 'working' then 0 when 'break' then 1 else 2 end, name),'[]'::jsonb))
  into result from people p;
  return result;
end;
$$;

create function public.nagahama_live_pay(p_access_only boolean default false)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select payroll_private.nagahama_live_pay(p_access_only);
$$;
revoke all on function payroll_private.nagahama_live_pay(boolean), public.nagahama_live_pay(boolean) from public, anon, authenticated;
grant execute on function payroll_private.nagahama_live_pay(boolean), public.nagahama_live_pay(boolean) to authenticated;
