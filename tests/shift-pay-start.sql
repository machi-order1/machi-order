-- This block discards all synthetic staff and punches, including on success.
do $test$
declare
  store bigint; company bigint; actor uuid; worker bigint; kiosk uuid; first uuid; slip bigint;
  ticket public.kiosk_attendance_receipts%rowtype; shift public.work_shifts%rowtype;
  reference timestamptz:=date_trunc('minute',clock_timestamp());
  day_jst date:=(reference at time zone 'Asia/Tokyo')::date;
  prior date:=(date_trunc('month',day_jst)-interval '1 month')::date;
  test_plan timestamptz; claim text; payload jsonb; statement jsonb; expected timestamptz;
begin
  begin
    select s.id,b.company_id,m.user_id into strict store,company,actor from public.stores s
      join public.brands b on b.id=s.brand_id join public.store_memberships m on m.store_id=s.id
      where m.active and m.role in ('owner','manager','admin') order by s.id limit 1;
    insert into public.attendance_kiosk_devices(store_id,device_name,token_hash)
      values(store,'QA',gen_random_uuid()::text) returning id into kiosk;
    foreach claim in array array['normal','early_work','clock_delay','late','unscheduled'] loop
      insert into public.staff_roster(company_id,display_name,hourly_wage)
        values(company,'QA-'||gen_random_uuid(),1150) returning id into worker;
      insert into public.staff_store_assignments(staff_id,store_id) values(worker,store);
      -- Anchor the fixture on the same Japanese date, including tests executed at midnight.
      test_plan:=case when claim in ('normal','early_work')
        then least(reference+interval '10 minutes',(day_jst+time '23:59') at time zone 'Asia/Tokyo')
        else greatest(reference-interval '4 minutes',day_jst::timestamp at time zone 'Asia/Tokyo') end;
      first:=null;
      if claim<>'unscheduled' then
        insert into public.work_shifts(store_id,roster_staff_id,shift_date,scheduled_start,status,hourly_wage_snapshot)
          values(store,worker,day_jst,(test_plan at time zone 'Asia/Tokyo')::time,'scheduled',1150);
      end if;
      if claim='clock_delay' then
        insert into public.attendance_face_attempts(store_id,device_id,started_at,outcome)
          values(store,kiosk,test_plan-interval '1 minute','fallback') returning id into first;
      end if;
      ticket:=public.record_kiosk_pay_punch(kiosk,worker,'clock_in',gen_random_uuid(),null,'pin',first,
        case when claim='early_work' then claim else 'normal' end,case when claim='early_work' then time '10:15' end);
      select * into strict shift from public.work_shifts where id=ticket.shift_id;
      expected:=greatest(date_trunc('minute',ticket.recorded_at),case when claim<>'unscheduled' then test_plan end);
      if shift.clock_in<>expected or shift.clock_in_recorded_at<>ticket.recorded_at or
        shift.pay_start_review<>(case when claim='early_work' then 'early_work'
          when claim='clock_delay' and expected>test_plan then 'clock_delay' else 'normal' end)
        or (claim='clock_delay' and shift.pay_attempt_at is null)
        or (claim='early_work' and shift.pay_claim_time is distinct from time '10:15')
        or (claim='unscheduled' and shift.pay_scheduled_at is not null)
        then raise exception 'start rule failed for %',claim; end if;
      if (public.record_kiosk_pay_punch(kiosk,worker,'clock_in',ticket.request_id,null,'pin',first,'normal',null)).shift_id<>shift.id then
        raise exception 'retry created another shift'; end if;
      ticket:=public.record_kiosk_pay_punch(kiosk,worker,'clock_out',gen_random_uuid(),null,'pin',null,'normal',null);
      if (select clock_out from public.work_shifts where id=shift.id)<>date_trunc('minute',ticket.recorded_at) then
        raise exception 'actual clock-out was capped at the scheduled end'; end if;
    end loop;
    insert into public.staff_monthly_pay_terms values(worker,prior,'part_time',1150,0,true);
    insert into public.work_shifts(store_id,roster_staff_id,shift_date,scheduled_start,clock_in,clock_in_recorded_at,clock_out,
      pay_scheduled_at,pay_start_review,status,break_minutes,hourly_wage_snapshot)
      values(store,worker,prior,'10:30',(prior+time '10:30') at time zone 'Asia/Tokyo',
        (prior+time '10:14') at time zone 'Asia/Tokyo',(prior+time '15:07') at time zone 'Asia/Tokyo',
        (prior+time '10:30') at time zone 'Asia/Tokyo','early_work','completed',0,1150) returning * into shift;
    begin
      perform public.issue_store_payslip(actor,worker,store,prior,current_date,'[]',5309,0,'');
      raise exception using errcode='XX000',message='pending early work was paid without review';
    exception when raise_exception then null; end;
    payload:=jsonb_build_object('action','attendance_save','shift_id',shift.id,'clock_in',(prior+time '10:15') at time zone 'Asia/Tokyo',
      'clock_out',shift.clock_out,'break_minutes',0,'expected_updated_at',shift.updated_at,'reason','QA actual work start');
    begin
      perform public.manage_roster_shift(actor,payload);
      raise exception using errcode='XX000',message='review accepted without confirmation';
    exception when raise_exception then null; end;
    perform public.manage_roster_shift(actor,payload||'{"confirm_pay_start":true}'::jsonb);
    slip:=public.issue_store_payslip(actor,worker,store,prior,current_date,'[]',5597,0,'');
    select s.statement into strict statement from public.staff_store_payslips s where id=slip;
    if (statement->>'minutes')::int<>292 or (statement->'shifts'->0->>'pay_review')<>'confirmed' or
       (statement->'shifts'->0->>'recorded_in')::timestamptz<>shift.clock_in_recorded_at then
      raise exception 'issued snapshot lost original punch or confirmed start'; end if;
    raise exception using errcode='ZX001',message='roll back synthetic fixtures';
  exception when sqlstate 'ZX001' then null;
  end;
end $test$;
