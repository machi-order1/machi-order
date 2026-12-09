-- A visit belongs to an explicit guest group, never merely to a table or a time window.
alter table public.check_groups
  add column if not exists table_id bigint references public.dining_tables(id),
  add column if not exists join_token uuid unique,
  add column if not exists guest_count integer not null default 1;

alter table public.check_groups
  add constraint check_groups_guest_count_range check (guest_count between 1 and 20);

create or replace function public.place_customer_order_in_group(
  p_qr_token uuid, p_items jsonb, p_client_order_key uuid,
  p_scan_id uuid, p_group_token uuid, p_guest_count integer
) returns jsonb
language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_table public.dining_tables%rowtype;
  v_group public.check_groups%rowtype;
  v_existing public.orders%rowtype;
  v_result jsonb;
  v_order_id bigint;
begin
  if p_group_token is null or p_guest_count is null or p_guest_count not between 1 and 20 then
    raise exception '組番号または利用人数が正しくありません';
  end if;
  select * into v_table from public.dining_tables
    where qr_token = p_qr_token and active = true;
  if not found then raise exception '無効なQRコードです'; end if;

  -- One caller creates the group; simultaneous members wait for the same row.
  perform pg_advisory_xact_lock(hashtextextended('group:' || p_group_token::text, 0));
  select * into v_group from public.check_groups
    where join_token = p_group_token for update;
  if not found then
    insert into public.check_groups(id, store_id, table_id, join_token, guest_count)
    values(nextval('public.check_groups_id_seq'), v_table.store_id,
      v_table.id, p_group_token, p_guest_count)
    returning * into v_group;
  end if;
  if v_group.store_id <> v_table.store_id or v_group.table_id <> v_table.id then
    raise exception '別の席の組番号は使えません';
  end if;

  -- A retry of an accepted request remains safe even after payment closed the group.
  select * into v_existing from public.orders where client_order_key = p_client_order_key;
  if found then
    if v_existing.customer_session_id is distinct from p_scan_id or
       v_existing.check_group_id is distinct from v_group.id then
      raise exception '注文識別番号が無効です';
    end if;
    return jsonb_build_object('order_id',v_existing.id,'total',v_existing.total,
      'duplicate',true,'group_id',v_group.id,'guest_count',v_group.guest_count);
  end if;

  if v_group.status <> 'open' then raise exception 'この組の注文受付は終了しました'; end if;
  v_result := public.place_customer_order_once_per_scan(
    p_qr_token, p_items, p_client_order_key, p_scan_id);
  v_order_id := (v_result->>'order_id')::bigint;
  if coalesce((v_result->>'duplicate')::boolean,false) then
    select * into v_existing from public.orders where id = v_order_id;
    if v_existing.check_group_id is distinct from v_group.id then
      raise exception '注文識別番号が無効です';
    end if;
  else
    update public.orders
      set check_group_id = v_group.id, guest_count = v_group.guest_count
      where id = v_order_id and table_id = v_table.id;
    if not found then raise exception '注文の確認に失敗しました'; end if;
    update public.check_groups set total = total + (v_result->>'total')::integer
      where id = v_group.id;
  end if;
  return v_result || jsonb_build_object('group_id',v_group.id,
    'guest_count',v_group.guest_count);
end;
$function$;

revoke all on function public.place_customer_order_in_group(uuid,jsonb,uuid,uuid,uuid,integer)
  from public, anon, authenticated;
grant execute on function public.place_customer_order_in_group(uuid,jsonb,uuid,uuid,uuid,integer)
  to service_role;

create or replace function public.close_paid_customer_group()
returns trigger language plpgsql security definer set search_path to 'public'
as $function$
begin
  if new.check_group_id is not null and old.payment_status is distinct from new.payment_status then
    perform 1 from public.check_groups where id = new.check_group_id for update;
    if new.payment_status <> 'paid' then
      update public.check_groups set status = 'open', closed_at = null
        where id = new.check_group_id and status = 'paid';
    elsif not exists (select 1 from public.orders
      where check_group_id = new.check_group_id
        and status <> 'cancelled' and payment_status <> 'paid') then
      update public.check_groups set status = 'paid', closed_at = now()
        where id = new.check_group_id and status = 'open';
    end if;
  end if;
  return new;
end;
$function$;

create trigger close_customer_group_after_payment
after update of payment_status on public.orders
for each row execute function public.close_paid_customer_group();

create or replace function public.complete_order_batch_payment(
  p_store_id bigint, p_order_ids bigint[], p_method text, p_user_id uuid
) returns jsonb
language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_order public.orders%rowtype;
  v_count integer := 0;
  v_total integer := 0;
  v_ids bigint[] := '{}';
begin
  if p_method not in ('cash','paypay','other') then raise exception 'invalid_payment_method'; end if;
  if coalesce(array_length(p_order_ids,1),0) not between 2 and 20 or
     (select count(distinct x) from unnest(p_order_ids) x) <> array_length(p_order_ids,1) then
    raise exception 'invalid_order_selection';
  end if;
  -- Lock in a stable order. Any missing, already paid or cancelled order rejects the whole batch.
  for v_order in select * from public.orders
      where store_id = p_store_id and id = any(p_order_ids)
      order by id for update loop
    if v_order.status = 'cancelled' or v_order.payment_status = 'paid' then
      raise exception 'order_not_pending';
    end if;
    v_count := v_count + 1;
    v_total := v_total + v_order.total;
    v_ids := array_append(v_ids,v_order.id);
  end loop;
  if v_count <> array_length(p_order_ids,1) then raise exception 'order_not_found'; end if;
  for v_count in 1..array_length(v_ids,1) loop
    perform public.complete_order_payment(p_store_id,v_ids[v_count],p_method,p_user_id);
  end loop;
  return jsonb_build_object('ok',true,'order_ids',v_ids,'total',v_total,
    'payment_method',p_method);
end;
$function$;

revoke all on function public.complete_order_batch_payment(bigint,bigint[],text,uuid)
  from public, anon, authenticated;
grant execute on function public.complete_order_batch_payment(bigint,bigint[],text,uuid)
  to service_role;
