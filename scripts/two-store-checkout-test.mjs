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
