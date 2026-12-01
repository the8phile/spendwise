/* Google Sheets: setup screen and automatic sending. Settings live on the server
 * only, so nothing here is written to browser storage. */
var sheets = sheetsFresh('');
function sheetsFresh(account) { return { account: account, data: null, message: '', busy: false, at: 0, timer: null }; }
function sheetsMine() {
  if (sheets.account !== prefsAccount()) { clearTimeout(sheets.timer); sheets = sheetsFresh(prefsAccount()); }
  return sheets;
}
function sheetsActive() { return document.getElementById('p-sheets').classList.contains('active'); }
function sheetsProblem(e) {
  if (!e.status) return t('No internet connection. Try again when you are online.');
  if (e.status === 401) return t('Log in again to use sheet sync.');
  if (e.message === 'wrong-secret') return t('Wrong secret code. Copy the script again and deploy it again.');
  if (e.message === 'busy') return t('The sheet is busy. Try again shortly.');
  if (e.status === 422) return t('Use the web app address that starts with https://script.google.com and ends with /exec.');
  var msg = String(e.message), m;   // a short message from the server or the script
  if ((m = /^Missing tab: (.+)$/.exec(msg))) return t('Missing tab: {tab}', { tab: m[1] });
  if ((m = /^Unexpected header in (.+), row (\d+), column (\d+)$/.exec(msg))) return t('Unexpected header in {tab}, row {row}, column {column}', { tab: m[1], row: m[2], column: m[3] });
  if ((m = /^Row (\d+) in (.+) is not empty$/.exec(msg))) return t('Row {row} in {tab} is not empty. Nothing was overwritten. Clear that row.', { row: m[1], tab: m[2] });
  if ((m = /^The sheet script answered (\d+)$/.exec(msg))) return t('The sheet script answered {status}', { status: m[1] });
  return t(msg);
}
/* One call for this account; null if the account changed meanwhile. */
async function sheetsCall(method, path, body) {
  var mine = sheetsMine(), out = await api(method, path, body);
  return mine === sheetsMine() ? out : null;
}
async function sheetsLoad() {
  var mine = sheetsMine();
  try { var data = await sheetsCall('GET', '/sheets'); if (data) mine.data = data; }
  catch (e) { mine.message = sheetsProblem(e); }
  sheetsDraw();
}
function sheetsStatusHtml(d) {
  var when = d.last_sent_at ? new Date(d.last_sent_at).toLocaleString(appLocale()) : t('Never');
  return '<div class="set-list">' + mnLine(t('Last sent'), escHtml(when)) + mnLine(t('Records waiting'), Number(d.waiting) || 0) + '</div>'
    + (d.last_error ? '<div class="card" style="margin-bottom:12px;color:var(--red)">' + escHtml(sheetsProblem({ status: 502, message: d.last_error })) + '</div>' : '');
}
function sheetsDraw() {
  if (!sheetsActive()) return;
  var s = sheetsMine(), box = document.getElementById('sheets-box'), head = cmHead('Google Sheets', 'money-settings');
  var message = s.message ? '<div class="card" style="margin-bottom:12px" role="status">' + escHtml(s.message) + '</div>' : '';
  if (!cloudSignedIn()) { box.innerHTML = head + '<div class="card">' + t('Log in with an account to use sheet sync.') + '</div>'; translateDom(box); return; }
  if (!s.data) { box.innerHTML = head + (message || '<div class="card">' + t('Checking…') + '</div>'); translateDom(box); return; }
  var d = s.data, off = s.busy ? ' disabled' : '';
  box.innerHTML = head + message
    + '<div class="card cm-form" style="margin-bottom:12px"><b>' + t('Set up') + '</b><ol style="margin:0;padding-left:18px">'
    + [t('Make a copy of your sheet and test there first.'), t('Copy the script below.'),
       t('In the sheet, open Extensions, then Apps Script. Paste the script and save.'),
       t('Choose Deploy, New deployment, Web app. Execute as yourself, access for anyone.'),
       t('Paste the web app address here, save, test the connection, then turn sync on.'),
       t('Before switching to your real sheet, delete test records in the app.')].map(function (x) { return '<li>' + x + '</li>'; }).join('')
    + '</ol><button class="btn-ghost" onclick="sheetsCopy()">' + t('Copy script') + '</button>'
    + '<textarea class="f-input" id="sheets-script" rows="6" readonly style="display:none" translate="no"></textarea>'
    + '<div class="nr-desc">' + t('Keep the address and the script private.') + '</div></div>'
    + '<div class="card cm-form" style="margin-bottom:12px"><label class="f-label" for="sheets-url">' + t('Web app address') + '</label><input class="f-input" id="sheets-url" type="url" autocomplete="off" maxlength="300" placeholder="https://script.google.com/macros/s/…/exec">'
    + '<label class="f-label" for="sheets-since">' + t('Send records dated from') + '</label><input class="f-input" id="sheets-since" type="date">'
    + '<label class="set-row">' + t('Sync on') + '<span class="switch"><input type="checkbox" id="sheets-on"><span></span></span></label>'
    + '<div class="ag-error"></div><button class="btn-primary" style="width:100%"' + off + ' onclick="sheetsSave()">' + t('Save changes') + '</button>'
    + '<button class="btn-ghost"' + off + ' onclick="sheetsTest()">' + t('Test connection') + '</button>'
    + '<button class="btn-ghost"' + off + ' onclick="sheetsSend()">' + t('Send now') + '</button></div>'
    + sheetsStatusHtml(d)
    + '<div class="nr-desc">' + t('Only ChipsMe sales and payments are sent. Editing or deleting in the app does not change the sheet.') + '</div>';
  var form = s.form || { url: d.url, since: d.since || today(), enabled: d.enabled };
  document.getElementById('sheets-url').value = form.url;
  document.getElementById('sheets-since').value = form.since;
  document.getElementById('sheets-on').checked = form.enabled;
  translateDom(box);
}
CM_PAGES.sheets = function () { var s = sheetsMine(); s.message = ''; s.form = null; sheetsDraw(); if (cloudSignedIn()) sheetsLoad(); };
function sheetsForm() {
  return { url: cmVal('sheets-url'), since: cmVal('sheets-since') || today(), enabled: document.getElementById('sheets-on').checked };
}
/* Runs one button's work; what the owner typed survives the redraw. */
async function sheetsDo(work) {
  var s = sheetsMine();
  if (s.busy || !s.data) return;
  s.form = sheetsForm(); s.busy = true; s.message = ''; sheetsDraw();
  try { await work(s); } catch (e) { s.message = sheetsProblem(e); }
  s.busy = false; sheetsDraw();
}
function sheetsSave() {
  return sheetsDo(async function (s) {
    var wanted = s.form.enabled, data = await sheetsCall('PUT', '/sheets', s.form);
    if (!data) return;
    s.data = data; s.form = null;
    s.message = wanted && !data.enabled ? t('Saved. Test the connection, then turn sync on.') : t('Saved');
    if (data.enabled) sheetsAuto();
  });
}
function sheetsTest() {
  return sheetsDo(async function (s) {
    if (s.form.url !== s.data.url) { s.message = t('Save the address first.'); return; }
    if (await sheetsCall('POST', '/sheets/test')) s.message = t('Connected. Your tabs were found.');
  });
}
function sheetsSend() {
  return sheetsDo(async function (s) {
    try {
      var out = await sheetsCall('POST', '/sheets/send');
      if (out) s.message = t('{n} records sent.', { n: out.sent });
    } finally {
      var data = await sheetsCall('GET', '/sheets');
      if (data) s.data = data;
    }
  });
}
function sheetsCopy() {
  var s = sheetsMine();
  if (!s.data) return;
  var secret = s.data.secret;
  var source = fetch('/sheets-script.gs').then(function (r) { if (!r.ok) throw new Error(); return r.text(); })
    .then(function (text) { return text.split('__SECRET__').join(secret); });
  var show = function () {   // clipboard refused: show it to copy by hand
    source.then(function (text) { var box = document.getElementById('sheets-script'); if (!box) return; box.style.display = ''; box.value = text; box.select(); })
      .catch(function () { toast(t('Could not load the script.'), '⚠️'); });
  };
  // Safari allows copying only when started by the tap, so hand the clipboard a promise.
  try {
    navigator.clipboard.write([new ClipboardItem({ 'text/plain': source.then(function (text) { return new Blob([text], { type: 'text/plain' }); }) })])
      .then(function () { toast(t('Script copied')); }, show);
  } catch (e) { show(); }
}
/* After records reach the server: send them on, at most once every 15 seconds. */
function sheetsAuto() {
  var s = sheetsMine();
  if (s.timer || !cloudSignedIn() || !navigator.onLine) return;
  s.timer = setTimeout(async function () {
    s.timer = null;
    if (s !== sheetsMine() || !cloudSignedIn()) return;
    s.at = Date.now();
    try {
      // "Off" is asked again each time: it may have been switched on from another device.
      if (!s.data || !s.data.enabled) { var data = await sheetsCall('GET', '/sheets'); if (!data) return; s.data = data; }
      if (!s.data.enabled) return;
      var out = await sheetsCall('POST', '/sheets/send');
      if (out && out.sent && out.waiting) sheetsAuto();
    } catch (e) { if (e.status === 409) s.data = null; }   // switched off elsewhere; the screen shows errors
  }, Math.max(0, 15000 - (Date.now() - s.at)));
}
