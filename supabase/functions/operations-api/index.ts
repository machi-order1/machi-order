import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Content-Type': 'application/json; charset=utf-8',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers })
const managerRoles = new Set(['owner', 'admin', 'manager'])

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const authorization = req.headers.get('Authorization') || ''
    const auth = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authorization } } })
    const { data: { user } } = await auth.auth.getUser()
    if (!user) return json({ error: 'ログインが必要です' }, 401)
    const sb = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const parsed = new URL(req.url)
    const storeId = Number(parsed.searchParams.get('store_id') || 1)
    if (!Number.isInteger(storeId) || storeId < 1) return json({ error: '店舗が正しくありません' }, 400)
    const { data: membership } = await sb.from('store_memberships').select('role').eq('store_id', storeId).eq('user_id', user.id).eq('active', true).maybeSingle()
    if (!membership) return json({ error: '店舗の権限がありません' }, 403)

    // Keep the checklist separate from the manager-only operation log.
    if (parsed.searchParams.get('mode') === 'hygiene') {
      if (!parsed.searchParams.get('store_id')) return json({ error: '店舗を選び直してください' }, 400)
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date())
      const fail = () => json({ error: '衛生記録の状態を確認できません。再読み込みしてください。' }, 500)
      const { data: rows, error: templateError } = await sb.from('hygiene_check_templates')
        .select('id,name,category,expected_value,required')
        .eq('store_id', storeId).eq('active', true).order('sort_order').order('id')
      if (templateError) return fail()
      const templates = rows || []
      const fields = 'id,template_id,value_text,note,passed,checked_at'
      if (req.method === 'GET') {
        const { data, error } = await sb.from('hygiene_checks')
          .select(fields).eq('store_id', storeId).eq('business_date', day)
          .order('checked_at', { ascending: false }).order('id', { ascending: false })
        if (error) return fail()
        const newest = new Map()
        for (const row of data || []) if (!newest.has(row.template_id)) newest.set(row.template_id, row)
        const checks = templates.map(t => newest.get(t.id)).filter(Boolean)
        if (parsed.searchParams.get('summary') === '1') {
          const pending = templates.filter(t => t.required && !newest.has(t.id)).length
          const flagged = checks.filter(c => c.passed === false).length
          return json({ store_id: storeId, business_date: day, count: templates.length, pending, flagged })
        }
        return json({ store_id: storeId, business_date: day, templates, checks })
      }
      if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
      const body = await req.json().catch(() => null)
      if (!body || body.action !== 'hygiene_check' || body.store_id !== storeId ||
          !Number.isSafeInteger(body.template_id) || typeof body.passed !== 'boolean' ||
          typeof body.value_text !== 'string' || typeof body.note !== 'string') {
        return json({ error: '店舗と記録内容を確認してください' }, 400)
      }
      if (body.business_date !== day) return json({ error: '日付が変わりました。再読み込みしてください。' }, 409)
      const template = templates.find(t => t.id === body.template_id)
      if (!template) return json({ error: 'この店舗では使用できない項目です。再読み込みしてください。' }, 409)
      const note = body.note.trim()
      let value = body.value_text.trim()
      if (value.length > 80 || note.length > 500) return json({ error: '入力が長すぎます' }, 400)
      if (!body.passed && !note) return json({ error: '異常の内容や対応を記入してください' }, 400)
      if (template.category === 'temperature') {
        value = value.normalize('NFKC').replace(/^−/, '-').replace(/\s*°?C$/i, '').trim()
        if ((value || body.passed) && !/^[+-]?\d{1,3}(\.\d{1,2})?$/.test(value)) {
          return json({ error: '実測温度を数字で記入してください' }, 400)
        }
      }
      const { data: recent, error: recentError } = await sb.from('hygiene_checks')
        .select('id').eq('store_id', storeId).eq('business_date', day).eq('template_id', template.id)
        .order('checked_at', { ascending: false }).order('id', { ascending: false }).limit(1)
      if (recentError) return fail()
      if ((recent?.[0]?.id ?? null) !== body.previous_id) {
        return json({ error: 'ほかの記録があります。再読み込みして最新の内容を確認してください。' }, 409)
      }
      // Rechecks append a new row so the original result is retained.
      const { data: saved, error } = await sb.from('hygiene_checks').insert({
        store_id: storeId, template_id: template.id, business_date: day, session: 'current',
        checked_by: user.id, passed: body.passed, value_text: value || null, note: note || null,
      }).select(fields).single()
      if (error || !saved) return fail()
      return json({ ok: true, store_id: storeId, business_date: day, check: saved })
    }

    if (req.method === 'POST') {
      const body = await req.json().catch(() => ({}))
      if (body.action === 'task_done') {
        const taskId = Number(body.task_id)
        if (!Number.isInteger(taskId) || taskId < 1) return json({ error: 'タスクが正しくありません' }, 400)
        const completedAt = new Date().toISOString()
        const { data: task, error } = await sb.from('store_tasks')
          .update({ status: 'completed', completed_at: completedAt, completed_by: user.id })
          .eq('id', taskId)
          .eq('store_id', storeId)
          .neq('status', 'completed')
          .select('id,title,status,completed_at')
          .maybeSingle()
        if (error) throw error
        if (!task) return json({ error: 'タスクが見つからないか、すでに完了しています' }, 409)
        await sb.from('audit_logs').insert({ store_id: storeId, user_id: user.id, action: 'store_task_completed', entity_type: 'store_task', entity_id: String(taskId), details: { title: task.title } })
        return json({ ok: true, task })
      }
      if (body.action !== 'handoff') return json({ error: '未対応の操作です' }, 400)
      const message = String(body.message || '').trim().slice(0, 500)
      if (!message) return json({ error: '引継ぎ内容を入力してください' }, 400)
      const priority = body.priority === 'high' ? 'high' : 'normal'
      const businessDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date())
      const { data: handoff, error } = await sb.from('store_handoffs').insert({ store_id: storeId, business_date: businessDate, category: 'handoff', message, priority, created_by: user.id }).select().single()
      if (error) throw error
      await sb.from('audit_logs').insert({ store_id: storeId, user_id: user.id, action: 'handoff_created', entity_type: 'store_handoff', entity_id: String(handoff.id), details: { business_date: businessDate, priority } })
      return json({ ok: true, handoff })
    }
    if (req.method !== 'GET') return json({ error: 'Method not allowed' }, 405)
    if (parsed.searchParams.get('mode') === 'tasks') {
      const businessDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date())
      const { data: tasks, error } = await sb.from('store_tasks')
        .select('id,title,category,due_at,priority,status,notes,completed_at')
        .eq('store_id', storeId)
        .eq('business_date', businessDate)
        .order('priority', { ascending: true })
        .order('due_at', { ascending: true, nullsFirst: false })
      if (error) throw error
      return json({ tasks: tasks || [], business_date: businessDate, role: membership.role })
    }
    if (parsed.searchParams.get('mode') === 'summary') {
      if (!managerRoles.has(membership.role)) return json({ error: '店長権限が必要です' }, 403)
      const businessDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date())
      const [{ data: taskRows, error: taskError }, { data: handoffs, error: handoffError }, { data: hygiene, error: hygieneError }] = await Promise.all([
        sb.from('store_tasks').select('id,title,status,priority,due_at').eq('store_id', storeId).eq('business_date', businessDate),
        sb.from('store_handoffs').select('id,message,priority,created_at').eq('store_id', storeId).is('resolved_at', null).order('created_at', { ascending: false }).limit(50),
        sb.from('hygiene_checks').select('id,session,passed,checked_at').eq('store_id', storeId).eq('business_date', businessDate),
      ])
      if (taskError || handoffError || hygieneError) throw taskError || handoffError || hygieneError
      const tasks = (taskRows || []).filter((task: any) => !['done', 'completed'].includes(task.status))
      return json({ business_date: businessDate, tasks, handoffs: handoffs || [], hygiene: hygiene || [], role: membership.role })
    }
    if (!managerRoles.has(membership.role)) return json({ error: '操作履歴は店長のみ確認できます' }, 403)

    const { data: logs, error } = await sb.from('audit_logs')
      .select('id,user_id,action,entity_type,entity_id,details,created_at')
      .eq('store_id', storeId)
      .in('action', ['sale_status_changed', 'happy_hour_changed', 'ordering_changed', 'opening_check_completed', 'payment_completed', 'payment_reverted', 'daily_closing_completed', 'inventory_count_recorded', 'handoff_created', 'store_task_completed'])
      .order('created_at', { ascending: false })
      .limit(200)
    if (error) throw error
    const userIds = [...new Set((logs || []).map((row: any) => row.user_id).filter(Boolean))]
    const { data: profiles } = userIds.length
      ? await sb.from('staff_profiles').select('user_id,display_name').in('user_id', userIds)
      : { data: [] as any[] }
    const names = new Map((profiles || []).map((profile: any) => [profile.user_id, profile.display_name]))
    return json({
      logs: (logs || []).map((row: any) => ({ ...row, staff_name: names.get(row.user_id) || 'スタッフ' })),
      role: membership.role,
    })
  } catch (error) {
    console.error(error)
    return json({ error: '操作履歴を取得できませんでした' }, 500)
  }
})
