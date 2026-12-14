// Exercise the customer page in Chrome with an isolated menu and no external requests.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { promisify } from 'node:util';

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const group = 'c1f2c11f-c126-4f67-a773-bc3d89e82223';
const seat = '9942cfc4-782a-4ee9-a128-dc846fbabf76';

function fixture() {
  const query = new URLSearchParams(location.search);
  const scenario = query.get('case');
  const originalGroup = 'c1f2c11f-c126-4f67-a773-bc3d89e82223';
  for (const key of ['localStorage', 'sessionStorage']) {
    const map = new Map();
    Object.defineProperty(window, key, { value:{
      getItem: name => map.get(name) ?? null,
      setItem: (name, value) => map.set(name, String(value)), removeItem: name => map.delete(name)
    } });
  }
  if (scenario === 'fresh-seat') sessionStorage.setItem('machi_guest_group:' + query.get('t'), originalGroup);
  window.confirm = () => true;
  window.alert = () => {};
  const table = scenario === 'host5' ? 'テーブル5番 D席' : 'テーブル3番 A席';
  let groupStatus = 'open';
  if (['paid','cancelled','fresh-seat'].includes(scenario)) groupStatus = scenario === 'cancelled' ? 'cancelled' : 'paid';
  const gets = [], sends = [];
  window.fixture = {scenario, gets, sends, close(){groupStatus='paid'}};
  window.fetch = async (url, init={}) => {
    const u = new URL(url);
    if (!u.pathname.endsWith('/menu-api')) throw Error('unexpected endpoint');
    if (init.method === 'POST') {
      const body = JSON.parse(init.body);
      sends.push(body);
      if (groupStatus === 'paid' && body.group_token === originalGroup)
        return new Response(JSON.stringify({error:'この組の注文受付は終了しました'}),{status:409});
      return new Response(JSON.stringify({ok:true,order_id:5,total:1000}));
    }
    const token = u.searchParams.get('g');
    gets.push(token);
    const group = token === originalGroup && scenario !== 'missing' ? {id:10,guest_count:4,status:groupStatus} : null;
    return new Response(JSON.stringify({
      brand:'151',store:'長浜店',table,table_id:13,group,
      ordering:{enabled:true,is_open:true},
      products:[{id:1,name:'博多油そば',price:1000,regular_price:1000,category_id:1,sale_status:'available',option_group_ids:[]}],
      categories:[{id:1,name:'油そば'}],option_groups:[],price_schedules:[]
    }));
  };
}

async function exercise() {
  const {scenario,gets,sends} = window.fixture;
  const $ = id => document.getElementById(id);
  const check = (ok,message) => {if(!ok)throw Error(message)};
  const settle = () => new Promise(resolve=>setTimeout(resolve,60));
  try {
    await settle();
    if (['paid','cancelled','empty','invalid','missing'].includes(scenario)) {
      check($('menu').textContent.includes('お席のQRコードを読み取って'), 'expired message');
      check(!$('guest-count') && !$('group-share-qr') && !document.querySelector('[data-product]'), 'menu visible');
      check(gets.length<=1 && sends.length===0,'unexpected group creation');
    } else {
      if (scenario === 'fresh-seat') check(gets.length===2 && gets[0]!==gets[1], 'new group at seat');
      if (['joined','refresh-paid','paid-at-checkout'].includes(scenario)) {
        check($('menu').textContent.includes('同じ組の会計') && $('guest-count').textContent==='4','joined group');
        check(!$('guest-plus') && !$('guest-four'),'guest count changed');
      } else {
        check($('menu').textContent.includes('個別会計') && $('menu').textContent.includes('まとめ会計'),'guide');
        $('guest-four').click();
        check($('guest-count').textContent==='4','4-person shortcut');
        $('guest-minus').click();
        check($('guest-count').textContent==='3','change party size');
        $('guest-plus').click();
      }
      if (scenario === 'refresh-paid') {
        window.fixture.close();
        $('open-refill').click(); await settle();
        check(gets.at(-1)===gets[0] && $('menu').textContent.includes('お会計は完了'),'refresh closed group');
        check(!document.querySelector('[data-product]') && !$('group-share-qr') && sends.length===0,'closed screen');
      } else {
        document.querySelector('[data-product="1"]').click();
        $('add-item').click();
        $('open-cart').click();
        if(scenario === 'paid-at-checkout')window.fixture.close();
        $('send-order').click(); await settle();
        check(sends.length===1 && sends[0].guest_count===4,'order');
        if(scenario === 'paid-at-checkout') {
          check($('menu').textContent.includes('組の注文受付は終了') && !document.querySelector('[data-product]'),'checkout already closed');
          check(!localStorage.getItem('machi_pending_order_v71:'+sends[0].token),'stale pending order');
        } else {
          check(sends[0].group_token===gets.at(-1) && $('group-share-qr') && !$('send-order'),'share confirmation');
        }
      }
    }
    parent.postMessage({scenario,ok:true},'*');
  } catch(e) {parent.postMessage({scenario,reason:e.message},'*')}
}

if (process.env.GITHUB_ACTIONS==='true' || process.env.CHROME_BIN) {
  const server = createServer();
  try {
    const page = source('index.html')
      .replace('<head>','<head><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; script-src &#39;unsafe-inline&#39;; style-src &#39;unsafe-inline&#39;; img-src data:"><script>('+fixture.toString()+')()</script>')
      .replace(/<script src="\/([^"]+)"><\/script>/g,(_tag,file)=>'<script>'+source(file).replace(/<\/script/gi,'<\\/script')+'</script>')
      .replace('</body>',()=>'<script>('+exercise.toString()+')()</script></body>');
    const cases=['host3','host5','joined','paid','cancelled','missing','invalid','empty','fresh-seat','refresh-paid','paid-at-checkout'];
    const frames=cases.map(scenario=>{
      const params=new URLSearchParams({case:scenario,t:seat});
      if (!['host3','host5','fresh-seat'].includes(scenario)) params.set('g',scenario==='empty'?'':scenario==='invalid'?'invalid':group);
      return '<iframe width="390" height="844" src="menu.html?'+params+'"></iframe>';
    }).join('');
    const runner = '<meta charset="utf-8"><body><script>onmessage=e=>{if(e.data.scenario)document.body.setAttribute("data-"+e.data.scenario,e.data.ok?"pass":e.data.reason)}</script>'+frames;
    server.on('request',(req,res)=>{
      const isMenu = req.url.startsWith('/menu.html?');
      res.writeHead(isMenu || req.url==='/' ? 200 : 404, {'Content-Type':'text/html; charset=utf-8'});
      res.end(isMenu ? page : req.url==='/' ? runner : '');
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const {stdout: html}=await promisify(execFile)(process.env.CHROME_BIN||'google-chrome',['--headless','--no-sandbox','--disable-background-timer-throttling','--virtual-time-budget=5000','--dump-dom','http://127.0.0.1:'+server.address().port+'/'],{encoding:'utf8',timeout:45000,maxBuffer:2000000});
    for(const id of cases)assert.equal(html.match(new RegExp('data-'+id+'="([^"]+)"'))?.[1],'pass',id);
    console.log('PASS guest group guide, individual seat entry, sharing, refresh and paid checkout ('+cases.length+' cases)');
  } finally {server.closeAllConnections();server.close()}
}
