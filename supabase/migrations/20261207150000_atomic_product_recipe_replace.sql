create or replace function public.replace_product_recipe(p_product_id bigint, p_components jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  component_count integer;
begin
  if p_product_id is null or p_product_id < 1 or jsonb_typeof(p_components) <> 'array' then
    raise exception '商品またはレシピの形式が正しくありません';
  end if;

  component_count := jsonb_array_length(p_components);
  if component_count > 40 then
    raise exception '1商品に登録できる食材は40件までです';
  end if;

  delete from public.product_recipe_components where product_id = p_product_id;

  insert into public.product_recipe_components (product_id, inventory_item_id, quantity, unit, note)
  select p_product_id, item.inventory_item_id, item.quantity, item.unit, item.note
    from jsonb_to_recordset(p_components) as item(
      inventory_item_id bigint,
      quantity numeric,
      unit text,
      note text
    );

  select count(*) into component_count
    from public.product_recipe_components
   where product_id = p_product_id;

  return jsonb_build_object('product_id', p_product_id, 'component_count', component_count);
end;
$$;

revoke all on function public.replace_product_recipe(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.replace_product_recipe(bigint, jsonb) to service_role;
