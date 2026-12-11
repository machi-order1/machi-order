export const modes = {solo:"通常営業",training:"新人研修",pair:"忙しい日",closed:"夜休み"};
export const skills = {unset:"未設定",trainee:"研修中",support:"通常勤務可（補助）",solo:"ワンオペ可",trainer:"指導・ワンオペ可"};
export const defaults = {
  solo: {lead:1, trainer:0, support:0, trainee:0},
  training: {lead:0, trainer:1, support:0, trainee:1},
  pair: {lead:1, trainer:0, support:1, trainee:0},
  closed: {},
};
// Assign the more narrowly qualified roles first. A trainer can also cover a lead or support slot.
export const roleNames = {trainer:"指導担当",lead:"責任者",support:"通常スタッフ",trainee:"新人"};
export function requiredRoles(day) {
  const counts = day.role_counts ?? defaults[day.mode];
  const single = counts.lead === 1 && Object.values(counts).reduce((a,b)=>a+b,0) === 1;
  return Object.entries(roleNames).filter(([key])=>counts[key]>0)
    .map(([key,label])=>({key,label:key==="lead" && single?"ワンオペ担当":label,count:counts[key]}));
}
export function validCounts(counts) {
  return Object.keys(roleNames).every(key=>Number.isInteger(counts[key]) && counts[key]>=0 && counts[key]<=9999)
    && counts.lead + counts.trainer > 0 && (counts.trainee === 0 || counts.trainer > 0);
}

export function fits(role, skill) {
  if (role==="新人") return skill==="trainee";
  if (role==="指導担当") return skill==="trainer";
  if (role==="通常スタッフ") return ["trainer","solo","support"].includes(skill);
  return ["trainer","solo"].includes(skill);
}

export function coverage(day, shifts, staff) {
  const start=day.starts.slice(0,5), end=day.ends.slice(0,5);
  const skillsById=new Map(staff.map(person=>[person.id,person.skill]));
  const relevant=shifts.filter(s=>s.date===day.work_date && s.start && s.end &&
    s.start.slice(0,5)<end && s.end.slice(0,5)>start);
  const edges=new Set([start,end]);
  for(const shift of relevant) {
    for(const t of [shift.start,shift.end].map(t=>t.slice(0,5))) if(t>start && t<end) edges.add(t);
  }
  const times=[...edges].sort(), gaps=[];
  for(let i=0;i<times.length-1;i++) {
    const t=times[i], until=times[i+1];
    const people=new Set(relevant.filter(s=>s.start.slice(0,5)<=t && s.end.slice(0,5)>=until).map(s=>s.staff_id));
    const missing=[];
    for(const role of requiredRoles(day)) {
      let remaining=role.count;
      for(const id of people) {
        if (!fits(role.label,skillsById.get(id))) continue;
        people.delete(id);
        if (--remaining===0) break;
      }
      if(remaining>0) missing.push(role.label+(remaining>1?" "+remaining+"人":""));
    }
    if(missing.length) {
      const last=gaps.at(-1);
      if(last && last.end===t && last.roles.join()===missing.join()) last.end=until;
      else gaps.push({start:t,end:until,roles:missing});
    }
  }
  return {relevant,gaps};
}
