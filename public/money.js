/* Money outside ChipsMe, and the combined view. Pure functions. */
var MN = (function () {
  function sum(list, f) { return CM.round(list.reduce(function (s, x) { return s + (Number(f(x)) || 0); }, 0)); }
  function of(entries, entity) { return entries.filter(function (e) { return (e.entity || 'chipsme') === entity; }); }
  function pick(entries, type) { return entries.filter(function (e) { return e.entry_type === type; }); }
  function total(entries, type) { return sum(pick(entries, type), function (e) { return e.amount; }); }
  /* Record ids start with their creation time, so the larger id is the newer one. */
  function newest(entries, type) {
    return pick(entries, type).reduce(function (best, e) {
      return !best || String(e.offline_id) >= String(best.offline_id) ? e : best;
    }, null);
  }
  function createdMs(offlineId) { return parseInt(String(offlineId).split('-')[1], 36) || 0; }
  function localDate(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function ventureCash(entries) {
    var v = of(entries, 'venture'), open = newest(v, 'venture_cash');
    return CM.round((open ? open.amount : 0) + total(v, 'income') - total(v, 'cost') - total(v, 'capital_repay'));
  }
  function ventureMonth(entries, month) {
    var v = of(entries, 'venture').filter(function (e) { return String(e.date).indexOf(month) === 0; });
    return { income: total(v, 'income'), costs: total(v, 'cost') };
  }
  function recovery(entries, target) {
    var got = total(of(entries, 'venture'), 'capital_repay');
    return { recovered: got, percent: target > 0 ? Math.min(100, Math.round(got / target * 100)) : 0 };
  }
  function savings(entries) {
    var s = of(entries, 'savings');
    return CM.round(total(s, 'deposit') + total(s, 'cashback') - total(s, 'withdraw'));
  }
  /* Starting balance plus changes after it was set: later date, or same day and created later. */
  function personal(entries, expenses) {
    var start = newest(of(entries, 'personal'), 'opening_balance');
    function after(date, ms) {
      return !start || date > start.date || (date === start.date && ms > createdMs(start.offline_id));
    }
    var base = start ? start.amount - start.paid : 0;
    var own = sum(expenses, function (x) {
      return after(x.date, Number(x.id) || 0) ? (x.type === 'in' ? x.amount : -x.amount) : 0;
    });
    var moved = sum(entries, function (e) {
      var kind = (e.entity || 'chipsme') + ':' + e.entry_type;
      var sign = { 'venture:capital_repay': 1, 'savings:withdraw': 1, 'savings:deposit': -1, 'chipsme:capital_in': -1 }[kind];
      return sign && !e.import_id && after(e.date, createdMs(e.offline_id)) ? sign * e.amount : 0;
    });
    return CM.round(base + own + moved);
  }
  /* What the money made in a month (YYYY-MM): business profits, savings cashback and
   * personal income minus spending. Opening figures and moves between pockets are not earnings. */
  function monthEarnings(entries, expenses, month, chipsProfit) {
    function within(x) { return String(x.date).indexOf(month) === 0; }
    var business = ventureMonth(entries, month);
    var days = pick(of(entries, 'savings'), 'cashback').filter(within)
      .sort(function (a, b) { return a.date.localeCompare(b.date); });
    var cashback = sum(days, function (e) { return e.amount; });
    var own = sum(expenses.filter(within), function (x) { return x.type === 'in' ? x.amount : -x.amount; });
    return { total: CM.round(chipsProfit + business.income - business.costs + cashback + own), cashback: cashback,
             lastCashback: days.length ? days[days.length - 1].amount : 0 };
  }
  /* Percent grown: the earnings against what was held before them. null when nothing was. */
  function growth(net, earned) {
    var before = CM.round(net - earned);
    return before > 0 ? Math.round(earned / before * 1000) / 10 : null;
  }
  function todaySpend(expenses, day) {
    return sum(expenses, function (x) { return x.type === 'out' && x.cat !== 'savings_transfer' && x.date === day ? x.amount : 0; });
  }
  function limitState(spent, limit) {
    if (!(limit > 0)) return 'off';
    return spent > limit ? 'over' : spent >= limit * 0.8 ? 'warn' : 'ok';
  }
  return { localDate: localDate, of: of, ventureCash: ventureCash, ventureMonth: ventureMonth, recovery: recovery,
           savings: savings, personal: personal, todaySpend: todaySpend, limitState: limitState,
           monthEarnings: monthEarnings, growth: growth };
})();
