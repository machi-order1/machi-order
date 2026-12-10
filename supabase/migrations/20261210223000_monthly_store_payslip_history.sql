-- Include only the most recent issue per person, store and month, even after a correction.
create function public.monthly_store_payslip_history(p_stores bigint[],p_end date)
returns table(store_id bigint,pay_month date,people bigint,gross bigint,employer bigint)
language sql stable set search_path='' as $$
  select l.store_id,l.pay_month,count(*),sum((l.statement->>'gross')::bigint)::bigint,
    sum((l.statement->>'employer')::bigint)::bigint from (
      select distinct on (s.store_id,s.pay_month,s.staff_id) s.store_id,s.pay_month,s.statement
      from public.staff_store_payslips s where s.store_id=any(p_stores)
        and s.pay_month between (p_end-interval '5 years')::date and p_end
      order by s.store_id,s.pay_month,s.staff_id,s.revision desc
    ) l group by l.store_id,l.pay_month order by l.pay_month desc,l.store_id;
$$;
revoke all on function public.monthly_store_payslip_history(bigint[],date) from public,anon,authenticated;
grant execute on function public.monthly_store_payslip_history(bigint[],date) to service_role;
