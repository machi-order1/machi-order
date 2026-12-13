(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const money = n => Number(n).toLocaleString('ja-JP') + '円';
  const names = { lunch: '昼', idle: 'アイドル', dinner: '夜' };
  const periods = store => store === 1 ? ['lunch', 'idle', 'dinner'] : ['lunch', 'dinner'];
  const base = 'https://tejglrlkaqolbghoagqj.supabase.co/rest/v1/rpc/';
  const key = 'sb_publishable_beZla85Y6Ngrx0hji9I9rg_FbcRSUoT';
  const token = () => localStorage.machi_access_token || localStorage.mo_staff_token || localStorage.access_token || localStorage.sb_access_token;
  async function rpc(name, body) {
    const response = await fetch(base + name, {
      method: 'POST', headers: { apikey: key, Authorization: 'Bearer ' + token(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const error = new Error(response.status === 401 ? '再ログインしてください' :
        /^[ぁ-龯ァ-ヿ]/u.test(data?.message || '') ? data.message : '報告を処理できませんでした。通信状態と入力値を確認してください');
      error.status = response.status;
      throw error;
    }
    return data;
  }
  function rollup(rows) {
    return rows.reduce((acc, r) => acc + Number(r.total), 0);
  }

  function ticketAmountPending(report) {
    return report.ticket_amount == null && (report.ticket_cases > 0 || report.ticket_bowls > 0);
  }
  function reportedTotal(reports) {
    const known = money(rollup(reports));
    return reports.some(ticketAmountPending) ? known + '＋券額未確認' : known;
  }

  // Both the reporting form and the POS summary use the same reported amounts.
  window.MachiPeriodSales = { rpc, rollup, money, reportedTotal, ticketAmountPending };
  if (!$('periods')) return;
  const params = new URLSearchParams(location.search);
  const today = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Tokyo', year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  let store = Number(window.MACHI_STORE_ID) === 2 ? 2 : 1;
  let day = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') || '') && params.get('date') <= today ? params.get('date') : today;
  let period = periods(store).includes(params.get('period')) ? params.get('period') : 'lunch';
  let reports = [], reporter = '', dirty = false, busy = false, seq = 0;
  const fields = ['reporter','guests','cash','paypay','takeout','uber','rocket','envelope','note'];
  const ticketFields = ['ticket_amount','ticket_cases','ticket_bowls'];
  function ticketsFromForm() {
    return Object.fromEntries(ticketFields.map(f => [f, store === 2 && $(f).value !== '' ? Number($(f).value) : null]));
  }
  const current = () => reports.find(r => r.period === period);
  const num = id => Number($(id).value || 0);
  function say(message, error = false) {
    $('status').textContent = message;
    $('status').classList.toggle('attention', error);
    $('save-status').textContent = $('form').hidden ? '' : message;
  }
  function updateTotals() {
    const tenderComplete = $('cash').value !== '' && $('paypay').value !== '';
    const diff = num('envelope') - num('cash');
    const tickets = ticketsFromForm();
    const total = num('cash') + num('paypay') + num('uber') + num('rocket') + (tickets.ticket_amount ?? 0);
    $('total').textContent = tenderComplete ? reportedTotal([{ total, ...tickets }]) : '—';
    const counted = $('envelope').value !== '' && $('cash').value !== '';
    $('difference').textContent = counted ? (diff > 0 ? '+' : '') + money(diff) : '—';
    $('difference').classList.toggle('attention', counted && diff !== 0);
    $('takeout').setCustomValidity(tenderComplete && num('takeout') > num('cash') + num('paypay') ? 'テイクアウトが現金とPayPayの合計を超えています' : '');
  }
  function syncContext() {
    $('store').value = String(store);
    $('day').value = day;
    $('day').max = today;
    const args = new URLSearchParams({store_id:store, date:day, period});
    history.replaceState(null, '', location.pathname + '?' + args);
    $('home').href = '/store-command.html?store_id=' + store;
    $('sales-link').href = '/sales-report.html?store_id=' + store + '&date=' + day;
    localStorage.setItem('machi_store_id', String(store));
    $('periods').replaceChildren(...periods(store).map(code => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = names[code]; b.setAttribute('aria-pressed', String(period === code));
      b.onclick = () => choosePeriod(code);
      return b;
    }));
  }
  function discard() {
    return !dirty || confirm('入力途中の内容を破棄して移動しますか？');
  }
  function showPeriod() {
    syncContext();
    const row = current();
    $('fields').disabled = busy;
    $('form').hidden = false;
    $('heading').textContent = names[period] + 'の売上報告';
    $('save').textContent = row ? '報告の訂正を保存' : 'この時間帯の報告を保存';
    $('uber-label').hidden = store === 1;
    $('uber').disabled = store === 1;
    $('ticket-entry').hidden = store !== 2;
    $('ticket-entry').open = store === 2 && ticketFields.some(f => row?.[f] > 0);
    for (const f of ticketFields) $(f).disabled = store !== 2;
    for (const f of [...fields, ...ticketFields]) $(f).value = row?.[f] ?? (f === 'reporter' ? reporter : '');
    dirty = false;
    $('reload').hidden = true;
    updateTotals();
    say(row ? '報告済み · ' + row.reporter : '');
    $('summary').hidden = false;
    $('rows').replaceChildren(...periods(store).map(code => {
      const r = reports.find(entry => entry.period === code);
      const b = document.createElement('button'), title = document.createElement('span'), price = document.createElement('strong');
      title.textContent = names[code] + (r ? '　' + r.reporter : '');
      price.textContent = r ? reportedTotal([r]) : '未報告';
      b.append(title, price); b.type = 'button'; b.onclick = () => { if (choosePeriod(code)) $('heading').scrollIntoView({block:'start'}); };
      return b;
    }));
    $('day-total').textContent = reports.length ? reportedTotal(reports) : '未報告';
  }
  function choosePeriod(code) {
    if (busy || $('form').hidden) return false;
    if (code === period) return true;
    if (!discard()) return false;
    period = code; showPeriod();
    return true;
  }
  async function loadDay() {
    const id = ++seq;
    syncContext();
    $('form').hidden = true; $('summary').hidden = true; $('reload').hidden = true;
    say('読み込み中…');
    if (!token()) { location.replace('/login.html?next=' + encodeURIComponent(location.pathname + location.search)); return; }
    try {
      const data = await rpc('read_period_sales', { p_store:store,p_from:day,p_to:day });
      if (id !== seq) return;
      reports = data.reports; reporter = data.reporter || ''; showPeriod();
    } catch (e) {
      if (id !== seq) return;
      if (e.status === 401) { location.replace('/login.html?next=' + encodeURIComponent(location.pathname + location.search)); return; }
      say(e.message, true); $('reload').hidden = false;
    }
  }
  function changeContext() {
    const chosen = $('day').value;
    if (busy || !chosen || chosen > today || !discard()) { syncContext(); return; }
    store = Number($('store').value); day = chosen;
    if (!periods(store).includes(period)) period = 'lunch';
    dirty = false; loadDay();
  }
  $('form').addEventListener('input', () => { dirty = true; updateTotals(); });
  $('form').addEventListener('submit', async e => {
    e.preventDefault();
    if (busy || $('form').hidden) return;
    const entry = Object.fromEntries(fields.map(f => [f, f === 'reporter' || f === 'note' ? $(f).value.trim() : num(f)]));
    Object.assign(entry,ticketsFromForm());
    entry.guests = $('guests').value === '' ? null : num('guests');
    if (!entry.reporter) { $('reporter').focus(); say('担当者を入力してください', true); return; }
    busy = true; $('fields').disabled = true; $('day').disabled = true; $('store').disabled = true; $('reload').hidden = true;
    say('保存中…');
    try {
      const saved = await rpc('save_period_sales', {p_store:store,p_day:day,p_period:period,p_revision:current()?.revision || 0,p_entry:entry});
      reports = [...reports.filter(r => r.period !== period), saved];
      showPeriod(); say(names[period] + 'の売上 ' + reportedTotal([saved]) + ' を保存しました');
      await loadAfterSave();
    } catch (err) {
      say(err.message, true); $('reload').hidden = false;
    } finally {
      busy = false; $('fields').disabled = false; $('day').disabled = false; $('store').disabled = false;
    }
  });
  async function loadAfterSave() {
    // Other terminals may have reported another period while this form was open.
    try {
      const result = await rpc('read_period_sales', {p_store:store,p_from:day,p_to:day});
      reports = result.reports; showPeriod();
      say(names[period] + 'の報告を保存しました');
    } catch { say('報告は保存済みです。他の時間帯の最新状況は読み直してください'); $('reload').hidden = false; }
  }
  $('day').onchange = changeContext; $('store').onchange = changeContext;
  $('reload').onclick = () => { if (!busy && discard()) { dirty = false; loadDay(); } };
  window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  loadDay();
})();
