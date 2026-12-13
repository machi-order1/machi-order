create function public.read_sales_book_journal(p_store bigint,p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from public.store_memberships where store_id=p_store and user_id=(select auth.uid())
                and active and role in ('owner','admin','manager')) then
    raise exception 'この店舗の仕訳を開く権限がありません' using errcode='42501';
  end if;
  if p_from is null or p_to is null or p_to-p_from not between 0 and 366 then
    raise exception '対象期間を確認してください';
  end if;
  return (with entries as (
    select e.id,e.status from public.accounting_entries e
    where e.store_id=p_store and e.entry_date between p_from and p_to and e.source_type='sales_book'
  ), amounts as (
    select e.status,a.name,a.account_type,sum(l.debit_yen) debit,sum(l.credit_yen) credit
    from entries e join public.accounting_lines l on e.id=l.entry_id
    join public.accounting_accounts a on a.id=l.account_id and a.subject_id=l.subject_id
    group by e.status,a.id,a.name,a.account_type
  )
  select jsonb_build_object('drafts',(select count(*) from entries where status='draft'),
    'posted',(select count(*) from entries where status='posted'),
    'lines',(select coalesce(jsonb_agg(to_jsonb(a) order by a.status,a.account_type,a.name),'[]'::jsonb) from amounts a)));
end;
$$;
revoke all on function public.read_sales_book_journal(bigint,date,date) from public,anon;
grant execute on function public.read_sales_book_journal(bigint,date,date) to authenticated;
