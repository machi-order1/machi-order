import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const seed = read('supabase/migrations/20260922070354_per_bowl_toppings.sql');
const order = read('supabase/migrations/20260921034500_fix_regular_price_fallback.sql');
const api = read('supabase/functions/kitchen-api/index.ts');
const ui = read('kitchen-tablet.js');
const css = read('kitchen-tablet.css');

for (const ingredient of ['白ネギ', '青ネギ', 'キクラゲ', '高菜']) {
  assert(seed.includes(`'${ingredient}'`), `${ingredient} has an omission option`);
}
assert(seed.includes("ingredient || '抜き'"));
assert(order.includes('option_name_snapshot'));
assert(api.includes('order_item_options(option_name_snapshot,price_delta)'));
assert(ui.includes('/抜き$/'), 'Only explicit omission option names receive the warning');
assert(ui.includes('item.product_name_snapshot} ×${item.quantity}'), 'Alert includes product and quantity');
assert(ui.includes('stopImmediatePropagation()'), 'Cancelled confirmation prevents cooking transition');
assert(css.includes('.omission-banner') && css.includes('.card.has-omission'));
console.log('Kitchen omission data path and confirmation: passed');

// Run the practice controls without access to the store API, storage or real orders.
const kitchenPage = read('kitchen.html');
const practice = kitchenPage.match(/<script id="kitchen-practice-script">([\s\S]*?)<\/script>/)[1];
for (const store of ['nagahama', 'shirakibaru']) {
  const elements = new Map();
  let confirmed = false;
  const getElementById = id => {
    assert(kitchenPage.includes('id="' + id + '"'), id);
    if (!elements.has(id)) elements.set(id, {
      addEventListener(type, listener) { this[type] = listener },
      click() { this.clicked = true }, focus() { this.focused = true }, scrollIntoView() {}
    });
    return elements.get(id);
  };
  runInNewContext(practice, {
    document:{getElementById}, STORE_CODE:store, location:{hash:store === 'nagahama' ? '#practice' : ''},
    confirm(message) { assert(message.includes('白ネギ抜き')); return confirmed }
  });
  const action = getElementById('practice-action');
  const ticket = getElementById('practice-ticket');
  const status = getElementById('practice-status');
  assert.equal(Boolean(getElementById('device-test-button').clicked), store === 'nagahama');
  assert.equal(Boolean(action.focused), store === 'nagahama');
  assert(getElementById('practice-seat').textContent.includes(store === 'nagahama' ? '5番 A席' : 'カウンター1番'));
  assert(ticket.hidden && status.hidden);
  action.click();
  assert(!ticket.hidden && status.textContent === '新規注文');
  action.click();
  assert.equal(action.textContent, '調理する');
  confirmed = true;
  action.click();
  assert.equal(status.textContent, '調理中');
  action.click();
  assert(ticket.hidden && status.textContent.includes('提供完了'));
  action.click();
  assert.equal(status.textContent, '新規注文');
  getElementById('device-test-dialog').close();
  assert(ticket.hidden && status.hidden && action.textContent === '練習注文を表示');
}
console.log('PASS isolated kitchen practice, omission confirmation, restart and close in both stores');
