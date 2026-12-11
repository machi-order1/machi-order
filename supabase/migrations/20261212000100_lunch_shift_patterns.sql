-- Default planning slots only. Published shifts and opening hours are independent.
update public.shift_requirements
set end_time = time '14:00'
where store_id = 1 and required_skill_code is null
  and start_time = time '10:30' and end_time = time '15:00';

update public.shift_requirements
set end_time = time '15:00'
where store_id = 1 and required_skill_code is null
  and start_time = time '12:00' and end_time = time '13:30';

insert into public.shift_requirements
  (store_id, day_of_week, start_time, end_time, required_staff)
select s.store_id, d.day_of_week, slot.starts, slot.ends, 1
from (values (1), (2)) s(store_id)
cross join generate_series(0,6) d(day_of_week)
cross join (values (time '10:30',time '14:00'), (time '12:00',time '15:00')) slot(starts,ends)
where not exists (
  select 1 from public.shift_requirements r where r.store_id=s.store_id
  and r.day_of_week=d.day_of_week and r.required_skill_code is null
  and r.start_time=slot.starts and r.end_time=slot.ends
);

update public.shift_requirements set start_time=time '17:30'
where store_id=1 and required_skill_code='night_solo'
  and start_time=time '17:00' and end_time=time '22:00';
