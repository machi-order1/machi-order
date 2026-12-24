'use strict';

const tenderLabels = { cash: '現金', paypay: 'PayPay' };
let checkoutDraft = null;

function received(bill) {
  return bill.payments.reduce((sum, payment) => sum + payment.amount, 0);
}
function balance(o) {
  return o.bill.prepaid ? 0 : billTotal(o) - received(o.bill);
}
function unpaidLines(o) {
  const used = new Map();
  for (const payment of o.bill.payments) {
    for (const line of payment.lines) {
      used.set(line.key, (used.get(line.key) || 0) + line.qty);
    }
  }
  return sameBill(o).flatMap(ticket => charges(ticket).map((charge, index) => {
    const key = ticket.id + '-' + index;
    return { key, ticket, charge, available: charge.qty - (used.get(key) || 0) };
  })).filter(line => line.available > 0);
}
function newCheckoutDraft(o, split = false, seat = null) {
  const seats = sameBill(o)[0].seats;
  const unpaidSeat = seats.find(key => !o.bill.payments.some(p => p.seat === key));
  return {
    split: split && seats.length > 1,
    seat: seat || unpaidSeat || seats[0],
    quantities: new Map(),
    method: null
  };
}
function selectedLines(o) {
  return unpaidLines(o).map(line => ({
    ...line, qty: checkoutDraft.split ? (checkoutDraft.quantities.get(line.key) || 0) : line.available
  })).filter(line => line.qty > 0);
}
function selectionTotal(lines) {
  return lines.reduce((sum, line) => sum + line.charge.unit * line.qty, 0);
}
function paymentHistory(bill) {
  if (!bill.payments.length) return '';
  const totals = { cash: 0, paypay: 0 };
  const records = bill.payments.map(payment => {
    totals[payment.method] += payment.amount;
    const desc = payment.lines.map(l => l.name + ' ×' + l.qty).join('・');
    const who = payment.seat ? payment.seat.slice(1) + 'さん' : 'まとめて会計';
    return '<li><div><b>' + who + '　' + tenderLabels[payment.method] +
      '</b><small>' + desc + '</small></div><strong>' + yen(payment.amount) + '</strong></li>';
  }).join('');
  return '<details class="tender-history"><summary>受け取り済み ' + yen(received(bill)) +
    '</summary><p>現金 ' + yen(totals.cash) + ' ／ PayPay ' + yen(totals.paypay) +
    '</p><ul>' + records + '</ul></details>';
}
function splitItems(o) {
  const buttons = sameBill(o)[0].seats.map(key => {
    const collected = o.bill.payments.filter(p => p.seat === key).reduce((sum, p) => sum + p.amount, 0);
    return '<button data-payer="' + key + '" aria-pressed="' + (checkoutDraft.seat === key) + '">' +
      key.slice(1) + 'さん' + (collected ? '<small>受領 ' + yen(collected) + '</small>' : '') + '</button>';
  }).join('');
  const lines = unpaidLines(o).map(line => {
    const qty = checkoutDraft.quantities.get(line.key) || 0;
    const name = line.charge.name;
    const rowName = name + ' ' + serial(line.ticket);
    return '<li><div><b>' + name + '</b><small>' + serial(line.ticket) + '　' + yen(line.charge.unit) +
      ' ／ 未会計 ' + line.available + '点</small></div><div class="qty-picker">' +
      '<button data-remove="' + line.key + '" aria-label="' + rowName + 'を1点減らす"' +
      (!qty ? ' disabled' : '') + '>−</button><output>' + qty + '</output><button data-add="' + line.key +
      '" aria-label="' + rowName + 'を1点選ぶ"' + (qty >= line.available ? ' disabled' : '') + '>＋</button></div></li>';
  }).join('');
  return '<div class="payers" aria-label="お支払いの方">' + buttons +
    '</div><h3>' + checkoutDraft.seat.slice(1) + 'さんが支払う商品</h3><ul class="pick-lines">' + lines + '</ul>';
}
function checkoutBody(o) {
  const due = balance(o);
  const totalAmount = billTotal(o);
  const partial = due > 0 && received(o.bill) > 0;
  const dueLabel = due === 0 ? 'お支払い済み' : partial ? '残りのお支払い額' : 'お支払い額';
  const amount = '<div class="bill-total"><div><b>' + dueLabel + '</b>' +
    (partial ? '<small>伝票合計 ' + yen(totalAmount) + '</small>' : '') + '</div><strong>' +
    yen(due === 0 ? totalAmount : due) + '</strong></div>';
  const modes = due > 0 && sameBill(o)[0].seats.length > 1 ?
    '<div class="pay-modes"><button data-pay-mode="whole" aria-pressed="' + !checkoutDraft.split +
    '">' + (partial ? '残りをまとめて' : 'まとめて会計') +
    '</button><button data-pay-mode="split" aria-pressed="' + checkoutDraft.split + '">個別会計</button></div>' : '';
  return amount + modes + (due > 0 && checkoutDraft.split ? splitItems(o) : receipt(o)) + paymentHistory(o.bill);
}
function checkoutActions(o) {
  if (balance(o) === 0) return '';
  const sum = selectionTotal(selectedLines(o));
  const who = checkoutDraft.split ? checkoutDraft.seat.slice(1) + 'さん　' : '';
  const method = checkoutDraft.method;
  const choices = Object.entries(tenderLabels).map(([key, label]) =>
    '<button data-method="' + key + '" aria-pressed="' + (method === key) + '">' + label + '</button>').join('');
  return '<div class="tender-form"><div class="tender-methods" aria-label="支払方法">' + choices +
    '</div><button class="primary" data-act="pay"' + (!sum || !method ? ' disabled' : '') + '>' + who +
    yen(sum) + (method ? ' を' + tenderLabels[method] + 'で確定' : '　支払方法を選択') + '</button></div>';
}
function recordPayment(o) {
  if (!checkoutDraft || !checkoutDraft.method || !balance(o)) return false;
  const lines = selectedLines(o);
  const amount = selectionTotal(lines);
  if (amount <= 0 || amount > balance(o) || lines.some(l => l.qty > l.available)) return false;
  o.bill.payments.push({
    seat: checkoutDraft.split ? checkoutDraft.seat : null,
    method: checkoutDraft.method, amount,
    lines: lines.map(l => ({ key: l.key, name: l.charge.name, qty: l.qty, unit: l.charge.unit }))
  });
  byId('feedback').textContent = yen(amount) + 'を記録しました。残額 ' + yen(balance(o));
  return true;
}
function handleCheckoutClick(o, data) {
  if (detailView !== 'bill' || !checkoutDraft || balance(o) === 0) return false;
  const body = byId('detail').querySelector('.detail-body');
  const scrollTop = body.scrollTop;
  if (data.payMode) {
    if (checkoutDraft.split === (data.payMode === 'split')) return true;
    checkoutDraft = newCheckoutDraft(o, data.payMode === 'split');
  } else if (data.payer) {
    if (data.payer === checkoutDraft.seat) return true;
    checkoutDraft = newCheckoutDraft(o, true, data.payer);
  } else if (data.add || data.remove) {
    const key = data.add || data.remove;
    const line = unpaidLines(o).find(l => l.key === key);
    if (!line) return true;
    const qty = (checkoutDraft.quantities.get(key) || 0) + (data.add ? 1 : -1);
    checkoutDraft.quantities.set(key, Math.max(0, Math.min(line.available, qty)));
  } else if (data.method) {
    checkoutDraft.method = data.method;
  } else if (data.act === 'pay') {
    if (!recordPayment(o)) return true;
    if (balance(o) === 0) { closeDetail(); return true; }
    checkoutDraft = newCheckoutDraft(o, true);
  } else {
    return false;
  }
  render();
  byId('detail').querySelector('.detail-body').scrollTop = data.act === 'pay' ? 0 : scrollTop;
  return true;
}
