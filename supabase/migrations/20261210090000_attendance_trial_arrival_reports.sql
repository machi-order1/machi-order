-- A staff member can leave a clock-in enquiry on a registered tablet while offline.
-- The device timestamp and unverified name are never payroll inputs.
create table public.attendance_trial_arrival_reports (
  id uuid primary key,
  store_id bigint not null references public.stores(id),
  device_id uuid not null references public.attendance_kiosk_devices(id),
  reported_name text not null check (length(trim(reported_name)) between 1 and 60),
  device_time timestamptz not null,
  received_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid,
  check ((reviewed_at is null) = (reviewed_by is null))
);
create index attendance_trial_reports_store_pending
  on public.attendance_trial_arrival_reports (store_id, received_at) where reviewed_at is null;
alter table public.attendance_trial_arrival_reports enable row level security;
revoke all on public.attendance_trial_arrival_reports from public, anon, authenticated, service_role;
grant select, insert on public.attendance_trial_arrival_reports to service_role;
grant update(reviewed_at, reviewed_by) on public.attendance_trial_arrival_reports to service_role;
