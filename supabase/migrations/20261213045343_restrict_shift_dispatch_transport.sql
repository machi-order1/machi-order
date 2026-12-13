-- The dispatch request carries a server credential. Only server roles may access pg_net.
revoke all on schema net from public,anon,authenticated;
revoke all on all tables in schema net from public,anon,authenticated;
revoke execute on all functions in schema net from public,anon,authenticated;
grant usage on schema net to service_role;
grant execute on all functions in schema net to service_role;
update shift_delivery.dispatch_key set secret=gen_random_uuid()::text||gen_random_uuid()::text where id;
