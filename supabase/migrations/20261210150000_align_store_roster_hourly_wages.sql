-- Owner-confirmed pre-launch rate for active hourly staff at these two stores.
-- Shift records carry their own wage snapshots. Only the current roster changes.
with target_stores as (
  select s.id, b.company_id from public.stores s
  join public.brands b on b.id = s.brand_id
  where b.name = '博多油そば151' and s.name in ('長浜店', '白木原店')
), changed as (
  update public.staff_roster r set hourly_wage = 1150, updated_at = now()
  where r.active and r.employment_type = 'part_time' and r.hourly_wage = 1100
    and exists (
      select 1 from public.staff_store_assignments a
      join target_stores t on t.id = a.store_id and t.company_id = r.company_id
      where a.staff_id = r.id and a.active
    )
    and not exists (
      select 1 from public.staff_store_assignments a
      where a.staff_id = r.id and a.active
        and not exists (select 1 from target_stores t where t.id = a.store_id)
    )
  returning r.id, r.company_id
)
insert into public.audit_logs(company_id, action, entity_type, entity_id, details)
select company_id, 'roster_hourly_wage_alignment', 'staff_roster', id::text,
       jsonb_build_object('before', 1100, 'after', 1150, 'reason', '長浜・白木原の運用開始前の時給設定')
from changed;
