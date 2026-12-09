import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';

const script = fs.readFileSync(new URL('../attendance-arrival-report.js', import.meta.url),'utf8');
const storage = {
  getItem(k){ return this[k] ?? null; },
  setItem(k,v){ this[k]=v; },
  removeItem(k){ delete this[k]; },
};
const received=new Map(), storeDevice=webcrypto.randomUUID(), tick=()=>new Promise(resolve=>setImmediate(resolve));
function tablet(online, token = true, lostReceipt = false) {
  const controls={}, events={}, nav={onLine:online}, window={addEventListener:(type,fn)=>{events[type]=fn;}};
  const document={getElementById:id=>controls[id]??={value:'',focus(){}},addEventListener(){}};
  vm.runInNewContext(script,{window,document,localStorage:storage,navigator:nav,crypto:webcrypto,setInterval(){}});
  const reports=window.MachiArrivalReports;
  reports.init(async (method,body)=>{
    assert.equal(method,'POST'); assert.equal(body.action,'arrival_report_submit');
    if(!nav.onLine) throw Error('offline');
    if(!received.has(body.id)) received.set(body.id,body);
    if(lostReceipt) {lostReceipt=false; throw Error('response lost');}
    return {received_id:body.id};
  },token);
  return {reports,controls,events,nav};
}
const t=tablet(false);
assert.equal(t.controls['arrival-help'].hidden,true);
t.reports.registered(storeDevice);
t.reports.begin(new Date('2026-12-10T01:59:57Z'));
t.controls['arrival-open'].onclick();
t.controls['arrival-name'].value='試験太郎';
t.controls['arrival-form'].onsubmit({preventDefault(){}});
t.controls['arrival-form'].onsubmit({preventDefault(){}});
assert.equal(received.size,0);
assert.match(t.controls['arrival-pending'].textContent,/1件/);
const keys=()=>Object.keys(storage).filter(k=>k.startsWith('machi_trial_arrival_v1/'));
assert.equal(keys().length,1);
const report=JSON.parse(storage[keys()[0]]);
assert.deepEqual(Object.keys(report).sort(),['device_id','device_time','id','reported_name']);
assert.equal(report.device_time,'2026-12-10T01:59:57.000Z');
const next=tablet(true,true,true);
await tick();
assert.equal(received.size,1);
assert.equal(keys().length,1,'Lost receipt must leave the report pending');
await next.events.online();await tick();
assert.equal(keys().length,0);assert.equal(received.size,1);
next.reports.registered(null);
const revoked=tablet(false,false);
assert.equal(revoked.controls['arrival-help'].hidden,true);
console.log('PASS: registered device only, offline timestamp and explicit name, duplicate tap, persisted reload, lost reply, idempotent retry, disabled device.');
