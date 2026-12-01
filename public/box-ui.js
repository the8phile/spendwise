/* iPhone Home Screen box: the setup screen, and the summary behind the figures an iPhone
 * shortcut shows. The key is shown once and is never written to browser storage. */
var homeBox = boxFresh('');
function boxFresh(account) { return { account: account, data: null, key: '', shown: '', sent: '', message: '', busy: false, timer: null }; }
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
/* The address never holds the key: the shortcut sends the key in a header. */
function boxAddress() { return location.origin + '/api/box/text' + (currentLang() === 'fr' ? '?lang=fr' : ''); }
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
  if (s.data && s.data.on && !confirm(t('Make a new key? The old one stops working.'))) return;
  return boxDo(async function (s) {
    var out = await api('POST', '/box');
    s.key = out.key; s.shown = ''; s.sent = ''; s.data = { on: true, saved_at: '' };
    boxDraw();   // on screen before the first save, which may be slow
    await boxSend();
    s.data = await api('GET', '/box');
  });
}
function boxOff() {
  return boxDo(async function (s) { await api('DELETE', '/box'); s.key = ''; s.shown = ''; s.sent = ''; s.data = { on: false, saved_at: '' }; });
}
/* what: 'address', or 'key' for the whole header value. */
function boxCopy(what) {
  var text = what === 'key' ? 'Bearer ' + boxMine().key : boxAddress();
  var show = function () {   // clipboard refused: copy by hand
    boxMine().shown = text;
    var area = document.getElementById('box-text');
    if (area) { area.value = text; area.style.display = ''; area.select(); }
  };
  try { navigator.clipboard.writeText(text).then(function () { toast(t('Copied')); }, show); }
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
  var secret = s.key ? '<div>' + t('Copy both now: the key is shown only this once.') + '</div>'
    + '<button class="btn-primary" style="width:100%" onclick="boxCopy(\'address\')">' + t('Copy address') + '</button>'
    + '<button class="btn-primary" style="width:100%" onclick="boxCopy(\'key\')">' + t('Copy key') + '</button>'
    + '<textarea class="f-input" id="box-text" rows="3" readonly' + (s.shown ? '' : ' style="display:none"') + ' translate="no"></textarea>' : '';
  var buttons = s.data.on
    ? '<button class="btn-ghost"' + off + ' onclick="boxCreate()">' + t('Make a new key') + '</button><button class="btn-ghost"' + off + ' onclick="boxOff()">' + t('Turn off the box') + '</button>'
    : '<button class="btn-primary" style="width:100%"' + off + ' onclick="boxCreate()">' + t('Create key') + '</button>';
  view.innerHTML = head + message
    + '<div class="card cm-form" style="margin-bottom:12px"><div>' + state + '</div>' + secret + buttons
    + '<div class="nr-desc">' + t('The key can read these totals: do not share it. Anyone using your unlocked phone can open the shortcut.') + '</div></div>'
    + '<div class="card cm-form"><div>' + t('1. In the Shortcuts app, tap +, add the action “Get Contents of URL” and paste the address.') + '</div>'
    + '<div>' + t('2. Tap the arrow on that action, open Headers and add one: name Authorization, value the copied key.') + '</div>'
    + '<div>' + t('3. Add the action “Show Result”.') + '</div>'
    + '<div>' + t('4. Name the shortcut SpendWise and tap Done.') + '</div>'
    + '<div>' + t('5. Add a Shortcuts widget to the Home Screen and choose SpendWise.') + '</div></div>';
  if (s.shown) document.getElementById('box-text').value = s.shown;
  translateDom(view);
}
async function boxLoad() {
  var s = boxMine();
  try { s.data = await api('GET', '/box'); } catch (e) { s.message = boxProblem(e); }
  boxDraw();
}
CM_PAGES.box = function () { var s = boxMine(); if (!s.busy) { s.message = ''; s.key = ''; s.shown = ''; } boxDraw(); if (cloudSignedIn()) boxLoad(); };
