/* ChipsMe screens. Totals come from CM, data from cmStore. Stored free text is
 * already HTML-escaped; it is shown with translate="no". */
var cmStore = createChipsStore({ storage: localStorage, api: function (m, p, b) { return api(m, p, b); },
  account: function () { return prefsAccount(); }, signedIn: function () { return cloudSignedIn(); },
  token: function () { return apiToken(); }, escape: function (s) { return escHtml(s); },
  unescape: function (s) { return unescHtml(s); } });
var cmContactId = '';
var CM_PAGES = {};
var CM_TYPE_LABEL = { sale: 'Sale', payment: 'Payment', restock: 'Restock', loss: 'Loss', expense: 'Expense',
  capital_in: 'Money put in', opening_stock: 'Opening stock', opening_cash: 'Opening cash', opening_debt: 'Opening debt',
  cash_short: 'Cash to repay' };
var CM_OWNER = 'owner-cash';   // the one person who repays missing cash

// ── Helpers ──
function cmData() {
  return { products: CM.withDefaults(cmStore.rows('products')), contacts: cmStore.rows('contacts'),
           entries: MN.of(cmStore.rows('entries'), 'chipsme') };
}
function cmId(prefix) { return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8); }
function cmVal(id) { return document.getElementById(id).value.trim(); }
function cmQty(n) { return String(CM.round(n)); }
function cmMoneyText(n) { return (n < 0 ? '−' : '') + money(n); }
function cmBalance(n) { return (n < 0 ? t('Credit') + ' ' : '') + money(n); }
function cmError(msg) { var e = document.querySelector('.page.active .ag-error'); e.textContent = msg; e.style.display = 'block'; }
function cmProduct(key) { return cmData().products.find(function (p) { return p.product_key === key; }); }
function cmHead(title, back) {
  return '<div class="sub-head"><button class="sub-head-btn" onclick="nav(\'' + back + '\',null)" aria-label="Back"><i class="ti ti-arrow-left" aria-hidden="true"></i></button><div class="sub-head-title">' + title + '</div><span style="width:40px"></span></div>';
}
function cmRow(icon, label, action) {
  return '<button class="set-row" onclick="' + action + '"><span class="set-ico ico-blue"><i class="ti ' + icon + '" aria-hidden="true"></i></span>' + label + '<i class="ti ti-chevron-right" aria-hidden="true"></i></button>';
}
function cmQuick(icon, label, action, primary) {
  return '<button class="quick-btn' + (primary ? ' primary' : '') + '" onclick="' + action + '"><i class="ti ' + icon + '" aria-hidden="true"></i>' + label + '</button>';
}
function cmCard(label, value, cls) {
  return '<div class="s-card ' + cls + '"><div><div class="s-label">' + label + '</div><div class="s-value">' + value + '</div></div></div>';
}
function cmSaveEntry(fields) {
  var row = Object.assign({ offline_id: cmId('e'), entity: 'chipsme', product_key: '', quantity: 0, amount: 0,
    paid: 0, unit_profit: 0, contact_id: '', note: '', date: today(), import_id: '' }, fields);
  cmStore.put('entries', row);
  cmChanged();
  return row;
}
/* After any change: refresh low-stock alerts (bell and Notifications), then sync. */
function cmChanged() {
  if (typeof runDetector === 'function') runDetector();
  cmSync();
}
function cmReplaceOpening(type, productKey) {
  var old = cmData().entries.filter(function (e) { return e.entry_type === type && e.product_key === productKey; })
    .map(function (e) { return e.offline_id; });
  if (old.length) cmStore.remove('entries', old);
}
/* Re-render list pages after a sync; never redraw a form the user may be filling. */
function cmSync() {
  return cmStore.sync().then(function (ok) {
    if (ok && typeof runDetector === 'function') runDetector();
    if (ok && typeof sheetsAuto === 'function') sheetsAuto();
    if (ok && typeof boxAuto === 'function') boxAuto();
    var a = document.querySelector('.page.active');
    if (a && a.id === 'p-chips-history') cmHistoryList();   // keeps the search box focused
    else if (a && ['p-chips', 'p-chips-contacts', 'p-money', 'p-venture', 'p-savings'].indexOf(a.id) >= 0) { CM_PAGES[a.id.slice(2)](); translateDom(a); }
    else if (a && a.id === 'p-dashboard' && typeof mnDashboard === 'function') mnDashboard();
    return ok;
  });
}
function cmRefresh() {
  var a = document.querySelector('.page.active');
  CM_PAGES[a.id.slice(2)](); translateDom(a);
}
function cmRender(page) { if (CM_PAGES[page]) { CM_PAGES[page](); cmSync(); } }
function cmOpen(page, contactId) { cmContactId = contactId || ''; nav(page, null); }

// ── Overview ──
/* Says exactly which opening figures keep Cash, Stock value or Capital "Not set". */
function cmNames(products) { return products.map(function (p) { return p.name; }).join(', '); }
/* "40 packets", or "Not set" while the product has no opening count. */
function cmLeft(d, r, p) {
  return r.product(p.product_key) ? cmQty(CM.stock(d.entries, p.product_key)) + ' ' + t('packets') : t('Not set');
}
function cmMissing(products, r) {
  if (r.all) return '';
  var missing = products.filter(function (p) { return !r.product(p.product_key); });
  var none = CM.canBeNone(products, cmData().entries);
  return '<div class="card cm-form" style="margin-bottom:12px">'
    + (r.cash ? '' : '<div>' + t('Opening cash is missing. Use "Set cash on hand".') + '</div>')
    + (missing.length ? '<div>' + t('Stock count still missing for: {list}. Type 0 if you have none.', { list: cmNames(missing) }) + '</div>' : '')
    + (none.length ? '<button class="btn-primary" style="width:100%" onclick="cmSetNone()">' + t('I have none of: {list}', { list: cmNames(none) }) + '</button>' : '')
    + (missing.length ? '<button class="btn-ghost" onclick="cmOpen(\'chips-stock\')">' + t('Enter stock counts') + '</button>' : '')
    + '</div>';
}
/* One confirmed tap records a count of 0; it is never assumed. */
function cmSetNone() {
  var d = cmData(), none = CM.canBeNone(d.products, d.entries);
  if (!none.length || !confirm(t('Set the count to 0 for: {list}?', { list: unescHtml(cmNames(none)) }))) return;
  none.forEach(function (p) { cmSaveEntry({ entry_type: 'opening_stock', product_key: p.product_key }); });
  toast(t('Saved')); cmRefresh();
}
CM_PAGES.chips = function () {
  var d = cmData(), month = today().slice(0, 7);
  var p = CM.profit(d.entries, month + '-01', month + '-31');
  var r = CM.ready(d.products, d.entries);
  document.getElementById('cm-home').innerHTML =
    cmHead('ChipsMe', 'dashboard')
    + (cloudSignedIn() && cmStore.unsynced() ? '<div class="card" style="margin-bottom:12px">' + t('{n} changes are not synced yet.', { n: cmStore.unsynced() }) + '</div>' : '')
    + '<div class="summary-strip">' + cmCard(t('Capital'), r.all ? cmMoneyText(CM.capital(d.products, d.entries)) : t('Not set'), 's-card-balance')
    + cmCard(t('Cash'), r.cash ? cmMoneyText(CM.cash(d.entries)) : t('Not set'), 's-card-income')
    + cmCard(t('Money owed'), cmMoneyText(CM.totalOwed(d.entries)), 's-card-budget')
    + cmCard(t('Stock value'), r.stock ? money(CM.stockValue(d.products, d.entries)) : t('Not set'), 's-card-expense') + '</div>'
    + cmMissing(d.products, r)
    + '<div class="set-list"><div class="set-row"><b>' + t('Packets left') + '</b></div>' + d.products.map(function (p) {
      return '<button class="set-row" onclick="cmOpen(\'chips-stock\')"><span translate="no">' + p.name + '</span><span class="set-val">' + cmLeft(d, r, p) + '</span></button>';
    }).join('') + '</div>'
    + '<div class="set-list"><div class="set-row">' + t('Profit this month') + '<span class="set-val">' + cmMoneyText(p.profit) + '</span></div>'
    + '<div class="set-row">' + t('Losses this month') + '<span class="set-val">' + money(p.losses) + '</span></div></div>'
    + '<div class="quick-row">'
    + cmQuick('ti-plus', t('New sale'), "cmOpen('chips-sale')", true)
    + cmQuick('ti-cash', t('Record payment'), "cmOpen('chips-contacts')")
    + cmQuick('ti-package', t('Restock'), "cmOpen('chips-stock')")
    + cmQuick('ti-receipt', t('Expense'), "cmMoney('expense')") + '</div>'
    + '<div class="set-list">'
    + cmRow('ti-users', t('Customers & sellers'), "cmOpen('chips-contacts')")
    + cmRow('ti-package', t('Stock'), "cmOpen('chips-stock')")
    + cmRow('ti-history', t('History'), "cmOpen('chips-history')")
    + cmRow('ti-cash', t('Money put in'), "cmMoney('capital_in')")
    + cmRow('ti-wallet', t('Set cash on hand'), "cmMoney('opening_cash')")
    + cmRow('ti-file-import', t('Import'), "cmOpen('chips-import')") + '</div>';
};
/* A count is compared with the app's figures, so another device's records must be in. */
async function cmFresh() {
  if (!cloudSignedIn()) return true;
  if (await cmStore.sync() && !cmStore.unsynced()) return true;
  toast(t('Connect to the internet and let your changes sync before counting.'), '⚠️');
  return false;
}
/* ponytail: native prompt for the one-number actions; a form if the owner asks. */
async function cmMoney(type) {
  var raw = prompt(t('Amount in FCFA'));
  if (raw === null) return;
  var n = CM.parseMoney(raw);
  if (!(n >= 0) || (n === 0 && type !== 'opening_cash')) { toast(t('Enter a valid amount.'), '⚠️'); return; }
  var counting = type === 'opening_cash' && CM.ready([], cmStore.rows('entries')).cash;
  if (counting && !(await cmFresh())) return;
  var gone = counting ? CM.missingCash(cmStore.rows('entries'), n) : 0;
  var back = counting ? CM.cashFound(cmStore.rows('entries'), n, CM_OWNER) : 0;
  if (gone) {
    // Less cash than the app expects: the owner owes it back, so it is never just erased.
    if (!confirm(t('{n} is missing. Enter all sales and expenses first. Record it as money to repay?', { n: money(gone) }))) return;
    if (!cmData().contacts.some(function (c) { return c.contact_id === CM_OWNER; })) {
      cmStore.put('contacts', { contact_id: CM_OWNER, name: escHtml(t('Me (cash to repay)')), kind: 'customer', phone: '', quarter: '' });
    }
    type = 'cash_short'; n = gone;
  } else if (type === 'opening_cash') {
    if (back) {   // found money repays the shortage before anything else is raised
      if (!confirm(t('{n} of the missing money is back. Record it as repaid?', { n: money(back) }))) return;
      cmSaveEntry({ entry_type: 'payment', amount: back, contact_id: CM_OWNER });
    }
    // "Set cash on hand" means the total now; store the difference from the other records.
    var others = CM.cash(cmStore.rows('entries').filter(function (e) { return e.entry_type !== 'opening_cash'; }));
    if (n - others < 0) { toast(t('Record an expense for missing cash instead.'), '⚠️'); return; }
    n = CM.round(n - others);
    cmReplaceOpening('opening_cash', '');
  }
  cmSaveEntry({ entry_type: type, amount: n, contact_id: type === 'cash_short' ? CM_OWNER : '' });
  toast(t('Saved'));
  cmRefresh();
}

// ── New or edited sale ──
var cmEditNext = '', cmEditing = null;
function cmEdit(id) { cmEditNext = id; nav('chips-sale', null); }
CM_PAGES['chips-sale'] = function () {
  var d = cmData();
  var old = cmEditing = d.entries.find(function (e) { return e.offline_id === cmEditNext && e.entry_type === 'sale'; }) || null;
  cmEditNext = '';
  if (old) document.getElementById('pt').innerHTML = t('Edit sale');
  var chosen = old ? old.contact_id : cmContactId;
  if (!d.contacts.some(function (c) { return c.contact_id === chosen; })) chosen = '';   // removed meanwhile
  var products = d.products.slice();
  // An old sale may name a product that is not in the list; it stays selectable.
  if (old && !cmProduct(old.product_key)) products.push({ product_key: old.product_key, name: escHtml(old.product_key || '?') });
  var people = d.contacts.slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
  document.getElementById('cm-sale').innerHTML = cmHead(old ? t('Edit sale') : t('New sale'), 'chips')
    // A sale, or anything else, can be typed or spoken instead.
    + (old ? '' : '<div class="set-list">' + cmRow('ti-microphone', t('Command'), "nav('command',null)") + '</div>')
    + '<div class="card cm-form">'
    + '<label class="f-label" for="cm-who">' + t('Customer or seller') + '</label><select class="f-select" id="cm-who" onchange="document.getElementById(\'cm-newwrap\').style.display=this.value?\'none\':\'\'">'
    + '<option value="">' + t('New person…') + '</option>'
    + people.map(function (c) { return '<option translate="no" value="' + escHtml(c.contact_id) + '"' + (c.contact_id === chosen ? ' selected' : '') + '>' + c.name + '</option>'; }).join('') + '</select>'
    + '<div class="cm-form" id="cm-newwrap" style="' + (chosen ? 'display:none' : '') + '"><label class="f-label" for="cm-newname">' + t('Name') + '</label><input class="f-input" id="cm-newname" maxlength="100">'
    + '<label class="f-label" for="cm-newkind">' + t('Type') + '</label><select class="f-select" id="cm-newkind"><option value="customer">' + t('Customer') + '</option><option value="seller">' + t('Seller') + '</option></select></div>'
    + '<label class="f-label" for="cm-prod">' + t('Product') + '</label><select class="f-select" id="cm-prod" onchange="cmFillAmount()">'
    + products.map(function (p) { return '<option translate="no" value="' + escHtml(p.product_key) + '">' + p.name + '</option>'; }).join('') + '</select>'
    // type="text": a number input silently drops "4,8", the French way of writing it.
    + '<label class="f-label" for="cm-packets">' + t('Packets') + '</label><input class="f-input" id="cm-packets" type="text" inputmode="decimal" autocomplete="off" oninput="cmFillAmount()">'
    + '<label class="f-label" for="cm-amount">' + t('Amount') + '</label><input class="f-input" id="cm-amount" type="text" inputmode="decimal" autocomplete="off">'
    + '<div class="cm-form" style="' + (old && old.import_id ? 'display:none' : '') + '"><label class="f-label" for="cm-paid">' + t('Paid now') + '</label><input class="f-input" id="cm-paid" type="text" inputmode="decimal" autocomplete="off" placeholder="0"></div>'
    + '<label class="f-label" for="cm-date">' + t('Date') + '</label><input class="f-input" id="cm-date" type="date" value="' + today() + '">'
    + '<div class="ag-error"></div><button class="btn-primary" style="width:100%" onclick="cmSaveSale()">' + t('Save sale') + '</button></div>';
  if (old) {
    var values = { 'cm-prod': old.product_key, 'cm-packets': old.quantity, 'cm-amount': old.amount, 'cm-paid': old.paid, 'cm-date': old.date };
    Object.keys(values).forEach(function (id) { document.getElementById(id).value = values[id]; });
  }
};
function cmFillAmount() {
  var q = CM.parseQty(cmVal('cm-packets')), p = cmProduct(cmVal('cm-prod'));
  if (p) document.getElementById('cm-amount').value = q > 0 ? CM.round(q * p.price) : '';
}
function cmSaveSale() {
  var old = cmEditing, imported = !!(old && old.import_id);
  var who = cmVal('cm-who'), newName = who ? '' : cmVal('cm-newname');
  var q = CM.parseQty(cmVal('cm-packets')), amount = CM.typedMoney(cmVal('cm-amount'), old && old.amount);
  var paid = imported ? amount : cmVal('cm-paid') ? CM.typedMoney(cmVal('cm-paid'), old && old.paid) : 0;
  if (!(q > 0)) return cmError(t('Enter the number of packets.'));
  // An old sale of 0, such as a gift, may keep it.
  if (!(amount > 0 || (old && amount === old.amount)) || !(paid >= 0)) return cmError(t('Enter a valid amount.'));
  // A walk-in sale may stay without a person while nothing is owed on it.
  if (!who && !newName && !(old && !old.contact_id && paid >= amount)) return cmError(t('Enter a name.'));
  // A product no longer listed keeps the old sale's own price and profit.
  var key = cmVal('cm-prod'), product = cmProduct(key) || { price: old.amount / old.quantity, unit_profit: old.unit_profit };
  var back = old && !imported && old.product_key === key ? old.quantity : 0;   // its packets return first
  if (!imported && q > CM.round(CM.stock(cmStore.rows('entries'), key) + back) && !confirm(t('This is more than your recorded stock. Save anyway?'))) return;
  if (!who && newName) {
    who = cmId('c');
    cmStore.put('contacts', { contact_id: who, name: escHtml(newName), kind: cmVal('cm-newkind'), phone: '', quarter: '' });
  }
  var fields = { product_key: key, quantity: q, amount: amount, paid: paid, contact_id: who,
    date: cmVal('cm-date') || (old ? old.date : today()) };
  if (old) { cmStore.put('entries', CM.editedSale(old, fields, product)); cmChanged(); }
  else cmSaveEntry(Object.assign({ entry_type: 'sale', unit_profit: CM.saleProfit(product, q, amount) }, fields));
  toast(old ? t('Saved') : t('Sale saved'));
  cmEditing = null; cmContactId = '';
  nav('chips', null);
}

// ── People ──
CM_PAGES['chips-contacts'] = function () {
  var d = cmData(), owed = CM.balances(d.entries);
  var people = d.contacts.slice().sort(function (a, b) {
    return (owed[b.contact_id] || 0) - (owed[a.contact_id] || 0) || a.name.localeCompare(b.name);
  });
  document.getElementById('cm-contacts').innerHTML = cmHead(t('Customers & sellers'), 'chips')
    + (people.length ? '<div class="set-list">' + people.map(function (c) {
      var id = escHtml(c.contact_id);
      return '<div class="set-row cm-person"><button class="text-link" translate="no" onclick="cmOpen(\'chips-contact\',\'' + id + '\')">' + c.name + '</button>'
        + '<span class="set-val">' + cmBalance(owed[c.contact_id] || 0) + '</span>'
        + '<button class="pill-btn" style="margin-left:8px" onclick="cmPay(\'' + id + '\')">' + t('Record payment') + '</button></div>';
    }).join('') + '</div>' : '<div class="card">' + t('No one yet. Record a sale to add a person.') + '</div>');
};
function cmPay(contactId) {
  var raw = prompt(t('Amount received in FCFA'));
  if (raw === null) return;
  var n = CM.parseMoney(raw);
  if (!(n > 0)) { toast(t('Enter a valid amount.'), '⚠️'); return; }
  cmSaveEntry({ entry_type: 'payment', amount: n, contact_id: contactId });
  toast(t('Payment saved'));
  cmRefresh();
}
CM_PAGES['chips-contact'] = function () {
  var d = cmData(), c = d.contacts.find(function (x) { return x.contact_id === cmContactId; });
  var box = document.getElementById('cm-contact');
  if (!c) { box.innerHTML = cmHead(t('Person'), 'chips-contacts') + '<div class="card">' + t('This person no longer exists.') + '</div>'; return; }
  var s = CM.contactStats(d.entries, c.contact_id);
  var mine = d.entries.filter(function (e) { return e.contact_id === c.contact_id; });
  box.innerHTML = cmHead('<span translate="no">' + c.name + '</span>', 'chips-contacts')
    + '<div class="set-list"><div class="set-row">' + t('Balance') + '<span class="set-val">' + cmBalance(s.balance) + '</span></div>'
    + '<div class="set-row">' + t('Packets bought') + '<span class="set-val">' + cmQty(s.packets) + '</span></div>'
    + '<div class="set-row">' + t('Total spent') + '<span class="set-val">' + money(s.spent) + '</span></div></div>'
    + '<div class="quick-row">' + cmQuick('ti-cash', t('Record payment'), 'cmPay(cmContactId)', true)
    + cmQuick('ti-plus', t('New sale'), "cmOpen('chips-sale',cmContactId)") + '</div>'
    + '<div class="card cm-form" style="margin-bottom:14px"><label class="f-label" for="cm-cname">' + t('Name') + '</label><input class="f-input" id="cm-cname" maxlength="100">'
    + '<label class="f-label" for="cm-ckind">' + t('Type') + '</label><select class="f-select" id="cm-ckind"><option value="customer">' + t('Customer') + '</option><option value="seller">' + t('Seller') + '</option></select>'
    + '<label class="f-label" for="cm-cphone">' + t('Phone') + '</label><input class="f-input" id="cm-cphone" maxlength="40" inputmode="tel">'
    + '<label class="f-label" for="cm-cquarter">' + t('Neighbourhood') + '</label><input class="f-input" id="cm-cquarter" maxlength="100">'
    + '<div class="ag-error"></div><button class="btn-primary" style="width:100%" onclick="cmSaveContact()">' + t('Save changes') + '</button></div>'
    + cmEntryList(mine, d);
  document.getElementById('cm-cname').value = unescHtml(c.name);
  document.getElementById('cm-ckind').value = c.kind;
  document.getElementById('cm-cphone').value = unescHtml(c.phone);
  document.getElementById('cm-cquarter').value = unescHtml(c.quarter);
};
function cmSaveContact() {
  var name = cmVal('cm-cname');
  if (!name) return cmError(t('Enter a name.'));
  cmStore.put('contacts', { contact_id: cmContactId, name: escHtml(name), kind: cmVal('cm-ckind'),
    phone: escHtml(cmVal('cm-cphone')), quarter: escHtml(cmVal('cm-cquarter')) });
  cmSync(); toast(t('Saved')); cmRefresh();
}
function cmEntryList(entries, d) {
  var names = {}; d.contacts.forEach(function (c) { names[c.contact_id] = c.name; });
  var prods = {}; d.products.forEach(function (p) { prods[p.product_key] = p.name; });
  var rows = entries.slice().sort(function (a, b) { return b.date.localeCompare(a.date) || b.offline_id.localeCompare(a.offline_id); });
  if (!rows.length) return '<div class="card">' + t('No records yet.') + '</div>';
  var more = rows.length - 200;   // ponytail: newest 200 only; add paging if search is not enough
  return '<div class="set-list">' + rows.slice(0, 200).map(function (e) {
    var detail = [e.date ? escHtml(e.date) : t('Undated'),
      names[e.contact_id] ? '<span translate="no">' + names[e.contact_id] + '</span>' : '',
      e.quantity ? cmQty(e.quantity) + ' × <span translate="no">' + (prods[e.product_key] || '') + '</span>' : ''].filter(Boolean).join(' · ');
    return '<div class="notif-row"><div style="min-width:0;flex:1"><div class="nr-title">' + t(CM_TYPE_LABEL[e.entry_type] || e.entry_type)
      + (e.import_id ? ' · ' + t('Imported') : '') + '</div><div class="nr-desc">' + detail + '</div></div>'
      + '<div style="text-align:right">' + (e.amount ? money(e.amount) : '') + '<br>'
      + (e.entry_type === 'sale' ? '<button class="text-link" style="margin-right:12px" onclick="cmEdit(\'' + escHtml(e.offline_id) + '\')">' + t('Edit') + '</button>' : '')
      + '<button class="text-link" onclick="cmDelete(\'' + escHtml(e.offline_id) + '\')">' + t('Delete') + '</button></div></div>';
  }).join('') + (more > 0 ? '<div class="notif-row nr-desc">' + t('{n} older records not shown', { n: more }) + '</div>' : '') + '</div>';
}
function cmDelete(id) {
  if (!confirm(t('Delete this record?'))) return;
  cmStore.remove('entries', id); cmChanged(); cmRefresh();
}

// ── Stock ──
CM_PAGES['chips-stock'] = function () {
  var d = cmData(), low = CM.lowStock(d.products, d.entries).map(function (x) { return x.product.product_key; });
  var r = CM.ready(d.products, d.entries);
  document.getElementById('cm-stock').innerHTML = cmHead(t('Stock'), 'chips') + d.products.map(function (p) {
    var k = escHtml(p.product_key), isLow = low.indexOf(p.product_key) >= 0;
    return '<div class="card" style="margin-bottom:12px"><div class="card-head"><div class="card-title" translate="no">' + p.name + '</div>'
      + '<span class="chip ' + (isLow ? 'chip-purple' : 'chip-muted') + '">' + cmLeft(d, r, p) + (isLow ? ' · ' + t('Low') : '') + '</span></div>'
      + '<div class="quick-row">'
      + cmQuick('ti-plus', t('Restock'), 'cmStockAction(\'restock\',\'' + k + '\')', true)
      + cmQuick('ti-trash', t('Loss'), 'cmStockAction(\'loss\',\'' + k + '\')')
      + cmQuick('ti-clipboard', t('Set count'), 'cmStockAction(\'opening_stock\',\'' + k + '\')') + '</div>'
      + '<div class="cm-form">' + cmField(k, 'price', t('Price'), p.price) + cmField(k, 'unit_profit', t('Profit per packet'), p.unit_profit)
      + cmField(k, 'low_stock', t('Low-stock level'), p.low_stock) + '</div></div>';
  }).join('');
};
function cmField(k, field, label, value) {
  return '<label class="f-label">' + label + '<input class="f-input" type="text" inputmode="decimal" value="'+ Number(value) + '" onchange="cmSetProduct(\'' + k + '\',\'' + field + '\',this.value)"></label>';
}
function cmSetProduct(key, field, raw) {
  var n = field === 'low_stock' ? CM.parseQty(raw) : CM.parseMoney(raw);
  if (!(n >= 0)) { toast(t('Enter a valid amount.'), '⚠️'); return cmRefresh(); }
  var p = Object.assign({}, cmProduct(key)); p[field] = n;
  cmStore.put('products', p); cmChanged(); cmRefresh(); toast(t('Saved'));
}
async function cmStockAction(type, key) {
  var raw = prompt(type === 'opening_stock' ? t('How many packets do you have now?') : t('How many packets?'));
  if (raw === null) return;
  var q = CM.parseQty(raw);
  if (!(q >= 0) || (q === 0 && type !== 'opening_stock')) { toast(t('Enter the number of packets.'), '⚠️'); return; }
  var counting = type === 'opening_stock' && CM.ready([], cmStore.rows('entries')).product(key);
  if (counting && !(await cmFresh())) return;
  var gone = counting ? CM.missingPackets(cmStore.rows('entries'), key, q) : 0, note = '';
  var found = counting ? CM.foundPackets(cmStore.rows('entries'), key, q) : { packets: 0, rows: [] };
  if (gone) {
    // A count below the app's figure means packets are gone: record them, never hide them.
    if (!confirm(t('{n} packets are missing. Enter all sales first. Record them as a loss?', { n: cmQty(gone) }))) return;
    type = 'loss'; q = gone; note = CM.COUNT_NOTE;
  } else if (type === 'opening_stock') {
    if (found.packets) {   // they were never lost: correct the loss instead of adding stock
      if (!confirm(t('{n} packets are back. Remove them from the recorded loss?', { n: cmQty(found.packets) }))) return;
      found.rows.forEach(function (row) {
        if (row.quantity) cmStore.put('entries', row); else cmStore.remove('entries', row.offline_id);
      });
    }
    // "Set count" means what is on the shelf now. Check before removing anything.
    var rest = CM.stock(cmStore.rows('entries').filter(function (e) { return e.entry_type !== 'opening_stock'; }), key);
    if (q - rest < 0) { toast(t('Record a loss for missing packets instead.'), '⚠️'); return; }
    q = CM.round(q - rest);
    cmReplaceOpening('opening_stock', key);
  }
  cmSaveEntry({ entry_type: type, product_key: key, quantity: q, note: note,
    amount: type === 'loss' ? CM.round(q * cmProduct(key).price) : 0 });
  toast(t('Saved')); cmRefresh();
}

// ── History ──
var cmFilter = { q: '', type: '' };
CM_PAGES['chips-history'] = function () {
  document.getElementById('cm-history').innerHTML = cmHead(t('History'), 'chips')
    + '<div class="search-pill"><i class="ti ti-search" aria-hidden="true"></i><input id="cm-q" type="search" placeholder="' + t('Search by name or date') + '" oninput="cmFilter.q=this.value;cmHistoryList()"></div>'
    + '<select class="f-select" style="margin-bottom:12px" id="cm-type" onchange="cmFilter.type=this.value;cmHistoryList()"><option value="">' + t('All') + '</option>'
    + Object.keys(CM_TYPE_LABEL).map(function (k) { return '<option value="' + k + '">' + t(CM_TYPE_LABEL[k]) + '</option>'; }).join('') + '</select><div id="cm-rows"></div>';
  document.getElementById('cm-q').value = cmFilter.q;
  document.getElementById('cm-type').value = cmFilter.type;
  cmHistoryList();
};
function cmHistoryList() {
  var d = cmData(), q = cmFilter.q.trim().toLowerCase(), names = {};
  d.contacts.forEach(function (c) { names[c.contact_id] = unescHtml(c.name).toLowerCase(); });
  var list = d.entries.filter(function (e) {
    return (!cmFilter.type || e.entry_type === cmFilter.type)
      && (!q || (names[e.contact_id] || '').indexOf(q) >= 0 || e.date.indexOf(q) >= 0);
  });
  var box = document.getElementById('cm-rows');
  box.innerHTML = cmEntryList(list, d); translateDom(box);
}
/* Used by analyzeSpending(): low stock appears on the Notifications page. */
function cmAlerts() {
  var d = cmData();
  return CM.lowStock(d.products, d.entries).map(function (x) {
    return { type: 'chips-stock', sev: 'warning', icon: '📦', cat: null,
      title: t('Low stock: {name}', { name: x.product.name }),
      desc: t('{n} packets left', { n: cmQty(x.qty) }), delta: '', since: '', tags: [] };
  });
}

// ── History import ──
var cmImportFile = null;
function cmHasImport() { return cmStore.rows('entries').some(function (e) { return e.import_id; }); }
CM_PAGES['chips-import'] = function () {
  cmImportFile = null;
  document.getElementById('cm-import').innerHTML = cmHead(t('Import'), 'chips') + (cmHasImport()
    ? '<div class="card cm-form"><p>' + t('Your history has been imported.') + '</p><button class="btn-ghost" onclick="cmRemoveImport()">' + t('Remove import') + '</button></div>'
    : '<div class="card cm-form"><p>' + t('Choose the import file made from your spreadsheet.') + '</p><input type="file" accept=".json,application/json" onchange="cmReadImport(this)"><div class="ag-error"></div><div id="cm-preview"></div></div>');
};
function cmReadImport(input) {
  var f = input.files && input.files[0];
  input.value = '';
  if (!f) return;
  var reader = new FileReader();
  reader.onload = function () {
    try {
      var file = JSON.parse(reader.result);
      var missing = CM.missingKeys(file);
      if (missing.length) {
        cmImportFile = null;
        document.getElementById('cm-preview').innerHTML = '';
        return cmError(t('Missing people in this file: {keys}', { keys: missing.join(', ') }));
      }
      CM.buildImport(file, {}, 'check', escHtml);   // validates everything before any preview
      cmImportFile = file;
      document.querySelector('#cm-import .ag-error').style.display = 'none';
      cmPreview(file);
    } catch (e) {
      cmImportFile = null;
      document.getElementById('cm-preview').innerHTML = '';
      cmError(t('This file could not be read. Nothing was changed.'));
    }
  };
  reader.readAsText(f);
}
function cmPreview(file) {
  var people = file.contacts.slice().sort(function (a, b) { return String(a.key).localeCompare(String(b.key)); });
  var options = people.map(function (c) { return '<option translate="no" value="' + escHtml(c.key) + '">' + escHtml(c.name) + '</option>'; }).join('');
  var flagged = file.debts.filter(function (d) { return d.flagged; }).length;
  var undated = file.debts.filter(function (d) { return !d.date; }).length;
  var owed = file.debts.reduce(function (s, d) { return s + d.amount; }, 0);
  var box = document.getElementById('cm-preview');
  box.innerHTML = '<div class="set-list"><div class="set-row">' + t('People') + '<span class="set-val">' + people.length + '</span></div>'
    + '<div class="set-row">' + t('Past sales') + '<span class="set-val">' + file.sales.length + '</span></div>'
    + '<div class="set-row">' + t('Open debts') + '<span class="set-val">' + file.debts.length + ' · ' + money(owed) + '</span></div>'
    + '<div class="set-row">' + t('Debts to check') + '<span class="set-val">' + flagged + '</span></div>'
    + '<div class="set-row">' + t('Undated debts') + '<span class="set-val">' + undated + '</span></div></div>'
    + '<p>' + t('Merge names that are the same person, and mark sellers.') + '</p><div class="set-list">'
    + people.map(function (c) {
      var k = escHtml(c.key);
      return '<div class="set-row cm-person"><span translate="no">' + escHtml(c.name) + '</span>'
        + '<select class="f-select cm-kind" aria-label="' + t('Type') + '" data-key="' + k + '"><option value="customer">' + t('Customer') + '</option><option value="seller"' + (c.kind === 'seller' ? ' selected' : '') + '>' + t('Seller') + '</option></select>'
        + '<select class="f-select cm-merge" aria-label="' + t('Merge into') + '" data-key="' + k + '"><option value="">' + t('Keep separate') + '</option>' + options + '</select></div>';
    }).join('') + '</div><button class="btn-primary" style="width:100%" onclick="cmConfirmImport()">' + t('Confirm import') + '</button>';
  translateDom(box);
}
function cmConfirmImport() {
  if (!cmImportFile || cmHasImport()) return;
  var choices = { merge: {}, kind: {} };
  document.querySelectorAll('.cm-kind').forEach(function (s) { choices.kind[s.dataset.key] = s.value; });
  document.querySelectorAll('.cm-merge').forEach(function (s) { if (s.value && s.value !== s.dataset.key) choices.merge[s.dataset.key] = s.value; });
  // A target that is itself merged away would split one person in two.
  if (Object.values(choices.merge).some(function (target) { return choices.merge[target]; })) {
    return cmError(t('Merge into a name that is kept separate.'));
  }
  var out = CM.buildImport(cmImportFile, choices, cmId('imp'), escHtml);
  if (!confirm(t('Import {n} records?', { n: out.entries.length }))) return;
  cmStore.put('contacts', out.contacts);
  cmStore.put('entries', out.entries);
  cmChanged(); toast(t('Import complete')); nav('chips', null);
}
function cmRemoveImport() {
  if (!confirm(t('Remove all imported records?'))) return;
  var entries = cmStore.rows('entries');
  var used = new Set(entries.filter(function (e) { return !e.import_id; }).map(function (e) { return e.contact_id; }));
  var imported = entries.filter(function (e) { return e.import_id; });
  var people = Array.from(new Set(imported.map(function (e) { return e.contact_id; }))).filter(function (c) { return c && c !== CM_OWNER && !used.has(c); });
  // ponytail: one delete request per row on the next sync; add a bulk route if removal is slow.
  cmStore.remove('entries', imported.map(function (e) { return e.offline_id; }));
  if (people.length) cmStore.remove('contacts', people);
  cmChanged(); cmRefresh();
}

window.addEventListener('online', function () { cmSync(); });
