const reviewLabels = {
  no_count: '最初の棚卸で基準を記録',
  missing_recipe: '使用量または商品レシピの登録待ち',
  usage_recorded: '使用の記録あり。実数で確認',
  calibrating: '販売杯数と実数を記録して平均を算出',
  manual_sales: '対象商品の販売杯数を入力',
};
let preview, previewVersion = 0, stockReadVersion = 0;
const countWrites = new Map();
const checkedItems = new Set();
let lastCountMessage = '';
const formatRate = value => Number(value).toLocaleString('ja-JP', { maximumSignificantDigits: 4 });
const isSupply = item => item.check_frequency === 'as_needed';
const levelName = level => level === 'out' ? 'なくなった' : '残り少ない';
const sessionName = { opening: '営業前', midday: '昼営業後', night: '閉店時' };

// Keep the counting route in kitchen order even when its stages belong to different storage groups.
const countingRoute = [
  ['青ネギ', [['青ネギ（カット済）','カット済み'],['青ネギ（未仕込み）','カット前']]],
  ['白ネギ', [['白ネギ（カット済）','カット済み'],['白ネギ（未仕込み）','カット前']]],
  ['きくらげ', [['木耳（水戻し済）','水戻し済み'],['乾燥きくらげ','乾燥']]],
  ['卵', [['半熟卵','半熟卵'],['茹で卵（殻付き）','茹で・殻付き'],['生卵','生卵']]],
  ['高菜', [['高菜（カット・炒め済）','炒め済み'],['高菜（カット済・炒め前）','カット済み'],['高菜漬け（未仕込み）','カット前']]],
  ['ごはん', [['ごはん小分け','小分け済み'],['ごはん（炊飯セット）','炊飯セット'],['米','お米']]],
  ['チャーシュー', [['チャーシュー（仕込み済）','仕込み済み'],['冷凍チャーシュー','冷凍']]],
  ['チャーシュー丼', [['チャーシュー丼（仕込み済）','仕込み済み'],['冷凍チャーシュー丼','冷凍']]],
  ['揚げ一味', [['揚げ一味（仕込み済）','仕込み済み'],['揚げ一味（冷凍）','冷凍']]],
  ['冷凍餃子', [['冷凍餃子','手前'],['冷凍餃子（ストッカー）','ストッカー']]],
  ['枝豆', [['枝豆','通常'],['枝豆（ストッカー）','ストッカー']]],
];
const routeByName = new Map();
for (const [family, stages] of countingRoute) {
  for (const [name, stage] of stages) routeByName.set(name, { family, stage, rank:routeByName.size });
}
const otherFilterNames = { known:'確認済', unknown:'未棚卸', supply:'備品報告', reorder:'不足品' };
const taskGroups = { shopping:'買い出し', order:'発注', prep:'店舗仕込み', icoi:'icoi仕込み' };
const stockAmount = value => Number(value).toLocaleString('ja-JP',{maximumFractionDigits:3});
let activeCountId = null, menuItemId = null, countDirty = false;

function inView(x) {
  if (filter === 'supply') return isSupply(x);
  if (filter === 'reorder') return x.needs_reorder;
  if (isSupply(x)) return false;
  if (filter === 'prepared') return x.item_type === 'prepared';
  if (filter === 'raw') return x.item_type === 'raw' || x.item_type === 'frozen';
  if (filter === 'unknown') return !x.stock_known;
  if (filter === 'known') return x.stock_known;
  return true;
}

function stockButton(x) {
  const entry = countWrites.get(x.id);
  const forecast = x.projected_stock_quantity;
  const amount = entry?.body.quantity ?? forecast ?? (x.stock_known ? x.stock_quantity : null);
  const source = entry ? (entry.error ? '未保存' : '保存中') : forecast != null ? '予測' : '帳簿';
  const label = amount == null ? '実数を入力' : source + ' ' + stockAmount(amount) + x.unit + '、実数を入力';
  const display = amount == null ? '<span class="enter">入力</span>' :
    '<small>' + source + '</small><strong>' + stockAmount(amount) + '</strong>';
  const mark = !entry && checkedItems.has(x.id) ? '<small>✓</small>' : '';
  const shortage = !entry && x.shortage_quantity > 0 ? '不足 ' + stockAmount(x.shortage_quantity) + x.unit : '';
  const amountLine = mark + display + '<small>' + esc(x.unit) + '</small>';
  return '<button class="value-button" data-count="' + x.id + '" aria-label="' + esc(x.name + ' ' + label + ' ' + shortage) +
    '" aria-expanded="false"' + (entry?.sending ? ' disabled' : '') + '>' + (shortage ?
      '<span class="stock-stack"><span>' + amountLine + '</span><small class="shortfall">' + esc(shortage) + '</small></span>' : amountLine) + '</button>';
}

function stockRow(x, extraClass) {
  const route = routeByName.get(x.name);
  const name = route ? '<th scope="row">' + esc(route.family) + '</th><td class="stage">' + esc(route.stage) + '</td>' :
    '<th scope="row" colspan="2">' + esc(x.name) + '</th>';
  const more = '<td class="more-cell"><button data-more="' + x.id + '" aria-label="' + esc(x.name) + 'の操作">⋯</button></td>';
  if (isSupply(x)) {
    const reports = ['low','out'].map(level => '<button data-report="' + level + '" data-id="' + x.id + '"' +
      (x.supply_flag?.level === level ? ' aria-pressed="true"' : '') + '>' + (level === 'low' ? '残り少' : '欠品') + '</button>').join('');
    return '<tr class="sheet-row">' + name + '<td class="report-actions">' + reports + '</td>' + more + '</tr>';
  }
  return '<tr class="sheet-row ' + extraClass + '">' + name + '<td class="value-cell">' + stockButton(x) + '</td>' + more + '</tr>';
}

function drawSheet() {
  const visible = items.filter(inView).sort((a,b) =>
    (routeByName.get(a.name)?.rank ?? routeByName.size) - (routeByName.get(b.name)?.rank ?? routeByName.size));
  let rows = '', lastFamily = '', lastGroup = '';
  for (const x of visible) {
    const route = routeByName.get(x.name);
    if (!route && lastGroup !== (x.inventory_group || 'その他')) {
      lastGroup = x.inventory_group || 'その他';
      rows += '<tr class="section-title"><th colspan="4">' + esc(lastGroup) + '</th></tr>';
    }
    rows += stockRow(x, route && lastFamily !== route.family ? 'family-start' : '');
    lastFamily = route?.family || '';
  }
  const stockHeading = filter === 'supply' ? '不足報告' : '在庫';
  $('all').innerHTML = rows ? '<table aria-label="棚卸入力表"><colgroup><col class="col-food"><col class="col-state"><col><col class="col-more"></colgroup>' +
    '<thead><tr><th scope="col">食材</th><th scope="col">状態</th><th scope="col">' + stockHeading +
    '</th><th scope="col" aria-label="その他の操作"></th></tr></thead><tbody>' + rows + '</tbody></table>' :
    '<p class="empty">該当する品目はありません</p>';
  $('all').setAttribute('aria-busy','false');
  $('list-caption').textContent = filter === 'supply' ? '不足している備品をタップして報告' : '実数を入力し、次の項目へ進むと自動保存';
}

function togglePanel(button, panel) {
  panel.hidden = !panel.hidden;
  button.setAttribute('aria-expanded', String(!panel.hidden));
}
$('tools-toggle').onclick = () => togglePanel($('tools-toggle'), $('tools-panel'));
$('buy-toggle').onclick = () => togglePanel($('buy-toggle'), $('buy-panel'));
document.querySelectorAll('[data-filter]').forEach(b => b.onclick = () => {
  filter = b.dataset.filter;
  $('more-filters').open = false;
  $('more-filters').classList.toggle('has-filter', !!otherFilterNames[filter]);
  $('more-filters').querySelector('summary').textContent = otherFilterNames[filter] || 'その他';
  document.querySelectorAll('[data-filter]').forEach(f => f.setAttribute('aria-pressed', String(f.dataset.filter === filter)));
  drawSheet();
});
document.addEventListener('click', e => {
  if (!e.target.closest('#more-filters')) $('more-filters').open = false;
});
$('close-row-menu').onclick = () => $('row-menu').close();
$('row-movement').onclick = () => { $('row-menu').close(); openMovement(menuItemId); };
$('row-edit').onclick = () => { $('row-menu').close(); if (canManage) openItem(menuItemId); };
$('row-target').onclick = () => {
  const x = items.find(item => item.id === menuItemId);
  if (!canManage || !x || isSupply(x)) return;
  $('row-menu').close();
  $('target-title').textContent = x.name + 'の不足基準';
  $('target-store').textContent = $('store-name').textContent;
  $('target-qty').value = x.minimum_quantity ?? '';
  $('target-unit').textContent = x.unit;
  $('target-group').value = x.action_group || 'shopping';
  $('target-note').value = x.shortage_note || '';
  $('target-error').textContent = '';
  $('target-dialog').showModal();
};
$('target-close').onclick = () => $('target-dialog').close();
$('target-dialog').addEventListener('cancel', e => { if ($('target-save').disabled) e.preventDefault(); });
$('target-form').onsubmit = async e => {
  e.preventDefault();
  if ($('target-save').disabled) return;
  const raw = $('target-qty').value;
  const body = { action:'set_stock_target',inventory_item_id:menuItemId,unit:$('target-unit').textContent,
    minimum_quantity:raw === '' ? null : Number(raw),action_group:$('target-group').value,note:$('target-note').value };
  $('target-save').disabled = $('target-close').disabled = true;
  try {
    await api('POST',body);
    $('target-dialog').close();
    await load();
  } catch (err) { $('target-error').textContent = err.message; }
  finally { $('target-save').disabled = $('target-close').disabled = false; }
};

function drawShortages() {
  const chosen = $('shortage-filter').value;
  const groupOf = x => x.supply_flag ? 'shopping' : x.action_group;
  const subset = items.filter(x => chosen === 'all' || groupOf(x) === chosen);
  const needed = subset.filter(x => x.needs_reorder);
  let output = '';
  for (const [key,label] of Object.entries(taskGroups)) {
    const rows = needed.filter(x => groupOf(x) === key);
    if (!rows.length) continue;
    output += '<h3>' + label + ' <small>' + rows.length + '件</small></h3>';
    for (const x of rows) {
      const name = '<b>' + esc(x.name) + '</b>';
      if (x.supply_flag) {
        output += '<div class="buyline"><div class="row">' + name + '<strong class="shortfall">' + levelName(x.supply_flag.level) +
          '</strong></div><button data-report="done" data-id="' + x.id + '">補充済みにする</button></div>';
        continue;
      }
      const unit = esc(x.unit), projected = x.projected_stock_quantity != null;
      const current = projected ? x.projected_stock_quantity : x.stock_quantity;
      const details = [x.shortage_note,x.purchase_location].filter(Boolean).map(esc).join(' ／ ');
      output += '<div class="buyline"><div class="row">' + name + '<strong class="shortfall">あと ' +
        stockAmount(x.shortage_quantity) + unit + '</strong></div><div class="meta">' +
        (projected ? '予測 ' : '帳簿 ') + stockAmount(current) + unit + ' ／ 基準 ' + stockAmount(x.minimum_quantity) + unit +
        (details ? ' ／ ' + details : '') + '</div></div>';
    }
  }
  $('buy').innerHTML = output || '<p class="meta">現在、不足が確認された品目はありません。</p>';
  const regular = subset.filter(x => !isSupply(x));
  const unchecked = regular.filter(x => x.minimum_quantity != null && !x.stock_known && x.projected_stock_quantity == null);
  const unset = regular.filter(x => x.minimum_quantity == null);
  $('target-coverage').textContent = [unchecked.length ? '初回棚卸待ち ' + unchecked.length + '件' : '',
    unset.length ? '基準未設定 ' + unset.length + '件' : ''].filter(Boolean).join(' ／ ');
}
$('shortage-filter').onchange = drawShortages;

function render() {
  const regular = items.filter(x => !isSupply(x));
  const shopping = items.filter(x => x.needs_reorder);
  $('known').textContent = regular.filter(x => x.stock_known).length;
  $('unknown').textContent = regular.filter(x => !x.stock_known).length;
  $('reorder').textContent = $('buy-total').textContent = shopping.length;
  $('buy-toggle').classList.toggle('has-shortages', shopping.length > 0);
  drawShortages();
  if (activeCountId === null) drawSheet();
  else for (const x of regular) refreshCountButton(x.id);
}
document.querySelector('main').addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) {
    const quantityButton = e.target.closest('.sheet-row')?.querySelector('[data-count]');
    if (quantityButton && !quantityButton.disabled) openCount(quantityButton);
    return;
  }
  if (b.dataset.count) return openCount(b);
  if (b.dataset.more) {
    menuItemId = Number(b.dataset.more);
    const item = items.find(x => x.id === menuItemId);
    $('row-title').textContent = item.name;
    $('row-edit').hidden = !canManage;
    $('row-target').hidden = !canManage || isSupply(item);
    $('row-movement').hidden = isSupply(item);
    $('row-menu').showModal();
  }
  if (!b.dataset.report || busy) return;
  const item = items.find(x => x.id === Number(b.dataset.id));
  b.disabled = true;
  try {
    await api('POST', { action: 'supply_flag', inventory_item_id: item.id, level: b.dataset.report, seen: item.supply_flag?.reported_at });
    await load();
  } catch (err) { alert(err.message); } finally { b.disabled = false; }
});

function showHistory(data) {
  const names = new Map(items.map(x => [x.id,x]));
  $('weekly').innerHTML = (data.weekly || []).map(w => {
    const item = names.get(w.item_id);
    return '<div class="historyline"><b>' + esc(item?.name) + '</b>　' + esc(w.week_of) + ' の週<small>' +
      num(w.used) + esc(item?.unit) + ' ÷ ' + num(w.servings) + '杯 ＝ ' + formatRate(w.rate) + esc(item?.unit) + '/杯</small></div>';
  }).join('') || '<p class="meta">確認済みの使用実績が集まると表示します。</p>';
  $('yields').innerHTML = (data.yields || []).map(y => {
    const input = names.get(y.input_item_id), output = names.get(y.output_item_id);
    return '<div class="historyline"><b>' + esc(output?.name) + '</b>　' + esc(y.week_of) + ' の週<small>' +
      num(y.input_qty) + esc(input?.unit) + ' → ' + num(y.output_qty) + esc(output?.unit) + ' ／ 1' +
      esc(input?.unit) + 'あたり ' + formatRate(y.output_qty/y.input_qty) + esc(output?.unit) + '</small></div>';
  }).join('') || '<p class="meta">仕込みで使った束数と、できた容器数を記録すると表示します。</p>';
  $('reviews').innerHTML = (data.reviews || []).map(r => {
    const diff = r.expected == null ? '' : ' ／ 差 ' + (r.actual > r.expected ? '+' : '') + num(r.actual-r.expected) + esc(r.unit);
    return '<div class="historyline"><b>' + esc(names.get(r.inventory_item_id)?.name || '停止品目') + '</b>　' + esc(r.business_date) + ' ' +
      esc(sessionName[r.count_session]) + '<small>' + (r.expected != null ? '予測 ' + num(r.expected) + esc(r.unit) + ' ／ ' : '') +
      '実数 ' + num(r.actual) + esc(r.unit) + diff + (r.learned ? ' ／ 平均に使用' : '') +
      (r.note ? ' ／ ' + esc(r.note) : '') + '</small></div>';
  }).join('') || '<p class="meta">棚卸を保存すると、ここに実数と差が残ります。</p>';
}
async function load() {
  const version = ++stockReadVersion;
  try {
    const data = await api();
    if (version !== stockReadVersion) return;
    items = data.items || [];
    canManage = !!data.can_manage_items;
    $('store-name').textContent = '博多油そば151 · ' + data.store.name;
    $('store-back').href = '/store-command.html?store_id=' + storeId;
    $('prep-link').href = '/prep.html?store_id=' + storeId;
    $('add-item').hidden = $('recipe-link').hidden = !canManage;
    $('recipe-link').href = '/recipe-admin.html?store_id=' + storeId;
    $('projection-note').textContent = '青ネギ・桜えびは、直近28日間の確認済み消費量を対象商品の合計杯数で割って予測します。仕込みは ';
    const link = document.createElement('a');
    link.href = '/prep.html?store_id=' + storeId;
    link.textContent = '仕込み記録';
    $('projection-note').append(link, ' から入力してください。');
    render();
    showHistory(data);
    $('msg').textContent = '';
  } catch (err) { if (version === stockReadVersion) $('msg').textContent = err.message; }
}
function updateEstimate() {
  if (!preview) return;
  const override = $('sales-cups').value;
  let expected = preview.expected;
  if (selected.forecast_basis === 'servings' && preview.can_learn && preview.rate != null && override !== '') expected = preview.book - Number(override)*preview.rate;
  const qty = $('quantity').value;
  $('count-estimate').textContent = expected == null ? (reviewLabels[preview.source] || '') :
    '予測 ' + num(expected) + selected.unit + (qty === '' ? '' : ' ／ 実数との差 ' + num(Number(qty) - expected) + selected.unit);
}
async function refreshPreview(draft = null) {
  const seq = ++previewVersion;
  preview = null;
  $('learning-fields').hidden = true;
  $('use-sample').checked = false;
  $('count-estimate').textContent = '販売数を確認中…';
  try {
    const data = await api('POST', { action: 'count_preview', inventory_item_id: selected.id, session: $('session').value });
    if (seq !== previewVersion) return;
    preview = data.window;
    $('count-meta').textContent = (data.revision ? '今回の棚卸を訂正 ／ ' : '') + (preview.anchor_at ? '前回 ' + new Date(preview.anchor_at).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'}) : '初回の基準在庫') + ' ／ 単位 ' + selected.unit;
    $('learning-fields').hidden = selected.forecast_basis !== 'servings' || !preview.anchor_id;
    $('serving-note').textContent = selected.forecast_note || '';
    $('sales-cups').value = preview.servings ?? '';
    $('use-sample').disabled = !preview.can_learn;
    if (!$('learning-fields').hidden && preview.rate == null) $('count-options').open = true;
    if (draft && !$('learning-fields').hidden) {
      $('sales-cups').value = draft.servings ?? preview.servings ?? '';
      $('use-sample').checked = !!draft.learn && preview.can_learn;
    }
    updateEstimate();
  } catch (err) {
    if (seq === previewVersion) $('count-estimate').textContent = '販売数を取得できませんでした。実在庫は入力できます。';
  }
}
function closeCount(focus = false) {
  if (activeCountId == null) return;
  ++previewVersion;
  preview = null;
  const button = document.querySelector('[data-count="' + activeCountId + '"]');
  activeCountId = null;
  $('editor-home').append($('count-editor'));
  $('editing-line')?.remove();
  button?.closest('tr').classList.remove('editing');
  button?.setAttribute('aria-expanded','false');
  countDirty = false;
  if (focus) button?.focus({preventScroll:true});
}
function openCount(button) {
  const id = Number(button.dataset.count);
  if (activeCountId === id) { finishCount(); return; }
  if (busy || countWrites.get(id)?.sending) return;
  selected = items.find(x => x.id === id);
  if (!selected) return;
  activeCountId = id;
  const draft = countWrites.get(id)?.body;
  if (draft) $('session').value = draft.session;
  const row = button.closest('tr');
  row.classList.add('editing');
  button.setAttribute('aria-expanded','true');
  const editorRow = document.createElement('tr');
  editorRow.id = 'editing-line';
  editorRow.className = 'editor-row';
  const cell = editorRow.insertCell();
  cell.colSpan = 4;
  row.after(editorRow);
  cell.append($('count-editor'));
  const initial = draft?.quantity ?? selected.projected_stock_quantity ?? (selected.stock_known ? selected.stock_quantity : null);
  $('quantity').value = initial == null || initial < 0 ? '' : String(Number(Number(initial).toFixed(2)));
  $('quantity').setAttribute('aria-label', selected.name + 'の実在庫');
  $('count-unit').textContent = selected.unit;
  $('count-note').value = draft?.note || '';
  $('count-meta').textContent = '';
  $('count-error').textContent = countWrites.get(id)?.error || '';
  $('count-options').open = false;
  $('options-label').textContent = selected.forecast_basis === 'servings' ? '販売杯数・平均への反映・メモ' : 'メモ・詳細';
  $('quantity').focus({preventScroll:true});
  $('quantity').select();
  refreshPreview(draft);
}

// Retain submitted, unacknowledged counts across reloads in this tab and store.
// Never share one staff member's drafts with another signed-in account.
function countStorageKey() {
  try {
    const payload = token().split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
    const user = JSON.parse(atob(payload)).sub;
    return typeof user === 'string' && user ? 'inventory-counts:' + user + ':' + storeId : null;
  } catch { return null; }
}
const draftKey = countStorageKey();
function persistCountWrites() {
  if (!draftKey) return;
  try {
    const drafts = [...countWrites.values()].map(({body,name,unit}) => ({body,name,unit}));
    if (drafts.length) sessionStorage.setItem(draftKey, JSON.stringify(drafts));
    else sessionStorage.removeItem(draftKey);
  } catch { /* The editor and in-memory retry still work when storage is unavailable. */ }
}
function showCountStatus() {
  const failed = [...countWrites.values()].filter(entry => entry.error);
  const saving = countWrites.size - failed.length;
  $('count-status').textContent = saving ? saving + '件 保存中…' : lastCountMessage;
  for (const entry of failed) {
    const row = document.createElement('div');
    row.className = 'count-failure';
    const text = document.createElement('span');
    text.textContent = entry.name + ' ' + num(entry.body.quantity) + entry.unit + ' 未保存　' + entry.error;
    const retry = document.createElement('button');
    retry.textContent = '再試行';
    retry.dataset.retryCount = entry.body.inventory_item_id;
    row.append(text,retry);
    $('count-status').append(row);
  }
}
function refreshCountButton(id) {
  const old = document.querySelector('[data-count="' + id + '"]');
  const item = items.find(x => x.id === id);
  if (!old || !item || activeCountId === id) return;
  old.closest('tr').classList.toggle('just-saved',checkedItems.has(id) && !countWrites.has(id));
  old.outerHTML = stockButton(item);
}
async function waitForItemCount(id) {
  const entry = countWrites.get(Number(id));
  if (!entry) return;
  await entry.sending;
  if (countWrites.has(Number(id))) throw Error('先に棚卸の未保存分を再試行してください。');
}
function sendCount(entry) {
  if (entry.sending) return entry.sending;
  const id = entry.body.inventory_item_id;
  entry.error = '';
  entry.sending = (async () => {
    try {
      const result = await api('POST',entry.body);
      const actual = result.count.quantity;
      countWrites.delete(id);
      checkedItems.add(id);
      lastCountMessage = entry.name + '　' + num(actual) + entry.unit + ' を保存しました';
      const item = items.find(x => x.id === id);
      if (item) Object.assign(item, { stock_known:true, stock_quantity:actual, projected_stock_quantity:null });
      ++stockReadVersion;
      // Refresh recommendations and history without replacing an editor that is now open.
      void load();
    } catch (err) {
      entry.error = err.message || '通信を確認してください';
    } finally {
      entry.sending = null;
      persistCountWrites();
      showCountStatus();
      refreshCountButton(id);
    }
  })();
  persistCountWrites();
  showCountStatus();
  refreshCountButton(id);
  return entry.sending;
}
function validateCount() {
  const field = $('quantity'), cups = $('sales-cups');
  const invalidQty = field.validity.badInput || (field.value !== '' && !field.validity.valid);
  const invalidCups = !$('learning-fields').hidden && !cups.validity.valid;
  if (!invalidQty && !invalidCups) return true;
  $('count-error').textContent = invalidQty ? '実在庫は0以上の数値で入力してください。' : '販売杯数は0以上の整数で入力してください。';
  (invalidQty ? field : cups).focus();
  return false;
}
function finishCount() {
  if (activeCountId == null) return true;
  if (!validateCount()) return false;
  const previous = countWrites.get(activeCountId);
  const previousSession = previous?.body.session === $('session').value ? previous.body : null;
  if (!countDirty || $('quantity').value === '') {
    closeCount();
    return true;
  }
  const cups = $('sales-cups').value;
  const body = {
    action:'count', inventory_item_id:activeCountId, quantity:Number($('quantity').value),
    business_date: previous?.body.business_date ?? new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tokyo'}).format(new Date()),
    session:$('session').value, note:$('count-note').value,
    servings: !preview ? (previousSession?.servings ?? null) :
      $('learning-fields').hidden || cups === '' || Number(cups)===Number(preview.servings) ? null : Number(cups),
    learn: !preview ? (previousSession?.learn ?? false) : !$('learning-fields').hidden && $('use-sample').checked,
  };
  const sameRequest = previous && Object.keys(body).every(key => body[key] === previous.body[key]);
  body.request_id = sameRequest ? previous.body.request_id : crypto.randomUUID();
  const entry = { body, name:selected.name, unit:selected.unit };
  countWrites.set(activeCountId, entry);
  closeCount();
  void sendCount(entry);
  return true;
}

$('count-editor').addEventListener('input', () => {
  countDirty = true;
  $('count-error').textContent = '';
});
$('quantity').oninput = $('sales-cups').oninput = updateEstimate;
$('session').onchange = () => { countDirty = true; refreshPreview(); };
$('count-editor').addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.matches('input:not([type=checkbox])') && !e.isComposing) {
    e.preventDefault();
    finishCount();
  }
});

// Commit at the action boundary, before another row changes selected or a filter redraws it.
// Let the original tap open and focus the new field synchronously on iOS.
document.addEventListener('click', e => {
  const target = e.target;
  const tappedRow = target.closest('.sheet-row');
  if (target.closest('#count-editor') || (tappedRow?.classList.contains('editing') && !target.closest('[data-more]'))) return;
  if (!finishCount()) {
    e.preventDefault();
    e.stopImmediatePropagation();
    return;
  }
  const retry = target.closest('[data-retry-count]');
  if (retry) {
    const entry = countWrites.get(Number(retry.dataset.retryCount));
    if (entry) void sendCount(entry);
  }
  const link = target.closest('a[href]');
  if (link && countWrites.size && !e.metaKey && !e.ctrlKey && !e.shiftKey && link.target !== '_blank') {
    e.preventDefault();
    const href = link.href;
    Promise.all([...countWrites.values()].map(entry => entry.sending)).then(() => {
      if (!countWrites.size) location.assign(href);
      else $('count-status').scrollIntoView({block:'nearest'});
    });
  }
},true);

// A touch can blur the input before its click. Keep the rows stationary until that click.
let pointerGesture = false, blurTimer;
document.addEventListener('pointerdown', () => { pointerGesture = true; clearTimeout(blurTimer); },true);
for (const type of ['pointerup','pointercancel']) {
  document.addEventListener(type, () => setTimeout(() => { pointerGesture = false; },0),true);
}
$('count-editor').addEventListener('focusout', e => {
  if (pointerGesture || $('count-editor').contains(e.relatedTarget)) return;
  const id = activeCountId;
  blurTimer = setTimeout(() => {
    if (id != null && activeCountId === id && !$('count-editor').contains(document.activeElement)) finishCount();
  },0);
});
function finishOnExit() {
  if (countDirty && activeCountId != null) finishCount();
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') finishOnExit();
});
window.addEventListener('pagehide', finishOnExit);
if (draftKey) {
  try {
    const drafts = JSON.parse(sessionStorage.getItem(draftKey) || '[]');
    for (const entry of drafts) {
      if (entry.body?.action === 'count' && Number.isSafeInteger(entry.body.inventory_item_id) && entry.body.request_id) {
        countWrites.set(entry.body.inventory_item_id,{ ...entry,error:'保存結果を確認するには再試行してください。' });
      }
    }
    showCountStatus();
  } catch { /* There is no recoverable draft for this session. */ }
}
