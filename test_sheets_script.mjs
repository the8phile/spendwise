// Run with: node --test test_sheets_script.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('./public/sheets-script.gs', import.meta.url), 'utf8');

function sheet(headerRow, headers, rows = []) {
  const cells = new Map(), notes = new Map();
  let max = headerRow + 5;
  const key = (r, c) => r + ':' + c;
  headers.forEach((h, i) => cells.set(key(headerRow, i + 1), h));
  rows.forEach((row, i) => row.forEach((v, j) => { if (v !== '') cells.set(key(headerRow + 1 + i, j + 1), v); }));
  const range = (r, c, nr = 1, nc = 1) => {
    assert.ok(r + nr - 1 <= max, 'range beyond the sheet');
    const grid = (read) => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => read(r + i, c + j)));
    return {
      getValue: () => cells.get(key(r, c)) ?? '', getValues: () => grid((a, b) => cells.get(key(a, b)) ?? ''),
      getNotes: () => grid((a, b) => notes.get(key(a, b)) ?? ''),
      setValue: (v) => cells.set(key(r, c), v), setFormula: (v) => cells.set(key(r, c), v), setNote: (v) => notes.set(key(r, c), v),
      setValues: (values) => values.forEach((row, i) => row.forEach((v, j) => cells.set(key(r + i, c + j), v))),
    };
  };
  return { cells, notes, getRange: range, getMaxRows: () => max, insertRowsAfter: (_, n) => { max += n; },
    getLastRow: () => Math.max(0, ...[...cells.keys()].map((k) => Number(k.split(':')[0]))),
    row: (r, n) => Array.from({ length: n }, (_, j) => cells.get(key(r, j + 1)) ?? '') };
}

const SECRET = 'made-up-secret-for-tests';
function setup({ secret = SECRET, sales, debts, tabs } = {}) {
  const record = sales ?? sheet(10, ['ID', 'Buy Date', 'NAME', 'Product ', 'Packets '], [
    ['T001', 'd', 'Old Buyer', 'x', 1], ['T002', 'd', '', '', ''], ['T003', 'd', '', '', '']]);
  const pending = debts ?? sheet(5, ['Date', 'Clients Names'], [['d', 'Old Debtor', 100, 0, '=C6-D6', 'Pending']]);
  const book = tabs ?? { 'Backup Daily ChipsMe Record': record, 'Pending List': pending };
  const ctx = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: (n) => book[n] ?? null }), flush() {} },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ setMimeType: () => t }) },
  };
  vm.createContext(ctx);
  vm.runInContext(source.replaceAll('__SECRET__', secret), ctx);
  const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }));
  const send = (records, key = secret) => post({ secret: key, action: 'send', records });
  return { record, pending, post, send };
}

const sale = (o = {}) => ({ id: 's1', type: 'sale', date: '2026-12-01', name: 'Ana', product: 'ChipsMe Mini', packets: 4,
  amount: 8000, paid: 8000, gain: 800, ...o });

test('a paid sale fills the first row after the last name and keeps the ID cell', () => {
  const s = setup();
  assert.deepEqual(s.send([sale()]), { ok: true, accepted: ['s1'] });
  const row = s.record.row(12, 12);
  assert.equal(row[0], 'T002');
  assert.deepEqual([row[1].getFullYear(), row[1].getMonth(), row[1].getDate()], [2026, 11, 1]);
  assert.deepEqual(row.slice(2), ['Ana', 'ChipsMe Mini', 4, 100, 100, 10000, 2000, 8000, 800, 'Approved']);
  assert.equal(s.record.notes.get('12:3'), 'spendwise:s1');
  assert.equal(s.pending.row(7, 6)[1], '');
});
test('a sale not fully paid also gets a pending row; existing rows are untouched', () => {
  const s = setup();
  s.send([sale({ paid: 3000 })]);
  assert.equal(s.record.row(12, 12)[11], 'Pending');
  assert.deepEqual(s.pending.row(7, 6).slice(1), ['Ana', 8000, 3000, '=C7-D7', 'Pending']);
  assert.deepEqual(s.pending.row(6, 6), ['d', 'Old Debtor', 100, 0, '=C6-D6', 'Pending']);
  assert.equal(s.record.row(11, 3)[2], 'Old Buyer');
});
test('a payment adds a pending row with price 0', () => {
  const s = setup();
  s.send([{ id: 'p1', type: 'payment', date: '2026-12-02', name: 'Ana', product: '', packets: 0, amount: 500, paid: 0, gain: 0 }]);
  assert.deepEqual(s.pending.row(7, 6).slice(1), ['Ana', 0, 500, '=C7-D7', 'Payment']);
  assert.equal(s.record.row(12, 3)[2], '');
});
test('sending again writes nothing twice, and the sheet grows when needed', () => {
  const s = setup();
  const many = Array.from({ length: 12 }, (_, i) => sale({ id: 's' + i, paid: 0 }));
  assert.equal(s.send(many).accepted.length, 12);
  assert.equal(s.send(many).accepted.length, 12);
  assert.equal(s.record.getLastRow(), 23);
  assert.equal(s.pending.getLastRow(), 18);
});
test('a half-finished send completes the missing tab only', () => {
  const s = setup();
  s.record.getRange(12, 3).setValue('Ana'); s.record.getRange(12, 3).setNote('spendwise:s1');
  s.send([sale({ paid: 0 })]);
  assert.equal(s.record.row(13, 3)[2], '');
  assert.equal(s.pending.row(7, 6)[1], 'Ana');
});
test('names that look like formulas are written as text', () => {
  const s = setup();
  s.send([sale({ name: '  =HYPERLINK("x")', product: '+1' })]);
  assert.deepEqual(s.record.row(12, 4).slice(2), ['\'=HYPERLINK("x")', '\'+1']);
});
test('wrong secret, bad request, unfilled secret and test action write nothing', () => {
  const s = setup();
  assert.equal(s.send([sale()], 'other').error, 'wrong-secret');
  assert.equal(s.post('not json').error, 'bad-request');
  assert.equal(setup({ secret: '__SECRET__' }).send([sale()]).error, 'wrong-secret');
  assert.deepEqual(s.post({ secret: SECRET, action: 'test', records: [] }), { ok: true, accepted: [] });
  assert.equal(s.record.row(12, 3)[2], '');
});
test('a missing tab or unexpected header stops everything', () => {
  assert.match(setup({ tabs: {} }).send([sale()]).error, /Missing tab: Backup/);
  const s = setup({ debts: sheet(5, ['Date', 'Something else']) });
  assert.match(s.send([sale()]).error, /Unexpected header in Pending List/);
  assert.equal(s.record.row(12, 3)[2], '');
});
test('unknown or malformed records are skipped', () => {
  const s = setup();
  assert.deepEqual(s.send([sale({ id: 'bad id' }), sale({ type: 'delete' }), null, sale({ id: 's2', date: 'x' })]).accepted, []);
});
