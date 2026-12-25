import { createClient } from "https://esm.sh/@supabase/supabase-js@2.95.0";

import {canDeliver,storeRoles} from "./setup.ts";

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
      const {data:setup,error:setupError}=await sb.from("staff_setup_requests")
        .select("staff_id,state,expires_at,expected_name,expected_roles").eq("state","ready")
        .in("staff_id",ids.length ? ids : [-1]);
      if (setupError) throw setupError;
      return out({
        stores,
        company_admin: companyAdmin,
        staff: visible.map((x: any) => ({
          ...x,
          staff_store_assignments:x.staff_store_assignments.filter((a:any)=>storeIds.includes(a.store_id)),
          kiosk_pin_set: ready.has(x.id),
          can_edit: manages(x.staff_store_assignments),
          setup_ready: canDeliver(x,setup?.find((a:any)=>a.staff_id===x.id),storeIds),
        })),
      });
    }
    if (req.method !== "POST") return out({ error: "未対応の操作です" }, 405);
    const b = await req.json(),
      action = String(b.action || ""),
      id = Number(b.staff_id || 0);
    const name = String(b.display_name || "").trim(),
      type =
        b.employment_type === "excluded" ? "excluded" :
          b.employment_type === "fixed_salary" ? "fixed_salary" : "part_time";
    const wage = type === "part_time" ? Number(b.hourly_wage ?? 0) : 0,
      salary = type === "fixed_salary" ? Number(b.monthly_salary ?? 0) : 0;
    const assignments = Array.isArray(b.assignments) ? b.assignments : [],
      pin = String(b.kiosk_pin || "").trim();


    if (action === "deliver_setup" && Object.keys(b).some(key=>!["action","staff_id"].includes(key)))
      return out({error:"承認時の宛先と役割は変更できません"},400);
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
    if (action === "invite" || action === "deliver_setup") {
      const approved = action === "deliver_setup";
      if (!Number.isSafeInteger(id) || id<=0) return out({error:"スタッフを選択してください"},400);
      const {data:person,error} = await sb.from("staff_roster")
        .select("id,active,display_name,auth_user_id,staff_store_assignments(store_id,role,active)")
        .eq("id",id).eq("company_id",companyId).eq("active",true).maybeSingle();
      if (error) throw error;
      if (!person) return out({error:"スタッフが見つかりません"},404);
      if (person.auth_user_id) return out({error:"このスタッフは既にログイン連携済みです"},409);
      const roles=storeRoles(person);
      if (!Object.keys(roles).length || Object.keys(roles).some(s=>!storeIds.includes(Number(s))))
        return out({error:"勤務店舗を確認してください"},403);
      let email=String(b.email || "").trim().toLowerCase();
      if (action==="invite" && b.join_ticket) {
        const {data:request,error:requestError}=await sb.from("staff_join_requests")
          .select("store_id,display_name,email").eq("id",b.join_ticket).eq("sending_for",id)
          .gt("created_at",new Date(Date.now()-7*86400000).toISOString()).maybeSingle();
        if (requestError) throw requestError;
        const normalName=(s:string)=>s.normalize("NFKC").replace(/\s/g,"");
        if (!request || request.email!==email || normalName(request.display_name)!==normalName(person.display_name)
          || roles[request.store_id]!=="staff" || Object.values(roles).some(role=>role!=="staff"))
          return out({error:"申請内容または名簿が変更されています"},409);
      }
      if (approved) {
        const {data:approval,error:readError}=await sb.from("staff_setup_requests")
          .select("staff_id,state,expires_at,expected_name,expected_roles").eq("staff_id",id).maybeSingle();
        if (readError) throw readError;
        if (!canDeliver(person,approval,storeIds)) return out({error:"有効な初回招待がありません"},403);
        const {data:claimed,error:claimError}=await sb.from("staff_setup_requests").update({state:"sending"})
          .eq("staff_id",id).eq("state","ready").eq("expected_name",person.display_name)
          .eq("expected_roles",JSON.stringify(roles)).gt("expires_at",new Date().toISOString())
          .select("recipient").maybeSingle();
        if (claimError) throw claimError;
        if (!claimed) return out({error:"送信済みか、承認期限を過ぎています"},409);
        email=claimed.recipient;
      } else {
        if (!companyAdmin && !manages(person.staff_store_assignments))
          return out({error:"管理者の招待はオーナーが行ってください"},403);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length>254)
          return out({error:"メールアドレスを確認してください"},400);
      }
      const {data:invited,error:inviteError}=await sb.auth.admin.inviteUserByEmail(email,{
        redirectTo:"https://machi-order.pages.dev/reset-password.html",
        data:{display_name:person.display_name},
      });
      if (inviteError || !invited?.user?.id || invited.user.email?.toLowerCase()!==email) {
        if (approved) await sb.from("staff_setup_requests").update({state:"failed"})
          .eq("staff_id",id).eq("state","sending");
        const msg=String(inviteError?.message || "");
        const detail=/email address not authorized|not authorized to send|email_address_not_authorized/i.test(msg+" "+inviteError?.code)
          ? "この宛先には現在のメール配信設定で送れません。管理者が送信元の設定を確認してください。"
          : inviteError?.status===429 ? "メール送信の上限に達しました。時間をおいてから管理者にご相談ください。"
          : "招待を送れませんでした。アカウントの登録状況とメール配信設定を確認してください。";
        return out({error:detail},409);
      }
      const {error:linkError}=await sb.rpc("link_staff_invitation",{
        p_company:companyId,p_staff:id,p_account:invited.user.id,p_actor:user.id,p_roles:roles,p_approved:approved,
      });
      if (linkError) {
        console.error("staff_invite_link_failed",id,linkError.code);
        return out({error:"メール送信後に連携が止まりました。再送せず、管理者に連絡してください。"},409);
      }
      return out({ok:true,invite_sent:true});
    }
    if (["create", "update"].includes(action)) {
      if (type==="excluded" && (!companyAdmin || !assignments.length || assignments.some((a:any)=>a.role!=="owner")))
        return out({error:"給与計算の対象外にできるのは全勤務店でオーナーの方だけです"},403);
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
      return await persistRoster(row);
    }
    if (["deactivate","reactivate"].includes(action) && id) return await persistRoster({});
    async function persistRoster(row: Record<string,unknown>) {
      const {data,error}=await sb.rpc("save_staff_roster_stores",{
        p_company:companyId,p_staff:id,p_row:row,p_assignments:assignments,p_action:action,p_actor:user.id,p_pin:pin
      });
      if(error){
        const message=/^(この色は|最後のオーナー|復職する店舗|給与計算の対象外)/.test(error.message)?error.message:
          error.code==="23505"?"同じ名前のスタッフが登録済みです":"名簿を保存できませんでした";
        return out({error:message},409);
      }
      return out({ok:true,staff:data});
    }
    return out({ error: "未対応の操作です" }, 400);
  } catch (e) {
    console.error(e);
    return out({ error: "処理できませんでした" }, 400);
  }
});
