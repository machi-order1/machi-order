// Shared formatting for the manager's printout and the employee's personal copy.
(() => {
  const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  const yen = value => Number(value).toLocaleString("ja-JP")+"円";
  const hours = minutes => Math.floor(minutes/60)+"時間"+(minutes%60 ? minutes%60+"分" : "");
  const tokyoDate = new Intl.DateTimeFormat("sv-SE", {timeZone:"Asia/Tokyo", year:"numeric", month:"2-digit", day:"2-digit"});
  const clock = new Intl.DateTimeFormat("ja-JP", {timeZone:"Asia/Tokyo", hour:"2-digit", minute:"2-digit", hourCycle:"h23"});
  const calendarDay = new Intl.DateTimeFormat("ja-JP", {timeZone:"Asia/Tokyo", month:"long", day:"numeric", weekday:"short"});
  function shiftTime(stamp, workDate) {
    const instant = new Date(stamp), date = tokyoDate.format(instant);
    const prefix = date === workDate ? "" : Number(date.slice(5,7))+"/"+Number(date.slice(8))+" ";
    return prefix + clock.format(instant);
  }
  function dailyBreakdown(statement) {
    const days = new Map();
    for (const shift of statement.shifts) {
      if (!days.has(shift.date)) days.set(shift.date, []);
      days.get(shift.date).push(shift);
    }
    const rows = [];
    for (const date of [...days.keys()].sort()) {
      const shifts = days.get(date).sort((a,b) => Date.parse(a.in) - Date.parse(b.in));
      const total = shifts.reduce((sum, shift) => sum + shift.minutes, 0);
      const intervals = shifts.map(shift =>
        '<li><div class="sl-interval"><span>'+shiftTime(shift.in,date)+'〜'+shiftTime(shift.out,date)+'</span><span>休憩 '+Number(shift.break)+'分</span></div>'+
        (shift.pay_review ? '<div class="sl-wage">'+(shift.scheduled ? '予定 '+shiftTime(shift.scheduled,date)+' ／ ' : '')+
          '出勤打刻 '+shiftTime(shift.recorded_in,date)+' ／ 給与開始 '+shiftTime(shift.in,date)+
          (shift.pay_review === 'confirmed' ? '（店長確認済み）' : '')+'</div>' : '')+
        '<div class="sl-wage">'+(shifts.length > 1 ? '実働 '+hours(shift.minutes)+' ／ ' : '')+
        '時給 '+yen(shift.rate)+' ／ 基本給 '+yen(shift.amount)+'</div></li>'
      ).join("");
      rows.push('<div class="sl-day"><h4><span>'+calendarDay.format(new Date(date+"T12:00:00+09:00"))+'</span><strong>実働 '+hours(total)+'</strong></h4>'+
        '<ul>'+intervals+'</ul></div>');
    }
    return '<section class="sl-dates"><h3>日別の勤務明細</h3><p class="sl-day-total">勤務 '+days.size+'日 ／ 合計実働 '+hours(statement.minutes)+'</p>'+rows.join("")+'</section>';
  }
  const money = (name,amount) => '<div class="sl-line"><span>'+esc(name)+'</span><b>'+yen(amount)+'</b></div>';
  function statement(row) {
    const s=row.statement, list=kind=>s.items.filter(i=>i.kind===kind).map(i=>money(i.name,i.amount)).join("");
    return '<article class="sl-paper"><header><small>'+esc(s.company)+' ／ '+esc(s.store)+'</small><h2>'+esc(row.pay_month.slice(0,7))+' 給与明細</h2><p>'+esc(s.staff)+' 様</p></header>'+
      '<p>支払日 '+esc(row.payment_date)+'　 第'+Number(row.revision)+'版</p><h3>支給</h3>'+money("基本給",s.base)+list("addition")+money("総支給額",s.gross)+
      '<h3>控除</h3>'+list("deduction")+money("控除合計",s.deductions)+'<div class="sl-net">'+money("差引支給額",s.net)+'</div>'+
      dailyBreakdown(s)+'</article>';
  }
  function example(person,store,month) {
    const shifts=person.shifts.filter(x=>x.store_id===store.id && x.clock_out);
    const base=shifts.reduce((v,x)=>v+x.base_pay,0), minutes=shifts.reduce((v,x)=>v+x.actual_minutes,0);
    const payDate=new Date(month+"-15T00:00:00Z");payDate.setUTCMonth(payDate.getUTCMonth()+1);
    return {staff_id:person.id,store_id:store.id,pay_month:month+"-01",payment_date:payDate.toISOString().slice(0,10),revision:1,
      statement:{company:"MACHI（見本）",store:store.name,staff:person.display_name,minutes,base,
        gross:base+1000,deductions:300,net:base+700,employer:150,
        items:[{kind:"addition",name:"繁忙手当（見本）",amount:1000},{kind:"deduction",name:"控除（見本）",amount:300},{kind:"employer",name:"会社負担（見本）",amount:150}],
        shifts:shifts.map(x=>({date:x.shift_date,in:x.clock_in,out:x.clock_out,recorded_in:x.clock_in_recorded_at,scheduled:x.pay_scheduled_at,pay_review:x.pay_start_review,break:x.break_minutes,minutes:x.actual_minutes,rate:x.effective_hourly_wage,amount:x.base_pay}))}};
  }
  window.MachiPayslips={esc,yen,hours,shiftTime,statement,example};
})();
