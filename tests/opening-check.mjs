import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {setImmediate as settle} from 'node:timers/promises';

const code = await readFile(new URL('../opening-check.js', import.meta.url), 'utf8');
const values = new Map();
const localStorage = {getItem: k => values.get(k), setItem: (k, v) => values.set(k,v)};

async function page(storeId) {
  const nodes = new Map();
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, {
      hidden: true, textContent: '', innerHTML: '',
      querySelector: selector => node(id + selector),
      replaceChildren() { this.innerHTML = ''; },
      addEventListener(event, handler) { this[event] = handler; },
    });
    return nodes.get(id);
  }
  const state = {seats: storeId === 1 ? 14 : 9, enabled: false, failed: false, writes: 0};
  const Machi = {
    escapeHtml: String, registerServiceWorker() {}, getToken: () => 'fixture',
    async api(name, {params, method, body}) {
      assert.equal(params.store_id, storeId);
      if (method === 'POST') {
        assert.equal(name, 'menu-admin-api');
        assert.deepEqual({...body}, {action:'record_opening_check',store_id:storeId,score:8,total:8});
        state.writes++;
        return {ok:true};
      }
      if (name !== 'menu-admin-api') return {orders:[]};
      if (state.failed) throw Error('offline');
      return {store:{id:storeId}, diagnostics:{active_dining_qr_count:state.seats,
        active_table_count:state.seats + 1, customer_visible_product_count:40}, ordering_enabled:state.enabled};
    },
  };
  runInNewContext(code, {
    window:{MACHI_STORE_ID:storeId}, localStorage, Machi, AbortSignal,
    document:{getElementById:node, querySelectorAll:() => [], addEventListener() {}},
  });
  await settle();
  return {node,state,refresh:() => node('refresh').click()};
}

const first = await page(1);
assert.match(first.node('automatic').innerHTML, /14／14件/);
assert.equal(first.node('summary-title').textContent,'注文受付は停止中');
first.node('paypay-test').click();
assert.equal(first.node('score').textContent,'6/8');
const second = await page(2);
assert.match(second.node('automatic').innerHTML,/9／9件/);
assert.equal(second.node('score').textContent,'5/8');
second.state.seats = 8;
await second.refresh();
assert.match(second.node('automatic').innerHTML,/1件不足/);
second.state.failed = true;
await second.refresh();
assert.match(second.node('automatic').innerHTML,/受付状態を取得できません/);
assert.doesNotMatch(second.node('automatic').innerHTML,/受付中/);
assert.deepEqual([first.state.writes,second.state.writes],[0,0]);

const jstDay = new Date(Date.now() + 9 * 3600000).toISOString().slice(0,10);
localStorage.setItem('opening_1_' + jstDay + '_sound', '1');
await first.refresh();
assert.equal(first.node('score').textContent,'7/8');
assert.equal(first.state.writes,0);
first.state.enabled = true;
await first.refresh();
assert.equal(first.node('score').textContent,'8/8');
assert.equal(first.state.writes,1);
console.log('Opening check: dine-in QR counts, store isolation, pause, offline and completion passed');
