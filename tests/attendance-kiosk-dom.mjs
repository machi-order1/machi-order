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
  const dom=new JSDOM(html,{url:'https://kiosk.test/attendance-kiosk.html' + (['refresh-failed','work-match','work-retry','no-staff','first-enroll'].includes(mode)?'':'?mode=trial'),runScripts:'outside-only'});
  const w=dom.window,$=id=>w.document.getElementById(id),calls=[];let stops=0,statuses=0;
  w.localStorage.machi_kiosk_token='test-device';w.AbortController=AbortController;
  // Time-bound failure paths run quickly without altering production timing.
  const nativeTimeout=w.setTimeout.bind(w);
  w.setTimeout=(fn,ms,...args)=>nativeTimeout(fn,mode==='slow' && ms >= 19000 && ms <= 20000 ? 100 : ms,...args);
  const descriptor=Array(128).fill(0);descriptor[0]=1;
  if (mode==='work-match') {
    Object.defineProperties(w.navigator,{platform:{value:'MacIntel'},maxTouchPoints:{value:5}});
  }
  w.faceapi={tf:{setBackend:async backend=>{assert.equal(backend,'cpu');calls.push({backend});}},nets:{tinyFaceDetector:{loadFromUri:async()=>{}},faceLandmark68TinyNet:{loadFromUri:async()=>{}},faceRecognitionNet:{loadFromUri:async()=>{}}},TinyFaceDetectorOptions:class{},detectAllFaces(frame){assert.equal(frame.tagName,'CANVAS');assert.equal(frame.width,480);assert.equal(frame.height,360);return {withFaceLandmarks(){return {withFaceDescriptors:()=>mode==='slow'?new Promise(()=>{}):Promise.resolve([{descriptor}])};}};}};
  let captureCalls=0, playing=mode!=='tap-preview';
  Object.defineProperty(w.navigator,'mediaDevices',{value:{getUserMedia:async()=>{captureCalls++;if(mode==='capture-retry' && captureCalls===1)throw new w.DOMException('busy','NotReadableError');if(mode==='denied')throw Error('camera denied');return {getTracks:()=>[{stop(){stops++;}}]};}}});
  Object.defineProperties($('face-video'),{readyState:{value:2},videoWidth:{value:640},videoHeight:{value:480},paused:{get:()=>!playing}});
  w.HTMLCanvasElement.prototype.getContext=()=>({drawImage(video){assert.equal(video,$('face-video'));}});
  $('face-video').play=async()=>{
    if(mode==='tap-preview' && !playing) {
      if ($('face-resume').hidden) throw new w.DOMException('gesture required','NotAllowedError');
      playing=true;
    }
    // Frames may arrive before WebKit settles its play promise.
    if(mode==='pending-play') return new Promise(()=>{});
  };
  let registered=false;
  w.fetch=async(url,options={})=>{
    if(String(url).includes('/auth/v1/token')) return {ok:true,json:async()=>({access_token:'synthetic-identity'})};
    const b=options.body?JSON.parse(options.body):{};calls.push(b);
    const reply=(body,status=200)=>({ok:status<400,status,json:async()=>body});
    if(options.method==='GET')return reply({device_name:'テスト端末',has_registered_faces:mode==='first-enroll'?registered:undefined,staff:['first-enroll','no-staff'].includes(mode)?[]:[...(mode.startsWith('work-')?[{id:2,display_name:'別のスタッフ'}]:[]),{id:1,display_name:'試験スタッフ'}]});
    if (b.action?.startsWith('face_self_')) {
      assert.equal(options.headers.Authorization,'Bearer synthetic-identity');
      assert.equal(options.headers['x-kiosk-token'],'test-device');
      if(b.action==='face_self_profile') return reply({person:{id:1,display_name:'試験スタッフ'},enrolled:false});
      if(b.action==='face_self_enroll') { assert.equal(b.consent,true); assert.equal(b.descriptors.length,3); registered=true; return reply({ok:true}); }
    }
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
  await until(()=>$('device').textContent==='テスト端末');
  return {w,$,calls,dom,stops:()=>stops,captureCalls:()=>captureCalls};
}
for (const mode of ['tap-preview','pending-play','capture-retry']) {
  const f=await fixture(mode);
  try {
    if(mode==='tap-preview') {
      await until(()=>!f.$('face-resume').hidden);
      assert.equal(f.calls.some(x=>x.action==='face_identify'),false);
      f.$('face-resume').click();
    }
    await until(()=>!f.$('actions').classList.contains('hide'));
    assert.equal(f.captureCalls(),mode==='capture-retry'?2:1);
    assert.equal(f.calls.filter(x=>x.action==='face_begin').length,1);
    assert.equal(f.calls.some(x=>x.action==='trial_clock_in'),false);
    assert.equal(f.$('face-resume').hidden,true);
  } finally { f.dom.window.close(); }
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
      f.$('face-enroll').click();assert.match(f.$('enroll-message').textContent,/同意/);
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
      assert.equal(f.calls.filter(x=>x.backend==='cpu').length,1,'Desktop-mode iPad selects the CPU before inference');
      assert.equal(punches.length,1);
      assert.equal(punches[0].attempt_id,'attempt');
      assert.equal('pin' in punches[0],false);
    }
  } finally {f.dom.window.close();}
}
const empty=await fixture('no-staff');
try {
  assert.equal(empty.$('face-panel').classList.contains('hide'),true);
  assert.equal(empty.$('registration').classList.contains('hide'),false);
  assert.equal(empty.calls.some(x=>x.action==='face_begin'),false);
} finally {empty.dom.window.close();}
const fresh=await fixture('first-enroll');
try {
  const {w,$,calls}=fresh;
  $('registration-start').click();
  $('registration-email').value='example@example.invalid'; $('registration-password').value='synthetic-only';
  $('registration-login').dispatchEvent(new w.Event('submit',{cancelable:true}));
  await until(()=>!$('face-settings').classList.contains('hide'));
  assert.match($('enroll-name').textContent,/試験スタッフ/);
  assert.equal($('registration-password').value,'');
  $('face-consent').checked=true; $('face-enroll').click();
  await until(()=>!$('actions').classList.contains('hide'));
  assert.ok(calls.some(x=>x.action==='face_self_enroll'));
  assert.match($('detail').textContent,/試験スタッフ/);
  assert.equal(calls.some(x=>x.action==='clock_in'),false);
  $('clock-in').click();
  await until(()=>$('state').textContent==='打刻完了');
  assert.equal(calls.filter(x=>x.action==='clock_in').length,1);
  assert.equal(w.localStorage.machi_access_token,undefined);
} finally { fresh.dom.window.close(); }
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
