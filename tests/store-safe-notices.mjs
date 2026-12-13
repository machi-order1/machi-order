import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {setImmediate as settle} from 'node:timers/promises';

const source = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const safeCode = await source('register-safe.js');
const noticeCode = await source('staff-notices.js');

function node() {
  return {children:[],dataset:{},value:'',checked:false,textContent:'',append(...items){this.children.push(...items);},
    add(option){this.children.push(option);},replaceChildren(){this.children=[];}, setAttribute(){}};
}
function page() {
  const ids=new Map();
  const getElementById=id=>{if(!ids.has(id))ids.set(id,node());return ids.get(id);};
  return {getElementById,createElement:node,addEventListener(){}};
}
for(const till of [20000,30000]) {
  for(const manager of [true,false]){
    const document=page();
    const safe={till,reserve:12000,coins:20,bills:10,other_cash:0,earmarked:400,history:[],
      funds:[{id:'fund',purpose:'麺代',remaining:400,amount:5000,business_date:'2026-12-13'}]};
    runInNewContext(safeCode+'\nrenderSafe(safe, manager, {cash_expected:safe.till+1300}, false);',{document,safe,manager});
    const html=document.getElementById('safe-content').innerHTML;
    for(const expected of [till+12000,till+12000+1300+400])assert.ok(html.includes(expected.toLocaleString('ja-JP')+'円'));
    assert.ok(html.includes('残り 400円')&&html.includes('data-kind="pay"'));
    assert.equal(html.includes('data-kind="prepare"'),manager);
    assert.equal(html.includes('data-kind="settings"'),manager);
  }
}

const people=[{person:'r:1',name:'スタッフA',linked:true,registered:true,evening:true},
  {person:'r:2',name:'スタッフB',linked:true,registered:false,evening:true},
  {person:'r:3',name:'スタッフC',linked:false,registered:false,evening:true}];
const document=page(), calls=[];
await runInNewContext(noticeCode,{document,window:{MACHI_STORE_ID:2},navigator:{},location:{},
  localStorage:{machi_access_token:'fixture'},Option:class{},fetch:async (_,options)=>{
    const request=JSON.parse(options.body);calls.push(request);
    return {ok:true,status:200,json:async()=>request.action==='notice_state'?{people,manager:true,notes:[]}:true};
  }});
await settle();
const get=id=>document.getElementById(id);
assert.equal(get('device-counts').textContent,'端末登録済み 1人 ／ 登録が必要 2人');
assert.equal(get('people').children.length,3);
const select=get('people').children[0].children[1];
select.value='hour';await select.onchange();
assert.deepEqual(calls.at(-1),{store:2,action:'notice_set',data:{person:'r:1',evening:false}});
get('attention-only').checked=true;get('attention-only').onchange();
assert.deepEqual(get('people').children.map(r=>r.children[0].children[0].textContent),['端末未登録','ログイン連携待ち']);
console.log('Store safe totals, permissions, roster filters and reminder choices passed.');
