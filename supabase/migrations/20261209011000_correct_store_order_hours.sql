-- Last order times are 14:30 for lunch and 21:30 for Shirakibaru dinner.
-- Closing times are 15:00 and 22:00 respectively.
update public.business_periods bp
set start_time = '11:00'::time, end_time = '14:30'::time, active = true
from public.stores s
where bp.store_id = s.id and s.name = '長浜店' and bp.name = '昼営業';

update public.business_periods bp
set start_time = '11:30'::time, end_time = '14:30'::time, active = true
from public.stores s
where bp.store_id = s.id and s.name = '白木原店' and bp.name = '昼営業';

update public.business_periods bp
set active = false
from public.stores s
where bp.store_id = s.id and s.name = '長浜店' and bp.name = '夜営業';

update public.business_periods bp
set start_time = '18:00'::time, end_time = '21:30'::time, active = true
from public.stores s
where bp.store_id = s.id and s.name = '白木原店' and bp.name = '夜営業';
