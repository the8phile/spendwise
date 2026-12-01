/* Command screen: one typed or spoken sentence becomes rows to check, then save.
 * Row logic is in CMD; nothing is saved before "Save all". */
var CMD_LABEL = { sale: 'Sale', payment: 'Payment', restock: 'Restock', loss: 'Loss', chips_expense: 'Expense',
  capital_in: 'Money put in', venture_income: 'Income', venture_cost: 'Cost', venture_repay: 'Capital repayment',
  savings_deposit: 'Deposit', savings_withdraw: 'Withdrawal', personal_expense: 'Expense', personal_income: 'Income' };
var CMD_PROBLEM = { person: 'Choose a person.', packets: 'Enter the number of packets.', amount: 'Enter a valid amount.',
  paid: 'Enter a valid amount.', remainder: 'The named packets are more than the total.',
  stock: 'This is more than your recorded stock.', savings: 'This is more than your recorded savings.', product: 'Check the product.',
  date: 'Enter a valid date.' };
var cmd = cmdFresh('');
var cmdStatus = null;     // { token, allowed, commands, voice } or { token, error }
var cmdRecorder = null, cmdListener = null;

function cmdFresh(account) { return { account: account, text: '', rows: [], unclear: '', message: '', busy: false }; }
/* Drafts belong to one account. */
function cmdMine() { if (cmd.account !== prefsAccount()) cmd = cmdFresh(prefsAccount()); }
function cmdActive() { return document.getElementById('p-command').classList.contains('active'); }
function cmdLang() { return currentLang() === 'fr' ? 'fr-FR' : 'en-US'; }
function cmdContext() {
  var d = cmData();
  return { today: today(), products: d.products,
    contacts: d.contacts.map(function (c) { return { contact_id: c.contact_id, name: unescHtml(c.name) }; }),
    categories: Object.keys(categories), stock: function (key) { return CM.stock(d.entries, key); }, savings: MN.savings(mnRows()) };
}
function cmdWhyNot() {
  if (!cloudSignedIn()) return t('Log in with an account to use commands.');
  if (!navigator.onLine) return t('Commands need an internet connection.');
  if (!cmdStatus || cmdStatus.token !== apiToken()) return t('Checking…');
  if (cmdStatus.error) return t('Could not reach the server. Try again.');
  if (!cmdStatus.allowed) return t('AI features are not enabled for this account.');
  if (!cmdStatus.commands) return t('Commands are not set up yet.');
  return '';
}
function cmdLoadStatus() {
  var token = apiToken();
  if (!cloudSignedIn() || !navigator.onLine || (cmdStatus && cmdStatus.token === token && !cmdStatus.error)) return;
  api('GET', '/ai/status')
    .then(function (s) { if (token === apiToken()) cmdStatus = Object.assign({ token: token }, s); },
          function () { cmdStatus = { token: token, error: true }; })
    .then(cmdDraw);
}

// ── Screen ──
function cmdOption(value, label, selected, literal) {
  return '<option' + (literal ? ' translate="no"' : '') + ' value="' + escHtml(value) + '"' + (value === selected ? ' selected' : '') + '>' + label + '</option>';
}
function cmdField(i, field, label, control) {
  return '<label class="f-label" for="cmd-' + field + i + '">' + label + '</label>' + control;
}
function cmdInput(i, field, label, value, type) {
  return cmdField(i, field, label, '<input class="f-input" id="cmd-' + field + i + '" type="' + (type || 'text') + '"' + (type ? '' : ' inputmode="decimal"')
    + ' autocomplete="off" value="' + escHtml(value) + '" onchange="cmdEdit(' + i + ',\'' + field + '\',this.value)">');
}
function cmdSelect(i, field, label, options) {
  return cmdField(i, field, label, '<select class="f-select" id="cmd-' + field + i + '" onchange="cmdEdit(' + i + ',\'' + field + '\',this.value)">' + options + '</select>');
}
function cmdPocket(spec) {
  return spec.personal ? t('Personal money') : spec.entity ? mnName(spec.entity) : '<span translate="no">ChipsMe</span>';
}
function cmdRowHtml(r, i, ctx) {
  var spec = CMD.KINDS[r.kind];
  var html = '<div class="card cm-form" style="margin-bottom:12px"><div class="card-head"><div class="card-title">' + t(CMD_LABEL[r.kind]) + ' · ' + cmdPocket(spec) + '</div>'
    + '<button class="text-link" onclick="cmdRemove(' + i + ')">' + t('Remove') + '</button></div>';
  if (spec.person) {
    var people = ctx.contacts.slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
    html += cmdSelect(i, 'who', t('Customer or seller'),
      (r.kind === 'sale' ? cmdOption('', t('Walk-in'), r.who) : cmdOption('', t('Choose…'), r.who))
      + (r.kind === 'sale' && r.person ? cmdOption('+', t('New: {name}', { name: escHtml(r.person) }), r.who, true) : '')
      + people.map(function (c) { return cmdOption(c.contact_id, escHtml(c.name), r.who, true); }).join(''))
      + (r.kind === 'payment' && !r.who && r.person ? '<div class="nr-desc" translate="no">' + escHtml(r.person) + '</div>' : '');
  }
  if (spec.product) {
    html += cmdSelect(i, 'product', t('Product'), cmData().products.map(function (p) { return cmdOption(p.product_key, escHtml(unescHtml(p.name)), r.product, true); }).join(''));
  }
  if (spec.packets) html += cmdInput(i, 'packets', t('Packets'), isNaN(r.packets) ? '' : r.packets);
  if (spec.amount) html += cmdInput(i, 'amount', t('Amount'), isNaN(r.amount) ? '' : r.amount);
  if (spec.paid) html += cmdInput(i, 'paid', t('Paid now'), isNaN(r.paid) ? '' : r.paid);
  if (r.kind === 'loss') html += '<div class="nr-desc">' + t('Amount') + ': <span id="cmd-loss' + i + '">' + money(r.amount) + '</span></div>';
  if (spec.category) {
    html += cmdSelect(i, 'category', t('Category'), ctx.categories.map(function (k) { return cmdOption(k, catLabel(k), r.category, true); }).join(''))
      + cmdInput(i, 'label', t('Description'), r.label, 'text');
  }
  html += cmdInput(i, 'date', t('Date'), r.date, 'date');
  if (r.note) html += cmdInput(i, 'note', t('Note'), r.note, 'text');   // saved with the record, so shown
  return html + '<div id="cmd-note' + i + '" role="status" style="color:' + cmdColour(r) + '">' + cmdNote(r) + '</div></div>';
}
function cmdNote(r) { var note = r.error || r.warn; return note ? (r.error ? '⛔ ' : '⚠️ ') + t(CMD_PROBLEM[note]) : ''; }
function cmdColour(r) { return r.error ? 'var(--red)' : 'var(--text2)'; }
function cmdBlocked() { return cmd.busy || !cmd.rows.length || cmd.rows.some(function (r) { return r.error; }); }
/* After an edit only figures, notes and the button change. Rebuilding the screen would
 * move the cursor, cut a half-typed date short and swallow the tap on "Save all". */
function cmdUpdate() {
  CMD.check(cmd.rows, cmdContext());
  cmd.rows.forEach(function (r, i) {
    ['packets', 'amount', 'paid'].forEach(function (f) {
      var el = document.getElementById('cmd-' + f + i);
      if (el && el !== document.activeElement && !isNaN(r[f])) el.value = r[f];
    });
    var loss = document.getElementById('cmd-loss' + i), note = document.getElementById('cmd-note' + i);
    if (loss) loss.textContent = money(r.amount);
    note.textContent = cmdNote(r); note.style.color = cmdColour(r);
  });
  document.getElementById('cmd-save').disabled = cmdBlocked();
}
function cmdDraw() {
  if (!cmdActive()) return;
  cmdMine();
  var box = document.getElementById('cmd-box'), why = cmdWhyNot(), head = cmHead(t('Command'), 'chips-sale');
  if (why) {
    box.innerHTML = head + '<div class="card" style="margin-bottom:12px">' + why + '</div><div class="set-list">'
      + cmRow('ti-package', 'ChipsMe', "nav('chips',null)") + cmRow('ti-wallet', t('Overview'), "nav('money',null)")
      + cmRow('ti-plus', t('Add expense'), "nav('add',null)") + '</div>';
    translateDom(box); return;
  }
  var ctx = cmdContext(), mic = cmdCanRecord() || cmdSR(), on = !!(cmdRecorder || cmdListener);
  if (cmd.rows.length) CMD.check(cmd.rows, ctx);
  box.innerHTML = head
    + '<div class="card cm-form" style="margin-bottom:12px"><label class="f-label" for="cmd-text">' + t('What happened?') + '</label>'
    + '<textarea class="f-input" id="cmd-text" rows="3" maxlength="500" placeholder="' + t('Example: I sold 10 packets today: Ana 4') + '" oninput="cmd.text=this.value"></textarea>'
    + '<div class="quick-row">' + cmQuick('ti-send', cmd.busy ? t('Reading…') : t('Send'), 'cmdPrime();cmdSend()', true)
    + (mic ? cmQuick(on ? 'ti-player-stop' : 'ti-microphone', on ? t('Stop') : t('Speak'), 'cmdMic()') : '') + '</div>'
    + (mic ? '' : '<div class="nr-desc">' + t('Voice is not available here. Use the microphone on your keyboard.') + '</div>')
    + '<label class="set-row">' + t('Read aloud') + '<span class="switch"><input type="checkbox"' + (cmdSpeakOn() ? ' checked' : '') + ' onchange="cmdSetSpeak(this.checked)"><span></span></span></label></div>'
    + (cmd.message ? '<div class="card" style="margin-bottom:12px" role="status">' + escHtml(cmd.message) + '</div>' : '')
    + (cmd.unclear ? '<div class="card" style="margin-bottom:12px" translate="no">' + escHtml(t('Not understood: {text}', { text: cmd.unclear })) + '</div>' : '')
    + cmd.rows.map(function (r, i) { return cmdRowHtml(r, i, ctx); }).join('')
    + (cmd.rows.length ? '<button id="cmd-save" class="btn-primary" style="width:100%"' + (cmdBlocked() ? ' disabled' : '') + ' onclick="cmdSave()">' + t('Save all') + '</button>' : '');
  document.getElementById('cmd-text').value = cmd.text;
  translateDom(box);
}
CM_PAGES.command = function () { cmdMine(); cmdDraw(); cmdLoadStatus(); };

function cmdEdit(i, field, value) {
  var r = cmd.rows[i];
  if (!r) return;
  if (field === 'packets') value = CM.parseQty(value);
  if (field === 'amount' || field === 'paid') value = CM.parseMoney(value);
  CMD.edit(r, field, value); cmdUpdate();
}
function cmdRemove(i) { cmd.rows.splice(i, 1); cmdDraw(); }

// ── Reading and saving ──
function cmdProblem(e) {
  if (e.status === 401) return t('Log in again to use commands.');
  if (e.status === 403) return t('AI features are not enabled for this account.');
  if (e.status === 503) return t('Commands are not set up yet.');
  if (e.status === 422) return t('Could not understand. Rephrase and try again.');
  if (e.status === 429) return t('The service is busy. Try again shortly.');
  return t('Something went wrong. Try again or use the other screens.');
}
function cmdSummary(rows) {
  var ctx = cmdContext();
  return CMD.saving(rows).map(function (r) {
    var spec = CMD.KINDS[r.kind], person = ctx.contacts.find(function (c) { return c.contact_id === r.who; });
    var parts = [t(CMD_LABEL[r.kind])];
    if (spec.entity) parts.push(t(unescHtml(mnSettings()[spec.entity + '_name'])));   // t() translates the default name only
    if (spec.person) parts.push(person ? person.name : r.person || t('Walk-in'));
    if (spec.packets) parts.push(t('{n} packets', { n: cmQty(r.packets || 0) }));
    if (r.amount > 0) parts.push(money(r.amount));
    return parts.join(', ');
  }).join('. ');
}
async function cmdSend() {
  cmdMine();
  var text = cmd.text.trim(), mine = cmd;
  if (!text || cmd.busy || cmdRecorder || cmdWhyNot()) return;
  // Never cut a command short: "paid 15000" must not become "paid 15".
  if (text.length > 500) { cmd.rows = []; cmd.unclear = ''; cmd.message = t('Too long. Shorten it to 500 characters.'); return cmdDraw(); }
  cmd.busy = true; cmd.message = ''; cmd.unclear = ''; cmd.rows = []; cmdDraw();
  var ctx = cmdContext(), s = mnSettings();
  var name = function (v) { return unescHtml(String(v)).slice(0, 100); };
  // A category with an over-long id would make the server refuse every command.
  var cats = ctx.categories.filter(function (k) { return k.length <= 64; }).slice(0, 100);
  try {
    var out = await api('POST', '/ai/command', {
      text: text, today: ctx.today, language: currentLang() === 'fr' ? 'fr' : 'en',
      products: ctx.products.slice(0, 50).map(function (p) { return { key: p.product_key, name: name(p.name) }; }),
      people: ctx.contacts.slice(0, 1000).map(function (c) { return c.name.slice(0, 100); }),
      categories: (cats.length ? cats : ['other']).map(function (k) { return { key: k, name: name(catLabel(k)) }; }),
      venture_name: name(s.venture_name), savings_name: name(s.savings_name) });
    if (cmd !== mine || mine.account !== prefsAccount()) return;
    cmd.rows = CMD.draft(out.actions, cmdContext());
    cmd.unclear = String(out.unclear || '');
    if (!cmd.rows.length && !cmd.unclear) cmd.message = t('Nothing to record in that sentence.');
    cmdSpeak(cmd.rows.length ? cmdSummary(cmd.rows) : cmd.unclear || cmd.message);
  } catch (e) {
    if (cmd !== mine) return;
    cmd.message = cmdProblem(e);
  } finally { mine.busy = false; }
  cmdDraw();
}
function cmdSave() {
  if (cmd.account !== prefsAccount() || cmd.busy || !cmd.rows.length) return cmdDraw();
  // Data may have synced in since the preview was drawn: save only what is on screen.
  var shown = JSON.stringify(cmd.rows);
  CMD.check(cmd.rows, cmdContext());
  if (JSON.stringify(cmd.rows) !== shown) {
    cmd.message = t('Figures changed. Check and save again.');
    toast(cmd.message, '⚠️'); return cmdDraw();
  }
  var out = CMD.records(cmd.rows, cmdContext(), cmId);
  if (!out) return cmdDraw();
  var spoken = cmdSummary(cmd.rows), count = out.entries.length + out.expenses.length;
  cmd.rows = []; cmd.text = ''; cmd.unclear = '';   // cleared first: a second tap saves nothing
  out.contacts.forEach(function (c) {
    cmStore.put('contacts', { contact_id: c.contact_id, name: escHtml(c.name), kind: c.kind, phone: '', quarter: '' });
  });
  out.entries.forEach(function (e) { e.note = escHtml(e.note); cmSaveEntry(e); });
  if (out.expenses.length) {
    var added = out.expenses.map(function (x) {
      return { id: nextExpId(), name: escHtml(x.name || unescHtml(catLabel(x.cat))), amount: x.amount, date: x.date, cat: x.cat,
        type: x.type, recur: false, freq: '', note: escHtml(x.note), method: 'cash' };
    });
    added.forEach(function (x) { expenses.push(x); });
    save(); syncBadges(); invalidatePlanner(); runDetector();
    added.forEach(cloudSaveExpense);
  }
  cmd.message = t(count === 1 ? '1 record saved.' : '{n} records saved.', { n: count });
  cmdSpeak(cmd.message + ' ' + spoken);
  toast(t('Saved')); cmdDraw();
}

// ── Voice ──
function cmdSpeakOn() { try { return localStorage.getItem('sw_speak') === '1'; } catch (e) { return false; } }
function cmdSetSpeak(on) {
  try { localStorage.setItem('sw_speak', on ? '1' : '0'); } catch (e) {}
  if (!on && window.speechSynthesis) speechSynthesis.cancel();
  cmdPrime();
}
/* iPhone Safari speaks after a network wait only if speech first started on a tap. */
function cmdPrime() { if (cmdSpeakOn() && window.speechSynthesis) speechSynthesis.speak(new SpeechSynthesisUtterance('')); }
function cmdSpeak(text) {
  if (!text || !cmdSpeakOn() || !window.speechSynthesis) return;
  speechSynthesis.cancel();
  var u = new SpeechSynthesisUtterance(text); u.lang = cmdLang(); speechSynthesis.speak(u);
}
function cmdSR() { return window.SpeechRecognition || window.webkitSpeechRecognition; }
function cmdCanRecord() { return !!(cmdStatus && cmdStatus.voice && window.MediaRecorder && navigator.mediaDevices); }
function cmdStopMic(cancel) {
  if (cmdRecorder) { cmdRecorder.cancelled = !!cancel; if (cmdRecorder.state !== 'inactive') cmdRecorder.stop(); }
  if (cmdListener) { if (cancel) cmdListener.abort(); else cmdListener.stop(); }
}
function cmdMic() {
  if (cmdRecorder || cmdListener) return cmdStopMic(false);
  if (cmd.busy) return;
  cmdPrime();
  if (cmdCanRecord()) cmdRecord(); else cmdListen();
}
var cmdAsking = false;   // waiting for the microphone permission
async function cmdRecord() {
  if (cmdAsking) return;
  var mine = cmd, stream;
  cmdAsking = true;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (e) { cmd.message = t('The microphone is not allowed.'); return cmdDraw(); }
  finally { cmdAsking = false; }
  var release = function () { stream.getTracks().forEach(function (x) { x.stop(); }); };
  if (cmd !== mine || cmd.busy || !cmdActive()) return release();
  var type = ['audio/webm', 'audio/mp4', 'audio/ogg'].find(function (m) { return MediaRecorder.isTypeSupported(m); });
  var rec = new MediaRecorder(stream, type ? { mimeType: type } : {}), parts = [];
  var timer = setTimeout(function () { if (rec.state !== 'inactive') rec.stop(); }, 60000);
  rec.ondataavailable = function (e) { parts.push(e.data); };
  rec.onstop = function () {
    clearTimeout(timer); release(); cmdRecorder = null;
    if (!rec.cancelled && cmd === mine) cmdTranscribe(new Blob(parts, { type: rec.mimeType || type }));
    else cmdDraw();
  };
  cmdRecorder = rec; cmd.message = ''; rec.start(); cmdDraw();
}
async function cmdTranscribe(blob) {
  var mine = cmd, heard = '';
  cmd.busy = true; cmdDraw();
  try {
    var form = new FormData();
    form.append('file', blob, 'clip');
    form.append('language', currentLang() === 'fr' ? 'fr' : 'en');
    var res = await fetch('/api/voice/transcribe', { method: 'POST', headers: { Authorization: 'Bearer ' + apiToken() }, body: form });
    if (!res.ok) { var err = new Error('transcribe'); err.status = res.status; throw err; }
    heard = String((await res.json()).text || '').trim();
    if (!heard) mine.message = t('Nothing was heard.');
  } catch (e) { mine.message = cmdProblem(e); }
  mine.busy = false;
  if (cmd !== mine || mine.account !== prefsAccount()) return;
  if (heard) { cmd.text = heard; return cmdSend(); }
  cmdDraw();
}
function cmdListen() {
  var Recognition = cmdSR(), mine = cmd;
  if (!Recognition) return;
  var r = new Recognition();
  r.lang = cmdLang(); r.interimResults = false;
  r.onresult = function (e) { if (cmd === mine && !cmd.busy) { cmd.text = e.results[0][0].transcript; cmdSend(); } };
  r.onerror = function (e) {
    if (cmd !== mine || e.error === 'aborted') return;
    cmd.message = e.error === 'not-allowed' ? t('The microphone is not allowed.') : t('Nothing was heard.');
  };
  r.onend = function () { cmdListener = null; cmdDraw(); };
  cmdListener = r; cmd.message = ''; r.start(); cmdDraw();
}
window.addEventListener('online', function () { if (cmdActive()) { cmdDraw(); cmdLoadStatus(); } });
window.addEventListener('offline', function () { cmdStopMic(true); cmdDraw(); });
