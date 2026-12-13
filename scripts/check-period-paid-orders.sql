-- Rollback-only fixtures for the two authorised reporting RPCs and cashier actions.
begin;
do $test$
declare
  day date := date '2001-04-16';
  actor uuid;
  pos jsonb;
  r jsonb;
  form jsonb := '{"reporter":"集計試験","cash":0,"paypay":0,"takeout":0,"uber":0,"rocket":0,"envelope":5500,"pos_auto":true}';
  counter_id bigint;
begin
  if exists(select 1 from public.orders where store_id in(1,2) and business_date=day)
     or exists(select 1 from public.period_sales_reports where store_id in(1,2) and business_date=day)
  then raise exception 'fixture date is in use'; end if;
  select user_id into strict actor from public.store_memberships where store_id=2 and active and role in ('owner','admin','manager','staff') limit 1;
  perform set_config('request.jwt.claim.sub',actor::text,true);

  insert into public.orders(store_id,ordered_at,total,subtotal)
    values(2,(day+time '12:00') at time zone 'Asia/Tokyo',5500,5500) returning id into counter_id;
  if jsonb_array_length(public.read_period_sales(2,day,day)->'pos')<>0 then raise exception 'unpaid counted'; end if;
  perform public.complete_order_payment(2,counter_id,'cash',actor);
  perform public.complete_order_payment(2,counter_id,'cash',actor);
  insert into public.orders(store_id,ordered_at,total,subtotal,order_channel_code,payment_method,paid_at,payment_status)
    select 2,(day+v.t) at time zone 'Asia/Tokyo',v.amount,v.amount,v.channel,v.method,now(),'paid'
    from (values(time '12:30',3600,'takeout','paypay'),(time '13:15',3760,'uber_eats','paypay'),
         (time '18:00',2100,'rocket_now','cash'),(time '12:00',1100,'dine_in','gift')) v(t,amount,channel,method);
  insert into public.orders(store_id,ordered_at,total,status,payment_status,payment_method)
    values(2,(day+time '12:30') at time zone 'Asia/Tokyo',500,'cancelled','paid','cash');
  select value into pos from jsonb_array_elements(public.read_period_sales(2,day,day)->'pos') where value->>'period'='lunch';
  if (pos->>'cash',pos->>'paypay',pos->>'uber',pos->>'takeout',pos->>'rocket',pos->>'paid_count')
     is distinct from ('5500','3600','3760','3600','0','3') then raise exception 'channel aggregation %',pos; end if;
  r:=public.save_period_sales(2,day,'lunch',0,form||'{"ticket_amount":1100,"rocket":200}');
  if (r->>'total',r->>'difference',r->'pos_extras'->>'cash') is distinct from ('14160','0','0') then raise exception 'report %',r; end if;
  perform public.undo_order_payment(2,counter_id,actor);
  r:=public.read_period_sales(2,day,day)->'reports'->0;
  if (r->>'total',r->>'cash',r->>'difference') is distinct from ('8660','0','5500') then raise exception 'undo %',r; end if;
  perform public.complete_order_payment(2,counter_id,'paypay',actor);
  insert into public.refunds(store_id,order_id,payment_transaction_id,amount,status)
    select 2,counter_id,id,100,'completed' from public.payment_transactions where order_id=counter_id and status='completed';
  r:=public.read_period_sales(2,day,day)->'reports'->0;
  if (r->>'total',r->>'paypay',r->>'rocket') is distinct from ('14060','9000','200') then raise exception 'corrected tender or refund %',r; end if;
  r:=public.save_period_sales(2,day,'lunch',1,form||'{"ticket_amount":1100,"rocket":200}');
  if r->>'total' is distinct from '14060' then raise exception 'duplicate on edit'; end if;
  begin
    perform public.save_period_sales(2,day,'lunch',2,form-'pos_auto');
    raise exception 'old app overwrote linked report';
  exception when raise_exception then if sqlerrm not like '報告の集計方式%' then raise; end if; end;
  perform public.save_period_sales(2,day,'dinner',0,(form-'pos_auto')||'{"rocket":2100}');
  if (select value->>'total' from jsonb_array_elements(public.read_period_sales(2,day,day)->'reports') where value->>'period'='dinner') is distinct from '2100' then raise exception 'paper counted twice'; end if;
  select user_id into strict actor from public.store_memberships where store_id=1 and active and role in ('owner','admin','manager','staff') limit 1;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  insert into public.orders(store_id,ordered_at,total,order_channel_code,payment_status,payment_method)
    values(1,(day+time '15:01') at time zone 'Asia/Tokyo',1200,'rocket_now','paid','cash'),
          (1,(day+time '12:00') at time zone 'Asia/Tokyo',600,'uber_eats','paid','paypay');
  pos:=public.read_period_sales(1,day,day)->'pos';
  if jsonb_array_length(pos)<>1 or (pos->0->>'period',pos->0->>'rocket',pos->0->>'cash') is distinct from ('idle','1200','0') then raise exception 'store or idle isolation %',pos; end if;
end $test$;
select 'passed' as result;
rollback;
