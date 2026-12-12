(() => {
  const el = id => document.getElementById(id);
  const receiver = Boolean(el('test-pair'));
  const params = new URLSearchParams(location.search);
  const store = receiver ? STORE_ID : Number(params.get('store_id'));
  const status = el(receiver ? 'pair-message' : 'sender-status');
  const primary = el(receiver ? 'pair-start' : 'sender-send');
  const stopStates = new Set(['expired','closed','heard','silent']);
  const text = {
    waiting: receiver ? 'スマホでこのQRを読み取ってください。有効時間は5分です。' : 'タップすると厨房タブレットにテスト通知が届きます。',
    sent: receiver ? 'テスト通知を受信しました。' : '送信済み。厨房タブレットの受信を待っています。',
    received: receiver ? 'テスト通知を受信しました。通知音は聞こえましたか？' : '厨房タブレットが受信しました。厨房で音を確認してください。',
    heard: '受信と通知音を確認できました。',
    silent: '受信できました。厨房の音量・消音設定を確認して、もう一度テストしてください。',
    closed: '厨房でテストを閉じました。',
    expired: 'テストの有効時間が過ぎました。厨房で新しいQRを表示してください。',
  };
  let session = null;
  let timer, revision = 0, audibleAttempted = false;

  async function request(s, action) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      return await Machi.api('kitchen-api', {
        method:'POST', params:{store_id:store}, signal:controller.signal,
        body:{device_test:action, test_id:s.id, receiver_key:s.key},
      });
    } finally { clearTimeout(timeout); }
  }
  function schedule() {
    clearTimeout(timer);
    if (session && !document.hidden && !stopStates.has(session.state)) timer = setTimeout(() => sync(), 2300);
  }
  function show(state) {
    session.state = state;
    status.textContent = text[state];
    if (receiver) {
      el('pair-qr').hidden = state !== 'waiting';
      el('pair-confirm').hidden = state !== 'received';
      primary.hidden = !stopStates.has(state);
      primary.textContent = 'もう一度テストする';
    } else {
      primary.hidden = state !== 'waiting';
      primary.disabled = false;
    }
  }
  async function sync(action = 'status') {
    const s = session;
    if (!s) return;
    const seq = ++revision;
    clearTimeout(timer);
    if (action !== 'status') primary.disabled = true;
    try {
      let result = await request(s, action);
      if (revision !== seq || session !== s) return;
      if (receiver && result.state === 'sent' && !document.hidden && el('device-test-dialog').open) {
        status.textContent = text.sent;
        if (!audibleAttempted) {
          audibleAttempted = true;
          sound();
        }
        result = await request(s,'receive');
        if (revision !== seq || session !== s) return;
      }
      if (!(result.state in text)) throw Error('テストの状態を取得できませんでした');
      show(result.state);
      if (receiver && result.state === 'waiting' && !el('pair-qr').hasChildNodes()) {
        const url = new URL('/kitchen-test.html',location.origin);
        url.searchParams.set('store_id',store);
        url.searchParams.set('test',s.id);
        new QRCode(el('pair-qr'), {text:url.href,width:176,height:176});
      }
      schedule();
    } catch (error) {
      if (revision !== seq || session !== s) return;
      if (error.status === 401 || error.status === 403) {
        status.textContent = error.status === 403 ? 'この店舗のスタッフアカウントでログインしてください。' : 'スタッフログインが必要です。';
        if (receiver) {
          const a = document.createElement('a');
          a.href = LOGIN_URL;
          a.textContent = 'ログイン画面へ';
          status.append(' ',a);
        } else { primary.hidden = true; el('sender-login').hidden = false; }
      } else {
        status.textContent = '通信を確認しています。';
        if (action === 'start') {
          primary.hidden = false;
          primary.textContent = 'QRの表示を再試行';
        } else schedule();
      }
    } finally {
      if (revision === seq && session === s) primary.disabled = false;
    }
  }

  if (receiver) {
    const dialog = el('device-test-dialog');
    primary.onclick = () => {
      if (!session || stopStates.has(session.state)) {
        session = { id:crypto.randomUUID(), key:crypto.randomUUID(), state:'starting' };
        audibleAttempted = false;
        el('pair-qr').replaceChildren();
        el('pair-qr').hidden = el('pair-confirm').hidden = true;
      }
      if (!soundReady) void enableSound();
      status.textContent = 'テスト用QRを準備しています…';
      void sync('start');
    };
    el('pair-confirm').onclick = event => {
      const result = event.target.closest('[data-sound-result]');
      if (result && session?.state === 'received') {
        el('pair-confirm').hidden = true;
        void sync(result.dataset.soundResult);
      }
    };
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      const old = session;
      session = null;
      revision++;
      clearTimeout(timer);
      if (old && !stopStates.has(old.state)) void request(old,'close').catch(() => {});
      el('pair-qr').replaceChildren();
      el('pair-qr').hidden = el('pair-confirm').hidden = true;
      primary.hidden = primary.disabled = false;
      primary.textContent = 'テスト用QRを表示';
      status.textContent = '';
    });
  } else {
    const id = params.get('test') || '';
    if (![1,2].includes(store) || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      status.textContent = '厨房の「端末テスト」で表示したQRを読み取ってください。';
      return;
    }
    el('sender-store').textContent = store === 2 ? '白木原店' : '長浜店';
    el('sender-login').href = '/login.html?next=' + encodeURIComponent(location.pathname + location.search);
    session = {id, state:'loading'};
    primary.onclick = () => { if (session.state === 'waiting') void sync('send'); };
    void sync();
  }
  document.addEventListener('visibilitychange', () => {
    clearTimeout(timer);
    if (!document.hidden && session && session.state !== 'starting' && !stopStates.has(session.state)) schedule();
  });
})();
