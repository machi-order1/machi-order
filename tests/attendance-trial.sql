-- Run inside the transaction of a QA database with legacy kiosk tables.
-- All fixtures use temporary synthetic records. The caller rolls the transaction back.
do $$
declare
  v_staff bigint;
  v_store bigint;
  v_company bigint;
  v_device uuid;
  v_attempt uuid;
  v_late uuid;
  v_request uuid := gen_random_uuid();
  v_event public.attendance_trial_punches%rowtype;
  v_again public.attendance_trial_punches%rowtype;
begin
  select s.id,b.company_id into strict v_store,v_company from public.stores s
    join public.brands b on b.id=s.brand_id order by s.id limit 1;
  insert into public.staff_roster(company_id,display_name) values(v_company,'試験専用-'||gen_random_uuid()) returning id into v_staff;
  insert into public.staff_store_assignments(staff_id,store_id) values(v_staff,v_store);
  insert into public.attendance_kiosk_devices(store_id,device_name,token_hash) values(v_store,'QA',gen_random_uuid()::text)
    returning id into v_device;
  insert into public.attendance_face_attempts(device_id,store_id,started_at,finished_at,outcome,matched_staff_id)
    values(v_device,v_store,now()-interval '40 seconds',now(),'matched',v_staff) returning id into v_attempt;
  select * into strict v_event from public.record_attendance_trial(v_device,v_staff,'clock_in',v_request,v_attempt,'face');
  if v_event.effective_at<>v_event.started_at or v_event.needs_review then raise exception 'arrival time lost'; end if;
  select * into strict v_again from public.record_attendance_trial(v_device,v_staff,'clock_in',v_request,v_attempt,'face');
  if v_event.id<>v_again.id then raise exception 'replayed receipt changed'; end if;
  begin
    perform public.record_attendance_trial(v_device,v_staff,'clock_out',gen_random_uuid(),v_attempt,'face');
    raise exception using errcode='XX000',message='used match accepted';
  exception when raise_exception then null; end;
  begin
    perform public.record_attendance_trial(v_device,v_staff,'clock_in',gen_random_uuid(),null,'pin');
    raise exception using errcode='XX000',message='duplicate check-in accepted';
  exception when raise_exception then null; end;
  perform public.record_attendance_trial(v_device,v_staff,'break_start',gen_random_uuid(),null,'pin');
  perform public.record_attendance_trial(v_device,v_staff,'break_end',gen_random_uuid(),null,'pin');
  perform public.record_attendance_trial(v_device,v_staff,'clock_out',gen_random_uuid(),null,'pin');
  insert into public.attendance_face_attempts(device_id,store_id,started_at,outcome,verified_staff_id,verified_at)
    values(v_device,v_store,now()-interval '2 minutes','fallback',v_staff,now()) returning id into v_late;
  select * into strict v_event from public.record_attendance_trial(v_device,v_staff,'clock_in',gen_random_uuid(),v_late,'pin');
  if not v_event.needs_review or v_event.started_at is null or v_event.effective_at<>v_event.recorded_at then
    raise exception 'missed delayed arrival review'; end if;
  if (select count(*) from public.attendance_trial_punches where staff_id=v_staff)<>5
    or exists(select 1 from public.work_shifts where roster_staff_id=v_staff)
    then raise exception 'trial ledger isolation failed'; end if;
end
$$;
