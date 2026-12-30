/* Portfolio & Piggy Bank UI: Crypto (BTC, TRX), BRVM Stocks, House Piggy Bank.
 * Hooks into mnDashboard() and mnTotals() without modifying existing expense,
 * ChipsMe, or KOPIA forms. */
var pfStore = createPortfolioStore({
  storage: localStorage,
  account: function () { return typeof prefsAccount === 'function' ? prefsAccount() : 'guest'; },
  signedIn: function () { return typeof cloudSignedIn === 'function' ? cloudSignedIn() : false; },
  api: function (method, path, body) { return api(method, path, body); }
});

var pfUiState = { tab: 'crypto', bizTab: 'chipsme', scenarioPct: 10, open: false, syncing: false, lastRefreshMsg: '', trxRange:'7d', trxView:'investment', trxChart:null, trxTimer:null };

function pfNewId(prefix) {
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
}

function pfPnlBadgeHtml(pnl, hide) {
  var val = Number(pnl) || 0;
  var pos = val >= 0;
  var color = pos ? '#16a34a' : '#dc2626';
  var bg = pos ? 'rgba(34,197,94,.18)' : 'rgba(239,68,68,.18)';
  var sign = pos ? '+' : '−';
  var text = hide ? '••••••' : (sign + cmMoneyText(Math.abs(val)).replace(/^−/, ''));
  return '<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;'
    + 'font-size:11px;font-weight:700;background:' + bg + ';color:' + color + ';margin-left:6px" translate="no">'
    + (pos ? '▲ ' : '▼ ') + text + '</span>';
}

function pfUnifiedTotals(base) {
  return PF.netWorth(base, pfStore.snapshot());
}

function pfTabBtn(id, label) {
  var active = pfUiState.tab === id;
  return '<button type="button" class="' + (active ? 'btn-primary' : 'btn-ghost') + '" '
    + 'style="flex:1;padding:7px 10px;font-size:12px" onclick="pfSetTab(\'' + id + '\')">' + label + '</button>';
}

function pfSetTab(tab) {
  pfUiState.tab = tab;
  pfUiState.open = true;
  pfRenderPanel();
}

function pfToggleOpen() {
  pfUiState.open = !pfUiState.open;
  pfRenderPanel();
}

async function pfSyncAndRender(refreshPrices) {
  if (pfUiState.syncing) return;
  pfUiState.syncing = true;
  pfRenderPanel();
  try {
    if (cloudSignedIn() && navigator.onLine) {
      if (refreshPrices) {
        try {
          var px = await api('POST', '/investments/refresh?force=true');
          if (px) pfStore.savePrices(px);
        } catch (e) {}
      }
      await pfStore.sync(false);
    }
    pfUiState.lastRefreshMsg = navigator.onLine ? '' : t('Offline — showing cached prices');
  } finally {
    pfUiState.syncing = false;
    if (typeof mnDashboard === 'function') mnDashboard();
    if (typeof pfRenderStickyHeader === 'function') pfRenderStickyHeader();
    if (document.querySelector('#p-money.active') && typeof CM_PAGES.money === 'function') CM_PAGES.money();
    if (document.querySelector('#p-wealth.active') && typeof CM_PAGES.wealth === 'function') CM_PAGES.wealth();
    if (document.querySelector('#p-business.active') && typeof CM_PAGES.business === 'function') CM_PAGES.business();
    pfRenderPanel();
  }
}

function pfPriceStamp(pricesObj) {
  var dates = Object.keys(pricesObj || {}).map(function (k) { return pricesObj[k] && pricesObj[k].fetched_at; }).filter(Boolean);
  if (!dates.length) return t('Cached / offline');
  dates.sort();
  return new Date(dates[dates.length - 1]).toLocaleString(typeof appLocale === 'function' ? appLocale() : 'en');
}

function pfCryptoTabHtml(nw, snap) {
  var c = nw.cryptoSummary;
  var cPrices = (snap.prices && snap.prices.crypto) || {};
  var btcPx = (cPrices.bitcoin && cPrices.bitcoin.price_xaf) || 0;
  var trxPx = (cPrices.tron && cPrices.tron.price_xaf) || 0;
  var rowsHtml = c.items.length ? c.items.map(function (h) {
    return '<div class="notif-row" style="padding:10px 0">'
      + '<div style="flex:1;min-width:0">'
      + '<div class="nr-title">' + escHtml(h.symbol) + ' · ' + Number(h.quantity) + '</div>'
      + '<div class="nr-desc">' + t('Invested') + ': ' + cmMoneyText(h.total_invested_xaf)
      + (h.note ? ' · ' + escHtml(h.note) : '') + '</div></div>'
      + '<div style="text-align:right">'
      + '<div><b>' + cmMoneyText(h.current_value_xaf) + '</b></div>'
      + '<div>' + pfPnlBadgeHtml(h.unrealized_pnl_xaf, false) + '</div>'
      + '<button class="text-link" onclick="pfDeleteItem(\'crypto\',\'' + escHtml(h.id) + '\')">' + t('Delete') + '</button>'
      + '</div></div>';
  }).join('') : '<div class="nr-desc" style="padding:8px 0">' + t('No crypto holdings yet.') + '</div>';

  return '<div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;font-size:12px;margin-bottom:10px">'
    + '<span>BTC: <b>' + (btcPx ? cmMoneyText(btcPx) : '—') + '</b> · TRX: <b>' + (trxPx ? cmMoneyText(trxPx) : '—') + '</b></span>'
    + '<span class="nr-desc">' + escHtml(pfPriceStamp(cPrices)) + '</span></div>'
    + '<div class="set-list" style="margin-bottom:10px">'
    + mnLine(t('Crypto value'), cmMoneyText(c.total_value_xaf))
    + mnLine(t('Unrealized P&L'), pfPnlBadgeHtml(c.unrealized_pnl_xaf, false))
    + '</div>'
    + rowsHtml
    + '<div style="border-top:1px solid var(--border);padding-top:10px;margin-top:10px">'
    + '<div style="font-size:12px;font-weight:700;margin-bottom:6px">' + t('Log Crypto Holding') + '</div>'
    + '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px">'
    + '<select class="f-input" id="pf-cg-id"><option value="bitcoin">BTC (Bitcoin)</option><option value="tron">TRX (TRON)</option></select>'
    + '<input class="f-input" id="pf-cg-qty" type="number" step="any" min="0" placeholder="' + t('Quantity') + '">'
    + '</div>'
    + '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px">'
    + '<input class="f-input" id="pf-cg-inv" type="number" step="any" min="0" placeholder="' + t('Invested (XAF)') + '">'
    + '<input class="f-input" id="pf-cg-note" type="text" maxlength="100" placeholder="' + t('Note (optional)') + '">'
    + '</div>'
    + '<button class="btn-primary" style="width:100%" onclick="pfSaveCrypto()">' + t('Save Crypto') + '</button>'
    + '</div>';
}

function pfBrvmTabHtml(nw, snap) {
  var b = nw.brvmSummary;
  var bPrices = (snap.prices && snap.prices.brvm) || {};
  var tickerLine = ['SNTS', 'ORAC', 'ETIT', 'ECOC'].map(function (tk) {
    var px = bPrices[tk] && bPrices[tk].price_xof;
    return tk + ': <b>' + (px ? cmMoneyText(px) : '—') + '</b>';
  }).join(' · ');

  var rowsHtml = b.items.length ? b.items.map(function (p) {
    return '<div class="notif-row" style="padding:10px 0">'
      + '<div style="flex:1;min-width:0">'
      + '<div class="nr-title">' + escHtml(p.ticker) + ' (' + escHtml(p.company_name || '') + ') · ' + p.shares_count + ' sh</div>'
      + '<div class="nr-desc">' + t('Avg buy') + ': ' + cmMoneyText(p.avg_buy_price_xof)
      + (p.dividends_received_xof ? ' · ' + t('Div') + ': ' + cmMoneyText(p.dividends_received_xof) : '')
      + '</div></div>'
      + '<div style="text-align:right">'
      + '<div><b>' + cmMoneyText(p.current_value_xof) + '</b></div>'
      + '<div>' + pfPnlBadgeHtml(p.net_pnl_xof, false) + '</div>'
      + '<button class="text-link" onclick="pfDeleteItem(\'brvm\',\'' + escHtml(p.id) + '\')">' + t('Delete') + '</button>'
      + '</div></div>';
  }).join('') : '<div class="nr-desc" style="padding:8px 0">' + t('No BRVM positions yet.') + '</div>';

  return '<div style="font-size:11.5px;margin-bottom:10px;line-height:1.5">' + tickerLine + '</div>'
    + '<div class="set-list" style="margin-bottom:10px">'
    + mnLine(t('BRVM value (1:1 XAF)'), cmMoneyText(b.total_value_xof))
    + mnLine(t('Net P&L (incl. dividends)'), pfPnlBadgeHtml(b.net_pnl_xof, false))
    + '</div>'
    + rowsHtml
    + '<div style="border-top:1px solid var(--border);padding-top:10px;margin-top:10px">'
    + '<div style="font-size:12px;font-weight:700;margin-bottom:6px">' + t('Log BRVM Stock / Dividend') + '</div>'
    + '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px">'
    + '<select class="f-input" id="pf-brvm-tk"><option value="SNTS">SNTS (Sonatel)</option><option value="ORAC">ORAC (Orange CI)</option><option value="ETIT">ETIT (Ecobank TI)</option><option value="ECOC">ECOC (Ecobank CI)</option></select>'
    + '<input class="f-input" id="pf-brvm-sh" type="number" step="1" min="0" placeholder="' + t('Shares') + '">'
    + '</div>'
    + '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px">'
    + '<input class="f-input" id="pf-brvm-avg" type="number" step="any" min="0" placeholder="' + t('Avg buy (XOF)') + '">'
    + '<input class="f-input" id="pf-brvm-div" type="number" step="any" min="0" placeholder="' + t('Dividends (XOF)') + '">'
    + '</div>'
    + '<button class="btn-primary" style="width:100%" onclick="pfSaveBrvm()">' + t('Save BRVM Position') + '</button>'
    + '</div>';
}

function pfPiggyTabHtml(nw) {
  var pg = nw.piggySummary;
  var rowsHtml = pg.items.length ? pg.items.slice(0, 30).map(function (e) {
    var dep = e.entry_type === 'deposit';
    return '<div class="notif-row" style="padding:10px 0">'
      + '<div style="flex:1;min-width:0">'
      + '<div class="nr-title">' + (dep ? t('Deposit') : t('Withdrawal'))
      + (e.from_daily_cash ? ' · <span class="nr-desc">' + t('Internal transfer') + '</span>' : '') + '</div>'
      + '<div class="nr-desc">' + escHtml(e.date) + (e.note ? ' · ' + escHtml(e.note) : '') + '</div></div>'
      + '<div style="text-align:right">'
      + '<b style="color:' + (dep ? 'var(--green)' : 'var(--red)') + '">' + (dep ? '+' : '−') + cmMoneyText(e.amount) + '</b><br>'
      + '<button class="text-link" onclick="pfDeleteItem(\'piggy\',\'' + escHtml(e.id) + '\')">' + t('Delete') + '</button>'
      + '</div></div>';
  }).join('') : '<div class="nr-desc" style="padding:8px 0">' + t('No piggy bank entries yet.') + '</div>';

  return '<div class="set-list" style="margin-bottom:10px">'
    + mnLine(t('House Piggy Bank'), cmMoneyText(pg.balance_xaf))
    + '</div>'
    + '<div style="border-top:1px solid var(--border);padding-top:10px;margin-bottom:10px">'
    + '<div style="font-size:12px;font-weight:700;margin-bottom:6px">' + t('Log Piggy Bank Transfer') + '</div>'
    + '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px">'
    + '<select class="f-input" id="pf-pg-type"><option value="deposit">' + t('Deposit') + '</option><option value="withdraw">' + t('Withdrawal') + '</option></select>'
    + '<input class="f-input" id="pf-pg-amt" type="number" step="any" min="1" placeholder="' + t('Amount (XAF)') + '">'
    + '</div>'
    + '<input class="f-input" id="pf-pg-note" type="text" maxlength="100" style="margin-bottom:8px" placeholder="' + t('Note (optional)') + '">'
    + '<label class="set-row" style="margin-bottom:8px;padding:6px 0">' + t('Internal transfer with daily cash (not an expense)')
    + '<span class="switch"><input type="checkbox" id="pf-pg-cash" checked><span></span></span></label>'
    + '<button class="btn-primary" style="width:100%" onclick="pfSavePiggy()">' + t('Save Piggy Entry') + '</button>'
    + '</div>'
    + rowsHtml;
}

function pfRenderPanel() {
  var box = document.getElementById('pf-dashboard');
  if (!box) return;
  var snap = pfStore.snapshot();
  var base = typeof mnBaseTotals === 'function' ? mnBaseTotals() : { chips: 0, venture: 0, savings: 0, personal: 0 };
  var nw = PF.netWorth(base, snap);
  var body = '';
  if (pfUiState.open) {
    var tabHtml = pfUiState.tab === 'crypto' ? pfCryptoTabHtml(nw, snap)
      : pfUiState.tab === 'brvm' ? pfBrvmTabHtml(nw, snap)
      : pfPiggyTabHtml(nw);
    body = '<div style="display:flex;gap:6px;margin:10px 0">'
      + pfTabBtn('crypto', 'Crypto')
      + pfTabBtn('brvm', 'BRVM')
      + pfTabBtn('piggy', t('Piggy Bank'))
      + '</div>'
      + (pfUiState.lastRefreshMsg ? '<div class="nr-desc" style="margin-bottom:8px">' + escHtml(pfUiState.lastRefreshMsg) + '</div>' : '')
      + tabHtml;
  }

  box.innerHTML = '<div class="card" style="margin-top:14px">'
    + '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">'
    + '<button type="button" class="text-link" style="font-size:14px;font-weight:700;color:var(--text1);text-decoration:none;display:flex;align-items:center;gap:6px" onclick="pfToggleOpen()">'
    + '<i class="ti ti-chart-pie" aria-hidden="true"></i>' + t('Investments & Piggy Bank')
    + pfPnlBadgeHtml(nw.market_pnl_xaf, typeof mnHidden === 'function' && mnHidden())
    + '<i class="ti ' + (pfUiState.open ? 'ti-chevron-up' : 'ti-chevron-down') + '" aria-hidden="true"></i></button>'
    + '<button type="button" class="btn-ghost" style="padding:5px 10px;font-size:12px" ' + (pfUiState.syncing ? 'disabled ' : '') + 'onclick="pfSyncAndRender(true)">'
    + (pfUiState.syncing ? t('Refreshing…') : t('Refresh prices')) + '</button>'
    + '</div>'
    + '<div style="display:flex;gap:12px;flex-wrap:wrap;font-size:12px;color:var(--text2);margin-top:6px">'
    + '<span>Crypto: <b>' + cmMoneyText(nw.crypto) + '</b></span>'
    + '<span>BRVM: <b>' + cmMoneyText(nw.brvm) + '</b></span>'
    + '<span>' + t('Piggy Bank') + ': <b>' + cmMoneyText(nw.piggy) + '</b></span>'
    + '</div>'
    + body + '</div>';
  if (typeof translateDom === 'function') translateDom(box);
}

function pfSaveCrypto() {
  var cg = document.getElementById('pf-cg-id').value;
  var qty = Number(document.getElementById('pf-cg-qty').value);
  var inv = Number(document.getElementById('pf-cg-inv').value);
  var note = (document.getElementById('pf-cg-note').value || '').trim();
  if (!(qty >= 0) || !(inv >= 0) || (qty === 0 && inv === 0)) { toast(t('Enter a valid amount.'), '⚠️'); return; }
  var meta = PF.CRYPTO_META[cg];
  var snap = pfStore.snapshot();
  var cachedPx = (snap.prices && snap.prices.crypto && snap.prices.crypto[cg] && snap.prices.crypto[cg].price_xaf) || 0;
  pfStore.put('crypto', {
    id: pfNewId('cg'),
    coingecko_id: cg,
    symbol: meta.symbol,
    quantity: qty,
    total_invested_xaf: inv,
    last_price_xaf: cachedPx,
    note: escHtml(note),
    updated_at: new Date().toISOString()
  });
  toast(t('Saved'));
  pfSyncAndRender(false);
}

function pfSaveBrvm() {
  var tk = document.getElementById('pf-brvm-tk').value;
  var sh = parseInt(document.getElementById('pf-brvm-sh').value, 10) || 0;
  var avg = Number(document.getElementById('pf-brvm-avg').value) || 0;
  var div = Number(document.getElementById('pf-brvm-div').value) || 0;
  if (sh < 0 || avg < 0 || div < 0 || (sh === 0 && div === 0)) { toast(t('Enter a valid amount.'), '⚠️'); return; }
  var meta = PF.BRVM_META[tk];
  var snap = pfStore.snapshot();
  var cachedPx = (snap.prices && snap.prices.brvm && snap.prices.brvm[tk] && snap.prices.brvm[tk].price_xof) || 0;
  pfStore.put('brvm', {
    id: pfNewId('brvm'),
    ticker: tk,
    company_name: meta.company_name,
    shares_count: sh,
    avg_buy_price_xof: avg,
    last_price_xof: cachedPx,
    dividends_received_xof: div,
    note: '',
    updated_at: new Date().toISOString()
  });
  toast(t('Saved'));
  pfSyncAndRender(false);
}

function pfSavePiggy() {
  var et = document.getElementById('pf-pg-type').value;
  var amt = Number(document.getElementById('pf-pg-amt').value);
  var note = (document.getElementById('pf-pg-note').value || '').trim();
  var fromCash = document.getElementById('pf-pg-cash').checked;
  if (!(amt > 0)) { toast(t('Enter a valid amount.'), '⚠️'); return; }
  pfStore.put('piggy', {
    id: pfNewId('pg'),
    entry_type: et,
    amount: amt,
    from_daily_cash: fromCash,
    date: typeof today === 'function' ? today() : new Date().toISOString().slice(0, 10),
    note: escHtml(note),
    updated_at: new Date().toISOString()
  });
  toast(t('Saved'));
  pfSyncAndRender(false);
}

function pfDeleteItem(kind, id) {
  pfStore.remove(kind, id);
  toast(t('Deleted'));
  pfSyncAndRender(false);
}

function pfSetScenario(pct) {
  pfUiState.scenarioPct = pct;
  if (typeof CM_PAGES !== 'undefined' && typeof CM_PAGES.wealth === 'function') CM_PAGES.wealth();
}

function pfScenarioCardHtml(nw) {
  var sc = PF.scenario(nw, pfUiState.scenarioPct);
  var btns = [10, 25, -10, -25].map(function (p) {
    var active = pfUiState.scenarioPct === p;
    return '<button type="button" class="' + (active ? 'btn-primary' : 'btn-ghost') + '" style="flex:1;padding:6px 8px;font-size:12px" onclick="pfSetScenario(' + p + ')">' + (p > 0 ? '+' : '') + p + '%</button>';
  }).join('');
  return '<div class="card" style="margin-bottom:14px">'
    + '<div class="card-head"><div><div class="card-title">🧮 ' + t('Market Scenario / P&L Calculator') + '</div>'
    + '<div class="card-sub">' + t('Simulate BTC/TRX & BRVM moves based on invested XAF') + '</div></div></div>'
    + '<div style="display:flex;gap:6px;margin-bottom:10px">' + btns + '</div>'
    + '<div class="set-list">'
    + mnLine(t('Crypto simulated value'), cmMoneyText(sc.crypto_value_xaf) + pfPnlBadgeHtml(sc.crypto_pnl_xaf, false))
    + mnLine(t('BRVM simulated value'), cmMoneyText(sc.brvm_value_xof) + pfPnlBadgeHtml(sc.brvm_pnl_xof, false))
    + mnLine(t('Combined market value'), cmMoneyText(sc.total_market_value_xaf) + pfPnlBadgeHtml(sc.total_market_pnl_xaf, false))
    + '</div></div>';
}

function pfRenderRecatBanner() {
  var box = document.getElementById('pf-recat-banner');
  if (!box || typeof expenses === 'undefined') return;
  var legacy = { utilities: 1, utility: 1, bills: 1, groceries: 1, savings: 1, other: 1, transport: 1, shopping: 1, entertainment: 1, health: 1, education: 1, rent: 1, subscriptions: 1, freelance: 1, salary: 1 };
  var count = expenses.filter(function (e) { return legacy[e.cat]; }).length;
  if (!count) { box.innerHTML = ''; return; }
  box.innerHTML = '<div class="card" style="margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">'
    + '<div style="font-size:12.5px"><b>' + t('{n} transactions', { n: count }) + '</b> ' + t('still use legacy categories (utilities, other, etc.).') + '</div>'
    + '<button type="button" class="btn-primary" style="padding:6px 12px;font-size:12px" onclick="pfRecategorizeAll()">' + t('Preview & Re-categorize') + '</button>'
    + '</div>';
}

// ── Tab 3: Business (ChipsMe & KOPIA segmented toggle) ──
function pfSetBizTab(which) {
  pfUiState.bizTab = which;
  if (typeof CM_PAGES.business === 'function') CM_PAGES.business();
}

if (typeof CM_PAGES !== 'undefined') {
  if (typeof MN_PAGE_IDS !== 'undefined') {
    if (MN_PAGE_IDS.indexOf('business') < 0) MN_PAGE_IDS.push('business');
    if (MN_PAGE_IDS.indexOf('wealth') < 0) MN_PAGE_IDS.push('wealth');
  }
  CM_PAGES.business = function () {
    var box = document.getElementById('pf-business-box');
    if (!box) return;
    var isChips = pfUiState.bizTab !== 'kopia';
    var d = typeof cmData === 'function' ? cmData() : { products: [], entries: [] };
    var rows = typeof mnRows === 'function' ? mnRows() : [];
    var m = typeof today === 'function' ? today().slice(0, 7) : '';

    var seg = '<div class="seg" style="margin-bottom:14px">'
      + '<button type="button" class="' + (isChips ? 'active' : '') + '" onclick="pfSetBizTab(\'chipsme\')">ChipsMe</button>'
      + '<button type="button" class="' + (!isChips ? 'active' : '') + '" onclick="pfSetBizTab(\'kopia\')">KOPIA</button>'
      + '</div>';

    var body = '';
    if (isChips) {
      var cap = CM.capital(d.products, d.entries);
      var prof = CM.profit(d.entries, m + '-01', m + '-31');
      var owed = CM.totalOwed(d.entries);
      var stockVal = CM.stockValue(d.products, d.entries);
      body = '<div class="summary-strip" style="margin-bottom:14px">'
        + cmCard(t('Net Capital'), cmMoneyText(cap), 's-card-balance')
        + cmCard(t('Stock Value'), cmMoneyText(stockVal), 's-card-budget')
        + cmCard(t('Month Profit'), cmMoneyText(prof.profit), 's-card-income')
        + '</div>'
        + '<div class="set-list" style="margin-bottom:14px">'
        + mnLine(t('Money owed to you'), cmMoneyText(owed))
        + mnLine(t('Losses this month'), money(prof.losses))
        + '</div>'
        + '<div class="quick-row">'
        + cmQuick('ti-plus', t('Record Sale'), "nav('chips-sale',null)", true)
        + cmQuick('ti-package', t('Stock & Counts'), "nav('chips-stock',null)")
        + cmQuick('ti-users', t('Contacts'), "nav('chips-contacts',null)")
        + cmQuick('ti-arrow-right', t('Full ChipsMe'), "nav('chips',null)")
        + '</div>';
    } else {
      var kCash = MN.ventureCash(rows);
      var km = MN.ventureMonth(rows, m);
      var kNet = CM.round(km.income - km.costs);
      body = '<div class="summary-strip" style="margin-bottom:14px">'
        + cmCard(t('KOPIA Cash'), cmMoneyText(kCash), 's-card-balance')
        + cmCard(t('Month Revenue'), cmMoneyText(km.income), 's-card-income')
        + cmCard(t('Month Net Profit'), cmMoneyText(kNet), 's-card-budget')
        + '</div>'
        + '<div class="set-list" style="margin-bottom:14px">'
        + mnLine(t('Paper / Ink / Costs (month)'), money(km.costs))
        + '</div>'
        + '<div class="quick-row">'
        + cmQuick('ti-plus', t('Print Income'), "mnRecord('venture','income')", true)
        + cmQuick('ti-receipt', t('Paper / Ink Cost'), "mnRecord('venture','cost')")
        + cmQuick('ti-arrow-right', t('Full KOPIA Ledger'), "nav('venture',null)")
        + '</div>';
    }
    box.innerHTML = seg + body;
    if (typeof translateDom === 'function') translateDom(box);
  };

  // ── Tab 4: Investments & Piggy Bank ──
  CM_PAGES.wealth = function () {
    var box = document.getElementById('pf-wealth-box');
    if (!box) return;
    var snap = pfStore.snapshot();
    var base = typeof mnBaseTotals === 'function' ? mnBaseTotals() : { chips: 0, venture: 0, savings: 0, personal: 0 };
    var nw = PF.netWorth(base, snap);
    var stamp = pfPriceStamp(Object.assign({}, (snap.prices && snap.prices.crypto) || {}, (snap.prices && snap.prices.brvm) || {}));
    box.innerHTML = '<div class="card" style="margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">'
      + '<div><div class="card-title">' + t('Investments & Piggy Bank') + pfPnlBadgeHtml(nw.market_pnl_xaf, false) + '</div>'
      + '<div class="nr-desc">' + t('Last updated') + ': ' + escHtml(stamp) + (pfUiState.lastRefreshMsg ? ' · ' + escHtml(pfUiState.lastRefreshMsg) : '') + '</div></div>'
      + '<button type="button" class="btn-primary" style="padding:7px 14px;font-size:12.5px" ' + (pfUiState.syncing ? 'disabled ' : '') + 'onclick="pfSyncAndRender(true)">'
      + (pfUiState.syncing ? t('Refreshing…') : t('Refresh prices')) + '</button></div>'
      + '<div class="card" style="margin-bottom:14px">'
      + '<div class="card-head"><div><div class="card-title">🐷 ' + t('House Piggy Bank & Savings') + '</div></div></div>'
      + '<div class="set-list" style="margin-bottom:10px">'
      + mnLine(t('Bank Savings'), cmMoneyText(nw.savings))
      + mnLine(t('House Piggy Bank'), cmMoneyText(nw.piggy))
      + '</div>'
      + pfPiggyTabHtml(nw)
      + '</div>'
      + '<div class="card" style="margin-bottom:14px">'
      + '<div class="card-head"><div><div class="card-title">₿ ' + t('Crypto (BTC & TRX)') + '</div></div></div>'
      + pfCryptoTabHtml(nw, snap)
      + '</div>'
      + '<div class="card" style="margin-bottom:14px">'
      + '<div class="card-head"><div><div class="card-title">📈 ' + t('BRVM Portfolio (SNTS, ORAC, ETIT, ECOC)') + '</div></div></div>'
      + pfBrvmTabHtml(nw, snap)
      + '</div>'
      + pfScenarioCardHtml(nw);
    if (typeof translateDom === 'function') translateDom(box);
  };
}

// ── Non-destructive one-time re-categorization helper (with dry-run preview) ──
async function pfRecategorizeAll() {
  if (typeof expenses === 'undefined' || !Array.isArray(expenses)) return;
  var res = PF.recategorizeHistory(expenses);
  var flagged = expenses.filter(function (e) { return e.date === '2026-11-30' && (e.cat === 'transport' || e.cat === 'transit'); });
  if (!res.updatedCount && !flagged.length) {
    toast(t('All existing transactions are already categorized.'));
    return;
  }
  var msg = t('Dry-run preview: {n} transactions will be re-categorized (zero rows deleted).', { n: res.updatedCount })
    + (flagged.length ? '\n' + t('Flagged 2026-11-30 Transport rows: {n}', { n: flagged.length }) : '')
    + '\n\n' + t('Apply updates now?');
  if (!confirm(msg)) return;
  expenses = res.expenses;
  if (typeof ensureCustomCategories === 'function') ensureCustomCategories();
  if (typeof save === 'function') save();
  if (typeof cloudSignedIn === 'function' && cloudSignedIn()) {
    try { await api('POST', '/portfolio/recategorize?dry_run=false'); } catch (e) {}
  }
  if (typeof renderDashboard === 'function') renderDashboard();
  if (typeof applyExpFilters === 'function') applyExpFilters();
  if (typeof syncToCloud === 'function') syncToCloud();
  toast(t('Re-categorized {n} transactions without deleting any data.', { n: res.updatedCount }));
}


// ── TRON chart modal (dashboard/wealth) ─────────────────────────────────────
function openTronChart(range){
  pfUiState.trxRange = range || pfUiState.trxRange || '7d';
  pfUiState.open = true;
  renderTronChartModal();
  loadTronChart(pfUiState.trxRange);
}
function closeTronChart(){
  var m=document.getElementById('trx-chart-modal'); if(m) m.style.display='none';
  if(pfUiState.trxTimer){ clearInterval(pfUiState.trxTimer); pfUiState.trxTimer=null; }
}
function renderTronChartModal(){
  var m=document.getElementById('trx-chart-modal');
  if(!m){
    m=document.createElement('div'); m.id='trx-chart-modal';
    m.style.cssText='display:none;position:fixed;inset:0;background:rgba(0,0,0,.72);z-index:3200;align-items:center;justify-content:center;padding:14px;backdrop-filter:blur(6px)';
    m.innerHTML = `
      <div style="background:#1C1E22;border:1px solid #2a2d33;border-radius:20px;width:100%;max-width:760px;max-height:92vh;overflow:auto;box-shadow:0 20px 60px rgba(0,0,0,.45);color:#F5F5F5">
        <div style="display:flex;align-items:center;justify-content:space-between;padding:18px 18px 10px;border-bottom:1px solid #2a2d33">
          <div>
            <div style="font-size:12px;color:#9aa0a6;font-weight:700;letter-spacing:.08em;text-transform:uppercase">TRON (TRX) — Real-time</div>
            <div style="font-size:20px;font-weight:800;margin-top:4px">TRX Investment Chart</div>
          </div>
          <button onclick="closeTronChart()" style="width:34px;height:34px;border-radius:10px;border:1px solid #333;background:#121316;color:#fff;cursor:pointer">✕</button>
        </div>
        <div style="padding:14px 18px">
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;margin-bottom:10px">
            <div id="trx-range-pills" style="display:flex;gap:6px;flex-wrap:wrap"></div>
            <div style="display:flex;gap:8px;align-items:center">
              <button id="trx-view-invest" onclick="setTrxView('investment')" class="btn-primary" style="padding:8px 10px;font-size:12px">My Investment (FCFA)</button>
              <button id="trx-view-price" onclick="setTrxView('price')" class="btn-ghost" style="padding:8px 10px;font-size:12px">TRX Price (FCFA)</button>
            </div>
          </div>
          <div id="trx-chart-meta" style="font-size:12px;color:#9aa0a6;margin-bottom:8px">Loading...</div>
          <div style="background:#121316;border:1px solid #2a2d33;border-radius:14px;padding:10px">
            <svg id="trx-chart-svg" viewBox="0 0 720 280" style="width:100%;height:280px;display:block"></svg>
          </div>
          <div id="trx-chart-summary" style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-top:12px"></div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between;margin-top:12px">
            <div style="font-size:12px;color:#9aa0a6">Avg buy: <span style="color:#F5C518;font-weight:700">64.07 FCFA</span> • Invested: <span style="color:#F5C518;font-weight:700">FCFA 614</span> (Dec 21, 2023)</div>
            <div style="display:flex;gap:8px;align-items:center">
              <input id="trx-qty-input" type="number" step="0.0001" min="0" placeholder="9.5835" style="width:130px;padding:9px 10px;border-radius:10px;border:1px solid #333;background:#121316;color:#fff;font:inherit;font-size:13px">
              <button onclick="saveTrxQuantity()" class="btn-ghost" style="padding:9px 10px;font-size:12px">Update TRX Balance</button>
              <button onclick="loadTronChart(pfUiState.trxRange,true)" class="btn-primary" style="padding:9px 10px;font-size:12px">Refresh prices</button>
            </div>
          </div>
        </div>
      </div>`;
    document.body.appendChild(m);
  }
  m.style.display='flex';
  renderTrxRangePills();
}
function renderTrxRangePills(){
  var el=document.getElementById('trx-range-pills'); if(!el) return;
  var ranges=[['1d','1D'],['7d','7D'],['30d','1M'],['90d','3M'],['since_2023','SINCE DEC 2023']];
  el.innerHTML = ranges.map(r=>`<button onclick="loadTronChart('${r[0]}')" style="padding:7px 10px;border-radius:999px;border:1px solid ${pfUiState.trxRange===r[0]?'#F5C518':'#333'};background:${pfUiState.trxRange===r[0]?'rgba(245,197,24,.15)':'#121316'};color:${pfUiState.trxRange===r[0]?'#F5C518':'#ddd'};font-size:11px;font-weight:700;cursor:pointer">${r[1]}</button>`).join('');
}
function setTrxView(v){ pfUiState.trxView=v; var a=document.getElementById('trx-view-invest'); var b=document.getElementById('trx-view-price'); if(a&&b){ a.className=v==='investment'?'btn-primary':'btn-ghost'; b.className=v==='price'?'btn-primary':'btn-ghost'; } drawTronChart(); }
async function loadTronChart(range, force){
  pfUiState.trxRange = range || pfUiState.trxRange || '7d';
  renderTronChartModal();
  var meta=document.getElementById('trx-chart-meta'); if(meta) meta.textContent='Loading TRX chart...';
  try{
    const data = await PortfolioStore.fetchTronChart(pfUiState.trxRange);
    pfUiState.trxChart = data;
    if(document.getElementById('trx-qty-input') && data && data.quantity!=null) document.getElementById('trx-qty-input').value = data.quantity;
    renderTrxRangePills();
    drawTronChart();
    if(meta){
      const src = (data.source==='live') ? 'Live' : 'Cached';
      meta.innerHTML = `<span style="color:${src==='Live'?'#22c55e':'#F5C518'};font-weight:700">${src}</span> • Updated ${new Date(data.updated_at || Date.now()).toLocaleString()} • 60s auto-refresh`;
    }
    if(pfUiState.trxTimer) clearInterval(pfUiState.trxTimer);
    pfUiState.trxTimer = setInterval(()=>{ if(document.getElementById('trx-chart-modal')?.style.display==='flex') loadTronChart(pfUiState.trxRange,false); }, 60000);
  }catch(e){
    if(meta) meta.textContent = 'Could not load TRX chart. Showing cached data if available.';
  }
}
function drawTronChart(){
  const d = pfUiState.trxChart; if(!d) return;
  const svg = document.getElementById('trx-chart-svg'); if(!svg) return;
  const series = (pfUiState.trxView==='price' ? d.prices : d.position_series) || [];
  const w=720,h=280,pad={l:55,r:20,t:20,b:30};
  if(!series.length){ svg.innerHTML = `<text x="360" y="140" text-anchor="middle" fill="#9aa0a6" font-size="14">No chart data available (offline cache empty)</text>`; renderTronSummary(d); return; }
  const ys = series.map(p=>+p[1]||0);
  const xs = series.map(p=>+p[0]||0);
  const minY = Math.min(...ys, pfUiState.trxView==='price' ? (d.avg_buy_price_xaf||0) : (d.total_invested_xaf||0));
  const maxY = Math.max(...ys, pfUiState.trxView==='price' ? (d.avg_buy_price_xaf||0) : (d.total_invested_xaf||0));
  const spanY = (maxY-minY) || 1;
  const minX = Math.min(...xs), maxX=Math.max(...xs); const spanX=(maxX-minX)||1;
  const x = v => pad.l + ((v-minX)/spanX)*(w-pad.l-pad.r);
  const y = v => (h-pad.b) - ((v-minY)/spanY)*(h-pad.t-pad.b);
  const pts = series.map(p=>`${x(+p[0]).toFixed(1)},${y(+p[1]).toFixed(1)}`).join(' ');
  const area = `${x(minX).toFixed(1)},${(h-pad.b).toFixed(1)} ${pts} ${x(maxX).toFixed(1)},${(h-pad.b).toFixed(1)}`;
  const refVal = pfUiState.trxView==='price' ? (d.avg_buy_price_xaf||64.07) : (d.total_invested_xaf||614);
  const refY = y(refVal);
  const last = series[series.length-1];
  const curY = y(+last[1]||0);
  svg.innerHTML = `
    <defs><linearGradient id="trxG" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#F5C518" stop-opacity="0.35"/><stop offset="100%" stop-color="#F5C518" stop-opacity="0"/></linearGradient></defs>
    <rect x="0" y="0" width="${w}" height="${h}" fill="#121316" rx="10"/>
    <line x1="${pad.l}" y1="${refY}" x2="${w-pad.r}" y2="${refY}" stroke="#F5C518" stroke-dasharray="6 5" stroke-width="1.5" opacity="0.9"/>
    <text x="${w-pad.r}" y="${Math.max(14,refY-6)}" text-anchor="end" fill="#F5C518" font-size="11">Avg Buy ${pfUiState.trxView==='price'?'64.07 FCFA':'614 FCFA'}</text>
    <polygon points="${area}" fill="url(#trxG)"></polygon>
    <polyline points="${pts}" fill="none" stroke="#F5C518" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"></polyline>
    <circle cx="${x(+last[0])}" cy="${curY}" r="4" fill="#F5C518"/>
    <text x="${pad.l}" y="${h-8}" fill="#888" font-size="10">${new Date(minX).toLocaleDateString()}</text>
    <text x="${w-pad.r}" y="${h-8}" text-anchor="end" fill="#888" font-size="10">${new Date(maxX).toLocaleDateString()}</text>
    <text x="8" y="${pad.t+10}" fill="#888" font-size="10">${(maxY).toFixed(2)}</text>
    <text x="8" y="${h-pad.b}" fill="#888" font-size="10">${(minY).toFixed(2)}</text>
  `;
  renderTronSummary(d);
}
function renderTronSummary(d){
  const el=document.getElementById('trx-chart-summary'); if(!el) return;
  const cur = +d.current_value_xaf||0; const inv=+d.total_invested_xaf||0; const pnl=+d.unrealized_pnl_xaf||0; const pct=+d.unrealized_pnl_pct||0;
  const fmt = (n)=> 'FCFA ' + Math.round(+n||0).toLocaleString('en-US');
  const pnlColor = pnl>=0 ? '#22c55e':'#ef4444';
  el.innerHTML = `
    <div style="background:#121316;border:1px solid #2a2d33;border-radius:12px;padding:10px"><div style="font-size:11px;color:#9aa0a6">Quantity</div><div style="font-size:16px;font-weight:800;font-variant-numeric:tabular-nums">${(+d.quantity||0).toFixed(4)} TRX</div></div>
    <div style="background:#121316;border:1px solid #2a2d33;border-radius:12px;padding:10px"><div style="font-size:11px;color:#9aa0a6">Invested (Dec 21, 2023)</div><div style="font-size:16px;font-weight:800;font-variant-numeric:tabular-nums">${fmt(inv)}</div></div>
    <div style="background:#121316;border:1px solid #2a2d33;border-radius:12px;padding:10px"><div style="font-size:11px;color:#9aa0a6">Current Value</div><div style="font-size:16px;font-weight:800;font-variant-numeric:tabular-nums">${fmt(cur)}</div></div>
    <div style="background:#121316;border:1px solid #2a2d33;border-radius:12px;padding:10px"><div style="font-size:11px;color:#9aa0a6">Unrealized Gain</div><div style="font-size:16px;font-weight:800;font-variant-numeric:tabular-nums;color:${pnlColor}">${pnl>=0?'+':''}${fmt(pnl)} (${pct>=0?'+':''}${pct.toFixed(2)}%)</div></div>`;
}
async function saveTronQuantity(){
  const inp=document.getElementById('trx-qty-input'); if(!inp) return;
  const q = parseFloat(inp.value);
  if(isNaN(q) || q<0){ alert('Enter a valid quantity'); return; }
  try{
    await PortfolioStore.updateTronQuantity(q);
    await loadTronChart(pfUiState.trxRange, true);
    if(typeof renderHome==='function') renderHome();
  }catch(e){ alert('Could not update TRX quantity.'); }
}
