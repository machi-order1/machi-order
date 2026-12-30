import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES + '/package.json');
const { chromium } = require('playwright');
const root = path.resolve(new URL('..', import.meta.url).pathname);
const server = http.createServer((req, res) => {
  const file = path.join(root, req.url.split('?')[0]);
  try {
    res.setHeader('Content-Type', file.endsWith('.html') ? 'text/html' : file.endsWith('.js') ? 'application/javascript' : 'application/octet-stream');
    res.end(fs.readFileSync(file));
  } catch { res.statusCode = 404; res.end(); }
}).listen(0, '127.0.0.1');
await new Promise(resolve => server.on('listening', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), headless: true,
  args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const errors = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', error => errors.push(error.message));
  let mode = 'match', punches = 0, faceCalls = 0, lastPunch;
  await page.addInitScript(() => {
    localStorage.machi_kiosk_token = 'test-device';
    let firstFrame = true;
    const descriptor = Array(128).fill(0); descriptor[0] = 1;
    function assertFrame(frame) { if (!(frame instanceof HTMLCanvasElement) || !frame.width || !frame.height) throw Error('Missing camera frame'); }
    window.faceapi = { nets: { tinyFaceDetector: { loadFromUri: async () => {} },
      faceLandmark68TinyNet: { loadFromUri: async () => {} }, faceRecognitionNet: { loadFromUri: async () => {} } },
      TinyFaceDetectorOptions: class {}, detectAllFaces(frame) { assertFrame(frame); return {
        withFaceLandmarks() { return { withFaceDescriptors: async () => {
          if (firstFrame) {
            firstFrame = false;
            await new Promise(resolve => setTimeout(resolve, 3800));
          }
          return window.testNoFace ? [] : [{ descriptor }];
        } }; },
      }; } };
  });
  await page.route('https://tejglrlkaqolbghoagqj.supabase.co/**', async route => {
    const body = route.request().postDataJSON() || {};
    const reply = value => route.fulfill({ json: value });
    if (route.request().method() === 'GET') return reply({ device_name: '試験端末', staff: [{ id: 1, display_name: 'テストスタッフ' }] });
    if (body.action === 'face_begin') return reply({ attempt_id: 'test-attempt', started_at: new Date().toISOString() });
    if (body.action === 'face_identify') { faceCalls++; return reply({ ok: true, person: mode === 'match' ? { id: 1, display_name: 'テストスタッフ' } : null }); }
    if (body.action === 'trial_status') return reply({ person: { id: 1, display_name: 'テストスタッフ' }, current: { working: false, on_break: false }, shifts: [] });
    if (body.action === 'trial_clock_in') { punches++; lastPunch = body; return reply({ ok: true, trial:true, shift: { clock_in: '2026-10-02T02:00:00Z' } }); }
    return reply({ ok: true });
  });
  await page.goto(origin + '/attendance-kiosk.html?mode=trial');
  await page.locator('#actions:not(.hide)').waitFor();
  assert.equal(faceCalls, 1, 'Camera recognition starts on opening the registered kiosk');
  assert.equal(punches, 0, 'Recognizing a face does not clock in automatically');
  assert.match(await page.locator('#detail').textContent(), /テストスタッフ/);
  await page.locator('#clock-in').click();
  await page.locator('#state').getByText('試験打刻完了').waitFor();
  assert.equal(punches, 1);
  assert.equal(lastPunch.attempt_id, 'test-attempt');
  assert.equal('pin' in lastPunch, false, 'Matched face punch does not ask for a PIN');
  assert.match(await page.locator('#detail').textContent(), /出勤を記録しました/);

  mode = 'no-match';
  await page.reload();
  await page.waitForFunction(() => document.getElementById('face-message').textContent.includes('下から選んで'));
  assert.equal(await page.locator('#actions:not(.hide)').count(), 0);
  await page.locator('.person').click();
  await page.locator('#pin').fill('1234');
  await page.locator('#open').click();
  await page.locator('#actions:not(.hide)').waitFor();
  await page.locator('#lock').click();

  await page.reload();
  await page.evaluate(() => { window.testNoFace = true; });
  await page.waitForFunction(() => document.getElementById('face-message').textContent.includes('確認できなくても'), {}, { timeout: 30000 });
  assert.equal(await page.locator('#face-video').evaluate(element => element.srcObject), null);
  await page.locator('.person').click();
  await page.locator('#pin-card:not(.hide)').waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS: camera opens automatically, matched name requires explicit punch, one face attempt creates one punch without PIN, completion displayed, unmatched and timed-out faces use PIN.');
} finally { await browser.close(); server.close(); }
