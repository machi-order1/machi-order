(() => {
  'use strict';

  const byId = id => document.getElementById(id);
  const weekdays = [...'日月火水木金土'];
  const periods = { lunch: '昼', dinner: '夜', idle: 'アイドル', day: '時間帯未区分' };
  const channels = {
    cash: '現金', paypay: 'PayPay', uber: 'Uber Eats', rocket: 'Rocket Now',
    ticket_amount: '返礼券', cashless: 'キャッシュレス', menu: 'Menu',
    other_uber: 'その他（Uber）', other: 'その他'
  };
  const formatter = new Intl.NumberFormat('ja-JP');
  const format = value => value == null ? '—' : formatter.format(value);
  const element = (tag, text) => {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    return el;
  };
  function sum(values) {
    const known = values.filter(x => x != null);
    return known.length ? known.reduce((a, b) => a + Number(b), 0) : null;
  }
  function slotTotal(slot) {
    if (!slot) return null;
    return slot.total ?? sum(Object.keys(channels).map(key => slot[key]));
  }
  function dayFor(date) {
    return {date, slots: {}, cost: null, costs: {}, sources: new Set()};
  }

  function build(month, books, reports, pos) {
    const days = new Map();
    const [year, m] = month.split('-').map(Number);
    const length = new Date(Date.UTC(year, m, 0)).getUTCDate();
    for (let i = 1; i <= length; i++) {
      const date = month + '-' + String(i).padStart(2, '0');
      days.set(date, dayFor(date));
    }
    for (const record of books) {
      const day = days.get(record.day);
      if (!day) continue;
      day.cost = record.cost;
      day.costs = record.costs || {};
      day.archive = record.sales != null || record.pending;
      if (!day.archive) continue;
      day.sales = record.sales;
      day.guests = record.guests;
      day.pending = record.pending;
      day.reported = record.reported;
      day.breakdown = record.breakdown;
      day.slots = record.slots || {};
      day.sources.add('移行表');
    }
    // Confirmed reports already include the POS amounts for that period.
    for (const [source, records] of [['日計表', reports], ['POS速報', pos]]) {
      for (const record of records) {
        const day = days.get(record.business_date);
        if (!day || day.archive || Object.hasOwn(day.slots, record.period)) continue;
        day.slots[record.period] = record;
        day.sources.add(source);
        if (window.MachiPeriodSales.ticketAmountPending(record)) day.ticketPending = true;
      }
    }
    for (const day of days.values()) {
      if (day.archive) continue;
      const slots = Object.values(day.slots);
      day.sales = sum(slots.map(slotTotal));
      day.guests = sum(slots.map(s => s.guests));
    }
    return [...days.values()];
  }

  function columns(days) {
    const hasSlot = p => days.some(d => d.slots[p]);
    const periodNames = Object.entries(periods).filter(([p]) => ['lunch','dinner'].includes(p) || hasSlot(p));
    const cols = [{label:'売上合計', get:d=>d.sales, primary:true}];
    for (const [p, label] of periodNames) cols.push({label:label+'売上', get:d=>slotTotal(d.slots[p])});
    cols.push({label:'客数', get:d=>d.guests});
    for (const [p,label] of periodNames) {
      if (days.some(d=>d.slots[p]?.guests != null)) cols.push({label:label+'客数',get:d=>d.slots[p]?.guests});
    }
    const fields = {...channels, takeout:'うちテイクアウト'};
    for (const [key,label] of Object.entries(fields)) {
      if (days.some(d=>Object.values(d.slots).some(s=>s[key] != null))) {
        cols.push({label,get:d=>sum(Object.values(d.slots).map(s=>s[key]))});
      }
    }
    for (const [p,period] of periodNames) {
      for (const [key,label] of Object.entries(fields)) {
        if (days.some(d=>d.slots[p]?.[key] != null)) cols.push({label:period+'・'+label,get:d=>d.slots[p]?.[key]});
      }
    }
    cols.push({label:'記載支出', get:d=>d.cost, cost:true});
    for (const name of new Set(days.flatMap(d=>Object.keys(d.costs)))) {
      cols.push({label:'支出・'+name,get:d=>d.costs[name],cost:true});
    }
    return cols;
  }

  let displayed = null;
  function draw() {
    const table = byId('sales-grid-table');
    table.replaceChildren();
    if (!displayed) return;
    const {days, partial} = displayed;
    const chosen = byId('grid-weekday').value;
    const weekday = day => new Date(day.date+'T12:00:00Z').getUTCDay();
    const visible = days.filter(d=>chosen === '' || weekday(d) === Number(chosen));
    const cols = columns(days);
    const head = table.createTHead().insertRow();
    for (const col of ['日付',...cols.map(c=>c.label),'集計元']) {
      const th = element('th',col);
      th.scope = 'col';
      head.append(th);
    }
    const body = table.createTBody();
    const notes = [];
    for (const d of visible) {
      const tr = body.insertRow(), w = weekday(d);
      const th = element('th',Number(d.date.slice(5,7))+'/'+Number(d.date.slice(8))+'（'+weekdays[w]+'）');
      th.scope = 'row';
      if (w === 0 || w === 6) th.className = w === 0 ? 'sunday' : 'saturday';
      tr.append(th);
      for (const c of cols) {
        const td = tr.insertCell();
        td.textContent = d.pending && c.primary ? '要確認' : format(c.get(d));
        if (c.primary) td.className = 'day-total';
      }
      const source = [...d.sources].join('・') || (d.cost != null ? '移行表（支出）' : '—');
      tr.insertCell().textContent = source + (d.ticketPending ? '・券額未確認' : '');
      if (d.pending) notes.push(d.date+'　元表 '+format(d.reported)+'円 ／ 内訳 '+format(d.breakdown)+'円。照合中のため売上集計から除外しています。');
    }
    const foot = table.createTFoot().insertRow();
    const first = element('th',chosen === '' ? '月計' : weekdays[Number(chosen)]+'曜計');
    first.scope='row'; foot.append(first);
    for (const col of cols) {
      foot.insertCell().textContent = format(sum(visible.filter(d=>col.cost || !d.pending).map(col.get)));
    }
    foot.insertCell();
    const total = sum(days.filter(d=>!d.pending).map(d=>d.sales));
    byId('grid-total').textContent = total == null ? '—' : format(total)+'円';
    byId('grid-total-label').textContent = partial ? '月間売上（取得できた分）' : '月間売上（記録分）';
    if (days.some(d=>d.ticketPending)) notes.push('返礼券の利用額が未確認の日は、判明している金額までの集計です。');
    if (partial) notes.unshift(partial);
    byId('grid-notes').replaceChildren(...notes.map(n=>element('p',n)));
    byId('grid-coverage').textContent = '売上記録 '+days.filter(d=>d.sales!=null&&!d.pending).length+'日 ／ '+days.length+'日';
  }
  window.MachiMonthlyGrid = {
    clear() {
      displayed = null;
      byId('sales-grid-table').replaceChildren();
      byId('grid-total').textContent = '—';
      byId('grid-coverage').textContent = '読み込み中…';
      byId('grid-notes').replaceChildren();
    },
    show(month, book, period) {
      const partial = [];
      if (book.status !== 'fulfilled') partial.push('移行表');
      if (period.status !== 'fulfilled') partial.push('日計表・POS速報');
      const data = period.value || {};
      displayed = {days:build(month, book.value || [], data.reports || [], data.pos || []),
        partial:partial.length ? partial.join('と')+'を取得できませんでした。表示権限と通信状況をご確認ください。' : ''};
      draw();
    }
  };
  window.MachiSalesDays = {build, slotTotal};
  byId('grid-weekday')?.addEventListener('change', draw);
})();
