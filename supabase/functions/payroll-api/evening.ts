export async function eveningBoard(db: any, store: number, date: string) {
  const end = new Date(date + "T00:00:00Z");
  end.setUTCDate(end.getUTCDate() + 6);
  const [plan, roster, skills, shifts, legacy] = await Promise.all([
    db.rpc("evening_staffing_week_v2", {p_store:store,p_start:date}),
    db.from("staff_store_assignments").select("staff_id,staff_roster!inner(display_name,auth_user_id,active)").eq("store_id",store).eq("active",true).eq("staff_roster.active",true),
    db.from("evening_staff_skills").select("staff_id,skill,revision").eq("store_id",store),
    db.from("work_shifts").select("roster_staff_id,user_id,shift_date,scheduled_start,scheduled_end").eq("store_id",store)
      .in("status",["scheduled","working","completed"]).gte("shift_date",date).lte("shift_date",end.toISOString().slice(0,10)),
    db.from("staff_shift_capabilities").select("user_id").eq("store_id",store).eq("capability_code","night_solo").eq("allowed",true),
  ]);
  for (const result of [plan,roster,skills,shifts,legacy]) if (result.error) throw result.error;
  const byId = new Map(skills.data.map((r: any) => [r.staff_id,r]));
  const solo = new Set(legacy.data.map((r: any) => r.user_id));
  const byUser = new Map(roster.data.map((r: any) => [r.staff_roster.auth_user_id,r.staff_id]));
  const staff = roster.data.map((r: any) => {
    const skill: any = byId.get(r.staff_id);
    return {id:r.staff_id,name:r.staff_roster.display_name,skill:skill?.skill ?? (solo.has(r.staff_roster.auth_user_id)?"solo":"unset"),revision:skill?.revision ?? 0};
  }).sort((a: any,b: any) => a.name.localeCompare(b.name,"ja"));
  return {days:plan.data,staff,shifts:shifts.data.map((s: any) => ({
    staff_id:s.roster_staff_id ?? (s.user_id ? byUser.get(s.user_id) : null),date:s.shift_date,start:s.scheduled_start,end:s.scheduled_end,
  }))};
}
