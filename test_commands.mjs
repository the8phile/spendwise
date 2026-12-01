// Run with: node --test test_commands.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const c = {}; vm.createContext(c);
for (const f of ['./public/chipsme.js', './public/commands.js']) vm.runInContext(readFileSync(new URL(f, import.meta.url), 'utf8'), c);
const { CM, CMD } = c;
const plain = (x) => JSON.parse(JSON.stringify(x));
const ctx = (o = {}) => ({ today: '2026-12-01', products: CM.withDefaults([]),
  contacts: [{ contact_id: 'c-ana', name: 'Ana  Bell' }], categories: ['food', 'other'],
  stock: () => 100, savings: 1000, ...o });
const a = (kind, o = {}) => ({ kind, person: '', product: '', packets: 0, amount: 0, paid_state: 'unsaid',
  paid_amount: 0, category: '', label: '', date: '', note: '', ...o });
const ids = () => { let n = 0; return (p) => p + '-' + (++n); };
const pick = (rows, ...keys) => plain(rows.map((r) => keys.map((k) => r[k])));

const forty = [a('sales_total', { packets: 40 }), a('sale', { person: 'ana bell', packets: 5, product: 'mini' }),
  a('sale', { person: 'Ben', packets: 2, product: 'mini' })];

test('walk-in packets are the total minus the named sales', () => {
  const rows = CMD.draft(forty, ctx());
  assert.deepEqual(pick(rows, 'who', 'packets', 'amount', 'paid', 'error'),
    [['c-ana', 5, 10000, 0, ''], ['+', 2, 4000, 0, ''], ['', 33, 66000, 66000, '']]);
});
test('editing a named sale recomputes the walk-in remainder, and a negative one is an error', () => {
  const rows = CMD.draft(forty, ctx());
  CMD.edit(rows[0], 'packets', 30); CMD.check(rows, ctx());
  assert.deepEqual(pick(rows, 'packets', 'amount'), [[30, 60000], [2, 4000], [8, 16000]]);
  CMD.edit(rows[0], 'packets', 39); CMD.check(rows, ctx());
  assert.equal(rows[2].error, 'remainder');
  assert.equal(CMD.records(rows, ctx(), ids()), null);
});
test('editing the walk-in packets keeps the typed figure', () => {
  const rows = CMD.draft(forty, ctx());
  CMD.edit(rows[2], 'packets', 1); CMD.edit(rows[0], 'packets', 10); CMD.check(rows, ctx());
  assert.equal(rows[2].packets, 1);
});
test('nothing left for walk-in gives no row; a total alone is one walk-in sale', () => {
  assert.equal(CMD.draft([a('sales_total', { packets: 5 }), a('sale', { person: 'Ben', packets: 5 })], ctx()).length, 1);
  assert.deepEqual(pick(CMD.draft([a('sales_total', { packets: 5 })], ctx()), 'who', 'packets', 'paid'), [['', 5, 10000]]);
  const rows = CMD.draft(forty, ctx());
  CMD.edit(rows[0], 'packets', 38); CMD.check(rows, ctx());
  assert.equal(rows[2].error, '');
  assert.equal(CMD.saving(rows).length, 2);
});
test('said amounts and payments are kept', () => {
  const rows = CMD.draft([a('sale', { person: 'Ben', packets: 2, amount: 3500, paid_state: 'full' }),
    a('sale', { person: 'Ben', packets: 2, paid_state: 'part', paid_amount: 1000 }),
    a('sale', { packets: 1, paid_state: 'none' })], ctx());
  assert.deepEqual(pick(rows, 'amount', 'paid'), [[3500, 3500], [4000, 1000], [2000, 0]]);
});
test('a product not said is preselected and marked', () => {
  const [r] = CMD.draft([a('restock', { packets: 3 })], ctx());
  assert.deepEqual([r.product, r.warn, r.error], ['mini', 'product', '']);
  CMD.edit(r, 'product', 'max'); CMD.check([r], ctx());
  assert.equal(r.warn, '');
});
test('a payment needs an existing person', () => {
  const rows = CMD.draft([a('payment', { person: 'Zed', amount: 500 }), a('payment', { person: 'ANA BELL', amount: 500 })], ctx());
  assert.deepEqual(pick(rows, 'who', 'error'), [['', 'person'], ['c-ana', '']]);
  CMD.edit(rows[0], 'who', 'c-gone'); CMD.check(rows, ctx());
  assert.equal(rows[0].error, 'person');
});
test('missing packets or money is an error', () => {
  const rows = CMD.draft([a('loss'), a('venture_income'), a('sale', { person: 'Ben' })], ctx());
  assert.deepEqual(pick(rows, 'error'), [['packets'], ['amount'], ['packets']]);
});
test('dates and categories fall back safely, unknown kinds are dropped', () => {
  const rows = CMD.draft([a('personal_expense', { amount: 5, date: '2027-01-01', category: 'cars' }),
    a('personal_expense', { amount: 5, date: '2026-11-30', category: 'food' }), a('delete_all'), a('toString')], ctx());
  assert.deepEqual(pick(rows, 'date', 'category'), [['2026-12-01', 'other'], ['2026-11-30', 'food']]);
  assert.equal(CMD.draft([a('personal_expense', { amount: 5 })], ctx({ categories: ['food'] }))[0].category, 'food');
});
test('warnings for stock and savings, which still save', () => {
  const rows = CMD.draft([a('sale', { packets: 8, product: 'mini' }), a('restock', { packets: 2, product: 'mini' }),
    a('savings_withdraw', { amount: 1500 })], ctx({ stock: () => 5 }));
  assert.deepEqual(pick(rows, 'warn', 'error'), [['stock', ''], ['', ''], ['savings', '']]);
  const more = CMD.draft([a('savings_deposit', { amount: 600 }), a('savings_withdraw', { amount: 1500 })], ctx());
  assert.equal(more[1].warn, '');
});
test('records: one new contact per new name, right entity and type', () => {
  const rows = CMD.draft([
    a('sale', { person: 'Ben', packets: 2 }), a('sale', { person: ' ben ', packets: 1 }),
    a('loss', { packets: 1 }), a('chips_expense', { amount: 10 }), a('venture_repay', { amount: 20 }),
    a('savings_deposit', { amount: 30 }), a('restock', { packets: 4 }),
    a('personal_income', { amount: 40, label: 'Gift', note: 'n' })], ctx());
  const out = plain(CMD.records(rows, ctx(), ids()));
  assert.deepEqual(out.contacts, [{ contact_id: 'c-1', name: 'Ben', kind: 'customer' }]);
  assert.deepEqual(out.entries.map((e) => [e.entity, e.entry_type, e.amount, e.paid ?? null, e.contact_id ?? null]), [
    ['chipsme', 'sale', 4000, 0, 'c-1'], ['chipsme', 'sale', 2000, 0, 'c-1'], ['chipsme', 'loss', 2000, null, null],
    ['chipsme', 'expense', 10, null, null], ['venture', 'capital_repay', 20, null, null],
    ['savings', 'deposit', 30, null, null], ['chipsme', 'restock', 0, null, null]]);
  assert.equal(out.entries[0].unit_profit, 200);
  assert.deepEqual([out.entries[6].product_key, out.entries[6].quantity], ['mini', 4]);
  assert.deepEqual(out.expenses, [{ name: 'Gift', amount: 40, date: '2026-12-01', cat: 'other', type: 'in', note: 'n' }]);
});

// ── Review findings: a stated total must never be recorded as more than was sold ──
const total = (rows) => CMD.saving(rows).reduce((s, r) => s + r.packets, 0);

test('named sales without a product take the product the total names', () => {
  const rows = CMD.draft([a('sales_total', { packets: 40, product: 'max' }), a('sale', { person: 'Ana Bell', packets: 5 }),
    a('sale', { person: 'Ben', packets: 2 })], ctx());
  assert.deepEqual(pick(rows, 'product', 'packets', 'warn').map((r) => r.slice(0, 2)), [['max', 5], ['max', 2], ['max', 33]]);
  assert.equal(total(rows), 40);
});
test('a total without a product counts named sales of every product', () => {
  const rows = CMD.draft([a('sales_total', { packets: 40 }), a('sale', { person: 'Ana Bell', packets: 5, product: 'mini' }),
    a('sale', { person: 'Ben', packets: 2, product: 'max' })], ctx());
  assert.equal(total(rows), 40);
  assert.deepEqual([rows[2].packets, rows[2].warn !== ''], [33, true]);
});
test('changing products on each row keeps the total', () => {
  const rows = CMD.draft([a('sales_total', { packets: 40 }), a('sale', { person: 'Ana Bell', packets: 5 }),
    a('sale', { person: 'Ben', packets: 2 })], ctx());
  for (const r of rows) { CMD.edit(r, 'product', 'max'); CMD.check(rows, ctx()); }
  assert.equal(total(rows), 40);
  assert.deepEqual(pick(rows, 'packets'), [[5], [2], [33]]);
});
test('a grand total beside per-product totals is not counted again', () => {
  const rows = CMD.draft([a('sales_total', { packets: 30 }), a('sales_total', { packets: 20, product: 'mini' }),
    a('sales_total', { packets: 10, product: 'max' })], ctx());
  assert.equal(total(rows), 30);
});
test('money stated with a total alone is kept', () => {
  const [r] = CMD.draft([a('sales_total', { packets: 40, amount: 70000 })], ctx());
  assert.deepEqual([r.amount, r.paid], [70000, 70000]);
});
test('a walk-in sale cannot owe money', () => {
  const rows = CMD.draft([a('sale', { packets: 3, paid_state: 'none' }), a('sale', { packets: 3, paid_state: 'part', paid_amount: 1 })], ctx());
  assert.deepEqual(pick(rows, 'error'), [['person'], ['person']]);
  CMD.edit(rows[0], 'who', 'c-ana'); CMD.check(rows, ctx());
  assert.equal(rows[0].error, '');
});
test('impossible and ancient dates become today, and are refused when typed', () => {
  for (const date of ['2026-02-31', '0002-12-01', '1999-01-01']) {
    assert.equal(CMD.draft([a('venture_income', { amount: 1, date })], ctx())[0].date, '2026-12-01', date);
  }
  const rows = CMD.draft([a('venture_income', { amount: 1 })], ctx());
  for (const date of ['0002-12-01', '2027-01-01', '', '2026-02-31']) {
    CMD.edit(rows[0], 'date', date); CMD.check(rows, ctx());
    assert.equal(rows[0].error, 'date', date);
  }
});
test('checking twice changes nothing', () => {
  const rows = CMD.draft(forty, ctx()), once = JSON.stringify(rows);
  CMD.check(rows, ctx());
  assert.equal(JSON.stringify(rows), once);
});
