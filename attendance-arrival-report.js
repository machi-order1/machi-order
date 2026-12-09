// Practice only. Device times and names entered here are unverified reports.
(() => {
  const storagePrefix = 'machi_trial_arrival_v1/';
  const registeredDevice = 'machi_trial_arrival_device';
  const el = id => document.getElementById(id);
  let send, deviceId, started, receiptId, sending = false;
  const currentPrefix = () => storagePrefix + deviceId + '/';
  function records() {
    return Object.keys(localStorage).filter(key => key.startsWith(currentPrefix()));
  }
  function showAvailability() {
    el('arrival-help').hidden = !deviceId;
    if (deviceId) {
      const count = records().length;
      el('arrival-pending').textContent = count ? 'この端末に未送信の申告が' + count + '件あります。' : '';
      el('arrival-sync').hidden = !count;
    }
  }
  function begin(time = new Date()) {
    started = time.toISOString();
    receiptId = null;
    el('arrival-name').value = '';
    el('arrival-open').textContent = '出勤を打刻できないときは店長に申告';
    el('arrival-form').hidden = true;
    el('arrival-result').textContent = '';
  }
  function reset() {
    begin();
    started = null;
  }
  async function flush() {
    if (sending || !deviceId || !navigator.onLine) return;
    sending = true;
    try {
      for (const key of records()) {
        const value = localStorage.getItem(key);
        if (!value) continue;
        const report = JSON.parse(value);
        const reply = await send('POST',{action:'arrival_report_submit', ...report});
        if (reply.received_id !== report.id) throw Error('unconfirmed');
        localStorage.removeItem(key);
        if (report.id === receiptId)
          el('arrival-result').textContent = '店長の確認一覧に届きました。試験打刻の申告として受け付けました。';
      }
    } catch {
      el('arrival-pending').textContent = '未送信の申告があります。通信が戻ったら「未送信分を送る」を押せます。';
    } finally {
      sending = false;
      showAvailability();
    }
  }
  function save() {
    const name = el('arrival-name').value.trim();
    if (!name || name.length > 60) { el('arrival-result').textContent = '名前を入力してください。'; return; }
    if (!deviceId || !started || receiptId) return;
    try {
      const id = crypto.randomUUID();
      localStorage.setItem(currentPrefix() + id, JSON.stringify({id,device_id:deviceId,device_time:started,reported_name:name}));
      receiptId = id;
    } catch {
      el('arrival-result').textContent = '端末に保存できませんでした。表示時刻を店長に伝えてください。'; return;
    }
    el('arrival-form').hidden = true;
    el('arrival-open').textContent = '次のスタッフの申告を始める';
    el('arrival-name').value = '';
    el('arrival-result').textContent = '端末に保存しました。通信が戻り、この画面を開くと店長に届きます。';
    showAvailability();
    flush();
  }
  window.MachiArrivalReports = {
    init(api, hasToken) {
      send = api;
      deviceId = hasToken ? localStorage.getItem(registeredDevice) : null;
      el('arrival-open').onclick = () => {
        if (receiptId || !started) begin();
        el('arrival-time').textContent = new Date(started).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'});
        el('arrival-form').hidden = false;
        el('arrival-name').focus();
      };
      el('arrival-form').onsubmit = event => { event.preventDefault(); save(); };
      el('arrival-sync').onclick = flush;
      window.addEventListener('online', flush);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) flush(); });
      setInterval(flush,60000);
      showAvailability();
      flush();
    },
    registered(id) {
      deviceId = id || null;
      if (id) localStorage.setItem(registeredDevice,id);
      else localStorage.removeItem(registeredDevice);
      showAvailability();
      flush();
    },
    begin, reset,
  };
})();
