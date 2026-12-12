const reviewLabels = {
  no_count: '最初の棚卸で基準を記録',
  missing_recipe: '使用量または商品レシピの登録待ち',
  usage_recorded: '使用の記録あり。実数で確認',
  calibrating: '販売杯数と実数を記録して平均を算出',
  manual_sales: '対象商品の販売杯数を入力',
};
let preview, previewVersion = 0, reviewRequest;
const formatRate = value => Number(value).toLocaleString('ja-JP', { maximumSignificantDigits: 4 });
const isSupply = item => item.check_frequency === 'as_needed';
const levelName = level => level === 'out' ? 'なくなった' : '残り少ない';
const sessionName = { opening: '営業前', midday: '昼営業後', night: '閉店時' };

function forecastText(item) {
  if (isSupply(item)) return item.supply_flag ? '買い出しに追加済み' : '少なくなったら報告';
  if (item.projected_stock_quantity != null) return '予測残量 ' + num(item.projected_stock_quantity) + item.unit;
  return reviewLabels[item.forecast_source] || '実数で確認';
}

function render() {
  const regular = items.filter(x => !isSupply(x));
  const shopping = items.filter(x => x.needs_reorder);
  const visible = filter === 'supply' ? items.filter(isSupply) : filter === 'reorder' ? shopping :
    regular.filter(x => filter === 'all' || (filter === 'unknown' ? !x.stock_known : x.stock_known));
  $('known').textContent = regular.filter(x => x.stock_known).length;
  $('unknown').textContent = regular.filter(x => !x.stock_known).length;
  $('reorder').textContent = shopping.length;
  $('buy').innerHTML = shopping.map(x => {
    if (x.supply_flag) return '<div class="buyline"><div class="row"><b>' + esc(x.name) + '</b><span>' + levelName(x.supply_flag.level) +
      '</span></div><button class="edit" data-report="done" data-id="' + x.id + '">補充済みにする</button></div>';
    return '<div class="buyline"><b>' + esc(x.name) + '</b>　' + (x.suggested_purchase_quantity > 0 ? num(x.suggested_purchase_quantity) + esc(x.unit) : '数量を確認') +
      '<div class="meta">' + esc(forecastText(x)) + (x.purchase_location ? ' ／ ' + esc(x.purchase_location) : '') + '</div></div>';
  }).join('') || '<p class="meta">買い出し・発注候補はありません</p>';
  let group = '';
  $('all').innerHTML = visible.map(x => {
    const heading = group === x.inventory_group ? '' : '<h2>' + esc(x.inventory_group) + '</h2>';
    group = x.inventory_group;
    const actions = isSupply(x) ? ['low', 'out'].map(level =>
      '<button class="edit" data-report="' + level + '" data-id="' + x.id + '">' + levelName(level) + '</button>').join('') :
      '<button class="count" data-count="' + x.id + '">棚卸入力</button><button class="edit" data-movement="' + x.id + '">補充・廃棄</button>';
    const stock = isSupply(x) ? (x.supply_flag ? levelName(x.supply_flag.level) : '') :
      (x.stock_known ? '帳簿 ' + num(x.stock_quantity) + esc(x.unit) : '未棚卸');
    return heading + '<article class="card"><div class="row"><b>' + esc(x.name) + '</b><strong>' + stock +
      '</strong></div><p class="meta">' + esc(forecastText(x)) + '</p>' + actions +
      (canManage ? '<button class="edit" data-edit="' + x.id + '">設定変更</button>' : '') + '</article>';
  }).join('') || '<p>該当する品目はありません</p>';
}
document.querySelector('main').addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.count) openCount(Number(b.dataset.count));
  if (b.dataset.edit) openItem(Number(b.dataset.edit));
  if (b.dataset.movement) openMovement(Number(b.dataset.movement));
  if (!b.dataset.report) return;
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
  try {
    const data = await api();
    items = data.items || [];
    canManage = !!data.can_manage_items;
    $('store-name').textContent = '博多油そば151 · ' + data.store.name;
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
  } catch (err) { $('msg').textContent = err.message; }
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
async function refreshPreview() {
  const seq = ++previewVersion;
  preview = null;
  $('save-count').disabled = true;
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
    $('save-count').disabled = false;
    updateEstimate();
  } catch (err) {
    if (seq === previewVersion) $('count-estimate').textContent = err.message + '　開き直して再試行してください。';
  }
}
function openCount(id) {
  selected = items.find(x => x.id === id);
  if (!selected) return;
  reviewRequest = crypto.randomUUID();
  $('count-title').textContent = selected.name;
  $('quantity').value = $('count-note').value = '';
  $('count-meta').textContent = '';
  $('count-modal').classList.add('open');
  refreshPreview();
}
$('quantity').oninput = $('sales-cups').oninput = updateEstimate;
$('session').onchange = refreshPreview;
async function saveCount() {
  if (!preview || busy) return;
  const qty = $('quantity').value;
  const cups = $('sales-cups').value;
  if (qty === '' || !Number.isFinite(Number(qty)) || Number(qty)<0) return alert('実在庫を0以上で入力してください');
  if (!$('learning-fields').hidden && cups !== '' && (!Number.isSafeInteger(Number(cups)) || Number(cups)<0)) return alert('販売杯数は0以上の整数で入力してください');
  if (!confirm(selected.name + ' の実在庫を ' + num(qty) + selected.unit + ' で記録しますか？')) return;
  busy = $('save-count').disabled = true;
  try {
    await api('POST', { action:'count', inventory_item_id:selected.id, request_id:reviewRequest, quantity:Number(qty), session:$('session').value,
      servings: $('learning-fields').hidden || cups === '' || Number(cups)===Number(preview.servings) ? null : Number(cups),
      learn: !$('learning-fields').hidden && $('use-sample').checked, note: $('count-note').value });
    $('count-modal').classList.remove('open');
    await load();
  } catch (err) { alert(err.message); } finally { busy = $('save-count').disabled = false; }
}
