import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(process.env.ATTENDANCE_TEST_MODULES + '/package.json');
const { JSDOM } = require('jsdom');
const html = fs.readFileSync(new URL('../attendance-kiosk.html', import.meta.url),'utf8');
const inline = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].at(-1)[1];
const faceScript = fs.readFileSync(new URL('../attendance-face.js',import.meta.url),'utf8');
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
async function until(check) {for(let i=0;i<300;i++){if(check())return;await sleep(10);}throw Error('UI did not reach expected state');}
async function fixture(mode='match') {
  const dom=new JSDOM(html,{url:'https://kiosk.test/attendance-kiosk.html' + (['refresh-failed','work-match','work-retry','no-staff'].includes(mode)?'':'?mode=trial'),runScripts:'outside-only'});
  const w=dom.window,$=id=>w.document.getElementById(id),calls=[];let stops=0,statuses=0;
  w.localStorage.machi_kiosk_token='test-device';w.AbortController=AbortController;
  // Time-bound failure paths run quickly without altering production timing.
  const nativeTimeout=w.setTimeout.bind(w);
  w.setTimeout=(fn,ms,...args)=>nativeTimeout(fn,[3000,8000,10000,12000].includes(ms)?100:ms,...args);
  const descriptor=Array(128).fill(0);descriptor[0]=1;
  w.faceapi={nets:{tinyFaceDetector:{loadFromUri:async()=>{}},faceLandmark68TinyNet:{loadFromUri:async()=>{}},faceRecognitionNet:{loadFromUri:async()=>{}}},TinyFaceDetectorOptions:class{},detectAllFaces(){return {withFaceLandmarks(){return {withFaceDescriptors:()=>mode==='slow'?new Promise(()=>{}):Promise.resolve([{descriptor}])};}};}};
  Object.defineProperty(w.navigator,'mediaDevices',{value:{getUserMedia:async()=>{if(mode==='denied')throw Error('camera denied');return {getTracks:()=>[{stop(){stops++;}}]};}}});
  $('face-video').play=async()=>{};
  w.fetch=async(url,options={})=>{
    const b=options.body?JSON.parse(options.body):{};calls.push(b);
    const reply=(body,status=200)=>({ok:status<400,status,json:async()=>body});
    if(options.method==='GET')return reply({device_name:'テスト端末',staff:mode==='no-staff'?[]:[...(mode.startsWith('work-')?[{id:2,display_name:'別のスタッフ'}]:[]),{id:1,display_name:'試験スタッフ'}]});
    if (mode==='immediate-pin' && b.action==='face_begin') await sleep(80);
    if(b.action==='face_begin')return reply({attempt_id:'attempt',started_at:new Date().toISOString()});
    if(b.action==='face_identify')return reply({ok:true,person:['no-match','manual','refresh-failed'].includes(mode)?null:{id:1,display_name:'試験スタッフ'}});
    if(['status','trial_status'].includes(b.action)){
      statuses++;if(mode==='refresh-failed'&&statuses>1)return reply({error:'現在状態取得エラー'},503);
      return reply({person:{id:1,display_name:'試験スタッフ'},current:{working:false,on_break:false},shifts:[]});
    }
    if(['clock_in','trial_clock_in'].includes(b.action))return reply({ok:true,trial:b.trial,shift:{clock_in:'2026-10-02T02:00:00Z'}});
    return reply({ok:true});
  };
  w.eval(faceScript);w.eval(inline);
  await until(()=>$('staff').children.length>0);
  return {w,$,calls,dom,stops:()=>stops};
}
for (const mode of ['match','no-match','slow','denied']) {
  const f=await fixture(mode);
  try {
    if(mode==='match') {
      await until(()=>!f.$('actions').classList.contains('hide'));
      assert.equal(f.calls.some(x=>x.action==='trial_clock_in'),false,'Face recognition alone must never punch');
      assert.equal(f.calls.find(x=>x.action==='trial_status').attempt_id,'attempt');
      assert.equal('pin' in f.calls.find(x=>x.action==='trial_status'),false);
      f.$('clock-in').click();
      await until(()=>f.$('state').textContent==='試験打刻完了');
      const punch=f.calls.find(x=>x.action==='trial_clock_in');
      assert.equal(punch.attempt_id,'attempt');assert.equal('pin' in punch,false);
      f.$('lock').click();
      f.w.document.querySelector('.person').click();f.$('pin').value='1234';f.$('open').click();
      await until(()=>!f.$('actions').classList.contains('hide'));
      f.$('face-enroll').click();assert.match(f.$('face-message').textContent,/同意/);
      f.$('face-consent').checked=true;f.$('face-enroll').click();
      await until(()=>f.calls.some(x=>x.action==='face_enroll'));
      const b=f.calls.find(x=>x.action==='face_enroll');assert.equal(b.descriptors.length,3);assert.equal('photo' in b,false);
    } else {
      await until(()=>f.$('face-message').textContent.includes(mode==='no-match'?'下から':'確認できなくても'));
      assert.equal(f.calls.some(x=>x.action==='trial_clock_in'),false);
      f.w.document.querySelector('.person').click();
      f.$('pin').value='1234';f.$('open').click();
      await until(()=>!f.$('actions').classList.contains('hide'));
    }
    if(mode==='slow')assert.equal(f.$('face-video').srcObject,null);
  } finally {f.dom.window.close();}
}
for (const mode of ['work-match','work-retry']) {
  const f=await fixture(mode);
  try {
    await until(()=>!f.$('actions').classList.contains('hide'));
    assert.match(f.$('detail').textContent,/試験スタッフ/);
    assert.equal(f.calls.filter(x=>x.action==='face_begin').length,1);
    const status=f.calls.find(x=>x.action==='status');
    assert.equal(status.attempt_id,'attempt');
    assert.equal('pin' in status,false);
    assert.equal(f.calls.some(x=>x.action==='clock_in'),false);
    if(mode==='work-retry') {
      f.$('lock').click();
      await until(()=>f.calls.filter(x=>x.action==='status').length===2);
      assert.equal(f.calls.filter(x=>x.action==='face_begin').length,2);
      assert.equal(f.calls.some(x=>x.action==='clock_in'),false);
    } else {
      f.$('clock-in').click();
      await until(()=>f.$('state').textContent==='打刻完了');
      const punches=f.calls.filter(x=>x.action==='clock_in');
      assert.equal(punches.length,1);
      assert.equal(punches[0].attempt_id,'attempt');
      assert.equal('pin' in punches[0],false);
    }
  } finally {f.dom.window.close();}
}
const empty=await fixture('no-staff');
try {
  assert.equal(empty.$('face-panel').classList.contains('hide'),true);
  assert.match(empty.$('staff').textContent,/店舗打刻用の暗証番号/);
  assert.equal(empty.calls.some(x=>x.action==='face_begin'),false);
} finally {empty.dom.window.close();}
const f=await fixture('refresh-failed');
try {
  assert.equal(f.calls.filter(x=>x.action==='face_begin').length,1);
  f.w.document.querySelector('.person').click();f.$('pin').value='1234';f.$('open').click();
  await until(()=>!f.$('actions').classList.contains('hide'));
  f.$('clock-in').click();f.$('clock-in').click();
  await until(()=>f.$('msg').textContent.includes('再取得'));
  assert.match(f.$('msg').textContent,/出勤を記録しました/);assert.equal(f.$('msg').classList.contains('ok'),true);
  assert.equal(f.calls.filter(x=>x.action==='clock_in').length,1,'Duplicate click blocked');
}finally{f.dom.window.close();}
console.log('PASS: camera auto-start, face name + explicit punch, consent + three descriptors, no-match/timeout/camera denial preserve PIN, camera released, saved punch remains success after refresh failure, double-click blocked.');

const switched=await fixture('immediate-pin');
try {
  switched.w.document.querySelector('.person').click();
  switched.$('pin').value='1234'; switched.$('open').click();
  await until(()=>!switched.$('actions').classList.contains('hide'));
  switched.$('clock-in').click();
  await until(()=>switched.$('state').textContent==='試験打刻完了');
  for(const op of ['trial_status','trial_clock_in']){
    const request=switched.calls.find(x=>x.action===op);
    assert.equal(request.attempt_id,'attempt');
    assert.equal(request.trial,true);
  }
  switched.$('lock').click();
  assert.equal(switched.calls.filter(x=>x.action==='face_begin').length,1);
} finally {switched.dom.window.close();}
console.log('PASS: early PIN fallback preserves a pending server timestamp; practice PIN and face punches are isolated; returning to idle does not start the next worker’s clock.');
