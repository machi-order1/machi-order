(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const q = new URLSearchParams(location.search);
  const n = value => value == null ? '—' : Number(value).toLocaleString('ja-JP');
  const units = {sales:'円',guests:'人',parties:'組'};
  const metricName = {sales:'店内売上',guests:'来店人数',parties:'来店組数'};
  const today = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const iso = d => d.toISOString().slice(0,10);
  const asDate = s => new Date(s+'T12:00:00Z');
  const addDays = (s, offset) => { const d=asDate(s); d.setUTCDate(d.getUTCDate()+offset); return iso(d); };
  const monthShift = (m,i) => { const d=asDate(m+'-01'); d.setUTCMonth(d.getUTCMonth()+i); return iso(d).slice(0,7); };
  const monthEnd = m => addDays(monthShift(m,1)+'-01',-1);
  const earlier = (a,b) => a<b?a:b;
  const daysBetween = (a,b) => Math.round((asDate(b)-asDate(a))/86400000)+1;
  const short = s => Number(s.slice(5,7))+'/'+Number(s.slice(-2));
  const clock = s => String(Math.floor(s/2)).padStart(2,'0')+':'+(s%2?'30':'00');
  const slotName = s => clock(s)+'〜'+clock(s+1);
  const knownSum = values => values.reduce((sum,v) => v == null ? sum : (sum??0)+v,null);
  const node = (tag,value) => { const e=document.createElement(tag); e.textContent=value; return e; };
  let mode=['day','week','month'].includes(q.get('mode'))?q.get('mode'):'hour', request=0;
  let points=[], picked=0, hourly=false, bottomLabel='', comparison='', sourceWarning='';
  let selectedSlot=22, firstSlot=20, lastSlot=44;
  $('store').value=String(window.MACHI_STORE_ID||1);
  $('date').value=q.get('date')||today; $('date').max=today;
  $('month').value=q.get('month')||$('date').value.slice(0,7); $('month').max=today.slice(0,7);
  $('scope').value=q.get('scope')==='month'?'month':'date';

  function ranges() {
    const m=$('month').value, end=earlier(monthEnd(m),today);
    if(mode==='day') {
      return Array.from({length:Number(monthEnd(m).slice(-2))},(_,i)=>{
        const date=addDays(m+'-01',i);return {from:date,to:date,label:short(date),tick:String(i+1)};
      });
    }
    if(mode==='week') {
      const start=addDays(end,-((asDate(end).getUTCDay()+6)%7)-84);
      return Array.from({length:13},(_,i)=>{
        const from=addDays(start,i*7),to=earlier(addDays(from,6),end);
        return {from,to,label:short(from)+'〜'+short(to),tick:short(from)};
      });
    }
    return Array.from({length:12},(_,i)=>{const month=monthShift(m,i-11);
      return {from:month+'-01',to:earlier(monthEnd(month),today),label:month,tick:Number(month.slice(-2))+'月'};
    });
  }
  function counterpart(r) {
    if(r.from>today)return null;
    const which=$('compare').value;
    if(mode==='week'){
      const offset=which==='year'?-364:-91;
      return {from:addDays(r.from,offset),to:addDays(r.to,offset)};
    }
    const offset=which==='year'||mode==='month'?-12:-1;
    const month=monthShift(r.from.slice(0,7),offset),end=monthEnd(month);
    if(mode==='day'){
      const date=month+r.from.slice(7);return date>end?null:{from:date,to:date};
    }
    const full=r.to===monthEnd(r.from.slice(0,7));
    return {from:month+'-01',to:full?end:earlier(end,month+r.to.slice(7))};
  }
  async function monthData(store,month) {
    const args={p_store:store,p_from:month+'-01',p_to:monthEnd(month)};
    const [book,period]=await Promise.allSettled([window.MachiSalesBook.read(store,args.p_from,args.p_to),window.MachiPeriodSales.rpc('read_period_sales',args)]);
    if(book.status==='rejected'&&period.status==='rejected')throw book.reason;
    return {days:window.MachiSalesDays.build(month,book.value||[],period.value?.reports||[],period.value?.pos||[]),
      incomplete:book.status==='rejected'||period.status==='rejected'};
  }
  async function loadTrend(store,seq) {
    const spans=ranges(), other=$('compare').value?spans.map(counterpart):[];
    const needed=new Set();
    for(const r of [...spans,...other].filter(Boolean)) {
      for(let m=r.from.slice(0,7);m<=earlier(r.to,today).slice(0,7);m=monthShift(m,1))needed.add(m);
    }
    const months=[...needed], all=[];
    let incomplete=false;
    for(let i=0;i<months.length;i+=3){
      if(seq!==request)return;
      const chunk=await Promise.all(months.slice(i,i+3).map(m=>monthData(store,m)));
      for(const block of chunk){all.push(...block.days);incomplete ||= block.incomplete;}
    }
    if(seq!==request)return;
    const select=r=>r?all.filter(d=>d.date>=r.from&&d.date<=r.to&&d.date<=today&&!d.pending&&d.sales!=null):[];
    const lines=spans.map((r,i)=>{
      const days=select(r);
      const sumSlot=k=>knownSum(days.map(d=>window.MachiSalesDays.slotTotal(d.slots[k])));
      return {...r,value:knownSum(days.map(d=>d.sales)),lunch:sumSlot('lunch'),night:sumSlot('dinner'),
        other:knownSum(days.map(d=>knownSum([window.MachiSalesDays.slotTotal(d.slots.idle),window.MachiSalesDays.slotTotal(d.slots.day)]))),
        prior:knownSum(select(other[i]).map(d=>d.sales)),count:days.length,ticket:days.some(d=>d.ticketPending)};
    });
    comparison=$('compare').value ? ($('compare').value==='previous'?(mode==='week'?'直前の13週間':mode==='day'?'前月':'前年'):(mode==='week'?'前年同週（52週前）':'前年同月')):'';
    sourceWarning=incomplete?'一部の資料を取得できなかったため、取得できた分を表示しています。':'';
    if(all.some(d=>d.pending&&spans.some(r=>d.date>=r.from&&d.date<=r.to)))sourceWarning+=' 元表と内訳が一致しない日は照合中のため合計から除いています。';
    if(lines.some(p=>p.ticket))sourceWarning+=' 金額未確認の返礼券があります。';
    points=lines;hourly=false;bottomLabel='売上（円）';
    $('heading').textContent=mode==='day'?$('month').value+' の日別売上':mode==='week'?'直近13週の売上':'直近12か月の売上';
    const sum=knownSum(lines.map(p=>p.value));$('total').textContent=sum==null?'記録なし':n(sum)+'円';
    $('coverage').textContent=spans[0].from+' 〜 '+earlier(spans.at(-1).to,today)+'　売上記録 '+lines.reduce((a,p)=>a+p.count,0)+'日';
    $('basis').textContent='移行表・日計表・会計済み注文の記録分。色の帯は下から昼、夜、その他の時間帯です。月途中・週途中は対象日まで、未記録は空欄で表示します。';
    picked=Math.max(0,lines.findLastIndex(p=>p.value!=null));
  }
  async function loadHourly(store,seq) {
    const monthly=$('scope').value==='month',month=$('month').value,date=$('date').value;
    const from=monthly?month+'-01':date,to=monthly?earlier(monthEnd(month),today):date;
    const data=await window.MachiPeriodSales.rpc('read_store_intraday_sales',{p_store:store,p_from:from,p_to:to});
    if(seq!==request)return;
    const results=data.rows, dates=new Set(results.map(r=>r.day)), metric=$('metric').value;
    const priorDays=[...dates].some(d=>d<today);
    const parts=new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date()).split(':').map(Number);
    const nowSlot=parts[0]*2+Math.floor(parts[1]/30);
    firstSlot=Math.min(20,...results.map(r=>r.slot));lastSlot=Math.max(44,...results.map(r=>r.slot));
    points=Array.from({length:48},(_,slot)=>{
      const rows=results.filter(r=>r.slot===slot);
      const known=dates.size>0 && (priorDays || !dates.has(today) || slot<=nowSlot);
      const sum=k=>known ? rows.reduce((a,r)=>a+Number(r[k]),0) : null;
      const p={label:slotName(slot),tick:clock(slot),slot,sales:sum('sales'),guests:sum('guests'),parties:sum('parties'),orders:sum('orders'),ungrouped:sum('ungrouped'),unpaid:sum('unpaid'),
        arrivalDays:known?new Set(rows.filter(r=>r.parties>0).map(r=>r.day)).size:null};
      p.value=metric!=='sales'&&p.ungrouped?null:p[metric];return p;
    });
    hourly=true;comparison='';sourceWarning='';
    $('heading').textContent=(monthly?month:date)+'　'+metricName[metric];
    const total=knownSum(points.map(p=>p[metric])),unknown=points.some(p=>p.ungrouped);
    $('total').textContent=total==null?'記録なし':n(total)+units[metric]+(unknown&&metric!=='sales'?' ＋ 未確認分':'');
    $('coverage').textContent='店内注文の時刻記録 '+dates.size+'日 ／ 対象 '+daysBetween(from,to)+'日'+(to===today?'（本日分は途中）':'');
    $('basis').textContent='店内注文が対象。売上は会計済み・返金調整後の金額を注文時刻に集計します。来店の目安は同じ組の初回注文時刻と登録人数です。組が不明な注文は人数・組数の集計外です。0は記録上の件数・金額で、営業時間や受付停止時間は別途確認してください。';
    const unpaid=points.reduce((sum,p)=>sum+(p.unpaid||0),0);
    if(unpaid)sourceWarning='未会計の注文 '+n(unpaid)+'件の売上は、会計後に反映します。';
    if(unknown)sourceWarning+='組が分からない注文を含む時間帯は、人数・組数の線を空欄にしています。';
    bottomLabel=metricName[metric]+'（'+units[metric]+'）';
    picked=selectedSlot;
  }

  const svgNS='http://www.w3.org/2000/svg', colors={total:'#244638',lunch:'#aad8c5',night:'#efcb99',other:'#c9d2e6',prior:'#697785'};
  function svgNode(tag,attrs,text) {
    const el=document.createElementNS(svgNS,tag);
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,String(v));
    if(text!=null)el.textContent=text;return el;
  }
  function drawPlot() {
    const host=$('plot');host.replaceChildren();
    if(!points.some(p=>p.value!=null||p.prior!=null))return;
    const W=680,H=255,L=75,R=19,T=15,B=45;
    const left=hourly?Math.min(firstSlot,picked):0,right=hourly?Math.max(lastSlot,picked):points.length-1;
    const x=i=>L+(i-left)*(W-L-R)/Math.max(right-left,1);
    const max=Math.max(1,...points.flatMap(p=>[p.value||0,p.prior||0]));
    const magnitude=10**Math.floor(Math.log10(Math.max(1,max/4)));
    const step=([1,2,5,10].find(s=>s*magnitude>=max/4)||10)*magnitude;
    const high=step*Math.ceil(max/step), y=v=>H-B-v/high*(H-T-B);
    const svg=svgNode('svg',{viewBox:'0 0 '+W+' '+H,role:'img','aria-label':bottomLabel+'の推移'});
    function put(tag,attrs,text){svg.append(svgNode(tag,attrs,text));}
    for(let v=0;v<=high;v+=step){
      put('line',{x1:L,x2:W-R,y1:y(v),y2:y(v),stroke:'#dce4dd','stroke-width':1});
      const useMan=v>=10000 && (!hourly||$('metric').value==='sales');
      put('text',{x:L-6,y:y(v)+6,'text-anchor':'end',fill:'#526558','font-size':18},useMan?n(v/10000)+'万':n(v));
    }
    // Draw each uninterrupted run separately, including isolated recorded days.
    function runs(values,paint){
      let run=[];values.forEach((v,i)=>{if(v!=null){run.push([i,v]);return;}if(run.length)paint(run);run=[];});if(run.length)paint(run);
    }
    if(!hourly){
      const lower=points.map(()=>0);
      for(const k of ['lunch','night','other']){
        const upper=points.map((p,i)=>p.value==null||p[k]==null?null:lower[i]+p[k]);
        runs(upper,run=>put('polygon',{points:[...run.map(([i,v])=>x(i)+','+y(v)),...run.slice().reverse().map(([i])=>x(i)+','+y(lower[i]))].join(' '),fill:colors[k]}));
        upper.forEach((v,i)=>{if(v!=null)lower[i]=v;});
      }
    }
    function series(key,stroke,dash){
      runs(points.map((p,i)=>i<left||i>right?null:p[key]),run=>{
        put('polyline',{points:run.map(([i,v])=>x(i)+','+y(v)).join(' '),fill:'none',stroke,'stroke-width':3,'stroke-dasharray':dash,'stroke-linejoin':'round'});
        if(run.length===1)put('circle',{cx:x(run[0][0]),cy:y(run[0][1]),r:3,fill:stroke});
      });
    }
    if(comparison)series('prior',colors.prior,'8 5');series('value',colors.total,'none');
    const ticks=Array.from({length:5},(_,i)=>left+Math.round(i*(right-left)/4));
    for(const i of new Set(ticks))put('text',{x:x(i),y:H-11,'text-anchor':i===right?'end':i===left?'start':'middle','font-size':19,fill:'#526558'},points[i].tick);
    put('line',{x1:x(picked),x2:x(picked),y1:T,y2:H-B,stroke:'#657c6b','stroke-dasharray':'3 4'});
    if(points[picked].value!=null)put('circle',{cx:x(picked),cy:y(points[picked].value),r:5,stroke:colors.total,'stroke-width':3,fill:'white'});
    svg.addEventListener('click',e=>{const rect=svg.getBoundingClientRect(),px=(e.clientX-rect.left)*W/rect.width;
      picked=Math.max(0,Math.min(points.length-1,left+Math.round((px-L)/(W-L-R)*(right-left))));inspect();});
    host.append(svg);
  }
  function inspect(){
    if(hourly)selectedSlot=picked;
    $('point').value=String(picked);
    const p=points[picked], known=p.ungrouped?'（確認分）':'';
    $('point-detail').textContent=hourly?
      '売上 '+n(p.sales)+'円 ／ 初回 '+n(p.parties)+'組・'+n(p.guests)+'人'+known+' ／ 注文 '+n(p.orders)+'件'+(p.unpaid?'（未会計 '+n(p.unpaid)+'件）':'')+
      ' ／ 初回注文の記録 '+n(p.arrivalDays)+'日':
      '昼 '+n(p.lunch)+'円 ／ 夜 '+n(p.night)+'円'+(p.other!=null?' ／ その他 '+n(p.other)+'円':'')+' ／ 合計 '+n(p.value)+'円'+(comparison?' ／ '+comparison+' '+n(p.prior)+'円':'');
    drawPlot();
  }
  function render(){
    $('result').hidden=false;$('status').textContent=sourceWarning;
    const hasRecord=points.some(p=>hourly?p.orders!=null:p.value!=null||p.prior!=null);
    $('empty').textContent=hasRecord?(hourly&&!points.some(p=>p.value!=null)?'この指標を集計できる組の情報がありません。':''):
      hourly?'この期間には時刻付きの店内注文記録がありません。過去の昼・夜の合計から30分ごとの売上や来店人数は算出できません。':'この期間の売上記録はまだありません。';
    $('legend').replaceChildren();
    const legend=hourly?[[metricName[$('metric').value],colors.total]]:[['昼',colors.lunch],['夜',colors.night],...(points.some(p=>p.other!=null)?[['その他時間帯',colors.other]]:[]),['合計',colors.total],...(comparison?[[comparison,colors.prior]]:[])];
    for(const [label,color] of legend){const s=node('span',''),i=node('i','');i.style.background=color;if(label===comparison)i.className='dash';s.append(i,document.createTextNode(label));$('legend').append(s);}
    $('inspect').hidden=$('details').hidden=!hasRecord;
    $('details-title').textContent=hourly?'24時間の内訳':'数値の内訳';
    $('select-label').textContent=hourly?'時間帯':'対象期間';
    $('point').replaceChildren(...points.map((p,i)=>new Option(p.label,String(i))));
    const headers=hourly?['時間帯','売上（円）','来店組数','来店人数','注文数','組不明の注文']:['期間','昼（円）','夜（円）','その他（円）','合計（円）',...(comparison?[comparison+'（円）']:[])];
    const tr=node('tr','');for(const label of headers)tr.append(node('th',label));$('thead').replaceChildren(tr);
    $('tbody').replaceChildren(...points.map(p=>{
      const row=node('tr','');row.append(node('th',p.label));
      const values=hourly?[p.sales,p.parties,p.guests,p.orders,p.ungrouped]:[p.lunch,p.night,p.other,p.value,...(comparison?[p.prior]:[])];
      for(const [i,v] of values.entries())row.append(node('td',n(v)+(hourly&&p.ungrouped&&[1,2].includes(i)?'＋未確認':'')));
      return row;
    }));
    inspect();
  }
  async function load() {
    const seq=++request,store=Number($('store').value),hour=mode==='hour',single=hour&&$('scope').value==='date';
    $('scope-label').hidden=$('metric-label').hidden=!hour;$('date-label').hidden=!single;$('month-label').hidden=single;$('compare-label').hidden=hour;
    $('month-caption').textContent=mode==='week'||mode==='month'?'終了月':'対象月';
    $('compare').options[1].textContent=mode==='week'?'直前の13週間':mode==='month'?'前年':'前月';
    $('compare').options[1].hidden=mode==='month';
    if(mode==='month'&&$('compare').value==='previous')$('compare').value='year';
    for(const el of document.querySelectorAll('[data-mode]'))el.setAttribute('aria-pressed',String(el.dataset.mode===mode));
    $('result').hidden=true;$('basis').textContent='';$('status').textContent='読み込み中…';
    const period=single?$('date').value:$('month').value;
    if(!period||period>(single?today:today.slice(0,7))){$('status').textContent='今日までの期間を選んでください。';return;}
    const params=new URLSearchParams({store_id:String(store),mode,date:$('date').value,month:$('month').value,scope:$('scope').value});
    history.replaceState(null,'','?'+params);$('back').href='/sales-report.html?store_id='+store+'&month='+(single?period.slice(0,7):$('month').value);
    if(!(localStorage.machi_access_token||localStorage.mo_staff_token||localStorage.access_token||localStorage.sb_access_token)){
      location.replace('/login.html?next='+encodeURIComponent(location.pathname+location.search));return;
    }
    try {if(hour)await loadHourly(store,seq);else await loadTrend(store,seq);if(seq===request)render();}
    catch(e){if(seq===request)$('status').textContent=e.message||'チャートを読み込めませんでした。';}
  }
  for(const el of document.querySelectorAll('[data-mode]'))el.addEventListener('click',()=>{mode=el.dataset.mode;load();});
  $('store').addEventListener('change',()=>{const url=new URL(location.href);url.searchParams.set('store_id',$('store').value);location.assign(url);});
  $('date').addEventListener('change',()=>{if($('date').value)$('month').value=$('date').value.slice(0,7);load();});
  $('month').addEventListener('change',()=>{if($('month').value&&$('date').value.slice(0,7)!==$('month').value)$('date').value=earlier(monthEnd($('month').value),today);load();});
  for(const id of ['scope','metric','compare'])$(id).addEventListener('change',load);
  $('refresh').addEventListener('click',load);
  $('point').addEventListener('change',()=>{picked=Number($('point').value);inspect();});
  load();
})();
