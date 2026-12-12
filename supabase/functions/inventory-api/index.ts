import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { actionGroups, shortageFor } from './stock-shortage.ts'

const H = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,content-type,apikey','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Content-Type':'application/json; charset=utf-8'}
const O = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: H })
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date())

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response(null, { headers: H })
  try {
    const authorization = request.headers.get('Authorization') || ''
    const url = Deno.env.get('SUPABASE_URL')!
    const auth = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authorization } } })
    const { data: { user } } = await auth.auth.getUser()
    if (!user) return O({ error: 'ログインが必要です' }, 401)
    const sb = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const parsed = new URL(request.url), storeId = Number(parsed.searchParams.get('store_id') || 1)
    if (!Number.isInteger(storeId) || storeId < 1) return O({ error: '店舗が正しくありません' }, 400)
    const { data: membership } = await sb.from('store_memberships').select('role').eq('user_id', user.id).eq('store_id', storeId).eq('active', true).maybeSingle()
    if (!membership || !['owner','admin','manager','staff'].includes(membership.role)) return O({ error: '権限がありません' }, 403)
    const { data: store } = await sb.from('stores').select('name,brand_id,brands(company_id)').eq('id', storeId).single()
    const companyId = (store as any)?.brands?.company_id
    if (!companyId) return O({ error: '店舗設定が見つかりません' }, 404)
    if (request.method === 'GET') {
      const queries = await Promise.all([
        sb.from('inventory_items').select('*').eq('company_id', companyId).eq('active', true).order('sort_order').order('name'),
        sb.rpc('inventory_store_forecasts', { p_store: storeId }),
        sb.from('inventory_supply_flags').select('inventory_item_id,level,reported_at').eq('store_id', storeId),
        sb.from('inventory_lots').select('id,inventory_item_id,quantity,received_on,expires_on,lot_code,status,prepared_at,prepared_by,prep_task_id').eq('store_id', storeId).eq('status', 'active').gt('quantity', 0).order('expires_on', { ascending: true, nullsFirst: false }).order('created_at'),
        sb.from('prep_tasks').select('id,business_date,completed_quantity,completed_at,note,input_item_id,input_quantity,output_item_id,output_lot_id,expires_on,assigned_user_id').eq('store_id', storeId).eq('status', 'done').order('completed_at', { ascending: false }).limit(20),
        sb.rpc('inventory_weekly_learning', { p_store: storeId }),
        sb.rpc('inventory_weekly_prep_yields', { p_store: storeId }),
        sb.from('inventory_count_reviews').select('inventory_item_id,business_date,count_session,actual,expected,unit,learned,note,recorded_at').eq('store_id', storeId).order('id', { ascending: false }).limit(60),
        sb.from('inventory_stock_targets').select('inventory_item_id,unit,minimum_quantity,action_group,note').eq('store_id', storeId),
      ])
      for (const query of queries) if (query.error) throw query.error
      const [items, projections, flags, lots, prepTasks, weekly, yields, reviews, targets] = queries.map(q => q.data || [])
      const byTarget = new Map(targets.map((row: any) => [row.inventory_item_id, row]))
      const byItem = new Map(projections.map((row: any) => [row.item_id, row]))
      const byFlag = new Map(flags.map((row: any) => [row.inventory_item_id, row]))
      const output = items.map((item: any) => {
        const f: any = byItem.get(item.id)
        const flag: any = byFlag.get(item.id)
        const stock = f?.book ?? null
        const available = f?.expected ?? stock
        const shortage = shortageFor(item, byTarget.get(item.id), available)
        const needsReorder = !!flag || (shortage.shortage_quantity ?? 0) > 0
        return { ...item, ...shortage, stock_quantity: stock, stock_known: stock != null, last_counted_at: f?.anchor_at,
          needs_reorder: needsReorder, suggested_purchase_quantity: shortage.shortage_quantity ?? 0,
          supply_flag: flag || null, projected_stock_quantity: f?.expected ?? null, projected_consumption: f?.expected == null ? null : stock-f.expected,
          forecast_source: f?.source, serving_rate: f?.rate ?? null, servings: f?.servings ?? null,
          projection_status: f?.source === 'ready' ? 'ready' : f?.source === 'no_count' ? 'no_count' : 'incomplete' }
      })
      const names = new Map((items || []).map((item: any) => [item.id, { name: item.name, unit: item.unit, item_type: item.item_type }]))
      const lotOutput = (lots || []).map((lot: any) => ({ ...lot, ...(names.get(lot.inventory_item_id) || {}) }))
      const prepOutput = (prepTasks || []).map((task: any) => ({ ...task, input_name: names.get(task.input_item_id)?.name || '', input_unit: names.get(task.input_item_id)?.unit || '', output_name: names.get(task.output_item_id)?.name || '', output_unit: names.get(task.output_item_id)?.unit || '' }))
      const canManageItems = ['owner','admin','manager'].includes(membership.role)
      let recipeProducts: any[] = [], recipeComponents: any[] = []
      {
        const { data: products, error: productsError } = await sb.from('products').select('id,name,unit_label,sort_order').eq('brand_id', (store as any).brand_id).eq('active', true).order('sort_order').order('name')
        if (productsError) throw productsError
        recipeProducts = products || []
        const productIds = recipeProducts.map((product: any) => product.id)
        if (productIds.length) {
          const { data: components, error: componentError } = await sb.from('product_recipe_components').select('id,product_id,inventory_item_id,quantity,unit,note').in('product_id', productIds)
          if (componentError) throw componentError
          const componentItemIds = [...new Set((components || []).map((component: any) => component.inventory_item_id))]
          const { data: componentItems, error: componentItemsError } = componentItemIds.length ? await sb.from('inventory_items').select('id,name,unit,active').eq('company_id', companyId).in('id', componentItemIds) : { data: [], error: null }
          if (componentItemsError) throw componentItemsError
          const componentItemMap = new Map((componentItems || []).map((item: any) => [Number(item.id), item]))
          recipeComponents = (components || []).map((component: any) => ({ ...component, inventory_item: componentItemMap.get(Number(component.inventory_item_id)) || null }))
        }
      }
      const known = output.filter((item: any) => item.check_frequency !== 'as_needed')
      const status = known.every((item: any) => !item.last_counted_at) ? 'no_count' : known.every((item: any) => item.projection_status === 'ready') ? 'ready' : 'incomplete'
      return O({ store: { id: storeId, name: (store as any)?.name || '店舗' }, can_manage_items: canManageItems,
        items: output, lots: lotOutput, prep_history: prepOutput, weekly, yields, reviews,
        reorder_suggestions: output.filter((item: any) => item.needs_reorder).map((item: any) => ({ inventory_item_id: item.id, name: item.name, current_stock: item.stock_quantity, reorder_level: item.reorder_level, par_level: item.par_level, suggested_quantity: item.suggested_purchase_quantity, unit: item.unit, purchase_location: item.purchase_location, supply_flag: item.supply_flag })),
        recipe_products: canManageItems ? recipeProducts : [], recipe_components: canManageItems ? recipeComponents : [], sales_projection: { status } })
    }
    if (request.method !== 'POST') return O({ error: 'Method not allowed' }, 405)
    const body = await request.json().catch(() => ({}))
    if (body.action === 'set_stock_target') {
      if (!['owner','admin','manager'].includes(membership.role)) return O({ error: '不足基準の設定は店長権限が必要です' }, 403)
      const id = Number(body.inventory_item_id)
      const minimum = body.minimum_quantity
      if (!Number.isSafeInteger(id) || id < 1 || !actionGroups.includes(body.action_group) ||
          (minimum !== null && (typeof minimum !== 'number' || !Number.isFinite(minimum) || minimum < 0 || minimum >= 1e9 ||
            Number(minimum.toFixed(3)) !== minimum))) return O({ error: '基準量は0以上、小数第3位までで入力してください' }, 400)
      const { data: item, error: itemError } = await sb.from('inventory_items').select('unit,check_frequency').eq('company_id', companyId).eq('id', id).eq('active', true).maybeSingle()
      if (itemError) throw itemError
      if (!item || item.check_frequency === 'as_needed' || item.unit !== body.unit) return O({ error: '品目の設定が変わりました。画面を更新してください' }, 409)
      const { error } = await sb.from('inventory_stock_targets').upsert({ store_id: storeId, inventory_item_id: id,
        unit: item.unit, minimum_quantity: minimum, action_group: body.action_group, note: String(body.note ?? '').trim().slice(0,160)
      }, { onConflict: 'store_id,inventory_item_id' })
      if (error) throw error
      return O({ ok: true })
    }
    if (body.action === 'save_product_recipe') {
      if (!['owner','admin','manager'].includes(membership.role)) return O({ error: '商品レシピの設定は店長権限が必要です' }, 403)
      const productId = Number(body.product_id), components = Array.isArray(body.components) ? body.components : null
      if (!Number.isInteger(productId) || productId < 1 || !components || components.length > 40) return O({ error: '商品または食材の入力内容を確認してください' }, 400)
      const { data: product, error: productError } = await sb.from('products').select('id,name').eq('id', productId).eq('brand_id', (store as any).brand_id).eq('active', true).maybeSingle()
      if (productError) throw productError
      if (!product) return O({ error: 'この店舗の商品が見つかりません' }, 404)
      const normalized = components.map((component: any) => ({ inventory_item_id: Number(component.inventory_item_id), quantity: Number(component.quantity), unit: String(component.unit || '').trim().slice(0, 20), note: component.note ? String(component.note).trim().slice(0, 160) : null }))
      if (normalized.some((component: any) => !Number.isInteger(component.inventory_item_id) || component.inventory_item_id < 1 || !Number.isFinite(component.quantity) || component.quantity <= 0 || !component.unit)) return O({ error: '食材ごとの使用量と単位を正しく入力してください' }, 400)
      const itemIds = normalized.map((component: any) => component.inventory_item_id)
      if (new Set(itemIds).size !== itemIds.length) return O({ error: '同じ食材を重複して登録できません' }, 400)
      if (itemIds.length) {
        const { data: validItems, error: itemsError } = await sb.from('inventory_items').select('id,unit').eq('company_id', companyId).eq('active', true).in('id', itemIds)
        if (itemsError) throw itemsError
        if ((validItems || []).length !== itemIds.length) return O({ error: '停止中または別事業の在庫品目が含まれています' }, 400)
        const unitMap = new Map((validItems || []).map((item: any) => [Number(item.id), String(item.unit || '').trim()]))
        if (normalized.some((component: any) => component.unit !== unitMap.get(component.inventory_item_id))) return O({ error: '食材の使用単位は在庫品目の単位に合わせてください' }, 400)
      }
      const { data, error } = await sb.rpc('replace_product_recipe', { p_product_id: productId, p_components: normalized })
      if (error) throw error
      await sb.from('audit_logs').insert({ store_id: storeId, user_id: user.id, action: 'product_recipe_saved', entity_type: 'product', entity_id: String(productId), details: { product_name: product.name, component_count: normalized.length } })
      return O({ ok: true, product_id: productId, component_count: normalized.length, recipe: data })
    }
    if (body.action === 'prep_complete') {
      const inputItemId = Number(body.input_item_id), outputItemId = Number(body.output_item_id), inputQuantity = Number(body.input_quantity), outputQuantity = Number(body.output_quantity)
      if (![inputItemId, outputItemId].every((value) => Number.isInteger(value) && value > 0) || ![inputQuantity, outputQuantity].every((value) => Number.isFinite(value) && value > 0)) return O({ error: '仕込み品目と数量を確認してください' }, 400)
      const expiresOn = body.expires_on ? String(body.expires_on) : null
      if (expiresOn && !/^\d{4}-\d{2}-\d{2}$/.test(expiresOn)) return O({ error: '消費期限が正しくありません' }, 400)
      const { data, error } = await sb.rpc('complete_inventory_prep', { p_store_id: storeId, p_input_item_id: inputItemId, p_input_quantity: inputQuantity, p_output_item_id: outputItemId, p_output_quantity: outputQuantity, p_expires_on: expiresOn, p_user_id: user.id, p_note: body.note ? String(body.note).slice(0, 500) : null })
      if (error) return O({ error: error.message || '仕込みを記録できませんでした' }, 400)
      await sb.from('audit_logs').insert({ store_id: storeId, user_id: user.id, action: 'inventory_prep_completed', entity_type: 'prep_task', entity_id: String(data?.task_id || ''), details: { input_item_id: inputItemId, input_quantity: inputQuantity, output_item_id: outputItemId, output_quantity: outputQuantity, expires_on: data?.expires_on || expiresOn } })
      return O({ ok: true, prep: data })
    }
    if (body.action === 'lot_waste') {
      const lotId = Number(body.lot_id), wasteQuantity = Number(body.quantity)
      if (!Number.isInteger(lotId) || lotId < 1 || !Number.isFinite(wasteQuantity) || wasteQuantity <= 0) return O({ error: '廃棄数量を確認してください' }, 400)
      const reason = String(body.reason || '期限・品質').trim().slice(0, 500)
      const { data, error } = await sb.rpc('record_inventory_lot_waste', { p_store_id: storeId, p_lot_id: lotId, p_quantity: wasteQuantity, p_reason: reason, p_user_id: user.id })
      if (error) return O({ error: error.message || '廃棄を記録できませんでした' }, 400)
      await sb.from('audit_logs').insert({ store_id: storeId, user_id: user.id, action: 'inventory_lot_waste_recorded', entity_type: 'inventory_lot', entity_id: String(lotId), details: { quantity: wasteQuantity, reason, remaining_quantity: data?.remaining_quantity } })
      return O({ ok: true, waste: data })
    }
    if (['item_create','item_update','item_deactivate'].includes(String(body.action))) {
      if (!['owner','admin','manager'].includes(membership.role)) return O({ error: '品目設定は店長権限が必要です' }, 403)
      const groups = ['冷蔵庫仕込み在庫','タレ系在庫','冷凍食材在庫','メイン食材在庫','買い出し系食材','飲み物','備品','その他']
      if (body.action === 'item_deactivate') {
        const id = Number(body.inventory_item_id)
        if (!Number.isInteger(id) || id < 1) return O({ error: '品目が正しくありません' }, 400)
        const { data: item, error } = await sb.from('inventory_items').update({ active: false }).eq('id', id).eq('company_id', companyId).eq('active', true).select('id,name').maybeSingle()
        if (error) throw error
        if (!item) return O({ error: '品目が見つかりません' }, 404)
        await sb.from('audit_logs').insert({ store_id: storeId, user_id: user.id, action: 'inventory_item_deactivated', entity_type: 'inventory_item', entity_id: String(id), details: { name: item.name } })
        return O({ ok: true, item })
      }
      const name = String(body.name || '').trim().slice(0, 80), unit = String(body.unit || '').trim().slice(0, 20), inventoryGroup = String(body.inventory_group || '')
      if (!name || !unit || !groups.includes(inventoryGroup)) return O({ error: '品目名・単位・グループを確認してください' }, 400)
      const numberOrNull = (value: unknown) => value === '' || value == null ? null : Number(value)
      const parLevel = numberOrNull(body.par_level), reorderLevel = numberOrNull(body.reorder_level)
      if ((parLevel != null && (!Number.isFinite(parLevel) || parLevel < 0)) || (reorderLevel != null && (!Number.isFinite(reorderLevel) || reorderLevel < 0))) return O({ error: '基準在庫と発注点は0以上で入力してください' }, 400)
      const itemType = ['raw','prepared','sauce','frozen','drink','supply'].includes(String(body.item_type)) ? String(body.item_type) : 'raw'
      const payload = { name, unit, inventory_group: inventoryGroup, item_type: itemType, inventory_class: inventoryGroup === '備品' ? 'supplies' : inventoryGroup === '飲み物' ? 'beverage' : itemType === 'prepared' ? 'prepared_food' : 'food', par_level: parLevel, reorder_level: reorderLevel, purchase_location: body.purchase_location ? String(body.purchase_location).trim().slice(0, 100) : null, sort_order: groups.indexOf(inventoryGroup) * 1000 + Math.max(0, Math.min(999, Number(body.sort_order) || 500)) }
      if (body.check_frequency != null) {
        if (!['daily','twice_daily','weekly','as_needed'].includes(body.check_frequency)) return O({ error: '確認頻度を選んでください' }, 400)
        Object.assign(payload, { check_frequency: body.check_frequency })
      }
      if (body.action === 'item_create') {
        const { data: duplicate } = await sb.from('inventory_items').select('id,active').eq('company_id', companyId).ilike('name', name).maybeSingle()
        if (duplicate) return O({ error: duplicate.active ? '同じ名前の品目がすでにあります' : '停止中に同じ名前の品目があります。再開は管理者へ依頼してください' }, 409)
        const { data: item, error } = await sb.from('inventory_items').insert({ company_id: companyId, ...payload }).select().single()
        if (error) throw error
        await sb.from('audit_logs').insert({ store_id: storeId, user_id: user.id, action: 'inventory_item_created', entity_type: 'inventory_item', entity_id: String(item.id), details: payload })
        return O({ ok: true, item })
      }
      const id = Number(body.inventory_item_id)
      if (!Number.isInteger(id) || id < 1) return O({ error: '品目が正しくありません' }, 400)
      const { data: item, error } = await sb.from('inventory_items').update(payload).eq('id', id).eq('company_id', companyId).eq('active', true).select().maybeSingle()
      if (error) throw error
      if (!item) return O({ error: '品目が見つかりません' }, 404)
      await sb.from('audit_logs').insert({ store_id: storeId, user_id: user.id, action: 'inventory_item_updated', entity_type: 'inventory_item', entity_id: String(id), details: payload })
      return O({ ok: true, item })
    }
    const itemId = Number(body.inventory_item_id), quantity = Number(body.quantity)
    if (body.action === 'count_preview') {
      const session = String(body.session || 'night')
      const { data: item, error: itemError } = await sb.from('inventory_items').select('id').eq('id', itemId).eq('company_id', companyId).eq('active', true).maybeSingle()
      if (itemError) throw itemError
      if (!item) return O({ error: '品目が見つかりません' }, 404)
      const { data: target, error: targetError } = await sb.from('inventory_counts').select('id').eq('store_id', storeId).eq('inventory_item_id', itemId).eq('business_date', today()).eq('count_session', session).maybeSingle()
      if (targetError) throw targetError
      const { data, error } = await sb.rpc('inventory_forecast_window', { p_store: storeId, p_item: itemId, p_end: new Date().toISOString(), p_skip: target?.id || null }).single()
      if (error) throw error
      return O({ window: data, revision: !!target })
    }
    if (body.action === 'supply_flag') {
      const { error } = await sb.rpc('inventory_flag_supply', { p_store: storeId, p_item: itemId, p_level: body.level, p_user: user.id, p_seen: body.seen || null })
      if (error) return O({ error: error.message }, 400)
      return O({ ok: true })
    }
    if (!Number.isInteger(itemId) || itemId < 1 || !Number.isFinite(quantity)) return O({ error: '入力内容を確認してください' }, 400)
    const { data: item } = await sb.from('inventory_items').select('id,name,unit_cost').eq('id', itemId).eq('company_id', companyId).eq('active', true).maybeSingle()
    if (!item) return O({ error: '在庫品目が見つかりません' }, 404)
    if (body.action === 'count') {
      if (quantity < 0) return O({ error: '在庫数は0以上で入力してください' }, 400)
      const businessDate = String(body.business_date || today()), session = String(body.session || 'night').slice(0, 30)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate) || !['opening','midday','night'].includes(session)) return O({ error: '棚卸日時が正しくありません' }, 400)
      if (body.quantity == null || body.quantity === '') return O({ error: '実在庫を入力してください' }, 400)
      const servings = body.servings == null || body.servings === '' ? null : Number(body.servings)
      if (servings != null && (!Number.isSafeInteger(servings) || servings < 0)) return O({ error: '販売杯数を確認してください' }, 400)
      const { data: review, error } = await sb.rpc('record_inventory_review', { p_store: storeId, p_item: itemId, p_day: businessDate,
        p_session: session, p_actual: quantity, p_user: user.id, p_request: body.request_id || crypto.randomUUID(),
        p_servings: servings, p_learn: body.learn === true, p_note: String(body.note || '') })
      if (error) return O({ error: error.message }, 400)
      const count = { id: review.count_id, inventory_item_id: itemId, store_id: storeId, quantity: review.actual, business_date: businessDate, count_session: session, counted_at: review.recorded_at, counted_by: user.id }
      await sb.from('audit_logs').insert({ store_id: storeId, user_id: user.id, action: 'inventory_count_recorded', entity_type: 'inventory_item', entity_id: String(itemId), details: { name: item.name, business_date: businessDate, session, quantity } })
      return O({ ok: true, count, review })
    }
    const type = String(body.movement_type || 'adjustment')
    if (!['purchase','usage','adjustment','waste','transfer_in','transfer_out'].includes(type)) return O({ error: '在庫処理区分が正しくありません' }, 400)
    if (type !== 'adjustment' && quantity < 0) return O({ error: '数量は0以上で入力してください' }, 400)
    const signed = type === 'adjustment' ? quantity : (['usage','waste','transfer_out'].includes(type) ? -Math.abs(quantity) : Math.abs(quantity))
    const { data: movement, error } = await sb.from('inventory_movements').insert({ store_id: storeId, inventory_item_id: itemId, movement_type: type, quantity: signed, unit_cost: body.unit_cost ?? item.unit_cost ?? null, note: body.note ? String(body.note).slice(0, 500) : null }).select().single()
    if (error) throw error
    await sb.from('audit_logs').insert({ store_id: storeId, user_id: user.id, action: 'inventory_movement_recorded', entity_type: 'inventory_item', entity_id: String(itemId), details: { name: item.name, movement_type: type, quantity: signed, note: body.note ? String(body.note).slice(0, 500) : null } })
    if (type === 'waste' && quantity > 0) await sb.from('inventory_waste').insert({ store_id: storeId, inventory_item_id: itemId, business_date: today(), quantity: Math.abs(quantity), reason: body.note ? String(body.note).slice(0, 500) : null, cost_amount: (body.unit_cost ?? item.unit_cost) ? Math.round(Math.abs(quantity) * Number(body.unit_cost ?? item.unit_cost)) : null, recorded_by: user.id })
    return O({ ok: true, movement })
  } catch (error) {
    console.error(error)
    return O({ error: '処理できませんでした' }, 400)
  }
})
