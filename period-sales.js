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
  let posRows = [], lastSync = '', refreshing = false;
  const channels = {cash:'現金',paypay:'PayPay',takeout:'うちテイクアウト',uber:'Uber Eats',rocket:'Rocket Now'};
  let delivery = {};
  const deliveryCode = {uber:'uber_eats',rocket:'rocket_now'};
  function configureDelivery() {
    const notes = [];
    for (const [field,code] of Object.entries(deliveryCode)) {
      const route = delivery[code];
      const auto = route.automatic;
      $(field+'-label').hidden = !route.available || auto;
      $(field).disabled = !route.available || auto;
      notes.push(channels[field]+'：'+(!route.available?'導入準備中':auto?'注文から自動集計':'専用アプリ分は補記'));
    }
    $('delivery-status').textContent = notes.join(' ／ ');
  }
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
  const linked = () => !current() || current().pos_extras != null;
  const posFor = code => posRows.find(row => row.period === code);
  function renderPos() {
    $('pos-panel').hidden = !linked();
    if (!linked()) return;
    const amounts = posFor(period);
    const lines = Object.entries(channels).filter(([id]) => !deliveryCode[id] || delivery[deliveryCode[id]].available).map(([id,label]) => {
      const line = document.createElement('div'), name = document.createElement('dt'), amount = document.createElement('dd');
      line.className = 'line'; name.textContent = label; amount.textContent = money(amounts?.[id] ?? 0);
      line.append(name,amount); return line;
    });
    $('pos-amounts').replaceChildren(...lines);
    $('pos-info').textContent = '集計対象 ' + (amounts?.paid_count ?? 0) + '件　更新 ' + lastSync;
  }
  function acceptPos(data) {
    if (!Array.isArray(data.pos)) throw new Error('自動集計を読み込めません。日計表を開き直してください');
    delivery = data.delivery ?? {
      uber_eats:{available:store===2,automatic:false},rocket_now:{available:true,automatic:false}
    };
    posRows = data.pos;
    lastSync = new Date().toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'});
  }
  function updateTotals() {
    const tenderComplete = linked() || ($('cash').value !== '' && $('paypay').value !== '');
    const pos = linked() ? posFor(period) : null;
    const amount = id => num(id) + Number(pos?.[id] ?? 0);
    const diff = num('envelope') - amount('cash');
    const tickets = ticketsFromForm();
    const total = amount('cash') + amount('paypay') + amount('uber') + amount('rocket') + (tickets.ticket_amount ?? 0);
    $('total').textContent = tenderComplete ? reportedTotal([{ total, ...tickets }]) : '—';
    const counted = $('envelope').value !== '' && (linked() || $('cash').value !== '');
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
    configureDelivery();
    $('ticket-entry').hidden = store !== 2;
    $('ticket-entry').open = store === 2 && ticketFields.some(f => row?.[f] > 0);
    for (const f of ticketFields) $(f).disabled = store !== 2;
    for (const f of [...fields, ...ticketFields]) $(f).value = row?.[f] ?? (f === 'reporter' ? reporter : '');
    if (linked()) {
      for (const f of Object.keys(channels)) $(f).value = row?.pos_extras?.[f] || '';
    }
    $('cash').required = $('paypay').required = !linked();
    $('extras').open = !linked() || Object.values(row?.pos_extras || {}).some(n => n > 0);
    $('extras-title').textContent = linked() ? 'レジ未登録の売上を補記' : '記入済みの売上を訂正';
    renderPos();
    dirty = false;
    $('reload').hidden = true;
    updateTotals();
    say(row ? '報告済み · ' + row.reporter : '');
    renderSummary();
  }
  function renderSummary() {
    $('summary').hidden = false;
    $('rows').replaceChildren(...periods(store).map(code => {
      const r = reports.find(entry => entry.period === code);
      const b = document.createElement('button'), title = document.createElement('span'), price = document.createElement('strong');
      title.textContent = names[code] + (r ? '　' + r.reporter : '');
      const pos = posFor(code);
      const openTotal = pos && Number(pos.cash) + Number(pos.paypay) + Number(pos.uber) + Number(pos.rocket);
      price.textContent = r ? reportedTotal([r]) : pos ? money(openTotal) + '（未報告）' : '未報告';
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
      acceptPos(data); reports = data.reports; reporter = data.reporter || ''; showPeriod();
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
    entry.pos_auto = linked();
    Object.assign(entry,ticketsFromForm());
    entry.guests = $('guests').value === '' ? null : num('guests');
    if (!entry.reporter) { $('reporter').focus(); say('担当者を入力してください', true); return; }
    ++seq; busy = true; $('fields').disabled = true; $('day').disabled = true; $('store').disabled = true; $('reload').hidden = true;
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
      acceptPos(result); reports = result.reports; showPeriod();
      say(names[period] + 'の報告を保存しました');
    } catch { say('報告は保存済みです。他の時間帯の最新状況は読み直してください'); $('reload').hidden = false; }
  }
  async function refreshPos() {
    if (document.hidden || busy || refreshing || $('form').hidden || !$('reload').hidden) return;
    const request = seq;
    refreshing = true;
    try {
      const data = await rpc('read_period_sales',{p_store:store,p_from:day,p_to:day});
      if (request !== seq || busy) return;
      acceptPos(data);
      const updated = data.reports.find(r => r.period === period);
      if ((updated?.revision ?? 0) !== (current()?.revision ?? 0)) {
        if (!dirty) { reports = data.reports; showPeriod(); return; }
        say('ほかの端末で報告が更新されました。入力内容を確認してから読み直してください',true);
        $('reload').hidden = false;
      } else {
        reports = data.reports;
      }
      configureDelivery(); renderPos(); updateTotals(); renderSummary();
    } catch {
      if (request === seq && !busy) $('pos-info').textContent = '集計の更新待ち　前回更新 ' + lastSync;
    } finally { refreshing = false; }
  }
  window.setInterval(refreshPos,15000);
  document.addEventListener('visibilitychange',refreshPos);
  window.addEventListener('focus',refreshPos);
  $('day').onchange = changeContext; $('store').onchange = changeContext;
  $('reload').onclick = () => { if (!busy && discard()) { dirty = false; loadDay(); } };
  window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  loadDay();
})();
