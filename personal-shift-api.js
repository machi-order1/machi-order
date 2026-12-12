const personalShifts = (() => {
  const store = window.MACHI_STORE_ID;
  const storeName = store === 2 ? '白木原店' : '長浜店';
  const endpoint = 'https://tejglrlkaqolbghoagqj.supabase.co/functions/v1/workforce-api?store_id=' + store;
  function login() {
    const next = location.pathname + '?store_id=' + store;
    location.replace('/login.html?next=' + encodeURIComponent(next));
  }
  function token() {
    return localStorage.machi_access_token || localStorage.mo_staff_token;
  }
  function ownRows(rows) {
    // The API verifies the token. Managers also receive their team's records.
    const payload = token().split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const {sub} = JSON.parse(atob(payload));
    if (!sub) throw Error('ログイン情報を確認してください。');
    return rows.filter(row => row.user_id === sub);
  }
  async function request(query, body) {
    if (!token()) { login(); throw Error('ログイン画面を開いています'); }
    const options = {headers: {Authorization: 'Bearer ' + token()}};
    if (body) {
      options.method = 'POST';
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    const response = await fetch(endpoint + query, options);
    if (response.status === 401) { login(); throw Error('再ログインしてください'); }
    const result = await response.json();
    if (!response.ok) throw Error(result.error || '通信できませんでした');
    return result;
  }
  function addDays(day, offset) {
    const date = new Date(day + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  }
  const today = () => new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Tokyo'}).format(new Date());
  const range = (start, end) => request('&from=' + start + '&to=' + end);
  return {store, storeName, ownRows, request, addDays, today, range};
})();
