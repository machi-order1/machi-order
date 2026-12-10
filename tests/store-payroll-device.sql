-- Run in a transaction, roll back all synthetic staff, devices, shifts and slips.
do $$
declare
  staff bigint; store bigint; company bigint; device uuid; attempt uuid; req uuid:=gen_random_uuid();
  receipt public.kiosk_attendance_receipts%rowtype; second public.kiosk_attendance_receipts%rowtype;
  m date:=(date_trunc('month',now() at time zone 'Asia/Tokyo')-interval '1 month')::date;
  actor uuid; snapshot jsonb; slip bigint;
begin
  select s.id,b.company_id,sm.user_id into strict store,company,actor from public.stores s
    join public.brands b on b.id=s.brand_id join public.store_memberships sm on sm.store_id=s.id
    where sm.role in ('owner','admin','manager') and sm.active order by s.id limit 1;
  insert into public.staff_roster(company_id,display_name,hourly_wage) values(company,'QA-'||gen_random_uuid(),1150) returning id into staff;
  insert into public.staff_store_assignments(staff_id,store_id) values(staff,store);
  insert into public.staff_monthly_pay_terms values(staff,m,'part_time',1150,0,true);
  insert into public.attendance_kiosk_devices(store_id,device_name,token_hash) values(store,'QA',gen_random_uuid()::text) returning id into device;
  insert into public.attendance_face_attempts(device_id,store_id,started_at,finished_at,outcome,matched_staff_id)
    values(device,store,now()-interval '45 seconds',now(),'matched',staff) returning id into attempt;
  receipt:=public.record_kiosk_attendance(device,staff,'clock_in',req,attempt,'face');
  second:=public.record_kiosk_attendance(device,staff,'clock_in',req,attempt,'face');
  if receipt!=second or receipt.effective_at!=now()-interval '45 seconds' then raise exception 'clock-in timestamp or retry incorrect'; end if;
  perform public.record_kiosk_attendance(device,staff,'break_start',gen_random_uuid(),null,'pin');
  perform public.record_kiosk_attendance(device,staff,'break_end',gen_random_uuid(),null,'pin');
  perform public.record_kiosk_attendance(device,staff,'clock_out',gen_random_uuid(),null,'pin');
  if not exists(select 1 from public.work_shifts where id=receipt.shift_id and clock_out is not null and status='completed') then raise exception 'missing work shift'; end if;
  insert into public.work_shifts(store_id,roster_staff_id,shift_date,scheduled_start,clock_in,clock_out,status,break_minutes,hourly_wage_snapshot)
    values(store,staff,m,'11:00',m+'11:00'::time,m+'15:00'::time,'completed',30,1150);
  if has_table_privilege('authenticated','public.staff_store_payslips','SELECT') or
    has_function_privilege('authenticated','public.record_kiosk_attendance(uuid,bigint,text,uuid,uuid,text)','execute') then raise exception 'private privilege check failed'; end if;
  slip:=public.issue_store_payslip(actor,staff,store,m,current_date,'[{"kind":"addition","name":"QA","amount":1000},{"kind":"deduction","name":"QA","amount":300},{"kind":"employer","name":"QA","amount":150}]',4025,0,'');
  select statement into snapshot from public.staff_store_payslips where id=slip;
  if (snapshot->>'net')::int<>4725 or (snapshot->>'employer')::int<>150 or (snapshot->>'minutes')::int<>210 then raise exception 'statement calculation failed'; end if;
  perform public.issue_store_payslip(actor,staff,store,m,current_date,'[]',4025,1,'訂正テスト');
  if (select count(*) from public.staff_store_payslips where staff_id=staff)<>2 then raise exception 'revision missing'; end if;
  if not exists(select 1 from public.monthly_store_payslip_history(array[store],m) where pay_month=m and gross>=4025)
    then raise exception 'latest issued wages missing from store history'; end if;
  if exists(select 1 from public.monthly_store_payslip_history(array[]::bigint[],m)) then raise exception 'invalid history scope'; end if;
  begin
    perform public.issue_store_payslip(gen_random_uuid(),staff,store,m,current_date,'[]',4025,2,'QA');
    raise exception using errcode='XX000',message='missing manager restriction';
  exception when raise_exception then null; end;
end $$;
