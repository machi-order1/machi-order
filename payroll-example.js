// Fictitious records only. Demo data is generated for the month being viewed.
window.payrollExample = function (storeId, month, currentMonth, currentDay) {
  const stores = [{ id: 1, name: "長浜店" }, { id: 2, name: "白木原店" }];
  const options = stores.map(s => ({
    id: s.id, display_name: s.id === 1 ? "見本スタッフ A" : "見本スタッフ B", active: true,
  }));
  const wage = 1150;
  const staff = options.map(person => {
    const early = person.id === 1;
    const start = early ? "11:00" : "18:00", end = early ? "15:00" : "22:00";
    const rest = early ? 30 : 0, minutes = 240 - rest, pay = Math.round(minutes * wage / 60);
    const sampleDays = early ? [1, 4, 8, 14, 20, 26] : [1, 3, 7, 13, 19, 25];
    const days = month > currentMonth ? [] : month === currentMonth
      ? sampleDays.filter(day => day <= currentDay)
      : sampleDays.slice(0, Number(month.slice(5)) % 2 ? 4 : 3);
    const shifts = days.map(day => {
      const date = month + "-" + String(day).padStart(2, "0");
      const completed = early || month !== currentMonth || day !== days.at(-1);
      return {
        id: person.id * 100 + day, store_id: person.id, staff_id: person.id, shift_date: date,
        scheduled_start: start, scheduled_end: end, clock_in: date + "T" + start + ":00+09:00",
        clock_out: completed ? date + "T" + end + ":00+09:00" : null,
        status: completed ? "completed" : "working", break_minutes: rest,
        hourly_wage_snapshot: wage, effective_hourly_wage: wage, actual_minutes: completed ? minutes : null,
        scheduled_minutes: minutes, base_pay: completed ? pay : null,
      };
    });
    const paidShifts = shifts.filter(x => x.clock_out).length;
    return {
      ...person, employment_type: "part_time", hourly_wage: wage,
      staff_store_assignments: [{ store_id: person.id, active: true }], shifts,
      actual_minutes: paidShifts * minutes, scheduled_minutes: shifts.length * minutes,
      actual_pay: paidShifts * pay, scheduled_pay: shifts.length * pay,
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
