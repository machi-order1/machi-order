// Illustrative shifts for the public preview. No staff records or authentication are used.
window.payrollExample = function (storeId) {
  const stores = [{ id: 1, name: "長浜店" }, { id: 2, name: "白木原店" }];
  const wage = 1150;
  const records = [
    { store: 1, name: "見本スタッフ A", date: "2026-12-01", start: "11:00", end: "15:00", minutes: 210, rest: 30, completed: true },
    { store: 2, name: "見本スタッフ B", date: "2026-12-02", start: "18:00", end: "22:00", minutes: 240, rest: 0, completed: false },
  ];
  const staff = records.filter(row => !storeId || row.store === storeId).map(row => {
    const pay = Math.round(row.minutes * wage / 60);
    const shift = {
      id: row.store, store_id: row.store, staff_id: row.store, shift_date: row.date,
      scheduled_start: row.start, scheduled_end: row.end,
      clock_in: row.date + "T" + row.start + ":00+09:00",
      clock_out: row.completed ? row.date + "T" + row.end + ":00+09:00" : null,
      status: row.completed ? "completed" : "working", break_minutes: row.rest,
      hourly_wage_snapshot: wage, actual_minutes: row.completed ? row.minutes : null,
      base_pay: row.completed ? pay : null,
    };
    return {
      id: row.store, display_name: row.name, active: true, employment_type: "part_time",
      hourly_wage: wage, staff_store_assignments: [{ store_id: row.store, active: true }],
      shifts: [shift], actual_minutes: shift.actual_minutes ?? 0, scheduled_minutes: row.minutes,
      actual_pay: shift.base_pay ?? 0, scheduled_pay: pay,
    };
  });
  const summary = { actual_minutes: 0, scheduled_minutes: 0, actual_pay: 0, scheduled_pay: 0 };
  for (const person of staff) {
    for (const key of Object.keys(summary)) summary[key] += person[key];
  }
  return { month: "2026-12", store_id: storeId || null, stores, staff, summary };
};
