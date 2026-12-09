-- Each physical QR scan may create only one customer order. Payment cannot
-- reopen an already used scan; the customer must start a new scan.
create or replace function public.place_customer_order_once_per_scan(
  p_qr_token uuid, p_items jsonb, p_client_order_key uuid, p_scan_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_table_id bigint;
  v_existing public.orders%rowtype;
  v_result jsonb;
begin
  if p_scan_id is null or p_client_order_key is null then
    raise exception 'QRコードを再読み取りしてください';
  end if;

  select id into v_table_id from public.dining_tables
    where qr_token = p_qr_token and active = true;
  if v_table_id is null then raise exception '無効なQRコードです'; end if;

  -- Serialize orders even when two requests use distinct client order keys.
  perform pg_advisory_xact_lock(hashtextextended('scan:' || p_scan_id::text, 0));

  select * into v_existing from public.orders
    where client_order_key = p_client_order_key limit 1;
  if found then
    if v_existing.table_id <> v_table_id or
       v_existing.customer_session_id is distinct from p_scan_id then
      raise exception '注文識別番号が無効です';
    end if;
    return jsonb_build_object('order_id', v_existing.id,
      'total', v_existing.total, 'duplicate', true);
  end if;

  if exists (select 1 from public.orders
    where customer_session_id = p_scan_id) then
    raise exception '追加注文は席のQRコードを再読み取りしてください';
  end if;

  v_result := public.place_customer_order_idempotent(
    p_qr_token, p_items, p_client_order_key);
  update public.orders set customer_session_id = p_scan_id
    where id = (v_result->>'order_id')::bigint and table_id = v_table_id;
  if not found then raise exception '注文の確認に失敗しました'; end if;

  return v_result;
end;
$function$;

revoke all on function public.place_customer_order_once_per_scan(uuid,jsonb,uuid,uuid)
  from public, anon, authenticated;
grant execute on function public.place_customer_order_once_per_scan(uuid,jsonb,uuid,uuid)
  to service_role;
