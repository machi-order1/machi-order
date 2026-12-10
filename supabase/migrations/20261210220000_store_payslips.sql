-- A payslip is a dated copy of the reviewed pay period. Corrections create a new revision.
create table public.staff_store_payslips (
  id bigint generated always as identity primary key,
  staff_id bigint not null references public.staff_roster(id),
  store_id bigint not null references public.stores(id),
  pay_month date not null check(extract(day from pay_month)=1),
  revision integer not null check(revision>0),
  issued_at timestamptz not null default now(),
  issued_by uuid not null,
  payment_date date not null,
  statement jsonb not null,
  unique(staff_id,store_id,pay_month,revision)
);
create index staff_store_payslips_period on public.staff_store_payslips(store_id,pay_month,staff_id,revision desc);
alter table public.staff_store_payslips enable row level security;
revoke all on public.staff_store_payslips from public,anon,authenticated,service_role;
grant select,insert on public.staff_store_payslips to service_role;
grant usage on sequence public.staff_store_payslips_id_seq to service_role;

create function public.issue_store_payslip(p_actor uuid,p_staff bigint,p_store bigint,p_month date,p_paid date,
  p_items jsonb,p_expected_base bigint,p_revision integer,p_reason text)
returns bigint language plpgsql set search_path='' as $$
declare
  staff public.staff_roster%rowtype;
  term public.staff_monthly_pay_terms%rowtype;
  store_name text; company_name text; base bigint; minutes bigint; items jsonb; shifts jsonb;
  additions bigint; deductions bigint; employer bigint; missing integer; last_rev integer; new_id bigint;
begin
  if p_month is null or extract(day from p_month)<>1 or p_month >= date_trunc('month',now() at time zone 'Asia/Tokyo')::date
    or p_paid is null or p_paid < p_month then raise exception '終了した対象月と支払日を確認してください'; end if;
  select * into strict staff from public.staff_roster where id=p_staff;
  select s.name,c.name into strict store_name,company_name from public.stores s join public.brands b on b.id=s.brand_id
    join public.companies c on c.id=b.company_id where s.id=p_store and c.id=staff.company_id;
  if not exists(select 1 from public.store_memberships m join public.stores s on s.id=m.store_id
    join public.brands b on b.id=s.brand_id where m.user_id=p_actor and m.active and b.company_id=staff.company_id
    and (m.role in ('owner','admin') or (m.role='manager' and m.store_id=p_store))) then raise exception '店舗の給与管理権限が必要です'; end if;
  perform pg_advisory_xact_lock(p_staff);
  select max(revision) into last_rev from public.staff_store_payslips where staff_id=p_staff and store_id=p_store and pay_month=p_month;
  if p_revision is distinct from coalesce(last_rev,0) then raise exception '明細が更新されています。画面を更新してください'; end if;
  if last_rev is not null and coalesce(length(trim(p_reason)),0)<1 then raise exception '訂正理由を入力してください'; end if;
  select * into term from public.staff_monthly_pay_terms where staff_id=p_staff and effective_month<=p_month order by effective_month desc limit 1;
  if term.employment_type is distinct from 'part_time' then raise exception 'この月の時給制の給与条件を確認してください'; end if;
  with records as (
    select w.*,greatest(0,round(extract(epoch from w.clock_out-w.clock_in)/60)::int-coalesce(w.break_minutes,0)) as mins,
       coalesce(w.hourly_wage_snapshot,term.hourly_wage) as rate
    from public.work_shifts w where w.store_id=p_store and (w.roster_staff_id=p_staff or
      (w.roster_staff_id is null and w.user_id=staff.auth_user_id)) and w.shift_date>=p_month and
      w.shift_date<p_month+interval '1 month' and w.status<>'cancelled' for share
  ) select coalesce(sum(round(mins*rate/60.0)),0),coalesce(sum(mins),0),
    count(*) filter (where clock_in is null or clock_out is null or status<>'completed' or rate<=0),
    jsonb_agg(jsonb_build_object('date',shift_date,'in',clock_in,'out',clock_out,'break',break_minutes,'minutes',mins,
      'rate',rate,'amount',round(mins*rate/60.0)) order by shift_date,clock_in,id)
    into base,minutes,missing,shifts from records;
  if shifts is null or missing>0 or base is distinct from p_expected_base then raise exception '勤務記録と基本給を確認してから発行してください'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)>32 then raise exception '支給・控除の入力内容を確認してください'; end if;
  if exists(select 1 from jsonb_array_elements(p_items) i where coalesce(i->>'kind','') not in ('addition','deduction','employer')
    or coalesce(length(trim(i->>'name')),0) not between 1 and 60 or coalesce(i->>'amount','') !~ '^[0-9]{1,8}$') then
    raise exception '項目名と金額を確認してください'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('kind',i->>'kind','name',trim(i->>'name'),'amount',(i->>'amount')::int) order by n),'[]'),
    coalesce(sum((i->>'amount')::int) filter(where i->>'kind'='addition'),0),
    coalesce(sum((i->>'amount')::int) filter(where i->>'kind'='deduction'),0),
    coalesce(sum((i->>'amount')::int) filter(where i->>'kind'='employer'),0)
    into items,additions,deductions,employer from jsonb_array_elements(p_items) with ordinality as x(i,n);
  if base+additions<deductions then raise exception '控除合計が支給額を超えています'; end if;
  insert into public.staff_store_payslips(staff_id,store_id,pay_month,revision,issued_by,payment_date,statement)
    values(p_staff,p_store,p_month,coalesce(last_rev,0)+1,p_actor,p_paid,jsonb_build_object(
    'staff',staff.display_name,'store',store_name,'company',company_name,'base',base,'minutes',minutes,'shifts',shifts,
    'items',items,'gross',base+additions,'deductions',deductions,'net',base+additions-deductions,'employer',employer,
    'reason',left(trim(p_reason),300))) returning id into new_id;
  return new_id;
end $$;
revoke all on function public.issue_store_payslip(uuid,bigint,bigint,date,date,jsonb,bigint,integer,text) from public,anon,authenticated;
grant execute on function public.issue_store_payslip(uuid,bigint,bigint,date,date,jsonb,bigint,integer,text) to service_role;
