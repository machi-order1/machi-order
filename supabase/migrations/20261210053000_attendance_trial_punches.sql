-- An independent event ledger for practice on a registered store tablet.
create table public.attendance_trial_punches (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique,
  device_id uuid not null references public.attendance_kiosk_devices(id),
  store_id bigint not null references public.stores(id),
  staff_id bigint not null references public.staff_roster(id),
  action text not null check (action in ('clock_in','break_start','break_end','clock_out')),
  method text not null check (method in ('face','pin')),
  attempt_id uuid unique,
  started_at timestamptz,
  effective_at timestamptz not null,
  recorded_at timestamptz not null,
  needs_review boolean not null
);
create index attendance_trial_staff_time on public.attendance_trial_punches(store_id,staff_id,recorded_at desc);
alter table public.attendance_trial_punches enable row level security;
revoke all on public.attendance_trial_punches from public,anon,authenticated;
grant select,insert on public.attendance_trial_punches to service_role;

create function public.record_attendance_trial(
  p_device uuid, p_staff bigint, p_action text, p_request uuid, p_attempt uuid, p_method text
) returns public.attendance_trial_punches
language plpgsql set search_path = '' as $$
declare
  v_store bigint;
  v_previous text;
  v_now timestamptz;
  v_start timestamptz;
  v_match public.attendance_face_attempts%rowtype;
  v_punch public.attendance_trial_punches%rowtype;
begin
  select store_id into strict v_store from public.attendance_kiosk_devices where id=p_device and active for share;
  perform 1 from public.staff_roster r join public.staff_store_assignments a on a.staff_id=r.id
    where r.id=p_staff and r.active and a.store_id=v_store and a.active for update of a;
  if not found then raise exception 'この店舗のスタッフを確認してください'; end if;
  if p_request is null or p_action is null or p_action not in ('clock_in','break_start','break_end','clock_out')
    or p_method is null or p_method not in ('face','pin') then raise exception '打刻の内容を確認してください'; end if;
  select * into v_punch from public.attendance_trial_punches where request_id=p_request;
  if found then
    if v_punch.device_id=p_device and v_punch.staff_id=p_staff and v_punch.action=p_action
      and v_punch.method=p_method and v_punch.attempt_id is not distinct from p_attempt then return v_punch; end if;
    raise exception '別の打刻として受付済みです';
  end if;
  v_now := clock_timestamp();
  if p_attempt is not null then
    select * into v_match from public.attendance_face_attempts
      where id=p_attempt and store_id=v_store and device_id=p_device for update;
  end if;
  if p_method='face' then
    if v_match.id is null or v_match.outcome<>'matched' or v_match.matched_staff_id is distinct from p_staff
       or v_match.finished_at is null or v_match.finished_at not between v_now-interval '30 seconds' and v_now
       or v_match.verified_at is not null then raise exception 'もう一度顔を確認してください'; end if;
    update public.attendance_face_attempts set verified_at=v_now,verified_staff_id=p_staff,
      reason='trial_'||p_action where id=p_attempt;
  elsif v_match.id is not null then
    if v_match.verified_staff_id is distinct from p_staff or
       exists(select 1 from public.attendance_trial_punches where attempt_id=p_attempt) then
      -- A PIN can authorize a fresh punch independently of earlier camera activity.
      v_match.id := null;
    end if;
  end if;
  if v_match.id is not null then v_start := v_match.started_at; end if;
  select action into v_previous from public.attendance_trial_punches where store_id=v_store and staff_id=p_staff
    order by recorded_at desc limit 1;
  if not (case p_action when 'clock_in' then v_previous is null or v_previous='clock_out'
    when 'break_end' then coalesce(v_previous='break_start',false)
    else coalesce(v_previous in ('clock_in','break_end'),false) end)
    then raise exception '現在の打刻状態を確認してください'; end if;
  insert into public.attendance_trial_punches(request_id,device_id,store_id,staff_id,action,method,
    attempt_id,started_at,effective_at,recorded_at,needs_review)
  values(p_request,p_device,v_store,p_staff,p_action,p_method,v_match.id,v_start,
    case when p_action='clock_in' and v_start between v_now-interval '90 seconds' and v_now then v_start else v_now end,
    v_now,p_action='clock_in' and (v_start is null or v_start not between v_now-interval '90 seconds' and v_now))
  returning * into v_punch;
  return v_punch;
end;
$$;
revoke all on function public.record_attendance_trial(uuid,bigint,text,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.record_attendance_trial(uuid,bigint,text,uuid,uuid,text) to service_role;
