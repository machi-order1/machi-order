import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';

// Exercise the same GET handler used by the manager page with synthetic records.
const file = new URL('../supabase/functions/payroll-api/index.ts', import.meta.url);
const source = (await readFile(file, 'utf8')).replace(/^import .*;$/m, '');
const assignment = store_id => ({ store_id, active: true });
const hourly = {
  id: 3, employment_type: 'part_time', active: true, hourly_wage: 1150,
  auth_user_id: 'staff', staff_store_assignments: [assignment(1), assignment(2)],
};
const completed = {
  id: 10, store_id: 1, roster_staff_id: 3, shift_date: '2026-12-01',
  scheduled_start: '11:00', scheduled_end: '15:00', clock_in: '2026-12-01T02:00:00Z',
  clock_out: '2026-12-01T06:00:00Z', break_minutes: 30,
  hourly_wage_snapshot: 1150, status: 'completed',
};
const former = { ...hourly, id: 4, auth_user_id: 'former', active: false, staff_store_assignments: [] };
const fixed = { ...hourly, id: 5, auth_user_id: 'fixed', employment_type: 'fixed_salary', monthly_salary: 200000 };
const db = {
  store_memberships: { data: { store_id: 1 } },
  staff_roster: { data: [hourly, former, fixed] },
  work_shifts: { data: [
    completed,
    { ...completed, id: 11, store_id: 2, clock_out: null, status: 'working' },
    { ...completed, id: 12, roster_staff_id: null, user_id: 'former', hourly_wage_snapshot: 1100 },
    { ...completed, id: 13, roster_staff_id: 5 },
  ] },
};
let serve;
const admin = {
  from(table) {
    let singular = false;
    const query = new Proxy({}, { get(_, key) {
      if (key === 'then') {
        const response = db[table] ?? (table === 'stores'
          ? { data: singular ? { brand_id: 1 } : [{ id: 1 }, { id: 2 }] }
          : { data: singular ? { company_id: 1 } : [{ id: 1 }] });
        return (resolve) => resolve(response);
      }
      return () => {
        if (key === 'single' || key === 'maybeSingle') singular = true;
        return query;
      };
    } });
    return query;
  },
  auth: { getUser: async () => ({ data: { user: { id: 'manager' } } }) },
};
new Function('Deno', 'createClient', stripTypeScriptTypes(source))(
  { serve: handler => { serve = handler; }, env: { get: () => '' } }, () => admin,
);
async function view(store = '') {
  const response = await serve(new Request('https://example.test?month=2026-12&store_id=' + store));
  assert.equal(response.status, 200);
  return response.json();
}
const all = await view();
const get = (result, id) => result.staff.find(p => p.id === id);
assert.equal(get(all, 3).actual_minutes, 210);
assert.equal(get(all, 3).actual_pay, 4025);
assert.equal(get(all, 3).shifts[1].actual_minutes, null);
assert.equal(get(all, 3).shifts[1].base_pay, null);
assert.equal(get(all, 4).actual_pay, 3850);
assert.equal(get(all, 4).scheduled_pay, 3850);
assert.equal(get(all, 5).actual_pay, 200000);
assert.equal(get(all, 5).shifts[0].base_pay, null);
const one = await view(1);
const two = await view(2);
assert.equal(get(one, 4).actual_pay, 3850);
assert.equal(get(two, 4), undefined);
assert.equal(get(two, 5).actual_pay, 0);
assert.equal(one.summary.actual_pay + two.summary.actual_pay, all.summary.actual_pay);
assert.equal(one.summary.actual_minutes + two.summary.actual_minutes, all.summary.actual_minutes);
console.log('Payroll totals, breaks, open punches, saved rates, departed staff and fixed salaries pass.');
