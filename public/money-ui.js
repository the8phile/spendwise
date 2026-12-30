/* Money overview screens. Records live in cmStore, separated by entity; totals
 * come from MN and CM. Settings come from mnSettings() (a synced preference). */
var MN_PAGE_IDS = ['money', 'venture', 'savings', 'money-settings'];
var MN_LABEL = { venture_cash: 'Opening cash', income: 'Income', cost: 'Cost', capital_repay: 'Capital repayment',
  deposit: 'Deposit', withdraw: 'Withdrawal', cashback: 'Cashback' };

// ── Helpers ──
function mnRows() { return cmStore.rows('entries'); }
/* The owner's own name is never translated; the generic default is. */
function mnName(which) {
  var key = which + '_name', name = mnSettings()[key];
  return name === MONEY_DEFAULTS[key] ? t(name) : '<span translate="no">' + name + '</span>';
}
function mnBaseTotals() {
  var d = cmData(), rows = mnRows();
  var out = { chips: CM.capital(d.products, d.entries), venture: MN.ventureCash(rows), savings: MN.savings(rows),
              personal: MN.personal(rows, expenses), owed: CM.totalOwed(d.entries) };
  out.net = CM.round(out.chips + out.venture + out.savings + out.personal);
  return out;
}
function mnTotals() {
  var out = mnBaseTotals();
  if (typeof pfUnifiedTotals === 'function') {
    var u = pfUnifiedTotals(out);
    out.personal = u.dailyCash;
    out.piggy = u.piggy;
    out.crypto = u.crypto;
    out.brvm = u.brvm;
    out.market_pnl_xaf = u.market_pnl_xaf;
    out.net = u.total_net_worth_xaf;
  }
  return out;
}
function mnBar(percent, danger) {
  return '<div style="height:10px;border-radius:999px;background:var(--bg4);overflow:hidden"><div style="height:100%;width:' + Math.min(percent, 100) + '%;background:' + (danger ? 'var(--red)' : 'var(--green)') + '"></div></div>';
}
function mnMeter(label, value, percent, danger, note) {
  return '<div class="card" style="margin-bottom:14px"><div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;margin-bottom:8px"><b>' + label + '</b><span>' + value + '</span></div>'
    + mnBar(percent, danger) + (note ? '<div style="color:var(--red);margin-top:8px">' + note + '</div>' : '') + '</div>';
}
function mnTodayCard() {
  var limit = mnSettings().daily_limit, spent = MN.todaySpend(expenses, today()), state = MN.limitState(spent, limit);
  if (state === 'off') return '';
  var note = state === 'over' ? t("You are over today's limit.") : state === 'warn' ? t("You are close to today's limit.") : '';
  return mnMeter(t('Spent today'), money(spent) + ' / ' + money(limit), spent / limit * 100, state !== 'ok', note);
}
function mnRecoveryCard() {
  var target = mnSettings().capital_target;
  if (!(target > 0)) return '';
  var r = MN.recovery(mnRows(), target);
  return mnMeter(t('Startup capital recovered'), money(r.recovered) + ' / ' + money(target) + ' (' + r.percent + '%)', r.percent);
}
function mnItem(label, value, action) {
  return '<button class="set-row" onclick="' + action + '">' + label + '<span class="set-val">' + cmMoneyText(value) + '</span><i class="ti ti-chevron-right" aria-hidden="true"></i></button>';
}
function mnLine(label, value) { return '<div class="set-row">' + label + '<span class="set-val">' + value + '</span></div>'; }
/* Cashback comes in cents: show them when a savings figure is not whole. */
function mnExact(n) {
  var currency = (typeof USER_PROFILE !== 'undefined' && USER_PROFILE.currency) || 'FCFA';
  if (Math.round(n) === n || currency !== 'FCFA') return cmMoneyText(n);
  return (n < 0 ? '−' : '') + 'FCFA ' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function mnUnsynced() {
  return cloudSignedIn() && cmStore.unsynced() ? '<div class="card" style="margin-bottom:12px">' + t('{n} changes are not synced yet.', { n: cmStore.unsynced() }) + '</div>' : '';
}
function mnList(entity) {
  var rows = MN.of(mnRows(), entity).sort(function (a, b) { return b.date.localeCompare(a.date) || b.offline_id.localeCompare(a.offline_id); });
  if (!rows.length) return '<div class="card">' + t('No records yet.') + '</div>';
  var more = rows.length - 200;   // ponytail: newest 200 only; add paging if needed
  return '<div class="set-list">' + rows.slice(0, 200).map(function (e) {
    return '<div class="notif-row"><div style="flex:1;min-width:0"><div class="nr-title">' + t(MN_LABEL[e.entry_type] || e.entry_type) + '</div><div class="nr-desc">' + (e.date ? escHtml(e.date) : t('Undated')) + '</div></div><div style="text-align:right">' + (entity === 'savings' ? mnExact(e.amount) : money(e.amount))
      + '<br><button class="text-link" onclick="cmDelete(\'' + escHtml(e.offline_id) + '\')">' + t('Delete') + '</button></div></div>';
  }).join('') + (more > 0 ? '<div class="notif-row nr-desc">' + t('{n} older records not shown', { n: more }) + '</div>' : '') + '</div>';
}

// ── Actions ──
/* ponytail: native prompt for the one-number actions, as in ChipsMe. */
function mnRecord(entity, type) {
  var raw = prompt(t('Amount in FCFA'));
  if (raw === null) return;
  var n = CM.parseMoney(raw);
  if (!(n >= 0) || (n === 0 && type !== 'venture_cash')) { toast(t('Enter a valid amount.'), '⚠️'); return; }
  if (type === 'venture_cash') {
    // "Set cash" means the total now; store the difference. Check before removing anything.
    var rest = MN.ventureCash(mnRows().filter(function (e) { return e.entry_type !== 'venture_cash'; }));
    if (n - rest < 0) { toast(t('Record a cost for missing cash instead.'), '⚠️'); return; }
    n = CM.round(n - rest);
    var old = MN.of(mnRows(), entity).filter(function (e) { return e.entry_type === type; }).map(function (e) { return e.offline_id; });
    if (old.length) cmStore.remove('entries', old);
  }
  var overdrawn = type === 'withdraw' && n > MN.savings(mnRows());
  cmSaveEntry({ entity: entity, entry_type: type, amount: n });
  if (overdrawn) toast(t('This is more than your recorded savings.'), '⚠️'); else toast(t('Saved'));
  cmRefresh();
}
/* A starting balance may be negative: stored as amount (positive part) and paid (negative part). */
function mnSetBalance() {
  var raw = prompt(t('How much personal money do you have now? Start with - if it is negative.'));
  if (raw === null) return;
  var negative = /^\s*[-−]/.test(raw), n = CM.parseMoney(raw.replace(/^\s*[-−]/, ''));
  if (!(n >= 0)) { toast(t('Enter a valid amount.'), '⚠️'); return; }
  var old = MN.of(mnRows(), 'personal').map(function (e) { return e.offline_id; });
  if (old.length) cmStore.remove('entries', old);
  cmSaveEntry({ entity: 'personal', entry_type: 'opening_balance', amount: negative ? 0 : n, paid: negative ? n : 0 });
  toast(t('Saved'));
  // Only the figure: redrawing the form would drop settings not saved yet.
  document.getElementById('mn-now').textContent = cmMoneyText(MN.personal(mnRows(), expenses));
}
function mnSaveForm() {
  var target = cmVal('mn-target') ? CM.parseMoney(cmVal('mn-target')) : 0, limit = cmVal('mn-limit') ? CM.parseMoney(cmVal('mn-limit')) : 0;
  if (!(target >= 0) || !(limit >= 0)) return cmError(t('Enter a valid amount.'));
  mnSaveSettings({ venture_name: escHtml(cmVal('mn-vname')) || MONEY_DEFAULTS.venture_name,
    savings_name: escHtml(cmVal('mn-sname')) || MONEY_DEFAULTS.savings_name, capital_target: target, daily_limit: limit });
  if (typeof runDetector === 'function') runDetector();
  toast(t('Saved')); nav('money', null);
}

// ── Net worth card ──
function mnHidden() { try { return localStorage.getItem('sw_hide_amounts') === '1'; } catch (e) { return false; } }
function mnToggleHidden() {
  try { localStorage.setItem('sw_hide_amounts', mnHidden() ? '0' : '1'); } catch (e) {}
  if (document.querySelector('#p-money.active')) CM_PAGES.money(); else mnDashboard();
  translateDom(document.querySelector('.page.active'));
}
/* The card's drawings: a gold chip, the contactless sign and a city skyline. */
var MN_CHIP = '<svg width="42" height="32" viewBox="0 0 42 32" aria-hidden="true"><rect width="42" height="32" rx="6" fill="#e3c26a"/><rect x="1" y="1" width="40" height="15" rx="5" fill="#f4dc95"/>'
  + '<path d="M0 11h13c3 0 4 2 4 5s-1 5-4 5H0M42 11H29c-3 0-4 2-4 5s1 5 4 5h13M17 16h8M21 0v8c0 2-1 3-4 3M21 32v-8c0-2 1-3 4-3" fill="none" stroke="#8a6d25" stroke-width="1.2"/></svg>';
var MN_WAVES = '<svg width="22" height="26" viewBox="0 0 22 26" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M3 9c2 2.5 2 5.5 0 8M8 6c3.600 4 3.600 10 0 14M13 3c5.400 5.500 5.400 14.500 0 20M18 1c7 7 7 17 0 24"/></svg>';
var MN_CITY = '<svg class="nw-city" viewBox="0 0 460 180" preserveAspectRatio="xMidYMax slice" aria-hidden="true">'
  + '<path fill="#021c0d" fill-opacity=".32" d="M0 180V132h22v-26h18v40h14V92h12V78h8v14h10v54h20v-36h26v24h16V64h6V46h4v18h8v82h18v-48h24v30h14V84h30v62h12v-40h18V58h10V34h3v24h11v70h16v-30h26v44h14V76h24v50h18v-22h22v76z"/>'
  + '<path fill="#021c0d" fill-opacity=".45" d="M0 180v-24h34v-16h24v22h30v-30h18v30h40v-18h22v24h38v-34h28v26h34v-14h20v20h42v-28h24v22h36v-18h30v20h20v18z"/></svg>';
/* What a month (YYYY-MM) earned, from the same records the screens use. */
function mnMonth(month) {
  return MN.monthEarnings(mnRows(), expenses, month, CM.profit(cmData().entries, month + '-01', month + '-31').profit);
}
/* A bank-card view of the net worth with this month's earnings. link opens the overview. */
function mnCardHtml(x, link) {
  var earned = mnMonth(today().slice(0, 7)), hide = mnHidden();
  var percent = MN.growth(x.net, earned.total), down = earned.total < 0;
  function shown(text) { return hide ? '••••••' : text; }
  var change = (down ? '▼ ' : '▲ +') + shown(cmMoneyText(earned.total))
    + (percent === null || hide ? '' : ' (' + (percent > 0 ? '+' : '') + percent.toLocaleString(appLocale()) + '%)');
  var amount = '<span class="nw-amount">' + shown(cmMoneyText(x.net)) + '</span>';
  var holder = (typeof USER_PROFILE !== 'undefined' && USER_PROFILE.name) || '';   // stored HTML-escaped
  return '<div class="nw-card">' + MN_CITY
    + '<div class="nw-top"><span class="nw-label">' + t('Total net worth') + '</span>'
    + '<button class="nw-eye" onclick="mnToggleHidden()" aria-pressed="' + hide + '" aria-label="' + (hide ? t('Show amounts') : t('Hide amounts')) + '"><i class="ti ' + (hide ? 'ti-eye-off' : 'ti-eye') + '" aria-hidden="true"></i></button>'
    + '<b class="nw-brand" translate="no">SpendWise</b></div>'
    + '<div class="nw-chips">' + MN_CHIP + MN_WAVES + '</div>'
    + (link ? '<button class="nw-open" onclick="nav(\'money\',null)" title="' + t('Open overview') + '">' + amount + '</button>' : amount)
    + '<div class="nw-change' + (down ? ' down' : '') + '"><span translate="no">' + change + '</span> ' + t('this month')
    + (typeof pfPnlBadgeHtml === 'function' && x.market_pnl_xaf !== undefined ? pfPnlBadgeHtml(x.market_pnl_xaf, hide) : '') + '</div>'
    + (earned.cashback ? '<div class="nw-cash">' + t('Savings cashback: {day} last day, {month} this month',
        { day: shown('+' + mnExact(earned.lastCashback)), month: shown('+' + mnExact(earned.cashback)) }) + '</div>' : '')
    + '<div class="nw-foot" translate="no"><span class="nw-holder">' + holder + '</span><span class="nw-digits" aria-hidden="true">•••• ••••</span></div>'
    + '</div>';
}

// ── Screens ──
CM_PAGES.money = function () {
  var x = mnTotals(), d = cmData(), month = today().slice(0, 7);
  var lossMonth = CM.profit(d.entries, month + '-01', month + '-31').losses;
  var lossAll = CM.profit(d.entries, '', '9999-99-99').losses;
  document.getElementById('mn-overview').innerHTML = cmHead(t('Overview'), 'dashboard')
    + mnUnsynced()
    + mnCardHtml(x, false)
    + (CM.ready(d.products, d.entries).all ? '' : '<div class="card" style="margin-bottom:12px">' + t('ChipsMe figures need opening cash and stock counts. Enter them in ChipsMe.') + '</div>')
    + mnTodayCard()
    + '<div class="set-list">' + mnItem('ChipsMe', x.chips, "nav('chips',null)")
    + mnItem(mnName('venture'), x.venture, "nav('venture',null)")
    + mnItem(mnName('savings'), x.savings, "nav('savings',null)")
    + (x.piggy !== undefined ? mnLine(t('House Piggy Bank'), cmMoneyText(x.piggy)) : '')
    + (x.crypto !== undefined ? mnLine('Crypto (BTC & TRX)', cmMoneyText(x.crypto)) : '')
    + (x.brvm !== undefined ? mnLine('BRVM Stocks', cmMoneyText(x.brvm)) : '')
    + mnItem(t('Personal money'), x.personal, "nav('money-settings',null)") + '</div>'
    + '<div class="set-list">' + mnLine(t('Money owed to you'), cmMoneyText(x.owed))
    + mnLine(t('Losses this month'), money(lossMonth)) + mnLine(t('Losses all time'), money(lossAll)) + '</div>'
    + mnRecoveryCard()
    + '<div class="set-list">' + cmRow('ti-settings', t('Money settings'), "nav('money-settings',null)") + '</div>';
};
CM_PAGES.venture = function () {
  var rows = mnRows(), m = MN.ventureMonth(rows, today().slice(0, 7));
  document.getElementById('pt').innerHTML = mnName('venture');
  document.getElementById('mn-venture').innerHTML = cmHead(mnName('venture'), 'money') + mnUnsynced()
    + '<div class="summary-strip">' + cmCard(t('Cash'), cmMoneyText(MN.ventureCash(rows)), 's-card-balance') + '</div>'
    + '<div class="set-list">' + mnLine(t('Income this month'), money(m.income)) + mnLine(t('Costs this month'), money(m.costs)) + '</div>'
    + mnRecoveryCard()
    + '<div class="quick-row">' + cmQuick('ti-plus', t('Income'), "mnRecord('venture','income')", true)
    + cmQuick('ti-receipt', t('Cost'), "mnRecord('venture','cost')")
    + cmQuick('ti-arrow-back-up', t('Repay capital'), "mnRecord('venture','capital_repay')")
    + cmQuick('ti-wallet', t('Set cash'), "mnRecord('venture','venture_cash')") + '</div>' + mnList('venture');
};
CM_PAGES.savings = function () {
  document.getElementById('pt').innerHTML = mnName('savings');
  document.getElementById('mn-savings').innerHTML = cmHead(mnName('savings'), 'money') + mnUnsynced()
    + '<div class="summary-strip">' + cmCard(t('Total saved'), mnExact(MN.savings(mnRows())), 's-card-income') + '</div>'
    + '<div class="quick-row">' + cmQuick('ti-plus', t('Deposit'), "mnRecord('savings','deposit')", true)
    + cmQuick('ti-minus', t('Withdraw'), "mnRecord('savings','withdraw')") + '</div>' + mnList('savings');
};
CM_PAGES['money-settings'] = function () {
  var s = mnSettings();
  function field(id, label, isMoney) {
    return '<label class="f-label" for="' + id + '">' + label + '</label><input class="f-input" id="' + id + '" type="text" autocomplete="off"' + (isMoney ? ' inputmode="decimal"' : ' maxlength="60"') + '>';
  }
  document.getElementById('mn-settings').innerHTML = cmHead(t('Money settings'), 'money') + '<div class="card cm-form" style="margin-bottom:14px">'
    + field('mn-vname', t('Name of your second business')) + field('mn-sname', t('Name of your savings account'))
    + field('mn-target', t('Startup capital to recover'), true) + field('mn-limit', t('Daily spending limit (0 to turn off)'), true)
    + '<div class="ag-error"></div><button class="btn-primary" style="width:100%" onclick="mnSaveForm()">' + t('Save changes') + '</button></div>'
    + '<div class="card cm-form"><div>' + t('Personal money now') + ': <b id="mn-now">' + cmMoneyText(MN.personal(mnRows(), expenses)) + '</b></div>'
    + '<button class="btn-ghost" onclick="mnSetBalance()">' + t('Set starting balance') + '</button></div>'
    + '<div class="set-list">' + cmRow('ti-bell', t('Phone notifications'), "nav('push',null)") + cmRow('ti-table', 'Google Sheets', "nav('sheets',null)") + cmRow('ti-device-mobile', t('Home Screen box'), "nav('box',null)") + '</div>';
  function typed(key) { return s[key] === MONEY_DEFAULTS[key] ? '' : unescHtml(s[key]); }
  document.getElementById('mn-vname').value = typed('venture_name');
  document.getElementById('mn-sname').value = typed('savings_name');
  document.getElementById('mn-target').value = s.capital_target || '';
  document.getElementById('mn-limit').value = s.daily_limit;
};

// ── Dashboard cards and alerts ──
function mnDashboard() {
  var today = document.getElementById('mn-home'), worth = document.getElementById('mn-card');
  if (!today || !worth) return;
  today.innerHTML = mnTodayCard();
  worth.innerHTML = mnCardHtml(mnTotals(), true);
  if (typeof pfRenderPanel === 'function') pfRenderPanel();
  translateDom(today); translateDom(worth);
}
/* Used by analyzeSpending(): the daily limit appears on the Notifications page. */
function mnAlerts() {
  var limit = mnSettings().daily_limit, spent = MN.todaySpend(expenses, today()), state = MN.limitState(spent, limit);
  if (state !== 'warn' && state !== 'over') return [];
  return [{ type: 'daily-limit', sev: state === 'over' ? 'critical' : 'warning', icon: '⏱️', cat: null,
    title: state === 'over' ? t('Daily limit passed') : t('Close to your daily limit'),
    desc: t('Spent today: {spent} of {limit}', { spent: money(spent), limit: money(limit) }), delta: '', since: '', tags: [] }];
}
