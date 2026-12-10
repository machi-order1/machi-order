-- Only the kiosk service can make an official punch. Manager corrections use the separate audited RPC.
revoke all on public.work_shifts,public.work_breaks from public,anon,authenticated;
create table public.kiosk_attendance_receipts(
  request_id uuid primary key,device_id uuid not null,staff_id bigint not null,action text not null,method text not null,
  attempt_id uuid,shift_id bigint not null,effective_at timestamptz not null,recorded_at timestamptz not null
);
alter table public.kiosk_attendance_receipts enable row level security;
revoke all on public.kiosk_attendance_receipts from public,anon,authenticated;
grant select,insert on public.kiosk_attendance_receipts to service_role;
create function public.record_kiosk_attendance(p_device uuid,p_staff bigint,p_action text,p_request uuid,p_attempt uuid,p_method text)
returns public.kiosk_attendance_receipts language plpgsql set search_path='' as $$
declare
  store bigint; staff public.staff_roster%rowtype; sh public.work_shifts%rowtype; br public.work_breaks%rowtype;
  attempt public.attendance_face_attempts%rowtype; receipt public.kiosk_attendance_receipts%rowtype;
  tick timestamptz; effective timestamptz; day_jst date; rate integer; credited uuid;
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
    if sh.id is null then
      insert into public.work_shifts(store_id,roster_staff_id,user_id,shift_date,scheduled_start,status,clock_in,clock_in_recorded_at,
        clock_in_face_attempt_id,hourly_wage_snapshot,note) values(store,p_staff,staff.auth_user_id,day_jst,(effective at time zone 'Asia/Tokyo')::time,
        'working',effective,tick,credited,staff.hourly_wage,'店舗端末から予定外出勤') returning * into sh;
    else
      update public.work_shifts set roster_staff_id=p_staff,clock_in=effective,clock_in_recorded_at=tick,
        clock_in_face_attempt_id=credited,status='working',hourly_wage_snapshot=coalesce(sh.hourly_wage_snapshot,staff.hourly_wage),updated_at=tick
        where id=sh.id;
    end if;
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
      update public.work_shifts set clock_out=tick,status='completed',updated_at=tick,
        labor_cost=round(greatest(0,round(extract(epoch from tick-sh.clock_in)/60)-coalesce(sh.break_minutes,0))*rate/60.0) where id=sh.id;
    end if;
  end if;
  insert into public.kiosk_attendance_receipts values(p_request,p_device,p_staff,p_action,p_method,p_attempt,sh.id,effective,tick) returning * into receipt;
  return receipt;
end $$;
revoke all on function public.record_kiosk_attendance(uuid,bigint,text,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.record_kiosk_attendance(uuid,bigint,text,uuid,uuid,text) to service_role;
