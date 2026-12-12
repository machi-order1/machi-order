create function public.inventory_weekly_prep_yields(p_store bigint)
returns table(week_of date,input_item_id bigint,output_item_id bigint,input_qty numeric,output_qty numeric)
language sql stable set search_path='' as $$
select date_trunc('week',t.business_date)::date,t.input_item_id,t.output_item_id,sum(t.input_quantity),sum(t.completed_quantity)
from public.prep_tasks t join public.inventory_items i on i.id=t.output_item_id and i.forecast_basis='servings'
where t.store_id=p_store and t.status='done' and t.business_date>=current_date-56 and t.input_quantity>0
group by 1,2,3 order by 1 desc,2,3
$$;
revoke all on function public.inventory_weekly_prep_yields(bigint) from public,anon,authenticated;
grant execute on function public.inventory_weekly_prep_yields(bigint) to service_role;

-- A prepared intermediate (e.g. shell-on boiled eggs) can be used in another prep.
-- Its signed input movement already reduces stock; consume its tracked lots without a second movement.
create function public.consume_intermediate_prep_lots() returns trigger language plpgsql set search_path='' as $$
declare batch record; remaining numeric:=-new.quantity; consumed numeric;
begin
  if not exists(select 1 from public.inventory_items where id=new.inventory_item_id and item_type='prepared') then return new; end if;
  for batch in select id,quantity from public.inventory_lots where store_id=new.store_id
    and inventory_item_id=new.inventory_item_id and status='active' and quantity>0
    order by expires_on nulls last,created_at,id for update loop
    consumed:=least(remaining,batch.quantity);
    update public.inventory_lots set quantity=quantity-consumed where id=batch.id;
    remaining:=remaining-consumed;
    exit when remaining<=0;
  end loop;
  return new;
end $$;
revoke all on function public.consume_intermediate_prep_lots() from public,anon,authenticated;
create trigger inventory_consume_intermediate_lots after insert on public.inventory_movements
for each row when (new.movement_type='prep_input' and new.quantity<0)
execute function public.consume_intermediate_prep_lots();
