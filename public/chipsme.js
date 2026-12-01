/* ChipsMe calculations. Pure functions over non-deleted records; nothing is stored. */
var CM = (function () {
  var DEFAULT_PRODUCTS = [
    { product_key: 'mini',   name: 'ChipsMe Mini', price: 2000, unit_profit: 200, low_stock: 20 },
    { product_key: 'max',    name: 'ChipsMe Max',  price: 2000, unit_profit: 250, low_stock: 20 },
    { product_key: 'peanut', name: 'Peanut',       price: 2000, unit_profit: 200, low_stock: 20 },
    { product_key: 'mata',   name: 'Mata chips',   price: 2000, unit_profit: 0,   low_stock: 20 }
  ];
  function round(n) { return Math.round((n + Number.EPSILON) * 100) / 100; }
  function sum(list, f) { return round(list.reduce(function (s, x) { return s + (Number(f(x)) || 0); }, 0)); }
  function live(e) { return !e.import_id; }
  /* The ledger also holds other pockets of money; ChipsMe counts only its own records. */
  function ours(entries) { return entries.filter(function (e) { return !e.entity || e.entity === 'chipsme'; }); }

  function withDefaults(products) {
    var mine = {};
    products.forEach(function (p) { mine[p.product_key] = p; });
    var out = DEFAULT_PRODUCTS.map(function (d) { return mine[d.product_key] || Object.assign({}, d); });
    products.forEach(function (p) {
      if (!DEFAULT_PRODUCTS.some(function (d) { return d.product_key === p.product_key; })) out.push(p);
    });
    return out;
  }
  /* Typed numbers. Money: "10,000" and "2.000" are thousands. Packets: "4,8" is 4.8. */
  function parseQty(text) {
    var s = String(text).replace(/\s/g, '').replace(',', '.');
    return /^(\d+(\.\d*)?|\.\d+)$/.test(s) ? Number(s) : NaN;
  }
  function parseMoney(text) {
    var s = String(text).replace(/\s/g, '');
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return Number(s.replace(/,/g, ''));
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) return Number(s.replace(/\./g, '').replace(',', '.'));
    return parseQty(s);
  }
  /* Two devices can each set an opening figure; only the newest counts. Record ids
   * start with their creation time, so the larger id is the newer one. */
  function newestOpenings(entries) {
    var newest = {};
    entries = ours(entries);
    function slot(e) {
      return e.entry_type === 'opening_cash' || e.entry_type === 'opening_stock' ? e.entry_type + ':' + e.product_key : '';
    }
    entries.forEach(function (e) {
      var k = slot(e);
      if (k && (!newest[k] || String(e.offline_id || '') >= String(newest[k].offline_id || ''))) newest[k] = e;
    });
    return entries.filter(function (e) { var k = slot(e); return !k || newest[k] === e; });
  }
  function stock(entries, key) {
    return sum(newestOpenings(entries), function (e) {
      if (e.product_key !== key) return 0;
      if (e.entry_type === 'opening_stock' || e.entry_type === 'restock') return e.quantity;
      if ((e.entry_type === 'sale' && live(e)) || e.entry_type === 'loss') return -e.quantity;
      return 0;
    });
  }
  function owedChange(e) {
    if (e.entry_type === 'sale' && live(e)) return e.amount - e.paid;
    if (e.entry_type === 'opening_debt' || e.entry_type === 'cash_short') return e.amount;
    if (e.entry_type === 'payment') return -e.amount;
    return 0;
  }
  function balances(entries) {
    var out = {};
    ours(entries).forEach(function (e) {
      if (!e.contact_id) return;
      var d = owedChange(e);
      if (d || e.contact_id in out) out[e.contact_id] = round((out[e.contact_id] || 0) + d);
    });
    return out;
  }
  function totalOwed(entries) { return sum(ours(entries), owedChange); }
  function cash(entries) {
    return sum(newestOpenings(entries), function (e) {
      if (e.entry_type === 'opening_cash' || e.entry_type === 'capital_in' || e.entry_type === 'payment') return e.amount;
      if (e.entry_type === 'sale' && live(e)) return e.paid;
      if (e.entry_type === 'expense' || e.entry_type === 'cash_short') return -e.amount;   // short: owed back
      return 0;
    });
  }
  function profit(entries, from, to) {
    var period = ours(entries).filter(function (e) { return e.date >= from && e.date <= to; });
    var losses = sum(period, function (e) { return e.entry_type === 'loss' ? e.amount : 0; });
    var gain = sum(period, function (e) { return e.entry_type === 'sale' ? e.quantity * e.unit_profit : 0; });
    return { profit: round(gain - losses), losses: losses };
  }
  /* A packet in stock counts at what it cost: price minus its profit. So a sale adds
   * that profit to capital, whether it is paid now or owed. sheet_tables.py does the same. */
  function stockValue(products, entries) {
    return sum(products, function (p) {
      return Math.max(stock(entries, p.product_key), 0) * packetCost(p);
    });
  }
  function capital(products, entries) {
    return round(stockValue(products, entries) + cash(entries) + totalOwed(entries));
  }
  function contactStats(entries, id) {
    var mine = ours(entries).filter(function (e) { return e.contact_id === id; });
    var sales = mine.filter(function (e) { return e.entry_type === 'sale'; });
    return { packets: sum(sales, function (e) { return e.quantity; }),
             spent: sum(sales, function (e) { return e.amount; }),
             balance: totalOwed(mine) };
  }
  function lowStock(products, entries) {
    return products.filter(function (p) {
      return ours(entries).some(function (e) {
        return e.product_key === p.product_key && (e.entry_type === 'opening_stock' || e.entry_type === 'restock');
      });
    }).map(function (p) { return { product: p, qty: stock(entries, p.product_key) }; })
      .filter(function (x) { return x.qty <= x.product.low_stock; });
  }

  /* A figure left as it was stays exactly as stored: reading it again could change it. */
  function typedMoney(raw, was) {
    return was !== null && was !== undefined && raw === String(was) ? was : parseMoney(raw);
  }
  /* What one packet cost: the price minus the usual profit. */
  function packetCost(p) { return Math.max((Number(p.price) || 0) - (Number(p.unit_profit) || 0), 0); }
  /* Profit per packet this sale really made: money received minus what the packets cost.
   * So capital moves by exactly this profit, with a discount, an extra or a gift. */
  function saleProfit(product, quantity, amount) {
    return quantity > 0 ? amount / quantity - packetCost(product) : 0;
  }
  /* An edited sale keeps its identity; an imported one stays imported and fully paid. */
  function editedSale(old, fields, product) {
    var row = Object.assign({}, old, fields);
    var moved = row.product_key !== old.product_key;
    // Imported history has its own recorded profit; it never touches capital.
    if (old.import_id) { if (moved) row.unit_profit = product.unit_profit; }
    else if (moved || row.quantity !== old.quantity || row.amount !== old.amount) row.unit_profit = saleProfit(product, row.quantity, row.amount);
    if (old.import_id) row.paid = row.amount;
    row.rev = (old.rev || 0) + 1;
    return row;
  }

  /* Cash and stock are unknown until their opening figures are entered; 0 counts. */
  function ready(products, entries) {
    var mine = ours(entries);
    function has(type, key) {
      return mine.some(function (e) { return e.entry_type === type && (key === undefined || e.product_key === key); });
    }
    function product(key) { return has('opening_stock', key); }
    var cash = has('opening_cash'), stock = products.every(function (p) { return product(p.product_key); });
    return { cash: cash, stock: stock, all: cash && stock, product: product };
  }
  /* Uncounted products with no recorded stock movement: once one product is counted,
   * the owner may confirm in one step that there are none of these. */
  function canBeNone(products, entries) {
    var r = ready(products, entries);
    if (!products.some(function (p) { return r.product(p.product_key); })) return [];
    return products.filter(function (p) { return !r.product(p.product_key) && stock(entries, p.product_key) === 0; });
  }
  /* Packets a new count shows to be gone; only for a product counted before. */
  function missingPackets(entries, key, counted) {
    if (!ready([], entries).product(key)) return 0;
    return Math.max(round(stock(entries, key) - counted), 0);
  }
  /* Money a new cash count shows to be gone; only once cash has been set. */
  function missingCash(entries, counted) {
    if (!ready([], entries).cash) return 0;
    return Math.max(round(cash(entries) - counted), 0);
  }
  var COUNT_NOTE = 'Stock count';   // marks a loss that a count recorded
  /* Packets a higher count finds again, taken back from those losses, newest first.
   * rows are the changed losses; quantity 0 means the loss goes. */
  function foundPackets(entries, key, counted) {
    var more = ready([], entries).product(key) ? Math.max(round(counted - stock(entries, key)), 0) : 0;
    var left = more, rows = [];
    ours(entries).filter(function (e) { return e.entry_type === 'loss' && e.product_key === key && e.note === COUNT_NOTE; })
      .sort(function (a, b) { return String(b.offline_id).localeCompare(String(a.offline_id)); })
      .forEach(function (e) {
        var back = Math.min(e.quantity, left);
        if (!(back > 0)) return;
        var quantity = round(e.quantity - back);
        left = round(left - back);
        rows.push(Object.assign({}, e, { quantity: quantity, amount: round(e.amount * quantity / e.quantity), rev: (e.rev || 0) + 1 }));
      });
    return { packets: round(more - left), rows: rows };
  }
  /* Of the money a higher cash count finds, how much pays back the owner's shortage. */
  function cashFound(entries, counted, owner) {
    if (!ready([], entries).cash) return 0;
    return Math.max(Math.min(round(counted - cash(entries)), balances(entries)[owner] || 0), 0);
  }
  function missingKeys(file) {
    if (!file || !Array.isArray(file.contacts) || !Array.isArray(file.sales) || !Array.isArray(file.debts)) return [];
    var known = new Set(file.contacts.map(function (c) { return c && c.key; }));
    var used = file.sales.concat(file.debts).map(function (x) { return x && x.contact_key; });
    return Array.from(new Set(used.filter(function (k) { return !known.has(k); }))).map(String);
  }

  /* Turn an import file into records. Validates everything; throws before returning
   * anything if any part is wrong. choices = { merge: {key: targetKey}, kind: {key: kind} } */
  function buildImport(file, choices, importId, escape) {
    var bad = function () { throw new Error('bad import file'); };
    if (!file || file.version !== 1 || !Array.isArray(file.contacts) || !Array.isArray(file.sales) || !Array.isArray(file.debts)) bad();
    var merge = (choices && choices.merge) || {}, kinds = (choices && choices.kind) || {};
    var known = new Map(file.contacts.map(function (c) { return [c.key, c]; }));
    var ids = new Map(), contacts = [], entries = [];
    function contactId(key) {
      var target = merge[key] || key, c = known.get(target);
      if (!known.has(key) || !c || !String(c.name || '').trim()) bad();
      if (!ids.has(target)) {
        ids.set(target, importId + '-c' + ids.size);
        contacts.push({ contact_id: ids.get(target), name: escape(String(c.name).replace(/\u0000/g, '').slice(0, 100)),
          kind: (kinds[target] || c.kind) === 'seller' ? 'seller' : 'customer', phone: '', quarter: '' });
      }
      return ids.get(target);
    }
    function num(v) { if (typeof v !== 'number' || !isFinite(v) || v < 0) bad(); return v; }
    function day(v) { return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : ''; }
    function key(v) { return String(v || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64); }
    function add(fields) {
      entries.push(Object.assign({ offline_id: importId + '-' + entries.length, entity: 'chipsme', product_key: '',
        quantity: 0, amount: 0, paid: 0, unit_profit: 0, contact_id: '', note: '', date: '', import_id: importId }, fields));
    }
    file.contacts.forEach(function (c) { contactId(c.key); });
    file.sales.forEach(function (s) {
      add({ entry_type: 'sale', product_key: key(s.product_key), quantity: num(s.quantity),
        amount: num(s.amount), paid: s.amount, unit_profit: num(s.unit_profit), contact_id: contactId(s.contact_key),
        date: day(s.date) });
    });
    file.debts.forEach(function (d) {
      var note = String(d.note || '').replace(/\u0000/g, '');
      if (d.flagged) note = note ? 'Flagged: ' + note : 'Flagged';
      add({ entry_type: 'opening_debt', amount: num(d.amount), contact_id: contactId(d.contact_key),
        date: day(d.date), note: escape(note.slice(0, 500)) });
    });
    return { contacts: contacts, entries: entries };
  }

  return { DEFAULT_PRODUCTS: DEFAULT_PRODUCTS, parseQty: parseQty, parseMoney: parseMoney, round: round,withDefaults: withDefaults, stock: stock,
           balances: balances, totalOwed: totalOwed, cash: cash, profit: profit, stockValue: stockValue,
           capital: capital, contactStats: contactStats, lowStock: lowStock, buildImport: buildImport,
           editedSale: editedSale, ready: ready, missingKeys: missingKeys,
           typedMoney: typedMoney, canBeNone: canBeNone,
           missingPackets: missingPackets, missingCash: missingCash,
           foundPackets: foundPackets, cashFound: cashFound, COUNT_NOTE: COUNT_NOTE,
           saleProfit: saleProfit };
})();
