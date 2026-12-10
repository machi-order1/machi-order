// Shared formatting for the manager's printout and the employee's personal copy.
(() => {
  const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  const yen = value => Number(value).toLocaleString("ja-JP")+"円";
  const hours = minutes => Math.floor(minutes/60)+"時間"+(minutes%60 ? minutes%60+"分" : "");
  const time = stamp => new Date(stamp).toLocaleTimeString("ja-JP",{timeZone:"Asia/Tokyo",hour:"2-digit",minute:"2-digit"});
  const money = (name,amount) => '<div class="sl-line"><span>'+esc(name)+'</span><b>'+yen(amount)+'</b></div>';
  function statement(row) {
    const s=row.statement, list=kind=>s.items.filter(i=>i.kind===kind).map(i=>money(i.name,i.amount)).join("");
    return '<article class="sl-paper"><header><small>'+esc(s.company)+' ／ '+esc(s.store)+'</small><h2>'+esc(row.pay_month.slice(0,7))+' 給与明細</h2><p>'+esc(s.staff)+' 様</p></header>'+
      '<p>支払日 '+esc(row.payment_date)+'　 第'+Number(row.revision)+'版</p><h3>支給</h3>'+money("基本給",s.base)+list("addition")+money("総支給額",s.gross)+
      '<h3>控除</h3>'+list("deduction")+money("控除合計",s.deductions)+'<div class="sl-net">'+money("差引支給額",s.net)+'</div>'+
      '<details class="sl-dates"><summary>勤務内訳　'+s.shifts.length+'件 ／ 実働 '+hours(s.minutes)+'</summary>'+
      s.shifts.map(x=>'<div class="sl-day"><b>'+esc(x.date)+'</b>　'+time(x.in)+'〜'+time(x.out)+'　休憩 '+Number(x.break)+'分<br>実働 '+hours(x.minutes)+' ／ 時給 '+yen(x.rate)+' ／ '+yen(x.amount)+'</div>').join("")+'</details></article>';
  }
  function example(person,store,month) {
    const shifts=person.shifts.filter(x=>x.store_id===store.id && x.clock_out);
    const base=shifts.reduce((v,x)=>v+x.base_pay,0), minutes=shifts.reduce((v,x)=>v+x.actual_minutes,0);
    const payDate=new Date(month+"-15T00:00:00Z");payDate.setUTCMonth(payDate.getUTCMonth()+1);
    return {staff_id:person.id,store_id:store.id,pay_month:month+"-01",payment_date:payDate.toISOString().slice(0,10),revision:1,
      statement:{company:"MACHI（見本）",store:store.name,staff:person.display_name,minutes,base,
        gross:base+1000,deductions:300,net:base+700,employer:150,
        items:[{kind:"addition",name:"繁忙手当（見本）",amount:1000},{kind:"deduction",name:"控除（見本）",amount:300},{kind:"employer",name:"会社負担（見本）",amount:150}],
        shifts:shifts.map(x=>({date:x.shift_date,in:x.clock_in,out:x.clock_out,break:x.break_minutes,minutes:x.actual_minutes,rate:x.effective_hourly_wage,amount:x.base_pay}))}};
  }
  window.MachiPayslips={esc,yen,hours,statement,example};
})();
