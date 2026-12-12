-- Integration fixture. Only run in a transaction and roll it back.
begin;
do $$
declare shop bigint; other_shop bigint; company bigint; clerk uuid; item bigint; bowl bigint; flag bigint;
  a jsonb; b jsonb; retry uuid:=gen_random_uuid(); r record; started timestamptz; prev_time timestamptz;
begin
 select s.id,b.company_id into strict shop,company from public.stores s join public.brands b on b.id=s.brand_id where s.name='白木原店';
 select id into strict other_shop from public.stores where name='長浜店';
 select user_id into strict clerk from public.store_memberships where store_id=shop and active limit 1;
 insert into public.inventory_items(company_id,name,unit,forecast_basis) values(company,'QA-'||retry,'容器','servings') returning id into item;
 select min(product_id) into strict bowl from public.inventory_serving_products;
 insert into public.inventory_serving_products values(item,bowl);
 a:=public.record_inventory_review(shop,item,current_date,'opening',3,clerk,gen_random_uuid(),null,false,'');
 if a->>'expected' is not null then raise exception 'first count must have no forecast'; end if;
 started:=(a->>'recorded_at')::timestamptz;
 insert into public.inventory_movements(store_id,inventory_item_id,movement_type,quantity,occurred_at)
 values(shop,item,'prep_output',2,clock_timestamp()),(shop,item,'waste',-0.2,clock_timestamp());
 b:=public.record_inventory_review(shop,item,current_date,'midday',3.8,clerk,retry,50,true,'');
 if (b->>'observed_usage')::numeric<>1 then raise exception 'prep and waste net incorrectly'; end if;
 a:=public.record_inventory_review(shop,item,current_date,'midday',3.8,clerk,retry,50,true,'');
 if a->>'id'<>b->>'id' then raise exception 'retry doubled sample'; end if;
 select * into r from public.inventory_forecast_window(shop,item,clock_timestamp(),null,5);
 if r.expected is distinct from 3.7::numeric or r.rate is distinct from 0.02::numeric then raise exception 'bad future forecast %',row_to_json(r); end if;
 select * into r from public.inventory_forecast_window(other_shop,item,clock_timestamp(),null,5);
 if r.rate is not null or r.book is not null then raise exception 'store isolation'; end if;
 b:=public.record_inventory_review(shop,item,current_date,'midday',3.6,clerk,gen_random_uuid(),60,true,'訂正');
 select * into r from public.inventory_weekly_learning(shop) where item_id=item;
 if r.samples<>1 or r.used<>1.2 or r.servings<>60 then raise exception 'correction learned twice'; end if;
 b:=public.record_inventory_review(shop,item,current_date,'night',3.5,clerk,gen_random_uuid(),10,false,'');
 if (b->>'expected')::numeric is distinct from 3.4::numeric then raise exception 'snapshot lost'; end if;
 select id into strict flag from public.inventory_items where company_id=company and name='領収書';
 perform public.inventory_flag_supply(shop,flag,'low',clerk,null);
 perform public.inventory_flag_supply(shop,flag,'out',clerk,null);
 select reported_at into prev_time from public.inventory_supply_flags where store_id=shop and inventory_item_id=flag and level='out';
 if prev_time is null then raise exception 'missing shopping item'; end if;
 perform public.inventory_flag_supply(shop,flag,'done',clerk,prev_time);
 if exists(select 1 from public.inventory_supply_flags where store_id=shop and inventory_item_id=flag) then raise exception 'restock failed'; end if;
end $$;
do $$
declare shop bigint; onion bigint; shrimp bigint; raw bigint; ready bigint; shell bigint; clerk uuid; order_id bigint; r record; v jsonb;
begin
 select id into strict shop from public.stores where name='白木原店';
 select user_id into strict clerk from public.store_memberships where store_id=shop and active limit 1;
 select id into strict onion from public.inventory_items where company_id=1 and name='青ネギ（カット済）';
 select id into strict shrimp from public.inventory_items where company_id=1 and name='桜えび';
 select id into strict raw from public.inventory_items where company_id=1 and name='生卵';
 select id into strict shell from public.inventory_items where company_id=1 and name='茹で卵（殻付き）';
 select id into strict ready from public.inventory_items where company_id=1 and name='半熟卵';
 perform public.record_inventory_review(shop,onion,current_date,'opening',2,clerk,gen_random_uuid(),null,false,'');
 perform public.record_inventory_review(shop,shrimp,current_date,'opening',4,clerk,gen_random_uuid(),null,false,'');
 insert into public.orders(store_id,status,served_at) values(shop,'served',clock_timestamp()) returning id into order_id;
 insert into public.order_items(order_id,product_id,product_name_snapshot,unit_price,regular_unit_price,line_total,quantity)
 select order_id,p.id,p.name,0,0,0,case when p.name='博多油そば' then 3 else 2 end from public.products p
 where p.brand_id=1 and p.name in ('博多油そば','えび塩油そば','水餃子3個','チャーシュー丼 小');
 select * into r from public.inventory_forecast_window(shop,onion,clock_timestamp());
 if r.servings is distinct from 5::numeric then raise exception 'onion denominator %',r.servings; end if;
 select * into r from public.inventory_forecast_window(shop,shrimp,clock_timestamp());
 if r.servings is distinct from 2::numeric then raise exception 'shrimp denominator %',r.servings; end if;
 -- Prep functions timestamp movements at transaction start. Seed raw stock with a prior timestamp.
 insert into public.inventory_movements(store_id,inventory_item_id,movement_type,quantity,occurred_at)
 values(shop,raw,'purchase',15,now()-interval '1 minute');
 v:=public.complete_inventory_prep(shop,raw,10,shell,10,current_date+1,clerk,'QA');
 perform public.complete_inventory_prep(shop,shell,8,ready,8,current_date+1,clerk,'QA');
 if (select quantity from public.inventory_lots where id=(v->>'lot_id')::bigint)<>2 then raise exception 'intermediate lot not consumed'; end if;
end $$;
rollback;
