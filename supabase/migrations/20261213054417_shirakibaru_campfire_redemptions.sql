alter table public.period_sales_reports
  add column ticket_amount bigint check (ticket_amount between 1 and 1000000000),
  add column ticket_cases integer check (ticket_cases between 1 and 100000),
  add column ticket_bowls integer check (ticket_bowls between 1 and 100000),
  add constraint period_sales_ticket_store check (
    store_id = 2 or (ticket_amount is null and ticket_cases is null and ticket_bowls is null)
  );

-- Counts may arrive before the redeemed amount. Report the known subtotal until confirmed.
alter table public.period_sales_reports alter column total set expression as
  (cash + paypay + uber + rocket + coalesce(ticket_amount, 0));

create or replace function public.save_period_sales(p_store bigint,p_day date,p_period text,p_revision integer,p_entry jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  actor uuid := auth.uid();
  actor_role text;
  saved public.period_sales_reports%rowtype;
  prior public.period_sales_reports%rowtype;
begin
  select role into actor_role from public.store_memberships where user_id=actor and store_id=p_store and active;
  if actor_role is null or actor_role not in ('owner','admin','manager','staff') then
    raise exception 'この店舗の日計表を変更する権限がありません' using errcode='42501';
  end if;
  if p_day is null or p_day>(now() at time zone 'Asia/Tokyo')::date or p_revision is null or p_revision<0 then
    raise exception '営業日または版を確認してください';
  end if;
  select * into prior from public.period_sales_reports
    where store_id=p_store and business_date=p_day and period=p_period for update;
  if found then
    if prior.revision<>p_revision then raise exception '別の報告が保存されています。読み直してください'; end if;
    if actor_role='staff' and prior.recorded_by<>actor then
      raise exception 'この報告は記入者または店長が訂正できます' using errcode='42501';
    end if;
  elsif p_revision<>0 then
    raise exception '報告が見つかりません。読み直してください';
  end if;

  insert into public.period_sales_reports(store_id,business_date,period,reporter,guests,cash,paypay,takeout,uber,rocket,envelope,note,recorded_by,
    ticket_amount,ticket_cases,ticket_bowls)
    values(p_store,p_day,p_period,trim(p_entry->>'reporter'),(p_entry->>'guests')::integer,
      (p_entry->>'cash')::bigint,(p_entry->>'paypay')::bigint,(p_entry->>'takeout')::bigint,
      (p_entry->>'uber')::bigint,(p_entry->>'rocket')::bigint,(p_entry->>'envelope')::bigint,
      coalesce(trim(p_entry->>'note'),''),actor,
      case when p_entry ? 'ticket_amount' then (p_entry->>'ticket_amount')::bigint else prior.ticket_amount end,
      case when p_entry ? 'ticket_cases' then (p_entry->>'ticket_cases')::integer else prior.ticket_cases end,
      case when p_entry ? 'ticket_bowls' then (p_entry->>'ticket_bowls')::integer else prior.ticket_bowls end)
  on conflict (store_id,business_date,period) do update set
    reporter=excluded.reporter,guests=excluded.guests,cash=excluded.cash,paypay=excluded.paypay,
    takeout=excluded.takeout,uber=excluded.uber,rocket=excluded.rocket,envelope=excluded.envelope,
    ticket_amount=excluded.ticket_amount,ticket_cases=excluded.ticket_cases,ticket_bowls=excluded.ticket_bowls,
    note=excluded.note,updated_at=clock_timestamp(),revision=prior.revision+1
    where public.period_sales_reports.revision=p_revision
  returning * into saved;
  if not found then raise exception '別の報告が保存されています。読み直してください'; end if;
  insert into public.audit_logs(store_id,user_id,action,entity_type,entity_id,details)
    values(p_store,actor,'period_sales_saved','period_sales_report',p_day::text||'/'||p_period,
      jsonb_build_object('previous',case when prior.revision is not null then to_jsonb(prior) end,'report',to_jsonb(saved)));
  return to_jsonb(saved)-'recorded_by';
end $fn$;
