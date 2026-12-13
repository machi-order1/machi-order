begin;
do $test$
declare
  day date:=(now() at time zone 'Asia/Tokyo')::date + 2;
  lunch timestamptz:=(day+time '12:00') at time zone 'Asia/Tokyo';
  dinner timestamptz:=(day+time '18:30') at time zone 'Asia/Tokyo';
  ref uuid:=gen_random_uuid(); other_ref uuid:=gen_random_uuid(); late_ref uuid:=gen_random_uuid();
  r jsonb; actor uuid;
begin
  if exists (select from public.delivery_report_routes where auto_from is not null) then raise exception 'fixture requires prelaunch routes'; end if;
  if has_function_privilege('authenticated','public.record_delivery_report_order(text,text,uuid,timestamptz,timestamptz,boolean,bigint)','execute') then raise exception 'staff ingestion privilege'; end if;
  if exists(select from public.orders where business_date=day) then raise exception 'fixture day occupied'; end if;
  select user_id into strict actor from public.store_memberships where store_id=1 and active and role in ('owner','manager','admin','staff') limit 1;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  r:=public.read_period_sales(1,day,day)->'delivery';
  if (r->'rocket_now'->>'available',r->'rocket_now'->>'automatic',r->'uber_eats'->>'available') is distinct from ('true','false','false') then raise exception 'original settings'; end if;
  update public.delivery_report_routes set camel_store='test-'||store_id,camel_medium=channel,auto_from=day
    where available_from is not null;
  set local role service_role;
  perform public.record_delivery_report_order('test-1','rocket_now',ref,lunch,lunch,false,2100);
  perform public.record_delivery_report_order('test-1','rocket_now',ref,lunch,lunch,false,2100);
  perform public.record_delivery_report_order('test-1','rocket_now',ref,lunch,lunch-interval '10 seconds',false,9999);
  perform public.record_delivery_report_order('test-2','uber_eats',other_ref,dinner,dinner,false,3760);
  perform public.record_delivery_report_order('test-1','uber_eats',gen_random_uuid(),lunch,lunch,false,5000);
  perform public.record_delivery_report_order('test-1',null,late_ref,null,lunch+interval '5 minutes',true,0);
  perform public.record_delivery_report_order('test-1','rocket_now',late_ref,lunch,lunch,false,1200);
  reset role;
  insert into public.orders(store_id,ordered_at,payment_status,payment_method,order_channel_code,total)
    values(1,lunch,'paid','paypay','rocket_now',2100),(1,lunch,'paid','cash','dine_in',1000);
  r:=public.read_period_sales(1,day,day)->'pos'->0;
  if (r->>'rocket',r->>'cash',r->>'uber',r->>'paid_count') is distinct from ('2100','1000','0','2') then raise exception 'duplicate or mix %',r; end if;
  perform public.record_delivery_report_order('test-1',null,ref,null,lunch+interval '10 minutes',true,0);
  perform public.record_delivery_report_order('test-1','rocket_now',ref,lunch,lunch+interval '20 minutes',false,2100);
  r:=public.read_period_sales(1,day,day)->'pos'->0;
  if (r->>'rocket',r->>'cash') is distinct from ('0','1000') then raise exception 'cancellation'; end if;
  select user_id into strict actor from public.store_memberships where store_id=2 and active and role in ('owner','manager','admin','staff') limit 1;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  r:=public.read_period_sales(2,day,day)->'pos'->0;
  if (r->>'uber',r->>'rocket',r->>'period') is distinct from ('3760','0','dinner') then raise exception 'store or period %',r; end if;
  update public.delivery_report_routes set available_from=day+1,auto_from=day+1,camel_store='test-1',camel_medium='uber_eats' where store_id=1 and channel='uber_eats';
  if public.record_delivery_report_order('test-1','uber_eats',gen_random_uuid(),lunch,lunch,false,1500)<>'inactive' then raise exception 'premature launch'; end if;
  perform public.record_delivery_report_order('test-1','uber_eats',gen_random_uuid(),lunch+interval '1 day',lunch+interval '1 day',false,1500);
  if (select uber from public.period_paid_orders(1,day+1,day+1)) is distinct from 1500::bigint then raise exception 'deferred Uber launch'; end if;
end $test$;
select 'passed' as result;
rollback;
