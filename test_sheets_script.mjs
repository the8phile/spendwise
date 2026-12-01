// Run with: node --test test_sheets_script.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('./public/sheets-script.gs', import.meta.url), 'utf8');
const SECRET = 'made-up-secret-for-tests';

let made = 0;
function sheet(name, marked = false) {
  const cells = new Map(), id = ++made, marks = marked ? [['spendwise', String(id)]] : [];
  let rows = 6, cols = 3;
  const key = (r, c) => r + ':' + c;
  const range = (r, c, nr, nc) => {
    assert.ok(r + nr - 1 <= rows && c + nc - 1 <= cols, 'range beyond the sheet');
    const each = (f) => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) f(i, j); };
    return {
      setValues: (v) => { assert.equal(v.length, nr); v.forEach((row) => assert.equal(row.length, nc)); each((i, j) => cells.set(key(r + i, c + j), v[i][j])); },
      clearContent: () => each((i, j) => cells.delete(key(r + i, c + j))),
    };
  };
  return {
    cells, getName: () => name, getRange: range, getMaxRows: () => rows, getMaxColumns: () => cols,
    insertRowsAfter: (_, n) => { rows += n; }, insertColumnsAfter: (_, n) => { cols += n; },
    getSheetId: () => id, marks,
    getDeveloperMetadata: () => marks.map(([k, v]) => ({ getKey: () => k, getValue: () => v })),
    addDeveloperMetadata: (k, v) => marks.push([k, v]),
    setFrozenRows() {}, clearFormats() {}, clearContents: () => cells.clear(),
    row: (r, n) => Array.from({ length: n }, (_, j) => cells.get(key(r, j + 1)) ?? ''),
    size: () => cells.size,
  };
}

function setup({ secret = SECRET, tabs = [] } = {}) {
  const book = [...tabs], props = {};
  const ctx = {
    SpreadsheetApp: { flush() {}, getActiveSpreadsheet: () => ({
      getSheetByName: (n) => book.find((s) => s.getName() === n) ?? null, getSheets: () => book,
      insertSheet: (n) => { const s = sheet(n); book.push(s); return s; }, getSpreadsheetTimeZone: () => 'UTC' }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    Utilities: { formatDate: () => '2026-01-01 10:00' },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ setMimeType: () => t }) },
  };
  vm.createContext(ctx);
  vm.runInContext(source.replaceAll('__SECRET__', secret), ctx);
  const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }));
  const call = (action, extra = {}) => post({ secret: SECRET, action, built: '2026-01-02', ...extra });
  return { book, post, call, tab: (n) => book.find((s) => s.getName() === n) };
}

const table = (rows, name = 'SW Sales', headers = ['Date', 'Customer', 'Packets', 'Note']) => ({ name, headers, rows });

test('creates a tab with the warning, the time, headers and rows', () => {
  const s = setup();
  assert.deepEqual(s.call('mirror', { tables: [table([['2026-01-05', 'Ana', 4, '']])] }), { ok: true });
  const t = s.tab('SW Sales');
  assert.equal(t.row(1, 1)[0], "'Do not type in this tab, it is rewritten");
  assert.equal(t.row(2, 1)[0], "'Last updated: 2026-01-01 10:00");
  assert.deepEqual(t.row(4, 4), ["'Date", "'Customer", "'Packets", "'Note"]);
  const row = t.row(5, 4);
  assert.deepEqual([row[0].getFullYear(), row[0].getMonth(), row[0].getDate()], [2026, 0, 5]);
  assert.deepEqual(row.slice(1), ["'Ana", 4, '']);
});
test('a shorter rewrite clears leftover rows and typed cells', () => {
  const s = setup();
  s.call('mirror', { tables: [table([['', 'A', 1, ''], ['', 'B', 2, ''], ['', 'C', 3, '']])] });
  const t = s.tab('SW Sales');
  t.cells.set('5:2', 'typed by hand');
  s.call('mirror', { tables: [table([['', 'A', 1, '']])] });
  assert.equal(t.row(5, 2)[1], "'A");
  assert.deepEqual([t.row(6, 4), t.row(7, 4)], [['', '', '', ''], ['', '', '', '']]);
});
test('text can never run as a formula or turn into a number or date', () => {
  const s = setup();
  s.call('mirror', { tables: [table([['soon', '=HYPERLINK("x")', '12', '+1']])] });
  assert.deepEqual(s.tab('SW Sales').row(5, 4), ["'soon", '\'=HYPERLINK("x")', "'12", "'+1"]);
});
test('a tab the website did not create stops everything', () => {
  const own = sheet('SW Credit');
  own.cells.set('1:1', 'mine');
  const s = setup({ tabs: [own] });
  const tables = [table([]), table([], 'SW Credit')];
  for (const action of ['check', 'mirror']) {
    assert.equal(s.call(action, { tables }).error, 'Tab SW Credit already exists and was not created by SpendWise');
  }
  assert.equal(s.tab('SW Sales'), undefined);
  s.call('clear');
  assert.equal(own.cells.get('1:1'), 'mine');
});
test('only names starting with SW are accepted', () => {
  const s = setup({ tabs: [sheet('Ledger')] });
  assert.equal(s.call('mirror', { tables: [table([], 'Ledger')] }).error, 'bad-request');
  assert.equal(s.call('mirror', { tables: 'x' }).error, 'bad-request');
});
test('check writes nothing', () => {
  const s = setup();
  assert.deepEqual(s.call('check', { tables: [{ name: 'SW Sales' }] }), { ok: true });
  assert.equal(s.book.length, 0);
});
test('clear empties only the website tabs, and an older send is ignored afterwards', () => {
  const other = sheet('Ledger'); other.cells.set('1:1', 'keep');
  const copy = sheet('Copy of SW Sales', true); copy.cells.set('1:1', 'keep');
  const s = setup({ tabs: [other, copy] });
  s.call('mirror', { tables: [table([['', 'A', 1, '']])] });
  assert.deepEqual(s.call('clear', { built: '2026-01-03' }), { ok: true });
  assert.equal(s.tab('SW Sales').size(), 0);
  assert.deepEqual([other.cells.get('1:1'), copy.cells.get('1:1')], ['keep', 'keep']);
  assert.deepEqual(s.call('mirror', { tables: [table([['', 'A', 1, '']])] }), { ok: true, stale: true });
  assert.equal(s.tab('SW Sales').size(), 0);
});
test('wrong secret, bad request and unfilled secret write nothing', () => {
  const s = setup();
  assert.equal(s.post({ secret: 'other', action: 'mirror', tables: [table([])] }).error, 'wrong-secret');
  assert.equal(s.post('not json').error, 'bad-request');
  assert.equal(s.call('send', { records: [] }).error, 'bad-request');
  assert.equal(setup({ secret: '__SECRET__' }).call('clear').error, 'wrong-secret');
  assert.equal(s.book.length, 0);
});
test('a duplicate of a website tab is not treated as the website\'s', () => {
  const copy = sheet('SW Sales backup');
  copy.marks.push(['spendwise', '999999']);   // the mark came along with the copy
  copy.cells.set('1:1', 'keep');
  const s = setup({ tabs: [copy] });
  s.call('clear');
  assert.equal(copy.cells.get('1:1'), 'keep');
  assert.match(s.call('mirror', { tables: [table([], 'SW Sales backup')] }).error, /already exists/);
});
test('the old test action is refused, so an old script and a new one never look alike', () => {
  assert.equal(setup().call('test', { tables: [] }).error, 'bad-request');
});
