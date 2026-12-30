/* Crypto (BTC, TRX), BRVM stocks, House Piggy Bank & Unified Net Worth.
 * Pure calculation helpers + offline-first per-account localStorage store. */
var PF = (function () {
  var CRYPTO_META = {
    bitcoin: { coingecko_id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin' },
    tron: { coingecko_id: 'tron', symbol: 'TRX', name: 'TRON' }
  };
  var BRVM_META = {
    SNTS: { ticker: 'SNTS', company_name: 'Sonatel SN' },
    ORAC: { ticker: 'ORAC', company_name: 'Orange CI' },
    ETIT: { ticker: 'ETIT', company_name: 'Ecobank TI' },
    ECOC: { ticker: 'ECOC', company_name: 'Ecobank CI' }
  };

  var CATEGORY_KEYWORDS = [
    ['savings_transfer', ['piggy', 'biggy', 'savings']],
    ['gifts_family', ['hairstyle', 'hairstyles', 'rosy', 'foku', 'grace', 'gift', 'gifts']],
    ['connectivity', ['mtn', 'orange', 'camtel', 'data', 'bundle', 'nigh bundle', 'credit', 'crédit', 'internet', 'mb', 'gb']],
    ['social', ['juice', 'pizza', 'somewhere', 'chilling', 'betpawa']],
    ['food', ['pus pus', 'beans', 'bread', 'soya', 'meat', 'tomato', 'pepper', 'groundnut', 'gâteau', 'gateau', 'food', 'snacks', 'ya gout', 'y’a goût', "y'a gout", 'socision']],
    ['transit', ['transport', 'phibmat', 'santa lucia', 'top rank', 'bonanjo', 'saker', 'mabanda', 'tradex', 'dikolo', 'from ']],
    ['tech', ['render', 'iphone', 'battery', 'charger', 'windows', 'hosting', 'server', 'ssd', 'laptop']],
    ['business_ops', ['chipsme', 'sachet', 'sachets', 'plastic', 'photocopy', 'photos', 'print']]
  ];

  function classifyCategory(text, fallback) {
    var low = String(text || '').toLowerCase();
    if (!low.trim()) return fallback || 'other';
    for (var i = 0; i < CATEGORY_KEYWORDS.length; i++) {
      var catId = CATEGORY_KEYWORDS[i][0];
      var kws = CATEGORY_KEYWORDS[i][1];
      for (var j = 0; j < kws.length; j++) {
        if (low.indexOf(kws[j]) >= 0) return catId;
      }
    }
    return fallback || 'other';
  }

  function isTransferExpense(e) {
    return !!(e && e.cat === 'savings_transfer');
  }

  function recategorizeHistory(expensesList) {
    var updated = 0;
    var next = (expensesList || []).map(function (e) {
      var text = ((e.name || '') + ' ' + (e.note || '')).replace(/&amp;/g, '&');
      var matched = classifyCategory(text, null);
      if (matched && matched !== e.cat) {
        updated++;
        return Object.assign({}, e, { cat: matched });
      }
      return e;
    });
    return { updatedCount: updated, expenses: next };
  }

  function round(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  function cryptoSummary(holdings, prices) {
    var items = [], totalVal = 0, totalInv = 0;
    var cPrices = (prices && prices.crypto) || {};
    (holdings || []).forEach(function (h) {
      if (!h || h.deleted) return;
      var qty = Number(h.quantity) || 0;
      var inv = Number(h.total_invested_xaf) || 0;
      var live = cPrices[h.coingecko_id] && Number(cPrices[h.coingecko_id].price_xaf) > 0
        ? Number(cPrices[h.coingecko_id].price_xaf) : 0;
      var price = live > 0 ? live : (Number(h.last_price_xaf) || 0);
      var val = round(qty * price);
      var pnl = round(val - inv);
      totalVal += val;
      totalInv += inv;
      items.push(Object.assign({}, h, {
        last_price_xaf: price,
        current_value_xaf: val,
        unrealized_pnl_xaf: pnl
      }));
    });
    return {
      items: items,
      total_value_xaf: round(totalVal),
      total_invested_xaf: round(totalInv),
      unrealized_pnl_xaf: round(totalVal - totalInv)
    };
  }

  function brvmSummary(positions, prices) {
    var items = [], totalVal = 0, totalCost = 0, totalDivs = 0;
    var bPrices = (prices && prices.brvm) || {};
    (positions || []).forEach(function (p) {
      if (!p || p.deleted) return;
      var shares = parseInt(p.shares_count, 10) || 0;
      var avgBuy = Number(p.avg_buy_price_xof) || 0;
      var divs = Number(p.dividends_received_xof) || 0;
      var live = bPrices[p.ticker] && Number(bPrices[p.ticker].price_xof) > 0
        ? Number(bPrices[p.ticker].price_xof) : 0;
      var price = live > 0 ? live : (Number(p.last_price_xof) || 0);
      var val = round(shares * price);
      var cost = round(shares * avgBuy);
      var pnl = round((val - cost) + divs);
      totalVal += val;
      totalCost += cost;
      totalDivs += divs;
      items.push(Object.assign({}, p, {
        last_price_xof: price,
        current_value_xof: val,
        net_pnl_xof: pnl
      }));
    });
    return {
      items: items,
      total_value_xof: round(totalVal),
      total_cost_xof: round(totalCost),
      total_dividends_xof: round(totalDivs),
      net_pnl_xof: round((totalVal - totalCost) + totalDivs)
    };
  }

  function piggySummary(entries) {
    var balance = 0, dailyDelta = 0, items = [];
    (entries || []).forEach(function (e) {
      if (!e || e.deleted) return;
      var amt = Number(e.amount) || 0;
      var sign = e.entry_type === 'deposit' ? 1 : -1;
      balance += sign * amt;
      if (e.from_daily_cash !== 0 && e.from_daily_cash !== false) {
        dailyDelta -= sign * amt;
      }
      items.push(e);
    });
    return {
      items: items,
      balance_xaf: round(balance),
      daily_cash_delta_xaf: round(dailyDelta)
    };
  }

  function netWorth(baseTotals, state) {
    var b = baseTotals || {};
    var s = state || {};
    var crypto = cryptoSummary(s.crypto || [], s.prices || {});
    var brvm = brvmSummary(s.brvm || [], s.prices || {});
    var piggy = piggySummary(s.piggy || []);
    var dailyCash = round((Number(b.personal) || 0) + piggy.daily_cash_delta_xaf);
    var savings = round(Number(b.savings) || 0);
    var chips = round(Number(b.chips) || 0);
    var venture = round(Number(b.venture) || 0);
    var total = round(
      dailyCash + savings + piggy.balance_xaf + chips + venture +
      crypto.total_value_xaf + brvm.total_value_xof
    );
    var marketPnl = round(crypto.unrealized_pnl_xaf + brvm.net_pnl_xof);
    return {
      dailyCash: dailyCash,
      savings: savings,
      piggy: piggy.balance_xaf,
      chips: chips,
      venture: venture,
      crypto: crypto.total_value_xaf,
      brvm: brvm.total_value_xof,
      total_net_worth_xaf: total,
      market_pnl_xaf: marketPnl,
      cryptoSummary: crypto,
      brvmSummary: brvm,
      piggySummary: piggy
    };
  }

  function scenario(nw, pct) {
    var factor = 1 + (Number(pct) || 0) / 100;
    var cryptoVal = round((nw.crypto || 0) * factor);
    var brvmVal = round((nw.brvm || 0) * factor);
    var cryptoInv = (nw.cryptoSummary && nw.cryptoSummary.total_invested_xaf) || 0;
    var brvmCost = (nw.brvmSummary && nw.brvmSummary.total_cost_xof) || 0;
    var brvmDivs = (nw.brvmSummary && nw.brvmSummary.total_dividends_xof) || 0;
    var cryptoPnl = round(cryptoVal - cryptoInv);
    var brvmPnl = round((brvmVal - brvmCost) + brvmDivs);
    return {
      pct: pct,
      crypto_value_xaf: cryptoVal,
      crypto_pnl_xaf: cryptoPnl,
      brvm_value_xof: brvmVal,
      brvm_pnl_xof: brvmPnl,
      total_market_value_xaf: round(cryptoVal + brvmVal),
      total_market_pnl_xaf: round(cryptoPnl + brvmPnl)
    };
  }

  return {
    CRYPTO_META: CRYPTO_META,
    BRVM_META: BRVM_META,
    CATEGORY_KEYWORDS: CATEGORY_KEYWORDS,
    classifyCategory: classifyCategory,
    isTransferExpense: isTransferExpense,
    recategorizeHistory: recategorizeHistory,
    scenario: scenario,
    round: round,
    cryptoSummary: cryptoSummary,
    brvmSummary: brvmSummary,
    piggySummary: piggySummary,
    netWorth: netWorth
  };
})();

function createPortfolioStore(opts) {
  var KINDS = {
    crypto: { path: '/portfolio/crypto' },
    brvm: { path: '/portfolio/brvm' },
    piggy: { path: '/portfolio/piggy' }
  };

  function keyFor(acct) { return 'sw_pf_' + (acct || 'guest'); }
  function load(acct) {
    var s = null;
    try { s = JSON.parse(opts.storage.getItem(keyFor(acct))); } catch (e) {}
    s = s || {};
    s.crypto = Array.isArray(s.crypto) ? s.crypto : [];
    s.brvm = Array.isArray(s.brvm) ? s.brvm : [];
    s.piggy = Array.isArray(s.piggy) ? s.piggy : [];
    s.prices = s.prices && typeof s.prices === 'object' ? s.prices : { crypto: {}, brvm: {} };
    s.pending = s.pending || { crypto: {}, brvm: {}, piggy: {} };
    s.deletes = s.deletes || { crypto: [], brvm: [], piggy: [] };
    Object.keys(KINDS).forEach(function (k) {
      s.pending[k] = s.pending[k] || {};
      s.deletes[k] = s.deletes[k] || [];
    });
    return s;
  }
  function write(acct, s) {
    try { opts.storage.setItem(keyFor(acct), JSON.stringify(s)); } catch (e) {}
  }

  function snapshot() { return load(opts.account()); }

  function put(kind, row) {
    var acct = opts.account(), s = load(acct);
    var map = new Map(s[kind].map(function (r) { return [r.id, r]; }));
    map.set(row.id, Object.assign({}, row));
    s[kind] = Array.from(map.values());
    s.pending[kind][row.id] = Date.now();
    write(acct, s);
  }

  function remove(kind, id) {
    var acct = opts.account(), s = load(acct);
    s[kind] = s[kind].filter(function (r) { return r.id !== id; });
    delete s.pending[kind][id];
    if (acct && s.deletes[kind].indexOf(id) < 0) s.deletes[kind].push(id);
    write(acct, s);
  }

  function savePrices(prices) {
    var acct = opts.account(), s = load(acct);
    s.prices = prices || { crypto: {}, brvm: {} };
    write(acct, s);
  }

  async function sync(refreshPrices) {
    if (!opts.signedIn()) return false;
    var acct = opts.account();
    var s = load(acct);
    // 1. Push deletes
    for (var k of Object.keys(KINDS)) {
      for (var id of s.deletes[k].slice()) {
        try {
          await opts.api('DELETE', KINDS[k].path + '/' + encodeURIComponent(id));
          var cur = load(acct);
          cur.deletes[k] = cur.deletes[k].filter(function (x) { return x !== id; });
          write(acct, cur);
        } catch (e) {}
      }
    }
    // 2. Push pending puts
    s = load(acct);
    for (var kind of Object.keys(KINDS)) {
      var pendingIds = Object.keys(s.pending[kind]);
      for (var pid of pendingIds) {
        var row = s[kind].find(function (r) { return r.id === pid; });
        if (!row) continue;
        try {
          await opts.api('PUT', KINDS[kind].path, row);
          var cur2 = load(acct);
          delete cur2.pending[kind][pid];
          write(acct, cur2);
        } catch (e) {}
      }
    }
    // 3. Pull latest portfolio + cached/live prices
    try {
      var remote = await opts.api('GET', '/portfolio' + (refreshPrices ? '?refresh=true' : ''));
      if (!remote || opts.account() !== acct) return false;
      var cur3 = load(acct);
      ['crypto', 'brvm', 'piggy'].forEach(function (kindName) {
        var remoteItems = (remote[kindName] && remote[kindName].items) || [];
        var byId = new Map(remoteItems.map(function (r) { return [r.id, r]; }));
        // Keep local pending edits if any
        Object.keys(cur3.pending[kindName]).forEach(function (pid) {
          var localRow = cur3[kindName].find(function (r) { return r.id === pid; });
          if (localRow) byId.set(pid, localRow);
        });
        cur3[kindName] = Array.from(byId.values());
      });
      if (remote.prices) cur3.prices = remote.prices;
      write(acct, cur3);
      return true;
    } catch (e) {
      return false;
    }
  }

  return {
    snapshot: snapshot,
    put: put,
    remove: remove,
    savePrices: savePrices,
    sync: sync
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { PF: PF, createPortfolioStore: createPortfolioStore };
}


// ── TRON chart (real-time, cached, offline fallback) ─────────────────────────
PortfolioStore.tronChartCacheKey = (range) => `sw_trx_chart_${range}`;
PortfolioStore.loadTronChartCache = (range) => {
  try { const raw = localStorage.getItem(PortfolioStore.tronChartCacheKey(range)); return raw ? JSON.parse(raw) : null; } catch { return null; }
};
PortfolioStore.saveTronChartCache = (range, data) => {
  try { localStorage.setItem(PortfolioStore.tronChartCacheKey(range), JSON.stringify({ saved_at: new Date().toISOString(), data })); } catch {}
};
PortfolioStore.fetchTronChart = async (range='7d') => {
  const cache = PortfolioStore.loadTronChartCache(range);
  try {
    const headers = {};
    try { const tok = (typeof apiToken==='function') ? apiToken() : (localStorage.getItem('sw_token')||''); if(tok) headers['Authorization']='Bearer '+tok; } catch {}
    const res = await fetch(`/api/portfolio/tron/chart?range=${encodeURIComponent(range)}`, { headers });
    if (!res.ok) throw new Error('chart fetch failed');
    const data = await res.json();
    PortfolioStore.saveTronChartCache(range, data);
    return { ...data, source: data.source || 'live', cached_at: null };
  } catch (e) {
    if (cache && cache.data) return { ...cache.data, source: 'cached', cached_at: cache.saved_at };
    throw e;
  }
};
PortfolioStore.updateTronQuantity = async (quantity) => {
  const headers = { 'Content-Type': 'application/json' };
  try { const tok = (typeof apiToken==='function') ? apiToken() : (localStorage.getItem('sw_token')||''); if(tok) headers['Authorization']='Bearer '+tok; } catch {}
  const res = await fetch('/api/portfolio/tron/quantity', { method:'POST', headers, body: JSON.stringify({ quantity }) });
  if (!res.ok) throw new Error('update failed');
  return res.json();
};
