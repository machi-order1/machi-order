(() => {
  const byId = id => document.getElementById(id);
  const entry = byId('live-pay-entry');
  const report = byId('pay-report');
  if (!entry && !report) return;
  const monthView = report && byId('month-sheet') && new URLSearchParams(location.search).get('view') !== 'today';
  const sheet = monthView ? window.MachiMonthPay : null;
  const status = byId('pay-status');
  const staff = byId('pay-staff');
  const login = byId('pay-login');
  const token = () => localStorage.machi_access_token || localStorage.mo_staff_token ||
    localStorage.access_token || localStorage.sb_access_token || '';
  const yen = amount => Number(amount).toLocaleString('ja-JP') + '円';
  const labels = {working: '勤務中', break: '休憩中', finished: '退勤済み'};
  const time = new Intl.DateTimeFormat('ja-JP', {timeZone:'Asia/Tokyo',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  const refreshMs = entry ? 60000 : 10000;
  let sequence = 0;
  let timer;
  let pending;

  function clear(message = '', signIn = false) {
    if (entry) { entry.hidden = true; return; }
    report.hidden = true;
    if (sheet) sheet.clear();
    staff.replaceChildren();
    for (const id of ['day-label','store-total','store-count','pay-updated']) byId(id).textContent = '';
    login.hidden = !signIn;
    status.hidden = false;
    status.textContent = message;
  }

  function row(person) {
    const item = document.createElement('li');
    const summary = document.createElement('div');
    const name = document.createElement('b');
    name.textContent = person.name;
    const detail = document.createElement('span');
    detail.className = 'detail';
    detail.textContent = labels[person.state] + ' · 実働 ' + Math.floor(person.minutes / 60) + '時間' +
      (person.minutes % 60) + '分' + (person.needs_review ? ' · 勤怠要確認' : '');
    const amount = document.createElement('strong');
    if (person.employment_type === 'fixed_salary') amount.textContent = '月給 ' + yen(person.monthly_salary);
    else if (person.employment_type === 'excluded') amount.textContent = '給与対象外';
    else amount.textContent = person.amount == null ? '給与条件を確認' : yen(person.amount);
    summary.append(name, detail);
    item.append(summary, amount);
    return item;
  }

  function display(data) {
    const people = data.staff;
    const label = data.incomplete ? '時給分の小計（未設定を除く）' : '時給分の合計';
    byId('day-label').textContent = data.day.replaceAll('-', '/') + ' の勤務　長浜店 ' + label;
    byId('store-total').textContent = yen(data.hourly_total);
    byId('store-count').textContent = ['working','break','finished'].map(state =>
      labels[state] + ' ' + people.filter(person => person.state === state).length + '人').join('　');
    byId('pay-updated').textContent = time.format(new Date(data.as_of)) + ' 現在 · 約10秒ごとに更新';
    staff.replaceChildren(...people.map(row));
    byId('pay-empty').hidden = people.length !== 0;
    status.hidden = true;
    login.hidden = true;
    report.hidden = false;
  }

  function stop() {
    sequence++;
    clearTimeout(timer);
    if (pending) pending.abort();
    clear();
  }

  async function refresh() {
    clearTimeout(timer);
    const version = ++sequence;
    if (pending) pending.abort();
    if (document.hidden) return;
    const key = token();
    if (window.MACHI_STORE_ID !== 1) { clear('長浜店の店舗ホームから開いてください。'); return; }
    if (!key) { if (monthView) byId('month-controls').hidden = true; clear('長浜店の店長・オーナーの個人アカウントで開いてください。', true); return; }
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 10000);
    pending = controller;
    try {
      const name = monthView ? 'nagahama_month_sheet' : 'nagahama_live_pay';
      const args = monthView ? {p_month:sheet.month+'-01'} : {p_access_only:Boolean(entry)};
      const response = await fetch('https://tejglrlkaqolbghoagqj.supabase.co/rest/v1/rpc/'+name, {
        method: 'POST', cache: 'no-store', signal: controller.signal,
        headers: {'Content-Type':'application/json', apikey:'sb_publishable_beZla85Y6Ngrx0hji9I9rg_FbcRSUoT', Authorization:'Bearer ' + key},
        body: JSON.stringify(args)
      });
      if (version !== sequence) return;
      if ([401,403].includes(response.status)) {
        if (monthView) byId('month-controls').hidden = true;
        clear('長浜店の店長・オーナーの個人アカウントで開いてください。', true);
        return;
      }
      if (!response.ok) throw Error('request');
      const data = await response.json();
      if (version !== sequence) return;
      if (key !== token()) { clear(); timer = setTimeout(refresh, 0); return; }
      if (entry) entry.hidden = data.allowed !== true;
      else if (monthView) {
        sheet.display(data);
        byId('month-controls').hidden = false;
        status.hidden = true;
        login.hidden = true;
        report.hidden = false;
      } else display(data);
    } catch {
      if (version === sequence) clear('更新できませんでした。通信が戻ると自動で再確認します。');
    } finally {
      clearTimeout(deadline);
      if (version === sequence) {
        pending = null;
        if (key === token()) timer = setTimeout(refresh, refreshMs);
      }
    }
  }

  function restart() { stop(); if (!document.hidden) refresh(); }
  document.addEventListener('visibilitychange', restart);
  window.addEventListener('pagehide', stop);
  window.addEventListener('pageshow', event => { if (event.persisted) restart(); });
  window.addEventListener('online', restart);
  window.addEventListener('storage', event => {
    if (!event.key || ['machi_access_token','mo_staff_token','access_token','sb_access_token','machi_store_id'].includes(event.key)) restart();
  });
  if (report && byId('month-sheet')) {
    byId(monthView ? 'month-tab' : 'today-tab').setAttribute('aria-current','page');
    byId('pay-today').hidden = Boolean(monthView);
    byId('month-sheet').hidden = !monthView;
    if (monthView) {
      sheet.bind(() => { stop(); status.textContent = '勤務表を読み込んでいます。'; refresh(); });
    } else {
      login.href = '/login.html?next=' + encodeURIComponent('/live-pay?store_id=1&view=today');
    }
  }
  refresh();
})();
