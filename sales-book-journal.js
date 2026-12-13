(() => {
  const $ = id => document.getElementById(id);
  let request = 0;
  async function loadBook() {
    const id = ++request, store = $('store').value, month = $('month').value;
    const section = $('book-journal'), body = $('book-journal-lines');
    section.hidden = true;
    if (!/^\d{4}-\d{2}$/.test(month)) return;
    $('journal-month-grid').href = $('history-sales').href = '/sales-report.html?'+new URLSearchParams({store_id:store,month,view:'grid'});
    const [year,m] = month.split('-').map(Number);
    const last = new Date(Date.UTC(year,m,0)).getUTCDate();
    try {
      const data = await window.MachiPeriodSales.rpc('read_sales_book_journal',{p_store:Number(store),p_from:month+'-01',p_to:month+'-'+last});
      if (id !== request) return;
      section.hidden = false;
      $('book-journal-status').textContent = '売上仕訳　下書き '+data.drafts+'件 ／ 確定 '+data.posted+'件';
      body.replaceChildren();
      for (const item of data.lines) {
        const tr = document.createElement('tr');
        for (const text of [item.status==='draft'?'下書き':'確定',item.name,
             Number(item.debit).toLocaleString('ja-JP')+'円',Number(item.credit).toLocaleString('ja-JP')+'円']) {
          const td = document.createElement('td'); td.textContent = text; tr.append(td);
        }
        body.append(tr);
      }
    } catch(error) {
      if (id === request) {
        section.hidden = false;
        $('book-journal-status').textContent = error.message;
        body.replaceChildren();
      }
    }
  }
  $('refresh').addEventListener('click',loadBook);
  $('store').addEventListener('change',loadBook);
  $('month').addEventListener('change',loadBook);
  loadBook();
})();
