// SpendWise to Google Sheets.
// In your sheet: Extensions, Apps Script, replace everything with this file, then
// Deploy, New deployment, Web app. Execute as: Me. Who has access: Anyone.
// Keep the web app address and this file private: together they can add rows.
var SECRET = '__SECRET__';
var RECORD_TAB = { name: 'Backup Daily ChipsMe Record', header: 10, nameColumn: 3, expect: { 3: 'NAME', 5: 'Packets' } };
var PENDING_TAB = { name: 'Pending List', header: 5, nameColumn: 2, expect: { 1: 'Date', 2: 'Clients Names' } };
var PIECE_PRICE = 100, PIECES_PER_PACKET = 25, RETAIL_PRICE = 2500;   // change here if prices change

function doPost(e) {
  return ContentService.createTextOutput(JSON.stringify(handle(e))).setMimeType(ContentService.MimeType.JSON);
}
function fail(error) { return { ok: false, error: error }; }
function handle(e) {
  var body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return fail('bad-request'); }
  // The unfilled placeholder is short; a real code from the app is over 40 characters.
  if (!body || SECRET.length < 20 || body.secret !== SECRET) return fail('wrong-secret');
  var book = SpreadsheetApp.getActiveSpreadsheet();
  var problem = checkTab(book, RECORD_TAB) || checkTab(book, PENDING_TAB);
  if (problem) return fail(problem);
  if (body.action === 'test') return { ok: true, accepted: [] };
  if (body.action !== 'send' || !Array.isArray(body.records)) return fail('bad-request');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return fail('busy');
  try { return { ok: true, accepted: write(book, body.records) }; }
  catch (err) { return fail(String(err.message || err).slice(0, 200)); }   // rows already written are marked
  finally { SpreadsheetApp.flush(); lock.releaseLock(); }
}
function checkTab(book, tab) {
  var sheet = book.getSheetByName(tab.name);
  if (!sheet) return 'Missing tab: ' + tab.name;
  for (var column in tab.expect) {
    var found = String(sheet.getRange(tab.header, Number(column)).getValue()).trim().toLowerCase();
    if (found !== tab.expect[column].toLowerCase()) {
      return 'Unexpected header in ' + tab.name + ', row ' + tab.header + ', column ' + column;
    }
  }
  return '';
}
/* The next row is the one after the last row that has a name. A note on a named row
 * shows a record that is already there; a note without a name is a write that failed. */
function openTab(book, tab) {
  var sheet = book.getSheetByName(tab.name), count = Math.max(sheet.getLastRow() - tab.header, 0);
  var next = tab.header + 1, seen = {};
  if (count) {
    var names = sheet.getRange(tab.header + 1, tab.nameColumn, count, 1), notes = names.getNotes();
    names.getValues().forEach(function (v, i) {
      if (String(v[0]).trim() === '') return;
      next = tab.header + 2 + i;
      if (notes[i][0]) seen[notes[i][0]] = true;
    });
  }
  return { sheet: sheet, next: next, seen: seen, column: tab.nameColumn };
}
/* Writes one new row. Nothing is ever overwritten: every cell it will use must be empty.
 * The note goes first, so a failed write is retried into the same row, not a second one. */
function put(tab, mark, from, values) {
  var row = tab.next;
  if (row > tab.sheet.getMaxRows()) tab.sheet.insertRowsAfter(tab.sheet.getMaxRows(), 50);
  // On the record tab the check starts at the name: column B may hold a pre-filled date.
  var check = Math.max(from, tab.column === 3 ? 3 : 1);
  var cells = tab.sheet.getRange(row, check, 1, from + values.length - check);
  var used = cells.getValues()[0].concat(cells.getFormulas()[0]).some(function (v) { return v !== ''; });
  if (used || cells.isPartOfMerge()) throw new Error('Row ' + row + ' in ' + tab.sheet.getName() + ' is not empty');
  tab.sheet.getRange(row, tab.column).setNote(mark);
  var formulaRow = values.map(function (v) { return typeof v === 'function' ? v(row) : v; });
  tab.sheet.getRange(row, from, 1, formulaRow.length).setValues([formulaRow]);
  tab.next++;
  tab.seen[mark] = true;
}
/* Typed text must never run as a formula. */
function text(value) {
  var v = String(value == null ? '' : value).trim().slice(0, 100);
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}
function number(value) { var n = Number(value); return n > 0 && isFinite(n) ? n : 0; }
function day(value) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}
function addDebt(tab, mark, date, name, price, given, remark) {
  if (tab.seen[mark]) return;
  var left = function (row) { return '=C' + row + '-D' + row; };
  put(tab, mark, 1, [date, text(name) || 'Walk-in', price, given, left, remark]);
}
function write(book, records) {
  var sales = openTab(book, RECORD_TAB), debts = openTab(book, PENDING_TAB), accepted = [];
  records.forEach(function (r) {
    if (!r || !/^[A-Za-z0-9_-]{1,64}$/.test(r.id) || (r.type !== 'sale' && r.type !== 'payment') || !day(r.date)) return;
    var mark = 'spendwise:' + r.id, date = day(r.date), amount = number(r.amount), paid = number(r.paid);
    if (r.type === 'payment') {
      addDebt(debts, mark, date, r.name, 0, amount, 'Payment');
    } else {
      if (!sales.seen[mark]) {
        var packets = number(r.packets), full = packets * RETAIL_PRICE;
        // Columns B to L. Column A keeps the sheet's own ID.
        put(sales, mark, 2, [date, text(r.name) || 'Walk-in', text(r.product), packets, PIECE_PRICE,
          packets * PIECES_PER_PACKET, full, full - amount, amount, number(r.gain), paid >= amount ? 'Approved' : 'Pending']);
      }
      // Paying more than the sale lowers the debt, so it gets a row too (money left below zero).
      if (paid !== amount) addDebt(debts, mark, date, r.name, amount, paid, paid > amount ? 'Overpaid' : 'Pending');
    }
    accepted.push(r.id);
  });
  return accepted;
}
