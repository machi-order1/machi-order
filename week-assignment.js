import {fits} from "./evening-coverage.js";

export const openingKey = slot => [slot.date,slot.start,slot.end,slot.period].join("/");
const intersects = (s,slot) => s.date === slot.date && s.start && s.end &&
  s.start.slice(0,5) < slot.end && s.end.slice(0,5) > slot.start;

export function assignmentPlan(board, selected, person) {
  const parts = [], runs = [], warnings = new Set(), errors = [];
  const ordered = [...selected].sort((a,b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  for (const slot of ordered) {
    const when = slot.date.slice(5).replace("-","/") + " " + slot.start + "〜" + slot.end;
    const roles = slot.roles.map(role => role.replace(/ \d+人$/,""));
    const role = roles.find(role => role === "スタッフ" || fits(role,person.skill));
    const occupied = board.shifts.filter(s => intersects(s,slot));
    if (!role) errors.push(when + "は" + roles.join("・") + "が必要です。");
    else if (occupied.some(s => s.staff_id === person.id)) errors.push(when + "は本人の勤務と重なります。");
    const reply = person.user && board.availability.find(a => a.user_id === person.user && a.work_date === slot.date);
    if (reply?.preference === "unavailable") warnings.add(when + "は休み希望");
    else if (reply && ((reply.available_from && reply.available_from.slice(0,5) > slot.start) ||
      (reply.available_to && reply.available_to.slice(0,5) < slot.end))) warnings.add(when + "は提出時間外");
    parts.push({date:slot.date,start:slot.start,end:slot.end,period:slot.period,role,occupied:occupied.length});
    const previous = runs.at(-1);
    if (previous?.date === slot.date && previous.end === slot.start && previous.period === slot.period &&
      (slot.period === "lunch" || previous.role === role)) previous.end = slot.end;
    else runs.push({date:slot.date,start:slot.start,end:slot.end,period:slot.period,role});
  }
  return {parts,runs,warnings:[...warnings],errors};
}
