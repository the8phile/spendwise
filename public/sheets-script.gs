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
/* The next free row is the one after the last row that has a name. Notes show what is already there. */
function openTab(book, tab) {
  var sheet = book.getSheetByName(tab.name), count = Math.max(sheet.getLastRow() - tab.header, 0);
  var next = tab.header + 1, seen = {};
  if (count) {
    var names = sheet.getRange(tab.header + 1, tab.nameColumn, count, 1);
    names.getValues().forEach(function (v, i) { if (String(v[0]).trim() !== '') next = tab.header + 2 + i; });
    names.getNotes().forEach(function (n) { if (n[0]) seen[n[0]] = true; });
  }
  return { sheet: sheet, next: next, seen: seen, column: tab.nameColumn };
}
function claim(tab, mark) {
  var row = tab.next++;
  if (row > tab.sheet.getMaxRows()) tab.sheet.insertRowsAfter(tab.sheet.getMaxRows(), 50);
  tab.seen[mark] = true;
  return row;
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
  var row = claim(tab, mark);
  tab.sheet.getRange(row, 1, 1, 4).setValues([[date, text(name), price, given]]);
  tab.sheet.getRange(row, 5).setFormula('=C' + row + '-D' + row);
  tab.sheet.getRange(row, 6).setValue(remark);
  tab.sheet.getRange(row, tab.column).setNote(mark);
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
        var row = claim(sales, mark), packets = number(r.packets), full = packets * RETAIL_PRICE;
        // Columns B to L. Column A keeps the sheet's own ID.
        sales.sheet.getRange(row, 2, 1, 11).setValues([[date, text(r.name), text(r.product), packets, PIECE_PRICE,
          packets * PIECES_PER_PACKET, full, full - amount, amount, number(r.gain), paid >= amount ? 'Approved' : 'Pending']]);
        sales.sheet.getRange(row, sales.column).setNote(mark);
      }
      if (paid < amount) addDebt(debts, mark, date, r.name, amount, paid, 'Pending');
    }
    accepted.push(r.id);
  });
  return accepted;
}
