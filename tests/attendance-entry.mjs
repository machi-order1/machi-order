import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const script = await source('attendance-entry.js');
const storage = new Map();
let now = Date.UTC(2026, 11, 16);
const minutes = count => count * 60 * 1000;

function launch() {
  const events = {};
  const classes = new Set();
  const document = {
    hidden: false,
    querySelector: () => ({ classList: {
      toggle: (name, on) => on ? classes.add(name) : classes.delete(name),
      add: name => classes.add(name),
      remove: name => classes.delete(name)
    } }),
    addEventListener: (type, callback) => { events[type] = callback; }
  };
  let timer;
  vm.runInNewContext(script, {
    document, window: { addEventListener: document.addEventListener },
    Date: { now: () => now },
    localStorage: {
      getItem: key => storage.get(key),
      setItem: (key, value) => storage.set(key, value)
    },
    setTimeout: callback => { timer = callback; return 1; },
    clearTimeout: () => { timer = null; }
  });
  return {
    document, events,
    highlighted: () => classes.has('punch-due'),
    fireTimer: () => timer()
  };
}

assert.equal(launch().highlighted(), true, 'First opening');
now += minutes(119);
const kitchen = launch();
assert.equal(kitchen.highlighted(), false, 'Recent use on another home screen');
now += minutes(120);
kitchen.fireTimer();
assert.equal(kitchen.highlighted(), true, 'Unattended open kitchen screen');
kitchen.events.click();
kitchen.events.click();
assert.equal(kitchen.highlighted(), false, 'Continued kitchen operation');
kitchen.document.hidden = true;
kitchen.events.visibilitychange();
now += minutes(120);
kitchen.document.hidden = false;
kitchen.events.visibilitychange();
assert.equal(kitchen.highlighted(), true, 'Foreground after exactly two hours');
kitchen.events.pageshow({ persisted: true });
assert.equal(kitchen.highlighted(), true, 'iPad page restoration');
now += minutes(120);
assert.equal(launch().highlighted(), true, 'Later shift opening');

for (const page of ['launchpad', 'kitchen', 'today', 'store-command']) {
  const html = await source(page + '.html');
  assert.match(html, /data-attendance-entry href="\/attendance-kiosk\.html"/);
  assert.ok(html.includes('/attendance-entry.js') && html.includes('/attendance-entry.css'));
}
console.log('PASS  店舗の打刻入口、画面復帰と2時間の境界');
