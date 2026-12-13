(() => {
  const el=id=>document.getElementById(id), store=Number(window.MACHI_STORE_ID)===2?2:1;
  const url=path=>'/'+path+'.html?store_id='+store;
  el('store').textContent=store===2?'白木原店':'長浜店';
  el('back').href=url('staff');el('talk').href=url('staff-talk');
  const supported='serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const element=(tag,value)=>{const node=document.createElement(tag);node.textContent=value;return node;};
  async function api(action,data={}) {
    const token=localStorage.machi_access_token||localStorage.mo_staff_token;
    if(!token){login();throw Error('ログインが必要です');}
    const r=await fetch('https://tejglrlkaqolbghoagqj.supabase.co/functions/v1/staff-talk',{method:'POST',cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({store,action,data})});
    if(r.status===401){login();throw Error('ログインが必要です');}
    const value=await r.json();if(!r.ok)throw Error(value.error||'通信を確認してください');return value;
  }
  function login(){location.replace('/login.html?next='+encodeURIComponent(url('notifications')));}
  async function subscription(){const reg=supported&&await navigator.serviceWorker.getRegistration();return reg?reg.pushManager.getSubscription():null;}
  function drawPeople(data) {
    const host=el('people');host.replaceChildren();el('preferences').hidden=!data.people.length;
    const required=data.people.filter(p=>!p.registered).length;
    el('attention-filter').hidden=!data.manager;
    el('device-counts').textContent=data.manager?'端末登録済み '+(data.people.length-required)+'人 ／ 登録が必要 '+required+'人':'';
    el('attention-only').onchange=()=>drawPeople(data);
    for(const p of data.people){
      if(data.manager&&el('attention-only').checked&&p.registered)continue;
      const row=element('div','');row.className='person';const label=element('b',p.name);
      const badge=element('small',!p.linked?'ログイン連携待ち':p.registered?'✓ 端末登録済み':'端末未登録');
      badge.className=p.registered?'registered':'needs-device';label.append(badge);row.append(label);
      if(data.manager){
        const select=element('select','');select.setAttribute('aria-label',p.name+'の通知時刻');
        select.add(new Option('前日20時＋当日1時間前','both'));select.add(new Option('当日1時間前のみ','hour'));
        select.value=p.evening?'both':'hour';select.onchange=async()=>{
          const previous=p.evening;select.disabled=true;
          try{await api('notice_set',{person:p.person,evening:select.value==='both'});p.evening=select.value==='both';el('feedback').textContent=p.name+'さんの設定を保存しました';}
          catch(e){select.value=previous?'both':'hour';el('feedback').textContent=e.message;}finally{select.disabled=false;}
        };row.append(select);
      }else row.append(element('span',p.evening?'前日20時＋当日1時間前':'当日1時間前のみ'));
      host.append(row);
    }
  }
  function drawNotes(notes){
    const host=el('notes');host.replaceChildren();
    if(!notes.length)host.append(element('p','お知らせはまだありません'));
    for(const n of notes){
      const row=element('article','');row.append(element('small',new Date(n.created_at).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'})),element('b',n.title),element('p',n.body||''));
      const target={collection_open:['shift-request','希望を提出'],shift_submission_reminder:['shift-request','希望を提出'],availability_submitted:['shift-collection','提出状況を確認'],shift_evening:['my-shifts','勤務を確認'],shift_hour:['my-shifts','勤務を確認'],shift_published:['my-shifts','勤務を確認']}[n.notification_type];
      if(target){const a=element('a',target[1]);a.href=url(target[0]);row.append(a);}
      if(n.status==='unread'){const b=element('button','確認した');b.onclick=async()=>{b.disabled=true;try{await api('notice_read',{id:n.id});b.replaceWith(element('small','確認済み'));}catch(e){el('feedback').textContent=e.message;b.disabled=false;}};row.append(b);}
      else row.append(element('small','確認済み'));host.append(row);
    }
  }
  async function load(){
    const sub=await subscription();const state=await api('notice_state',{endpoint:sub?.endpoint});
    const enabled=supported&&Notification.permission==='granted'&&state.registered;
    el('device').textContent=enabled?'この端末は登録済みです。テスト通知で到着を確認できます。':!supported?'iPhoneはSafariの共有から「ホーム画面に追加」して、そのアイコンから開いてください。':Notification.permission==='denied'?'通知がオフです。端末の設定でMACHI ORDERの通知を許可してください。':'この端末の通知は未登録です。iPhoneはホーム画面に追加したアイコンから登録してください。';
    el('enable').disabled=!supported||enabled;el('test').disabled=!enabled;drawPeople(state);drawNotes(state.notes);
  }
  el('enable').onclick=async()=>{
    el('enable').disabled=true;
    try{
      if(await Notification.requestPermission()!=='granted')throw Error('この端末で通知を許可してください。');
      await navigator.serviceWorker.register('/sw.js');const reg=await navigator.serviceWorker.ready;
      let sub=await reg.pushManager.getSubscription();
      if(!sub){const key=await api('push_key');sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:Uint8Array.from(atob(key.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))});}
      await api('subscribe',{subscription:sub.toJSON()});await load();el('feedback').textContent='登録しました。自分にテスト通知を送れます。';
    }catch(e){el('feedback').textContent=e.message;el('enable').disabled=false;}
  };
  el('test').onclick=async()=>{
    el('test').disabled=true;try{await api('notice_test',{endpoint:(await subscription())?.endpoint});el('feedback').textContent='テスト通知を送信しました。通知センターをご確認ください。';}
    catch(e){el('feedback').textContent=e.message;}finally{await load().catch(e=>el('feedback').textContent=e.message);}
  };
  const refresh=()=>load().catch(e=>{el('device').textContent='通知状態を確認できません';el('feedback').textContent=e.message;});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});refresh();
})();
