create function public.save_weekly_shift(p_actor uuid, p_store bigint, p_staff bigint, p_day date,
  p_start time, p_end time, p_shift bigint, p_expected timestamptz)
returns bigint language plpgsql security invoker set search_path='' as $$
declare
  payload jsonb;
  saved jsonb;
begin
  if not exists (
    select 1 from public.store_memberships m
    join public.stores member_store on member_store.id=m.store_id
    join public.brands member_brand on member_brand.id=member_store.brand_id
    join public.stores target on target.id=p_store
    join public.brands target_brand on target_brand.id=target.brand_id and target_brand.company_id=member_brand.company_id
    where m.user_id=p_actor and m.active and (m.role in ('owner','admin') or (m.role='manager' and m.store_id=p_store))
  ) then raise exception 'この店舗の店長権限が必要です'; end if;

  if p_staff is null or p_day is null or not isfinite(p_day) or p_start is null or p_end is null or p_start>=p_end then
    raise exception 'スタッフ・日付・開始と終了を確認してください';
  end if;
  -- Use the same per-staff lock as payslip issuance.
  perform pg_catalog.pg_advisory_xact_lock(p_staff);
  if exists(select 1 from public.staff_store_payslips where store_id=p_store and staff_id=p_staff
      and pay_month=date_trunc('month',p_day)::date) then
    raise exception 'このスタッフの給与明細を発行済みの月です';
  end if;

  payload:=jsonb_build_object('store_id',p_store,'staff_id',p_staff,'shift_date',p_day,
    'scheduled_start',p_start,'scheduled_end',p_end);
  if p_shift is null then
    payload:=payload||jsonb_build_object('action','shift_create','note','週間表から追加');
  else
    if p_expected is null or not exists(select 1 from public.work_shifts w where w.id=p_shift and w.store_id=p_store and w.shift_date=p_day)
    then raise exception '勤務が更新されています。最新の表を読み込んでください'; end if;
    payload:=payload||jsonb_build_object('action','shift_update','shift_id',p_shift,'expected_updated_at',p_expected);
  end if;
  saved:=public.manage_roster_shift(p_actor,payload);
  return (saved->>'id')::bigint;
end;
$$;
revoke all on function public.save_weekly_shift(uuid,bigint,bigint,date,time,time,bigint,timestamptz) from public,anon,authenticated;
grant execute on function public.save_weekly_shift(uuid,bigint,bigint,date,time,time,bigint,timestamptz) to service_role;
