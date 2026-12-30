// Read-only month sheet. All report data stays in this page's memory.
(() => {
  const {esc, yen, hours, shiftTime} = window.MachiPayslips;
  const byId = id => document.getElementById(id);
  const monthInput = byId('sheet-month');
  const picker = byId('sheet-picker');
  const tokyoMonth = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 7);
  const dateLabel = iso => {
    const [year, month, day] = iso.split('-').map(Number);
    return year + '年' + month + '月' + day + '日';
  };
  const labels = {working:'勤務中', break:'休憩中', missing:'退勤未入力'};
  let people = [], period = '', selected = '', month = tokyoMonth();

  // A partial estimate must not look like a finished total when a punch or rate is missing.
  function summarize(person) {
    const shifts = person.shifts;
    return {days:new Set(shifts.map(s => s.date)).size,
      minutes:shifts.reduce((sum,s) => sum + (s.minutes ?? 0), 0),
      amount:shifts.reduce((sum,s) => sum + (s.amount ?? 0), 0),
      missingTime:shifts.some(s => s.minutes == null),
      missingPay:shifts.some(s => s.amount == null && !['fixed_salary','excluded'].includes(person.kind))};
  }
  function amountLabel(person, totals) {
    if (person.kind === 'fixed_salary') return '月給 ' + yen(person.salary);
    if (person.kind === 'excluded') return '給与対象外';
    if (!person.kind) return '給与条件未設定';
    return yen(totals.amount) + (totals.missingPay ? '（小計）' : '');
  }
  function update(id, html) {
    const element = byId(id);
    if (element.innerHTML !== html) element.innerHTML = html;
  }
  function showPerson() {
    const person = people.find(p => p.id === selected);
    byId('sheet-person').hidden = !person;
    if (!person) return;
    picker.value = person.id;
    byId('sheet-caption').textContent = person.name + '　' + period;
    const days = new Map();
    for (const shift of person.shifts) {
      if (!days.has(shift.date)) days.set(shift.date, []);
      days.get(shift.date).push(shift);
    }
    const rows = window.MachiMonthly.calendar(month).map(day => {
      const shifts = days.get(day.date) || [];
      const header = '<th scope="row" rowspan="' + (shifts.length || 1) + '" class="' + day.style + '">' + day.day + '日（' + day.weekday + '）</th>';
      if (!shifts.length) return '<tr>' + header + '<td colspan="5" class="mb-empty">—</td></tr>';
      return shifts.map((s,i) => {
        const arrival = shiftTime(s.arrival,day.date), start = shiftTime(s.start,day.date);
        const pay = s.amount != null ? yen(s.amount) : person.kind === 'fixed_salary' ? '月給制' :
          person.kind === 'excluded' ? '対象外' : s.state === 'missing' ? '未確定' : '条件未設定';
        return '<tr>' + (i === 0 ? header : '') + '<td>' + esc(arrival) +
          (arrival !== start ? '<small>給与開始 '+esc(start)+'</small>' : '') +
          (s.review ? '<small class="mb-note">開始時刻を確認</small>' : '') + '</td><td>' +
          esc(s.end ? shiftTime(s.end,day.date) : labels[s.state]) + '</td><td>' +
          (s.rest == null ? '—' : s.rest + '分') + '</td><td>' + (s.minutes == null ? '—' : hours(s.minutes)) +
          '</td><td class="mb-money">' + pay + '</td></tr>';
      }).join('');
    });
    update('sheet-days', rows.join(''));
    const totals = summarize(person);
    update('sheet-foot','<tr><th scope="row" colspan="4">月合計　出勤 '+totals.days+'日</th><td>'+
      hours(totals.minutes)+(totals.missingTime?'（小計）':'')+'</td><td>'+amountLabel(person,totals)+'</td></tr>');
  }
  function display(data) {
    people = data.staff;
    period = dateLabel(data.from) + ' 〜 ' + dateLabel(data.to);
    byId('sheet-period').textContent = period;
    let total = 0, incomplete = false;
    const rows = people.map(p => {
      const t = summarize(p);
      total += t.amount;
      incomplete ||= t.missingPay;
      return '<tr><th scope="row"><button type="button" data-person="'+esc(p.id)+'">'+esc(p.name)+'</button></th><td>'+
        t.days+'日</td><td>'+hours(t.minutes)+(t.missingTime?'（小計）':'')+'</td><td>'+amountLabel(p,t)+'</td></tr>';
    });
    byId('sheet-total-label').textContent = incomplete ? '長浜店の時給分小計（未確定分を除く）' : '長浜店の時給分合計';
    byId('sheet-total').textContent = yen(total);
    byId('sheet-stamp').textContent = '集計時点　'+dateLabel(data.today)+' '+shiftTime(data.as_of,data.today);
    update('sheet-summary',rows.join(''));
    update('sheet-picker',people.map(p => '<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>').join(''));
    if (!people.some(p => p.id === selected)) selected = people[0]?.id || '';
    byId('sheet-empty').hidden = people.length !== 0;
    showPerson();
  }
  function clear() {
    people = []; period = '';
    for (const id of ['sheet-summary','sheet-days','sheet-foot','sheet-picker','sheet-caption','sheet-period','sheet-stamp','sheet-total'])
      byId(id).replaceChildren();
  }
  function bind(change) {
    monthInput.value = month;
    function choose(value) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value) || value.startsWith('0000-')) { monthInput.value = month; return; }
      monthInput.value = value;
      if (value !== month) { month = value; change(); }
    }
    function step(delta) {
      const d = new Date(month+'-01T00:00:00Z');
      d.setUTCMonth(d.getUTCMonth()+delta);
      choose(d.toISOString().slice(0,7));
    }
    monthInput.onchange = () => choose(monthInput.value);
    byId('prev-month').onclick = () => step(-1);
    byId('next-month').onclick = () => step(1);
    byId('this-month').onclick = () => choose(tokyoMonth());
    picker.onchange = () => { selected = picker.value; showPerson(); };
    byId('sheet-summary').onclick = event => {
      const button = event.target.closest('button[data-person]');
      if (button) { selected = button.dataset.person; showPerson(); picker.focus(); }
    };
  }
  window.MachiMonthPay = {bind, clear, display, get month() { return month; }};
})();
