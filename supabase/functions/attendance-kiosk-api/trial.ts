// On this route the only writable attendance records are practice events.
export async function trialAttendance(sb: any, b: any, device: any, staffId: number, face: boolean) {
  if (b.action !== "status") {
    const { data, error } = await sb.rpc("record_attendance_trial", {
      p_device: device.id, p_staff: staffId, p_action: b.action, p_request: b.request_id,
      p_attempt: b.attempt_id || null, p_method: face ? "face" : "pin",
    });
    if (error) return { status: 409, error: error.code === "P0001" ? error.message : "記録を確認できません。現在の試験打刻の状態を確認してください" };
    return { ok: true, trial: true, effective_at: data.effective_at, recorded_at: data.recorded_at, needs_review: data.needs_review };
  }
  const { data: person, error: pe } = await sb.from("staff_store_assignments")
    .select("staff_roster!inner(id,display_name,active)").eq("staff_id", staffId)
    .eq("store_id", device.store_id).eq("active", true).eq("staff_roster.active", true).maybeSingle();
  if (pe) throw pe;
  if (!person) return { status: 403, error: "この店舗のスタッフを確認してください" };
  const { data, error } = await sb.from("attendance_trial_punches").select("action,effective_at")
    .eq("store_id", device.store_id).eq("staff_id", staffId).order("recorded_at", {ascending:false}).limit(1).maybeSingle();
  if (error) throw error;
  return { trial:true, person:person.staff_roster, current:{working:!!data && data.action !== "clock_out",
    on_break:data?.action === "break_start"}, shifts:[] };
}
