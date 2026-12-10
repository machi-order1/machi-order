-- Preserve the terms known at month end. Shift-level wage snapshots take precedence.
create table public.staff_monthly_pay_terms (
  staff_id bigint not null references public.staff_roster(id) on delete restrict,
  effective_month date not null check (extract(day from effective_month) = 1),
  employment_type text not null,
  hourly_wage integer not null,
  monthly_salary integer not null,
  active boolean not null,
  primary key (staff_id, effective_month)
);
alter table public.staff_monthly_pay_terms enable row level security;
revoke all on public.staff_monthly_pay_terms from public, anon, authenticated;
grant select, insert, update on public.staff_monthly_pay_terms to service_role;

create function public.record_staff_monthly_pay_terms() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.staff_monthly_pay_terms as t
    (staff_id, effective_month, employment_type, hourly_wage, monthly_salary, active)
  values (new.id, date_trunc('month', now() at time zone 'Asia/Tokyo')::date,
          new.employment_type, new.hourly_wage, new.monthly_salary, new.active)
  on conflict (staff_id, effective_month) do update set
    employment_type = excluded.employment_type, hourly_wage = excluded.hourly_wage,
    monthly_salary = excluded.monthly_salary, active = excluded.active;
  return new;
end $$;
revoke all on function public.record_staff_monthly_pay_terms() from public, anon, authenticated;
create trigger staff_pay_terms_changed after insert or update of employment_type, hourly_wage, monthly_salary, active
  on public.staff_roster for each row execute function public.record_staff_monthly_pay_terms();

insert into public.staff_monthly_pay_terms
  (staff_id, effective_month, employment_type, hourly_wage, monthly_salary, active)
select id, date_trunc('month', now() at time zone 'Asia/Tokyo')::date,
       employment_type, hourly_wage, monthly_salary, active from public.staff_roster;

create function public.staff_pay_terms_for_month(p_company_id bigint, p_month date)
returns setof public.staff_monthly_pay_terms
language sql stable security invoker set search_path = '' as $$
  select t.* from public.staff_roster r cross join lateral (
    select h.* from public.staff_monthly_pay_terms h where h.staff_id = r.id
      and h.effective_month <= p_month order by h.effective_month desc limit 1
  ) t where r.company_id = p_company_id;
$$;
revoke all on function public.staff_pay_terms_for_month(bigint, date) from public, anon, authenticated;
grant execute on function public.staff_pay_terms_for_month(bigint, date) to service_role;
