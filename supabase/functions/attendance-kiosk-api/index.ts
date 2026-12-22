import { createClient } from "https://esm.sh/@supabase/supabase-js@2.95.0";
import { managerRequests, staffRequests } from "./requests.ts";
import { faceAction } from "./faces.ts";
import { MODEL } from "./face-match.js";
import { submitArrivalReport, manageArrivalReports } from "./arrival-reports.ts";
import { trialAttendance } from "./trial.ts";

const H = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization,content-type,apikey,x-kiosk-token",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};
const out = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: H });
const hex = (bytes: Uint8Array) =>
  Array.from(bytes)
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
const sha = async (value: string) =>
  hex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
  );
const token = () => {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
};
const day = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(
    new Date(),
  );

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: H });
  try {
    const sb = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const authorization = req.headers.get("Authorization") || "";
    let personalUserId: string | null = null;
    let manager: any = null,
      companyId = 0,
      companyStoreIds: number[] = [];
    if (authorization) {
      const uc = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_ANON_KEY")!,
        { global: { headers: { Authorization: authorization } } },
      );
      const {
        data: { user },
      } = await uc.auth.getUser();
      personalUserId = user?.id || null;
      if (user) {
        const { data: memberships } = await sb
          .from("store_memberships")
          .select("store_id,role")
          .eq("user_id", user.id)
          .eq("active", true)
          .in("role", ["manager", "owner", "admin"]);
        const m = memberships?.[0];
        if (m) {
          const { data: s } = await sb
            .from("stores")
            .select("brand_id")
            .eq("id", m.store_id)
            .single();
          const { data: b } = await sb
            .from("brands")
            .select("company_id")
            .eq("id", s!.brand_id)
            .single();
          const { data: brands } = await sb
            .from("brands")
            .select("id")
            .eq("company_id", b!.company_id);
          const { data: stores } = await sb
            .from("stores")
            .select("id,name")
            .in(
              "brand_id",
              (brands || []).map((x: any) => x.id),
            );
          const companyStores = stores || [];
          const companyAdmin = memberships.some((role: any) => ["owner","admin"].includes(role.role) && companyStores.some((s: any) => s.id === role.store_id));
          manager = { user, stores: companyStores.filter((s: any) => companyAdmin || memberships.some((role: any) => role.store_id === s.id)) };
          companyId = b!.company_id;
          companyStoreIds = manager.stores.map((x: any) => x.id);
        }
      }
    }
    const rawDevice = req.headers.get("x-kiosk-token") || "";
    let device: any = null;
    if (rawDevice) {
      const { data: d } = await sb
        .from("attendance_kiosk_devices")
        .select("id,store_id,device_name")
        .eq("token_hash", await sha(rawDevice))
        .eq("active", true)
        .maybeSingle();
      if (d) {
        device = d;
        await sb
          .from("attendance_kiosk_devices")
          .update({ last_seen_at: new Date().toISOString() })
          .eq("id", d.id);
      }
    }

    if (req.method === "GET") {
      if (manager) {
        const { data: devices } = await sb
          .from("attendance_kiosk_devices")
          .select("id,store_id,device_name,active,last_seen_at,created_at")
          .in("store_id", companyStoreIds)
          .order("created_at");
        return out({ stores: manager.stores, devices: devices || [] });
      }
      if (!device) return out({ error: "この端末は未登録です" }, 401);
      const { data: assigned } = await sb
        .from("staff_store_assignments")
        .select("staff_id")
        .eq("store_id", device.store_id)
        .eq("active", true);
      const ids = (assigned || []).map((x: any) => x.staff_id);
      if (!ids.length)
        return out({
          store_id: device.store_id,
          device_id: device.id,
          device_name: device.device_name,
          staff: [], has_registered_faces: false,
        });
      const { data: staff } = await sb
        .from("staff_roster")
        .select("id,display_name")
        .in("id", ids)
        .eq("active", true)
        .order("display_name");
      const { data: credentials } = await sb
        .from("staff_kiosk_credentials")
        .select("staff_id")
        .in("staff_id", ids);
      const activeIds = (staff || []).map((x: any) => x.id);
      const faces = activeIds.length ? await sb.from("staff_face_templates")
        .select("staff_id", { count: "exact", head: true }).in("staff_id", activeIds).eq("model", MODEL)
        : { count: 0, error: null };
      if (faces.error) throw faces.error;
      const ready = new Set((credentials || []).map((x: any) => x.staff_id));
      return out({
        store_id: device.store_id,
        device_id: device.id,
        device_name: device.device_name,
        has_registered_faces: (faces.count || 0) > 0,
        staff: (staff || []).filter((x: any) => ready.has(x.id)),
      });
    }
    if (req.method !== "POST") return out({ error: "未対応の操作です" }, 405);
    const b = await req.json();
    const requestedAction = String(b.action || "");
    const trialPunch = ["trial_status", "trial_clock_in", "trial_break_start", "trial_break_end", "trial_clock_out"].includes(requestedAction);
    if (b.trial === true && !trialPunch) return out({ error: "試験打刻の画面を開き直してください" }, 409);
    const action = trialPunch ? requestedAction.slice(6) : requestedAction;
    if (["trial_history", "face_attempts", "arrival_report_list", "arrival_report_review"].includes(action)) {
      if (!manager) return out({ error: "店長ログインが必要です" }, 401);
      const {data: memberships, error: membershipError} = await sb.from("store_memberships")
        .select("store_id").eq("user_id", manager.user.id).eq("active", true).in("role", ["owner","admin","manager"]);
      if (membershipError) throw membershipError;
      const allowedIds = (memberships || []).map((m: any) => m.store_id);
      if (action === "arrival_report_list" || action === "arrival_report_review") {
        const result = await manageArrivalReports(sb, b, manager.user.id, allowedIds);
        return out(result.body, result.status);
      }
      if (action === "trial_history") {
        const {data, error} = await sb.from("attendance_trial_punches")
          .select("action,method,started_at,effective_at,recorded_at,needs_review,staff_roster(display_name),stores(name)")
          .in("store_id", allowedIds).order("recorded_at", {ascending:false}).limit(100);
        if (error) throw error;
        return out({ punches: data || [] });
      }

      const { data, error } = await sb.from("attendance_face_attempts")
        .select("id,store_id,started_at,finished_at,outcome,reason,matched_staff_id,verified_staff_id,verified_at")
        .in("store_id", allowedIds).order("started_at", { ascending: false }).limit(100);
      if (error) throw error;
      const ids = [...new Set((data || []).flatMap((x: any) => [x.matched_staff_id, x.verified_staff_id]).filter(Boolean))];
      const { data: people, error: pe } = ids.length ? await sb.from("staff_roster")
        .select("id,display_name").eq("company_id", companyId).in("id", ids) : { data: [], error: null };
      if (pe) throw pe;
      return out({ attempts: data || [], people: people || [], stores: manager.stores });
    }
    if (["request_list", "request_review"].includes(action)) {
      if (!manager) return out({ error: "店長ログインが必要です" }, 401);
      return await managerRequests(sb, b, manager.user.id);
    }

    if (["device_register", "device_revoke", "pin_set"].includes(action)) {
      if (!manager) return out({ error: "店長ログインが必要です" }, 401);
      if (action === "device_register") {
        const storeId = Number(b.store_id || 0),
          name = String(b.device_name || "店舗打刻端末")
            .trim()
            .slice(0, 80);
        if (!companyStoreIds.includes(storeId) || !name)
          return out({ error: "店舗・端末名を確認してください" }, 400);
        const raw = token(),
          { data, error } = await sb
            .from("attendance_kiosk_devices")
            .insert({
              store_id: storeId,
              device_name: name,
              token_hash: await sha(raw),
              created_by: manager.user.id,
            })
            .select("id,store_id,device_name")
            .single();
        if (error) throw error;
        await sb.from("audit_logs").insert({
          company_id: companyId,
          store_id: storeId,
          user_id: manager.user.id,
          action: "attendance_kiosk_register",
          entity_type: "attendance_kiosk_device",
          entity_id: data.id,
          details: { device_name: name },
        });
        return out({ ok: true, device: data, kiosk_token: raw });
      }
      if (action === "device_revoke") {
        const id = String(b.device_id || ""),
          { data, error } = await sb
            .from("attendance_kiosk_devices")
            .update({ active: false, revoked_at: new Date().toISOString() })
            .eq("id", id)
            .in("store_id", companyStoreIds)
            .select("id,store_id")
            .maybeSingle();
        if (error) throw error;
        if (!data) return out({ error: "端末が見つかりません" }, 404);
        return out({ ok: true });
      }
      const staffId = Number(b.staff_id || 0),
        pin = String(b.pin || "");
      const { data: person } = await sb
        .from("staff_roster")
        .select("id,display_name")
        .eq("id", staffId)
        .eq("company_id", companyId)
        .eq("active", true)
        .maybeSingle();
      const { data: assignments, error: assignmentError } = await sb.from("staff_store_assignments")
        .select("store_id").eq("staff_id",staffId).eq("active",true);
      if (assignmentError) throw assignmentError;
      if (!assignments?.length || assignments.some((a: any) => !companyStoreIds.includes(a.store_id)))
        return out({error:"このスタッフの暗証番号を変更する権限がありません"},403);
      if (!person || !/^[0-9]{4,8}$/.test(pin))
        return out({ error: "スタッフ・暗証番号を確認してください" }, 400);
      const { error } = await sb.rpc("set_staff_kiosk_pin", {
        p_staff_id: staffId,
        p_pin: pin,
        p_updated_by: manager.user.id,
      });
      if (error) throw error;
      await sb.from("audit_logs").insert({
        company_id: companyId,
        user_id: manager.user.id,
        action: "staff_kiosk_pin_set",
        entity_type: "staff_roster",
        entity_id: String(staffId),
        details: { display_name: person.display_name },
      });
      return out({ ok: true });
    }

    if (!device) return out({ error: "この端末は未登録です" }, 401);
    if (["face_self_profile", "face_self_enroll", "face_self_delete"].includes(action)) {
      if (!personalUserId) return out({ error: "顔登録には本人の店舗アカウントでログインしてください" }, 401);
      const { data: assignment, error } = await sb.from("staff_store_assignments")
        .select("staff_id,staff_roster!inner(id,display_name,auth_user_id,active)")
        .eq("store_id", device.store_id).eq("active", true)
        .eq("staff_roster.auth_user_id", personalUserId).eq("staff_roster.active", true).maybeSingle();
      if (error) throw error;
      if (!assignment || (b.staff_id != null && assignment.staff_id !== b.staff_id))
        return out({ error: "この店舗の本人名簿に紐づく個人アカウントを使ってください。暗証番号でも顔登録できます。" }, 403);
      const id = assignment.staff_id;
      if (action === "face_self_profile") {
        const { data: registered, error: readError } = await sb.from("staff_face_templates")
          .select("staff_id").eq("staff_id", id).eq("model", MODEL).maybeSingle();
        if (readError) throw readError;
        return out({ person: { id, display_name: (assignment.staff_roster as any).display_name }, enrolled: !!registered });
      }
      const result = await faceAction(sb, { ...b, action: action === "face_self_enroll" ? "face_enroll" : "face_delete" }, device, id);
      const { status, ...body } = result;
      return out(body, status || 200);
    }
    if (action === "arrival_report_submit") {
      const result = await submitArrivalReport(sb, b, device);
      return out(result.body, result.status);
    }
    if (["face_begin", "face_identify", "face_fallback"].includes(action)) {
      const result = await faceAction(sb, b, device);
      const { status, ...body } = result;
      return out(body, status || 200);
    }
    const staffId = Number(b.staff_id || 0),
      pin = String(b.pin || ""),
      faceMode = !!b.attempt_id && !pin &&
        ["status", "clock_in", "break_start", "break_end", "clock_out"].includes(action);
    if (faceMode) {
      // The database checks and consumes the match atomically when saving a practice punch.
      if (action === "status") {
        const { data: match, error } = await sb.from("attendance_face_attempts").select("id")
          .eq("id", b.attempt_id).eq("store_id", device.store_id).eq("device_id", device.id)
          .eq("matched_staff_id", staffId).eq("outcome", "matched").is("verified_at", null)
          .gte("finished_at", new Date(Date.now() - 30000).toISOString()).maybeSingle();
        if (error) throw error;
        if (!match) return out({ error: "もう一度カメラで顔を確認してください" }, 409);
      }
    } else {
      const { data: valid, error: ve } = await sb.rpc("verify_staff_kiosk_pin", {
        p_store_id: device.store_id, p_staff_id: staffId, p_pin: pin,
      });
      if (ve) throw ve;
      if (!valid)
        return out({ error: "暗証番号が違うか、一時的にロックされています" }, 401);
    }
    if (["face_enroll", "face_delete"].includes(action)) {
      const result = await faceAction(sb, b, device, staffId);
      const { status, ...body } = result;
      return out(body, status || 200);
    }
    // A manual PIN may be linked to the preceding failed face attempt for audit.
    let faceLogSaved = true;
    if (action === "status" && b.attempt_id && !faceMode) {
      const { error } = await sb.from("attendance_face_attempts").update({
        verified_staff_id: staffId, verified_at: new Date().toISOString(),
      }).eq("id", String(b.attempt_id)).eq("device_id", device.id)
        .is("verified_staff_id", null)
        .gte("started_at", new Date(Date.now() - (trialPunch ? 600000 : 90000)).toISOString());
      // Failure to save optional face metadata must not block PIN attendance.
      if (error) faceLogSaved = false;
    }
    if (trialPunch) {
      const result = await trialAttendance(sb, { ...b, action }, device, staffId, faceMode);
      const { status, ...body } = result;
      return out({ ...body, face_log_saved: faceLogSaved }, status || 200);
    }
    const { data: person } = await sb
      .from("staff_roster")
      .select("id,display_name,hourly_wage,auth_user_id")
      .eq("id", staffId)
      .eq("active", true)
      .single();
    const storeId = device.store_id,
      today = day();
    if (["request_save", "my_requests"].includes(action))
      return await staffRequests(sb, b, staffId, storeId, today);
    const { data: working } = await sb
      .from("work_shifts")
      .select("*")
      .eq("store_id", storeId)
      .eq("roster_staff_id", staffId)
      .eq("status", "working")
      .is("clock_out", null)
      .maybeSingle();
    const current = working || null;
    if (action === "status") {
      let onBreak = false;
      if (current) {
        const { data: br } = await sb
          .from("work_breaks")
          .select("id")
          .eq("shift_id", current.id)
          .is("ended_at", null)
          .maybeSingle();
        onBreak = !!br;
      }
      const { data: shifts } = await sb
        .from("work_shifts")
        .select(
          "id,shift_date,scheduled_start,scheduled_end,clock_in,clock_out,break_minutes,status",
        )
        .eq("store_id", storeId)
        .eq("roster_staff_id", staffId)
        .eq("shift_date", today)
        .neq("status", "cancelled")
        .order("scheduled_start");
      return out({
        person: { id: person.id, display_name: person.display_name },
        face_log_saved: faceLogSaved,
        current: { working: !!current, on_break: onBreak, shift: current },
        shifts: shifts || [],
      });
    }
    if (["clock_in","break_start","break_end","clock_out"].includes(action)) {
      const {data: receipt,error} = await sb.rpc("record_kiosk_pay_punch", {
        p_device:device.id, p_staff:staffId, p_action:action, p_request:b.request_id || crypto.randomUUID(),
        p_attempt:b.attempt_id || null, p_method:faceMode ? "face" : "pin",
        p_first:b.first_attempt_id || b.attempt_id || null, p_claim:b.pay_claim || "normal", p_claim_time:b.claim_time || null,
      });
      if (error) return out({error:error.message},409);
      if (action === "clock_in") {
        const {data: shift} = await sb.from("work_shifts").select("clock_in,pay_start_review").eq("id",receipt.shift_id).single();
        return out({ok:true,effective_at:receipt.recorded_at,recorded_at:receipt.recorded_at,
          pay_start_at:shift?.clock_in,needs_review:shift && ["early_work","clock_delay","check_time"].includes(shift.pay_start_review)});
      }
      return out({ok:true,effective_at:receipt.effective_at,recorded_at:receipt.recorded_at});
    }
    return out({ error: "未対応の操作です" }, 400);
  } catch (e) {
    console.error(e);
    return out({ error: "処理できませんでした" }, 400);
  }
});
