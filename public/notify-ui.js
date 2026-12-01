/* Phone notifications and the savings cashback setting. The server keeps both. */
var push = pushFresh('');
function pushFresh(account) { return { account: account, data: null, device: false, message: '', busy: false, form: null }; }
function pushMine() { if (push.account !== prefsAccount()) push = pushFresh(prefsAccount()); return push; }
function pushSupported() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
function pushKey(text) {
  var s = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4));
  return Uint8Array.from(s, function (c) { return c.charCodeAt(0); });
}
async function pushSubscription() {
  if (!pushSupported()) return null;
  var reg = await navigator.serviceWorker.getRegistration();   // unlike .ready, never hangs
  return reg ? reg.pushManager.getSubscription() : null;
}
/* Also used on log out: this device must stop receiving the account's figures. */
async function pushForget() {
  var sub = await pushSubscription();
  if (!sub) return;
  try { await api('POST', '/push/unsubscribe', { endpoint: sub.endpoint }); }
  finally { await sub.unsubscribe(); }
}
function pushProblem(e) {
  if (e.status === 401) return t('Log in again to use notifications.');
  return e.status ? t(e.message) : t('That did not work. Check your connection and try again.');
}
async function pushLoad() {
  var mine = pushMine();
  try {
    var data = await api('GET', '/push'), sub = await pushSubscription();
    mine.data = data; mine.device = false;
    // The browser may hold a subscription the server no longer has: register it again before saying "on".
    if (sub && data.allowed) {
      await api('POST', '/push/subscribe', Object.assign(sub.toJSON(), { lang: currentLang() }));
      mine.device = true;
    }
  } catch (e) { mine.message = pushProblem(e); }
  pushDraw();
}
async function pushDo(work) {
  var s = pushMine();
  if (s.busy) return;
  s.busy = true; s.message = ''; pushDraw();
  try { await work(s); } catch (e) { s.message = pushProblem(e); }
  s.busy = false; pushDraw();
}
function pushOn() {
  if (!pushMine().data) return;
  var asked = Notification.requestPermission();   // iPhone asks only from inside the tap
  return pushDo(async function (s) {
    if (await asked !== 'granted') { s.message = t('Notifications were not allowed. Allow them in your phone settings.'); return; }
    var reg = await navigator.serviceWorker.ready;
    var sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushKey(s.data.public_key) });
    await api('POST', '/push/subscribe', Object.assign(sub.toJSON(), { lang: currentLang() }));
    s.device = true; s.message = t('Notifications are on for this device.');
  });
}
function pushOff() {
  return pushDo(async function (s) { await pushForget(); s.device = false; s.message = t('Notifications are off for this device.'); });
}
function pushSendTest() {
  return pushDo(async function (s) {
    var out = await api('POST', '/push/test');
    s.message = out.sent ? t('Test sent.') : t('The test could not be sent. Turn notifications off and on again.');
  });
}
function pushSaveCashback() {
  var enabled = document.getElementById('push-cash').checked, raw = cmVal('push-rate'), rate = raw ? CM.parseQty(raw) : 0;
  push.form = { enabled: enabled, rate: raw };
  if (!(rate >= 0 && rate <= 100) || (enabled && !(rate > 0))) { push.message = t('Enter a rate above 0 and at most 100.'); return pushDraw(); }
  return pushDo(async function (s) {
    s.data.cashback = await api('PUT', '/push/cashback', { enabled: enabled, rate: rate });
    s.form = null; s.message = t('Saved');
  });
}
function pushDraw() {
  var page = document.getElementById('p-push');
  if (!page.classList.contains('active')) return;
  var s = pushMine(), box = document.getElementById('push-box'), head = cmHead(t('Phone notifications'), 'money-settings');
  var message = s.message ? '<div class="card" style="margin-bottom:12px" role="status">' + escHtml(s.message) + '</div>' : '';
  if (!cloudSignedIn()) { box.innerHTML = head + '<div class="card">' + t('Log in with an account to use notifications.') + '</div>'; translateDom(box); return; }
  if (!s.data) { box.innerHTML = head + (message || '<div class="card">' + t('Checking…') + '</div>'); translateDom(box); return; }
  if (s.data.allowed === false) { box.innerHTML = head + '<div class="card">' + t('Notifications are not enabled for this account') + '</div>'; translateDom(box); return; }
  var off = s.busy ? ' disabled' : '', device;
  if (!pushSupported()) device = '<div>' + t('To get notifications on an iPhone, add SpendWise to your Home Screen (Share, then Add to Home Screen) and open it from there.') + '</div>';
  else if (s.device) device = '<button class="btn-primary" style="width:100%"' + off + ' onclick="pushSendTest()">' + t('Send test') + '</button><button class="btn-ghost"' + off + ' onclick="pushOff()">' + t('Turn off notifications') + '</button>';
  else device = '<button class="btn-primary" style="width:100%"' + off + ' onclick="pushOn()">' + t('Turn on notifications') + '</button>';
  box.innerHTML = head + message
    + '<div class="card cm-form" style="margin-bottom:12px">' + device + '<div class="nr-desc">' + t('Amounts show on the locked screen unless your phone hides notification previews.') + '</div></div>'
    + '<div class="card cm-form"><b>' + t('Daily savings cashback') + '</b><label class="set-row">' + t('Cashback on') + '<span class="switch"><input type="checkbox" id="push-cash"><span></span></span></label>'
    + '<label class="f-label" for="push-rate">' + t('Yearly rate (%)') + '</label><input class="f-input" id="push-rate" type="text" inputmode="decimal" autocomplete="off">'
    + '<button class="btn-primary" style="width:100%"' + off + ' onclick="pushSaveCashback()">' + t('Save changes') + '</button>'
    + '<div class="nr-desc">' + t('Each morning the cashback is added to your savings. It is an estimate: check it against your savings account.') + '</div></div>';
  var form = s.form || { enabled: s.data.cashback.enabled, rate: s.data.cashback.rate || '' };
  document.getElementById('push-cash').checked = form.enabled;
  document.getElementById('push-rate').value = form.rate;
  translateDom(box);
}
CM_PAGES.push = function () { var s = pushMine(); s.message = ''; s.form = null; pushDraw(); if (cloudSignedIn()) pushLoad(); };
