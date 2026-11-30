# Money Overview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One overview of all money (ChipsMe, a second business, savings, personal) with capital recovery and a daily spending limit.

**Architecture:** New records reuse `ledger_entries` and `cmStore`, separated by `entity`. `public/money.js` computes, `public/money-ui.js` renders, settings sync as a `money` preference.

**Tech Stack:** FastAPI, vanilla JS, `node --test`, pytest.

**Spec:** `docs/superpowers/specs/2026-12-01-money-overview-design.md`

## Global Constraints

- Branch `feat/money-overview`. Never push to `main` without the owner's explicit OK.
- PUBLIC repository: no real business name, savings-account name or capital figure anywhere. Defaults: "Second business", "Savings", `capital_target` 0, `daily_limit` 3000.
- Entity/type pairs: `chipsme` as stage 1; `venture`: opening_cash, income, expense, capital_repay; `savings`: deposit, withdraw; `personal`: opening_balance.
- Every calculation counts only its own entity; a record without entity is ChipsMe.
- Free text stored HTML-escaped; typed names carry `translate="no"`; all UI strings translated (`0 missing`).
- Money is parsed with `CM.parseMoney`. "Today" is the device's local date.
- Commit trailers name the model that wrote the code.

---

### Task 1: Server

**Files:** `app.py`, `test_app.py`.

- [ ] **Step 1: Failing tests** (append):

```python
@pytest.mark.parametrize("entity,entry_type", [
    ("venture", "income"), ("venture", "capital_repay"), ("venture", "opening_cash"), ("venture", "expense"),
    ("savings", "deposit"), ("savings", "withdraw"), ("personal", "opening_balance"),
])
def test_money_entity_type_pairs_accepted(token, entity, entry_type):
    row = {"offline_id": "m1", "entity": entity, "entry_type": entry_type, "amount": 5}
    assert client.put("/api/ledger", headers=auth(token), json=[row]).status_code == 200
    assert client.get("/api/ledger", headers=auth(token)).json()[0]["entity"] == entity


@pytest.mark.parametrize("entity,entry_type", [
    ("venture", "sale"), ("savings", "income"), ("personal", "deposit"), ("chipsme", "income"), ("bank", "income"),
])
def test_money_entity_type_pairs_rejected(token, entity, entry_type):
    row = {"offline_id": "m1", "entity": entity, "entry_type": entry_type, "amount": 5}
    assert client.put("/api/ledger", headers=auth(token), json=[row]).status_code == 422


def test_money_pref_allowed(token):
    value = {"venture_name": "X", "daily_limit": 3000}
    assert client.put("/api/prefs/money", headers=auth(token), json=value).status_code == 200
    assert client.get("/api/prefs", headers=auth(token)).json()["money"] == value
```

- [ ] **Step 2:** Run `pytest` — new tests fail.
- [ ] **Step 3:** In `app.py` add `from pydantic import model_validator` to the pydantic import; replace `EntryIn.entity` and `entry_type` with:

```python
    entity: Literal["chipsme", "venture", "savings", "personal"] = "chipsme"
    entry_type: str = Field(max_length=32)

    @model_validator(mode="after")
    def type_belongs_to_entity(self):
        if self.entry_type not in ENTRY_TYPES[self.entity]:
            raise ValueError("entry_type does not belong to this entity")
        return self
```
and above the class:
```python
ENTRY_TYPES = {
    "chipsme": {"sale", "payment", "restock", "loss", "expense", "capital_in",
                "opening_stock", "opening_cash", "opening_debt"},
    "venture": {"opening_cash", "income", "expense", "capital_repay"},
    "savings": {"deposit", "withdraw"},
    "personal": {"opening_balance"},
}
```
Add `"money"` to the `put_pref` `Literal`.
- [ ] **Step 4:** `pytest` passes. **Step 5:** commit "Accept money records for other pockets".

---

### Task 2: Calculations

**Files:** create `public/money.js`, `test_money.mjs`; modify `public/chipsme.js`, `test_chipsme.mjs`.

**Produces** global `MN`: `localDate(date?)`, `of(entries, entity)`, `ventureCash(entries)`, `ventureMonth(entries, month) -> {income, costs}`, `recovery(entries, target) -> {recovered, percent}`, `savings(entries)`, `personal(entries, expenses)`, `todaySpend(expenses, day)`, `limitState(spent, limit) -> 'off'|'ok'|'warn'|'over'`.

- [ ] **Step 1: Failing tests** `test_money.mjs`:

```js
// Run with: node --test test_money.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = {}; vm.createContext(ctx);
for (const f of ['./public/chipsme.js', './public/money.js']) vm.runInContext(readFileSync(new URL(f, import.meta.url), 'utf8'), ctx);
const { CM, MN } = ctx;
const plain = (x) => JSON.parse(JSON.stringify(x));
const T = Date.UTC(2026, 10, 10, 12);
const id = (ms) => 'e-' + ms.toString(36) + '-x';
const e = (entity, entry_type, o = {}) => ({ offline_id: id(T), entity, entry_type, amount: 0, paid: 0, quantity: 0,
  product_key: '', contact_id: '', unit_profit: 0, date: '2026-11-10', import_id: '', ...o });

const rows = [
  e('venture', 'opening_cash', { offline_id: id(T), amount: 1000 }),
  e('venture', 'opening_cash', { offline_id: id(T + 5), amount: 2000 }),
  e('venture', 'income', { amount: 500 }), e('venture', 'expense', { amount: 100 }),
  e('venture', 'capital_repay', { amount: 300 }),
  e('savings', 'deposit', { amount: 400 }), e('savings', 'withdraw', { amount: 50 }),
  e('chipsme', 'capital_in', { amount: 70 }), e('chipsme', 'opening_cash', { amount: 9 }),
  e('chipsme', 'expense', { amount: 2 }),
];

test('second business cash uses the newest opening figure only', () => assert.equal(MN.ventureCash(rows), 2100));
test('month income and costs', () => assert.deepEqual(plain(MN.ventureMonth(rows, '2026-11')), { income: 500, costs: 100 }));
test('recovery is capped and zero without a target', () => {
  assert.deepEqual(plain(MN.recovery(rows, 600)), { recovered: 300, percent: 50 });
  assert.equal(MN.recovery(rows, 100).percent, 100);
  assert.equal(MN.recovery(rows, 0).percent, 0);
});
test('savings balance', () => assert.equal(MN.savings(rows), 350));
test('ChipsMe totals ignore other pockets', () => {
  assert.equal(CM.cash(rows), 9 + 70 - 2);
  assert.equal(CM.totalOwed(rows), 0);
});
test('personal without a starting balance counts everything', () => {
  const tx = [{ id: T - 10, date: '2026-11-09', type: 'in', amount: 1000 }, { id: T, date: '2026-11-10', type: 'out', amount: 200 }];
  assert.equal(MN.personal(rows, tx), 1000 - 200 + 300 - 400 + 50 - 70);
});
test('personal counts only changes after the starting balance, newest balance wins', () => {
  const start = [e('personal', 'opening_balance', { offline_id: id(T - 100), amount: 1 }),
                 e('personal', 'opening_balance', { offline_id: id(T), amount: 0, paid: 500 })];
  const tx = [{ id: T + 1, date: '2026-11-09', type: 'in', amount: 999 },   // earlier date
              { id: T - 1, date: '2026-11-10', type: 'out', amount: 999 },  // same day, created before
              { id: T + 1, date: '2026-11-10', type: 'out', amount: 20 },   // same day, after
              { id: 3, date: '2026-11-11', type: 'in', amount: 100 }];      // later date
  assert.equal(MN.personal(start, tx), -500 - 20 + 100);
});
test('today spend and limit states', () => {
  const tx = [{ date: '2026-11-10', type: 'out', amount: 100 }, { date: '2026-11-10', type: 'in', amount: 9 }, { date: '2026-11-09', type: 'out', amount: 7 }];
  assert.equal(MN.todaySpend(tx, '2026-11-10'), 100);
  assert.deepEqual([[0, 0], [79, 100], [80, 100], [100, 100], [101, 100]].map(([s, l]) => MN.limitState(s, l)),
    ['off', 'ok', 'warn', 'warn', 'over']);
});
test('local date uses the device calendar', () => assert.equal(MN.localDate(new Date(2026, 0, 5, 0, 30)), '2026-01-05'));
```

- [ ] **Step 2:** fails (file missing).
- [ ] **Step 3: `public/money.js`:**

```js
/* Money outside ChipsMe, and the combined view. Pure functions. */
var MN = (function () {
  function round(n) { return CM.round(n); }
  function sum(list, f) { return round(list.reduce(function (s, x) { return s + (Number(f(x)) || 0); }, 0)); }
  function of(entries, entity) { return entries.filter(function (e) { return (e.entity || 'chipsme') === entity; }); }
  function pick(entries, type) { return entries.filter(function (e) { return e.entry_type === type; }); }
  function total(entries, type) { return sum(pick(entries, type), function (e) { return e.amount; }); }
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
    var v = of(entries, 'venture'), open = newest(v, 'opening_cash');
    return round((open ? open.amount : 0) + total(v, 'income') - total(v, 'expense') - total(v, 'capital_repay'));
  }
  function ventureMonth(entries, month) {
    var v = of(entries, 'venture').filter(function (e) { return e.date.indexOf(month) === 0; });
    return { income: total(v, 'income'), costs: total(v, 'expense') };
  }
  function recovery(entries, target) {
    var got = total(of(entries, 'venture'), 'capital_repay');
    return { recovered: got, percent: target > 0 ? Math.min(100, Math.round(got / target * 100)) : 0 };
  }
  function savings(entries) {
    var s = of(entries, 'savings');
    return round(total(s, 'deposit') - total(s, 'withdraw'));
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
    return round(base + own + moved);
  }
  function todaySpend(expenses, day) {
    return sum(expenses, function (x) { return x.type === 'out' && x.date === day ? x.amount : 0; });
  }
  function limitState(spent, limit) {
    if (!(limit > 0)) return 'off';
    return spent > limit ? 'over' : spent >= limit * 0.8 ? 'warn' : 'ok';
  }
  return { localDate: localDate, of: of, ventureCash: ventureCash, ventureMonth: ventureMonth, recovery: recovery,
           savings: savings, personal: personal, todaySpend: todaySpend, limitState: limitState };
})();
```

- [ ] **Step 4:** In `public/chipsme.js` make every calculation ChipsMe-only: add `function ours(list) { return list.filter(function (e) { return !e.entity || e.entity === 'chipsme'; }); }` and start `newestOpenings`, `balances`, `totalOwed`, `profit`, `contactStats`, `lowStock` with `entries = ours(entries);` (`stock` and `cash` go through `newestOpenings`).
- [ ] **Step 5:** `node --test test_money.mjs` and `test_chipsme.mjs` pass. **Step 6:** commit "Add money overview calculations".

---

### Task 3: Settings sync and local date

**Files:** `public/index.html`, `public/chipsme-ui.js`, `test_prefsync.mjs`.

**Produces:** `mnSettings()`, `mnSaveSettings(obj)` (defined in index.html next to quick-add); `today()` returns the local date.

- [ ] **Step 1:** In `test_prefsync.mjs` extend the app source/stubs with `mnSettings`/`mnSaveSettings` (extract them from index.html the same way the test extracts the other save functions) and add tests: (a) an offline `mnSaveSettings` change survives sync and is PUT to `/prefs/money`; (b) after switching accounts the next account does not upload the previous account's settings and the first gets them back on return. Run; fail.
- [ ] **Step 2:** index.html:

```js
const MONEY_DEFAULTS = { venture_name: 'Second business', savings_name: 'Savings', capital_target: 0, daily_limit: 3000 };
function mnSettings() {
  var s = {};
  try { s = JSON.parse(localStorage.getItem('sw_money') || '{}') || {}; } catch (e) {}
  return { venture_name: s.venture_name ? escHtml(unescHtml(String(s.venture_name))) : MONEY_DEFAULTS.venture_name,
           savings_name: s.savings_name ? escHtml(unescHtml(String(s.savings_name))) : MONEY_DEFAULTS.savings_name,
           capital_target: Math.max(Number(s.capital_target) || 0, 0),
           daily_limit: s.daily_limit === undefined ? MONEY_DEFAULTS.daily_limit : Math.max(Number(s.daily_limit) || 0, 0) };
}
function mnSaveSettings(value) {
  try { localStorage.setItem('sw_money', JSON.stringify(value)); } catch (e) {}
  cloudQueuePrefs('money');
}
```
Add `'money'` to `PREF_KEYS`; `money: mnSettings(),` in `localPrefs()`; `if (key === 'money') mnSaveSettings(cloud);` in `_cloudSyncOnce`; `cloudQueuePrefs('money');` and `mnSaveSettings(MONEY_DEFAULTS);` in `cloudReleasePrefs` (record before reset, like quick-add); `if (own.money) mnSaveSettings(JSON.parse(own.money));` in `cloudRestorePrefs`.
- [ ] **Step 3:** Replace `const today = () => new Date().toISOString().split('T')[0];` with `const today = () => MN.localDate();` and load `<script src="money.js"></script>` after `chipsme.js`, `<script src="money-ui.js"></script>` after `chipsme-ui.js`.
- [ ] **Step 4:** In `chipsme-ui.js`: `cmData().entries` returns `MN.of(cmStore.rows('entries'), 'chipsme')`; `cmReplaceOpening` filters `MN.of(cmStore.rows('entries'), 'chipsme')`.
- [ ] **Step 5:** All `.mjs` tests pass; commit "Sync money settings and use the local date".

---

### Task 4: Screens and alerts

**Files:** create `public/money-ui.js`; modify `public/index.html`, `public/i18n.js`, `public/service-worker.js` (`spendwise-v5`, precache both new files), `tools/i18n_extract.py` (also scan `money-ui.js`; add the second default name strings to `ALLOW` only if untranslatable).

- [ ] **Step 1: `public/money-ui.js`:**

```js
/* Money overview screens. Records live in cmStore, separated by entity. */
function mnRows() { return cmStore.rows('entries'); }
function mnName(which) {
  var s = mnSettings(), custom = s[which + '_name'];
  return custom === MONEY_DEFAULTS[which + '_name'] ? t(custom) : '<span translate="no">' + custom + '</span>';
}
function mnTotals() {
  var d = cmData(), rows = mnRows();
  var out = { chips: CM.capital(d.products, d.entries), venture: MN.ventureCash(rows), savings: MN.savings(rows),
              personal: MN.personal(rows, expenses), owed: CM.totalOwed(d.entries) };
  out.net = CM.round(out.chips + out.venture + out.savings + out.personal);
  return out;
}
function mnBar(percent, danger) {
  return '<div style="height:10px;border-radius:999px;background:var(--bg4);overflow:hidden"><div style="height:100%;width:' + Math.min(percent, 100) + '%;background:' + (danger ? 'var(--red)' : 'var(--green)') + '"></div></div>';
}
function mnTodayCard() {
  var limit = mnSettings().daily_limit, spent = MN.todaySpend(expenses, today()), state = MN.limitState(spent, limit);
  if (state === 'off') return '';
  return '<div class="card" style="margin-bottom:14px"><div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:8px"><b>' + t('Spent today') + '</b><span>' + money(spent) + ' / ' + money(limit) + '</span></div>'
    + mnBar(spent / limit * 100, state !== 'ok') + (state === 'over' ? '<div style="color:var(--red);margin-top:8px">' + t('You are over today\'s limit.') + '</div>' : '') + '</div>';
}
function mnItem(label, value, action) {
  return '<button class="set-row" onclick="' + action + '">' + label + '<span class="set-val">' + cmMoneyText(value) + '</span><i class="ti ti-chevron-right" aria-hidden="true"></i></button>';
}
CM_PAGES.money = function () {
  var x = mnTotals(), d = cmData(), month = today().slice(0, 7), s = mnSettings();
  var lossMonth = CM.profit(d.entries, month + '-01', month + '-31').losses;
  var lossAll = CM.profit(d.entries, '', '9999-99-99').losses;
  document.getElementById('mn-overview').innerHTML = cmHead(t('Overview'), 'dashboard')
    + '<div class="summary-strip">' + cmCard(t('Net worth'), cmMoneyText(x.net), 's-card-balance') + '</div>'
    + mnTodayCard()
    + '<div class="set-list">' + mnItem('ChipsMe', x.chips, "nav('chips',null)")
    + mnItem(mnName('venture'), x.venture, "nav('venture',null)")
    + mnItem(mnName('savings'), x.savings, "nav('savings',null)")
    + mnItem(t('Personal money'), x.personal, "nav('money-settings',null)") + '</div>'
    + '<div class="set-list"><div class="set-row">' + t('Money owed to you') + '<span class="set-val">' + cmMoneyText(x.owed) + '</span></div>'
    + '<div class="set-row">' + t('Losses this month') + '<span class="set-val">' + money(lossMonth) + '</span></div>'
    + '<div class="set-row">' + t('Losses all time') + '<span class="set-val">' + money(lossAll) + '</span></div></div>'
    + mnRecoveryCard(s)
    + '<div class="set-list">' + cmRow('ti-settings', t('Money settings'), "nav('money-settings',null)") + '</div>';
};
function mnRecoveryCard(s) {
  if (!(s.capital_target > 0)) return '';
  var r = MN.recovery(mnRows(), s.capital_target);
  return '<div class="card" style="margin-bottom:14px"><div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:8px"><b>' + t('Startup capital recovered') + '</b><span>' + money(r.recovered) + ' / ' + money(s.capital_target) + ' (' + r.percent + '%)</span></div>' + mnBar(r.percent) + '</div>';
}
var MN_LABEL = { opening_cash: 'Opening cash', income: 'Income', expense: 'Cost', capital_repay: 'Capital repayment', deposit: 'Deposit', withdraw: 'Withdrawal' };
function mnList(entity) {
  var rows = MN.of(mnRows(), entity).sort(function (a, b) { return b.date.localeCompare(a.date) || b.offline_id.localeCompare(a.offline_id); });
  if (!rows.length) return '<div class="card">' + t('No records yet.') + '</div>';
  return '<div class="set-list">' + rows.slice(0, 200).map(function (e) {
    return '<div class="notif-row"><div style="flex:1;min-width:0"><div class="nr-title">' + t(MN_LABEL[e.entry_type] || e.entry_type) + '</div><div class="nr-desc">' + escHtml(e.date) + '</div></div><div style="text-align:right">' + money(e.amount)
      + '<br><button class="text-link" onclick="cmDelete(\'' + escHtml(e.offline_id) + '\')">' + t('Delete') + '</button></div></div>';
  }).join('') + '</div>';
}
function mnAsk() {
  var raw = prompt(t('Amount in FCFA'));
  if (raw === null) return null;
  var n = CM.parseMoney(raw);
  if (!(n >= 0)) { toast(t('Enter a valid amount.'), '⚠️'); return null; }
  return n;
}
function mnRecord(entity, type) {
  var n = mnAsk();
  if (n === null) return;
  if (type === 'opening_cash') {
    var rest = MN.ventureCash(mnRows().filter(function (e) { return e.entry_type !== 'opening_cash'; }));
    if (n - rest < 0) { toast(t('Record a cost for missing cash instead.'), '⚠️'); return; }
    n = CM.round(n - rest);
    var old = MN.of(mnRows(), 'venture').filter(function (e) { return e.entry_type === 'opening_cash'; }).map(function (e) { return e.offline_id; });
    if (old.length) cmStore.remove('entries', old);
  } else if (n === 0) { toast(t('Enter a valid amount.'), '⚠️'); return; }
  if (type === 'withdraw' && n > MN.savings(mnRows())) toast(t('This is more than your recorded savings.'), '⚠️');
  cmSaveEntry({ entity: entity, entry_type: type, amount: n });
  cmRefresh();
}
CM_PAGES.venture = function () {
  var rows = mnRows(), m = MN.ventureMonth(rows, today().slice(0, 7));
  document.getElementById('mn-venture').innerHTML = cmHead(mnName('venture'), 'money')
    + '<div class="summary-strip">' + cmCard(t('Cash'), cmMoneyText(MN.ventureCash(rows)), 's-card-balance') + '</div>'
    + '<div class="set-list"><div class="set-row">' + t('Income this month') + '<span class="set-val">' + money(m.income) + '</span></div><div class="set-row">' + t('Costs this month') + '<span class="set-val">' + money(m.costs) + '</span></div></div>'
    + mnRecoveryCard(mnSettings())
    + '<div class="quick-row">' + cmQuick('ti-plus', t('Income'), "mnRecord('venture','income')", true) + cmQuick('ti-receipt', t('Cost'), "mnRecord('venture','expense')")
    + cmQuick('ti-arrow-back-up', t('Repay capital'), "mnRecord('venture','capital_repay')") + cmQuick('ti-wallet', t('Set cash'), "mnRecord('venture','opening_cash')") + '</div>' + mnList('venture');
};
CM_PAGES.savings = function () {
  document.getElementById('mn-savings').innerHTML = cmHead(mnName('savings'), 'money')
    + '<div class="summary-strip">' + cmCard(t('Total saved'), cmMoneyText(MN.savings(mnRows())), 's-card-income') + '</div>'
    + '<div class="quick-row">' + cmQuick('ti-plus', t('Deposit'), "mnRecord('savings','deposit')", true) + cmQuick('ti-minus', t('Withdraw'), "mnRecord('savings','withdraw')") + '</div>' + mnList('savings');
};
CM_PAGES['money-settings'] = function () {
  var s = mnSettings();
  function field(id, label, mode) { return '<label class="f-label" for="' + id + '">' + label + '</label><input class="f-input" id="' + id + '" type="text" autocomplete="off"' + (mode ? ' inputmode="decimal"' : ' maxlength="60"') + '>'; }
  document.getElementById('mn-settings').innerHTML = cmHead(t('Money settings'), 'money') + '<div class="card cm-form" style="margin-bottom:14px">'
    + field('mn-vname', t('Name of your second business')) + field('mn-sname', t('Name of your savings account'))
    + field('mn-target', t('Startup capital to recover'), true) + field('mn-limit', t('Daily spending limit (0 to turn off)'), true)
    + '<div class="ag-error"></div><button class="btn-primary" onclick="mnSaveForm()">' + t('Save changes') + '</button></div>'
    + '<div class="card cm-form"><div>' + t('Personal money now') + ': <b>' + cmMoneyText(MN.personal(mnRows(), expenses)) + '</b></div>'
    + '<button class="btn-ghost" onclick="mnSetBalance()">' + t('Set starting balance') + '</button></div>';
  var def = function (k) { return s[k] === MONEY_DEFAULTS[k] ? '' : unescHtml(s[k]); };
  document.getElementById('mn-vname').value = def('venture_name');
  document.getElementById('mn-sname').value = def('savings_name');
  document.getElementById('mn-target').value = s.capital_target || '';
  document.getElementById('mn-limit').value = s.daily_limit;
};
function mnSaveForm() {
  var target = cmVal('mn-target') ? CM.parseMoney(cmVal('mn-target')) : 0, limit = cmVal('mn-limit') ? CM.parseMoney(cmVal('mn-limit')) : 0;
  if (!(target >= 0) || !(limit >= 0)) return cmError(t('Enter a valid amount.'));
  mnSaveSettings({ venture_name: escHtml(cmVal('mn-vname')) || MONEY_DEFAULTS.venture_name,
    savings_name: escHtml(cmVal('mn-sname')) || MONEY_DEFAULTS.savings_name, capital_target: target, daily_limit: limit });
  runDetector(); toast(t('Saved')); nav('money', null);
}
/* Typed figure may be negative: stored as amount (positive part) and paid (negative part). */
function mnSetBalance() {
  var raw = prompt(t('Amount in FCFA'));
  if (raw === null) return;
  var neg = /^\s*-/.test(raw), n = CM.parseMoney(raw.replace(/^\s*-/, ''));
  if (!(n >= 0)) { toast(t('Enter a valid amount.'), '⚠️'); return; }
  var old = MN.of(mnRows(), 'personal').map(function (e) { return e.offline_id; });
  if (old.length) cmStore.remove('entries', old);
  cmSaveEntry({ entity: 'personal', entry_type: 'opening_balance', amount: neg ? 0 : n, paid: neg ? n : 0 });
  cmRefresh();
}
function mnDashboard() {
  var box = document.getElementById('mn-home');
  if (!box) return;
  box.innerHTML = '<div class="set-list">' + mnItem(t('Net worth'), mnTotals().net, "nav('money',null)") + '</div>' + mnTodayCard();
  translateDom(box);
}
function mnAlerts() {
  var limit = mnSettings().daily_limit, spent = MN.todaySpend(expenses, today()), state = MN.limitState(spent, limit);
  if (state !== 'warn' && state !== 'over') return [];
  return [{ type: 'daily-limit', sev: state === 'over' ? 'critical' : 'warning', icon: '⏱️', cat: null,
    title: state === 'over' ? t('Daily limit passed') : t('Close to your daily limit'),
    desc: t('Spent today: {spent} of {limit}', { spent: money(spent), limit: money(limit) }), delta: '', since: '', tags: [] }];
}
```

- [ ] **Step 2:** index.html: containers `p-money`/`mn-overview`, `p-venture`/`mn-venture`, `p-savings`/`mn-savings`, `p-money-settings`/`mn-settings` (each `<div id="p-…" class="page"><div class="form-narrow" id="…"></div></div>`); PINFO entries (`money`: 'Overview' / 'All your money in one place'; `venture`: 'Second business' / 'Income, costs and capital'; `savings`: 'Savings' / 'Deposits and withdrawals'; `money-settings`: 'Money settings' / 'Names, targets and limits'); nav hook `if (['money','venture','savings','money-settings'].indexOf(id) >= 0) cmRender(id);`; add the four ids to `PROFILE_PAGES` and `p-money-settings` to the `forms` list in `cloudRefreshViews`; dashboard `<div id="mn-home"></div>` above the ChipsMe row and call `if (typeof mnDashboard === 'function') mnDashboard();` at the end of `renderDashboard()`; Profile "Your money" first rows "Overview" and "Money settings"; sidebar link "Overview" in the Business section before ChipsMe and `'money'` before `'chips'` in the `order` array; replace both `cmAlerts()` uses in `analyzeSpending` with a helper:

```js
function extraAlerts() {
  return [].concat(typeof cmAlerts === 'function' ? cmAlerts() : [], typeof mnAlerts === 'function' ? mnAlerts() : []);
}
```
  and call `runDetector()` after `addExpense`/`delExp` is already done by the app (no change). In `cmSync`'s redraw list add `'p-money'`, `'p-venture'`, `'p-savings'`.
- [ ] **Step 3:** French entries (including PINFO strings, `MN_LABEL` values and the two default names) until `0 missing`; all tests; `node --check`.
- [ ] **Step 4:** Browser: every calculation on screen matches a hand sum; limit warning at 80% and over; rename and target persist and reach a second device; ChipsMe totals unchanged by new records; French; 375px.
- [ ] **Step 5:** commit "Add money overview screens and daily limit".

---

### Task 5: Review and preview
- [ ] All tests; one independent review of the branch diff; fix findings.
- [ ] README: features and `node --test test_money.mjs`. Verify no private names: `git grep -i -E "<owner's private terms>"` before pushing.
- [ ] Push branch; test the preview on Neon with a `preview-money-<timestamp>@example.com` account; check runtime logs; report and ask for go-live OK.

### Task 6: Go live (owner's OK only)
- [ ] Fast-forward `main`, push, verify production, smoke test, give rollback note.
