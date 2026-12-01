/* iPhone Home Screen box: the setup screen and the summary the box reads. The key is
 * shown once, inside the script, and is never written to browser storage. */
var homeBox = boxFresh('');
function boxFresh(account) { return { account: account, data: null, script: '', shown: false, sent: '', message: '', busy: false, timer: null }; }
function boxMine() {
  if (homeBox.account !== prefsAccount()) { clearTimeout(homeBox.timer); homeBox = boxFresh(prefsAccount()); }
  return homeBox;
}
/* The numbers the money screens show. */
function boxSummary() {
  var x = mnTotals(), month = today().slice(0, 7), earned = mnMonth(month);
  return { account: prefsAccount(), net: x.net, savings: x.savings, owed: x.owed, month: month, month_earned: earned.total, month_cashback: earned.cashback };
}
/* True only when both record stores reached the server with nothing left waiting, so a
 * phone with old or unsent records cannot replace newer figures. */
async function boxSynced() {
  var done = await Promise.all([cloudSync(), cmStore.sync()]);
  return !!(done[0] && done[1]) && !cmStore.unsynced() && !pendingDeletes().length;
}
async function boxSend() {
  var s = boxMine();
  if (!cloudSignedIn() || !navigator.onLine) return;
  // "Off" is asked again each time: it may have been switched on from another device.
  if (!s.data || !s.data.on) s.data = await api('GET', '/box');
  if (!s.data.on) { s.sent = ''; return; }
  // Unchanged figures cost no sync, and never replace what another device saved since.
  if (s.sent === JSON.stringify(boxSummary()) || !(await boxSynced()) || s !== boxMine()) return;
  var summary = boxSummary();
  try { await api('PUT', '/box/summary', summary); }
  catch (e) { if (e.status === 409) { s.data = null; s.sent = ''; } throw e; }   // switched off elsewhere
  s.sent = JSON.stringify(summary);
  if (s.data) s.data.saved_at = new Date().toISOString();
  boxDraw();
}
/* After a change or a sync: save 5 seconds after the last one. */
function boxAuto() {
  var s = boxMine();
  clearTimeout(s.timer);
  s.timer = setTimeout(function () { boxSend().catch(function () {}); }, 5000);
}
function boxLabels() {
  return { net: t('Net worth'), month: t('this month'), today: t('Today'), packets: t('packets'), sales: t('Sales'),
    profit: t('profit'), none: t('No sales recorded today.'), owed: t('Owed to me'), savings: t('Savings'),
    cashback: t('cashback'), saved: t('App saved'), offline: t('No connection'),
    stopped: t('This script no longer works. Copy a new one from SpendWise.'),
    waiting: t('Open SpendWise once, then try again.'), locale: currentLang() === 'fr' ? 'fr-FR' : 'en-GB' };
}
function boxScript(template, key) {
  var fill = { __URL__: location.origin, __KEY__: key, __LABELS__: JSON.stringify(boxLabels()) };
  return template.replace(/__URL__|__KEY__|__LABELS__/g, function (mark) { return fill[mark]; });
}
function boxProblem(e) {
  return e.status === 401 ? t('Log in again to use the box.') : t('That did not work. Check your connection and try again.');
}
async function boxDo(work) {
  var s = boxMine();
  if (s.busy) return;
  s.busy = true; s.message = ''; boxDraw();
  try { await work(s); } catch (e) { s.message = boxProblem(e); }
  s.busy = false; boxDraw();
}
function boxCreate() {
  var s = boxMine();
  if (s.data && s.data.on && !confirm(t('Make a new script? The old one stops working.'))) return;
  return boxDo(async function (s) {
    var reply = await fetch('/home-box.js');   // read first: a failure here must not stop the old box
    if (!reply.ok) throw new Error();
    var template = await reply.text();
    if (s !== boxMine()) return;   // another account signed in meanwhile
    var out = await api('POST', '/box');
    s.script = boxScript(template, out.key); s.shown = false; s.sent = ''; s.data = { on: true, saved_at: '' };
    boxDraw();   // on screen before the first save, which may be slow
    await boxSend();
    s.data = await api('GET', '/box');
  });
}
function boxOff() {
  return boxDo(async function (s) { await api('DELETE', '/box'); s.script = ''; s.sent = ''; s.data = { on: false, saved_at: '' }; });
}
function boxCopy() {
  var show = function () {   // clipboard refused: copy by hand
    boxMine().shown = true;
    var area = document.getElementById('box-script');
    if (area) { area.style.display = ''; area.select(); }
  };
  try { navigator.clipboard.writeText(boxMine().script).then(function () { toast(t('Script copied')); }, show); }
  catch (e) { show(); }
}
function boxDraw() {
  var page = document.getElementById('p-box');
  if (!page.classList.contains('active')) return;
  var s = boxMine(), view = document.getElementById('box-view'), head = cmHead(t('Home Screen box'), 'money-settings');
  var message = s.message ? '<div class="card" style="margin-bottom:12px" role="status">' + escHtml(s.message) + '</div>' : '';
  if (!cloudSignedIn()) { view.innerHTML = head + '<div class="card">' + t('Log in with an account to use the box.') + '</div>'; translateDom(view); return; }
  if (!s.data) { view.innerHTML = head + (message || '<div class="card">' + t('Checking…') + '</div>'); translateDom(view); return; }
  var off = s.busy ? ' disabled' : '';
  var state = !s.data.on ? t('The box is off.') : !s.data.saved_at ? t('Waiting for the first save.')
    : t('Figures last saved: {when}', { when: new Date(s.data.saved_at.replace(/\.\d+/, '')).toLocaleString(appLocale()) });
  var script = s.script ? '<div>' + t('Copy it now: the script is shown only this once.') + '</div>'
    + '<button class="btn-primary" style="width:100%" onclick="boxCopy()">' + t('Copy script') + '</button>'
    + '<textarea class="f-input" id="box-script" rows="6" readonly' + (s.shown ? '' : ' style="display:none"') + ' translate="no"></textarea>' : '';
  var buttons = s.data.on
    ? '<button class="btn-ghost"' + off + ' onclick="boxCreate()">' + t('Make a new script') + '</button><button class="btn-ghost"' + off + ' onclick="boxOff()">' + t('Turn off the box') + '</button>'
    : '<button class="btn-primary" style="width:100%"' + off + ' onclick="boxCreate()">' + t('Create script') + '</button>';
  view.innerHTML = head + message
    + '<div class="card cm-form" style="margin-bottom:12px"><div>' + state + '</div>' + script + buttons
    + '<div class="nr-desc">' + t('The script holds a private key: do not share it. Anyone who sees your Home Screen can read the amounts.') + '</div></div>'
    + '<div class="card cm-form"><div>' + t('1. Install Scriptable from the App Store.') + '</div>'
    + '<div>' + t('2. In Scriptable, tap +, paste the script and name it SpendWise.') + '</div>'
    + '<div>' + t('3. On the Home Screen, add a Scriptable widget in the medium size.') + '</div>'
    + '<div>' + t('4. Edit the widget and choose the SpendWise script.') + '</div></div>';
  if (s.script) document.getElementById('box-script').value = s.script;
  translateDom(view);
}
async function boxLoad() {
  var s = boxMine();
  try { s.data = await api('GET', '/box'); } catch (e) { s.message = boxProblem(e); }
  boxDraw();
}
CM_PAGES.box = function () { var s = boxMine(); if (!s.busy) { s.message = ''; s.script = ''; } boxDraw(); if (cloudSignedIn()) boxLoad(); };
