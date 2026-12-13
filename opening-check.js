(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const storeId = window.MACHI_STORE_ID;
  const storeName = storeId === 2 ? '白木原店' : '長浜店';
  const expectedSeats = storeId === 2 ? 9 : 14;
  const expectedProducts = 40;
  const key = 'sb_publishable_beZla85Y6Ngrx0hji9I9rg_FbcRSUoT';
  const today = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  const manualKeys = ['sound', 'paypay'];
  let day = today(), checks = [], checking = false, canCheck = false, recorded = false, saving = false;

  function request(name, options = {}) {
    return Machi.api(name, {
      params: {store_id: storeId}, headers: {apikey: key}, signal: AbortSignal.timeout(12000), ...options,
    });
  }

  function manualKey(kind) { return 'opening_' + storeId + '_' + day + '_' + kind; }
  function isDone(kind) { return localStorage.getItem(manualKey(kind)) === '1'; }
  function manualCount() { return manualKeys.filter(isDone).length; }
  function renderManual() {
    for (const kind of manualKeys) {
      const row = el(kind + '-check'), done = isDone(kind);
      row.className = 'check ' + (done ? 'ok' : 'manual');
      row.querySelector('button').hidden = done;
      row.querySelector('button').disabled = !canCheck || checking;
      row.querySelector('.manual-state').hidden = !done;
    }
  }

  function updateSummary() {
    const passed = checks.filter(c => c.ok === true).length;
    el('score').textContent = checks.length ? (passed + manualCount()) + '/8' : '–/8';
    if (checking) {
      el('summary-title').textContent = '確認中…';
      el('summary-sub').textContent = storeName + 'の状態を取得しています';
    } else if (el('login-link').hidden === false) {
      el('summary-title').textContent = 'ログインを確認してください';
      el('summary-sub').textContent = storeName + 'で使えるアカウントが必要です';
    } else if (passed + manualCount() === 8) {
      el('summary-title').textContent = '開店準備OK';
      el('summary-sub').textContent = '本日の8項目を確認しました';
    } else if (checks.some(c => c.ok == null)) {
      el('summary-title').textContent = '確認できていない項目があります';
      el('summary-sub').textContent = '通信を確認して、もう一度チェックしてください';
    } else if (checks.length && passed === 5 && checks[5].result === '停止中') {
      el('summary-title').textContent = '注文受付は停止中';
      el('summary-sub').textContent = '受付を始めるときは、店長が「商品・注文受付設定」から切り替えます';
    } else if (passed === 6) {
      el('summary-title').textContent = 'あと端末確認だけ';
      el('summary-sub').textContent = '下の未確認項目を確認してください';
    } else {
      el('summary-title').textContent = '開店前に要確認';
      el('summary-sub').textContent = '一覧の「要確認」を確認してください';
    }
  }

  async function recordIfComplete() {
    if (day !== today() || checking || saving || recorded || checks.length !== 6 ||
        !checks.every(c => c.ok === true) || manualCount() !== 2) return;
    saving = true;
    const checkedDay = day;
    try {
      const result = await request('menu-admin-api', {method: 'POST', body: {action: 'record_opening_check', store_id: storeId, score: 8, total: 8}});
      if (!result.ok) throw Error();
      if (day === checkedDay) {
        recorded = true;
        el('updated').textContent = storeName + 'の本日の完了を記録しました';
      }
    } catch {
      if (day === checkedDay) el('updated').textContent = '完了記録を確認できません。「もう一度チェック」で再確認できます。';
    } finally { saving = false; }
  }

  function finishManual(kind) {
    if (today() !== day) { void run(); return; }
    if (!canCheck || checking) return;
    localStorage.setItem(manualKey(kind), '1');
    renderManual();
    updateSummary();
    void recordIfComplete();
  }

  function diagnostic(ok, title, detail, passText = '正常', failText = '要確認') {
    return {ok, title, detail, result: ok == null ? '未確認' : ok ? passText : failText};
  }

  async function inspect(name) {
    try { return {data: await request(name), status: 200}; }
    catch (error) { return {data: null, status: error.status || 0}; }
  }

  async function run() {
    if (checking || saving) return;
    day = today();
    checking = true;
    canCheck = recorded = false;
    checks = [];
    el('refresh').disabled = true;
    el('automatic').replaceChildren();
    el('login-link').hidden = true;
    el('updated').textContent = '';
    renderManual();
    updateSummary();
    try {
      if (!Machi.getToken() && !localStorage.getItem('machi_refresh_token')) {
        el('login-link').hidden = false;
        return;
      }
      const [admin, kitchen, cashier] = await Promise.all(['menu-admin-api','kitchen-api','cashier-api'].map(inspect));
      const results = [admin, kitchen, cashier];
      const denied = results.some(r => r.status === 401 || r.status === 403);
      const auth = denied ? false : results.every(r => r.status === 200) ? true : null;
      el('login-link').hidden = !denied;
      const data = admin.data, adminOk = data?.store?.id === storeId && Boolean(data.diagnostics);
      const diag = adminOk ? data.diagnostics : {};
      const seats = diag.active_dining_qr_count, products = diag.customer_visible_product_count;
      const seatsKnown = Number.isInteger(seats), productsKnown = Number.isInteger(products);
      const enabled = adminOk && typeof data.ordering_enabled === 'boolean' ? data.ordering_enabled : null;
      const service = Array.isArray(kitchen.data?.orders) && Array.isArray(cashier.data?.orders);
      canCheck = auth === true;
      recorded = Boolean(diag.opening_check?.completed_at);
      const seatDetail = seatsKnown ? '店内用 ' + seats + '／' + expectedSeats + '件' +
        (seats < expectedSeats ? '（' + (expectedSeats - seats) + '件不足）' : '') : '店内用QRの登録状況を取得できません';
      checks = [
        diagnostic(auth, 'スタッフ認証', denied ? 'ログインの有効期限または店舗の権限を確認してください' : auth ? storeName + 'のスタッフとして接続しました' : 'スタッフの認証状態を取得できません'),
        diagnostic(adminOk || null, '管理システム接続', adminOk ? storeName + 'の商品設定を取得しました' : '店舗の商品設定を取得できません'),
        diagnostic(seatsKnown ? seats === expectedSeats : null, '席QRコード', seatDetail),
        diagnostic(productsKnown ? products === expectedProducts : null, 'お客様メニュー', productsKnown ? '公開商品 ' + products + '／' + expectedProducts + '件。メニューは店内の席QRから確認できます。' : '公開商品数を取得できません'),
        diagnostic(service || null, '厨房・会計接続', service ? '厨房と会計の両方に接続できました' : '厨房 ' + (Array.isArray(kitchen.data?.orders) ? '接続済み' : '未確認') + '／会計 ' + (Array.isArray(cashier.data?.orders) ? '接続済み' : '未確認')),
        diagnostic(enabled, '注文受付スイッチ', enabled === null ? '受付状態を取得できません' : enabled ? 'お客様からの注文を受け付けています' : 'お客様からの注文を停止しています', '受付中', '停止中'),
      ];
      el('automatic').innerHTML = checks.map(c => '<div class="check ' + (c.ok == null ? 'unknown' : c.ok ? 'ok' : 'ng') +
        '"><div class="icon">' + (c.ok == null ? '–' : c.ok ? '✓' : '!') + '</div><div class="body"><b>' +
        Machi.escapeHtml(c.title) + '</b><small>' + Machi.escapeHtml(c.detail) + '</small></div><div class="result">' + c.result + '</div></div>').join('');
      el('updated').textContent = '最終確認 ' + new Date().toLocaleTimeString('ja-JP', {timeZone:'Asia/Tokyo',hour:'2-digit',minute:'2-digit'});
    } finally {
      checking = false;
      el('refresh').disabled = false;
      renderManual();
      updateSummary();
    }
    if (today() !== day) { void run(); return; }
    await recordIfComplete();
  }

  async function testSound() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) { el('updated').textContent = 'この端末では通知音を再生できません'; return; }
    let ctx;
    try {
      ctx = new Audio();
      await ctx.resume();
      for (const [i, offset] of [0, .17, .34].entries()) {
        const oscillator = ctx.createOscillator(), gain = ctx.createGain(), at = ctx.currentTime + offset;
        oscillator.connect(gain); gain.connect(ctx.destination);
        oscillator.frequency.value = i === 1 ? 1040 : 880;
        gain.gain.setValueAtTime(.16, at); gain.gain.exponentialRampToValueAtTime(.001, at + .14);
        oscillator.start(at); oscillator.stop(at + .15);
      }
      await new Promise(done => setTimeout(done, 650));
      if (confirm('この厨房タブレットで通知音が聞こえましたか？')) finishManual('sound');
    } catch { el('updated').textContent = '音を再生できません。厨房の端末で音量を確認してください。'; }
    finally { if (ctx) void ctx.close().catch(() => {}); }
  }

  el('store-name').textContent = storeName;
  document.title = storeName + ' 営業前チェック｜博多油そば151';
  el('login-link').href = '/login.html?next=' + encodeURIComponent('/opening-check.html?store_id=' + storeId);
  document.querySelectorAll('.back, .actions a').forEach(a => { a.href = a.pathname + '?store_id=' + storeId + a.hash; });
  el('refresh').addEventListener('click', run);
  el('paypay-test').addEventListener('click', () => finishManual('paypay'));
  el('sound-test').addEventListener('click', testSound);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && today() !== day) void run(); });
  Machi.registerServiceWorker();
  void run();
})();
