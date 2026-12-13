function renderSafe(safe, manager, totals, closed) {
  const host = document.getElementById('safe-content');
  if (!safe) {host.textContent='金庫の残高を取得できません';return;}
  const money = n => Number(n).toLocaleString('ja-JP')+'円';
  const escape = s => String(s ?? '').replace(/[&"'<>]/g,c=>({'&':'&amp;','"':'&quot;',"'":'&#39;','<':'&lt;','>':'&gt;'}[c]));
  function number(label,name,value='',min=0) {
    return '<label>'+label+'<input type="number" step="1" min="'+min+'" max="10000000" inputmode="numeric" required name="'+name+'" value="'+value+'"></label>';
  }
  const forms = manager ? '<details><summary>釣銭・両替金を変更</summary><form data-kind="settings">'+
    number('上段の通常釣銭（円）','till',safe.till)+'<div class="row">'+number('下段 100円玉（枚）','coins',safe.coins)+number('下段 1,000円札（枚）','bills',safe.bills)+'</div>'+
    number('下段 その他の両替金（円）','other_cash',safe.other_cash)+'<button class="btn">金額を変更</button></form></details>'+
    '<details><summary>支払い用の封筒を追加</summary><form data-kind="prepare"><label>用途<input name="purpose" maxlength="100" placeholder="例：麺代" required></label>'+
    '<label>費目<select name="category">'+['食材仕入','水道光熱費','消耗品費','その他'].map(x=>'<option>'+x+'</option>').join('')+'</select></label>'+
    number('別に用意して金庫に入れた金額（円）','amount','',1)+'<button class="btn">預け入れを記録</button></form></details>' : '';
  const envelopes = safe.funds.map(f => '<article><b>'+escape(f.purpose)+'　残り '+money(f.remaining)+'</b><br><small>'+escape(f.business_date)+' 預入 '+money(f.amount)+'</small>'+
    '<details><summary>このお金で支払う</summary><form data-kind="pay" data-fund="'+escape(f.id)+'">'+number('実際に支払った金額（円）','amount','',1)+
    '<label>経費の扱い<select name="expense_mode"><option value="new">経費にも登録する</option><option value="existing">経費は登録済み（支払いのみ）</option></select></label><button class="btn">支払いを記録</button></form></details>'+
    (manager?'<details><summary>残金を引き取る</summary><form data-kind="return" data-fund="'+escape(f.id)+'">'+number('金庫から引き取る金額（円）','amount',f.remaining,1)+'<button class="btn">引き取りを記録</button></form></details>':'')+'</article>').join('');
  const history = safe.history.map(h=>{
    const detail=h.kind==='settings'?'上段 '+money(h.till)+'・両替 '+money(h.coins*100+h.bills*1000+h.other_cash):
      escape(h.purpose)+' '+money(h.amount)+(h.kind==='pay'?(h.expense_id?'（経費登録）':'（経費登録済み）'):'');
    const time=new Date(h.created_at).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
    return '<li>'+escape(time)+' '+({settings:'設定',prepare:'預入',pay:'支払',return:'引取'}[h.kind])+' '+detail+' · '+escape(h.actor_name)+'</li>';
  }).join('');
  const float = safe.till + safe.reserve;
  const heading='<div class="safe-total"><small>通常の釣銭合計</small><strong>'+money(float)+'</strong></div>';
  const planned = closed ? '' : '<p><b>金庫全体の予定額　'+money(totals.cash_expected+safe.reserve+safe.earmarked)+'</b><br><small>上段の予定額（現金売上を含む）＋ 下段の両替金 ＋ 封筒の残金</small></p>';
  host.innerHTML=heading+'<div class="breakdown">'+[['上段・通常釣銭',safe.till],['下段・両替用',safe.reserve],['下段・封筒の残金',safe.earmarked]].map(([label,n])=>'<div class="metric"><span>'+label+'</span><b>'+money(n)+'</b></div>').join('')+'</div><p>両替用の内訳　100円玉 '+safe.coins+'枚 ／ 1,000円札 '+safe.bills+'枚'+(safe.other_cash?' ／ その他 '+money(safe.other_cash):'')+'</p>'+planned+forms+
    '<h3>支払い待ち・残金あり</h3>'+(envelopes||'預け金はありません')+'<details><summary>金庫の履歴</summary><ul>'+history+'</ul></details>';
  host.onsubmit=async e=>{
    e.preventDefault();const form=e.target;
    if (host.dataset.pending==='true') return;
    const raw=Object.fromEntries(new FormData(form));
    for (const k of ['till','coins','bills','other_cash','amount']) if(k in raw)raw[k]=Number(raw[k]);
    const entry={...raw,kind:form.dataset.kind,revision:safe.revision};
    if(form.dataset.fund)entry.fund=form.dataset.fund;
    const signature=JSON.stringify(entry), day=summary.business_date, storageKey='safe-pending:'+window.MACHI_STORE_ID+':'+day;
    let pending;try{pending=JSON.parse(sessionStorage.getItem(storageKey));}catch{}
    const key=pending?.signature===signature?pending.key:crypto.randomUUID();
    sessionStorage.setItem(storageKey,JSON.stringify({signature,key}));
    const msg=document.getElementById('safe-message');
    host.dataset.pending='true';form.querySelector('button').disabled=true;msg.textContent='記録中…';
    try {
      await api('closing-api','POST',{action:'safe',day,key,entry});
      sessionStorage.removeItem(storageKey);await load();msg.textContent='金庫の記録を保存しました。';
    } catch(error) {
      msg.textContent=error.message;
      if (/最新|営業日/.test(error.message)) await load();
    } finally {delete host.dataset.pending;form.querySelector('button').disabled=false;}
  };
}
