// Fictitious records only. Demo data is generated for the month being viewed.
window.payrollExample = function (storeId, month, currentMonth, currentDay) {
  const stores = [{ id: 1, name: "長浜店" }, { id: 2, name: "白木原店" }];
  const options = stores.map(s => ({
    id: s.id, display_name: s.id === 1 ? "見本スタッフ A" : "見本スタッフ B", active: true,
  }));
  const wage = 1150;
  const staff = options.map(person => {
    const early = person.id === 1;
    const start = early ? "10:30" : "18:00", end = early ? "15:00" : "22:00";
    const rest = early ? 30 : 0, planned = (early ? 270 : 240) - rest;
    const sampleDays = early ? [1, 4, 8, 14, 20, 26] : [1, 3, 7, 13, 19, 25];
    const days = month > currentMonth ? [] : month === currentMonth
      ? sampleDays.filter(day => day <= currentDay)
      : sampleDays.slice(0, Number(month.slice(5)) % 2 ? 4 : 3);
    const shifts = days.map(day => {
      const date = month + "-" + String(day).padStart(2, "0");
      const completed = early || month !== currentMonth || day !== days.at(-1);
      const pattern = days.indexOf(day) % 4;
      const paid = early ? ["10:30","10:30","10:37","10:15"][pattern] : start;
      const punch = early ? ["10:27","10:37","10:37","10:14"][pattern] : start;
      const exit = early ? ["15:07","14:52","15:31","15:00"][pattern] : end;
      const stamp = time => date + "T" + time + ":00+09:00";
      const minutes = (Date.parse(stamp(exit))-Date.parse(stamp(paid)))/60000-rest;
      return {
        id: person.id * 100 + day, store_id: person.id, staff_id: person.id, shift_date: date,
        scheduled_start: start, scheduled_end: end, clock_in: stamp(paid), pay_scheduled_at: stamp(start),
        clock_in_recorded_at:stamp(punch), pay_attempt_at:early && pattern === 1 ? stamp("10:29") : null,
        pay_start_review:early && [1,3].includes(pattern) ? "confirmed" : "normal",
        clock_out: completed ? stamp(exit) : null,
        status: completed ? "completed" : "working", break_minutes: rest,
        hourly_wage_snapshot: wage, effective_hourly_wage: wage, actual_minutes: completed ? minutes : null,
        scheduled_minutes: planned, base_pay: completed ? Math.round(minutes*wage/60) : null,
      };
    });
    if (month === currentMonth) {
      for (const day of sampleDays.filter(n => n > currentDay)) {
        shifts.push({
          id: person.id * 100 + day, store_id: person.id, staff_id: person.id,
          shift_date: month + "-" + String(day).padStart(2, "0"),
          scheduled_start: start, scheduled_end: end, status: "scheduled",
          scheduled_minutes: planned, break_minutes: rest, effective_hourly_wage: wage,
          clock_in: null, clock_out: null, actual_minutes: null, base_pay: null
        });
      }
    }
    return {
      ...person, employment_type: "part_time", hourly_wage: wage,
      staff_store_assignments: [{ store_id: person.id, active: true }], shifts,
      actual_minutes: shifts.reduce((sum,x)=>sum+(x.actual_minutes||0),0), scheduled_minutes: shifts.length * planned,
      actual_pay: shifts.reduce((sum,x)=>sum+(x.base_pay||0),0), scheduled_pay: Math.round(shifts.length * planned * wage/60),
    };
  });
  const slips = staff.filter(p=>p.shifts.length && month<currentMonth).map(p=>MachiPayslips.example(p,stores.find(s=>s.id===p.id),month));
  const store_totals = stores.map(s=>{
    const p=staff.find(p=>p.id===s.id), slip=slips.find(r=>r.store_id===s.id);
    return {...s,people:p.shifts.length?1:0,minutes:p.actual_minutes,estimate:p.shifts.length?p.actual_pay:null,
      issued:slip?1:0,gross:slip?.statement.gross||0,employer:slip?.statement.employer||0};
  });
  const picked=staff.filter(p=>!storeId||p.id===storeId);
  return { month, store_id: storeId || null, stores, staff:picked, staff_options: options.filter(p=>!storeId||p.id===storeId),store_totals,slips };
};
