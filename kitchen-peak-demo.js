'use strict';

// All orders on this page are local rehearsal data, discarded on reset or reload.
const seatGroups = [
  ['カウンター', ['C1', 'C2']], ['3番卓', ['3A', '3B', '3C', '3D']],
  ['4番卓', ['4A', '4B']], ['5番卓', ['5A', '5B', '5C', '5D']], ['6番卓', ['6A', '6B']]
];
const labels = { work: '提供前', wait: '会計待ち', done: '完了履歴' };
const compact = matchMedia('(max-width:819px), (max-height:559px)');
const byId = id => document.getElementById(id);
const yen = amount => '¥' + amount.toLocaleString('ja-JP');
const prices = { '博多油そば': 1000, 'えび塩油そば': 1000, 'チャーシュー博多油そば': 1300,
  '生卵': 100, '半熟卵': 100, '生ビール': 600, 'コーラ': 300, 'チャーシュー丼 小': 400,
  'Aセット': 300, 'Bセット': 400, 'Cセット': 400, 'Dセット': 400, 'Eセット': 600 };
let orders = [];
let mode = 'split';
let pages = { work: 0, wait: 0, done: 0 };
let selected = null;
let detailView = 'service';
let originOrder = null;

function seatName(key) {
  if (key[0] === 'C') return 'カウンター' + key[1];
  return key[0] + '番卓 ' + key[1] + '席';
}
function food(name, qty = 1, note = '') {
  return { name, qty, served: 0, note, charge: { name, qty, unit: prices[name] } };
}
function setItems(letter, qty = 1) {
  const label = letter + 'セット';
  const sides = setMenus[letter].sides;
  const charge = { name: label, qty, unit: prices[label], sides };
  return sides.map(name => ({ name, qty, served: 0, note: label, charge }));
}
function meal() {
  return [food('博多油そば'), food('生卵', 1, '博多油そばのトッピング'),
    ...setItems('E'), food('生ビール')];
}
function sampleOrders(scenario) {
  const party = scenario !== 'full';
  const tickets = [];
  const add = (title, seats, items, source = 'dine', group = null, note = '') => {
    const bill = group || { prepaid: source === 'rocket', requested: false, payments: [] };
    tickets.push({ id: tickets.length + 1, title, seats, items, source, bill, note, handed: false });
    return bill;
  };
  const seats = seatGroups.flatMap(group => group[1]);
  if (scenario === 'sets') {
    Object.keys(setMenus).forEach((letter, index) => {
      const key = seats[index];
      add(seatName(key) + '・' + letter + 'セット', [key],
        [food('博多油そば'), ...setItems(letter)]);
    });
    return tickets;
  }
  let groupBill;
  for (const [index, key] of seats.entries()) {
    if (party && key === '3A') {
      groupBill = add('3番卓・4人', seatGroups[1][1],
        [food('博多油そば', 4), food('生ビール', 2), ...setItems('E')],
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
  if (party) add('3番卓・追加', seatGroups[1][1], [food('生ビール')], 'dine', groupBill, '同じ4人卓への追加注文');
  return tickets;
}
const remaining = o => o.items.reduce((n, i) => n + i.qty - i.served, 0);
const total = o => o.items.reduce((n, i) => n + i.qty, 0);
const clock = o => '12:' + String(Math.floor((o.id - 1) / 2)).padStart(2, '0');
const serial = o => '#' + String(o.id).padStart(2, '0');
const needsService = o => remaining(o) > 0 || (o.source !== 'dine' && !o.handed);
const sameBill = o => orders.filter(ticket => ticket.bill === o.bill);
const charges = o => Array.from(new Set(o.items.map(item => item.charge)));
const billTotal = o => sameBill(o).reduce((sum, ticket) =>
  sum + charges(ticket).reduce((subtotal, item) => subtotal + item.qty * item.unit, 0), 0);

// Service is tracked per ticket; a group with add-ons enters checkout as a single bill.
function billPhase(o) {
  if (sameBill(o).some(needsService)) return 'work';
  return balance(o) === 0 ? 'done' : 'wait';
}
function entries(kind) {
  if (kind === 'work') return orders.filter(needsService);
  return orders.filter(o => sameBill(o)[0] === o && billPhase(o) === kind);
}
function reset() {
  const scenario = byId('scenario').value;
  orders = sampleOrders(scenario);
  if (scenario === 'checkout') {
    // A quiet moment after the lunch rush, with one shared bill including a later drink.
    orders = orders.filter(o => [1, 2, 3, 4, 7, 15].includes(o.id));
    for (const o of orders.filter(o => [2, 4, 15].includes(o.id))) {
      o.items.forEach(i => { i.served = i.qty; });
    }
  }
  pages = { work: 0, wait: 0, done: 0 };
  selected = null;
  checkoutDraft = null;
  if (byId('detail').open) byId('detail').close();
  render();
}
function renderSeats() {
  byId('seats').innerHTML = seatGroups.map(([name, seats]) =>
    '<div class="seatgroup"><small>' + name + '</small><div class="seats">' +
    seats.map(key => {
      const tickets = orders.filter(o => o.seats.includes(key) && billPhase(o) !== 'done');
      const status = tickets.some(o => billPhase(o) === 'work') ? 'work' : tickets.length ? 'wait' : 'clear';
      const active = tickets.some(o => o.id === selected);
      return '<button data-seat="' + key + '" aria-label="' + seatName(key) + ' ' +
        ({work:'対応中', wait:'会計待ち', clear:'空き'})[status] + '" aria-current="' + active +
        '" class="seat ' + status + '"' + (tickets.length ? '' : ' disabled') + '>' + key[1] + '</button>';
    }).join('') + '</div></div>').join('');
  byId('channels').innerHTML = [['take','テイクアウト'],['rocket','Rocket Now']].map(([source, name]) => {
    const count = orders.filter(o => o.source === source && billPhase(o) !== 'done').length;
    return '<button class="channel" data-source="' + source + '"' + (count ? '' : ' disabled') +
      '><small>' + name + '</small><b>' + count + '件</b></button>';
  }).join('') + '<div class="channel off"><small>Uber Eats</small><b>準備中</b></div>';
}
function panelLayout(kind, count) {
  const rows = compact.matches ? 4 : 6;
  let columns = compact.matches ? 2 : 3;
  if (mode === 'split') columns = compact.matches ? 1 : (count > 12 ? 3 : 2);
  return { rows, columns, size: rows * columns };
}
function card(o, kind) {
  let contents;
  if (kind === 'work') {
    const items = o.items.filter(i => i.served < i.qty);
    const names = items.map(i => {
      const qty = i.qty - i.served;
      const modifier = ['ネギ抜き', '大盛'].includes(i.note) ? '（' + i.note + '）' : '';
      return i.name + modifier + (qty > 1 ? '×' + qty : '');
    }).join('・');
    const status = items.length ? '残 ' + remaining(o) : '受渡待ち';
    contents = '<span class="t-line"><time>' + clock(o) + ' ' + serial(o) + '</time><b class="count">' +
      status + '</b></span><strong>' + o.title + '</strong><span class="items">' +
      (names || '全品準備済み') + '</span>';
  } else {
    const tickets = sameBill(o);
    contents = '<span class="t-line"><time>' + clock(o) + ' ' + serial(o) + '</time></span><strong>' +
      o.title + '</strong><b class="amount">' + (kind === 'wait' && received(o.bill) ? '残 ' : '') +
      yen(kind === 'wait' ? balance(o) : billTotal(o)) + '</b>' +
      (tickets.length > 1 ? '<span class="add-on">追加注文込み</span>' : '');
  }
  const tags = (o.bill.requested && balance(o) > 0 ? '会計呼出' : '') ||
    (kind === 'work' && balance(o) === 0 ? '支払済' : '');
  return '<button type="button" class="ticket ' + (o.source === 'rocket' ? 'delivery' : o.source) +
    '" data-order="' + o.id + '" data-kind="' + kind + '">' + contents +
    (tags ? '<small class="card-flag">' + tags + '</small>' : '') + '</button>';
}
function panel(kind) {
  const group = entries(kind);
  const { rows, columns, size } = panelLayout(kind, group.length);
  const count = Math.max(1, Math.ceil(group.length / size));
  pages[kind] = Math.min(pages[kind], count - 1);
  const index = pages[kind];
  const subtotal = kind === 'wait' ? '<div class="panel-total"><small>未会計合計</small><b>' +
    yen(group.reduce((sum, o) => sum + balance(o), 0)) + '</b></div>' : '';
  const pager = count > 1 ? '<div class="pages"><button data-page="-1" data-kind="' + kind + '"' +
    (index === 0 ? ' disabled' : '') + '>前へ</button><span>' + (index + 1) + ' / ' + count +
    '</span><button data-page="1" data-kind="' + kind + '"' + (index + 1 === count ? ' disabled' : '') +
    '>次へ</button></div>' : '';
  const tickets = group.slice(index * size, (index + 1) * size).map(o => card(o, kind)).join('');
  const empty = { work:'提供待ちの注文はありません', wait:'会計待ちはありません', done:'完了した会計はありません' };
  return '<section class="lane lane-' + kind + '" aria-label="' + labels[kind] + '"><div class="lane-head"><h2>' +
    labels[kind] + ' <small>' + group.length + '件</small></h2>' + subtotal +
    '</div><div class="ticket-grid" style="--cols:' + columns + ';--rows:' + rows + '">' +
    (tickets || '<p class="empty">' + empty[kind] + '</p>') + '</div>' + pager + '</section>';
}
function renderBoard() {
  for (const button of document.querySelectorAll('[data-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  }
  byId('board').classList.toggle('split', mode === 'split');
  byId('board').innerHTML = mode === 'split' ? panel('work') + panel('wait') : panel(mode);
}
function receipt(o) {
  const onlyUnpaid = received(o.bill) > 0 && balance(o) > 0;
  const unpaid = onlyUnpaid ? unpaidLines(o) : [];
  return sameBill(o).map(ticket => {
    const items = onlyUnpaid ? unpaid.filter(line => line.ticket === ticket)
      .map(line => ({ ...line.charge, qty: line.available })) : charges(ticket);
    if (!items.length) return '';
    const lines = items.map(i => '<li><div><b>' + i.name + '</b><small>' + yen(i.unit) +
      ' × ' + i.qty + '</small>' + (i.sides ? '<small>' + i.sides.join('・') + '</small>' : '') +
      '</div><strong>' + yen(i.unit * i.qty) + '</strong></li>').join('');
    return '<section class="receipt-order"><div class="receipt-heading"><b>' + serial(ticket) + '　' +
      clock(ticket) + ' 受付</b><button data-service="' + ticket.id + '">提供内訳</button></div><ul>' +
      lines + '</ul></section>';
  }).join('');
}
function serviceItems(o) {
  const verb = o.source === 'dine' ? '提供' : '準備';
  const left = remaining(o);
  const done = total(o) - left;
  const list = o.items.map((i, index) => {
    const complete = i.served === i.qty;
    const hint = [i.note, i.qty > 1 ? verb + ' ' + i.served + ' / ' + i.qty : ''].filter(Boolean).join(' ・ ');
    return '<div class="line"><button data-item="' + index + '" class="food' + (complete ? ' done' : '') + '"' +
      (complete ? ' disabled' : '') + '><span class="qtynote"><b>' + i.name +
      (i.qty > 1 ? ' ×' + i.qty : '') + '</b><span class="remaining">' +
      (complete ? '✓ ' + verb + '済' : '残 ' + (i.qty - i.served)) + '</span></span>' +
      (hint ? '<span class="hint">' + hint + '</span>' : '') +
      '</button><button class="undo" data-undo="' + index + '" aria-label="' + i.name + 'を1点戻す"' +
      (i.served ? '' : ' disabled') + '>戻す</button></div>';
  }).join('');
  return '<div class="qtynote"><b>' + (left ? '未' + verb + ' ' + left + '点' : '全品' + verb + '済') +
    '</b><span>' + done + ' / ' + total(o) + ' 点</span></div><div class="progress"><i style="width:' +
    (done * 100 / total(o)) + '%"></i></div><p class="helper">商品名をタップすると1点' + verb +
    '済み</p><div class="detail-list">' + list + '</div>';
}
function renderDetail() {
  const o = orders.find(ticket => ticket.id === selected);
  if (!o) return;
  const checkout = detailView === 'bill';
  const bill = sameBill(o);
  const title = checkout ? bill[0].title : o.title;
  const paid = balance(o) === 0;
  const money = yen(paid ? billTotal(o) : balance(o));
  const status = paid ? '支払済' : received(o.bill) ? '一部会計済み' :
    o.bill.requested ? 'お客様が会計を希望' : '未会計';
  let actions = '';
  if (checkout) {
    actions = checkoutActions(o);
  } else {
    if (o.source !== 'dine' && !o.handed) actions += '<button class="primary" data-act="hand"' +
      (remaining(o) ? ' disabled' : '') + '>受け渡した</button>';
    actions += '<button data-act="bill">会計明細 ' + money + '</button>';
    if (o.source === 'dine' && !paid && !o.bill.requested) actions += '<button data-act="request">客の会計呼出</button>';
  }
  const body = checkout ? checkoutBody(o) : serviceItems(o);
  byId('detail').innerHTML = '<div class="detail-nav"><button type="button" class="back-to-orders" data-act="close">注文一覧へ戻る</button>' +
    '<b>' + (checkout ? '会計明細' : '注文 ' + serial(o)) + '</b></div><div class="detail-body"><h2 id="detail-title">' +
    title + '</h2>' + (o.note && !checkout ? '<p class="desc">' + o.note + '</p>' : '') + body +
    '</div><div class="payment"><p class="paystatus">' + status +
    (checkout && bill.some(needsService) ? ' ・ 未提供／受渡待ちあり' : '') +
    '</p><div class="actionbar">' + actions + '</div></div>';
}
function render() {
  renderSeats();
  renderBoard();
  if (byId('detail').open) renderDetail();
}
function openOrder(o, view, seat = null) {
  checkoutDraft = newCheckoutDraft(o, Boolean(seat) || received(o.bill) > 0, seat);
  selected = o.id;
  detailView = view;
  originOrder = o.id;
  renderDetail();
  byId('detail').showModal();
  byId('detail').querySelector('.back-to-orders').focus({ preventScroll: true });
}
function closeDetail() {
  byId('detail').close();
  checkoutDraft = null;
  selected = null;
  render();
  document.querySelector('[data-order="' + originOrder + '"]')?.focus({ preventScroll: true });
}
function showForSource(matches, seat = null) {
  const active = matches.filter(o => billPhase(o) !== 'done');
  const ticket = active.find(needsService) || active[0];
  if (ticket) openOrder(ticket, needsService(ticket) ? 'service' : 'bill', seat);
}

document.addEventListener('click', event => {
  const target = event.target.closest('button');
  if (!target || target.disabled) return;
  const data = target.dataset;
  if (target.id === 'reset') { reset(); return; }
  if (data.mode) {
    mode = data.mode;
    renderBoard();
    return;
  }
  if (data.page) {
    pages[data.kind] += Number(data.page);
    renderBoard();
    return;
  }
  if (data.seat) { showForSource(orders.filter(o => o.seats.includes(data.seat)), data.seat); return; }
  if (data.source) { showForSource(orders.filter(o => o.source === data.source)); return; }
  if (data.order) {
    openOrder(orders.find(o => o.id === Number(data.order)), data.kind === 'work' ? 'service' : 'bill');
    return;
  }
  if (data.act === 'close') { closeDetail(); return; }
  const o = orders.find(ticket => ticket.id === selected);
  if (!o) return;
  if (handleCheckoutClick(o, data)) return;
  const wasWorking = needsService(o);
  if (data.service) {
    selected = Number(data.service);
    detailView = 'service';
  } else if (data.act === 'bill') {
    detailView = 'bill';
  } else if (data.item !== undefined || data.undo !== undefined) {
    const item = o.items[Number(data.item ?? data.undo)];
    const delta = data.undo !== undefined ? -1 : 1;
    item.served = Math.max(0, Math.min(item.qty, item.served + delta));
    if (remaining(o)) o.handed = false;
    byId('feedback').textContent = item.name + ' 残り' + (item.qty - item.served) + '点';
  } else if (data.act === 'request') {
    o.bill.requested = true;
  } else if (data.act === 'hand' && !remaining(o)) {
    o.handed = true;
  }
  if (wasWorking && !needsService(o)) {
    closeDetail();
    return;
  }
  render();
});
byId('detail').addEventListener('cancel', event => { event.preventDefault(); closeDetail(); });
byId('scenario').addEventListener('change', reset);
compact.addEventListener('change', renderBoard);
reset();
