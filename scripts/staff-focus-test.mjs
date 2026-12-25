import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const page=read('store-command.html');
const previousGreetingStyle='.hello{font-size:31px;font-weight:950;line-height:1.25;margin:8px 0}.sub{margin-bottom:25px}';
const script=page.split('<script>')[1].split('</script>')[0];
new Function(script);
const tip=new Function(script.slice(script.indexOf('const tips='),script.indexOf('const line='))+'return dailyTip;')();
const at=i=>tip(new Date(Date.UTC(2026,11,14+i)).toISOString().slice(0,10));
for (const [start,step] of [[0,1],[5,7],[6,7]]) {
 const seen=new Set(Array.from({length:10},(_,i)=>at(start+i*step)));
 assert.equal(seen.size,10);
 assert.ok([...seen].every(s=>s && [...s].length<=26));
 assert.equal(at(start),at(start+10*step));
}
assert.ok(script.includes('fallback=dailyTip(date)'));
for(let n=2;n<=30;n++){
 const list=Array.from({length:n},(_,i)=>'一言'+i);
 for(const offset of [5,6]){
   const seen=new Set(list.map((_,i)=>tip(new Date(Date.UTC(2026,11,14+offset+7*i)).toISOString().slice(0,10),list)));
   assert.equal(seen.size,n);
 }
}
const html=page.replace(/<script\b[^>]*>[\s\S]*?<\/script>|<link[^>]*>/gi,'')
 .replace('</head>','<style>'+['machi-design-system.css','attendance-entry.css','store-home.css'].map(read).join('\n')+previousGreetingStyle+'</style></head>');
const dir=mkdtempSync('/tmp/staff-focus-');
try{
 const widths=[320,390,440,1024,1180], frames=[];
 for(const store of [1,2])for(const width of widths){
 const run=`
 window.MACHI_STORE_ID=${store};
 const localStorage={machi_access_token:'dummy'};
 window.fetch=async()=>({ok:true,json:async()=>({message:'',writable:true})});
 ${script}
 setTimeout(async()=>{
 const h=document.querySelector('#motto'),line=document.querySelector('#focus-line'),hero=document.querySelector('.hero');
 if(!line.textContent||document.querySelector('#focus-edit').hidden)return;
 const tiles=[...document.querySelectorAll('.menu-grid .tile')];
 if(tiles.length!==14 || document.documentElement.scrollWidth>innerWidth)return;
 for(const grid of document.querySelectorAll('.menu-grid')){
   const cells=[...grid.children].map(e=>e.getBoundingClientRect());
   if(cells.slice(2).some((r,i)=>Math.abs(r.top-cells[i].bottom)>1))return;
 }
 if(document.querySelectorAll('nav[aria-label] a').length!==5)return;
 if(h.offsetHeight>parseFloat(getComputedStyle(h).lineHeight)+1)return;
 const el=id=>document.getElementById('focus-'+id);
 el('edit').click();el('cycle').click();el('add').click();
 if(!el('panel').open||el('list').children.length!==11||el('panel').scrollWidth>el('panel').clientWidth)return;
 el('list').lastChild.querySelector('textarea').value='テスト';
 let sent;
 window.fetch=async(url,init)=>{sent=JSON.parse(init.body);return {ok:true,json:async()=>({messages:sent.p_messages,writable:true})}};
 await el('save').onclick();
 if(el('panel').open||sent.p_store!==window.MACHI_STORE_ID||sent.p_messages[10]!=='テスト')return;
 line.textContent='笑'.repeat(26);
 const after=hero.offsetTop;
 if(line.scrollWidth>line.clientWidth)return;
 document.querySelector('#focus-row').remove();
 h.outerHTML='<div class=hello>今日も、迷わず<br>店を回そう。</div><div class=sub>必要な操作だけ、ここからすぐ開けます。</div>';
 if(after<=hero.offsetTop)parent.document.body.dataset['ok${store}x${width}']='yes';
 },50);`;
 const doc=(html+'<script>'+run+'</script>').replaceAll('&','&amp;').replaceAll('"','&quot;');
 frames.push('<iframe width="'+width+'" height="720" srcdoc="'+doc+'"></iframe>');
 }
 writeFileSync(dir+'/check.html','<!doctype html><meta charset=utf-8><body>'+frames.join(''));
 const result=execFileSync('google-chrome',['--headless','--no-sandbox','--disable-background-timer-throttling','--virtual-time-budget=3000','--dump-dom','file://'+dir+'/check.html'],{encoding:'utf8',timeout:40000,maxBuffer:4000000});
 for(const store of [1,2])for(const w of widths)assert.ok(result.includes('data-ok'+store+'x'+w+'="yes"'),'staff focus '+store+'/'+w);
}finally{rmSync(dir,{recursive:true,force:true})}
