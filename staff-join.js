(() => {
  const base='https://tejglrlkaqolbghoagqj.supabase.co';
  const key='sb_publishable_beZla85Y6Ngrx0hji9I9rg_FbcRSUoT';
  const el=id=>document.getElementById(id);
  const say=text=>{el('message').textContent=text;};
  const params=new URLSearchParams(location.search), fragment=new URLSearchParams(location.hash.slice(1));
  const view=params.get('view')||'apply';
  const code=ticket=>ticket.slice(0,8).toUpperCase();
  const bearer=()=>localStorage.getItem('machi_access_token')||localStorage.getItem('mo_staff_token');
  function login() {
    el('login-link').href='/login.html?next='+encodeURIComponent(location.pathname+location.search+location.hash);
    el('login').hidden=false;
  }
  async function post(path,body,session=false) {
    if (session && !bearer()) {login();throw Error('本人のアカウントでログインしてください。');}
    const headers={apikey:key,'Content-Type':'application/json'};
    if (session) headers.Authorization='Bearer '+bearer();
    const r=await fetch(base+path,{method:'POST',headers,body:JSON.stringify(body)});
    const data=await r.json();
    if (!r.ok) {
      if (session && r.status===401) login();
      throw Error(data.error||data.message||'通信を確認して、もう一度お試しください。');
    }
    return data;
  }
  const call=body=>post('/functions/v1/staff-join-api',body,true);
  async function start() {
    if (view==='apply') {
      el('existing').hidden=false;
      if (!fragment.get('invite')) {say('店のグループLINEにある登録リンクを開いてください。');return;}
      el('apply').hidden=false;
      el('request-form').onsubmit=async event=>{
        event.preventDefault();const f=event.currentTarget, button=f.querySelector('button');button.disabled=true;say('');
        try {
          const values=new FormData(f);
          const ticket=await post('/rest/v1/rpc/request_staff_phone_join',{p_link:fragment.get('invite'),p_name:values.get('name').trim(),p_email:values.get('email').trim()});
          localStorage.setItem('machi_phone_join_started','1');
          el('number').textContent=code(ticket);el('apply').hidden=true;el('receipt').hidden=false;f.reset();
          el('copy').onclick=async()=>{try {await navigator.clipboard.writeText('スタッフ登録の申請番号：'+code(ticket));say('申請番号をコピーしました。');}
            catch {say('画面の申請番号をLINEで店長に伝えてください。');}};
        } catch(e) { say(e.message);button.disabled=false; }
      };
      return;
    }
    if (view==='pending') {
      el('heading').textContent='スタッフ登録の確認';
      const {requests}=await call({action:'pending'});el('pending').hidden=false;
      for (const r of requests) {
        const li=document.createElement('li'), link=document.createElement('a');
        link.href='?view=review#ticket='+encodeURIComponent(r.id);link.textContent=r.display_name+' ／ '+(r.stores?.name||'')+' ／ '+code(r.id);
        li.append(link);el('requests').append(li);
      }
      if (!requests.length) say('現在、確認待ちの申請はありません。');
      return;
    }
    if (view==='review') {
      el('heading').textContent='本人の登録申請を確認';
      const ticket=fragment.get('ticket'), r=await call({action:'review',ticket});
      el('review').hidden=false;el('applicant').textContent=r.name+' ／ '+code(ticket);el('email').textContent=r.email;el('scope').textContent=r.store;
      if (!r.eligible) {
        el('approve').hidden=el('identity').hidden=true;
        say(r.linked?'この方はログイン連携済みです。既存の個人アカウントをお使いください。':r.processing?'招待の処理状況を名簿で確認してください。':'所属店舗の名簿に同じ氏名の未連携スタッフが1名必要です。名簿を確認して再度開いてください。');return;
      }
      el('confirmed').onchange=()=>{el('approve').disabled=!el('confirmed').checked;};
      el('approve').onclick=async()=>{
        el('approve').disabled=el('confirmed').disabled=true;
        try {await call({action:'approve',ticket});el('approve').hidden=el('identity').hidden=true;say('招待メールを送りました。本人がパスワードと顔を登録できます。');}
        catch(e){say(e.message);el('approve').disabled=el('confirmed').disabled=false;}
      };
      return;
    }
    if (view!=='face') return say('登録リンクを開き直してください。');
    el('heading').textContent='長浜店 自分の顔を登録';
    const profile=await call({action:'profile',store_id:1});
    if (profile.enrolled) {say(profile.name+'さんの顔は登録済みです。長浜の厨房iPadで打刻できます。');return;}
    el('enroll-name').textContent=profile.name+'さんの顔登録';el('enrollment').hidden=false;
    window.MachiFace.init({
      credentials:()=>({}),saveFace:(_,fields)=>call({...fields,action:'enroll',store_id:1}),
      registrationDone:async()=>{
        el('face-panel').hidden=el('enrollment').hidden=true;localStorage.removeItem('machi_phone_join_started');
        say(profile.name+'さんの顔を登録しました。初出勤から長浜の厨房iPadで打刻できます。');
      }
    });
  }
  start().catch(e=>say(e.message));
})();
