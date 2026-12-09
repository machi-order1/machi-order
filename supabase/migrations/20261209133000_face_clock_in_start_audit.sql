-- Preserve both the effective clock-in and the time the employee confirmed it.
-- The effective timestamp can be the server-recorded start of a short face
-- attempt; a manager can audit the difference without trusting a client clock.
alter table public.work_shifts
  add column if not exists clock_in_recorded_at timestamptz,
  add column if not exists clock_in_face_attempt_id uuid references public.attendance_face_attempts(id) on delete set null;
