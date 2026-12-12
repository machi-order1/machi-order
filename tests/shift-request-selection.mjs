import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

// Exercise the actual mobile form against an isolated, in-memory workforce API.
function fixture() {
  window.MACHI_STORE_ID = 1;
  localStorage.machi_access_token = 'test.' + btoa(JSON.stringify({sub:'me'})) + '.test';
  const records = [];
  window.posts = [];
  window.fetch = async (url, options) => {
    if (!String(url).includes('/workforce-api?store_id=1')) throw Error('Unexpected endpoint');
    if (options.method !== 'POST') {
      const week = new URL(url).searchParams.get('from');
      if (!records.length) {
        records.push({work_date:week, user_id:'other', preference:'unavailable'});
        records.push({work_date:week, user_id:'me', preference:'preferred', available_from:'12:00:00', available_to:'14:00:00', note:'existing'});
      }
      return Response.json({availability:records});
    }
    const body = JSON.parse(options.body);
    window.posts.push(body);
    await new Promise(resolve => setTimeout(resolve, 20));
    if (window.failSave) return Response.json({error:'テスト通信エラー'}, {status:503});
    const index = records.findIndex(row => row.user_id === 'me' && row.work_date === body.work_date);
    const updated = {...body,user_id:'me'};
    if (index === -1) records.push(updated);
    else records[index] = updated;
    return Response.json({ok:true,data:updated});
  };
}

async function exercise() {
  const check = (condition, name) => { if (!condition) throw Error(name); };
  await new Promise(resolve => setTimeout(resolve, 0));
  const cards = () => [...document.querySelectorAll('#days fieldset')];
  const nav = () => [...document.querySelectorAll('.week a')];
  const state = (i, value) => {
    const card = cards()[i];
    check(card.dataset.state === value && nav()[i].dataset.state === value, 'day/week selection: ' + value);
    check((card.querySelector('.submit').getAttribute('aria-pressed') === 'true') === (value === 'available'), 'available pressed');
    check((card.querySelector('.off').getAttribute('aria-pressed') === 'true') === (value === 'unavailable'), 'off pressed');
  };
  const edit = (input, time) => {input.value = time; input.dispatchEvent(new Event('input'));};
  check(cards().length === 7 && nav().length === 7, 'week loaded');
  check(document.documentElement.scrollWidth <= innerWidth, 'mobile page fits viewport');
  const card = cards()[0], off = card.querySelector('.off'), available = card.querySelector('.submit');
  const summary = card.querySelector('.saved-time'), feedback = card.querySelector('.feedback');
  const from = card.querySelector('.from');
  state(0,'available');
  state(1,'empty');
  check(summary.textContent.includes('12:00〜14:00'), 'existing submission');
  check(getComputedStyle(available).backgroundColor !== getComputedStyle(off).backgroundColor, 'selected color');
  edit(from,'12:30');
  check(feedback.textContent.includes('未保存') && available.textContent.includes('更新'), 'edit is visibly unsaved');
  check(summary.textContent.includes('12:00〜14:00'), 'last submitted hours stay visible');
  const saving = available.onclick();
  check(feedback.textContent.includes('保存中') && card.disabled, 'immediate progress');
  await saving;
  check(summary.textContent.includes('12:30〜14:00') && !card.disabled, 'new hours saved');
  check(window.posts.at(-1).preference === 'preferred' && window.posts.at(-1).note === 'existing', 'retain existing preference and note');
  window.failSave = true;
  await off.onclick();
  state(0,'available');
  check(feedback.dataset.kind === 'error', 'failed switch identified');
  window.failSave = false;
  await off.onclick();
  state(0,'unavailable');
  check(summary.hidden && window.posts.at(-1).available_from === null, 'time cleared on off');
  const offColor = getComputedStyle(off).backgroundColor;
  check(offColor !== getComputedStyle(available).backgroundColor, 'selected off color');
  await cards()[1].querySelector('.submit').onclick();
  await document.querySelector('#start').onchange();
  state(0,'unavailable');
  state(1,'available');
  state(2,'empty');
  check(getComputedStyle(cards()[1].querySelector('.submit')).backgroundColor !== offColor, 'distinct states');
  const secondCard = cards()[1];
  edit(secondCard.querySelector('.from'),'17:00');
  const count = window.posts.length;
  await secondCard.querySelector('.submit').onclick();
  check(window.posts.length === count && secondCard.querySelector('.feedback').dataset.kind === 'error', 'invalid hours prevented');
  const firstCard = cards()[0];
  edit(firstCard.querySelector('.from'),'11:15');
  await firstCard.querySelector('.submit').onclick();
  state(0,'available');
  check(firstCard.querySelector('.saved-time').textContent.includes('11:15〜15:00'), 'off to available');
}

const source = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, source), 'utf8');
const folder = await mkdtemp(join(tmpdir(), 'shift-selection-'));
try {
  const [page, css, api] = await Promise.all(['shift-request.html','machi-design-system.css','personal-shift-api.js'].map(read));
  const report = `<pre id="result"></pre><script>(${exercise})().then(() => document.querySelector('#result').textContent = 'passed').catch(error => document.querySelector('#result').textContent = String(error))</script>`;
  const html = page.replace('<script src="/machi-ui-config.js"></script>', () => '<script>(' + fixture + ')()</script>')
    .replace('<link rel="stylesheet" href="/machi-design-system.css">', () => '<style>' + css + '</style>')
    .replace('<script src="/personal-shift-api.js"></script>', () => '<script>' + api + '</script>')
    .replace('</body>', () => report + '</body>');
  const target = join(folder,'fixture.html');
  await writeFile(target, html);
  const run = spawnSync(process.env.CHROME_BIN || 'google-chrome', ['--headless','--no-sandbox','--disable-gpu',
    '--disable-background-networking','--no-first-run','--window-size=440,950','--virtual-time-budget=5000',
    '--user-data-dir=' + join(folder,'profile'),'--dump-dom',pathToFileURL(target).href], {encoding:'utf8',timeout:45000});
  if (run.error) throw run.error;
  assert.equal(run.status, 0, run.stderr.slice(-1200));
  const status = run.stdout.match(/<pre id="result">([^<]*)<\/pre>/)?.[1];
  assert.equal(status, 'passed', 'Browser regression: ' + status);
  console.log('Shift request selections, time edits, failures and reloads passed.');
} finally {
  await rm(folder,{recursive:true,force:true});
}
