// Run with: node --test test_money.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = {}; vm.createContext(ctx);
for (const f of ['./public/chipsme.js', './public/money.js']) vm.runInContext(readFileSync(new URL(f, import.meta.url), 'utf8'), ctx);
const { CM, MN } = ctx;
const plain = (x) => JSON.parse(JSON.stringify(x));
const T = Date.UTC(2026, 10, 10, 12);
const id = (ms) => 'e-' + ms.toString(36) + '-x';
const e = (entity, entry_type, o = {}) => ({ offline_id: id(T), entity, entry_type, amount: 0, paid: 0, quantity: 0,
  product_key: '', contact_id: '', unit_profit: 0, date: '2026-11-10', import_id: '', ...o });

const rows = [
  e('venture', 'venture_cash', { offline_id: id(T), amount: 1000 }),
  e('venture', 'venture_cash', { offline_id: id(T + 5), amount: 2000 }),
  e('venture', 'income', { amount: 500 }), e('venture', 'cost', { amount: 100 }),
  e('venture', 'capital_repay', { amount: 300 }),
  e('savings', 'deposit', { amount: 400 }), e('savings', 'withdraw', { amount: 50 }),
  e('chipsme', 'capital_in', { amount: 70 }), e('chipsme', 'opening_cash', { amount: 9 }),
  e('chipsme', 'expense', { amount: 2 }),
];

test('second business cash uses the newest opening figure only', () => assert.equal(MN.ventureCash(rows), 2100));
test('month income and costs', () => assert.deepEqual(plain(MN.ventureMonth(rows, '2026-11')), { income: 500, costs: 100 }));
test('recovery is capped and zero without a target', () => {
  assert.deepEqual(plain(MN.recovery(rows, 600)), { recovered: 300, percent: 50 });
  assert.equal(MN.recovery(rows, 100).percent, 100);
  assert.equal(MN.recovery(rows, 0).percent, 0);
});
test('savings balance', () => assert.equal(MN.savings(rows), 350));
test('ChipsMe totals ignore other pockets', () => {
  assert.equal(CM.cash(rows), 9 + 70 - 2);
  assert.equal(CM.totalOwed(rows), 0);
  assert.equal(CM.profit(rows, '', '9999-99-99').losses, 0);
});
// The stage 1 app, still cached on a device, does not know about entity.
test('an app that ignores entity still counts only ChipsMe records', () => {
  const all = rows.concat(e('personal', 'opening_balance', { amount: 8 }));
  const blind = all.map(({ entity, ...r }) => r);
  const ours = all.filter((r) => r.entity === 'chipsme');
  assert.equal(CM.cash(blind), CM.cash(ours));
  assert.equal(CM.totalOwed(blind), CM.totalOwed(ours));
  assert.deepEqual(plain(CM.profit(blind, '', '9999')), plain(CM.profit(ours, '', '9999')));
  const openings = blind.filter((r) => r.entry_type === 'opening_cash');
  assert.equal(openings.length, 1);   // 'Set cash on hand' there deletes only its own record
});
test('personal without a starting balance counts everything', () => {
  const tx = [{ id: T - 10, date: '2026-11-09', type: 'in', amount: 1000 }, { id: T, date: '2026-11-10', type: 'out', amount: 200 }];
  assert.equal(MN.personal(rows, tx), 1000 - 200 + 300 - 400 + 50 - 70);
});
test('personal counts only changes after the starting balance, newest balance wins', () => {
  const start = [e('personal', 'opening_balance', { offline_id: id(T - 100), amount: 1 }),
                 e('personal', 'opening_balance', { offline_id: id(T), amount: 0, paid: 500 })];
  const tx = [{ id: T + 1, date: '2026-11-09', type: 'in', amount: 999 },   // earlier date
              { id: T - 1, date: '2026-11-10', type: 'out', amount: 999 },  // same day, created before
              { id: T + 1, date: '2026-11-10', type: 'out', amount: 20 },   // same day, after
              { id: 3, date: '2026-11-11', type: 'in', amount: 100 }];      // later date
  assert.equal(MN.personal(start, tx), -500 - 20 + 100);
});
test('today spend and limit states', () => {
  const tx = [{ date: '2026-11-10', type: 'out', amount: 100 }, { date: '2026-11-10', type: 'in', amount: 9 }, { date: '2026-11-09', type: 'out', amount: 7 }];
  assert.equal(MN.todaySpend(tx, '2026-11-10'), 100);
  assert.deepEqual([[0, 0], [79, 100], [80, 100], [100, 100], [101, 100]].map(([s, l]) => MN.limitState(s, l)),
    ['off', 'ok', 'warn', 'warn', 'over']);
});
test('local date uses the device calendar', () => assert.equal(MN.localDate(new Date(2026, 0, 5, 0, 30)), '2026-01-05'));

// Records carry the device's local date, so every date or month key must be local too.
test('the app never builds a date key from UTC', () => {
  const html = readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');
  assert.deepEqual(html.match(/toISOString\(\)\s*\.(slice|split|substr)/g) || [], []);
});
test('cashback adds to savings and leaves personal money alone', () => {
  const rows = [e('savings', 'deposit', { amount: 1000 }), e('savings', 'cashback', { amount: 0.1 }), e('savings', 'cashback', { amount: 0.2 })];
  assert.equal(MN.savings(rows), 1000.3);
  assert.equal(MN.personal(rows, []), -1000);
});
test('month earnings: profits, cashback and personal flows, never opening figures or transfers', () => {
  const rows = [e('venture', 'income', { amount: 500 }), e('venture', 'cost', { amount: 100 }),
    e('venture', 'venture_cash', { amount: 9000 }), e('venture', 'capital_repay', { amount: 70 }),
    e('savings', 'cashback', { amount: 1.5 }), e('savings', 'cashback', { amount: 2.25, date: '2026-11-11' }),
    e('savings', 'cashback', { amount: 90, date: '2026-10-31' }), e('savings', 'deposit', { amount: 4000 }),
    e('chipsme', 'opening_cash', { amount: 8000 }), e('chipsme', 'capital_in', { amount: 60 }),
    e('personal', 'opening_balance', { amount: 3000 })];
  const spent = [{ date: '2026-11-05', type: 'out', amount: 300 }, { date: '2026-11-06', type: 'in', amount: 50 },
    { date: '2026-10-05', type: 'out', amount: 999 }];
  assert.deepEqual(plain(MN.monthEarnings(rows, spent, '2026-11', 1000)), { total: 1153.75, cashback: 3.75, lastCashback: 2.25 });
  assert.deepEqual(plain(MN.monthEarnings([], [], '2026-11', 0)), { total: 0, cashback: 0, lastCashback: 0 });
});
test('growth is this month against the money held before it', () => {
  assert.equal(MN.growth(11000, 1000), 10);
  assert.equal(MN.growth(9000, -1000), -10);
  assert.equal(MN.growth(500, 500), null);   // nothing before: no percentage
  assert.equal(MN.growth(-100, 50), null);
});
