create unique index audit_logs_opening_store_day_key
on public.audit_logs (store_id, ((created_at at time zone 'Asia/Tokyo')::date))
where action = 'opening_check_completed';
