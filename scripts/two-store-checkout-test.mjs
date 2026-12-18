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

// Check the real kitchen styles and undo handler without contacting the store.
if (process.env.GITHUB_ACTIONS === 'true') {
  const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs');
  const {execFileSync}=await import('node:child_process');
  const dir=mkdtempSync('/tmp/kitchen-layout-');
  try {
    const fixture=kitchen.replace(/<script\b[^>]*>[\s\S]*?<\/script>|<link[^>]*>/gi,'')
      .replace('</head>', '<style>'+read('machi-design-system.css')+read('kitchen-tablet.css')+' main{height:200vh}.mo-appnav{padding-bottom:41px}</style></head>');
    const handler=kitchen.split('\n').find(l=>l.includes("bar.id='undo-bar'"));
    const exercise=`
      let busy=new Set(),orders=[{id:7}],seat=()=>'3番卓 A席',BASE='',load=()=>{},render=()=>{},token=()=>'',showingHistory=false,move=()=>{},calls=[],taps=0;
      window.fetch=async(u,v)=>{calls.push(JSON.parse(v.body));return {ok:true,json:async()=>({})}};
      ${handler}
      (async()=>{
        const nav=document.querySelector('nav'),bar=document.querySelector('#undo-bar');
        const box=e=>e.getBoundingClientRect(),check=x=>{if(!x)throw Error('layout')};
        nav.onclick=e=>{if(e.target.closest('a')){taps++;e.preventDefault()}};
        check(!box(bar).height);
        await move(7,'served');
        for(const y of [0,9999]){
          scrollTo(0,y);
          check(box(bar).height && box(bar).bottom<box(nav).top && box(bar).width<=260);
          for(const a of nav.querySelectorAll('a')){
            const b=box(a),hit=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);
            check(a.contains(hit));hit.click();
          }
        }
        check(taps===10);
        bar.querySelector('button').click();
        await new Promise(r=>setTimeout(r,20));
        check(calls[1].undo && calls[1].order_id===7 && !box(bar).height);
        await move(7,'served');
        await new Promise(r=>setTimeout(r,10100));
        check(!box(bar).height);
        parent.document.body.dataset['ok'+innerWidth]='yes';
      })();
    `;
    const widths=[320,390,440,1024,1180];
    const doc=(fixture+'<script>'+exercise+'</script>').replaceAll('&','&amp;').replaceAll('"','&quot;');
    writeFileSync(dir+'/test.html','<!doctype html><meta charset=utf-8><body>'+widths.map(w=>'<iframe width="'+w+'" height="720" srcdoc="'+doc+'"></iframe>').join(''));
    const result=execFileSync('google-chrome',['--headless','--no-sandbox','--disable-background-timer-throttling','--virtual-time-budget=16000','--dump-dom','file://'+dir+'/test.html'],{encoding:'utf8',timeout:40000,maxBuffer:4000000});
    for(const w of widths)assert.ok(result.includes('data-ok'+w+'="yes"'),'Kitchen undo at '+w);
  } finally {rmSync(dir,{recursive:true,force:true})}
}

if(process.env.GITHUB_ACTIONS==='true') await import('./staff-focus-test.mjs');

// Drive the cashier's checkboxes and refresh handler with local receipts only.
if (process.env.GITHUB_ACTIONS === 'true' || process.env.CHROME_BIN) {
  const {mkdtempSync, writeFileSync, rmSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {pathToFileURL} = await import('node:url');
  const {execFileSync} = await import('node:child_process');

  function setupReceipts() {
    localStorage.setItem('machi_access_token', 'offline-fixture');
    const receipt = (id, name, total=1000) => ({id, total, status:'served', dining_tables:{name}});
    window.receipts = [receipt(1,'3番 A席'), receipt(2,'4番 A席'), receipt(3,'5番 A席'), receipt(4,'カウンター1番')];
    window.makeReceipt = receipt;
    window.posted = [];
    window.fetch = async (_url, init) => {
      if (init.method === 'POST') {
        const body = JSON.parse(init.body);
        posted.push(body);
        window.receipts = receipts.filter(row => !body.order_ids.includes(row.id));
        return Response.json({ok:true});
      }
      return Response.json({orders:receipts});
    };
    window.confirm = () => true;
    window.alert = message => { throw Error(message) };
  }

  async function exerciseBatch() {
    const get = id => document.getElementById(id);
    const pick = id => document.querySelector('[data-pick="' + id + '"]').click();
    const check = (condition, label) => { if (!condition) throw Error(label) };
    try {
      await load();
      pick(1); pick(2); pick(3);
      check(get('batch-bar').querySelectorAll('li').length === 3, 'three seats');
      receipts.push({...receipts[0], id:5});
      await load(true);
      check(get('batch-bar').innerText.includes('選択 1件・未選択 1件'), 'pending extra order');
      check(!document.querySelector('[data-pick="5"]').checked, 'extra order requires selection');
      pick(5);
      check(!get('batch-bar').querySelector('.has-pending'), 'extra order included');
      for (let id = 6; id <= 22; id++) receipts.push({...receipts[1], id});
      await load(true);
      for (let id = 6; id <= 22; id++) pick(id);
      check(get('batch-cash').disabled && get('batch-paypay').disabled, 'limit 21');
      check(get('batch-bar').querySelector('.batch-limit').innerText.includes('1件以上'), 'limit explanation');
      await payBatch('cash');
      check(!posted.length, 'over-limit submit guard');
      pick(22);
      check(!get('batch-paypay').disabled && !get('batch-cash').disabled, 'limit 20');
      await payBatch('paypay');
      check(posted.length === 1 && posted[0].order_ids.length === 20, 'single batch');
      check(receipts.map(row => row.id).join(',') === '4,22', 'only chosen receipts paid');
      check(!get('batch-bar').querySelector('li'), 'cleared after payment');
      // Two counter guests pay together. The next party uses the same seat name.
      receipts.push(makeReceipt(23, 'カウンター2番', 1200));
      await load(true);
      pick(4); pick(23);
      let confirmation;
      window.confirm = message => { confirmation = message; return true };
      await payBatch('cash');
      check(confirmation.includes('カウンター1番') && confirmation.includes('カウンター2番') && confirmation.includes('合計 ¥2,200'), 'counter confirmation');
      check(posted.length === 2 && posted[1].payment_method === 'cash' && posted[1].order_ids.join(',') === '4,23', 'counter pair selected once');
      receipts.push(makeReceipt(24, 'カウンター1番', 800));
      await load(true);
      check(document.querySelector('[data-pick="24"]')?.checked === false, 'next counter guest starts unselected');
      check(!document.querySelector('[data-pick="4"]') && !document.querySelector('[data-pick="23"]'), 'previous counter receipts cleared');
      check(receipts.map(row=>row.id).join(',') === '22,24', 'unrelated receipt remains open');
      document.body.dataset.batchTest = 'passed';
    } catch (error) { document.body.dataset.batchTest = error.message }
  }

  const directory = mkdtempSync(join(tmpdir(), 'cashier-selection-'));
  try {
    const page = cashier.replace(/<script src="[^"]+"><\/script>|<link[^>]*>/g, '')
      .replace('<head>', () => '<head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'"><script>(' + setupReceipts + ')();' + read('order-list-sync.js') + '</script>')
      .replace('</body>', () => '<script>(' + exerciseBatch + ')()</script></body>');
    const path = join(directory, 'cashier.html');
    writeFileSync(path, page);
    const html = execFileSync(process.env.CHROME_BIN || 'google-chrome',
      ['--headless', '--no-sandbox', '--user-data-dir='+join(directory,'profile'), '--virtual-time-budget=1000', '--dump-dom', pathToFileURL(path).href],
      {encoding:'utf8', timeout:40000, maxBuffer:2000000});
    assert.equal(html.match(/<body[^>]* data-batch-test="([^"]+)"/)?.[1], 'passed');
    console.log('PASS multi-table cashier selection, extra orders, isolation, batch limits and counter 1+2 checkout');
  } finally { rmSync(directory, {recursive:true, force:true}) }
}
