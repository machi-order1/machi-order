// The older auto-scheduler uses auth user IDs. Roster-only staff can still be
// assigned from the evening board, through the existing roster shift writer.
export async function eveningSlots(db:any, store:number, start:string) {
  const [plan,staff,level,legacy] = await Promise.all([
    db.rpc("evening_staffing_week_v2",{p_store:store,p_start:start}),
    db.from("staff_store_assignments").select("staff_id,staff_roster!inner(auth_user_id,active)").eq("store_id",store).eq("active",true).eq("staff_roster.active",true),
    db.from("evening_staff_skills").select("staff_id,skill").eq("store_id",store),
    db.from("staff_shift_capabilities").select("user_id").eq("store_id",store).eq("capability_code","night_solo").eq("allowed",true),
  ]);
  for(const response of [plan,staff,level,legacy]) if(response.error) throw response.error;
  const levels=new Map(level.data.map((s:any)=>[s.staff_id,s.skill]));
  const veteran=new Set(legacy.data.map((s:any)=>s.user_id));
  const capabilities=new Set<string>();
  for(const s of staff.data) {
    const uid=s.staff_roster.auth_user_id;
    const staffKey="roster-"+s.staff_id;
    const skill=levels.get(s.staff_id) ?? (veteran.has(uid)?"solo":"unset");
    const roles:Record<string,string[]>={trainer:["lead","trainer","support"],solo:["lead","support"],support:["support"],trainee:["trainee"]};
    for(const role of roles[String(skill)]||[]){
      capabilities.add(staffKey+"|night_"+role);
      if(uid)capabilities.add(uid+"|night_"+role);
    }
  }
  const order = ["trainer","lead","support","trainee"];
  const slots=plan.data.flatMap((day:any)=>order.filter(role=>day.role_counts[role]>0).map(role=>({
    work_date:day.work_date,start_time:day.starts,end_time:day.ends,
    required_staff:day.role_counts[role],required_skill_code:"night_"+role,
  })));
  return {slots,capabilities};
}
export function eveningDraftAllowed(d:any,plan:Awaited<ReturnType<typeof eveningSlots>>) {
  if(!String(d.required_skill_code || "").startsWith("night_")) return true;
  const skill=d.required_skill_code==="night_solo"?"night_lead":d.required_skill_code;
  return plan.capabilities.has(d.user_id+"|"+skill) && plan.slots.some((s:any)=>s.work_date===d.shift_date &&
    s.required_skill_code===skill && d.scheduled_start.slice(0,5)===s.start_time.slice(0,5) && d.scheduled_end.slice(0,5)===s.end_time.slice(0,5));
}

export function excessEveningDrafts(drafts:any[], plan:Awaited<ReturnType<typeof eveningSlots>>) {
  const capacity=new Map<string,number>(plan.slots.map((s:any)=>[s.work_date+"|"+s.required_skill_code,s.required_staff]));
  return drafts.filter(d=>{
    if(!String(d.required_skill_code||"").startsWith("night_")) return false;
    const role=d.required_skill_code==="night_solo"?"night_lead":d.required_skill_code;
    const key=d.shift_date+"|"+role;
    const remaining=(capacity.get(key)??0)-1;
    capacity.set(key,remaining);
    return remaining<0;
  });
}
