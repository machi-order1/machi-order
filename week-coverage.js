// Compare the scheduled people with the simultaneous requirements between each boundary.
export function lunchStatus(board, date) {
  const dow=new Date(date+"T12:00:00Z").getUTCDay();
  const slots=new Map();
  for(const r of [...board.requirements.filter(r=>r.day_of_week===dow),...board.overrides.filter(r=>r.work_date===date)]){
    slots.set([r.start_time,r.end_time,r.required_skill_code].join("/"),r);
  }
  const required=[...slots.values()].filter(r=>r.required_staff>0);
  const shifts=board.shifts.filter(s=>s.date===date&&s.start&&s.end);
  const edges=[...new Set([...required.flatMap(r=>[r.start_time,r.end_time]),...shifts.flatMap(s=>[s.start,s.end])].map(t=>t.slice(0,5)))].sort();
  const blocks=[];
  for(let i=1;i<edges.length;i++){
    const start=edges[i-1],end=edges[i];
    const need=required.filter(r=>r.start_time.slice(0,5)<=start&&r.end_time.slice(0,5)>=end).reduce((n,r)=>n+r.required_staff,0);
    if(!need)continue;
    const ids=new Set(shifts.filter(s=>s.start.slice(0,5)<=start&&s.end.slice(0,5)>=end).map(s=>s.staff_id).filter(Boolean));
    const people=board.staff.filter(p=>ids.has(p.id));
    const trainerMissing=people.some(p=>p.skill==="trainee")&&!people.some(p=>p.skill==="trainer");
    blocks.push({start,end,need,people,missing:Math.max(0,need-ids.size),trainerMissing});
  }
  return blocks;
}
