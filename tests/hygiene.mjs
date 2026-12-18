import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';

const read = path => readFileSync(new URL('../'+path,import.meta.url),'utf8');
const page = read('hygiene.html');
assert(!page.includes('type=\'password\'') && !page.includes('saveToken') && !page.includes('アクセストークン'));
assert(read('store-command.html').includes('id="hygiene-summary"'));
const handGuidance = ['入店後は速やかに手を洗う','制服（151Ｔシャツ）とエプロンを着用する','髪を結ぶか、キャップをかぶるか、頭にタオルを巻く'].join('\n');
const templates = [1,2].flatMap(store_id => ['冷蔵庫温度','冷凍庫温度','手洗い・身だしなみ','調理台・器具清掃','トイレ清掃','食材期限確認']
  .map((name,i)=>({store_id,id:10*store_id+i,name,active:store_id!==1||i!==4,required:true,category:i<2?'temperature':'cleaning',sort_order:i,
    expected_value:name==='手洗い・身だしなみ'?handGuidance:''})));
const records = [];
const tables = { hygiene_check_templates:templates, hygiene_checks:records, store_memberships:[1,2].map(store_id=>({store_id,user_id:'staff1',role:'staff',active:true})) };
let handler, user={id:'staff1'}, offline=false;
const db = {
  auth:{getUser:async()=>({data:{user}})},
  from(name) {
    assert.ok(name in tables, name);
    let rows = [...tables[name]];
    return {
      select(){return this},
      eq(k,v){rows=rows.filter(x=>x[k]===v);return this},
      order(k,o){rows.sort((a,b)=>(o?.ascending===false?-1:1)*(a[k]-b[k]));return this},
      limit(n){rows=rows.slice(0,n);return this},
      maybeSingle(){return {data:rows[0]||null}},
      single(){return {data:rows[0]}},
      insert(row){
        assert.equal(name,'hygiene_checks');
        const id=records.length+1;
        rows=[{...row,id,checked_at:id}];records.push(rows[0]);return this
      },
      then(cb){cb({data:rows,error:offline?new Error('offline'):null})}
    };
  }
};
const original=read('supabase/functions/operations-api/index.ts').replace(/^import [^\n]+\n/,'');
runInNewContext(stripTypeScriptTypes(original),{Deno:{env:{get:()=>''},serve:f=>{handler=f}},createClient:()=>db,URL,Response,console});
async function request(store,body,mode='hygiene',status=200){
  const response=await handler(new Request('https://test.invalid/?store_id='+store+'&mode='+mode,body?{method:'POST',body:JSON.stringify(body)}:{}));
  assert.equal(response.status,status);
  return response.json()
}
const a=await request(1), b=await request(2);
assert.equal(a.templates.length,5);assert.equal(b.templates.length,6);
assert(!a.templates.some(t=>t.name==='トイレ清掃'));
assert(b.templates.some(t=>t.name==='トイレ清掃'));
const payload={action:'hygiene_check',store_id:1,business_date:a.business_date,template_id:10,value_text:'－１９．５',note:'',passed:true,previous_id:null,checked_by:'ignored'};
for(const [fields,code] of [[{store_id:2},400],[{template_id:14},409],[{template_id:24},409],[{business_date:'2000-01-01'},409],[{passed:'false'},400],[{value_text:''},400],[{passed:false},400]]) {
  await request(1,{...payload,...fields},'hygiene',code)
}
await request(3,null,'hygiene',403);
await request(1,null,'summary',403);
user=null;await request(1,null,'hygiene',401);user={id:'staff1'};
offline=true;await request(1,null,'hygiene',500);offline=false;
assert.equal(records.length,0);
const saved=await request(1,payload);
assert.equal(saved.check.value_text,'-19.5');assert.equal(records[0].checked_by,'staff1');
await request(1,payload,'hygiene',409);
const other={...payload,store_id:2,template_id:24,value_text:'',passed:false,note:'再清掃'};
const issue=await request(2,other);
assert.equal((await request(2,null,'hygiene&summary=1')).flagged,1);
await request(2,{...other,previous_id:issue.check.id,passed:true,note:''});
const first=await request(1),second=await request(2);
assert.equal(first.checks.length,1);assert.equal(second.checks.length,1);
assert.equal(second.checks[0].passed,true);assert.equal(records.length,3);
assert.equal((await request(1,null,'hygiene&summary=1')).pending,4);
assert.equal((await request(2,null,'hygiene&summary=1')).flagged,0);
assert.equal(records[1].note,'再清掃');
console.log('PASS store checklists, authentication, inactive templates, date, temperature, recheck and summary');

if (process.env.GITHUB_ACTIONS==='true') {
  // Load only the local page with an in-memory adapter. No API traffic or real records.
  const dir=mkdtempSync('/tmp/v71-hygiene-');
  try{
    const tests=[[320,1],[440,2],[1024,1]];
    const frames=tests.map(([width,store])=>{
      const fixture=JSON.stringify(store===1?a:b);
      const adapter=`<script>
        window.MACHI_STORE_ID=${store};
        Object.defineProperty(window,'localStorage',{value:{machi_access_token:'fixture'}});
        const fixture=${fixture};
        window.fetch=async (url,opts)=>{
          if(!url.includes('store_id='+fixture.store_id))throw Error('wrong store');
          if(!opts.body)return new Response(JSON.stringify(fixture));
          const body=JSON.parse(opts.body);
          const template=fixture.templates.find(t=>t.id===body.template_id);
          if(body.store_id!==fixture.store_id||!template)throw Error('bad store or template');
          if(template.category==='temperature'&&body.value_text!=='-12.3')throw Error('bad temperature');
          return new Response(JSON.stringify({...fixture,ok:true,check:{...body,id:55,checked_at:new Date().toISOString()}}));
        };
      </script>`;
      const exercise=`<script>
        (async()=>{
          const wait=()=>new Promise(r=>setTimeout(r,50));
          await wait();
          const cards=document.querySelectorAll('article');
          if(cards.length!==fixture.templates.length||document.documentElement.scrollWidth>innerWidth)throw Error('layout');
          if(document.body.innerText.includes('トイレ清掃')!==(fixture.store_id===2))throw Error('store display');
          cards[1].querySelector('input').value='-14';
          cards[0].querySelector('input').value='-12.3';
          cards[0].querySelector('.pass').click();
          await wait();
          if(!document.querySelector('article.ok')||cards[1].querySelector('input').value!=='-14')throw Error('save');
          const handCard=()=>Array.from(document.querySelectorAll('article')).find(card=>card.querySelector('h2').textContent==='手洗い・身だしなみ');
          const guidance=${JSON.stringify(handGuidance)};
          if(handCard().querySelector('.small').innerText!==guidance)throw Error('missing guidance before check');
          const passed=fixture.store_id===1;
          const note=passed?'全項目確認':'エプロンを着用して再確認';
          handCard().querySelector('textarea').value=note;
          handCard().querySelector(passed?'.pass':'.report').click();
          await wait();
          const recorded=handCard();
          const summary=recorded.querySelector('.small').innerText;
          if(!recorded.classList.contains(passed?'ok':'issue')||!summary.includes(guidance)||!summary.includes(note))throw Error('missing guidance or result after check');
          parent.document.body.setAttribute('data-pass-'+innerWidth,'yes');
        })();
      </script>`;
      const doc=page.replace('<link rel="stylesheet" href="/machi-design-system.css">','<style>'+read('machi-design-system.css')+'</style>')
        .replace('<script src="/machi-ui-config.js"></script>',adapter).replace('</body>',exercise+'</body>');
      return '<iframe width="'+width+'" height="800" srcdoc="'+doc.replaceAll('&','&amp;').replaceAll('"','&quot;')+'"></iframe>';
    });
    writeFileSync(dir+'/test.html','<!doctype html><meta charset="utf-8"><body>'+frames.join(''));
    const out=execFileSync('google-chrome',['--headless','--no-sandbox','--disable-background-timer-throttling','--virtual-time-budget=3000','--dump-dom','file://'+dir+'/test.html'],{encoding:'utf8',timeout:30000,maxBuffer:4000000});
    for(const [width] of tests)assert(out.includes('data-pass-'+width+'="yes"'),'衛生チェック '+width);
    console.log('PASS hygiene mobile/tablet display and save');
  }finally{rmSync(dir,{recursive:true,force:true})}
}
