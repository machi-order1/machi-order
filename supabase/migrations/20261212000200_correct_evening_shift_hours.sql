update public.shift_requirements
set start_time = time '17:00'
where store_id = 1 and required_skill_code = 'night_solo'
  and start_time = time '17:30' and end_time = time '22:00';

insert into public.shift_requirements
  (store_id, day_of_week, start_time, end_time, required_staff, required_skill_code)
select 2, weekday, time '17:30', time '22:00', 1, 'night_solo'
from generate_series(0,6) weekday
where not exists (
  select 1 from public.shift_requirements r
  where r.store_id = 2 and r.day_of_week = weekday and r.required_skill_code = 'night_solo'
);
