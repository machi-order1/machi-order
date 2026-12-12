import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const kitchen = read('kitchen.html');
const kitchenTablet = read('kitchen-tablet.js');
const cashier = read('cashier.html');
const kitchenApi = read('supabase/functions/kitchen-api/index.ts');
const cashierApi = read('supabase/functions/cashier-api/index.ts');
const menuApi = read('supabase/functions/menu-api/index.ts');
const worker = read('sw.js');
const uiConfig = read('machi-ui-config.js');
for (const [pathname, search, expected] of [
  ['/kitchen.html', '', 1],
  ['/cashier.html', '?store=nagahama&store_id=2', 1],
  ['/kitchen.html', '?store=shirakibaru&store_id=1', 2],
  ['/kitchen.html', '?store_id=2', 2],
  ['/staff-order.html', '', 2],
]) {
  const context = {
    window: {fetch() {}}, URLSearchParams, location: {pathname, search},
    localStorage: {getItem: key => key === 'machi_store_id' ? '2' : null, setItem() {}},
    document: {addEventListener() {}, querySelector: () => null, documentElement: {style: {setProperty() {}}, dataset: {}}},
  };
  runInNewContext(uiConfig, context);
  assert.equal(context.window.MACHI_STORE_ID, expected, pathname + search);
}

for (const page of [kitchen, cashier]) {
  assert(page.includes("STORE_CODE==='shirakibaru'?2:1"), 'White store ID is 2');
  assert(page.includes("LOGIN_URL='/login.html?next='+encodeURIComponent"), 'Login returns to the same store');
  assert(!page.includes("?store_id=1',AUTH="), 'API target is not fixed to Nagahama');
}
assert(kitchenTablet.includes("cashierLink.href = '/cashier.html?store=shirakibaru'"));
assert(cashier.includes("href='/kitchen.html?store=shirakibaru'"));
assert(kitchenTablet.includes("homeLink.href = '/kitchen-apps.html'"));
assert(cashier.includes("homeLink.href='/kitchen-apps.html'"));
assert(kitchenTablet.includes("link.hidden = true"));
assert(cashier.includes("link.hidden=true"));
assert(kitchenApi.includes(".eq('store_id', storeId)"));
assert(cashierApi.includes(".eq('store_id', storeId)"));
assert(cashierApi.includes("sb.rpc('complete_order_payment'"));
assert(menuApi.includes(".eq('qr_token', token)"));
assert(menuApi.includes("p_client_order_key: requestId"));
assert(worker.includes("'/kitchen-tablet.css'") && worker.includes("'/kitchen-tablet.js'"), 'Tablet assets are cached together with the kitchen page');
console.log('Two-store QR → kitchen → cashier routing invariants: passed');
