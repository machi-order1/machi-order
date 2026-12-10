(() => {
  const {esc,yen,hours,statement}=window.MachiPayslips;
  const id=s=>document.getElementById(s);
  const dialog=id("slDialog");
  let context,printing="",sending=false;
  function print(html){
    const area=id("slPrint");area.innerHTML=html;area.classList.add("active");
    const wasOpen=dialog.open;if(wasOpen)dialog.close();
    window.print();if(wasOpen && !dialog.open)dialog.showModal();
  }
  window.addEventListener("afterprint",()=>{id("slPrint").replaceChildren();id("slPrint").classList.remove("active")});
  function renderTotals(data){
    id("storeTotals").innerHTML=(data.store_totals||[]).map(s=>'<tr><th>'+esc(s.name)+'</th><td>'+s.people+'人</td><td>'+hours(s.minutes)+'</td><td>'+(s.estimate==null?'—':yen(s.estimate))+'</td><td>'+s.issued+'件</td><td>'+(s.issued?yen(s.gross):'—')+'</td><td>'+(s.issued?yen(s.employer):'—')+'</td><td>'+(s.issued?yen(s.gross+s.employer):'—')+'</td></tr>').join("");
  }
  function buttons(person,data){
    const stores=data.stores.filter(s=>(!data.store_id||data.store_id===s.id) &&
      (person.shifts.some(x=>x.store_id===s.id)||(data.slips||[]).some(r=>r.staff_id===person.id&&r.store_id===s.id)));
    if(person.employment_type!=="part_time" && !data.slips?.some(r=>r.staff_id===person.id))return "";
    return '<div class="sl-actions">'+stores.map(s=>'<button class="btn" data-slip-person="'+person.id+'" data-slip-store="'+s.id+'">'+esc(s.name)+'・'+(data.slips?.some(r=>r.staff_id===person.id&&r.store_id===s.id)?'発行済み明細':'明細を確認')+'</button>').join("")+'</div>';
  }
  function addItem(kind="addition",name="",amount=""){
    const row=document.createElement("div");row.className="sl-item";
    row.innerHTML='<select aria-label="項目区分"><option value="addition">追加支給</option><option value="deduction">控除</option><option value="employer">会社負担</option></select><input aria-label="項目名" placeholder="項目名" maxlength="60" required><input aria-label="金額（円）" placeholder="円" type="number" min="0" max="99999999" step="1" required><button type="button" aria-label="項目を削除">×</button>';
    row.children[0].value=kind;row.children[1].value=name;row.children[2].value=amount;
    row.children[3].onclick=()=>{row.remove();update()};id("slItems").append(row);update();
  }
  function inputs(){return [...id("slItems").children].map(r=>({kind:r.children[0].value,name:r.children[1].value.trim(),amount:Number(r.children[2].value)}))}
  function update(){
    const sums={addition:0,deduction:0,employer:0};for(const i of inputs())sums[i.kind]+=i.amount;
    const gross=context.base+sums.addition;
    id("slNet").textContent="総支給 "+yen(gross)+" ／ 控除 "+yen(sums.deduction)+" ／ 差引支給 "+yen(gross-sums.deduction)+" ／ 店舗負担計 "+yen(gross+sums.employer);
  }
  function open(person,store,data,preview,api,refresh){
    const r=data.slips?.find(r=>r.staff_id===person.id&&r.store_id===store.id);
    const shifts=person.shifts.filter(x=>x.store_id===store.id);
    const base=shifts.reduce((n,x)=>n+(x.base_pay||0),0);
    const now=new Date(Date.now()+9*3600000).toISOString().slice(0,7);
    const eligible=person.employment_type==="part_time" && data.month<now && shifts.length>0 && shifts.every(x=>x.status==="completed"&&!["early_work","clock_delay","check_time"].includes(x.pay_start_review)&&x.clock_in&&x.clock_out&&x.effective_hourly_wage>0);
    context={person,store,data,base,r,api,refresh};printing="";
    id("slTitle").textContent=person.display_name+" ／ "+store.name;
    id("slNotice").textContent=preview?"架空の明細です。":!eligible?"新規発行・訂正は月末後に、その店舗の勤務をすべて確認してから行えます。":"追加支給・控除・会社負担を給与台帳と照合してから発行してください。";
    id("slRead").innerHTML=r?statement(r):"<p>"+esc(data.month)+"　勤怠から計算した基本給 "+yen(base)+"</p>";
    id("slPrintButton").hidden=!r;printing=r?statement(r):"";
    id("slForm").hidden=preview||!eligible||!!r;id("slRevise").hidden=preview||!eligible||!r;
    id("slReasonLabel").hidden=!r;id("slReason").required=!!r;id("slReason").value="";
    id("slPaid").value=r?.payment_date||"";id("slItems").replaceChildren();id("slConfirm").checked=false;
    for(const item of r?.statement.items||[])addItem(item.kind,item.name,item.amount);
    id("slErrors").textContent="";update();dialog.showModal();
  }
  id("slRevise").onclick=()=>{id("slForm").hidden=false;id("slRevise").hidden=true};
  id("slAdd").onclick=()=>addItem();id("slItems").oninput=update;
  id("slClose").onclick=()=>dialog.close();id("slPrintButton").onclick=()=>print(printing);
  id("slForm").onsubmit=async e=>{
    e.preventDefault();if(sending)return;sending=true;id("slSubmit").disabled=true;
    const {person,store,data,base,r,api,refresh}=context;
    try{
      await api("POST",{action:"issue_payslip",staff_id:person.id,store_id:store.id,month:data.month,base,items:inputs(),revision:r?.revision||0,payment_date:id("slPaid").value,reason:id("slReason").value});
      dialog.close();await refresh();
    }catch(err){id("slErrors").textContent=err.message}finally{sending=false;id("slSubmit").disabled=false}
  };
  window.MachiPayManager={buttons,open,renderTotals};
})();
