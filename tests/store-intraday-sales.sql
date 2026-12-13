-- Integration fixture for a test database with a manager in store 1.
begin;
insert into public.check_groups(id,store_id,guest_count) overriding system value values (-877001,1,3),(-877002,1,2);
insert into public.orders(id,store_id,check_group_id,ordered_at,business_date,total,subtotal,status,payment_status,paid_at,order_channel_code)
overriding system value values
 (-877001,1,-877001,'2026-01-11T11:29:59+09','2026-01-11',3000,3000,'served','paid','2026-01-11T12:30+09','dine_in'),
 (-877002,1,-877001,'2026-01-11T11:30:00+09','2026-01-11',600,600,'served','paid','2026-01-11T12:30+09','dine_in'),
 (-877003,1,-877002,'2026-01-10T23:59:00+09','2026-01-10',100,100,'served','paid','2026-01-11T00:05+09','dine_in'),
 (-877004,1,-877002,'2026-01-11T00:01:00+09','2026-01-11',100,100,'served','paid','2026-01-11T00:05+09','dine_in'),
 (-877005,1,null,'2026-01-11T11:39:00+09','2026-01-11',500,500,'new','unpaid',null,'dine_in'),
 (-877006,1,null,'2026-01-11T11:40:00+09','2026-01-11',500,500,'cancelled','void',null,'dine_in'),
 (-877007,1,null,'2026-01-11T11:45:00+09','2026-01-11',900,900,'served','paid','2026-01-11T12:30+09','takeout'),
 (-877008,2,null,'2026-01-11T11:45:00+09','2026-01-11',900,900,'served','paid','2026-01-11T12:30+09','dine_in');
insert into public.refunds(id,store_id,order_id,amount,reason,status,created_at) overriding system value
values(-877001,1,-877001,100,'集計テスト','completed','2026-01-11T12:31+09');
select set_config('request.jwt.claim.sub',(select user_id::text from public.store_memberships where store_id=1 and active and role in ('owner','admin','manager') limit 1),true) is not null as initialized;
set local role authenticated;
do $$ declare data jsonb; r jsonb; begin
 data:= public.read_store_intraday_sales(1,'2026-01-11','2026-01-11')->'rows';
 select value into strict r from jsonb_array_elements(data) where (value->>'slot')::int=22;
 if not (r @> '{"sales":2900,"guests":3,"parties":1,"orders":1}') then raise exception 'first order mismatch %',r; end if;
 select value into strict r from jsonb_array_elements(data) where (value->>'slot')::int=23;
 if not (r @> '{"sales":600,"guests":0,"parties":0,"orders":2,"ungrouped":1,"unpaid":1}') then raise exception 'repeat order mismatch %',r; end if;
 select value into strict r from jsonb_array_elements(data) where (value->>'slot')::int=0;
 if not (r @> '{"sales":100,"guests":0,"parties":0}') then raise exception 'overnight mismatch %',r; end if;
 begin perform public.read_store_intraday_sales(1,'2026-01-01','2026-02-01'); raise exception 'range accepted';exception when invalid_parameter_value then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000099',true) is not null;
do $$ begin begin perform public.read_store_intraday_sales(1,'2026-01-11','2026-01-11'); raise exception 'scope accepted'; exception when insufficient_privilege then null; end; end $$;
reset role;
do $$ begin if has_function_privilege('anon','public.read_store_intraday_sales(bigint,date,date)','execute') then raise exception 'grants'; end if;end $$;
rollback;
