// Run with: node --test test_chipsme.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = {}; vm.createContext(ctx);
vm.runInContext(readFileSync(new URL('./public/chipsme.js', import.meta.url), 'utf8'), ctx);
const CM = ctx.CM;
const plain = (x) => JSON.parse(JSON.stringify(x));
const e = (entry_type, o = {}) => ({ entry_type, product_key: '', quantity: 0, amount: 0, paid: 0,
  unit_profit: 0, contact_id: '', date: '2026-11-10', import_id: '', ...o });

const rows = [
  e('opening_stock', { product_key: 'mini', quantity: 100 }),
  e('opening_cash', { amount: 5000 }),
  e('restock', { product_key: 'mini', quantity: 10 }),
  e('sale', { product_key: 'mini', quantity: 4.8, amount: 9600, paid: 1000, unit_profit: 200, contact_id: 'a' }),
  e('payment', { amount: 3000, contact_id: 'a' }),
  e('loss', { product_key: 'mini', quantity: 1, amount: 2000 }),
  e('expense', { amount: 500 }),
  e('capital_in', { amount: 700 }),
  e('opening_debt', { amount: 800, contact_id: 'b' }),
  e('payment', { amount: 1000, contact_id: 'b' }),
  e('sale', { product_key: 'mini', quantity: 10, amount: 20000, paid: 20000, unit_profit: 150,
              contact_id: 'a', date: '2025-03-03', import_id: 'imp-1' }),
];

test('stock ignores imported sales', () => assert.equal(CM.stock(rows, 'mini'), 104.2));
test('balances: partial payment, opening debt, credit', () =>
  assert.deepEqual(plain(CM.balances(rows)), { a: 5600, b: -200 }));
test('cash ignores imported sales', () => assert.equal(CM.cash(rows), 5000 + 700 + 3000 + 1000 + 1000 - 500));
test('profit by period includes imported sales and subtracts losses', () => {
  assert.deepEqual(plain(CM.profit(rows, '2026-11-01', '2026-11-30')), { profit: 960 - 2000, losses: 2000 });
  assert.deepEqual(plain(CM.profit(rows, '2025-03-01', '2025-03-31')), { profit: 1500, losses: 0 });
});
test('stock value, owed and capital', () => {
  const products = CM.withDefaults([]);
  assert.equal(CM.stockValue(products, rows), 187560);   // 104.2 packets at price minus profit
  assert.equal(CM.totalOwed(rows), 5400);
  assert.equal(CM.capital(products, rows), 187560 + 10200 + 5400);
});
test('each sale adds its profit to capital, paid or not; payments and restocks do not', () => {
  const products = CM.withDefaults([]);
  const start = [e('opening_stock', { product_key: 'mini', quantity: 40 }), e('opening_cash', { amount: 1000 })];
  const base = CM.capital(products, start);
  const sale = (paid) => e('sale', { product_key: 'mini', quantity: 5, amount: 10000, paid, unit_profit: 200, contact_id: 'a' });
  assert.equal(CM.capital(products, [...start, sale(10000)]), base + 1000);
  assert.equal(CM.capital(products, [...start, sale(0)]), base + 1000);
  assert.equal(CM.capital(products, [...start, sale(0), e('payment', { amount: 4000, contact_id: 'a' })]), base + 1000);
  const made = [e('expense', { amount: 18000 }), e('restock', { product_key: 'mini', quantity: 10 })];
  assert.equal(CM.capital(products, [...start, ...made]), base);
});
test('a profit above the price never gives stock a negative value', () => {
  const products = [{ product_key: 'x', price: 100, unit_profit: 150 }];
  assert.equal(CM.stockValue(products, [e('opening_stock', { product_key: 'x', quantity: 2 })]), 0);
});
test('negative stock adds no value', () =>
  assert.equal(CM.stockValue(CM.withDefaults([]), [e('loss', { product_key: 'max', quantity: 3 })]), 0));
test('contact stats include imported purchases', () =>
  assert.deepEqual(plain(CM.contactStats(rows, 'a')), { packets: 14.8, spent: 29600, balance: 5600 }));
test('defaults fill missing products and keep edits', () => {
  const p = CM.withDefaults([{ product_key: 'mini', name: 'Mini', price: 2500, unit_profit: 200, low_stock: 5 }]);
  assert.deepEqual(plain(p.map(x => [x.product_key, x.price])),
    [['mini', 2500], ['max', 2000], ['peanut', 2000], ['mata', 2000]]);
});
test('low stock only for products that have stock records', () => {
  const low = CM.lowStock(CM.withDefaults([]), [e('opening_stock', { product_key: 'max', quantity: 20 })]);
  assert.deepEqual(plain(low.map(x => [x.product.product_key, x.qty])), [['max', 20]]);
});

test('money text: thousands separators are not decimals', () => {
  for (const [text, n] of [['10,000', 10000], ['2.000', 2000], ['250 300', 250300], ['1,234.50', 1234.5],
                           ['1.234,50', 1234.5], ['500', 500], ['2,5', 2.5], ['0', 0]]) {
    assert.equal(CM.parseMoney(text), n, text);
  }
  for (const text of ['', 'abc', '1,2,3', '-5']) assert.ok(!(CM.parseMoney(text) >= 0), text);
});
test('packet text: comma is a decimal mark', () => {
  assert.equal(CM.parseQty('4,8'), 4.8); assert.equal(CM.parseQty('1,000'), 1); assert.ok(Number.isNaN(CM.parseQty('')));
});
test('only the newest opening figure counts, even if two devices set one', () => {
  const list = [
    e('opening_cash', { offline_id: 'e-aaaaaaaa-1', amount: 100000 }),
    e('opening_cash', { offline_id: 'e-bbbbbbbb-1', amount: 90000 }),
    e('opening_stock', { offline_id: 'e-aaaaaaaa-2', product_key: 'mini', quantity: 50 }),
    e('opening_stock', { offline_id: 'e-cccccccc-2', product_key: 'mini', quantity: 40 }),
    e('opening_stock', { offline_id: 'e-aaaaaaaa-3', product_key: 'max', quantity: 7 }),
  ];
  assert.equal(CM.cash(list), 90000); assert.equal(CM.stock(list, 'mini'), 40); assert.equal(CM.stock(list, 'max'), 7);
});

// ── History import ──
const file = { version: 1, total_owed: 700, skipped: 0,
  contacts: [{ key: 'ana', name: 'Ana', kind: 'customer' }, { key: 'anna', name: 'Anna <b>', kind: 'customer' }],
  sales: [{ contact_key: 'anna', product_key: 'mini', quantity: 2, amount: 4000, unit_profit: 150, date: '2025-03-03' }],
  debts: [{ contact_key: 'ana', amount: 700, date: '', note: 'x', flagged: false }] };
const esc = s => String(s).replace(/</g, '&lt;');

test('import: merged names, paid sales, debts, no effect on stock or cash', () => {
  const r = CM.buildImport(file, { merge: { anna: 'ana' }, kind: { ana: 'seller' } }, 'imp-9', esc);
  assert.equal(r.contacts.length, 1); assert.equal(r.contacts[0].kind, 'seller');
  assert.deepEqual(plain(r.entries.map(e => [e.entry_type, e.amount, e.paid, e.import_id, e.contact_id === r.contacts[0].contact_id])),
    [['sale', 4000, 4000, 'imp-9', true], ['opening_debt', 700, 0, 'imp-9', true]]);
  assert.equal(CM.stock(r.entries, 'mini'), 0); assert.equal(CM.cash(r.entries), 0); assert.equal(CM.totalOwed(r.entries), 700);
});
test('import escapes names and rejects bad files', () => {
  assert.equal(CM.buildImport(file, {}, 'imp-1', esc).contacts[1].name, 'Anna &lt;b>');
  assert.throws(() => CM.buildImport({ version: 2 }, {}, 'i', esc));
  assert.throws(() => CM.buildImport({ ...file, debts: [{ contact_key: 'nobody', amount: 1 }] }, {}, 'i', esc));
  assert.throws(() => CM.buildImport({ ...file, debts: [{ contact_key: 'ana', amount: -1 }] }, {}, 'i', esc));
});

// The sheet tables (sheet_tables.py) must agree with these figures.
test('shared sheet cases give the same figures as the server', () => {
  const cases = JSON.parse(readFileSync(new URL('./test_sheet_cases.json', import.meta.url), 'utf8'));
  const products = CM.withDefaults(cases.products), x = cases.expected;
  for (const [key, qty] of Object.entries(x.stock)) assert.equal(CM.stock(cases.entries, key), qty, key);
  assert.equal(CM.cash(cases.entries), x.cash);
  assert.equal(CM.totalOwed(cases.entries), x.owed);
  assert.equal(CM.capital(products, cases.entries), x.capital);
});
test('an edited sale keeps its identity, and its profit follows changed figures', () => {
  const old = e('sale', { offline_id: 's1', product_key: 'mini', quantity: 1, amount: 2000, paid: 500, unit_profit: 150 });
  const mini = { price: 2000, unit_profit: 200 };
  const same = CM.editedSale(old, { product_key: 'mini', quantity: 1, amount: 2000, paid: 0 }, mini);
  assert.deepEqual([same.offline_id, same.unit_profit, same.paid], ['s1', 150, 0]);   // figures unchanged
  assert.equal(CM.editedSale(old, { quantity: 2, amount: 3800 }, mini).unit_profit, 100);
  assert.equal(CM.editedSale(old, { product_key: 'max' }, { price: 2000, unit_profit: 250 }).unit_profit, 250);
  assert.equal(CM.editedSale({ ...old, import_id: 'imp' }, { product_key: 'max' }, { price: 2000, unit_profit: 250 }).unit_profit, 250);
  const imported = CM.editedSale({ ...old, import_id: 'imp' }, { amount: 3000, paid: 0 }, mini);
  assert.deepEqual([imported.import_id, imported.paid], ['imp', 3000]);
});
test('cash and stock are unknown until their opening figures are entered, 0 included', () => {
  const products = [{ product_key: 'mini' }, { product_key: 'max' }];
  const some = [e('opening_stock', { product_key: 'mini', quantity: 0 }), e('restock', { product_key: 'max', quantity: 3 })];
  const r = CM.ready(products, some);
  assert.deepEqual([r.cash, r.stock, r.all, r.product('mini'), r.product('max')], [false, false, false, true, false]);
  const full = CM.ready(products, [...some, e('opening_stock', { product_key: 'max' }), e('opening_cash')]);
  assert.equal(full.all, true);
});
test('a flagged debt says so in its note', () => {
  const f = { version: 1, contacts: [{ key: 'a', name: 'A' }], sales: [], debts: [
    { contact_key: 'a', amount: 1, flagged: true, note: 'check' }, { contact_key: 'a', amount: 1, flagged: true },
    { contact_key: 'a', amount: 1, note: 'plain' }] };
  assert.deepEqual(plain(CM.buildImport(f, {}, 'i', (s) => s).entries.map((x) => x.note)), ['Flagged: check', 'Flagged', 'plain']);
});
test('missing person keys are listed once each', () => {
  const f = { contacts: [{ key: 'a' }], sales: [{ contact_key: 'b' }, { contact_key: 'a' }], debts: [{ contact_key: 'b' }, { contact_key: 'c' }] };
  assert.deepEqual(plain(CM.missingKeys(f)), ['b', 'c']);
  assert.deepEqual(plain(CM.missingKeys({})), []);
});
test('an edit raises the revision', () => {
  const old = e('sale', { offline_id: 's1', product_key: 'mini' });
  assert.equal(CM.editedSale(old, {}, { price: 2000, unit_profit: 200 }).rev, 1);
  assert.equal(CM.editedSale({ ...old, rev: 4 }, {}, { price: 2000, unit_profit: 200 }).rev, 5);
});
test('a figure left as it was stays exactly as stored', () => {
  assert.equal(CM.typedMoney('250.125', 250.125), 250.125);
  assert.equal(CM.typedMoney('0', 0), 0);
  assert.equal(CM.typedMoney('10,000', 500), 10000);
  assert.equal(CM.typedMoney('2.000', null), 2000);
});
test('products never counted and never moved can be set to none in one step', () => {
  const products = [{ product_key: 'mini' }, { product_key: 'max' }, { product_key: 'peanut' }];
  const some = [e('restock', { product_key: 'peanut', quantity: 2 }), e('sale', { product_key: 'max', quantity: 5, import_id: 'i' })];
  const counted = [e('opening_stock', { product_key: 'mini', quantity: 40 }), ...some];
  assert.deepEqual(plain(CM.canBeNone(products, counted).map((p) => p.product_key)), ['max']);
  assert.deepEqual(plain(CM.canBeNone(products, some)), []);   // nothing counted yet
});
test('a lower count of a counted product shows how many packets are missing', () => {
  const counted = [e('opening_stock', { product_key: 'mini', quantity: 40 })];
  assert.equal(CM.missingPackets(counted, 'mini', 34), 6);
  assert.equal(CM.missingPackets(counted, 'mini', 40), 0);
  assert.equal(CM.missingPackets(counted, 'mini', 55), 0);
  assert.equal(CM.missingPackets([...counted, e('sale', { product_key: 'mini', quantity: 5.6, contact_id: 'a' })], 'mini', 34), 0.4);
  assert.equal(CM.missingPackets([e('restock', { product_key: 'mini', quantity: 40 })], 'mini', 34), 0);   // never counted
});
test('missing cash becomes money owed: capital and profit stay the same', () => {
  const products = CM.withDefaults([]);
  const start = [e('opening_cash', { amount: 70000 })];
  assert.equal(CM.missingCash(start, 60000), 10000);
  assert.equal(CM.missingCash(start, 70000), 0);
  assert.equal(CM.missingCash(start, 90000), 0);
  assert.equal(CM.missingCash([e('capital_in', { amount: 70000 })], 60000), 0);   // cash never set
  const short = [...start, e('cash_short', { amount: 10000, contact_id: 'me' })];
  assert.deepEqual([CM.cash(short), CM.totalOwed(short), CM.capital(products, short)], [60000, 10000, 70000]);
  assert.deepEqual(plain(CM.balances(short)), { me: 10000 });
  assert.equal(CM.profit(short, '2026-01-01', '2026-12-31').profit, 0);
  const back = [...short, e('payment', { amount: 4000, contact_id: 'me' })];
  assert.deepEqual([CM.cash(back), CM.totalOwed(back)], [64000, 6000]);
});
test('packets found again are taken back from the losses that counts recorded, newest first', () => {
  const base = [e('opening_stock', { product_key: 'mini', quantity: 40 }),
    e('loss', { offline_id: 'e-1', product_key: 'mini', quantity: 5, amount: 10000, note: 'Stock count' }),
    e('loss', { offline_id: 'e-2', product_key: 'mini', quantity: 3, amount: 6000, note: 'Stock count', rev: 2 }),
    e('loss', { offline_id: 'e-3', product_key: 'mini', quantity: 4, amount: 8000 })];   // entered by hand
  const some = CM.foundPackets(base, 'mini', 32);   // app says 28
  assert.equal(some.packets, 4);
  assert.deepEqual(plain(some.rows.map((r) => [r.offline_id, r.quantity, r.amount, r.rev])), [['e-2', 0, 0, 3], ['e-1', 4, 8000, 1]]);
  const all = CM.foundPackets(base, 'mini', 100);
  assert.equal(all.packets, 8);
  for (const n of [28, 10]) assert.equal(CM.foundPackets(base, 'mini', n).packets, 0);
  assert.equal(CM.foundPackets(base.slice(1), 'mini', 100).packets, 0);   // never counted
});
test('money found again first repays the recorded shortage', () => {
  const short = [e('opening_cash', { amount: 50000 }), e('cash_short', { amount: 10000, contact_id: 'me' })];
  assert.equal(CM.cashFound(short, 50000, 'me'), 10000);
  assert.equal(CM.cashFound(short, 44000, 'me'), 4000);
  assert.equal(CM.cashFound(short, 90000, 'me'), 10000);
  assert.equal(CM.cashFound(short, 30000, 'me'), 0);
  assert.equal(CM.cashFound([...short, e('payment', { amount: 10000, contact_id: 'me' })], 90000, 'me'), 0);
  assert.equal(CM.cashFound([e('cash_short', { amount: 10, contact_id: 'me' })], 90, 'me'), 0);   // cash never set
});
test('profit follows the money received, so capital moves by exactly the profit', () => {
  const products = CM.withDefaults([]), mini = products[0];
  assert.deepEqual([[5, 10000], [5, 9000], [5, 12000], [1, 0]].map(([q, a]) => CM.saleProfit(mini, q, a)), [200, 0, 600, -1800]);
  assert.equal(CM.saleProfit(mini, 0, 100), 0);
  const start = [e('opening_stock', { product_key: 'mini', quantity: 40 }), e('opening_cash', { amount: 1000 })];
  for (const [q, amount] of [[5, 9000], [5, 9500], [3, 5000], [1, 0]]) {
    const sale = e('sale', { product_key: 'mini', quantity: q, amount, paid: 0, unit_profit: CM.saleProfit(mini, q, amount), contact_id: 'a' });
    assert.equal(CM.capital(products, [...start, sale]) - CM.capital(products, start),
      CM.profit([sale], '2026-01-01', '2026-12-31').profit, q + ' for ' + amount);
  }
});
