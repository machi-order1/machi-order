const $=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const preview=params.get("preview")==="1";
const token=()=>localStorage.machi_access_token||localStorage.mo_staff_token;
const api="https://tejglrlkaqolbghoagqj.supabase.co/functions/v1/staff-talk";
let initialPeer=params.get("peer");
let groupDraft=params.get("group")==="1" && !initialPeer;
const applications=new Set();
const examplePosts=new Map(), confirmed=new Set();
let version=0,busy=false,people=[],nonce=null,nonceKey="";
function el(tag,text){const node=document.createElement(tag);node.textContent=text;return node;}
function tell(text){$("status").textContent=text;}
async function call(action,data={},store=Number($("store").value)||1){
  const response=await fetch(api,{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token()},body:JSON.stringify({action,data,store})});
  const value=await response.json();
  if(!response.ok){if(response.status===401){$("app").hidden=true;$("gate").hidden=false;}throw Error(value.error||"通信に失敗しました");}
  return value;
}
const roomKey=()=>[$("store").value,$("room").value].join("/");
function exampleThread(){
  if(!examplePosts.has(roomKey())) examplePosts.set(roomKey(),[{id:1,name:people.find(p=>p.id===$("room").value)?.name||"山本 陽子",body:$("room").value?"明日の入り時間を確認できますか？":"土曜の夜、研修のフォローをお願いします。",created_at:new Date().toISOString(),reads:0}]);
  const thread=examplePosts.get(roomKey());
  if(thread.length===1)thread.push({id:2,mine:true,body:"はい、確認しました！",created_at:new Date().toISOString(),reads:1});
  return thread;
}
function drawShifts(rows){
  const list=$("shifts");list.replaceChildren();
  for(const s of rows.filter(s=>!$("pending").checked||!s.confirmed)){
    const row=el("article","");row.append(el("b",s.name),el("p",s.day+"　"+s.start.slice(0,5)+"〜"+s.end.slice(0,5)));
    if(s.confirmed||!s.mine)row.append(el("small",s.confirmed?"本人確認済み":"本人の確認待ち"));
    else {const b=el("button","この勤務を確認しました");row.append(b);b.onclick=async()=>{
      b.disabled=true;
      try{if(preview)confirmed.add($("store").value);else await call("confirm",{id:s.id,day:s.day,start:s.start,end:s.end});await refresh();}
      catch(e){tell(e.message);b.disabled=false;}
    };}
    list.append(row);
  }
  if(!list.childElementCount)list.textContent=$("pending").checked?"未確認の勤務はありません":"今後45日間の確定シフトはありません";
}
const history=new Map();
let firstPage=true, followNext=false, loadingHistory=false, roomVersion=0;
const viewport=$("posts");
const nearBottom=()=>viewport.scrollHeight-viewport.clientHeight-viewport.scrollTop<24;
function resetRoom(){
  roomVersion++;history.clear();firstPage=true;followNext=true;loadingHistory=false;
  $("messages").replaceChildren();$("earlier").hidden=$("latest").hidden=true;
}
function renderMessages(){
  const fragment=document.createDocumentFragment();
  for(const post of [...history.values()].sort((a,b)=>a.id-b.id)){
    const row=el("article","");row.className=post.mine?"message mine":"message";
    row.dataset.id=post.id;
    const time=new Date(post.created_at).toLocaleString("ja-JP",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
    row.append(el("b",post.mine?"自分":post.name),el("p",post.body),el("small",time+(post.mine&&post.reads?"　既読 "+post.reads:"")));
    fragment.append(row);
  }
  $("messages").replaceChildren(fragment);
  if(!history.size)$("messages").textContent="まだメッセージはありません";
}
function updateThread(posts){
  const follow=firstPage||followNext||nearBottom();
  const hasNew=posts.some(p=>!history.has(p.id));
  if(firstPage)$("earlier").hidden=preview||posts.length<100;
  const top=viewport.scrollTop;
  for(const post of posts)history.set(post.id,post);
  renderMessages();
  viewport.scrollTop=follow?viewport.scrollHeight:top;
  if(follow)$("latest").hidden=true;
  else if(hasNew)$("latest").hidden=false;
  firstPage=false;followNext=false;
}
async function earlier(){
  if(loadingHistory||$("earlier").hidden||!history.size)return;
  const version=roomVersion;
  loadingHistory=true;
  try{
    const rows=await call("thread",{peer:$("room").value||null,before:Math.min(...history.keys())});
    if(version!==roomVersion)return;
    const anchor=[...$("messages").children].find(n=>n.getBoundingClientRect().bottom>viewport.getBoundingClientRect().top);
    const offset=anchor?.getBoundingClientRect().top;
    for(const post of rows)history.set(post.id,post);
    $("earlier").hidden=rows.length<100;
    renderMessages();
    if(anchor)viewport.scrollTop+=$("messages").querySelector('[data-id="'+anchor.dataset.id+'"]').getBoundingClientRect().top-offset;
  }catch(e){if(version===roomVersion)tell(e.message);}
  finally{if(version===roomVersion)loadingHistory=false;}
}
$("earlier").onclick=earlier;
viewport.onscroll=()=>{if(nearBottom())$("latest").hidden=true;else if(viewport.scrollTop<8)earlier();};
$("latest").onclick=()=>{viewport.scrollTop=viewport.scrollHeight;$("latest").hidden=true;};
async function refresh(){
  const stamp=++version,peer=$("room").value||null;
  try{
    const [posts,unread,shifts,openings]=preview?[exampleThread(),{},[{id:1,name:"見本・スタッフ",day:new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Tokyo"}).format(new Date()),start:"17:30",end:"22:00",mine:true,confirmed:confirmed.has($("store").value)}],{manage:false,rows:[{id:1,day:"見本・土曜日",start:"17:30",end:"22:00",applied:applications.has($("store").value)}]}]:
      await Promise.all([call("thread",{peer}),call("unread"),call("shifts"),call("openings")]);
    if(stamp!==version)return;
    for(const option of $("room").options){
      const n=unread[option.value||"group"]||0;option.text=option.dataset.label+(n?"（未読 "+n+"）":"");
    }
    updateThread(posts);
    drawShifts(shifts);
    $("cover").hidden=!openings.manage;
    const box=$("openings");box.replaceChildren();
    if(!openings.rows.length)box.textContent="現在、応募できる募集はありません";
    for(const opening of openings.rows){
      const row=el("article","");row.append(el("p",opening.day+"　"+opening.start.slice(0,5)+"〜"+opening.end.slice(0,5)));
      const apply=el("button",opening.applied?"応募済み（店長の確定待ち）":"入れます");apply.disabled=opening.applied;
      apply.onclick=async()=>{
        apply.disabled=true;
        try{
          if(preview)applications.add($("store").value);
          else{
            const res=await fetch(api.replace("staff-talk","workforce-api")+"?store_id="+$("store").value,{method:"POST",headers:{Authorization:"Bearer "+token(),"Content-Type":"application/json"},body:JSON.stringify({action:"coverage_respond",request_id:opening.id,response:"can_work"})});
            if(!res.ok)throw Error((await res.json()).error||"応募に失敗しました");
          }
          await refresh();
        }catch(e){tell(e.message);apply.disabled=false;}
      };
      row.append(apply);box.append(row);
    }
    if(!preview && !document.hidden && unread[peer||"group"] && posts.length)await call("read",{ids:posts.map(p=>p.id)});
  }catch(e){if(stamp===version)tell(e.message);}
}
async function storeChanged(){
  const stamp=++version;
  resetRoom();$("shifts").replaceChildren();$("room").replaceChildren();$("body").value="";$("send").disabled=true;
  people=preview?[{id:"demo",name:"見本・店長"},...["山本 陽子","森 はるか","中村 翔太","田中 葵"].map((name,i)=>({id:"demo-"+(i+1),name}))]:await call("people");
  if(stamp!==version)return;
  for(const [id,name] of [["","店舗グループ"],...people.map(p=>[p.id,p.name])]){
    const opt=new Option(name,id);opt.dataset.label=name;$("room").add(opt);
  }
  if(groupDraft){
    if(String($("store").value)===params.get("store_id"))$("body").value=(params.get("draft")||"").slice(0,2000);
    groupDraft=false;
  }
  if(initialPeer){
    if(people.some(p=>p.id===initialPeer)){
      $("room").value=initialPeer;$("body").value=(params.get("draft")||"").slice(0,2000);
    }else{tell("この店舗では指定した相手に個別連絡できません。宛先を確認してください。");}
    initialPeer=null;
  }
  $("cover").href="/emergency-cover.html?store_id="+$("store").value;$("cover").hidden=true;
  $("send").disabled=false;await refresh();
}
$("compose").onsubmit=async e=>{
  e.preventDefault();const body=$("body").value.trim();if(!body||busy)return;
  const key=JSON.stringify([roomKey(),body]);if(key!==nonceKey){nonce=crypto.randomUUID();nonceKey=key;}
  busy=true;$("send").disabled=$("room").disabled=$("store").disabled=true;
  try{
    if(preview)exampleThread().push({id:Date.now(),body,mine:true,created_at:new Date().toISOString(),reads:0});
    else{const result=await call("send",{peer:$("room").value||null,body,nonce});tell(result.notification_warning?"送信しました。一部の端末への通知に失敗しました。":result.unregistered_device?"送信しました。端末通知が未登録の相手にはアプリ内で届きます。":"送信しました。");}
    $("body").value="";nonceKey="";followNext=true;await refresh();
  }catch(e){tell(e.message);}finally{busy=false;$("send").disabled=$("room").disabled=$("store").disabled=false;}
};
$("push").onclick=async()=>{
  const status=$("pushState");
  try{
    if(!("PushManager" in window)||!("Notification" in window))throw Error("iPhoneではホーム画面に追加して、そこから開いてください。");
    if(await Notification.requestPermission()!=="granted")throw Error("端末の設定で通知を許可してください。");
    await navigator.serviceWorker.register("/sw.js");const reg=await navigator.serviceWorker.ready;
    let sub=await reg.pushManager.getSubscription();
    if(!sub){
      const key=await call("push_key");const bytes=Uint8Array.from(atob(key.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
      sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes});
    }
    await call("subscribe",{subscription:sub.toJSON()});status.textContent="この端末の新着通知を登録しました。";
  }catch(e){status.textContent=e.message;}
};
$("store").onchange=()=>storeChanged().catch(e=>tell(e.message));
$("room").onchange=()=>{resetRoom();$("body").value="";refresh();};$("pending").onchange=refresh;
async function init(){
  if(!preview&&!token()){$("gate").querySelector("a").href="/login.html?"+new URLSearchParams({next:location.pathname+location.search});$("gate").hidden=false;return;}
  const stores=preview?[{id:1,name:"長浜店"},{id:2,name:"白木原店"}]:await call("stores");
  if(!stores.length)throw Error("所属店舗が登録されていません");
  for(const s of stores)$("store").add(new Option(s.name,s.id));
  const requested=params.get("store_id");if(stores.some(s=>String(s.id)===requested))$("store").value=requested;
  $("app").hidden=false;$("push").hidden=preview;
  if(preview)tell("見本です。架空のスタッフで送信と勤務確認を試せます。");
  await storeChanged();
  setInterval(()=>{if(!document.hidden&&!$("app").hidden&&!busy&&$("room").options.length)refresh();},15000);
}
init().catch(e=>tell(e.message));
