/* AI commands: proposed actions become preview rows, and rows become records.
 * Pure functions. The model only fills the preview; all arithmetic happens here. */
var CMD = (function () {
  var KINDS = {
    sale:             { person: true, product: true, packets: true, amount: true, paid: true, type: 'sale' },
    payment:          { person: true, amount: true, type: 'payment' },
    restock:          { product: true, packets: true, type: 'restock' },
    loss:             { product: true, packets: true, type: 'loss' },
    chips_expense:    { amount: true, type: 'expense' },
    capital_in:       { amount: true, type: 'capital_in' },
    venture_income:   { amount: true, entity: 'venture', type: 'income' },
    venture_cost:     { amount: true, entity: 'venture', type: 'cost' },
    venture_repay:    { amount: true, entity: 'venture', type: 'capital_repay' },
    savings_deposit:  { amount: true, entity: 'savings', type: 'deposit' },
    savings_withdraw: { amount: true, entity: 'savings', type: 'withdraw' },
    personal_expense: { amount: true, category: true, personal: 'out' },
    personal_income:  { amount: true, category: true, personal: 'in' }
  };
  function norm(s) { return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase(); }
  function num(v) { v = Number(v); return v > 0 && isFinite(v) ? v : 0; }
  function str(v, max) { return String(v == null ? '' : v).trim().slice(0, max); }
  /* A real calendar day, not before 2000 and not after today. */
  function dated(v, today) {
    var d = /^\d{4}-\d{2}-\d{2}$/.test(v) && v >= '2000-01-01' && v <= today ? new Date(v + 'T00:00:00Z') : null;
    return !!d && !isNaN(d) && d.getUTCDate() === Number(v.slice(8));
  }
  function product(ctx, key) { return ctx.products.find(function (p) { return p.product_key === key; }); }
  function match(ctx, name) {
    var n = norm(name), c = n && ctx.contacts.find(function (x) { return norm(x.name) === n; });
    return c ? c.contact_id : '';
  }
  function row(a, ctx) {
    var spec = KINDS[a.kind], known = !!product(ctx, a.product), cats = ctx.categories;
    var person = spec.person ? str(a.person, 100) : '';
    var date = str(a.date, 10);
    return {
      kind: a.kind, person: person, who: match(ctx, person) || (a.kind === 'sale' && person ? '+' : ''),
      product: spec.product ? (known ? a.product : ctx.products[0].product_key) : '', guessed: !!spec.product && !known,
      packets: spec.packets ? num(a.packets) : 0, amount: num(a.amount), amountSet: num(a.amount) > 0,
      paidState: ['full', 'none', 'part'].indexOf(a.paid_state) >= 0 ? a.paid_state : 'unsaid', paidAmount: num(a.paid_amount),
      category: !spec.category ? '' : cats.indexOf(a.category) >= 0 ? a.category : cats.indexOf('other') >= 0 ? 'other' : cats[0],
      label: str(a.label, 80), date: dated(date, ctx.today) ? date : ctx.today, note: str(a.note, 200)
    };
  }
  function others(rows, r) {
    return rows.filter(function (o) {
      return o !== r && o.kind === 'sale' && o.total === undefined && (r.anyProduct || o.product === r.product);
    });
  }
  /* Walk-in packets: the stated total minus the other sales it covers: those of its
   * product, or all of them when the total named no product. */
  function remainder(rows, r) {
    return CM.round(others(rows, r).reduce(function (left, o) { return left - (o.packets || 0); }, r.total));
  }
  function draft(actions, ctx) {
    var rows = [], totals = [];
    (actions || []).forEach(function (a) {
      if (a && a.kind === 'sales_total') totals.push(a);
      else if (a && Object.prototype.hasOwnProperty.call(KINDS, a.kind)) rows.push(row(a, ctx));
    });
    // A grand total beside per-product totals would count the same packets twice.
    var named = totals.filter(function (a) { return product(ctx, a.product); });
    (named.length ? named : totals.slice(0, 1)).forEach(function (a) {
      var any = !product(ctx, a.product);
      var sales = rows.filter(function (r) { return r.kind === 'sale' && r.total === undefined; });
      // Sales that named no product are part of the product the total names.
      if (!any && named.length === 1) sales.forEach(function (r) { if (r.guessed) { r.product = a.product; r.guessed = false; } });
      var used = Array.from(new Set(sales.map(function (r) { return r.product; })));
      var sure = !any || (used.length === 1 && sales.every(function (r) { return !r.guessed; }));
      var covered = sales.filter(function (r) { return any || r.product === a.product; });
      var money = covered.length ? {} : { amount: a.amount, paid_state: a.paid_state, paid_amount: a.paid_amount };
      var rest = row(Object.assign(money, { kind: 'sale', product: any ? (used.length === 1 ? used[0] : '') : a.product, date: a.date }), ctx);
      rest.guessed = !sure;
      rest.anyProduct = any;
      rest.total = num(a.packets);
      var taken = rows.some(function (r) { return r.total !== undefined && r.product === rest.product; });
      if (!taken && remainder(rows, rest) !== 0) rows.push(rest);
    });
    return check(rows, ctx);
  }
  function saving(rows) { return rows.filter(function (r) { return !(r.total !== undefined && r.packets === 0); }); }
  function problem(r, spec, ctx) {
    var known = ctx.contacts.some(function (c) { return c.contact_id === r.who; });
    if (r.total !== undefined) { if (r.packets === 0) return ''; if (r.packets < 0) return 'remainder'; }
    if (spec.packets && !(r.packets > 0)) return 'packets';
    if (r.kind === 'payment' && !known) return 'person';
    if (r.who && r.who !== '+' && !known) return 'person';
    if (r.who === '+' && !r.person) return 'person';
    if (spec.amount && !(r.amount > 0)) return 'amount';
    if (spec.paid && !(r.paid >= 0)) return 'paid';
    if (spec.paid && !r.who && r.paid !== r.amount) return 'person';   // a debt needs someone to owe it
    if (!dated(r.date, ctx.today)) return 'date';
    return '';
  }
  function check(rows, ctx) {
    rows.forEach(function (r) {
      var spec = KINDS[r.kind], p = spec.product ? product(ctx, r.product) : null;
      if (r.total !== undefined) r.packets = remainder(rows, r);
      if (r.kind === 'sale' && !r.amountSet) r.amount = CM.round(Math.max(r.packets || 0, 0) * p.price);
      if (r.kind === 'loss') r.amount = CM.round((r.packets || 0) * p.price);
      if (spec.paid) {
        r.paid = r.paidState === 'full' ? r.amount : r.paidState === 'none' ? 0
          : r.paidState === 'part' ? r.paidAmount : r.who ? 0 : r.amount;
      }
      r.error = problem(r, spec, ctx);
    });
    var stock = {}, savings = ctx.savings;
    rows.forEach(function (r) {
      var sign = { restock: 1, sale: -1, loss: -1 }[r.kind];
      if (sign) stock[r.product] = (stock[r.product] === undefined ? ctx.stock(r.product) : stock[r.product]) + sign * (r.packets || 0);
      if (r.kind === 'savings_deposit') savings += r.amount || 0;
      if (r.kind === 'savings_withdraw') savings -= r.amount || 0;
    });
    rows.forEach(function (r) {
      r.warn = (r.kind === 'sale' || r.kind === 'loss') && stock[r.product] < 0 ? 'stock'
        : r.kind === 'savings_withdraw' && savings < 0 ? 'savings' : r.guessed ? 'product' : '';
    });
    return rows;
  }
  function edit(r, field, value) {
    if (field === 'amount') { r.amount = value; r.amountSet = true; return; }
    if (field === 'paid') { r.paidState = 'part'; r.paidAmount = value; return; }
    r[field] = value;
    // The owner's figure now. A total that named no product still counts every product.
    if (field === 'packets' || (field === 'product' && !r.anyProduct)) delete r.total;
    if (field === 'product') r.guessed = false;
  }
  function records(rows, ctx, newId) {
    if (check(rows, ctx).some(function (r) { return r.error; })) return null;
    var out = { contacts: [], entries: [], expenses: [] }, fresh = {};
    saving(rows).forEach(function (r) {
      var spec = KINDS[r.kind];
      if (spec.personal) {
        out.expenses.push({ name: r.label, amount: r.amount, date: r.date, cat: r.category, type: spec.personal, note: r.note });
        return;
      }
      var who = r.who;
      if (who === '+') {
        var key = '$' + norm(r.person);
        if (!fresh[key]) { fresh[key] = newId('c'); out.contacts.push({ contact_id: fresh[key], name: r.person, kind: 'customer' }); }
        who = fresh[key];
      }
      var e = { entity: spec.entity || 'chipsme', entry_type: spec.type,
        amount: spec.amount || r.kind === 'loss' ? r.amount : 0, date: r.date, note: r.note };
      if (spec.product) { e.product_key = r.product; e.quantity = r.packets; }
      if (spec.paid) { e.paid = r.paid; e.unit_profit = CM.saleProfit(product(ctx, r.product), r.packets, r.amount); }
      if (spec.person) e.contact_id = who;
      out.entries.push(e);
    });
    return out;
  }
  return { KINDS: KINDS, draft: draft, check: check, edit: edit, saving: saving, records: records };
})();
