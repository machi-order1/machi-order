-- A shift's clock_in is the start used by existing pay reports. Preserve the
-- precise terminal events independently and freeze the published schedule at punch time.
alter table public.work_shifts
  add column pay_scheduled_at timestamptz,
  add column pay_claim_time time,
  add column pay_attempt_at timestamptz,
  add column pay_start_review text check (pay_start_review in ('normal','early_work','clock_delay','check_time','confirmed'));

create function public.record_kiosk_pay_punch(p_device uuid,p_staff bigint,p_action text,p_request uuid,p_attempt uuid,p_method text,p_first uuid,p_claim text,p_claim_time time)
returns public.kiosk_attendance_receipts language plpgsql set search_path='' as $$
declare
  store bigint; staff public.staff_roster%rowtype; sh public.work_shifts%rowtype; br public.work_breaks%rowtype;
  attempt public.attendance_face_attempts%rowtype; receipt public.kiosk_attendance_receipts%rowtype;
  tick timestamptz; effective timestamptz; day_jst date; plan timestamptz; paid_start timestamptz;
  first_seen timestamptz; review text; rate integer; credited uuid;
begin
  select store_id into strict store from public.attendance_kiosk_devices where id=p_device and active for share;
  perform pg_advisory_xact_lock(p_staff);
  select r.* into strict staff from public.staff_roster r join public.staff_store_assignments a on a.staff_id=r.id
    where r.id=p_staff and r.active and a.store_id=store and a.active for share of r,a;
  if p_request is null or p_action is null or p_action not in ('clock_in','break_start','break_end','clock_out')
     or p_method is null or p_method not in ('face','pin') then raise exception '打刻の内容を確認してください'; end if;
  select * into receipt from public.kiosk_attendance_receipts where request_id=p_request;
  if found then
    if receipt.device_id=p_device and receipt.staff_id=p_staff and receipt.action=p_action and receipt.method=p_method
       and receipt.attempt_id is not distinct from p_attempt then return receipt; end if;
    raise exception '受付番号を確認してください';
  end if;
  if p_action='clock_in' and coalesce(p_claim,'normal') not in ('normal','early_work','clock_delay') then
    raise exception '出勤の申告内容を確認してください';
  end if;
  tick:=clock_timestamp(); effective:=tick;
  select * into attempt from public.attendance_face_attempts where id=p_attempt and device_id=p_device and store_id=store for update;
  if p_method='face' then
    if attempt.id is null or attempt.outcome<>'matched' or attempt.matched_staff_id is distinct from p_staff or
       attempt.finished_at is null or attempt.finished_at not between tick-interval '30 seconds' and tick or attempt.verified_at is not null
       then raise exception 'もう一度顔を確認してください'; end if;
    update public.attendance_face_attempts set verified_at=tick,verified_staff_id=p_staff,reason='kiosk_'||p_action where id=p_attempt;
  end if;
  if p_action='clock_in' and attempt.started_at between tick-interval '90 seconds' and tick
    and (p_method='face' or (attempt.verified_staff_id=p_staff and coalesce(attempt.reason,'') not like 'trial_%'))
    and not exists(select 1 from public.kiosk_attendance_receipts where attempt_id=p_attempt)
    and not exists(select 1 from public.attendance_trial_punches where attempt_id=p_attempt) then effective:=attempt.started_at; credited:=attempt.id; end if;
  day_jst:=(effective at time zone 'Asia/Tokyo')::date;
  select * into sh from public.work_shifts where (roster_staff_id=p_staff or (roster_staff_id is null and user_id=staff.auth_user_id))
    and status='working' and clock_out is null order by clock_in desc limit 1 for update;
  if p_action='clock_in' then
    if sh.id is not null then raise exception 'すでに出勤中です'; end if;
    select * into sh from public.work_shifts where store_id=store and shift_date=day_jst and status='scheduled' and
      (roster_staff_id=p_staff or (roster_staff_id is null and user_id=staff.auth_user_id)) order by scheduled_start,id limit 1 for update;
    -- A first camera attempt is evidence for review only. Its clock is the server's.
    select started_at into first_seen from public.attendance_face_attempts a
      where a.id=coalesce(p_first,p_attempt) and a.device_id=p_device and a.store_id=store
      and (a.matched_staff_id is null or a.matched_staff_id=p_staff)
      and (a.verified_staff_id is null or a.verified_staff_id=p_staff)
      and a.started_at between tick-interval '4 hours' and tick
      and not exists(select 1 from public.kiosk_attendance_receipts k where k.attempt_id=a.id)
      and not exists(select 1 from public.attendance_trial_punches t where t.attempt_id=a.id);
    if sh.id is not null then plan:=(sh.shift_date+sh.scheduled_start) at time zone 'Asia/Tokyo'; end if;
    -- Use the minute shown on the terminal. Only a manager can grant earlier work.
    paid_start:=greatest(date_trunc('minute',effective),plan);
    review:=coalesce(p_claim,'normal');
    if review='normal' and date_trunc('minute',coalesce(first_seen,effective)) < date_trunc('minute',tick)
      and date_trunc('minute',coalesce(first_seen,effective)) < paid_start
      and (plan is null or paid_start>plan) then review:='clock_delay'; end if;
    if sh.id is null then
      insert into public.work_shifts(store_id,roster_staff_id,user_id,shift_date,scheduled_start,status,clock_in,clock_in_recorded_at,
        clock_in_face_attempt_id,hourly_wage_snapshot,note) values(store,p_staff,staff.auth_user_id,day_jst,(effective at time zone 'Asia/Tokyo')::time,
        'working',paid_start,tick,credited,staff.hourly_wage,'店舗端末から予定外出勤') returning * into sh;
    else
      update public.work_shifts set roster_staff_id=p_staff,clock_in=paid_start,clock_in_recorded_at=tick,
        clock_in_face_attempt_id=credited,status='working',hourly_wage_snapshot=coalesce(sh.hourly_wage_snapshot,staff.hourly_wage),updated_at=tick
        where id=sh.id;
    end if;
    update public.work_shifts set pay_scheduled_at=plan,pay_attempt_at=first_seen,
      pay_claim_time=case when p_claim in ('early_work','clock_delay') then p_claim_time end,pay_start_review=review where id=sh.id;
  else
    if sh.id is null or sh.store_id<>store then raise exception 'この店舗での出勤を確認してください'; end if;
    select * into br from public.work_breaks where shift_id=sh.id and ended_at is null for update;
    if p_action='break_start' then
      if br.id is not null then raise exception 'すでに休憩中です'; end if;
      insert into public.work_breaks(shift_id,store_id,roster_staff_id,user_id,started_at) values(sh.id,store,p_staff,staff.auth_user_id,tick);
    elsif p_action='break_end' then
      if br.id is null then raise exception '休憩中ではありません'; end if;
      update public.work_breaks set ended_at=tick,minutes=greatest(0,round(extract(epoch from tick-br.started_at)/60)::int) where id=br.id;
      update public.work_shifts set break_minutes=(select coalesce(sum(minutes),0) from public.work_breaks where shift_id=sh.id and ended_at is not null),updated_at=tick where id=sh.id;
    else
      if br.id is not null then raise exception '休憩終了を押してから退勤してください'; end if;
      rate:=coalesce(sh.hourly_wage_snapshot,staff.hourly_wage);
      -- Leave pre-policy shifts on their original calculation. The precise exit stays on the receipt.
      if sh.pay_start_review is not null then effective:=date_trunc('minute',tick); end if;
      update public.work_shifts set clock_out=effective,status='completed',updated_at=tick,
        pay_start_review=case when sh.pay_start_review='normal' and (effective<=sh.clock_in
          or exists(select 1 from public.work_breaks where shift_id=sh.id and started_at<sh.clock_in))
          then 'check_time' else sh.pay_start_review end,
        labor_cost=round(greatest(0,round(extract(epoch from effective-sh.clock_in)/60)-coalesce(sh.break_minutes,0))*rate/60.0) where id=sh.id;
    end if;
  end if;
  insert into public.kiosk_attendance_receipts values(p_request,p_device,p_staff,p_action,p_method,p_attempt,sh.id,effective,tick) returning * into receipt;
  return receipt;
end $$;
revoke all on function public.record_kiosk_pay_punch(uuid,bigint,text,uuid,uuid,text,uuid,text,time) from public,anon,authenticated;
grant execute on function public.record_kiosk_pay_punch(uuid,bigint,text,uuid,uuid,text,uuid,text,time) to service_role;

-- The previous kiosk API uses the same policy during a rolling release.
create or replace function public.record_kiosk_attendance(p_device uuid,p_staff bigint,p_action text,p_request uuid,p_attempt uuid,p_method text)
returns public.kiosk_attendance_receipts language sql set search_path='' as $$
  select * from public.record_kiosk_pay_punch(p_device,p_staff,p_action,p_request,p_attempt,p_method,p_attempt,'normal',null);
$$;

create or replace function public.manage_roster_shift(p_actor uuid,p_body jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 a text:=p_body->>'action'; sid bigint; st bigint; rid bigint; cid bigint;
 r public.staff_roster%rowtype; old public.work_shifts%rowtype; saved public.work_shifts%rowtype;
 d date; t1 time; t2 time; ci timestamptz; co timestamptz; br integer; reason text:=trim(coalesce(p_body->>'reason',''));
begin
 if a not in ('shift_create','shift_update','shift_cancel','attendance_save') or a is null then raise exception '未対応の操作です'; end if;
 if a='shift_create' then
  rid:=(p_body->>'staff_id')::bigint; st:=(p_body->>'store_id')::bigint;
 else
  sid:=(p_body->>'shift_id')::bigint;
  -- Match review's request -> roster lock order.
  perform 1 from public.roster_shift_requests where shift_id=sid for update;
  select * into old from public.work_shifts where id=sid;
  if not found then raise exception 'シフトが見つかりません'; end if;
  rid:=old.roster_staff_id; st:=old.store_id;
  if rid is null then select id into rid from public.staff_roster where auth_user_id=old.user_id; end if;
 end if;
 select * into r from public.staff_roster where id=rid for update;
 if not found then raise exception '名簿との紐付けが必要です'; end if;
 cid:=r.company_id;
 if not exists(select 1 from public.stores s join public.brands b on b.id=s.brand_id where s.id=st and b.company_id=cid)
 or not exists(select 1 from public.store_memberships m join public.stores s on s.id=m.store_id join public.brands b on b.id=s.brand_id where m.user_id=p_actor and m.active and (m.role in ('owner','admin') or (m.role='manager' and m.store_id=st)) and b.company_id=cid) then raise exception '店長権限が必要です'; end if;
 if a<>'shift_create' then
  select * into old from public.work_shifts where id=sid for update;
  if old.updated_at is distinct from (p_body->>'expected_updated_at')::timestamptz then raise exception '別の操作で更新されています。再読み込みしてください'; end if;
  if old.status='cancelled' then raise exception '取消済みのシフトです'; end if;
 end if;
 if a in ('shift_create','shift_update') then
  if not r.active or not exists(select 1 from public.staff_store_assignments where staff_id=rid and store_id=st and active) then raise exception 'この店舗の在籍スタッフではありません'; end if;
  if a='shift_update' and (old.status<>'scheduled' or old.clock_in is not null) then raise exception '勤務開始後は予定を変更できません。勤怠修正を使ってください'; end if;
  if a='shift_update' and ((p_body->>'staff_id')::bigint is distinct from rid or (p_body->>'store_id')::bigint is distinct from st) then raise exception 'スタッフ・店舗の変更は取消後に登録してください'; end if;
  d:=(p_body->>'shift_date')::date; t1:=(p_body->>'scheduled_start')::time; t2:=(p_body->>'scheduled_end')::time;
  if d is null or t1 is null or t2 is null or t1>=t2 then raise exception '日付と開始・終了時刻を確認してください'; end if;
  if exists(select 1 from public.work_shifts w where w.id<>coalesce(sid,-1) and (w.roster_staff_id=rid or (r.auth_user_id is not null and w.user_id=r.auth_user_id)) and w.shift_date=d and w.status in ('scheduled','working','completed') and coalesce(w.scheduled_start,'00:00'::time)<t2 and coalesce(w.scheduled_end,'24:00'::time)>t1) then raise exception '他店舗を含め同じ時間帯に勤務があります'; end if;
  if a='shift_create' then
   insert into public.work_shifts(store_id,roster_staff_id,user_id,shift_date,scheduled_start,scheduled_end,hourly_wage_snapshot,status,published_at,note)
   values(st,rid,r.auth_user_id,d,t1,t2,r.hourly_wage,'scheduled',now(),left(p_body->>'note',300)) returning * into saved;
  else
   update public.work_shifts set shift_date=d,scheduled_start=t1,scheduled_end=t2,updated_at=clock_timestamp(),revision=revision+1 where id=sid returning * into saved;
  end if;
 elsif a='shift_cancel' then
  if old.status<>'scheduled' or old.clock_in is not null then raise exception '勤務開始後のシフトは取消できません'; end if;
  if length(reason)<2 or length(reason)>300 then raise exception '取消理由を2〜300文字で入力してください'; end if;
  update public.work_shifts set status='cancelled',updated_at=clock_timestamp(),revision=revision+1 where id=sid returning * into saved;
  update public.roster_shift_requests set status='declined',revision=revision+1,reviewed_by=p_actor,reviewed_at=now(),updated_at=now() where shift_id=sid;
 else
  if length(reason)<2 or length(reason)>300 then raise exception '修正理由を2〜300文字で入力してください'; end if;
  if old.pay_start_review in ('early_work','clock_delay','check_time') and
     (p_body->>'confirm_pay_start') is distinct from 'true' then
    raise exception '実際の勤務開始時刻を本人と確認してください';
  end if;
  ci:=(p_body->>'clock_in')::timestamptz; co:=(p_body->>'clock_out')::timestamptz;
  if coalesce(p_body->>'break_minutes','') !~ '^[0-9]+$' then raise exception '休憩は0以上の整数で入力してください'; end if;
  br:=(p_body->>'break_minutes')::integer;
  if ci is null or co is null or not isfinite(ci) or not isfinite(co) or co<=ci or br*60.0>extract(epoch from co-ci) then raise exception '出退勤時刻・休憩時間を確認してください'; end if;
  if exists(select 1 from public.work_breaks where shift_id=sid and ended_at is null) then raise exception '休憩中です。先に店舗端末で休憩を終了してください'; end if;
  update public.work_shifts set clock_in=ci,clock_out=co,break_minutes=br,
    pay_start_review=case when old.pay_start_review is not null then 'confirmed' end,labor_cost=round(greatest(0,round(extract(epoch from co-ci)/60)-br)/60*hourly_wage_snapshot),status='completed',updated_at=clock_timestamp(),revision=revision+1 where id=sid returning * into saved;
 end if;
 insert into public.audit_logs(company_id,store_id,user_id,action,entity_type,entity_id,details)
 values(cid,st,p_actor,a,'work_shift',saved.id::text,jsonb_build_object('reason',reason,'before',case when a='shift_create' then null else to_jsonb(old) end,'after',to_jsonb(saved)));
 return to_jsonb(saved);
end;
$$;

create or replace function public.issue_store_payslip(p_actor uuid,p_staff bigint,p_store bigint,p_month date,p_paid date,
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
    count(*) filter (where clock_in is null or clock_out is null or status<>'completed' or rate<=0 or pay_start_review in ('early_work','clock_delay','check_time')),
    jsonb_agg(jsonb_build_object('date',shift_date,'in',clock_in,'out',clock_out,'break',break_minutes,'minutes',mins,
      'recorded_in',clock_in_recorded_at,'scheduled',pay_scheduled_at,'pay_review',pay_start_review,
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
