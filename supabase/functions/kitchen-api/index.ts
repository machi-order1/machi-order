import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization,content-type,apikey',
  'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS',
  'Content-Type': 'application/json; charset=utf-8',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers })

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers })
  try {
    const authorization = req.headers.get('Authorization') || ''
    const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authorization } } })
    const { data: { user } } = await userClient.auth.getUser()
    if (!user) return json({ error: 'ログインが必要です' }, 401)

    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const url = new URL(req.url), storeId = Number(url.searchParams.get('store_id') || 1)
    const { data: membership } = await sb.from('store_memberships').select('role').eq('user_id', user.id).eq('store_id', storeId).eq('active', true).maybeSingle()
    if (!membership) return json({ error: 'この店舗を操作する権限がありません' }, 403)

    if (req.method === 'POST') {
      const body = await req.json().catch(() => ({}))
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      const action = body.device_test
      if (!['start','status','send','receive','heard','silent','close'].includes(action) ||
          !uuid.test(body.test_id || '') || (!['status','send'].includes(action) && !uuid.test(body.receiver_key || '')))
        return json({ error: '端末テストのQRを読み直してください' }, 400)
      const { data, error } = await sb.rpc('kitchen_device_test', {
        p_store: storeId, p_id: body.test_id, p_action: action,
        p_receiver: ['status','send'].includes(action) ? null : body.receiver_key,
      })
      if (error) throw error
      return json(data)
    }

    if (req.method === 'GET') {
      // Show only the current Japanese business day in the working queue.
      // Older unresolved orders remain available for review without deleting evidence.
      const japanNow = new Date(Date.now() + 9 * 60 * 60_000)
      const today = japanNow.toISOString().slice(0, 10)
      const start = new Date(`${today}T00:00:00+09:00`).toISOString()
      const history = url.searchParams.get('scope') === 'history'
      let query = sb.from('orders')
        .select('id,status,total,ordered_at,customer_note,entry_channel,order_channel_code,external_order_ref,check_group_id,guest_count,dining_tables(name,table_number,seat_code,seat_type),takeout_order_details(customer_name,phone,pickup_at,pickup_status),order_items(id,product_name_snapshot,quantity,unit_price,customer_note,order_item_options(option_name_snapshot,price_delta))')
        .eq('store_id', storeId).in('status', ['new', 'cooking'])
      query = history ? query.lt('ordered_at', start) : query.gte('ordered_at', start)
      const { data, error } = await query.order('ordered_at', { ascending: !history }).limit(100)
      if (error) throw error
      return json({ role: membership.role, orders: data || [], scope: history ? 'history' : 'today', business_date: today })
    }

    if (req.method === 'PATCH') {
      if (!['owner', 'admin', 'manager', 'kitchen', 'staff'].includes(membership.role)) return json({ error: '注文状態を変更する権限がありません' }, 403)
      const body = await req.json().catch(() => ({})), orderId = Number(body.order_id), next = String(body.status || ''), undo = body.undo === true
      if (!orderId || !['cooking', 'served'].includes(next)) return json({ error: '注文番号または状態が正しくありません' }, 400)
      const { data: order } = await sb.from('orders').select('status,served_at,ordered_at').eq('id', orderId).eq('store_id', storeId).maybeSingle()
      if (!order) return json({ error: '注文が見つかりません' }, 404)
      const today = new Date(Date.now() + 9 * 60 * 60_000).toISOString().slice(0, 10)
      if (new Date(order.ordered_at).toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' }) !== today)
        return json({ error: '過去の注文は厨房画面から更新できません。会計・履歴を確認してください' }, 409)
      const servedAt = order.served_at ? new Date(order.served_at).getTime() : 0
      const forward = (order.status === 'new' && next === 'cooking') || (order.status === 'cooking' && next === 'served')
      const undoServed = undo && order.status === 'served' && next === 'cooking' && servedAt > Date.now() - 5 * 60_000
      if (!forward && !undoServed) return json({ error: `状態を ${order.status} から ${next} へ変更できません` }, 409)

      const patch: Record<string, unknown> = { status: next }
      if (next === 'served') patch.served_at = new Date().toISOString()
      if (undoServed) patch.served_at = null
      const { data, error } = await sb.from('orders').update(patch).eq('id', orderId).eq('store_id', storeId).eq('status', order.status).select('id,status,served_at').maybeSingle()
      if (error) throw error
      if (!data) return json({ error: '別端末で状態が更新されました。再読み込みしてください' }, 409)
      await sb.from('order_events').insert({
        order_id: orderId,
        store_id: storeId,
        event_type: undoServed ? 'status_reverted' : 'status_changed',
        from_status: order.status,
        to_status: next,
        user_id: user.id,
      })
      return json({ ok: true, order: data, undone: undoServed })
    }
    return json({ error: 'Method not allowed' }, 405)
  } catch (error) {
    console.error(error)
    return json({ error: 'システムエラーが発生しました' }, 500)
  }
})
