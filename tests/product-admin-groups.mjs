import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

const source = await readFile(new URL('../product-admin-groups.js', import.meta.url), 'utf8');
const groupProducts = runInNewContext(source + '\ngroupAdminProducts;');
const categories = ['油そば','セット・ご飯','アルコール','ソフトドリンク'].map((name, id) => ({id, name}));
const rows = [
  ['えび塩油そば', 0], ['E チャーシュー丼餃子セット', 1], ['生ビール', 2], ['コーラ', 3],
  ['チャーシュー博多油そば', 0], ['A ごはんセット', 1], ['角ハイボール', 2], ['ごはん', 1],
  ['C 水餃子セット', 1], ['博多油そば', 0], ['チャーシュー丼 小', 1], ['ウーロン茶', 3],
  ['D チャーシュー丼セット', 1], ['B ごはん水餃子セット', 1], ['新商品', 99],
].map(([name, category_id], id) => ({id, name, category_id, sort_order:id, customer_visible:name !== 'ごはん', base_price:name === 'ごはん' ? 0 : 300}));
const sections = groupProducts(categories, rows);
assert.deepEqual(Array.from(sections, group => group.name), ['博多油そば系','えび塩油そば系','セット','ご飯もの','アルコール','ソフトドリンク','その他']);
const names = index => Array.from(sections[index].products, product => product.name);
assert.deepEqual(names(0), ['博多油そば','チャーシュー博多油そば']);
assert.deepEqual(names(2).map(name => name[0]), ['A','B','C','D','E']);
assert.deepEqual(names(3), ['チャーシュー丼 小']);
assert.deepEqual(names(4), ['生ビール','角ハイボール']);
assert.deepEqual(names(5), ['コーラ','ウーロン茶']);
assert.equal(new Set(sections.flatMap(group => group.products)).size, rows.length - 1);
const publicFreeItem = {id:30, category_id:3, name:'サービスドリンク', base_price:0, customer_visible:true};
assert.equal(groupProducts(categories, [publicFreeItem])[0].products[0], publicFreeItem);
console.log('Product admin menu groups passed.');
