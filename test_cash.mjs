// Run with: node --test test_cash.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
const lib = {}; vm.createContext(lib);
vm.runInContext(read('./public/chipsme.js'), lib);
const CM = lib.CM;
const e = (entry_type, o = {}) => ({ entry_type, product_key: '', quantity: 0, amount: 0, paid: 0,
  unit_profit: 0, contact_id: '', date: '2026-11-10', import_id: '', ...o });

/** "Set cash on hand" with the typed amount, over records already saved. */
async function setCash(typed, entries) {
  let rows = entries.slice();
  const saved = [], toasts = [], asked = [];
  const ctx = { CM, t: (x) => x, money: String, prompt: () => typed, confirm: (q) => { asked.push(q); return true; },
    toast: (m) => toasts.push(m), cmFresh: async () => true, cmRefresh() {}, cmStore: { rows: () => rows, put() { asked.push('put'); } },
    cmReplaceOpening: () => { rows = rows.filter((r) => r.entry_type !== 'opening_cash'); },
    cmSaveEntry: (row) => { saved.push(row); rows = rows.concat(e(row.entry_type, row)); }, cmData: () => ({ contacts: [] }) };
  vm.createContext(ctx);
  vm.runInContext(read('./public/chipsme-ui.js').match(/async function cmMoney\(type\) \{[\s\S]*?\n\}/)[0] + '; this.run = cmMoney;', ctx);
  await ctx.run('opening_cash');
  return { saved, toasts, asked, cash: CM.cash(rows), rows };
}

test('less cash than the records show is simply set, never questioned', async () => {
  const out = await setCash('60000', [e('opening_cash', { amount: 70000 })]);
  assert.deepEqual(out.asked, []);
  assert.deepEqual(out.saved.map((r) => [r.entry_type, r.amount]), [['opening_cash', 60000]]);
  assert.equal(out.cash, 60000);
  assert.ok(!out.rows.some((r) => r.entry_type === 'cash_short'));
});

test('the typed figure is the total now, whatever sales and payments were recorded', async () => {
  const records = [e('opening_cash', { amount: 50000 }), e('sale', { quantity: 10, amount: 20000, paid: 20000, unit_profit: 200, contact_id: 'a' })];
  for (const [typed, total] of [['60000', 60000], ['90000', 90000], ['20000', 20000]]) {
    const out = await setCash(typed, records);
    assert.equal(out.cash, total, typed);
    assert.deepEqual(out.asked, [], typed);
  }
});

test('a first count, and cash that the records alone already exceed', async () => {
  assert.equal((await setCash('80000', [])).cash, 80000);
  const paid = [e('sale', { quantity: 25, amount: 50000, paid: 50000, unit_profit: 200, contact_id: 'a' })];
  const out = await setCash('30000', paid);
  assert.deepEqual([out.saved, out.toasts], [[], ['Record an expense for missing cash instead.']]);
});

test('an earlier shortage record still counts, but nothing makes new ones', async () => {
  const old = [e('opening_cash', { amount: 50000 }), e('cash_short', { amount: 10000, contact_id: 'me' })];
  assert.deepEqual([CM.cash(old), CM.totalOwed(old)], [40000, 10000]);
  assert.ok(!('missingCash' in CM) && !('cashFound' in CM));
});

test('Peanut earns 250 a packet, like ChipsMe Max', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(CM.DEFAULT_PRODUCTS.map((p) => [p.product_key, p.unit_profit]))), [['mini', 200], ['max', 250], ['peanut', 250], ['mata', 0]]);
});
