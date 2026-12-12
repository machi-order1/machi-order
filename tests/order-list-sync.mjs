import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../order-list-sync.js', import.meta.url), 'utf8');
const pending = [];
const result = [];
const env = vm.createContext({
  fetch: url => new Promise(resolve => pending.push({url, resolve})),
});
vm.runInContext(source, env);
const refresh = env.createOrderListLoader({
  token: async () => 'test',
  endpoint: mode => mode,
  onOrders: (rows, mode) => result.push([mode, rows[0]]),
  onExpired: () => result.push('expired'),
  onLogin: () => result.push('login'),
  onError: e => result.push(e.message),
});

async function start(mode, poll = false) {
  const done = refresh(mode, poll);
  await new Promise(resolve => setImmediate(resolve));
  const request = pending.shift();
  assert.equal(request.url, mode);
  return async (row, status = 200) => {
    request.resolve({status, ok:status === 200, json:async () => ({orders:[row], error:'offline'})});
    await done;
  };
}

for (const [working, history] of [['today','history'],['pending','history']]) {
  result.length = 0;
  const earlier = await start(working);
  const duringHistory = await start(history);
  const failedPoll = await start(history, true);
  const back = await start(working);
  await back('current');
  await duringHistory('old history');
  await failedPoll(null, 401);
  await earlier('old working queue');
  assert.deepEqual(result, [[working,'current']]);

  const slow = await start(working,true);
  const fast = await start(working,true);
  await fast('new poll');
  await slow('old poll');
  assert.deepEqual(result.at(-1), [working,'new poll']);

  // A slow connection can still display results while another poll is in flight.
  const first = await start(working,true);
  const second = await start(working,true);
  await first('first response');
  assert.deepEqual(result.at(-1), [working,'first response']);
  await second(null,503);
  assert.equal(result.at(-1), 'offline');
}
console.log('PASS kitchen and cashier view switches, polling order and stale errors');

// The tablet enhances render after timers are installed. Exercise the actual timer
// registrations so a timer cannot silently capture the earlier renderer again.
const kitchen = readFileSync(new URL('../kitchen.html', import.meta.url), 'utf8');
const timerCode = kitchen.match(/setInterval\([^;]*?,5000\);setInterval\([^;]*?,30000\);/)?.[0];
assert.ok(timerCode, 'kitchen polls orders and updates elapsed times');
const timers = new Map();
let called = [];
const page = vm.createContext({
  setInterval: (run, ms) => timers.set(ms, run),
  load() { throw Error('cached load'); },
  render() { throw Error('cached render'); },
});
vm.runInContext(timerCode, page);
page.load = background => called.push(background);
page.render = () => called.push('enhanced render');
timers.get(5000)();
timers.get(30000)();
assert.deepEqual(called, [true, 'enhanced render']);
