import { eveningBoard } from "./evening.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.95.0";
const H = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization,content-type,apikey",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};
const O = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: H });
const mins = (a: string | null, b: string | null, br = 0) =>
  a && b
    ? Math.max(
        0,
        Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000) -
          Number(br || 0),
      )
    : 0;
const sched = (a: string | null, b: string | null, br = 0) => {
  if (!a || !b) return 0;
  const p = (x: string) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5));
  return Math.max(0, p(b) - p(a) - Number(br || 0));
};
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: H });
  try {
    const authorization = req.headers.get("Authorization") || "",
      uc = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_ANON_KEY")!,
        { global: { headers: { Authorization: authorization } } },
      ),
      {
        data: { user },
      } = await uc.auth.getUser();
    if (!user) return O({ error: "ログインが必要です" }, 401);
    const sb = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      );
    const url = new URL(req.url);
    if (req.method === "GET" && url.searchParams.get("view") === "mine") {
      const month = url.searchParams.get("month") || "";
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return O({error:"対象月を確認してください"},400);
      const {data: person,error: staffError} = await sb.from("staff_roster").select("id")
        .eq("auth_user_id",user.id).eq("active",true).maybeSingle();
      if (staffError) throw staffError;
      if (!person) return O({error:"個人用のスタッフアカウントでログインしてください"},403);
      const {data: records,error} = await sb.from("staff_store_payslips")
        .select("store_id,pay_month,payment_date,revision,issued_at,statement").eq("staff_id",person.id)
        .eq("pay_month",month+"-01").order("revision",{ascending:false});
      if (error) throw error;
      const seen = new Set<number>();
      const slips = (records || []).filter((r: any) => !seen.has(r.store_id) && seen.add(r.store_id)).map((r: any) => {
        const {employer,reason,...statement} = r.statement;
        return {...r,statement:{...statement,items:statement.items.filter((i: any) => i.kind !== "employer")}};
      });
      return O({month,slips});
    }
    const { data: memberships } = await sb
        .from("store_memberships")
        .select("store_id,role")
        .eq("user_id", user.id)
        .eq("active", true)
        .in("role", ["manager", "owner", "admin"]);
    const membership = memberships?.[0];
    if (!membership) return O({ error: "店長権限が必要です" }, 403);
    const { data: base } = await sb
        .from("stores")
        .select("brand_id")
        .eq("id", membership.store_id)
        .single(),
      { data: brand } = await sb
        .from("brands")
        .select("company_id")
        .eq("id", base!.brand_id)
        .single(),
      companyId = brand!.company_id,
      { data: brands } = await sb
        .from("brands")
        .select("id")
        .eq("company_id", companyId),
      { data: companyStores } = await sb
        .from("stores")
        .select("id,name")
        .in(
          "brand_id",
          (brands || []).map((x: any) => x.id),
        ),
      companyStoreIds = (companyStores || []).map((x: any) => x.id),
      companyAdmin = memberships.some((m: any) => ["owner","admin"].includes(m.role) && companyStoreIds.includes(m.store_id)),
      stores = (companyStores || []).filter((s: any) => companyAdmin || memberships.some((m: any) => m.store_id === s.id)),
      storeIds = stores.map((x: any) => x.id);
    if (req.method === "GET" && url.searchParams.get("view") === "evening") {
      const selected = url.searchParams.get("store");
      const store = selected ? Number(selected) : stores[0]?.id;
      if (!storeIds.includes(store)) return O({error:"店舗権限がありません"},403);
      const start = url.searchParams.get("date") || "";
      if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return O({error:"日付を確認してください"},400);
      return O({stores,store,...await eveningBoard(sb,store,start)});
    }
    if (req.method === "GET" && url.searchParams.get("view")==="store-history") {
      const end=new Date(Date.now()+9*3600000).toISOString().slice(0,7)+"-01";
      const {data,error}=await sb.rpc("monthly_store_payslip_history",{p_stores:storeIds,p_end:end});
      if(error) throw error;
      return O({stores,rows:data||[]});
    }
    if (req.method === "GET") {
      const u = new URL(req.url),
        month =
          u.searchParams.get("month") || new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 7);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
        return O({ error: "対象月が正しくありません" }, 400);
      const from = month + "-01",
        next = new Date(from + "T00:00:00Z");
      next.setUTCMonth(next.getUTCMonth() + 1);
      const to = next.toISOString().slice(0, 10),
        filterStore = Number(u.searchParams.get("store_id") || 0);
      if (filterStore && !storeIds.includes(filterStore))
        return O({ error: "店舗権限がありません" }, 403);
      const { data: staff, error: se } = await sb
        .from("staff_roster")
        .select(
          "id,display_name,employment_type,hourly_wage,monthly_salary,auth_user_id,active,joined_on,left_on,staff_store_assignments(store_id,active)",
        )
        .eq("company_id", companyId);
      if (se) throw se;
      const { data: terms, error: termsError } = await sb.rpc("staff_pay_terms_for_month", {
        p_company_id: companyId, p_month: from,
      });
      if (termsError) throw termsError;
      const termByStaff = new Map<number, any>((terms || []).map((t: any) => [t.staff_id, t]));
      const shifts: any[] = [];
      const pageSize = 500;
      for (let offset = 0; ; offset += pageSize) {
        const { data: page, error } = await sb.from("work_shifts")
          .select("id,store_id,roster_staff_id,user_id,shift_date,scheduled_start,scheduled_end,clock_in,clock_in_recorded_at,clock_in_face_attempt_id,pay_scheduled_at,pay_attempt_at,pay_claim_time,pay_start_review,clock_out,break_minutes,hourly_wage_snapshot,labor_cost,status,note,updated_at")
          .in("store_id", companyStoreIds).gte("shift_date", from).lt("shift_date", to)
          .neq("status", "cancelled").order("shift_date").order("id").range(offset, offset + pageSize - 1);
        if (error) throw error;
        shifts.push(...(page || []));
        if (!page || page.length < pageSize) break;
      }
      const byAuth = new Map(
          (staff || [])
            .filter((x: any) => x.auth_user_id)
            .map((x: any) => [x.auth_user_id, x.id]),
        ),
        all = (shifts || [])
          .map((x: any) => ({
            ...x,
            staff_id: x.roster_staff_id || byAuth.get(x.user_id) || null,
          }))
          .filter((x: any) => x.staff_id),
        buildRows = (scope: number) => (staff || []).map((p: any) => {
          const term = termByStaff.get(p.id);
          const hourly = term?.employment_type === "part_time";
          const excluded = term?.employment_type === "excluded";
          const shifts = all.filter((x: any) => x.staff_id === p.id).map((x: any) => {
            const wage = Number(x.hourly_wage_snapshot ?? term?.hourly_wage ?? 0);
            const actual = mins(x.clock_in, x.clock_out, x.break_minutes);
            const planned = sched(x.scheduled_start, x.scheduled_end, x.break_minutes);
            return {
              ...x,
              effective_hourly_wage: hourly ? wage : null,
              actual_minutes: x.clock_in && x.clock_out ? actual : null,
              scheduled_minutes: planned,
              base_pay: hourly && x.clock_in && x.clock_out ? Math.round(actual * wage / 60) : null,
            };
          });
          const allowed = scope ? [scope] : storeIds;
          const scoped = shifts.filter((x: any) => allowed.includes(x.store_id));
          const inEmployment = (!p.joined_on || p.joined_on < to) && (!p.left_on || p.left_on >= from);
          const applicableTerms = term && (scoped.length || (term.active && inEmployment));
          const assignments = p.staff_store_assignments.filter((a: any) => a.active);
          const assignedHere = assignments.some((a: any) => allowed.includes(a.store_id));
          if ((scope || !companyAdmin) && !assignedHere && !scoped.length) return null;
          if (!p.active && !term?.active && !scoped.length) return null;
          const minutes = (list: any[], key: string) =>
            list.reduce((total, x) => total + Number(x[key] || 0), 0);
          const fixedShare = (key: string) => {
            if (!scope && companyAdmin) return Number(term.monthly_salary);
            const total = minutes(shifts,key);
            const weights = companyStoreIds.map((id: number) => ({id, weight: total ?
              minutes(shifts.filter((x: any)=>x.store_id===id),key) : Number(assignments.some((a: any)=>a.store_id===id))}));
            const divisor = weights.reduce((n: number,w: any)=>n+w.weight,0);
            if (!divisor) return 0;
            let cumulative=0, share=0;
            for (const w of weights.sort((a: any,b: any)=>a.id-b.id)) {
              const prior = Math.round(term.monthly_salary*cumulative/divisor);
              cumulative += w.weight;
              if (allowed.includes(w.id)) share += Math.round(term.monthly_salary*cumulative/divisor)-prior;
            }
            return share;
          };
          return {
            id:p.id,display_name:p.display_name,active:p.active,
            staff_store_assignments:assignments.filter((a: any) => storeIds.includes(a.store_id)),
            employment_type: term?.employment_type ?? null,
            hourly_wage: term?.hourly_wage ?? null,
            monthly_salary: term?.monthly_salary ?? null,
            shifts: scoped,
            actual_minutes: minutes(scoped, "actual_minutes"),
            scheduled_minutes: minutes(scoped, "scheduled_minutes"),
            actual_pay: excluded || !applicableTerms ? null : hourly ? minutes(scoped, "base_pay") : fixedShare("actual_minutes"),
            scheduled_pay: excluded || !applicableTerms ? null : hourly
              ? Math.round(scoped.reduce((n: number, x: any) => n + x.scheduled_minutes * x.effective_hourly_wage / 60, 0))
              : fixedShare("scheduled_minutes"),
          };
        }),
        visible = buildRows(filterStore).filter((p: any) => p !== null);
      const slipRows:any[]=[];
      for(let offset=0;;offset+=pageSize){
        const {data:page,error:slipsError}=await sb.from("staff_store_payslips")
        .select("staff_id,store_id,pay_month,revision,payment_date,statement").in("store_id",storeIds)
        .eq("pay_month",from).order("revision",{ascending:false}).order("id").range(offset,offset+pageSize-1);
        if (slipsError) throw slipsError;
        slipRows.push(...(page||[]));
        if(!page || page.length<pageSize)break;
      }
      const latest = new Map<string,any>();
      for (const row of slipRows || []) {
        const k = row.store_id + "/" + row.staff_id;
        if (!latest.has(k)) latest.set(k,row);
      }
      const store_totals = stores.map((store: any) => {
        const rows = buildRows(store.id).filter((p: any) => p && p.employment_type!=="excluded" && (p.shifts.length || (p.employment_type==="fixed_salary" && p.actual_pay!=null)));
        const issued = [...latest.values()].filter(s=>s.store_id===store.id);
        return {id:store.id,name:store.name,people:rows.length,minutes:rows.reduce((n:number,p:any)=>n+p.actual_minutes,0),
          estimate:rows.length && rows.every((p:any)=>p.actual_pay!=null) ? rows.reduce((n:number,p:any)=>n+p.actual_pay,0) : null,
          issued:issued.length,gross:issued.reduce((n,s)=>n+s.statement.gross,0),employer:issued.reduce((n,s)=>n+s.statement.employer,0)};
      });
      return O({
        month,
        stores,
        store_id: filterStore || null,
        staff: visible,store_totals,slips:[...latest.values()].filter(s=>!filterStore||s.store_id===filterStore),
        staff_options: (companyAdmin && !filterStore ? (staff||[]) : visible)
          .map((p: any) => ({ id: p.id, display_name: p.display_name, active: p.active })),
        summary: {
          actual_pay: visible.reduce(
            (n: number, x: any) => n + x.actual_pay,
            0,
          ),
          scheduled_pay: visible.reduce(
            (n: number, x: any) => n + x.scheduled_pay,
            0,
          ),
          actual_minutes: visible.reduce(
            (n: number, x: any) => n + x.actual_minutes,
            0,
          ),
          scheduled_minutes: visible.reduce(
            (n: number, x: any) => n + x.scheduled_minutes,
            0,
          ),
        },
      });
    }
    if (req.method !== "POST") return O({ error: "未対応の操作です" }, 405);
    const b = await req.json();
    if (b.action === "week_shift_save") {
      const store = Number(b.store_id);
      if (!storeIds.includes(store)) return O({error:"店舗権限がありません"},403);
      const {data,error} = await sb.rpc("save_weekly_shift", {
        p_actor:user.id, p_store:store, p_staff:b.staff_id, p_day:b.shift_date,
        p_start:b.scheduled_start, p_end:b.scheduled_end,
        p_shift:b.shift_id ?? null, p_expected:b.expected_updated_at ?? null,
      });
      if (error) return O({error:error.message},409);
      return O({ok:true,id:data});
    }
    if (b.action === "week_assign") {
      const store = Number(b.store_id);
      if (!storeIds.includes(store)) return O({error:"店舗権限がありません"},403);
      const {error} = await sb.rpc("assign_weekly_openings", {p_store:store,p_actor:user.id,p_staff:b.staff_id,p_slots:b.slots});
      if (error) return O({error:error.message},409);
      return O({ok:true});
    }
    if (["evening_rule","evening_template","evening_skill","evening_assign"].includes(b.action)) {
      const store = Number(b.store_id);
      if (!storeIds.includes(store)) return O({error:"店舗権限がありません"},403);
      const procedure = b.action === "evening_assign" ? "assign_evening_shift" : "save_evening_staffing";
      const {error} = await sb.rpc(procedure,{p_store:store,p_actor:user.id,p_body:b});
      if (error) return O({error:error.message},409);
      return O({ok:true});
    }
    if (b.action === "issue_payslip") {
      if (!storeIds.includes(Number(b.store_id))) return O({error:"店舗権限がありません"},403);
      const {data,error}=await sb.rpc("issue_store_payslip",{p_actor:user.id,p_staff:b.staff_id,p_store:b.store_id,
        p_month:b.month+"-01",p_paid:b.payment_date,p_items:b.items,p_expected_base:b.base,
        p_revision:b.revision,p_reason:b.reason||""});
      if (error) return O({error:error.message},409);
      return O({ok:true,id:data});
    }
    if (
      [
        "shift_create",
        "shift_update",
        "shift_cancel",
        "attendance_save",
      ].includes(b.action)
    ) {
      let store = Number(b.store_id);
      if (b.action !== "shift_create") {
        const {data:shift} = await sb.from("work_shifts").select("store_id").eq("id",b.shift_id).maybeSingle();
        store = shift?.store_id;
      }
      if (!storeIds.includes(store)) return O({error:"店舗権限がありません"},403);
      const { data, error } = await sb.rpc("manage_roster_shift", {
        p_actor: user.id,
        p_body: b,
      });
      if (error) return O({ error: error.message }, 409);
      return O({ ok: true, shift: data });
    }
    return O({ error: "未対応の操作です" }, 400);
  } catch (e) {
    console.error(e);
    return O({ error: "処理できませんでした" }, 400);
  }
});
