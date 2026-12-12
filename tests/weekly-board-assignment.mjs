import assert from "node:assert/strict";
import {mkdtemp,readFile,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {spawnSync} from "node:child_process";
import {assignmentPlan} from "../week-assignment.js";

const person={id:9,skill:"trainer",user:"nine"};
const slot={date:"2031-04-12",start:"12:00",end:"14:00",period:"evening",roles:["新人","指導担当"]};
assert.equal(assignmentPlan({availability:[],shifts:[]},[slot],person).parts[0].role,"指導担当");
assert.equal(assignmentPlan({availability:[],shifts:[]},[slot],{...person,skill:"unset"}).errors.length,1);
assert.equal(assignmentPlan({availability:[],shifts:[{...slot,staff_id:9}]},[slot],person).errors.length,1);

function fixture() {
  localStorage.machi_access_token="local-only-fixture";
  const rows=[], store=1;
  let nextId=1;
  const days=Array.from({length:7},(_,i)=>({work_date:"2031-04-"+String(7+i).padStart(2,"0"),
    starts:"17:30",ends:"22:00",mode:"closed",trading_enabled:false}));
  const requirements=days.flatMap((day,i)=>[["10:30","14:00"],["12:00","15:00"]].map(([start_time,end_time])=>
    ({day_of_week:(i+1)%7,start_time,end_time,required_staff:1})));
  window.writes=[];
  window.fetch=async (url,options={})=>{
    if (!String(url).includes("payroll-api")) throw Error("unexpected endpoint");
    if (options.method!=="POST") return Response.json({store,stores:[{id:store,name:"テスト店舗"}],days,requirements,
      staff:[{id:9,name:"テスト店長",skill:"trainer",user:"nine"},{id:10,name:"テスト補助",skill:"support",user:"ten"},{id:11,name:"応援",skill:"support",user:"extra"}],
      shifts:rows,availability:[{work_date:days[5].work_date,user_id:"nine",preference:"unavailable"}],overrides:[]});
    const b=JSON.parse(options.body);
    window.writes.push(b);
    if (window.simulateConflict) return Response.json({error:"競合テスト"}, {status:409});
    if (b.action==="week_shift_save") {
      if (b.shift_id==null) rows.push({id:nextId++,updated_at:"v1",editable:true,date:b.shift_date,
        staff_id:b.staff_id,start:b.scheduled_start,end:b.scheduled_end});
      else {
        const row=rows.find(r=>r.id===b.shift_id);
        if (row?.updated_at!==b.expected_updated_at) return Response.json({error:"勤務が更新されました"}, {status:409});
        Object.assign(row,{start:b.scheduled_start,end:b.scheduled_end,updated_at:"v2"});
      }
      return Response.json({ok:true});
    }
    const runs=[];
    for (const s of b.slots) {
      const last=runs.at(-1);
      if (last?.date===s.date && last.end===s.start) last.end=s.end;
      else runs.push({id:nextId++,updated_at:"v1",editable:true,date:s.date,start:s.start,end:s.end,staff_id:b.staff_id});
    }
    rows.push(...runs);
    return Response.json({ok:true});
  };
}

async function exercise() {
  const el=id=>document.getElementById(id);
  const check=(condition,label)=>{if(!condition)throw Error(label);};
  const ready=async pred=>{for(let i=0;i<100;i++){if(pred())return;await new Promise(r=>setTimeout(r,10));}throw Error("UI timeout");};
  await ready(()=>!el("calendar").hidden);
  const gap=(date,time)=>document.querySelector('.cal-gap[title^="'+date+' '+time+'"]');
  const choose=id=>{el("assignment-staff").value=String(id);el("assignment-staff").dispatchEvent(new Event("change"));};
  el("start-assignment").click();choose(9);
  const thurs="2031-04-10", sat="2031-04-12";
  for (const time of ["10:30","12:00","14:00"]) gap(thurs,time).click();
  gap(sat,"12:00").click();
  gap(sat,"12:00").click();
  check(gap(sat,"12:00").getAttribute("aria-pressed")==="false","second tap removes slot");
  gap(sat,"12:00").click();
  check(el("assignment-staff").value==="9" && el("assignment-summary").textContent.includes("10:30〜15:00"),"one person, continuous shift");
  check(el("assignment-status").textContent.includes("休み希望") && el("assignment-save").textContent.includes("口頭確認済み"),"explicit off wish warning");
  check(!writes.length && document.documentElement.scrollWidth<=innerWidth,"selection makes no writes; phone layout fits");
  window.simulateConflict=true;el("assignment-save").click();await ready(()=>!el("assignment-reload").hidden);
  check(el("assignment-status").textContent.includes("競合")&&document.querySelectorAll('.cal-gap[aria-pressed="true"]').length===4,"failure retains selection");
  window.simulateConflict=false;el("assignment-save").click();
  await ready(()=>document.querySelectorAll(".cal-event").length===2);
  check(writes[1].action==="week_assign" && writes[1].staff_id===9 && writes[1].store_id===1 && writes[1].slots.length===4,"one batch for all chosen slots");
  check(!gap(thurs,"10:30") && gap(thurs,"12:00"),"remaining capacity stays on grid");
  gap(thurs,"12:00").click();choose(9);
  check(el("assignment-save").disabled && el("assignment-status").textContent.includes("重な"),"already assigned person blocked");
  choose(10);check(!el("assignment-save").disabled,"select staff after tapping gap");
  el("assignment-close").click();
  check(el("assignment").hidden && !document.querySelector('.cal-gap[aria-pressed="true"]'),"cancelling resets picks");
  const eventFor=(date,name)=>[...document.querySelectorAll(".cal-event")].find(b=>b.title.startsWith(date)&&b.textContent===name);
  const input=(id,value)=>{el(id).value=value;el(id).dispatchEvent(new Event("input",{bubbles:true}));};
  const addFor=date=>document.querySelector('.cal-add[aria-label="'+date+'のシフトを追加"]');
  const openShift=()=>eventFor(sat,"テスト店長").click();
  openShift();
  check(el("shift-editor").open && el("shift-start").value==="12:00" && el("shift-end").value==="14:00","tap existing bar");
  const adjust=(time,mins)=>document.querySelector('[data-time="shift-'+time+'"][data-minutes="'+mins+'"]').click();
  adjust("start",-30);adjust("end",30);adjust("end",30);
  check(el("shift-start").value==="11:30" && el("shift-end").value==="15:00","30-minute controls");
  el("shift-close").click();check(!el("shift-editor").open && writes.length===2,"cancel without writes");
  openShift();input("shift-start","11:30");input("shift-end","15:00");
  window.simulateConflict=true;el("shift-submit").click();await ready(()=>!el("shift-reload").hidden);
  check(el("shift-editor").open && el("shift-start").value==="11:30","keep input after conflict");
  window.simulateConflict=false;el("shift-submit").click();
  await ready(()=>eventFor(sat,"テスト店長")?.title.includes("11:30〜15:00") && !el("calendar").hidden);
  check(writes.at(-1).expected_updated_at==="v1" && writes.at(-1).shift_id!=null && document.querySelectorAll(".cal-event").length===2,"update the same record");
  check(eventFor(thurs,"テスト店長").title.includes("10:30〜15:00"),"other shift unchanged");
  addFor(thurs).click();input("shift-person","9");check(el("shift-submit").disabled,"block own overlap");
  input("shift-person","10");el("shift-submit").click();await ready(()=>!gap(thurs,"12:00") && !el("calendar").hidden);
  addFor(thurs).click();input("shift-person","11");input("shift-start","11:30");input("shift-end","15:00");
  el("shift-submit").click();await ready(()=>eventFor(thurs,"応援")?.title.includes("11:30〜15:00"));
  check(writes.at(-1).shift_id===null && writes.at(-1).staff_id===11,"add where all required slots already filled");
  el("share").click();check(getComputedStyle(el("start-assignment")).display==="none","share view is read-only");
  eventFor(sat,"テスト店長").click();check(!el("shift-editor").open && getComputedStyle(addFor(sat)).display==="none","shared grid cannot edit or add");
}

const root=new URL("../",import.meta.url), read=name=>readFile(new URL(name,root),"utf8");
const toModule=text=>"data:text/javascript;base64,"+Buffer.from(text).toString("base64");
const folder=await mkdtemp(join(tmpdir(),"week-board-"));
try {
  const deps={};
  for(const file of ["staff-colors.js","week-coverage.js","evening-coverage.js","week-assignment.js","evening-shifts.js"]){
    let source=await read(file);
    for(const [name,url] of Object.entries(deps)) source=source.replaceAll('"./'+name+'"','"'+url+'"');
    source=source.replace('await import("./machi-ui-config.js")','await Promise.resolve()');
    deps[file]=toModule(source);
  }
  const app='<script>(' +fixture+')()</script><script type="module">import "'+deps["evening-shifts.js"]+'";('+exercise+')().then(()=>document.getElementById("result").textContent="passed").catch(e=>document.getElementById("result").textContent=String(e));</script>';
  await writeFile(join(folder,"test.html"),(await read("evening-shifts.html")).replace(/<script type="module" src="\/evening-shifts.js[^"]*"><\/script>/,
    ()=>'<pre id="result"></pre>'+app));
  const run=spawnSync(process.env.CHROME_BIN||"google-chrome",["--headless","--no-sandbox","--disable-gpu","--disable-background-networking",
    "--no-first-run","--window-size=440,950","--virtual-time-budget=6000","--user-data-dir="+join(folder,"profile"),"--dump-dom",
    pathToFileURL(join(folder,"test.html")).href+"?from=2031-04-07&store_id=1"],{encoding:"utf8",timeout:45000,maxBuffer:4*1024*1024});
  if(run.error)throw run.error;
  assert.equal(run.status,0,run.stderr.slice(-1500));
  assert.equal(run.stdout.match(/<pre id="result">([^<]*)<\/pre>/)?.[1],"passed");
  console.log("Weekly manager assignments passed in Chrome.");
} finally {await rm(folder,{recursive:true,force:true});}
