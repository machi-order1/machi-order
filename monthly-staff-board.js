// Monthly views use the records already returned to the current viewer.
(() => {
  const { esc, yen, hours, shiftTime } = MachiPayslips;
  const dash = '—';
  const weekdays = '日月火水木金土';
  const unresolved = new Set(['early_work', 'clock_delay', 'check_time']);

  function calendar(month) {
    const [year, number] = month.split('-').map(Number);
    const count = new Date(Date.UTC(year, number, 0)).getUTCDate();
    const first = new Date(Date.UTC(year, number - 1, 1)).getUTCDay();
    return Array.from({length: count}, (_, index) => {
      const day = index + 1, week = (first + index) % 7;
      return { day, date: month + '-' + String(day).padStart(2, '0'), weekday: weekdays[week],
        style: week === 0 ? 'mb-sun' : week === 6 ? 'mb-sat' : '' };
    });
  }

  function groupDays(rows) {
    const groups = new Map();
    for (const row of rows) {
      if (!groups.has(row.date)) groups.set(row.date, []);
      groups.get(row.date).push(row);
    }
    return groups;
  }

  function plan(shift) {
    if (!shift.scheduled_start || !shift.scheduled_end) return '';
    const from = shift.scheduled_start.slice(0, 5), to = shift.scheduled_end.slice(0, 5);
    return from + '–' + (to < from ? '翌' : '') + to;
  }

  function scrollTable(title, table, cssClass) {
    return '<div class="mb-scroll '+cssClass+'" role="region" aria-label="'+esc(title)+'" tabindex="0">'+table+'</div>';
  }

  function matrix(month, staff, stores) {
    if (!staff.length) return '<p>この条件のスタッフはいません。</p>';
    const days = calendar(month);
    const counts = Array(days.length).fill(0);
    const showStore = stores.length > 1;
    const names = new Map(stores.map(s => [s.id, s.name]));
    const heading = days.map(d => '<th scope="col" class="'+d.style+'">'+d.day+'<small>'+d.weekday+'</small></th>').join('');
    const rows = staff.map(person => {
      const slots = person.shifts.filter(s => s.status !== 'cancelled' && plan(s))
        .map(s => ({date:s.shift_date, time:plan(s), store:names.get(s.store_id) || ''}))
        .sort((a,b) => a.time.localeCompare(b.time));
      const byDay = groupDays(slots);
      const cells = days.map((d,i) => {
        const entries = byDay.get(d.date);
        if (!entries) return '<td class="mb-empty">·</td>';
        counts[i]++;
        return '<td>'+entries.map(s => '<div class="mb-slot">'+s.time.split('–').map(t => '<span class="mb-times">'+esc(t)+'</span>').join('')+(showStore ? '<small>'+esc(s.store)+'</small>' : '')+'</div>').join('')+'</td>';
      }).join('');
      return '<tr><th scope="row"><button type="button" class="mb-name" data-month-person="'+esc(person.id)+'">'+esc(person.display_name)+' <span aria-hidden="true">›</span></button></th>'+cells+'</tr>';
    }).join('');
    const table = '<table aria-label="月間シフト一覧"><thead><tr><th scope="col">スタッフ</th>'+heading+'</tr></thead><tbody>'+rows+
      '</tbody><tfoot><tr><th scope="row">勤務予定人数</th>'+counts.map(n => '<td>'+n+'人</td>').join('')+'</tr></tfoot></table>';
    return scrollTable('月間シフト一覧。横にスクロールして月末まで確認できます。', table, 'mb-grid');
  }

  function managerLedger(month, person, stores, slips = []) {
    if (!person) return '<p>この条件の勤務記録はありません。</p>';
    const names = new Map(stores.map(s => [s.id, s.name]));
    const rows = person.shifts.filter(s => s.status !== 'cancelled').map(s => ({
      date:s.shift_date, store:names.get(s.store_id), plan:plan(s), start:s.clock_in, end:s.clock_out,
      minutes:s.actual_minutes, rest:s.break_minutes, rate:s.effective_hourly_wage, pay:s.base_pay,
      note:unresolved.has(s.pay_start_review) ? '開始時刻を確認中' : s.clock_in && !s.clock_out ? '退勤未入力' : ''
    }));
    const own = slips.filter(s => s.staff_id === person.id);
    const covered = new Set(own.map(s => s.store_id));
    const issuedTotal = own.length && person.shifts.filter(s => s.status !== 'cancelled').every(s => covered.has(s.store_id))
      ? own.reduce((sum,s) => sum + s.statement.net, 0) : null;
    return ledger(month, rows, person.display_name, '基本給見込み', person.actual_pay,
      person.employment_type === 'fixed_salary', null, issuedTotal);
  }

  function issuedLedger(month, slip) {
    const s = slip.statement;
    const rows = s.shifts.map(x => ({
      date:x.date, store:s.store, start:x.in, end:x.out,
      minutes:x.minutes, rest:x.break, rate:x.rate, pay:x.amount
    }));
    return ledger(month, rows, s.staff+' ／ '+s.store, '差引支給額', s.net, false, s);
  }

  function ledger(month, rows, name, totalLabel, total, fixed, issued, issuedTotal) {
    const byDay = groupDays(rows);
    const amount = n => n == null ? dash : yen(n);
    let totalMinutes = 0, workedDays = 0;
    const body = calendar(month).map(d => {
      const entries = byDay.get(d.date) || [];
      entries.sort((a,b) => String(a.plan || (a.start && shiftTime(a.start,d.date)) || '').localeCompare(String(b.plan || (b.start && shiftTime(b.start,d.date)) || '')));
      const dateCell = '<th scope="row" rowspan="'+(entries.length || 1)+'" class="'+d.style+'">'+d.day+'日 <small>'+d.weekday+'</small></th>';
      if (!entries.length) return '<tr>'+dateCell+'<td colspan="'+(issued ? 5 : 6)+'" class="mb-empty">'+dash+'</td><td class="mb-empty">'+dash+'</td></tr>';
      const worked = entries.filter(e => e.minutes != null);
      if (worked.length) workedDays++;
      const minutes = worked.reduce((sum,e) => sum + e.minutes, 0);
      totalMinutes += minutes;
      const dayPay = worked.length && worked.every(e => e.pay != null) ? amount(worked.reduce((sum,e) => sum + e.pay, 0)) : dash;
      return entries.map((e,i) => {
        const interval = e.start || e.end ? (e.start ? shiftTime(e.start,d.date) : dash)+'–'+(e.end ? shiftTime(e.end,d.date) : dash) : dash;
        return '<tr>'+(i === 0 ? dateCell : '')+'<td>'+esc(e.store || dash)+'</td>'+
          (issued ? '' : '<td>'+esc(e.plan || dash)+'</td>')+'<td>'+esc(interval)+(e.note ? '<small class="mb-note">'+esc(e.note)+'</small>' : '')+'</td>'+
          '<td>'+(e.minutes == null ? dash : Number(e.rest || 0)+'分')+'</td><td>'+(e.minutes == null ? dash : hours(e.minutes))+'</td>'+
          '<td>'+amount(e.rate)+'</td>'+(i === 0 ? '<td class="mb-money" rowspan="'+entries.length+'">'+dayPay+'</td>' : '')+'</tr>';
      }).join('');
    }).join('');
    const columns = ['日付','店舗',...(issued ? [] : ['シフト予定']),'給与開始–退勤','休憩','実働','時給','日給（基本給）'];
    const title = issued ? '発行済みの勤務月表' : '個人別の勤務月表';
    const line = (label,value) => '<tr><th scope="row" colspan="'+(columns.length-1)+'">'+esc(label)+'</th><td class="mb-money">'+amount(value)+'</td></tr>';
    const finalPay = issuedTotal == null ? '' : line('発行済み明細の差引支給額', issuedTotal);
    const footer = issued ? line('基本給合計',issued.base)+line('総支給額（手当を含む）',issued.gross)+line('控除合計',issued.deductions) : '';
    const caption = '<div class="mb-ledger-name"><strong>'+esc(name)+'</strong><span>勤務 '+workedDays+'日 ／ 実働 '+hours(totalMinutes)+'</span></div>';
    const note = issued ? '' : '<p class="mb-help">'+(fixed ? '固定給のため、月間の基本給を合計欄に表示します。' :
      '日給は出退勤がそろった勤務の基本給です。手当・控除を含む支払額は発行済みの給与明細で確認できます。')+'</p>';
    return caption+note+scrollTable(title,'<table aria-label="'+title+'"><thead><tr>'+columns.map(c=>'<th scope="col">'+c+'</th>').join('')+
      '</tr></thead><tbody>'+body+'</tbody><tfoot>'+footer+line(totalLabel,total)+finalPay+'</tfoot></table>', 'mb-ledger');
  }

  window.MachiMonthly = { calendar, matrix, managerLedger, issuedLedger };
})();
