alter table public.staff_roster add column shift_color text
  check (shift_color ~ '^#[0-9a-f]{6}$');
