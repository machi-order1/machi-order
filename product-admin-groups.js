// The management list uses the same catalogue as the order menu, with sections for the staff's workflow.
function groupAdminProducts(categories, products) {
  const categoryNames = new Map(categories.map(category => [Number(category.id), category.name]));
  const sectionOrder = ['博多油そば系', 'えび塩油そば系', '油そば（その他）', 'セット', 'ご飯もの', '単品・おつまみ', 'アルコール', 'ソフトドリンク'];
  const sections = new Map();
  for (const product of products) {
    // Unpriced, non-menu entries can be ingredients of a set (e.g. its serving of rice).
    if (product.customer_visible === false && product.base_price === 0) continue;
    const category = categoryNames.get(Number(product.category_id)) || 'その他';
    const name = product.name.normalize('NFKC').trim();
    let section = category, rank = 0;
    if (category === '油そば') {
      section = name.includes('えび塩') ? 'えび塩油そば系' : name.includes('博多') ? '博多油そば系' : '油そば（その他）';
      if (name.startsWith('チャーシュー')) rank = 1;
      else if (name.startsWith('全部2倍盛り')) rank = 2;
      else if (name.includes('ローストビーフ')) rank = 3;
    } else if (category === 'セット・ご飯') {
      const letter = name.match(/^([A-Z]).*セット$/i);
      section = name.endsWith('セット') ? 'セット' : 'ご飯もの';
      if (section === 'セット') rank = letter ? letter[1].toUpperCase().charCodeAt(0) : 1000;
    }
    if (!sections.has(section)) sections.set(section, []);
    sections.get(section).push({product, rank});
  }
  const index = name => sectionOrder.includes(name) ? sectionOrder.indexOf(name) : sectionOrder.length;
  return [...sections].sort(([a], [b]) => index(a) - index(b) || a.localeCompare(b, 'ja')).map(([name, entries]) => ({
    name,
    products: entries.sort((a, b) => a.rank - b.rank || a.product.sort_order - b.product.sort_order || a.product.id - b.product.id).map(entry => entry.product),
  }));
}
