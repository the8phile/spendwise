// SpendWise to Google Sheets.
// In your sheet: Extensions, Apps Script, replace everything with this file, then
// Deploy, New deployment, Web app. Execute as: Me. Who has access: Anyone.
// Keep the web app address and this file private: together they can rewrite the SW tabs.
// The website decides the columns, so a later column change needs no new paste.
var SECRET = '__SECRET__';
var MARK = 'spendwise';                // put on every tab this script creates, with the tab's own id
var NAME = /^SW [A-Za-z ]{1,40}$/;     // no other tab is ever written

function doPost(e) {
  return ContentService.createTextOutput(JSON.stringify(handle(e))).setMimeType(ContentService.MimeType.JSON);
}
function fail(error) { return { ok: false, error: error }; }
function handle(e) {
  var body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return fail('bad-request'); }
  // The unfilled placeholder is short; a real code from the app is over 40 characters.
  if (!body || SECRET.length < 20 || body.secret !== SECRET) return fail('wrong-secret');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return fail('busy');
  try { return act(SpreadsheetApp.getActiveSpreadsheet(), body); }
  catch (err) { return fail(String(err.message || err).slice(0, 200)); }
  finally { SpreadsheetApp.flush(); lock.releaseLock(); }
}
function act(book, body) {
  var action = body.action, tables = body.tables;
  if (action !== 'check' && action !== 'mirror' && action !== 'clear') return fail('bad-request');
  if (action !== 'clear') {
    if (!Array.isArray(tables) || !tables.every(function (t) { return valid(t, action === 'mirror'); })) return fail('bad-request');
    for (var i = 0; i < tables.length; i++) {   // check every name before writing any
      var found = book.getSheetByName(tables[i].name);
      if (found && !marked(found)) return fail('Tab ' + tables[i].name + ' already exists and was not created by SpendWise');
    }
  }
  if (action === 'check') return { ok: true };
  var store = PropertiesService.getScriptProperties(), built = String(body.built || '');
  if (built < (store.getProperty('built') || '')) return { ok: true, stale: true };   // a slower, older send
  if (action === 'clear') {
    book.getSheets().filter(function (s) { return NAME.test(s.getName()) && marked(s); })
      .forEach(function (s) { s.clearContents(); });
  } else {
    var updated = Utilities.formatDate(new Date(), book.getSpreadsheetTimeZone(), 'yyyy-MM-dd HH:mm');
    tables.forEach(function (t) { write(book, t, updated); });
  }
  store.setProperty('built', built);
  return { ok: true };
}
function valid(t, full) {
  return !!t && NAME.test(t.name) && (!full || (Array.isArray(t.headers) && t.headers.length > 0
    && Array.isArray(t.rows) && t.rows.every(Array.isArray)));
}
function marked(sheet) {
  var id = String(sheet.getSheetId());   // a duplicated tab keeps the mark but gets its own id
  return sheet.getDeveloperMetadata().some(function (m) { return m.getKey() === MARK && m.getValue() === id; });
}
/* Dates become dates, numbers stay numbers, all other text is forced to text. */
function cell(v) {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (v === undefined || v === null || v === '') return '';
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : "'" + String(v).slice(0, 500);
}
function write(book, table, updated) {
  var sheet = book.getSheetByName(table.name);
  if (!sheet) {
    sheet = book.insertSheet(table.name);
    sheet.addDeveloperMetadata(MARK, String(sheet.getSheetId()));
    sheet.setFrozenRows(4);
  }
  var width = Math.max(table.headers.length, 2);
  var values = [['Do not type in this tab, it is rewritten'], ['Last updated: ' + updated], [], table.headers]
    .concat(table.rows).map(function (row) {
      var out = [];
      for (var i = 0; i < width; i++) out.push(cell(row[i]));
      return out;
    });
  if (values.length > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), values.length - sheet.getMaxRows());
  if (width > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), width - sheet.getMaxColumns());
  sheet.clearFormats();
  sheet.getRange(1, 1, values.length, width).setValues(values);
  var rows = sheet.getMaxRows(), columns = sheet.getMaxColumns();
  if (rows > values.length) sheet.getRange(values.length + 1, 1, rows - values.length, columns).clearContent();
  if (columns > width) sheet.getRange(1, width + 1, values.length, columns - width).clearContent();
}
