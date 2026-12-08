/* Visual enhancement only: order transitions still use kitchen-api. */
(() => {
  const storeName = STORE_CODE === 'shirakibaru' ? '白木原店' : '長浜店';
  document.querySelector('.head h1').textContent = storeName + ' 厨房';
  document.title = storeName + ' 厨房｜MACHI ORDER';
  if (STORE_CODE === 'shirakibaru') {
    document.querySelector('link[rel="manifest"]').href = '/kitchen-shirakibaru.webmanifest';
    document.querySelector('.mo-appnav a.active').href = '/kitchen.html?store=shirakibaru';
    const cashierLink = document.querySelector('.mo-appnav a[href="/cashier.html"]');
    if (cashierLink) cashierLink.href = '/cashier.html?store=shirakibaru';
    const homeLink = document.querySelector('.mo-appnav a[href="/store-command.html"]');
    if (homeLink) { homeLink.href = '/kitchen-apps.html'; homeLink.textContent = '店舗選択'; }
    for (const href of ['/today.html', '/staff.html']) {
      const link = document.querySelector(`.mo-appnav a[href="${href}"]`);
      if (link) link.hidden = true; // These pages are currently Nagahama-specific.
    }
    const test = document.querySelector('.test-actions a[href="/takeout.html"]');
    if (test) test.remove(); // Do not send a Shirakibaru test to Nagahama.
  }
  const summary = document.createElement('div');
  summary.className = 'kitchen-summary';
  summary.setAttribute('aria-live', 'polite');
  document.querySelector('.wrap').prepend(summary);
  const historyButton = document.createElement('button');
  historyButton.type = 'button';
  historyButton.className = 'device-test';
  historyButton.textContent = '過去の未整理注文を確認';
  historyButton.style.margin = '0 0 14px';
  summary.after(historyButton);
  let showingHistory = false;
  historyButton.addEventListener('click', async () => {
    showingHistory = !showingHistory;
    historyButton.textContent = showingHistory ? '今日の注文へ戻る' : '過去の未整理注文を確認';
    first = true;
    orders = [];
    await load();
  });
  const originalLoad = load;
  load = async function () {
    // The existing loader uses BASE for authenticated polling.
    const currentBase = BASE;
    if (!showingHistory) return originalLoad();
    const t = await token();
    if (!t) return originalLoad();
    try {
      const response = await fetch(currentBase + '&scope=history', { headers: { Authorization: 'Bearer ' + t } });
      const result = await response.json();
      if (response.status === 401) { clearSession(); location.replace(LOGIN_URL); return; }
      if (!response.ok) throw Error(result.error || '履歴を取得できません');
      orders = result.orders || [];
      sync.textContent = '過去の未整理注文（閲覧のみ）';
      render();
    } catch (error) {
      sync.textContent = '再接続中';
      app.innerHTML = '<div class="error">' + esc(error.message) + '</div>';
    }
  };
  const oldRender = render;
  render = function () {
    oldRender();
    const newly = orders.filter(o => o.status === 'new').length;
    const cooking = orders.filter(o => o.status === 'cooking').length;
    summary.innerHTML = `<strong>${storeName}・対応中</strong><span class="summary-chip ${newly ? 'alert' : ''}">● 新規 ${newly}件</span><span class="summary-chip ${cooking ? 'warn' : ''}">● 調理中 ${cooking}件</span><span class="summary-note">提供後と会計は会計画面で確認</span>`;
    if (showingHistory) {
      summary.innerHTML = '<strong>過去の未整理注文・閲覧のみ</strong><span class="summary-note">古い注文を今から調理・提供しないでください。記録は保存されています。</span>';
      document.querySelectorAll('.card .act').forEach(button => button.remove());
    }
    const visible = orders.filter(o => filter === 'all' || o.status === filter);
    document.querySelectorAll('.card').forEach((card, index) => {
      const order = visible[index];
      if (!order) return;
      card.classList.add(order.status);
      const ageNode = card.querySelector('.age');
      if (ageNode) ageNode.setAttribute('aria-label', '注文から ' + age(order.ordered_at));
      (order.order_items || []).forEach((item, itemIndex) => {
        const line = card.querySelectorAll('.item')[itemIndex];
        if (!line) return;
        const options = (item.order_item_options || []).map(option => String(option.option_name_snapshot || ''));
        const omissions = options.filter(name => /抜き$/.test(name));
        if (omissions.length) {
          card.classList.add('has-omission');
          const banner = document.createElement('div');
          banner.className = 'omission-banner';
          banner.textContent = `⚠ 入れない：${omissions.join('・')}（${item.product_name_snapshot} ×${item.quantity}）`;
          line.prepend(banner);
        }
        if (options.length) {
          const originalOptions = line.querySelector('.opts');
          if (originalOptions) originalOptions.remove();
          const additions = options.filter(name => !/抜き$/.test(name));
          if (additions.length) {
            const extra = document.createElement('div');
            extra.className = 'addition-options';
            extra.textContent = '変更・追加：' + additions.join('・');
            line.querySelector('.iname')?.after(extra);
          }
        }
      });
      if (!showingHistory && order.status === 'new' && card.classList.contains('has-omission')) {
        const action = card.querySelector('.act');
        action?.addEventListener('click', event => {
          const warnings = (order.order_items || []).flatMap(item =>
            (item.order_item_options || [])
              .map(option => String(option.option_name_snapshot || ''))
              .filter(name => /抜き$/.test(name))
              .map(name => `${item.product_name_snapshot} ×${item.quantity}：${name}`));
          if (!confirm('抜き指定を確認しましたか？\n\n' + warnings.join('\n') + '\n\n確認後に調理を開始してください。')) {
            event.preventDefault();
            event.stopImmediatePropagation();
          }
        }, { capture: true });
      }
    });
  };
  render();
})();
