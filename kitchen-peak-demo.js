'use strict';

// All orders on this page are local rehearsal data, discarded on reset or reload.
const seatGroups = [
  ['カウンター', ['C1', 'C2']], ['3番卓', ['3A', '3B', '3C', '3D']],
  ['4番卓', ['4A', '4B']], ['5番卓', ['5A', '5B', '5C', '5D']], ['6番卓', ['6A', '6B']]
];
const labels = { work: '対応中', wait: '会計待ち', done: '完了' };
const compact = matchMedia('(max-width:819px), (max-height:559px)');
const byId = id => document.getElementById(id);
let orders = [];
let selected = null;
let tab = 'work';
let page = 0;
let popup = false;

function seatName(key) {
  if (key[0] === 'C') return 'カウンター' + key[1];
  return key[0] + '番卓 ' + key[1] + '席';
}
function food(name, qty = 1, note = '') {
  return { name, qty, served: 0, note };
}
function meal() {
  return [food('博多油そば'), food('生卵', 1, '博多油そばのトッピング'),
    food('チャーシュー丼', 1, 'Eセット'), food('餃子', 1, 'Eセット'), food('生ビール')];
}
function sampleOrders(party) {
  const tickets = [];
  const add = (title, seats, items, source = 'dine', group = null, note = '') => {
    const bill = group || { paid: source === 'rocket', requested: false };
    tickets.push({ id: tickets.length + 1, title, seats, items, source, bill, note, handed: false });
    return bill;
  };
  const seats = seatGroups.flatMap(group => group[1]);
  let groupBill;
  for (const [index, key] of seats.entries()) {
    if (party && key === '3A') {
      groupBill = add('3番卓・4人', seatGroups[1][1],
        [food('博多油そば', 4), food('生ビール', 2), food('チャーシュー丼', 1, 'Eセット'), food('餃子', 1, 'Eセット')],
        'dine', null, '代表QR・4人分を1枚に表示');
    } else if (!(party && key[0] === '3')) {
      const menu = [
        () => [food('えび塩油そば'), food('半熟卵', 1, 'えび塩油そばのトッピング')],
        () => [food('博多油そば', 1, '大盛'), food('コーラ')],
        () => [food('チャーシュー博多油そば')],
        () => [food('えび塩油そば', 1, 'ネギ抜き')]
      ];
      add(seatName(key), [key], index === 0 ? meal() : menu[(index - 1) % menu.length]());
    }
    if (key === 'C2') add('テイクアウト 01', [], [food('博多油そば', 2)], 'take');
    if (key === '4B') add('Rocket Now 01', [], [food('えび塩油そば'), food('チャーシュー丼 小')], 'rocket');
    if (key === '5D') add('テイクアウト 02', [], [food('えび塩油そば')], 'take');
  }
  if (party) add('3番卓・追加', seatGroups[1][1], [food('生ビール')], 'dine', groupBill, '同じ4人卓・会計はまとめて1回');
  return tickets;
}
const remaining = o => o.items.reduce((n, i) => n + i.qty - i.served, 0);
const total = o => o.items.reduce((n, i) => n + i.qty, 0);
function phase(o) {
  if (remaining(o) || (o.source !== 'dine' && !o.handed)) return 'work';
  return o.bill.paid ? 'done' : 'wait';
}
const clock = o => '12:' + String(Math.floor((o.id - 1) / 2)).padStart(2, '0');
const currentOrders = () => orders.filter(o => phase(o) === tab);
const pageSize = () => compact.matches ? 8 : 18;
function focusOrder(o, open = true) {
  if (!o) return;
  selected = o.id;
  tab = phase(o);
  page = Math.floor(currentOrders().indexOf(o) / pageSize());
  popup = open && compact.matches;
}
function reset() {
  orders = sampleOrders(byId('scenario').value === 'party');
  focusOrder(orders[0], false);
  render();
}
function renderSeats() {
  byId('seats').innerHTML = seatGroups.map(([name, seats]) =>
    '<div class="seatgroup"><small>' + name + '</small><div class="seats">' +
    seats.map(key => {
      const tickets = orders.filter(o => o.seats.includes(key) && phase(o) !== 'done');
      const status = tickets.some(o => phase(o) === 'work') ? 'work' : tickets.length ? 'wait' : 'clear';
      const active = tickets.some(o => o.id === selected);
      return '<button data-seat="' + key + '" aria-label="' + seatName(key) + ' ' +
        ({work:'対応中', wait:'会計待ち', clear:'空き'})[status] + '" aria-current="' + active +
        '" class="seat ' + status + '"' + (tickets.length ? '' : ' disabled') + '>' + key[1] + '</button>';
    }).join('') + '</div></div>').join('');
  byId('channels').innerHTML = [['take','テイクアウト'],['rocket','Rocket Now']].map(([source, name]) => {
    const count = orders.filter(o => o.source === source && phase(o) !== 'done').length;
    return '<button class="channel" data-source="' + source + '"' + (count ? '' : ' disabled') +
      '><small>' + name + '</small><b>' + count + '件</b></button>';
  }).join('') + '<div class="channel off"><small>Uber Eats</small><b>準備中</b></div>';
}
function renderQueue() {
  byId('tabs').innerHTML = Object.entries(labels).map(([key, label]) =>
    '<button data-tab="' + key + '" aria-pressed="' + (tab === key) + '">' +
    label + ' ' + orders.filter(o => phase(o) === key).length + '</button>').join('');
  const group = currentOrders();
  const size = pageSize();
  const pages = Math.max(1, Math.ceil(group.length / size));
  page = Math.min(page, pages - 1);
  byId('grid').innerHTML = group.slice(page * size, (page + 1) * size).map(o => {
    const outstanding = o.items.filter(i => i.served < i.qty);
    const preview = outstanding.map(i => {
      const qty = i.qty - i.served;
      const modifier = ['ネギ抜き', '大盛'].includes(i.note) ? '（' + i.note + '）' : '';
      return i.name + modifier + (qty > 1 ? '×' + qty : '');
    }).join('・');
    const state = outstanding.length ? '残 ' + remaining(o) : phase(o) === 'work' ? '受渡待ち' : labels[phase(o)];
    return '<button class="ticket ' + (o.source === 'rocket' ? 'delivery' : o.source) +
      '" data-order="' + o.id + '" aria-current="' + (o.id === selected) + '"><span class="t-line"><time>' +
      clock(o) + '　#' + String(o.id).padStart(2,'0') + '</time><span class="count">' +
      (o.bill.requested && !o.bill.paid ? '会計呼出・' : '') + state + '</span></span><strong>' +
      o.title + '</strong><span class="items">' + (preview || (o.source === 'dine' ? '全品提供済み' : o.handed ? '受渡済み' : '全品準備済み')) +
      '</span></button>';
  }).join('') || '<p class="empty">' + labels[tab] + 'の伝票はありません</p>';
  byId('pages').innerHTML = pages === 1 ? '' :
    '<button data-page="-1"' + (page ? '' : ' disabled') + '>前へ</button><span>' + (page + 1) + ' / ' + pages +
    '</span><button data-page="1"' + (page + 1 < pages ? '' : ' disabled') + '>次へ</button>';
}
function renderDetail() {
  const el = byId('detail');
  const o = orders.find(x => x.id === selected);
  el.classList.toggle('pop', popup && !!o);
  if (!o) { el.innerHTML = '<p class="notice">伝票を選ぶと商品が表示されます</p>'; return; }
  const dine = o.source === 'dine';
  const ready = dine ? '提供' : '準備';
  const left = remaining(o);
  const done = total(o) - left;
  const list = o.items.map((i, index) => {
    const complete = i.served === i.qty;
    return '<div class="line"><button data-item="' + index + '" class="food' + (complete ? ' done' : '') + '"' +
      (complete ? ' disabled' : '') + '><span class="qtynote"><b>' + i.name +
      (i.qty > 1 ? ' ×' + i.qty : '') + '</b><span class="remaining">' +
      (complete ? '✓ ' + ready + '済' : '残 ' + (i.qty - i.served)) + '</span></span>' +
      (i.note || i.qty > 1 ? '<span class="hint">' + [i.note, i.qty > 1 ? ready + ' ' + i.served + ' / ' + i.qty : ''].filter(Boolean).join(' ・ ') + '</span>' : '') +
      '</button><button class="undo" data-undo="' + index + '" aria-label="' + i.name + 'を1点戻す"' +
      (i.served ? '' : ' disabled') + '>戻す</button></div>';
  }).join('');
  let controls = '';
  if (!o.bill.paid) {
    if (dine && !o.bill.requested) controls += '<button data-act="request">客の会計呼出</button>';
    controls += '<button class="primary" data-act="pay">レジ会計を確定</button>';
  }
  if (!dine && !o.handed) controls += '<button class="primary" data-act="hand"' + (left ? ' disabled' : '') + '>受け渡した</button>';
  const payment = o.bill.paid ? '会計済' : o.bill.requested ? 'お客様が会計を希望' : '未会計';
  el.innerHTML = '<div class="dt-meta"><button type="button" class="back-to-orders" data-act="close">注文一覧へ戻る</button>' +
    '<b>注文 #' + String(o.id).padStart(2,'0') + '</b><time>' + clock(o) +
    ' 受付</time></div><div class="dt-top"><h2>' + o.title + '</h2></div>' +
    (o.note ? '<p class="desc">' + o.note + '</p>' : '') +
    '<div class="qtynote"><b>' + (left ? '未' + ready + ' ' + left + '点' : '全品' + ready + '済') +
    '</b><span>' + done + ' / ' + total(o) + ' 点</span></div><div class="progress"><i style="width:' +
    (done * 100 / total(o)) + '%"></i></div><p class="helper">商品名をタップすると1点' + ready + '済み</p><div class="detail-list">' +
    list + '</div><div class="payment"><p class="paystatus">' + payment + (o.handed ? ' ・ 受渡済み' : '') +
    '</p><div class="actionbar">' + controls + '</div></div>';
}
function render() { renderSeats(); renderQueue(); renderDetail(); }
function selectFirstMatching(matches) {
  const active = matches.filter(o => phase(o) !== 'done');
  const index = active.findIndex(o => o.id === selected);
  focusOrder(active[(index + 1) % active.length]);
}
document.addEventListener('click', event => {
  const target = event.target.closest('button');
  if (!target || target.disabled) return;
  const data = target.dataset;
  const o = orders.find(x => x.id === selected);
  if (target.id === 'reset') { reset(); return; }
  if (data.tab) {
    tab = data.tab; page = 0; selected = currentOrders()[0]?.id ?? null; popup = false;
  } else if (data.seat) {
    selectFirstMatching(orders.filter(x => x.seats.includes(data.seat)));
  } else if (data.source) {
    selectFirstMatching(orders.filter(x => x.source === data.source));
  } else if (data.order) {
    focusOrder(orders.find(x => x.id === Number(data.order)));
  } else if (data.page) {
    page += Number(data.page);
    selected = currentOrders()[page * pageSize()]?.id ?? null;
  } else if (data.act === 'close') {
    popup = false;
  } else if (o) {
    if (data.item !== undefined || data.undo !== undefined) {
      const item = o.items[Number(data.item ?? data.undo)];
      item.served = Math.max(0, Math.min(item.qty, item.served + (data.undo !== undefined ? -1 : 1)));
      if (remaining(o)) o.handed = false;
      byId('feedback').textContent = item.name + ' 残り' + (item.qty - item.served) + '点';
    } else if (data.act === 'request') {
      o.bill.requested = true;
    } else if (data.act === 'pay') {
      o.bill.paid = true;
    } else if (data.act === 'hand' && !remaining(o)) {
      o.handed = true;
    }
    // Keep the work queue on screen when a ticket leaves it.
    if (phase(o) !== tab) {
      selected = currentOrders()[0]?.id ?? null;
      popup = false;
    }
  }
  render();
  if (data.act === 'close') {
    byId('grid').querySelector('[aria-current="true"]')?.focus({ preventScroll: true });
  }
});
byId('scenario').addEventListener('change', reset);
compact.addEventListener('change', () => { page = 0; popup = false; render(); });
reset();
