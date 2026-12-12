// A tab change or a staff action starts a new view of the list. Polls may overlap on slow Wi-Fi.
function createOrderListLoader({ token, endpoint, onOrders, onLogin, onExpired, onError }) {
  let generation = 0;
  let issued = 0;
  let applied = 0;
  return async function loadView(view, background = false) {
    if (!background) generation++;
    const viewGeneration = generation;
    const request = ++issued;
    const current = () => generation === viewGeneration && request >= applied;
    try {
      const access = await token();
      if (!current()) return;
      if (!access) {
        applied = request;
        onLogin();
        return;
      }
      const response = await fetch(endpoint(view), { headers: { Authorization: 'Bearer ' + access } });
      if (!current()) return;
      if (response.status === 401) {
        applied = request;
        onExpired();
        return;
      }
      const data = await response.json();
      if (!current()) return;
      if (!response.ok) throw Error(data.error || '注文一覧を取得できません');
      applied = request;
      onOrders(data.orders || [], view);
    } catch (error) {
      if (!current()) return;
      applied = request;
      onError(error);
    }
  };
}
