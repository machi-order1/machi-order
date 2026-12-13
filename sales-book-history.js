(() => {
  'use strict';
  const yen = value => Number(value).toLocaleString('ja-JP') + '円';
  const sum = (list, get) => {
    const recorded = list.map(get).filter(value => value != null);
    return recorded.length ? recorded.reduce((amount, value) => amount + Number(value), 0) : null;
  };
  const amount = value => value == null ? '記録なし' : yen(value);
  const node = (type, value) => {
    const el = document.createElement(type);
    if (value != null) el.textContent = value;
    return el;
  };
  const row = (table, cells, tag = 'td') => {
    const tr = node('tr');
    for (const value of cells) tr.append(node(tag, value));
    table.append(tr);
  };
  function tableAt(parent, headings) {
    const wrap = node('div'), table = node('table');
    wrap.style.overflowX = 'auto';
    table.className = 'days months';
    table.style.width = '100%';
    row(table, headings, 'th');
    wrap.append(table);
    parent.append(wrap);
    return table;
  }
  function grouped(list, key) {
    const result = new Map();
    for (const item of list) {
      const name = key(item);
      if (!result.has(name)) result.set(name, []);
      result.get(name).push(item);
    }
    return result;
  }
  function cashSummary(list) {
    const labels = {cash:'現金',paypay:'PayPay',cashless:'キャッシュレス',uber:'Uber Eats',rocket:'Rocket Now',menu:'Menu',other:'その他',other_uber:'その他（Uber）'};
    const totals = new Map();
    for (const item of list.filter(r => !r.pending)) {
      for (const slot of Object.values(item.slots || {})) {
        for (const [key,value] of Object.entries(slot)) {
          if (Object.hasOwn(labels,key)) totals.set(key,(totals.get(key) || 0)+Number(value));
        }
      }
    }
    return Object.entries(labels).filter(([k]) => totals.has(k)).map(([k,label]) => label+' '+yen(totals.get(k))).join(' ／ ');
  }
  function show(parent, records, {annual = false, combined = null} = {}) {
    parent.replaceChildren();
    parent.hidden = !records.length;
    if (!records.length) return;
    const sales = sum(records, r => r.sales);
    if (combined != null) parent.append(node('h2','移行分・日計表の売上合計　'+combined));
    parent.append(node(annual ? 'h2' : 'h3',annual ? '売上表から移した損益の下書き' : '移行した売上表'));
    parent.append(node('p','売上 '+amount(sales)+' ／ 仕入を含む記載支出 '+amount(sum(records,r=>r.cost))));
    for (const r of records.filter(r=>r.pending)) {
      parent.append(node('p',r.day+' 要確認　日合計 '+amount(r.reported)+' ／ 内訳合計 '+amount(r.breakdown)+'（集計保留）'));
    }
    const detail = node('details');
    detail.open = annual || records.length === 1;
    detail.append(node('summary',annual ? '月別の売上・支出' : '日ごとの売上・支出'));
    const table = tableAt(detail,[annual?'月':'営業日','売上','客数（記録分）','記載支出']);
    for (const [key,items] of grouped(records,r=>annual?r.day.slice(0,7):r.day)) {
      const guests = sum(items,r=>r.guests);
      row(table,[key,amount(sum(items,r=>r.sales))+(items.some(r=>r.pending)?' ※保留あり':''),guests==null?'—':guests+'人',amount(sum(items,r=>r.cost))]);
    }
    parent.append(detail);
    const breakdown = node('details');
    breakdown.append(node('summary','決済・支出の内訳'));
    const cash = cashSummary(records);
    if (cash) breakdown.append(node('p',cash));
    const categories = new Map();
    for (const r of records) {
      for (const [key,value] of Object.entries(r.costs)) categories.set(key,(categories.get(key)||0)+Number(value));
    }
    for (const [category,value] of categories) breakdown.append(node('p',category+'　'+yen(value)));
    parent.append(breakdown);
    if (!annual && records.length === 1) {
      const names = {lunch:'昼',dinner:'夜',day:'時間帯未区分'};
      for (const [slot,values] of Object.entries(records[0].slots)) {
        const description = cashSummary([{slots:{[slot]:values}}]);
        const parts = [description, values.takeout==null?'':'うちテイクアウト '+yen(values.takeout), values.guests==null?'':values.guests+'人'].filter(Boolean);
        if (parts.length) parent.append(node('p',names[slot]+'　'+parts.join(' ／ ')));
      }
    }
    const lastDay = records[records.length-1].day;
    const ledger = node('a','売上仕訳の借方・貸方を見る →');
    ledger.href='/journal-sources.html?'+new URLSearchParams({store_id:document.getElementById('store').value, month:lastDay.slice(0,7)});
    parent.append(ledger);
    if (annual) {
      const statements=node('details');
      statements.append(node('summary','損益計算書・貸借対照表の準備状況'));
      const pl=tableAt(statements,['損益計算書の項目','売上表で確認できる額']);
      row(pl,['売上高（保留分を除く）',amount(sales)]);
      row(pl,['仕入高（記載分）',amount(categories.get('仕入れ'))]);
      for (const [key,value] of categories) {
        if (key!=='仕入れ') row(pl,[key+'（原表の区分）',amount(value)]);
      }
      row(pl,['売上原価・当期利益','棚卸・経費等の照合待ち']);
      statements.append(node('h3','貸借対照表'));
      statements.append(node('p','期首・期末残高は未確定です。手元の現金と預金、PayPay・配達の未入金、在庫、設備、未払金・借入金を帳簿と照合します。'));
      parent.append(statements);
    }
  }
  async function read(store, from, to) {
    return window.MachiPeriodSales.rpc('read_sales_book',{p_store:Number(store),p_from:from,p_to:to});
  }
  window.MachiSalesBook = {read,show,sum};
})();
