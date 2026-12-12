import { createClient } from "https://esm.sh/@supabase/supabase-js@2.95.0";

const H = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization,content-type,apikey",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};
const out = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: H });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: H });
  try {
    const auth = req.headers.get("Authorization") || "";
    const userClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: auth } } },
    );
    const {
      data: { user },
    } = await userClient.auth.getUser();
    if (!user) return out({ error: "ログインが必要です" }, 401);
    const sb = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const { data: members } = await sb
      .from("store_memberships")
      .select("store_id,role")
      .eq("user_id", user.id)
      .eq("active", true);
    const permitted = (members || []).filter((x: any) =>
      ["manager", "owner", "admin"].includes(x.role),
    );
    if (!permitted.length) return out({ error: "店長権限が必要です" }, 403);
    const { data: baseStore } = await sb
      .from("stores")
      .select("brand_id")
      .eq("id", permitted[0].store_id)
      .single();
    const { data: brand } = await sb
      .from("brands")
      .select("company_id")
      .eq("id", baseStore!.brand_id)
      .single();
    const companyId = brand!.company_id;
    const { data: companyBrands } = await sb
      .from("brands")
      .select("id")
      .eq("company_id", companyId);
    const { data: companyStores } = await sb
      .from("stores")
      .select("id,name,brand_id")
      .in(
        "brand_id",
        (companyBrands || []).map((x: any) => x.id),
      );
    const companyAdmin = permitted.some((m: any) => ["owner","admin"].includes(m.role) &&
      companyStores?.some((s: any) => s.id === m.store_id));
    const stores = (companyStores || []).filter((s: any) => companyAdmin || permitted.some((m: any) => m.store_id === s.id));
    const storeIds = stores.map((s: any) => s.id);
    const manages = (rows: any[]) => companyAdmin || (rows.length>0 && rows.every(a => storeIds.includes(a.store_id) && a.role === "staff"));
    if (!storeIds.length) return out({ error: "店舗情報がありません" }, 403);

    if (req.method === "GET") {
      const { data: staff, error } = await sb
        .from("staff_roster")
        .select("*,staff_store_assignments(id,store_id,role,active)")
        .eq("company_id", companyId)
        .order("active", { ascending: false })
        .order("display_name");
      if (error) throw error;
      const visible = (staff || []).filter((p:any) => companyAdmin || p.staff_store_assignments.some((a:any) => storeIds.includes(a.store_id)));
      const ids = visible.map((x: any) => x.id);
      const { data: pins } = ids.length
        ? await sb
            .from("staff_kiosk_credentials")
            .select("staff_id")
            .in("staff_id", ids)
        : { data: [] };
      const ready = new Set((pins || []).map((x: any) => x.staff_id));
      return out({
        stores,
        staff: visible.map((x: any) => ({
          ...x,
          staff_store_assignments:x.staff_store_assignments.filter((a:any)=>storeIds.includes(a.store_id)),
          kiosk_pin_set: ready.has(x.id),
        })),
      });
    }
    if (req.method !== "POST") return out({ error: "未対応の操作です" }, 405);
    const b = await req.json(),
      action = String(b.action || ""),
      id = Number(b.staff_id || 0);
    const name = String(b.display_name || "").trim(),
      type =
        b.employment_type === "fixed_salary" ? "fixed_salary" : "part_time";
    const wage = type === "part_time" ? Number(b.hourly_wage ?? 0) : 0,
      salary = type === "fixed_salary" ? Number(b.monthly_salary ?? 0) : 0;
    const assignments = Array.isArray(b.assignments) ? b.assignments : [],
      pin = String(b.kiosk_pin || "").trim();


    if (!companyAdmin && id && ["invite","resend_access","update","deactivate","reactivate"].includes(action)) {
      const {data: assigned,error}=await sb.from("staff_store_assignments").select("store_id,role,active").eq("staff_id",id);
      if(error)throw error;
      // Cross-store staff and management roles are administered by the owner.
      if(!manages(assigned||[]))return out({error:"このスタッフの変更はオーナーが行ってください"},403);
    }
    if (!companyAdmin && ["create","update"].includes(action) && assignments.some((a:any)=>a.role!=="staff"))
      return out({error:"管理権限の付与はオーナーが行ってください"},403);
    if (action === "resend_access") {
      if (!Number.isSafeInteger(id) || id <= 0)
        return out({ error: "スタッフを選択してください" }, 400);
      const { data: person, error: personError } = await sb
        .from("staff_roster")
        .select("id,auth_user_id,staff_store_assignments(store_id,active)")
        .eq("id", id)
        .eq("company_id", companyId)
        .eq("active", true)
        .maybeSingle();
      if (personError) throw personError;
      if (!person?.auth_user_id) return out({ error: "ログイン連携済みのスタッフを選択してください" }, 400);
      const assigned = (person.staff_store_assignments || []).some((x: any) => x.active && storeIds.includes(x.store_id));
      if (!assigned) return out({ error: "勤務店舗が登録されていません" }, 400);
      const { data: account, error: accountError } = await sb.auth.admin.getUserById(person.auth_user_id);
      if (accountError || !account?.user?.email)
        return out({ error: "ログイン用メールアドレスを確認できませんでした" }, 409);
      const { error: sendError } = await sb.auth.resetPasswordForEmail(account.user.email, {
        redirectTo: "https://machi-order.pages.dev/reset-password.html",
      });
      if (sendError) {
        console.error("staff access resend failed", sendError.message);
        return out({ error: "設定メールを送れませんでした。しばらく待って再度お試しください" }, 429);
      }
      await sb.from("audit_logs").insert({
        company_id: companyId,
        user_id: user.id,
        action: "staff_access_email_resent",
        entity_type: "staff_roster",
        entity_id: String(id),
        details: { stores: (person.staff_store_assignments || []).filter((x: any) => x.active).map((x: any) => x.store_id) },
      });
      return out({ ok: true, sent: true });
    }
    if (action === "invite") {
      const email = String(b.email || "").trim().toLowerCase();
      if (!id || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
        return out({ error: "スタッフIDと有効なメールアドレスを確認してください" }, 400);
      const { data: person, error: personError } = await sb
        .from("staff_roster")
        .select("id,display_name,auth_user_id,staff_store_assignments(store_id,role,active)")
        .eq("id", id)
        .eq("company_id", companyId)
        .eq("active", true)
        .maybeSingle();
      if (personError) throw personError;
      if (!person) return out({ error: "スタッフが見つかりません" }, 404);
      if (person.auth_user_id) return out({ error: "このスタッフは既にログイン連携済みです" }, 409);
      const assigned = (person.staff_store_assignments || []).filter((x: any) => x.active && storeIds.includes(x.store_id));
      if (!assigned.length) return out({ error: "勤務店舗を先に登録してください" }, 400);
      const { data: invited, error: inviteError } = await sb.auth.admin.inviteUserByEmail(email, {
        redirectTo: "https://machi-order.pages.dev/reset-password.html",
        data: { display_name: person.display_name },
      });
      if (inviteError) {
        console.error("staff invite failed", inviteError.message);
        return out({ error: "招待メールを送れませんでした。メールアドレスが既存アカウントでないか、招待設定を確認してください" }, 409);
      }
      const memberships = assigned.map((x: any) => ({
        user_id: invited.user.id,
        store_id: x.store_id,
        role: ["manager", "owner"].includes(x.role) ? x.role : "staff",
        active: true,
      }));
      const { error: membershipError } = await sb
        .from("store_memberships")
        .upsert(memberships, { onConflict: "user_id,store_id" });
      if (membershipError) throw membershipError;
      const { data: linked, error: linkError } = await sb
        .from("staff_roster")
        .update({ auth_user_id: invited.user.id, updated_at: new Date().toISOString() })
        .eq("id", id)
        .eq("company_id", companyId)
        .select("id,display_name,auth_user_id")
        .single();
      if (linkError) throw linkError;
      await sb.from("audit_logs").insert({
        company_id: companyId,
        user_id: user.id,
        action: "staff_invite_sent",
        entity_type: "staff_roster",
        entity_id: String(id),
        details: { display_name: person.display_name, stores: assigned.map((x: any) => x.store_id) },
      });
      return out({ ok: true, staff: linked, invite_sent: true });
    }
    if (["create", "update"].includes(action)) {
      if (!name || name.length > 80 || wage < 0 || salary < 0)
        return out({ error: "氏名・給与を確認してください" }, 400);
      if (pin && !/^[0-9]{4,8}$/.test(pin))
        return out(
          { error: "打刻用暗証番号は4〜8桁の数字にしてください" },
          400,
        );
      if (!assignments.length)
        return out({ error: "勤務店舗を1つ以上選んでください" }, 400);
      if (assignments.some((x: any) => !storeIds.includes(Number(x.store_id))))
        return out({ error: "編集できない店舗が含まれています" }, 403);
      if (b.shift_color !== undefined && !/^#[0-9a-f]{6}$/i.test(String(b.shift_color)))
        return out({error:"表示色を選んでください"},400);
      const row = {
        ...(b.shift_color === undefined ? {} : {shift_color:String(b.shift_color).toLowerCase()}),
        company_id: companyId,
        display_name: name,
        employment_type: type,
        hourly_wage: wage,
        monthly_salary: salary,
        nationality: b.nationality ? String(b.nationality).slice(0, 80) : null,
        note: b.note ? String(b.note).slice(0, 500) : null,
        active: true,
        left_on: null,
        updated_at: new Date().toISOString(),
      };
      let saved: any, error: any;
      if (action === "create")
        ({ data: saved, error } = await sb
          .from("staff_roster")
          .insert(row)
          .select()
          .single());
      else {
        if (!id) return out({ error: "スタッフIDが必要です" }, 400);
        ({ data: saved, error } = await sb
          .from("staff_roster")
          .update(row)
          .eq("id", id)
          .eq("company_id", companyId)
          .select()
          .single());
      }
      if (error)
        return out(
          {
            error:
              error.code === "23505"
                ? "同じ名前のスタッフが登録済みです"
                : "保存できませんでした",
          },
          409,
        );
      await sb
        .from("staff_store_assignments")
        .update({ active: false, updated_at: new Date().toISOString() })
        .eq("staff_id", saved.id);
      const rows = assignments.map((x: any) => ({
        staff_id: saved.id,
        store_id: Number(x.store_id),
        role: ["manager", "owner"].includes(x.role) ? x.role : "staff",
        active: true,
        updated_at: new Date().toISOString(),
      }));
      const { error: ae } = await sb
        .from("staff_store_assignments")
        .upsert(rows, { onConflict: "staff_id,store_id" });
      if (ae) throw ae;
      if (pin) {
        const { error: pe } = await sb.rpc("set_staff_kiosk_pin", {
          p_staff_id: saved.id,
          p_pin: pin,
          p_updated_by: user.id,
        });
        if (pe) throw pe;
      }
      await sb
        .from("audit_logs")
        .insert({
          company_id: companyId,
          user_id: user.id,
          action: "staff_" + action,
          entity_type: "staff_roster",
          entity_id: String(saved.id),
          details: {
            display_name: name,
            assignments: rows,
            kiosk_pin_changed: !!pin,
          },
        });
      return out({ ok: true, staff: saved });
    }
    if (["deactivate", "reactivate"].includes(action)) {
      if (!id) return out({ error: "スタッフIDが必要です" }, 400);
      const active = action === "reactivate";
      const { data, error } = await sb
        .from("staff_roster")
        .update({
          active,
          left_on: active ? null : new Date().toISOString().slice(0, 10),
          updated_at: new Date().toISOString(),
        })
        .eq("id", id)
        .eq("company_id", companyId)
        .select()
        .maybeSingle();
      if (error) throw error;
      if (!data) return out({ error: "スタッフが見つかりません" }, 404);
      await sb
        .from("staff_store_assignments")
        .update({ active, updated_at: new Date().toISOString() })
        .eq("staff_id", id);
      await sb
        .from("audit_logs")
        .insert({
          company_id: companyId,
          user_id: user.id,
          action: "staff_" + action,
          entity_type: "staff_roster",
          entity_id: String(id),
          details: { display_name: data.display_name },
        });
      return out({ ok: true });
    }
    return out({ error: "未対応の操作です" }, 400);
  } catch (e) {
    console.error(e);
    return out({ error: "処理できませんでした" }, 400);
  }
});
