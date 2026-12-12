import {assignmentPlan,openingKey} from "./week-assignment.js";
import {rosterColor,staffColors,shiftInk} from "./staff-colors.js";
import {lunchStatus} from "./week-coverage.js";
import {coverage,defaults,fits,modes,requiredRoles,roleNames,skills,validCounts} from "./evening-coverage.js";

const $=id=>document.getElementById(id);
let preview=new URLSearchParams(location.search).get("preview")==="1";
const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Tokyo"}).format(new Date());
const weekday=date=>"日月火水木金土"[new Date(date+"T12:00:00Z").getUTCDay()];
function add(date,days) {
  const value=new Date(date+"T12:00:00Z"); value.setUTCDate(value.getUTCDate()+days);
  return value.toISOString().slice(0,10);
}
const token=()=>localStorage.machi_access_token||localStorage.mo_staff_token;
const api="https://tejglrlkaqolbghoagqj.supabase.co/functions/v1/payroll-api";
let board, requestId=0, saving=false;
function node(tag,text,cls) {
  const el=document.createElement(tag);
  if(text!==null && text!==undefined) el.textContent=text;
  if(cls) el.className=cls;
  return el;
}
function select(options,value) {
  const el=node("select");
  for(const [key,label] of Object.entries(options)) el.add(new Option(label,key));
  el.value=value;
  return el;
}
function label(text,control) { const el=node("label",text); control.setAttribute("aria-label",text); el.append(control); return el; }
function time(value) {const el=node("input"); el.type="time"; el.value=value.slice(0,5); el.required=true; return el;}
function form(title) {
  const el=node("form"), group=node("fieldset"), line=node("div",null,"line");
  group.append(node("legend",title),line); el.append(group); return {el,line};
}
function button(text) { const el=node("button",text,"primary"); el.type="submit"; return el; }
function message(text){$("message").textContent=text;}
function example(store,start) {
  const staff=[{id:1,name:"山本 陽子",skill:"trainer"},{id:2,name:"森 はるか",skill:"trainee"},{id:3,name:"中村 翔太",skill:"support"}];
  const days=Array.from({length:7},(_,i)=>({work_date:add(start,i),mode:store===1?"closed":["solo","training","pair","training","solo","solo","solo"][i],starts:store===1?"17:00":"17:30",ends:"22:00",source:i===1||i===3?"date":"default",trading_enabled:store!==1}));
  if(store!==1) {
    days[4].mode="pair";
    days[4].role_counts={lead:1,trainer:0,support:2,trainee:0};
    days[4].source="weekday";
    days[4].custom_counts=true;
  }
  const shifts=store===1?[]:[{date:start,staff_id:1,start:"17:30",end:"22:00"},{date:add(start,1),staff_id:1,start:"17:30",end:"22:00"},{date:add(start,1),staff_id:2,start:"17:30",end:"22:00"},{date:add(start,2),staff_id:1,start:"17:30",end:"22:00"}];
  const requirements=Array.from({length:7},(_,day_of_week)=>[["10:30","14:00"],["12:00","15:00"]].map(([start_time,end_time])=>({day_of_week,start_time,end_time,required_staff:1}))).flat();
  const availability=[];
  staff.push({id:4,name:"田中 葵",skill:"trainer"});
  for(const person of staff) person.user="demo-"+person.id;
  for(const [i,day] of days.entries()){
    const wed=weekday(day.work_date)==="水";
    shifts.push({date:day.work_date,staff_id:wed?2:1,start:"10:30",end:"14:00"});
    if(!wed && i%2===0)shifts.push({date:day.work_date,staff_id:3,start:"12:00",end:"15:00"});
    if(wed)availability.push({user_id:"demo-2",work_date:day.work_date,preference:"preferred",available_from:"10:30",available_to:"14:00"});
    availability.push({user_id:"demo-1",work_date:day.work_date,preference:wed?"unavailable":"available",available_from:"10:30",available_to:"14:00"},{user_id:"demo-4",work_date:day.work_date,preference:"available",available_from:"10:30",available_to:"15:00"});
  }
  return {requirements,overrides:[],availability,stores:[{id:1,name:"長浜店"},{id:2,name:"白木原店"}],store,days,shifts,staff};
}
async function save(body) {
  if(saving || preview)return;
  saving=true;
  $("policy").inert=$("days").inert=$("people").inert=$("controls").inert=true;
  try {
    const response=await fetch(api,{method:"POST",headers:{Authorization:"Bearer "+token(),"Content-Type":"application/json"},body:JSON.stringify({...body,store_id:board.store})});
    const result=await response.json();
    if(!response.ok)throw Error(result.error||"保存できませんでした");
    await load("保存しました。");
  }catch(error){await load(error.message);}
  finally{saving=false;$("policy").inert=$("days").inert=$("people").inert=$("controls").inert=false;}
}
function countEditor() {
  const el=node("div",null,"line counts"), fields={};
  for(const [key,name] of Object.entries(roleNames)) {
    const input=node("input");
    input.type="number"; input.min="0"; input.max="9999"; input.step="1"; input.required=true;
    fields[key]=input; el.append(label(name+"の人数",input));
  }
  return {el,set(counts){for(const key in fields)fields[key].value=counts[key]??0;},
    read(){return Object.fromEntries(Object.entries(fields).map(([key,input])=>[key,input.valueAsNumber]));}};
}
const countsError="担当ごとの人数を確認してください。夜は責任者か指導担当が必要です。新人を入れるときは指導担当も入れてください。";
const templateFor=(day,mode)=>day.templates?.[mode] ?? {counts:defaults[mode]??{},revision:0};
function policyForm(day) {
  const policy=form("店舗の基本人数"), mode=select({solo:modes.solo,training:modes.training,pair:modes.pair},"solo");
  const counts=countEditor();
  mode.onchange=()=>counts.set(templateFor(day,mode.value).counts);mode.onchange();
  policy.line.append(label("変更する体制",mode),counts.el,button("基本人数を保存"));
  policy.el.onsubmit=e=>{
    e.preventDefault();
    const values=counts.read();
    if(!validCounts(values))return message(countsError);
    return save({action:"evening_template",date:day.work_date,mode:mode.value,
      counts:values,revision:templateFor(day,mode.value).revision});
  };
  return policy.el;
}
function dayCard(day) {
  const date=day.work_date,card=node("article",null,"card");
  const {relevant,gaps}=coverage(day,board.shifts,board.staff);
  card.append(node("h2",date+"（"+weekday(date)+"）夜　"+modes[day.mode]));
  const scope={date:"この日だけ",weekday:"曜日設定",default:"店舗の基本設定"}[day.source];
  card.append(node("small",scope+(day.mode==="closed"?"":"　"+day.starts.slice(0,5)+"〜"+day.ends.slice(0,5))));
  const required=requiredRoles(day);
  if(required.length) card.append(node("p",required.map(r=>r.label+" "+r.count+"人").join(" ＋ ")));
  if(!day.trading_enabled && day.mode!=="closed")card.append(node("p","この店舗の夜営業は休止設定です。","gap"));
  if(day.mode!=="closed" && date>=today) {
    if(!gaps.length) card.append(node("p","必要な担当がそろっています","ready"));
    for(const gap of gaps) card.append(node("p",gap.start+"〜"+gap.end+"　"+gap.roles.join("・")+"が不足","gap"));
  }
  if(relevant.length) {
    const names=new Map(board.staff.map(p=>[p.id,p.name]));
    for(const shift of relevant) card.append(node("p",(names.get(shift.staff_id)||"名簿を確認")+"　"+shift.start.slice(0,5)+"〜"+shift.end.slice(0,5)));
    if(day.mode==="closed")card.append(node("p","勤務予定が入っています。担当者の日程を確認してください。","gap"));
  }
  if(date<today)return card;
  const details=node("details");details.append(node("summary","体制を変更・担当を追加"));
  const rule=form("夜の体制"), mode=select({...modes,inherit:"個別指定を解除"},day.mode),
    applies=select({date:"この日だけ",weekday:"この日以降の毎週"+weekday(date)+"曜"},"date"), starts=time(day.starts),ends=time(day.ends);
  const peopleRule=select({basic:"店舗の基本人数を使う",custom:"この枠の人数を指定"},day.custom_counts?"custom":"basic");
  const countFields=countEditor(), choice=label("必要人数",peopleRule);
  function updateCounts() {
    const active=Object.hasOwn(defaults,mode.value) && mode.value!=="closed";
    choice.hidden=!active; countFields.el.hidden=!active || peopleRule.value!=="custom";
    for(const input of countFields.el.querySelectorAll("input")) input.disabled=countFields.el.hidden;
  }
  countFields.set(day.role_counts ?? defaults[day.mode]);
  peopleRule.onchange=updateCounts;
  mode.onchange=()=>{countFields.set(templateFor(day,mode.value).counts);updateCounts();};
  updateCounts();
  rule.line.append(label("体制",mode),label("適用する日",applies),choice,countFields.el,
    label("勤務枠の開始",starts),label("終了",ends),button("体制を保存"));
  rule.el.onsubmit=e=>{
    e.preventDefault();
    if(ends.value<=starts.value)return message("終了は開始より後にしてください。");
    const counts=countFields.el.hidden?undefined:countFields.read();
    if(counts && !validCounts(counts))return message(countsError);
    return save({action:"evening_rule",date,counts,scope:applies.value,mode:mode.value,starts:starts.value,ends:ends.value,revision:applies.value==="date"?day.date_revision:day.weekday_revision});
  };
  details.append(rule.el,node("small","日別設定を優先します。体制の変更後も、登録済みのスタッフの勤務予定は別途確認できます。"));
  if(day.mode!=="closed"){
    const assign=form("勤務予定を追加"),role=select(Object.fromEntries(required.map(r=>[r.label,r.label])),required[0].label),
      person=node("select"), start=time(day.starts),end=time(day.ends),submit=button("担当を登録");
    function candidates(){
      const list=board.staff.filter(s=>fits(role.value,s.skill));
      person.replaceChildren(new Option(list.length?"選んでください":"該当スタッフなし",""),...list.map(s=>new Option(s.name,s.id)));
      person.required=true; submit.disabled=!list.length;
    }
    role.onchange=candidates;candidates();
    assign.line.append(label("担当",role),label("スタッフ",person),label("開始",start),label("終了",end),submit);
    assign.el.onsubmit=e=>{
      e.preventDefault();
      if(start.value>=end.value || start.value>=day.ends.slice(0,5) || end.value<=day.starts.slice(0,5))return message("夜の勤務枠に重なる開始・終了時刻を選んでください。");
      return save({action:"evening_assign",staff_id:Number(person.value),shift_date:date,scheduled_start:start.value,scheduled_end:end.value,evening_role:role.value});
    };
    details.append(assign.el);
  }
  card.append(details);return card;
}
function drawWeek(){
  const rows=$("week-rows");
  rows.replaceChildren();
  $("week").hidden=false;
  let selected=null, expansion=null;
  $("range").textContent=[board.days[0],board.days.at(-1)].map(d=>d.work_date.slice(5).replace("-","/")).join(" 〜 ");
  for(const [i,day] of board.days.entries()){
    const date=day.work_date,row=node("tr");
    row.append(node("th",date.slice(5).replace("-","/")+" "+weekday(date)));
    const lunch=lunchStatus(board,date);
    const night=coverage(day,board.shifts,board.staff);
    const nightOff=!day.trading_enabled||day.mode==="closed";
    const maxMissing=Math.max(0,...lunch.map(b=>b.missing));
    const lunchNeedsTrainer=lunch.some(b=>b.trainerMissing);
    const empty=lunch.find(b=>!b.people.length);
    const worst=lunch.find(b=>b.trainerMissing)||empty||lunch.slice().sort((a,b)=>b.missing-a.missing||b.need-a.need)[0];
    const lunchLabel=lunchNeedsTrainer?"指導者なし":empty?"未配置":maxMissing?maxMissing+"人不足":"充足";
    const nightLabel=night.gaps[0]?.roles.join("・");
    function cell(title,subtitle,style,open){
      const td=node("td"),b=node("button",title,"slot "+style);
      b.prepend(node("span",({urgent:"!",short:"△",full:"✓",off:"–"})[style],"signal"));b.append(node("small",subtitle));b.setAttribute("aria-expanded","false");
      b.onclick=()=>{
        const closing=selected===b;
        if(expansion)expansion.remove();
        if(selected)selected.setAttribute("aria-expanded","false");
        selected=null;expansion=null;
        if(closing)return;
        selected=b;b.setAttribute("aria-expanded","true");
        expansion=node("tr",null,"inline-detail");const td=node("td");td.colSpan=3;
        const box=node("section");td.append(box);expansion.append(td);row.after(expansion);
        open(box);
        if(row.getBoundingClientRect().top<0)row.scrollIntoView({block:"start"});
      };td.append(b);row.append(td);
    }
    function detail(period,box){
      const heading=node("h2",date+"（"+weekday(date)+"）"+period);
      const close=node("button","閉じる");
      close.onclick=()=>{const trigger=selected;trigger.click();trigger.focus({preventScroll:true});};
      heading.append(close);box.append(heading);
      const openings=[];
      const schedule=node("details");schedule.append(node("summary","配置と勤務希望を見る"));
      function addOpening(start,end,role){
        if(!openings.some(o=>o.start===start&&o.end===end&&o.role===role))openings.push({start,end,role});
      }
      if(period==="昼"){
        for(const b of lunch){
          const names=b.people.map(p=>p.name).join("・")||"未配置";
          schedule.append(node("p",b.start+"〜"+b.end+"　"+names+"（必要 "+b.need+"人）"));
          if(b.missing||b.trainerMissing) addOpening(b.start,b.end,b.trainerMissing?"指導担当":"スタッフ");
        }
        const trainees=board.staff.filter(p=>p.skill==="trainee"&&board.availability.some(a=>a.user_id===p.user&&a.work_date===date&&a.preference!=="unavailable"&&lunch.some(b=>a.available_from?.slice(0,5)<b.end&&a.available_to?.slice(0,5)>b.start)));
        for(const trainee of trainees){
          const wish=board.availability.find(a=>a.user_id===trainee.user&&a.work_date===date);
          schedule.append(node("p","新人の勤務希望　"+trainee.name+"　"+wish.available_from.slice(0,5)+"〜"+wish.available_to.slice(0,5)));
          for(const b of lunch.filter(b=>!b.trainerMissing&&!b.people.some(p=>p.skill==="trainer")&&wish.available_from.slice(0,5)<b.end&&wish.available_to.slice(0,5)>b.start)){
            addOpening(b.start,b.end,"指導担当");
          }
        }
        if(!lunch.length)box.append(node("p","昼の勤務枠が設定されていません"));
      }else{
        if(nightOff)box.append(node("p","夜営業は休止です"));
        else{
          for(const s of night.relevant)schedule.append(node("p",s.start.slice(0,5)+"〜"+s.end.slice(0,5)+"　"+(board.staff.find(p=>p.id===s.staff_id)?.name||"名簿を確認")));
          for(const gap of night.gaps)for(const r of gap.roles)addOpening(gap.start,gap.end,r.replace(/ \d+人$/,""));
          if(!night.gaps.length)box.append(node("p","必要な担当がそろっています"));
        }
      }
      if(openings.length){
        const chooser=node("div",null,"times"),panel=node("div");
        const priority=period==="昼"?worst:null;
        if(priority)openings.sort((a,b)=>Number(b.start===priority.start)-Number(a.start===priority.start));
        const buttons=[];
        function show(index){
          const o=openings[index];panel.replaceChildren();
          buttons.forEach((b,i)=>b.setAttribute("aria-pressed",String(i===index)));
          candidateList(panel,date,o.start,o.end,o.role);
        }
        openings.forEach((o,i)=>{
          const b=node("button",o.start+"〜"+o.end+(o.role==="スタッフ"?"":" "+o.role));
          buttons.push(b);b.onclick=()=>show(i);chooser.append(b);
        });
        box.append(chooser,panel);show(0);
      }
      if(schedule.childElementCount>1){schedule.open=!openings.length;box.append(schedule);}
      if(period==="夜"){
        const edit=node("button","この日の夜の設定");
        edit.onclick=()=>{$("all-days").open=true;const card=$("days").children[i];const settings=card.querySelector("details");if(settings)settings.open=true;card.scrollIntoView();};
        box.append(edit);
      }
    }
    cell(lunch.length?lunchLabel:"枠なし",worst?(maxMissing||lunchNeedsTrainer?worst.start+"〜"+worst.end:worst.people.map(p=>p.name.split(" ")[0]).join("・")):"",!lunch.length?"off":lunchNeedsTrainer||lunch.some(b=>!b.people.length)?"urgent":maxMissing?"short":"full",box=>detail("昼",box));
    cell(nightOff?"休止":nightLabel?(night.relevant.length?"担当不足":"未配置"):"充足",nightOff?"":nightLabel||modes[day.mode],nightOff?"off":nightLabel&&(!night.relevant.length||night.gaps.some(g=>g.roles.some(r=>r.startsWith("指導担当"))))?"urgent":nightLabel?"short":"full",box=>detail("夜",box));
    rows.append(row);
  }
}
function candidateList(box,date,start,end,role){

  const candidates=board.staff.filter(p=>role==="スタッフ"||fits(role,p.skill)).map(person=>{
    const reply=board.availability.find(a=>a.work_date===date&&a.user_id===person.user);
    const assigned=board.shifts.some(s=>s.date===date&&s.staff_id===person.id&&s.start&&s.end&&s.start.slice(0,5)<end&&s.end.slice(0,5)>start);
    const status=assigned?"配置済み":reply?.preference==="unavailable"?"休み希望":!reply?"未回答":reply.available_from?.slice(0,5)<=start&&reply.available_to?.slice(0,5)>=end?"勤務希望あり":"希望時間外";
    return {person,status};
  });
  const order=["勤務希望あり","未回答","希望時間外","休み希望","配置済み"];
  candidates.sort((a,b)=>order.indexOf(a.status)-order.indexOf(b.status));
  const willing=candidates.filter(c=>c.status==="勤務希望あり").length;
  const others=node("details");others.append(node("summary","ほかのスタッフ"));
  box.append(node("h3",willing?"勤務希望あり":"勤務希望者なし"));
  if(!willing && date>=today){
    const link=node("a","店舗グループでこの枠を募集する");
    const q=new URLSearchParams({store_id:board.store,group:"1",draft:date+"（"+weekday(date)+"）"+start+"〜"+end+"、"+role+"で入れる方は返信をお願いします。"});
    if(preview)q.set("preview","1");
    link.href="/staff-talk.html?"+q;box.append(link);
  }
  for(const {person,status} of candidates){
    const line=node("p",null,"person");
    if(person.user&&["勤務希望あり","未回答"].includes(status)&&date>=today){
      const link=node("a",person.name+" さんに聞く");
      const query=new URLSearchParams({store_id:board.store,peer:person.user,draft:date+"（"+weekday(date)+"）"+start+"〜"+end+"、"+role+"で入れますか？"});
      if(preview)query.set("preview","1");
      link.href="/staff-talk.html?"+query;line.append(link);
    }else line.append(node("b",person.name));
    line.append(node("small",status));
    if(status==="勤務希望あり"||(!willing&&status==="未回答"))box.append(line);else others.append(line);
  }
  if(others.childElementCount>1)box.append(others);
  if(!candidates.length)box.append(node("p","この担当ができるスタッフの登録がありません"));
}

const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3,5));
function staffColor(id){
  const person=board.staff.find(p=>p.id===id);
  const local=localStorage.getItem("shift-color-"+(preview?"demo":"live")+"-"+id);
  return rosterColor({id,shift_color:person?.shift_color||local});
}
let choosing = false, chosenStaff = "", placing = false;
const picked = new Map();
const gapButtons = new Map();
function closeAssignment() {
  choosing = false; chosenStaff = ""; picked.clear();
  $("assignment").hidden = true; $("assignment-reload").hidden = true;
  $("start-assignment").setAttribute("aria-expanded","false");
  for (const b of gapButtons.values()) b.removeAttribute("aria-pressed");
}
function showAssignment() {
  choosing = true;
  $("start-assignment").setAttribute("aria-expanded","true");
  $("assignment").hidden = false;
  const selector = $("assignment-staff");
  if (!selector.options.length) {
    selector.replaceChildren(new Option("スタッフを選ぶ",""), ...board.staff.map(p => new Option(p.name,p.id)));
  }
  selector.value = chosenStaff;
  for (const [key,b] of gapButtons) b.setAttribute("aria-pressed",String(picked.has(key)));
  const person = board.staff.find(p => String(p.id) === chosenStaff);
  const plan = person && assignmentPlan(board,picked.values(),person);
  const summary = $("assignment-summary");
  const lines = plan?.runs ?? [...picked.values()];
  summary.textContent = lines.map(s => dateLabel(s.date) + " " + s.start + "〜" + s.end).join(" ／ ");
  $("assignment-status").textContent = plan?.errors[0] || plan?.warnings.join(" ／ ") ||
    (picked.size ? (person ? "" : "配置するスタッフを選んでください。") : "表の「＋募集」をタップ。もう一度タップすると選択を外せます。");
  const submit = $("assignment-save");
  submit.disabled = !person || !picked.size || Boolean(plan?.errors.length) || placing;
  submit.textContent = (plan?.warnings.length ? "口頭確認済みとして" : "") + (picked.size ? picked.size + "枠を" : "") + (preview ? "見本に配置" : "配置する");
}
function dateLabel(date) {return Number(date.slice(5,7)) + "/" + Number(date.slice(-2)) + "（" + weekday(date) + "）";}
$("assignment-staff").onchange = e => {chosenStaff = e.target.value; showAssignment();};
$("start-assignment").onclick = () => {if (!choosing) showAssignment(); else $("assignment-staff").focus();};
$("assignment-close").onclick = () => {closeAssignment(); $("calendar-panel").replaceChildren();};
$("assignment-save").onclick = async () => {
  const owner = board, person = board.staff.find(p => String(p.id) === chosenStaff);
  if (placing || !choosing || !person || !picked.size) return;
  const plan = assignmentPlan(board,picked.values(),person);
  if (plan.errors.length) return showAssignment();
  placing = true;
  const main = document.querySelector("main"); main.inert = true;
  $("assignment-status").textContent = "配置を保存中…";
  const completed = person.name + "さんを" + picked.size + "枠に配置しました。";
  try {
    if (preview) {
      for (const run of plan.runs) owner.shifts.push({date:run.date,start:run.start,end:run.end,staff_id:person.id});
      closeAssignment(); render(); message("見本 · " + completed);
    } else {
      const response = await fetch(api,{method:"POST",headers:{Authorization:"Bearer " + token(),"Content-Type":"application/json"},
        body:JSON.stringify({action:"week_assign",store_id:owner.store,staff_id:person.id,slots:plan.parts})});
      const result = await response.json();
      if (!response.ok || !result.ok) throw Error(result.error || "保存結果を確認できませんでした。");
      await load(completed);
    }
  } catch (error) {
    $("assignment-status").textContent = error.message + " 選択を見直すか、最新の表を読み込んでください。";
    $("assignment-reload").hidden = false;
  } finally {placing = false; main.inert = false;}
};
$("assignment-reload").onclick = () => load();

function drawCalendar(){
  gapButtons.clear();
  const grid=$("calendar-grid"), totals=$("calendar-totals"), panel=$("calendar-panel");
  grid.replaceChildren();totals.replaceChildren();panel.replaceChildren();
  const dates=board.days.map(d=>d.work_date);
  const shifts=board.shifts.filter(s=>dates.includes(s.date)&&s.start&&s.end&&minutes(s.end)>minutes(s.start));
  const byStaff=new Map(board.staff.map(p=>[p.id,p]));
  const daily=board.days.map(day=>{
    const gaps=lunchStatus(board,day.work_date).filter(b=>b.missing||b.trainerMissing).map(b=>({...b,role:b.trainerMissing?"指導担当":"スタッフ",period:"lunch"}));
    const off=!day.trading_enabled||day.mode==="closed";
    if(!off)for(const g of coverage(day,board.shifts,board.staff).gaps){
      gaps.push({...g,role:g.roles[0].replace(/ \d+人$/,""),roles:g.roles,period:"evening"});
    }
    return {day,off,gaps};
  });
  const times=[...shifts,...daily.flatMap(d=>d.gaps)];
  const first=Math.floor(Math.min(600,...times.map(s=>minutes(s.start)))/60)*60;
  const last=Math.ceil(Math.max(900,...times.map(s=>minutes(s.end)),...daily.filter(d=>!d.off).map(d=>minutes(d.day.ends)))/60)*60;
  const length=last-first;
  grid.style.setProperty("--hours",length/60);
  grid.append(node("span"));
  for(const date of dates){
    const b=node("button",weekday(date)+" "+Number(date.slice(-2)),"cal-date");
    b.setAttribute("aria-label",date+"の日別シフト");b.onclick=()=>showDay(date);grid.append(b);
  }
  const axis=node("div",null,"cal-axis");
  for(let m=first;m<=last;m+=60){const t=node("span",String(m/60));t.style.top=(m-first)*100/length+"%";axis.append(t);}
  grid.append(axis);
  function open(title,body){
    const close=node("button","閉じる");close.onclick=()=>panel.replaceChildren();
    panel.replaceChildren(node("h3",title),close,body);panel.scrollIntoView({block:"nearest"});
  }
  for(const {day,off,gaps} of daily){
    const col=node("div",null,"cal-col"), date=day.work_date;
    const events=shifts.filter(s=>s.date===date).map(s=>({...s,name:byStaff.get(s.staff_id)?.name||"名簿未登録"}));
    events.push(...gaps.map(g=>({...g,gap:true,name:"＋"+(g.role==="スタッフ"?"募集":g.role)})));
    events.sort((a,b)=>minutes(a.start)-minutes(b.start)||minutes(b.end)-minutes(a.end));
    let group=[],ends=[];
    function paint(){
      for(const e of group){
        const b=node("button",e.name,e.gap?"cal-gap":"cal-event");
        const color=e.gap?"":staffColor(e.staff_id);
        if(color){b.style.backgroundColor=color;
          b.style.color=shiftInk(color);}
        b.style.top=(minutes(e.start)-first)*100/length+"%";b.style.height=(minutes(e.end)-minutes(e.start))*100/length+"%";
        b.style.left=e.lane*100/ends.length+"%";b.style.width=100/ends.length+"%";
        const duration=e.start.slice(0,5)+"〜"+e.end.slice(0,5);
        b.title=date+" "+duration+" "+e.name;b.setAttribute("aria-label",b.title);
        const editable = e.gap && (e.period === "lunch" || date >= today);
        const slot = editable && {date,start:e.start.slice(0,5),end:e.end.slice(0,5),period:e.period,roles:e.roles||[e.role]};
        if (editable) gapButtons.set(openingKey(slot),b);
        b.onclick=()=>{
          if (editable && !document.body.classList.contains("sharing")) {
            const key=openingKey(slot);
            if (picked.has(key)) picked.delete(key); else picked.set(key,slot);
            showAssignment();
            panel.replaceChildren();
            if (picked.has(key)) {
              const details=node("details"); details.append(node("summary",dateLabel(date)+" "+duration+"の希望・候補を見る"));
              for(const role of slot.roles)candidateList(details,date,slot.start,slot.end,role.replace(/ \d+人$/,""));
              const dayLink=node("button","この日を開く");dayLink.onclick=()=>showDay(date);details.append(dayLink);
              panel.append(details);
            }
            return;
          }
          const body=node("div");if(e.gap){
          for(const r of e.roles||[e.role])candidateList(body,date,e.start,e.end,r.replace(/ \d+人$/,""));
        }else body.append(node("strong",e.name));const daily=node("button","この日を開く");daily.onclick=()=>showDay(date);body.append(daily);open(date+"（"+weekday(date)+"） "+duration,body);};
        col.append(b);
      }
      group=[];ends=[];
    }
    for(const e of events){
      const start=minutes(e.start);
      if(group.length&&ends.every(end=>end<=start))paint();
      const free=ends.findIndex(end=>end<=start);e.lane=free<0?ends.length:free;
      ends[e.lane]=minutes(e.end);group.push(e);
    }
    paint();grid.append(col);
  }
  $("calendar-title").textContent=(board.stores.find(s=>Number(s.id)===Number(board.store))?.name||"")+"　"+dates[0].slice(5).replace("-","/")+"〜"+dates[6].slice(5).replace("-","/")+(preview?"（見本）":"");
  $("start-assignment").hidden = !gapButtons.size || !board.staff.length;
  if (choosing) showAssignment();
  $("calendar-note").textContent=daily.every(d=>d.off)?"夜営業は休止中":"";
  for(const p of board.staff){
    const shiftsForPerson=shifts.filter(s=>s.staff_id===p.id);
    const duration=shiftsForPerson.reduce((sum,s)=>sum+minutes(s.end)-minutes(s.start),0);
    const row=node("div",null,"cal-total"),color=node("span");
    color.style.cssText="width:1em;height:1em;border-radius:50%;background:"+staffColor(p.id);
    if(preview){
      const options=Object.fromEntries(staffColors.map(([name,c])=>[c,name]));
      const current=staffColor(p.id);
      if(!options[current])options[current]="以前の色";
      const choices=select(options,current);
      choices.setAttribute("aria-label",p.name+"の見本色");
      choices.onchange=()=>{localStorage.setItem("shift-color-demo-"+p.id,choices.value);drawCalendar();};
      row.append(choices);
    }
    row.append(color,node("b",p.name),node("span",new Set(shiftsForPerson.map(s=>s.date)).size+"日・"+shiftsForPerson.length+"枠・"+Math.floor(duration/60)+"時間"+(duration%60?duration%60+"分":"")));totals.append(row);
  }
}

let activeDay=new URLSearchParams(location.search).get("day");
function showDay(date){
  if(date) closeAssignment();
  activeDay=date;
  const box=$("daily"), day=board.days.find(d=>d.work_date===date);
  document.body.classList.toggle("day-mode",Boolean(day));box.hidden=!day;box.replaceChildren();
  if(!day)return;
  const back=node("button","‹ 週間表に戻る");back.onclick=()=>showDay(null);
  box.append(back,node("h2",date+"（"+weekday(date)+"）の日別シフト"));
  const roster=node("div"), editor=node("div");
  box.append(roster,editor);roster.append(node("h3","勤務予定"));
  const scheduled=board.shifts.filter(s=>s.date===date&&s.start&&s.end).sort((a,b)=>a.start.localeCompare(b.start));
  for(const shift of scheduled){
    const person=board.staff.find(p=>p.id===shift.staff_id),line=node("div",null,"day-line"),dot=node("i");
    dot.style.backgroundColor=staffColor(shift.staff_id);
    line.append(dot,node("b",person?.name||"名簿未登録"),node("span",shift.start.slice(0,5)+"〜"+shift.end.slice(0,5)));
    if(person&&date>=today){const edit=node("button","時間変更");edit.onclick=()=>editDay(shift);line.append(edit);}
    roster.append(line);
  }
  if(!scheduled.length)roster.append(node("p","まだ配置されていません"));
  if(date>=today&&board.staff.length){const plus=node("button","＋ スタッフを追加");plus.onclick=()=>editDay(null);roster.append(plus);}
  box.append(node("h3","昼の時間帯別人数"));
  for(const block of lunchStatus(board,date)){
    const line=node("div",null,"day-line");
    line.append(node("b",block.start+"〜"+block.end),node("span",block.people.length+"人／必要"+block.need+"人"));
    if(block.missing||block.trainerMissing){
      const role=block.trainerMissing?"指導担当":"スタッフ",toggle=node("button",block.trainerMissing?"指導担当を探す":"あと"+block.missing+"人を探す"), candidates=node("div");
      toggle.onclick=()=>{if(candidates.childElementCount)candidates.replaceChildren();else candidateList(candidates,date,block.start,block.end,role);};
      line.append(toggle);box.append(line,candidates);
    }else box.append(line);
  }
  if(!day.trading_enabled||day.mode==="closed")box.append(node("p","夜営業は休止中"));
  else for(const gap of coverage(day,board.shifts,board.staff).gaps)box.append(node("p","夜 "+gap.start+"〜"+gap.end+"　"+gap.roles.join("・")+" が不足","day-status"));
  function editDay(original){
    const owner=board, f=form(original?"勤務時間を変更":"スタッフを追加");
    const person=select(Object.fromEntries(board.staff.map(p=>[p.id,p.name])),original?.staff_id||board.staff[0].id);
    person.disabled=Boolean(original);
    const start=time(original?.start||"12:00"),end=time(original?.end||"14:00"),status=node("p"), submit=button(preview?"見本に反映":"勤務予定を保存");
    f.line.append(label("スタッフ",person),label("開始",start),label("終了",end),submit,status);editor.replaceChildren(f.el);start.focus();
    f.el.onsubmit=async event=>{
      event.preventDefault();if(submit.disabled)return;
      const id=Number(person.value), from=start.value,to=end.value;
      if(from>=to){status.textContent="終了は開始より後にしてください";return;}
      if(owner.shifts.some(s=>s!==original&&s.date===date&&s.staff_id===id&&s.start&&s.end&&s.start.slice(0,5)<to&&s.end.slice(0,5)>from)){status.textContent="このスタッフには重なる勤務があります";return;}
      submit.disabled=true;
      try{
        if(preview){
          const target=original||{date,staff_id:id};target.start=from;target.end=to;if(!original)owner.shifts.push(target);
          render();message("見本に反映しました。この画面で確認できます。");return;
        }
        const headers={Authorization:"Bearer "+token(),"Content-Type":"application/json"};
        const body={action:original?"shift_update":"shift_create",staff_id:id,store_id:owner.store,shift_date:date,scheduled_start:from,scheduled_end:to};
        if(original){
          const r=await fetch(api+"?"+new URLSearchParams({month:date.slice(0,7),store_id:owner.store}),{headers,cache:"no-store"});
          if(!r.ok)throw Error("勤務予定を確認できませんでした");
          const data=await r.json(), matches=data.staff.find(p=>p.id===id)?.shifts.filter(s=>s.shift_date===date&&s.status==="scheduled"&&s.scheduled_start?.slice(0,5)===original.start.slice(0,5)&&s.scheduled_end?.slice(0,5)===original.end.slice(0,5));
          if(matches?.length!==1)throw Error("勤務が変更済みか打刻済みです。再読み込みしてください");
          body.shift_id=matches[0].id;body.expected_updated_at=matches[0].updated_at;
        }
        if(owner!==board||activeDay!==date||!f.el.isConnected)return;
        const r=await fetch(api,{method:"POST",headers,body:JSON.stringify(body)}), result=await r.json();
        if(!r.ok)throw Error(result.error||"保存できませんでした");
        await load("勤務予定を保存しました");
      }catch(error){status.textContent=error.message;}
      finally{submit.disabled=false;}
    };
  }
}
function render() {
  drawCalendar();$("calendar").hidden=false;showDay(activeDay);
  drawWeek();
  $("controls").hidden=false;
  $("store").replaceChildren(...board.stores.map(s=>new Option(s.name,s.id)));
  $("store").value=String(board.store);
  $("people").hidden=false;
  const firstDay=board.days[0];
  $("policy").hidden=firstDay.work_date<today;
  $("policy-body").replaceChildren(node("p",firstDay.work_date+"から、この店舗の対象の体制に適用します。日別・曜日別に人数を指定した枠は、その設定を優先します。"),policyForm(firstDay));
  $("staff-list").replaceChildren(...board.staff.map(p=>{
    const el=node("form",null,"line staff-line"), choice=select(skills,p.skill);
    el.append(label(p.name,choice),button("保存"));
    el.onsubmit=e=>{e.preventDefault();return save({action:"evening_skill",staff_id:p.id,skill:choice.value,revision:p.revision});};
    return el;
  }));
  $("days").replaceChildren(...board.days.map(dayCard));
  if(preview) document.querySelectorAll("form button[type=submit]").forEach(button=>button.disabled=true);
}
async function load(feedback="") {
  closeAssignment(); $("assignment-staff").replaceChildren(); $("assignment-reload").hidden=true;
  const id=++requestId, store=$("store").value || new URLSearchParams(location.search).get("store_id") || "",date=$("from").value;
  $("calendar").hidden=true;$("week").hidden=true;$("all-days").open=false;
  $("days").replaceChildren();$("policy").hidden=$("people").hidden=true;message("読み込み中…");
  try {
    if(!date)throw Error("表示開始日を選んでください。");
    let fresh;
    if(preview)fresh=example(Number(store)||2,date);
    else {
      const response=await fetch(api+"?"+new URLSearchParams({view:"evening",store,date}),{headers:{Authorization:"Bearer "+token()},cache:"no-store"});
      fresh=await response.json();
      if(!response.ok){if(response.status===401 && id===requestId){preview=true;$("login").hidden=false;return load();}throw Error(fresh.error||"読み込みできませんでした");}
    }
    if(id!==requestId)return;board=fresh;render();
    message(preview?"見本 · スタッフ名と勤務は架空です":feedback);
  }catch(error){if(id===requestId)message((feedback?feedback+" ":"")+error.message);}
}
$("share").onclick=()=>{closeAssignment();$("calendar-panel").replaceChildren();const on=document.body.classList.toggle("sharing");$("share").textContent=on?"戻る":"共有用表示";window.scrollTo(0,0);};
const initialDate=new URLSearchParams(location.search).get("from")||"";
$("from").value=/^\d{4}-\d{2}-\d{2}$/.test(initialDate)?initialDate:add(today,-new Date(today+"T12:00:00Z").getUTCDay());
$("from").onchange=$("store").onchange=()=>load();
$("prev").onclick=()=>{$("from").value=add($("from").value,-7);load();};
$("next").onclick=()=>{$("from").value=add($("from").value,7);load();};
if(!token())preview=true;
if(preview){$("login").hidden=false;load();}
else {await import("./machi-ui-config.js");load();}
