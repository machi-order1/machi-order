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
      ),
      { data: membership } = await sb
        .from("store_memberships")
        .select("store_id,role")
        .eq("user_id", user.id)
        .eq("active", true)
        .in("role", ["manager", "owner", "admin"])
        .limit(1)
        .maybeSingle();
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
      { data: stores } = await sb
        .from("stores")
        .select("id,name")
        .in(
          "brand_id",
          (brands || []).map((x: any) => x.id),
        ),
      storeIds = (stores || []).map((x: any) => x.id);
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
          .select("id,store_id,roster_staff_id,user_id,shift_date,scheduled_start,scheduled_end,clock_in,clock_in_recorded_at,clock_in_face_attempt_id,clock_out,break_minutes,hourly_wage_snapshot,labor_cost,status,note,updated_at")
          .in("store_id", storeIds).gte("shift_date", from).lt("shift_date", to)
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
        rows = (staff || []).map((p: any) => {
          const term = termByStaff.get(p.id);
          const hourly = term?.employment_type === "part_time";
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
          const scoped = filterStore ? shifts.filter((x: any) => x.store_id === filterStore) : shifts;
          const inEmployment = (!p.joined_on || p.joined_on < to) && (!p.left_on || p.left_on >= from);
          const applicableTerms = term && (scoped.length || (term.active && inEmployment));
          const assignments = p.staff_store_assignments.filter((a: any) => a.active);
          const assignedHere = assignments.some((a: any) => a.store_id === filterStore);
          if (filterStore && !assignedHere && !scoped.length) return null;
          if (!p.active && !term?.active && !scoped.length) return null;
          const minutes = (list: any[], key: string) =>
            list.reduce((total, x) => total + Number(x[key] || 0), 0);
          const fixedShare = (key: string) => {
            if (!filterStore) return Number(term.monthly_salary);
            const total = minutes(shifts, key);
            const share = total ? minutes(scoped, key) / total : (assignedHere ? 1 / assignments.length : 0);
            return Math.round(term.monthly_salary * share);
          };
          return {
            ...p,
            employment_type: term?.employment_type ?? null,
            hourly_wage: term?.hourly_wage ?? null,
            monthly_salary: term?.monthly_salary ?? null,
            shifts: scoped,
            actual_minutes: minutes(scoped, "actual_minutes"),
            scheduled_minutes: minutes(scoped, "scheduled_minutes"),
            actual_pay: !applicableTerms ? null : hourly ? minutes(scoped, "base_pay") : fixedShare("actual_minutes"),
            scheduled_pay: !applicableTerms ? null : hourly
              ? Math.round(scoped.reduce((n: number, x: any) => n + x.scheduled_minutes * x.effective_hourly_wage / 60, 0))
              : fixedShare("scheduled_minutes"),
          };
        }),
        visible = rows.filter((p: any) => p !== null);
      return O({
        month,
        stores,
        store_id: filterStore || null,
        staff: visible,
        staff_options: (staff || []).filter((p: any) => !filterStore ||
          p.staff_store_assignments.some((a: any) => a.store_id === filterStore) ||
          visible.some((v: any) => v.id === p.id))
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
    if (
      [
        "shift_create",
        "shift_update",
        "shift_cancel",
        "attendance_save",
      ].includes(b.action)
    ) {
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
