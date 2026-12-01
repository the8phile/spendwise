# Google Sheets Mirror Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The website rewrites its own `SW ` tabs in the owner's Google Sheet from the database after each change, and can clear them.

**Architecture:** A pure Python module builds six tables from the account's ChipsMe records. The server sends them whole to a generic Apps Script that places them; a fingerprint skips unchanged sends. The app gains sale editing, "Not set" opening figures and import checks.

**Tech Stack:** FastAPI, SQLAlchemy Core, vanilla JavaScript, Google Apps Script, pytest, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-01-sheet-mirror-design.md`

## Global Constraints

- The repository is public: no real customer names, business names or money figures in code, tests or docs.
- Tabs written by the website start with `SW `; no other tab is ever changed.
- Only ChipsMe records (entity `''` or `chipsme`) go to the sheet.
- An account with no ChipsMe record that is not deleted sends nothing.
- Automatic send: 15 seconds after the last successful sync (debounced).
- Missing opening figures show `Not set`; an entered 0 is valid.
- Every new UI string has a French entry; `tools/i18n_extract.py` reports `0 missing`.
- Work on branch `feature/sheet-mirror`. No push to `main` without the owner's OK. No import of the owner's file.
- Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

---

### Task 1: Table builder

**Files:**
- Create: `sheet_tables.py`, `test_sheet_cases.json`, `test_sheet_tables.py`
- Modify: `test_chipsme.mjs` (parity test, appended)

**Interfaces:**
- Produces: `TAB_NAMES: list[str]`; `build_tables(products, contacts, entries) -> [{"name": str, "headers": [str], "rows": [[...]]}]`. Arguments are lists of database rows as dicts; `products` and `entries` exclude deleted rows, `contacts` includes them. Dates are `YYYY-MM-DD` or `""`.

- [ ] **Step 1: Write the shared made-up records**, `test_sheet_cases.json`:

```json
{
  "products": [{ "product_key": "mini", "name": "ChipsMe Mini", "price": 1000, "unit_profit": 100 }],
  "contacts": [
    { "contact_id": "c1", "name": "Ana", "kind": "customer", "deleted": 0 },
    { "contact_id": "c2", "name": "Ben &amp; Co", "kind": "seller", "deleted": 0 }
  ],
  "entries": [
    { "offline_id": "e01", "entity": "chipsme", "entry_type": "opening_cash", "product_key": "", "quantity": 0, "amount": 100, "paid": 0, "unit_profit": 0, "contact_id": "", "note": "", "date": "2026-01-01", "import_id": "" },
    { "offline_id": "e02", "entity": "chipsme", "entry_type": "opening_cash", "product_key": "", "quantity": 0, "amount": 500, "paid": 0, "unit_profit": 0, "contact_id": "", "note": "", "date": "2026-01-02", "import_id": "" },
    { "offline_id": "e03", "entity": "chipsme", "entry_type": "opening_stock", "product_key": "mini", "quantity": 10, "amount": 0, "paid": 0, "unit_profit": 0, "contact_id": "", "note": "", "date": "2026-01-02", "import_id": "" },
    { "offline_id": "e04", "entity": "chipsme", "entry_type": "opening_stock", "product_key": "max", "quantity": 0, "amount": 0, "paid": 0, "unit_profit": 0, "contact_id": "", "note": "", "date": "2026-01-02", "import_id": "" },
    { "offline_id": "e05", "entity": "chipsme", "entry_type": "opening_stock", "product_key": "peanut", "quantity": 0, "amount": 0, "paid": 0, "unit_profit": 0, "contact_id": "", "note": "", "date": "2026-01-02", "import_id": "" },
    { "offline_id": "e06", "entity": "chipsme", "entry_type": "opening_stock", "product_key": "mata", "quantity": 0, "amount": 0, "paid": 0, "unit_profit": 0, "contact_id": "", "note": "", "date": "2026-01-02", "import_id": "" },
    { "offline_id": "e07", "entity": "chipsme", "entry_type": "restock", "product_key": "mini", "quantity": 5, "amount": 0, "paid": 0, "unit_profit": 0, "contact_id": "", "note": "", "date": "2026-01-03", "import_id": "" },
    { "offline_id": "e08", "entity": "chipsme", "entry_type": "sale", "product_key": "mini", "quantity": 4, "amount": 4000, "paid": 1000, "unit_profit": 100, "contact_id": "c1", "note": "", "date": "2026-01-05", "import_id": "" },
    { "offline_id": "e09", "entity": "chipsme", "entry_type": "sale", "product_key": "max", "quantity": 1, "amount": 2000, "paid": 2500, "unit_profit": 250, "contact_id": "c2", "note": "", "date": "2026-02-01", "import_id": "" },
    { "offline_id": "e10", "entity": "chipsme", "entry_type": "payment", "product_key": "", "quantity": 0, "amount": 800, "paid": 0, "unit_profit": 0, "contact_id": "c1", "note": "", "date": "2026-02-03", "import_id": "" },
    { "offline_id": "e11", "entity": "chipsme", "entry_type": "sale", "product_key": "mini", "quantity": 3, "amount": 3000, "paid": 3000, "unit_profit": 100, "contact_id": "c1", "note": "", "date": "2025-12-20", "import_id": "imp" },
    { "offline_id": "e12", "entity": "chipsme", "entry_type": "opening_debt", "product_key": "", "quantity": 0, "amount": 700, "paid": 0, "unit_profit": 0, "contact_id": "c2", "note": "", "date": "", "import_id": "imp" },
    { "offline_id": "e13", "entity": "chipsme", "entry_type": "loss", "product_key": "mini", "quantity": 1, "amount": 1000, "paid": 0, "unit_profit": 0, "contact_id": "", "note": "", "date": "2026-02-04", "import_id": "" },
    { "offline_id": "e14", "entity": "chipsme", "entry_type": "expense", "product_key": "", "quantity": 0, "amount": 300, "paid": 0, "unit_profit": 0, "contact_id": "", "note": "", "date": "2026-02-05", "import_id": "" },
    { "offline_id": "e15", "entity": "chipsme", "entry_type": "capital_in", "product_key": "", "quantity": 0, "amount": 200, "paid": 0, "unit_profit": 0, "contact_id": "", "note": "", "date": "2026-01-04", "import_id": "" }
  ],
  "expected": { "stock": { "mini": 10, "max": -1, "peanut": 0, "mata": 0 }, "cash": 4700, "owed": 2400, "capital": 17100 }
}
```

- [ ] **Step 2: Write the failing tests**, `test_sheet_tables.py`:

```python
"""Run with: python -m pytest -q"""
import json
from pathlib import Path

from sheet_tables import TAB_NAMES, build_tables

CASES = json.loads((Path(__file__).parent / "test_sheet_cases.json").read_text(encoding="utf-8"))


def tables(entries=None, contacts=None):
    built = build_tables(CASES["products"], CASES["contacts"] if contacts is None else contacts,
                         CASES["entries"] if entries is None else entries)
    return {t["name"]: t for t in built}


def overview(**kw):
    return dict(tables(**kw)["SW Overview"]["rows"])


def entry(oid, entry_type, **kw):
    return {"offline_id": oid, "entity": "chipsme", "entry_type": entry_type, "product_key": "", "quantity": 0,
            "amount": 0, "paid": 0, "unit_profit": 0, "contact_id": "", "note": "", "date": "2026-03-01",
            "import_id": "", **kw}


def test_six_tabs_with_matching_widths():
    built = tables()
    assert list(built) == TAB_NAMES
    assert all(len(row) == len(t["headers"]) for t in built.values() for row in t["rows"])


def test_sales_show_imported_ones_as_fully_paid():
    rows = tables()["SW Sales"]["rows"]
    assert rows == [
        ["2025-12-20", "Ana", "ChipsMe Mini", 3, 3000, 3000, 0, 300],
        ["2026-01-05", "Ana", "ChipsMe Mini", 4, 4000, 1000, 3000, 400],
        ["2026-02-01", "Ben & Co", "ChipsMe Max", 1, 2000, 2500, 0, 250]]


def test_credit_adds_up_to_the_money_owed():
    rows = tables()["SW Credit"]["rows"]
    assert rows == [
        ["", "Ben & Co", "Old debt", 700, 0, ""],
        ["2026-01-05", "Ana", "Credit sale", 4000, 1000, ""],
        ["2026-02-01", "Ben & Co", "Payment", 0, 500, ""],
        ["2026-02-03", "Ana", "Payment", 0, 800, ""]]
    assert sum(r[3] - r[4] for r in rows) == CASES["expected"]["owed"]


def test_customers_ordered_by_what_they_owe():
    assert tables()["SW Customers"]["rows"] == [
        ["Ana", "Customer", 7, 7000, 700, 2200], ["Ben & Co", "Seller", 1, 2000, 250, 200]]


def test_stock_and_money_uses_the_newest_opening_figures():
    assert tables()["SW Stock and money"]["rows"] == [
        ["2026-01-02", "Opening cash", "", "", 500, ""],
        ["2026-01-02", "Opening stock", "ChipsMe Mini", 10, "", ""],
        ["2026-01-02", "Opening stock", "ChipsMe Max", 0, "", ""],
        ["2026-01-02", "Opening stock", "Peanut", 0, "", ""],
        ["2026-01-02", "Opening stock", "Mata chips", 0, "", ""],
        ["2026-01-03", "Restock", "ChipsMe Mini", 5, "", ""],
        ["2026-01-04", "Money I put in", "", "", 200, ""],
        ["2026-02-04", "Lost packets", "ChipsMe Mini", 1, 1000, ""],
        ["2026-02-05", "Expense", "", "", 300, ""]]


def test_months_count_dated_records_only():
    assert tables()["SW Monthly"]["rows"] == [
        ["2025-12-01", 1, 3, 300, 0, 300, 0, 0, 0],
        ["2026-01-01", 1, 4, 400, 0, 400, 0, 3000, 0],
        ["2026-02-01", 1, 1, 250, 1000, -750, 300, 0, 1300]]


def test_overview_figures():
    expected = CASES["expected"]
    assert overview() == {
        "Number of sales": 3, "Total sold": 9000, "Gain": 950, "Packets sold": 8, "Money owed": expected["owed"],
        "Cash": expected["cash"], "Stock: ChipsMe Mini": 10, "Stock: ChipsMe Max": -1, "Stock: Peanut": 0,
        "Stock: Mata chips": 0, "Capital": expected["capital"]}


def test_missing_opening_figures_are_not_set():
    shown = overview(entries=[entry("a", "restock", product_key="mini", quantity=5),
                              entry("b", "opening_stock", product_key="max", quantity=0),
                              entry("c", "capital_in", amount=10)])
    assert shown["Cash"] == shown["Capital"] == shown["Stock: ChipsMe Mini"] == "Not set"
    assert shown["Stock: ChipsMe Max"] == 0


def test_walk_in_and_deleted_people():
    gone = [{"contact_id": "c3", "name": "Old", "kind": "customer", "deleted": 1}]
    built = tables(contacts=gone, entries=[entry("a", "sale", quantity=1, amount=2000, paid=2000),
                                           entry("b", "payment", amount=5, contact_id="missing")])
    assert built["SW Customers"]["rows"] == [["Walk-in", "", 1, 2000, 0, -5]]
```

- [ ] **Step 3: Run** `.venv/Scripts/python -m pytest -q test_sheet_tables.py`. Expected: FAIL, `No module named 'sheet_tables'`.

- [ ] **Step 4: Write** `sheet_tables.py`:

```python
"""The tables the website writes to the owner's sheet. Pure: records in, tables out.
Totals follow public/chipsme.js; test_sheet_cases.json holds both to the same figures."""
import html

TAB_NAMES = ["SW Sales", "SW Credit", "SW Customers", "SW Stock and money", "SW Monthly", "SW Overview"]
DEFAULT_PRODUCTS = [("mini", "ChipsMe Mini", 2000), ("max", "ChipsMe Max", 2000),
                    ("peanut", "Peanut", 2000), ("mata", "Mata chips", 2000)]
NOT_SET = "Not set"
OPENINGS = ("opening_cash", "opening_stock")
STOCK_AND_MONEY = {"restock": "Restock", "loss": "Lost packets", "expense": "Expense",
                   "capital_in": "Money I put in", "opening_stock": "Opening stock", "opening_cash": "Opening cash"}
MONTH_FIELDS = ("sales", "packets", "gain", "losses", "expenses", "given", "received")


def money(value) -> float:
    return round(value + 1e-9, 2)


def plain(value) -> str:
    return html.unescape(value or "")   # the app stores typed text HTML-escaped


def newest_openings(entries: list) -> list:
    """Two devices can each set an opening figure; only the newest (largest id) counts."""
    newest = {}
    for e in entries:
        if e["entry_type"] in OPENINGS:
            slot = (e["entry_type"], e["product_key"] or "")
            if slot not in newest or e["offline_id"] >= newest[slot]["offline_id"]:
                newest[slot] = e
    return [e for e in entries
            if e["entry_type"] not in OPENINGS or newest[(e["entry_type"], e["product_key"] or "")] is e]


def build_tables(products: list, contacts: list, entries: list) -> list:
    catalog = {key: (name, price) for key, name, price in DEFAULT_PRODUCTS}
    for p in products:
        catalog[p["product_key"]] = (plain(p["name"]), p["price"] or 0)
    people = {c["contact_id"]: c for c in contacts}
    sales, credit, stock_money, months, customers = [], [], [], {}, {}
    stock, opened, cash, owed, cash_set = {key: 0 for key in catalog}, set(), 0, 0, False

    def product(key):
        return catalog[key][0] if key in catalog else key

    def person(contact_id):
        return plain(people[contact_id]["name"]) if contact_id in people else "Walk-in"

    def customer(contact_id):
        key = contact_id if contact_id in people else ""
        return customers.setdefault(key, {"packets": 0, "bought": 0, "gain": 0, "owes": 0})

    def count(date, field, value):
        if date:
            months.setdefault(date[:7], dict.fromkeys(MONTH_FIELDS, 0))[field] += value

    def owe(date, contact_id, kind, added, paid, note):
        nonlocal owed
        owed += added - paid
        customer(contact_id)["owes"] += added - paid
        credit.append([date, person(contact_id), kind, money(added), money(paid), note])

    for contact_id, c in people.items():
        if not c["deleted"]:
            customer(contact_id)

    for e in newest_openings(sorted(entries, key=lambda e: (e["date"] or "", e["offline_id"]))):
        kind, date, who, key = e["entry_type"], e["date"] or "", e["contact_id"] or "", e["product_key"] or ""
        quantity, amount, paid = e["quantity"] or 0, e["amount"] or 0, e["paid"] or 0
        note, imported = plain(e["note"]), bool(e["import_id"])
        if kind == "sale":
            gain = quantity * (e["unit_profit"] or 0)
            left = 0 if imported else max(amount - paid, 0)
            sales.append([date, person(who), product(key), quantity, amount, paid, money(left), money(gain)])
            for field, value in (("packets", quantity), ("bought", amount), ("gain", gain)):
                customer(who)[field] += value
            for field, value in (("sales", 1), ("packets", quantity), ("gain", gain)):
                count(date, field, value)
            if not imported:   # imported sales are history: no effect on stock, cash or debt
                stock[key] = stock.get(key, 0) - quantity
                cash += paid
                if amount > paid:
                    owe(date, who, "Credit sale", amount, paid, note)
                    count(date, "given", amount - paid)
                elif paid > amount:
                    owe(date, who, "Payment", 0, paid - amount, note)
                    count(date, "received", paid - amount)
        elif kind == "opening_debt":
            owe(date, who, "Old debt", amount, 0, note)
            count(date, "given", amount)
        elif kind == "payment":
            cash += amount
            owe(date, who, "Payment", 0, amount, note)
            count(date, "received", amount)
        elif kind in ("opening_stock", "restock"):
            stock[key] = stock.get(key, 0) + quantity
            if kind == "opening_stock":
                opened.add(key)
        elif kind == "loss":
            stock[key] = stock.get(key, 0) - quantity
            count(date, "losses", amount)
        elif kind == "expense":
            cash -= amount
            count(date, "expenses", amount)
        elif kind in ("capital_in", "opening_cash"):
            cash += amount
            cash_set = cash_set or kind == "opening_cash"
        if kind in STOCK_AND_MONEY:
            stock_money.append([
                date, STOCK_AND_MONEY[kind], product(key),
                quantity if kind in ("restock", "loss", "opening_stock") else "",
                amount if kind in ("loss", "expense", "capital_in", "opening_cash") else "", note])

    people_rows = []
    for contact_id, c in customers.items():
        kind = "" if not contact_id else "Seller" if people[contact_id]["kind"] == "seller" else "Customer"
        people_rows.append([person(contact_id), kind] + [money(c[f]) for f in ("packets", "bought", "gain", "owes")])
    people_rows.sort(key=lambda r: (-r[5], r[0].lower()))

    monthly = [[month + "-01", m["sales"], money(m["packets"]), money(m["gain"]), money(m["losses"]),
                money(m["gain"] - m["losses"]), money(m["expenses"]), money(m["given"]), money(m["received"])]
               for month, m in sorted(months.items())]

    ready = cash_set and all(key in opened for key in catalog)
    capital = sum(max(stock[key], 0) * price for key, (_, price) in catalog.items()) + cash + owed
    overview = [
        ["Number of sales", len(sales)], ["Total sold", money(sum(r[4] for r in sales))],
        ["Gain", money(sum(r[7] for r in sales))], ["Packets sold", money(sum(r[3] for r in sales))],
        ["Money owed", money(owed)], ["Cash", money(cash) if cash_set else NOT_SET]]
    overview += [["Stock: " + name, money(stock[key]) if key in opened else NOT_SET]
                 for key, (name, _) in catalog.items()]
    overview.append(["Capital", money(capital) if ready else NOT_SET])

    headers = [
        ["Date", "Customer", "Product", "Packets", "Selling price", "Paid at sale", "Left on credit", "Gain"],
        ["Date", "Customer", "Type", "Added", "Paid", "Note"],
        ["Customer", "Kind", "Packets", "Bought", "Gain", "Owes now"],
        ["Date", "Type", "Product", "Packets", "Amount", "Note"],
        ["Month", "Sales", "Packets", "Gain", "Losses", "Profit", "Expenses", "Credit given", "Payments received"],
        ["Item", "Value"]]
    rows = [sales, credit, people_rows, stock_money, monthly, overview]
    return [{"name": n, "headers": h, "rows": r} for n, h, r in zip(TAB_NAMES, headers, rows)]
```

- [ ] **Step 5: Add the parity test** at the end of `test_chipsme.mjs`:

```js
// The sheet tables (sheet_tables.py) must agree with these figures.
test('shared sheet cases give the same figures as the server', () => {
  const cases = JSON.parse(readFileSync(new URL('./test_sheet_cases.json', import.meta.url), 'utf8'));
  const products = CM.withDefaults(cases.products), x = cases.expected;
  for (const [key, qty] of Object.entries(x.stock)) assert.equal(CM.stock(cases.entries, key), qty, key);
  assert.equal(CM.cash(cases.entries), x.cash);
  assert.equal(CM.totalOwed(cases.entries), x.owed);
  assert.equal(CM.capital(products, cases.entries), x.capital);
});
```

- [ ] **Step 6: Run** `.venv/Scripts/python -m pytest -q test_sheet_tables.py` and `node --test test_chipsme.mjs`. Expected: PASS.
- [ ] **Step 7: Commit** `git add sheet_tables.py test_sheet_cases.json test_sheet_tables.py test_chipsme.mjs` with message `Build the sheet tables from the database records`.

---

### Task 2: Apps Script

**Files:**
- Replace: `public/sheets-script.gs`, `test_sheets_script.mjs`

**Interfaces:**
- Consumes: POST body `{secret, action: 'test'|'mirror'|'clear', built, tables}`.
- Produces: `{ok: true}`, `{ok: true, stale: true}` or `{ok: false, error}`; the conflict error is exactly `Tab <name> already exists and was not created by SpendWise`.

- [ ] **Step 1: Write the failing tests**, `test_sheets_script.mjs`:

```js
// Run with: node --test test_sheets_script.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('./public/sheets-script.gs', import.meta.url), 'utf8');
const SECRET = 'made-up-secret-for-tests';

function sheet(name, marked = false) {
  const cells = new Map(), marks = marked ? ['spendwise'] : [];
  let rows = 6, cols = 3;
  const key = (r, c) => r + ':' + c;
  const range = (r, c, nr, nc) => {
    assert.ok(r + nr - 1 <= rows && c + nc - 1 <= cols, 'range beyond the sheet');
    const each = (f) => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) f(i, j); };
    return {
      setValues: (v) => { assert.equal(v.length, nr); v.forEach((row) => assert.equal(row.length, nc)); each((i, j) => cells.set(key(r + i, c + j), v[i][j])); },
      clearContent: () => each((i, j) => cells.delete(key(r + i, c + j))),
    };
  };
  return {
    cells, getName: () => name, getRange: range, getMaxRows: () => rows, getMaxColumns: () => cols,
    insertRowsAfter: (_, n) => { rows += n; }, insertColumnsAfter: (_, n) => { cols += n; },
    getDeveloperMetadata: () => marks.map((k) => ({ getKey: () => k })), addDeveloperMetadata: (k) => marks.push(k),
    setFrozenRows() {}, clearFormats() {}, clearContents: () => cells.clear(),
    row: (r, n) => Array.from({ length: n }, (_, j) => cells.get(key(r, j + 1)) ?? ''),
    size: () => cells.size,
  };
}

function setup({ secret = SECRET, tabs = [] } = {}) {
  const book = [...tabs], props = {};
  const ctx = {
    SpreadsheetApp: { flush() {}, getActiveSpreadsheet: () => ({
      getSheetByName: (n) => book.find((s) => s.getName() === n) ?? null, getSheets: () => book,
      insertSheet: (n) => { const s = sheet(n); book.push(s); return s; }, getSpreadsheetTimeZone: () => 'UTC' }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    Utilities: { formatDate: () => '2026-01-01 10:00' },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ setMimeType: () => t }) },
  };
  vm.createContext(ctx);
  vm.runInContext(source.replaceAll('__SECRET__', secret), ctx);
  const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }));
  const call = (action, extra = {}) => post({ secret: SECRET, action, built: '2026-01-02', ...extra });
  return { book, post, call, tab: (n) => book.find((s) => s.getName() === n) };
}

const table = (rows, name = 'SW Sales', headers = ['Date', 'Customer', 'Packets', 'Note']) => ({ name, headers, rows });

test('creates a tab with the warning, the time, headers and rows', () => {
  const s = setup();
  assert.deepEqual(s.call('mirror', { tables: [table([['2026-01-05', 'Ana', 4, '']])] }), { ok: true });
  const t = s.tab('SW Sales');
  assert.equal(t.row(1, 1)[0], "'Do not type in this tab, it is rewritten");
  assert.equal(t.row(2, 1)[0], "'Last updated: 2026-01-01 10:00");
  assert.deepEqual(t.row(4, 4), ["'Date", "'Customer", "'Packets", "'Note"]);
  const row = t.row(5, 4);
  assert.deepEqual([row[0].getFullYear(), row[0].getMonth(), row[0].getDate()], [2026, 0, 5]);
  assert.deepEqual(row.slice(1), ["'Ana", 4, '']);
});
test('a shorter rewrite clears leftover rows and typed cells', () => {
  const s = setup();
  s.call('mirror', { tables: [table([['', 'A', 1, ''], ['', 'B', 2, ''], ['', 'C', 3, '']])] });
  const t = s.tab('SW Sales');
  t.cells.set('5:2', 'typed by hand');
  s.call('mirror', { tables: [table([['', 'A', 1, '']])] });
  assert.equal(t.row(5, 2)[1], "'A");
  assert.deepEqual([t.row(6, 4), t.row(7, 4)], [['', '', '', ''], ['', '', '', '']]);
});
test('text can never run as a formula or turn into a number or date', () => {
  const s = setup();
  s.call('mirror', { tables: [table([['soon', '=HYPERLINK("x")', '12', '+1']])] });
  assert.deepEqual(s.tab('SW Sales').row(5, 4), ["'soon", '\'=HYPERLINK("x")', "'12", "'+1"]);
});
test('a tab the website did not create stops everything', () => {
  const own = sheet('SW Credit');
  own.cells.set('1:1', 'mine');
  const s = setup({ tabs: [own] });
  const tables = [table([]), table([], 'SW Credit')];
  for (const action of ['test', 'mirror']) {
    assert.equal(s.call(action, { tables }).error, 'Tab SW Credit already exists and was not created by SpendWise');
  }
  assert.equal(s.tab('SW Sales'), undefined);
  s.call('clear');
  assert.equal(own.cells.get('1:1'), 'mine');
});
test('only names starting with SW are accepted', () => {
  const s = setup({ tabs: [sheet('Ledger')] });
  assert.equal(s.call('mirror', { tables: [table([], 'Ledger')] }).error, 'bad-request');
  assert.equal(s.call('mirror', { tables: 'x' }).error, 'bad-request');
});
test('test writes nothing', () => {
  const s = setup();
  assert.deepEqual(s.call('test', { tables: [{ name: 'SW Sales' }] }), { ok: true });
  assert.equal(s.book.length, 0);
});
test('clear empties only the website tabs, and an older send is ignored afterwards', () => {
  const other = sheet('Ledger'); other.cells.set('1:1', 'keep');
  const copy = sheet('Copy of SW Sales', true); copy.cells.set('1:1', 'keep');
  const s = setup({ tabs: [other, copy] });
  s.call('mirror', { tables: [table([['', 'A', 1, '']])] });
  assert.deepEqual(s.call('clear', { built: '2026-01-03' }), { ok: true });
  assert.equal(s.tab('SW Sales').size(), 0);
  assert.deepEqual([other.cells.get('1:1'), copy.cells.get('1:1')], ['keep', 'keep']);
  assert.deepEqual(s.call('mirror', { tables: [table([['', 'A', 1, '']])] }), { ok: true, stale: true });
  assert.equal(s.tab('SW Sales').size(), 0);
});
test('wrong secret, bad request and unfilled secret write nothing', () => {
  const s = setup();
  assert.equal(s.post({ secret: 'other', action: 'mirror', tables: [table([])] }).error, 'wrong-secret');
  assert.equal(s.post('not json').error, 'bad-request');
  assert.equal(s.call('send', { records: [] }).error, 'bad-request');
  assert.equal(setup({ secret: '__SECRET__' }).call('clear').error, 'wrong-secret');
  assert.equal(s.book.length, 0);
});
```

- [ ] **Step 2: Run** `node --test test_sheets_script.mjs`. Expected: FAIL.

- [ ] **Step 3: Replace** `public/sheets-script.gs`:

```js
// SpendWise to Google Sheets.
// In your sheet: Extensions, Apps Script, replace everything with this file, then
// Deploy, New deployment, Web app. Execute as: Me. Who has access: Anyone.
// Keep the web app address and this file private: together they can rewrite the SW tabs.
// The website decides the columns, so a later column change needs no new paste.
var SECRET = '__SECRET__';
var MARK = 'spendwise';                // put on every tab this script creates
var NAME = /^SW [A-Za-z ]{1,40}$/;     // no other tab is ever written

function doPost(e) {
  return ContentService.createTextOutput(JSON.stringify(handle(e))).setMimeType(ContentService.MimeType.JSON);
}
function fail(error) { return { ok: false, error: error }; }
function handle(e) {
  var body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return fail('bad-request'); }
  // The unfilled placeholder is short; a real code from the app is over 40 characters.
  if (!body || SECRET.length < 20 || body.secret !== SECRET) return fail('wrong-secret');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return fail('busy');
  try { return act(SpreadsheetApp.getActiveSpreadsheet(), body); }
  catch (err) { return fail(String(err.message || err).slice(0, 200)); }
  finally { SpreadsheetApp.flush(); lock.releaseLock(); }
}
function act(book, body) {
  var action = body.action, tables = body.tables;
  if (action !== 'test' && action !== 'mirror' && action !== 'clear') return fail('bad-request');
  if (action !== 'clear') {
    if (!Array.isArray(tables) || !tables.every(function (t) { return valid(t, action === 'mirror'); })) return fail('bad-request');
    for (var i = 0; i < tables.length; i++) {   // check every name before writing any
      var found = book.getSheetByName(tables[i].name);
      if (found && !marked(found)) return fail('Tab ' + tables[i].name + ' already exists and was not created by SpendWise');
    }
  }
  if (action === 'test') return { ok: true };
  var store = PropertiesService.getScriptProperties(), built = String(body.built || '');
  if (built < (store.getProperty('built') || '')) return { ok: true, stale: true };   // a slower, older send
  if (action === 'clear') {
    book.getSheets().filter(function (s) { return NAME.test(s.getName()) && marked(s); })
      .forEach(function (s) { s.clearContents(); });
  } else {
    var updated = Utilities.formatDate(new Date(), book.getSpreadsheetTimeZone(), 'yyyy-MM-dd HH:mm');
    tables.forEach(function (t) { write(book, t, updated); });
  }
  store.setProperty('built', built);
  return { ok: true };
}
function valid(t, full) {
  return !!t && NAME.test(t.name) && (!full || (Array.isArray(t.headers) && t.headers.length > 0
    && Array.isArray(t.rows) && t.rows.every(Array.isArray)));
}
function marked(sheet) {
  return sheet.getDeveloperMetadata().some(function (m) { return m.getKey() === MARK; });
}
/* Dates become dates, numbers stay numbers, all other text is forced to text. */
function cell(v) {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (v === undefined || v === null || v === '') return '';
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : "'" + String(v).slice(0, 500);
}
function write(book, table, updated) {
  var sheet = book.getSheetByName(table.name);
  if (!sheet) {
    sheet = book.insertSheet(table.name);
    sheet.addDeveloperMetadata(MARK, '1');
    sheet.setFrozenRows(4);
  }
  var width = Math.max(table.headers.length, 2);
  var values = [['Do not type in this tab, it is rewritten'], ['Last updated: ' + updated], [], table.headers]
    .concat(table.rows).map(function (row) {
      var out = [];
      for (var i = 0; i < width; i++) out.push(cell(row[i]));
      return out;
    });
  if (values.length > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), values.length - sheet.getMaxRows());
  if (width > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), width - sheet.getMaxColumns());
  sheet.clearFormats();
  sheet.getRange(1, 1, values.length, width).setValues(values);
  var rows = sheet.getMaxRows(), columns = sheet.getMaxColumns();
  if (rows > values.length) sheet.getRange(values.length + 1, 1, rows - values.length, columns).clearContent();
  if (columns > width) sheet.getRange(1, width + 1, values.length, columns - width).clearContent();
}
```

- [ ] **Step 4: Run** `node --test test_sheets_script.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git add public/sheets-script.gs test_sheets_script.mjs` with message `Make the sheet script rewrite the website tabs`.

---

### Task 3: Server routes

**Files:**
- Modify: `app.py` (the `sheet_sent` entry in `SCHEMA`, the whole "Google Sheets" section, one import)
- Modify: `test_app.py` (the whole "Google Sheets" section)

**Interfaces:**
- Consumes: `build_tables`, `TAB_NAMES` (Task 1); script actions (Task 2).
- Produces: `GET/PUT /api/sheets` answering `{url, secret, enabled, last_sent_at, last_error, changed}`; PUT body `{url, enabled}`; `POST /api/sheets/test` → `{ok: true}`; `POST /api/sheets/send` body `{force}` → `{sent: bool, empty: bool}`; `POST /api/sheets/clear` → `{ok: true}`.

- [ ] **Step 1: Replace the tests** from the line `# ── Google Sheets` to the end of `test_app.py`:

```python
# ── Google Sheets ────────────────────────────────────────────────────────────

SCRIPT = "https://script.google.com/macros/s/" + "A" * 40 + "/exec"
OTHER_SCRIPT = "https://script.google.com/macros/s/" + "B" * 40 + "/exec"


def sheet_on(token, url=SCRIPT, enabled=True):
    """Saves the address, then switches on: a new address is always saved switched off."""
    def put():
        return client.put("/api/sheets", headers=auth(token), json={"url": url, "enabled": enabled})
    first = put()
    return put() if first.status_code == 200 else first


def record(oid, entry_type="sale", **kw):
    return {"offline_id": oid, "entry_type": entry_type, "product_key": "mini", "quantity": 2, "amount": 4000,
            "paid": 1000, "unit_profit": 200, "contact_id": "c1", "date": "2026-12-01", **kw}


def with_records(token, *records):
    client.put("/api/ledger", headers=auth(token), json=list(records or [record("s1", contact_id="")]))


def sheet_state(token):
    return client.get("/api/sheets", headers=auth(token)).json()


def send(token, **body):
    return client.post("/api/sheets/send", headers=auth(token), json=body)


def fake_script(monkeypatch, answer=None, status=200, location=None, error=None):
    """Stands in for the Apps Script; by default it accepts everything."""
    calls = []

    def reply():
        body = answer if answer is not None else {"ok": True}
        return SimpleNamespace(status_code=status, headers={}, json=lambda: body)

    def post(url, **kwargs):
        calls.append(("POST", url, kwargs.get("json")))
        assert kwargs["follow_redirects"] is False
        if error:
            raise error
        if location is not None:
            return SimpleNamespace(status_code=302, headers={"location": location}, json=lambda: None)
        return reply()

    def get(url, **kwargs):
        calls.append(("GET", str(url), None))
        return reply()

    monkeypatch.setattr(srv.httpx, "post", post)
    monkeypatch.setattr(srv.httpx, "get", get)
    return calls


def test_sheet_settings_create_a_secret_and_stay_out_of_prefs(token):
    h = auth(token)
    first = sheet_state(token)
    assert set(first) == {"url", "secret", "enabled", "last_sent_at", "last_error", "changed"}
    assert first["url"] == "" and first["enabled"] is False and len(first["secret"]) >= 32
    assert sheet_on(token).status_code == 200
    assert sheet_state(token)["secret"] == first["secret"]
    assert "sheets" not in client.get("/api/prefs", headers=h).json()
    assert client.put("/api/prefs/sheets", headers=h, json={}).status_code == 422
    assert client.get("/api/sheets", headers=auth(signup().json()["token"])).json()["url"] == ""
    assert client.get("/api/sheets").status_code == 401


@pytest.mark.parametrize("url", [
    "http://script.google.com/macros/s/" + "A" * 40 + "/exec",
    "https://script.google.com.evil.example/macros/s/" + "A" * 40 + "/exec",
    "https://evil.example/?https://script.google.com/macros/s/" + "A" * 40 + "/exec",
    "https://script.google.com@evil.example/macros/s/" + "A" * 40 + "/exec",
    SCRIPT + "?x=1", SCRIPT + "\n", "https://script.google.com/macros/s//exec",
])
def test_sheet_address_is_strict(token, url):
    assert sheet_on(token, url=url).status_code == 422


def test_sheet_cannot_be_enabled_without_an_address(token):
    assert sheet_on(token, url="").status_code == 422


def test_sheet_sends_all_tabs_only_when_something_changed(token, monkeypatch):
    with_records(token, record("s1", contact_id=""), record("s2", contact_id=""),
                 {"offline_id": "v1", "entity": "venture", "entry_type": "income", "amount": 9, "date": "2026-12-01"})
    sheet_on(token)
    calls = fake_script(monkeypatch)
    assert sheet_state(token)["changed"] is True
    assert send(token).json() == {"sent": True, "empty": False}
    sent = calls[0][2]
    assert sent["action"] == "mirror" and sent["secret"] == sheet_state(token)["secret"] and sent["built"]
    assert [t["name"] for t in sent["tables"]] == srv.TAB_NAMES
    assert len(sent["tables"][0]["rows"]) == 2 and "9" not in [str(r[4]) for r in sent["tables"][3]["rows"]]
    assert sheet_state(token)["changed"] is False and sheet_state(token)["last_sent_at"]
    assert send(token).json() == {"sent": False, "empty": False}
    assert send(token, force=True).json()["sent"] is True
    client.delete("/api/ledger/s2", headers=auth(token))
    assert send(token).json()["sent"] is True
    assert len(calls) == 3 and len(calls[2][2]["tables"][0]["rows"]) == 1


def test_sheet_sends_nothing_for_an_account_without_records(token, monkeypatch):
    sheet_on(token)
    calls = fake_script(monkeypatch)
    assert send(token, force=True).json() == {"sent": False, "empty": True}
    with_records(token)
    client.delete("/api/ledger/s1", headers=auth(token))
    assert send(token, force=True).json() == {"sent": False, "empty": True}
    assert calls == [] and sheet_state(token)["changed"] is False


def test_sheet_follows_only_googles_reply_redirect(token, monkeypatch):
    with_records(token)
    sheet_on(token)
    for bad in ("https://evil.example/x", "http://script.googleusercontent.com/x", ""):
        calls = fake_script(monkeypatch, location=bad)
        assert send(token).status_code == 502
        assert [c[0] for c in calls] == ["POST"]
    calls = fake_script(monkeypatch, location="https://script.googleusercontent.com/macros/echo?k=1")
    assert send(token).json()["sent"] is True
    assert [c[0] for c in calls] == ["POST", "GET"]


@pytest.mark.parametrize("fake", [
    {"error": srv.httpx.ConnectError("down")}, {"status": 500}, {"answer": {"ok": False, "error": "wrong-secret"}},
    {"answer": ["not", "an", "object"]},
])
def test_sheet_failures_leave_the_sheet_behind(token, monkeypatch, fake):
    with_records(token)
    sheet_on(token)
    fake_script(monkeypatch, **fake)
    assert send(token).status_code == 502
    state = sheet_state(token)
    assert state["changed"] is True and state["last_error"]


def test_sheet_test_sends_names_only_and_send_needs_setup(token, monkeypatch):
    h = auth(token)
    assert send(token).status_code == 409
    assert client.post("/api/sheets/test", headers=h).status_code == 409
    assert client.post("/api/sheets/clear", headers=h).status_code == 409
    sheet_on(token, enabled=False)
    calls = fake_script(monkeypatch)
    assert client.post("/api/sheets/test", headers=h).json() == {"ok": True}
    assert calls[0][2]["action"] == "test" and calls[0][2]["tables"] == [{"name": n} for n in srv.TAB_NAMES]
    assert send(token).status_code == 409    # switched off


def test_sheet_new_address_is_saved_off_and_sends_again(token, monkeypatch):
    def put(url):
        return client.put("/api/sheets", headers=auth(token), json={"url": url, "enabled": True}).json()["enabled"]
    assert put(SCRIPT) is False and put(SCRIPT) is True
    with_records(token)
    fake_script(monkeypatch)
    send(token)
    assert put(SCRIPT) is True and sheet_state(token)["changed"] is False
    assert put(OTHER_SCRIPT) is False and sheet_state(token)["changed"] is True


def test_sheet_clear_switches_sync_off_first(token, monkeypatch):
    h = auth(token)
    with_records(token)
    sheet_on(token)
    fake_script(monkeypatch)
    send(token)
    calls = fake_script(monkeypatch)
    assert client.post("/api/sheets/clear", headers=h).json() == {"ok": True}
    assert calls[0][2]["action"] == "clear" and calls[0][2]["built"]
    state = sheet_state(token)
    assert state["enabled"] is False and state["changed"] is True and state["last_sent_at"] == ""
    assert len(client.get("/api/ledger", headers=h).json()) == 1       # nothing in the app is deleted
    sheet_on(token)
    fake_script(monkeypatch, status=500)
    assert client.post("/api/sheets/clear", headers=h).status_code == 502
    assert sheet_state(token)["enabled"] is False and sheet_state(token)["last_error"]


def test_sheet_writers_lock_the_settings_before_reading(token, monkeypatch):
    with_records(token)
    sheet_on(token)
    events, real_load, real_lock = [], srv.load_sheets, srv.lock_sheets
    monkeypatch.setattr(srv, "load_sheets", lambda *a: events.append("load") or real_load(*a))
    monkeypatch.setattr(srv, "lock_sheets", lambda *a: events.append("lock") or real_lock(*a))
    fake_script(monkeypatch)
    send(token)
    assert events == ["load", "lock", "load"]          # read to send, then lock before recording
    events.clear()
    client.put("/api/sheets", headers=auth(token), json={"url": SCRIPT, "enabled": False})
    assert events[events.index("lock") + 1] == "load"


def test_two_first_sheet_requests_share_one_secret(token, monkeypatch):
    first = sheet_state(token)["secret"]
    real, calls = srv.load_sheets, []

    def stale(conn, user_id):   # as if read before the other request saved
        calls.append(1)
        state = real(conn, user_id)
        return {**state, "secret": ""} if len(calls) == 1 else state

    monkeypatch.setattr(srv, "load_sheets", stale)
    assert sheet_state(token)["secret"] == first
```

- [ ] **Step 2: Run** `.venv/Scripts/python -m pytest -q` (timeout 10 minutes). Expected: sheet tests FAIL.

- [ ] **Step 3: Edit `app.py`.** Add `from sheet_tables import TAB_NAMES, build_tables` after the `sqlalchemy` imports. Delete the `CREATE TABLE IF NOT EXISTS sheet_sent` string from `SCHEMA` (an existing table stays in the database, unused). Replace everything from `# ── Google Sheets` up to `# ── Local dev only` with:

```python
# ── Google Sheets ────────────────────────────────────────────────────────────
# The owner's Apps Script web app receives every table at once and rewrites the
# tabs it created, so edits and deletions show without tracking single records.

SHEET_URL = re.compile(r"https://script\.google\.com/macros/s/[A-Za-z0-9_-]{20,200}/exec")
SHEET_REPLY_HOST = "script.googleusercontent.com"


class SheetsIn(BaseModel):
    url: str = Field("", max_length=300)
    enabled: bool = False

    @model_validator(mode="after")
    def address_is_a_script(self):
        if self.url and not SHEET_URL.fullmatch(self.url):
            raise ValueError("Use the web app address that ends in /exec")
        if self.enabled and not self.url:
            raise ValueError("Add the web app address first")
        return self


class SendIn(BaseModel):
    force: bool = False


def lock_sheets(conn, user_id: str) -> None:
    """Takes the row lock before reading, so a save and a send cannot undo each other."""
    conn.execute(text("UPDATE prefs SET updated_at = updated_at WHERE user_id = :u AND key = 'sheets'"),
                 {"u": user_id})


def load_sheets(conn, user_id: str) -> dict:
    raw = conn.execute(text("SELECT value FROM prefs WHERE user_id = :u AND key = 'sheets'"),
                       {"u": user_id}).scalar()
    empty = {"url": "", "secret": "", "enabled": False, "last_sent_at": "", "last_error": "", "sent_hash": ""}
    return {**empty, **(json.loads(raw) if raw else {})}


def save_sheets(conn, user_id: str, state: dict) -> None:
    conn.execute(
        text("INSERT INTO prefs (user_id, key, value, updated_at) VALUES (:u, 'sheets', :v, :t) "
             "ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"),
        {"u": user_id, "v": json.dumps(state), "t": now()})


def account_tables(conn, user_id: str) -> list:
    """The tables for this account; none when it has no ChipsMe record, so a sheet is never blanked."""
    def rows(sql):
        return [dict(r) for r in conn.execute(text(sql), {"u": user_id}).mappings()]
    entries = rows("SELECT * FROM ledger_entries WHERE user_id = :u AND deleted = 0 "
                   "AND COALESCE(entity, '') IN ('', 'chipsme')")
    if not entries:
        return []
    return build_tables(rows("SELECT * FROM products WHERE user_id = :u AND deleted = 0"),
                        rows("SELECT * FROM contacts WHERE user_id = :u"), entries)


def fingerprint(tables: list) -> str:
    return sha256_hex(json.dumps(tables, sort_keys=True))


def sheet_answer(user_id: str) -> dict:
    with engine.begin() as conn:
        state = load_sheets(conn, user_id)
        if not state["secret"]:
            # DO NOTHING and read again: of two first requests, both get the same secret.
            conn.execute(text("INSERT INTO prefs (user_id, key, value, updated_at) VALUES (:u, 'sheets', :v, :t) "
                              "ON CONFLICT (user_id, key) DO NOTHING"),
                         {"u": user_id, "v": json.dumps({**state, "secret": secrets.token_urlsafe(32)}), "t": now()})
            state = load_sheets(conn, user_id)
        tables = account_tables(conn, user_id) if state["url"] else []
    out = {k: state[k] for k in ("url", "secret", "enabled", "last_sent_at", "last_error")}
    return {**out, "changed": bool(tables) and fingerprint(tables) != state["sent_hash"]}


@app.get("/api/sheets")
def sheets_get(user: User):
    return sheet_answer(user["id"])


@app.put("/api/sheets")
def sheets_put(body: SheetsIn, user: User):
    sheet_answer(user["id"])   # makes the secret
    with engine.begin() as conn:
        lock_sheets(conn, user["id"])
        state = load_sheets(conn, user["id"])
        moved = body.url != state["url"]
        state.update(body.model_dump())
        if moved:
            # Test the new address before anything is written to it.
            state.update(enabled=False, last_sent_at="", last_error="", sent_hash="")
        save_sheets(conn, user["id"], state)
    return sheet_answer(user["id"])


def call_script(url: str, payload: dict) -> dict:
    """One request to the Apps Script. It answers through a redirect to Google's content host."""
    try:
        r = httpx.post(url, json=payload, timeout=25.0, follow_redirects=False)
        if r.status_code in (301, 302, 303):
            target = httpx.URL(r.headers.get("location", ""))
            if target.scheme != "https" or target.host != SHEET_REPLY_HOST:
                raise HTTPException(502, "The sheet script sent an unexpected redirect. Check who has access.")
            r = httpx.get(target, timeout=25.0, follow_redirects=False)
        if r.status_code != 200:
            raise HTTPException(502, f"The sheet script answered {r.status_code}")
        data = r.json()
    except (httpx.HTTPError, httpx.InvalidURL):
        raise HTTPException(502, "Could not reach the sheet script") from None
    except ValueError:
        raise HTTPException(502, "The sheet script did not answer properly. Check the deployment.") from None
    if not isinstance(data, dict) or data.get("ok") is not True:
        detail = data.get("error") if isinstance(data, dict) else None
        raise HTTPException(502, str(detail or "The sheet script reported an error")[:200])
    return data


def note_result(user_id: str, url: str, error: str, **changes) -> None:
    with engine.begin() as conn:
        lock_sheets(conn, user_id)
        state = load_sheets(conn, user_id)
        if state["url"] != url:   # changed while sending: what happened belongs to the old sheet
            return
        state.update(changes, last_error=error)
        save_sheets(conn, user_id, state)


def tell_script(user_id: str, state: dict, payload: dict, **changes) -> None:
    """Calls the script and records the outcome."""
    try:
        call_script(state["url"], {"secret": state["secret"], **payload})
    except HTTPException as e:
        note_result(user_id, state["url"], e.detail)
        raise
    note_result(user_id, state["url"], "", **changes)


def saved_address(user_id: str) -> dict:
    state = sheet_answer(user_id)
    if not state["url"]:
        raise HTTPException(409, "Add the web app address first")
    return state


@app.post("/api/sheets/test")
def sheets_test(user: User):
    state = saved_address(user["id"])
    call_script(state["url"], {"secret": state["secret"], "action": "test",
                               "tables": [{"name": n} for n in TAB_NAMES]})
    return {"ok": True}


@app.post("/api/sheets/send")
def sheets_send(user: User, body: SendIn | None = None):
    with engine.connect() as conn:
        state = load_sheets(conn, user["id"])
        if not state["enabled"] or not state["url"]:
            raise HTTPException(409, "Sheet sync is off")
        built = now()   # before reading: the script ignores a send older than one it wrote
        tables = account_tables(conn, user["id"])
    if not tables:
        return {"sent": False, "empty": True}
    mark = fingerprint(tables)
    if mark == state["sent_hash"] and not (body and body.force):
        return {"sent": False, "empty": False}
    tell_script(user["id"], state, {"action": "mirror", "built": built, "tables": tables},
                sent_hash=mark, last_sent_at=now())
    return {"sent": True, "empty": False}


@app.post("/api/sheets/clear")
def sheets_clear(user: User):
    state = saved_address(user["id"])
    # Switch off first, so no automatic send refills the tabs.
    note_result(user["id"], state["url"], "", enabled=False, sent_hash="", last_sent_at="")
    tell_script(user["id"], state, {"action": "clear", "built": now()})
    return {"ok": True}
```

- [ ] **Step 4: Run** `.venv/Scripts/python -m pytest -q` (timeout 10 minutes). Expected: PASS. Confirm `grep -n "sheet_sent\|waiting_records" app.py` prints nothing.
- [ ] **Step 5: Commit** `git add app.py test_app.py` with message `Send whole sheet tables, skip unchanged ones, and clear on request`.

---

### Task 4: Sheet screen

**Files:**
- Modify: `public/sheets-ui.js`
- Create: `test_sheets_ui.mjs`

**Interfaces:**
- Consumes: Task 3 routes. `cmSync()` in `chipsme-ui.js` already calls `sheetsAuto()` after every successful sync, which covers saving, opening the app and coming back online.

- [ ] **Step 1: Write the failing test**, `test_sheets_ui.mjs`:

```js
// Run with: node --test test_sheets_ui.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function setup(enabled = true) {
  const timers = new Map(), calls = [];
  let next = 0;
  const ctx = { CM_PAGES: {}, prefsAccount: () => 'a', cloudSignedIn: () => true, navigator: { onLine: true },
    setTimeout: (f, ms) => { timers.set(++next, { f, ms }); return next; }, clearTimeout: (id) => timers.delete(id),
    api: async (method, path) => { calls.push(method + ' ' + path); return method === 'GET' ? { enabled } : { sent: true }; } };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL('./public/sheets-ui.js', import.meta.url), 'utf8'), ctx);
  return { ctx, timers, calls, fire: () => Promise.all([...timers.values()].map((t) => t.f())) };
}

test('several saves send once, 15 seconds after the last', async () => {
  const s = setup();
  s.ctx.sheetsAuto(); s.ctx.sheetsAuto(); s.ctx.sheetsAuto();
  assert.deepEqual([...s.timers.values()].map((t) => t.ms), [15000]);
  await s.fire();
  assert.deepEqual(s.calls, ['GET /sheets', 'POST /sheets/send']);
});
test('nothing is sent while sync is off or the phone is offline', async () => {
  const off = setup(false);
  off.ctx.sheetsAuto(); await off.fire();
  assert.deepEqual(off.calls, ['GET /sheets']);
  const away = setup();
  away.ctx.navigator.onLine = false;
  away.ctx.sheetsAuto();
  assert.equal(away.timers.size, 0);
});
```

- [ ] **Step 2: Run** `node --test test_sheets_ui.mjs`. Expected: first test FAILS (the timer is 0 ms).

- [ ] **Step 3: Edit `public/sheets-ui.js`.**

Line 4 becomes:

```js
function sheetsFresh(account) { return { account: account, data: null, message: '', busy: false, timer: null }; }
```

In `sheetsProblem`, replace the three lines that match `Missing tab`, `Unexpected header` and `Row … is not empty` with:

```js
  if ((m = /^Tab (.+) already exists and was not created by SpendWise$/.exec(msg))) return t('Tab {tab} already exists and was not created by SpendWise. Rename your tab.', { tab: m[1] });
```

`sheetsStatusHtml` becomes:

```js
function sheetsStatusHtml(d) {
  var when = d.last_sent_at ? new Date(d.last_sent_at).toLocaleString(appLocale()) : t('Never');
  return '<div class="set-list">' + mnLine(t('Last sent'), escHtml(when)) + mnLine(t('Sheet'), d.changed ? t('Changes waiting') : t('Up to date')) + '</div>'
    + (d.last_error ? '<div class="card" style="margin-bottom:12px;color:var(--red)">' + escHtml(sheetsProblem({ status: 502, message: d.last_error })) + '</div>' : '');
}
```

In `sheetsDraw`, delete the two lines for "Send records dated from" (label and `sheets-since` input), add the Clear button after "Send now", and replace the last description:

```js
    + '<button class="btn-ghost"' + off + ' onclick="sheetsSend()">' + t('Send now') + '</button>'
    + '<button class="btn-ghost" style="color:var(--red)"' + off + ' onclick="sheetsClear()">' + t('Clear sheet') + '</button></div>'
    + sheetsStatusHtml(d)
    + '<div class="nr-desc">' + t('The website rewrites the tabs that start with SW. Do not type in them.') + '</div>';
  var form = s.form || { url: d.url, enabled: d.enabled };
  document.getElementById('sheets-url').value = form.url;
  document.getElementById('sheets-on').checked = form.enabled;
  translateDom(box);
}
```

Replace `sheetsForm`, `sheetsTest`'s success message, `sheetsSend` and `sheetsAuto`, and add `sheetsClear`:

```js
function sheetsForm() {
  return { url: cmVal('sheets-url'), enabled: document.getElementById('sheets-on').checked };
}
```

```js
    if (await sheetsCall('POST', '/sheets/test')) s.message = t('Connected. The website can write its tabs.');
```

```js
/* Runs a request, then shows the server's state again, whether or not it worked. */
async function sheetsThen(work) {
  try { await work(); }
  finally { var data = await sheetsCall('GET', '/sheets'); if (data) sheetsMine().data = data; }
}
function sheetsSend() {
  return sheetsDo(function (s) {
    return sheetsThen(async function () {
      var out = await sheetsCall('POST', '/sheets/send', { force: true });
      if (out) s.message = out.empty ? t('Nothing to send yet.') : t('Sheet updated.');
    });
  });
}
function sheetsClear() {
  if (!confirm(t('Empty the SW tabs in your sheet? Sync will be switched off. Nothing in the app is deleted.'))) return;
  return sheetsDo(function (s) {
    return sheetsThen(async function () {
      s.form = null;   // the switch must show what the server now says
      if (await sheetsCall('POST', '/sheets/clear')) s.message = t('Sheet cleared. Sync is off.');
    });
  });
}
```

```js
/* After a sync: send 15 seconds after the last one. */
function sheetsAuto() {
  var s = sheetsMine();
  if (!cloudSignedIn() || !navigator.onLine) return;
  clearTimeout(s.timer);
  s.timer = setTimeout(async function () {
    s.timer = null;
    if (s !== sheetsMine() || !cloudSignedIn()) return;
    try {
      // "Off" is asked again each time: it may have been switched on from another device.
      if (!s.data || !s.data.enabled) { var data = await sheetsCall('GET', '/sheets'); if (!data) return; s.data = data; }
      if (s.data.enabled) await sheetsCall('POST', '/sheets/send', {});
    } catch (e) { if (e.status === 409) s.data = null; }   // switched off elsewhere; the screen shows errors
  }, 15000);
}
```

Also in `sheetsDraw`, show this card first when an address is saved and sync is off, so turning sync back on (for example after Clear sheet) is one tap:

```js
  var paused = d.url && !d.enabled ? '<div class="card cm-form" style="margin-bottom:12px"><div>' + t('Sync is off. Your sheet is not updated.') + '</div><button class="btn-primary" style="width:100%"' + off + ' onclick="sheetsTurnOn()">' + t('Turn sync on') + '</button></div>' : '';
```

and add:

```js
function sheetsTurnOn() {
  return sheetsDo(function (s) {
    return sheetsThen(async function () {
      s.form = null;
      var data = await sheetsCall('PUT', '/sheets', { url: s.data.url, enabled: true });
      if (!data) return;
      var out = await sheetsCall('POST', '/sheets/send', { force: true });
      if (out) s.message = out.empty ? t('Sync is on. Nothing to send yet.') : t('Sync is on. Sheet updated.');
    });
  });
}
```

French: `Sync is off. Your sheet is not updated.`, `Turn sync on`, `Sync is on. Nothing to send yet.`, `Sync is on. Sheet updated.`

- [ ] **Step 4: Run** `node --test test_sheets_ui.mjs` and `node --test test_loadorder.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git add public/sheets-ui.js test_sheets_ui.mjs` with message `Debounce the sheet send and add Clear sheet`.

---

### Task 5: Edit a sale

**Files:**
- Modify: `public/chipsme.js`, `public/chipsme-ui.js`
- Test: `test_chipsme.mjs`

**Interfaces:**
- Produces: `CM.editedSale(old, fields, productProfit) -> row`.

- [ ] **Step 1: Write the failing test** in `test_chipsme.mjs`:

```js
test('an edited sale keeps its identity and its profit unless the product changes', () => {
  const old = e('sale', { offline_id: 's1', product_key: 'mini', quantity: 1, amount: 2000, paid: 500, unit_profit: 150 });
  const same = CM.editedSale(old, { product_key: 'mini', quantity: 2, amount: 4000, paid: 500 }, 200);
  assert.deepEqual([same.offline_id, same.quantity, same.unit_profit, same.paid], ['s1', 2, 150, 500]);
  assert.equal(CM.editedSale(old, { product_key: 'max' }, 250).unit_profit, 250);
  const imported = CM.editedSale({ ...old, import_id: 'imp' }, { amount: 3000, paid: 0 }, 200);
  assert.deepEqual([imported.import_id, imported.paid], ['imp', 3000]);
});
```

- [ ] **Step 2: Run** `node --test test_chipsme.mjs`. Expected: FAIL, `CM.editedSale is not a function`.

- [ ] **Step 3: Add to `public/chipsme.js`** before `buildImport`, and add `editedSale: editedSale` to the returned object:

```js
  /* An edited sale keeps its identity; an imported one stays imported and fully paid. */
  function editedSale(old, fields, productProfit) {
    var row = Object.assign({}, old, fields);
    if (row.product_key !== old.product_key) row.unit_profit = productProfit;
    if (old.import_id) row.paid = row.amount;
    return row;
  }
```

- [ ] **Step 4: Edit `public/chipsme-ui.js`.** Replace the "New sale" section (`CM_PAGES['chips-sale']` through `cmSaveSale`) with:

```js
// ── New or edited sale ──
var cmEditNext = '', cmEditing = null;
function cmEdit(id) { cmEditNext = id; nav('chips-sale', null); }
CM_PAGES['chips-sale'] = function () {
  var d = cmData();
  var old = cmEditing = d.entries.find(function (e) { return e.offline_id === cmEditNext && e.entry_type === 'sale'; }) || null;
  cmEditNext = '';
  var chosen = old ? old.contact_id : cmContactId;
  var people = d.contacts.slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
  document.getElementById('cm-sale').innerHTML = cmHead(old ? t('Edit sale') : t('New sale'), 'chips') + '<div class="card cm-form">'
    + '<label class="f-label" for="cm-who">' + t('Customer or seller') + '</label><select class="f-select" id="cm-who" onchange="document.getElementById(\'cm-newwrap\').style.display=this.value?\'none\':\'\'">'
    + '<option value="">' + t('New person…') + '</option>'
    + people.map(function (c) { return '<option translate="no" value="' + escHtml(c.contact_id) + '"' + (c.contact_id === chosen ? ' selected' : '') + '>' + c.name + '</option>'; }).join('') + '</select>'
    + '<div class="cm-form" id="cm-newwrap" style="' + (chosen ? 'display:none' : '') + '"><label class="f-label" for="cm-newname">' + t('Name') + '</label><input class="f-input" id="cm-newname" maxlength="100">'
    + '<label class="f-label" for="cm-newkind">' + t('Type') + '</label><select class="f-select" id="cm-newkind"><option value="customer">' + t('Customer') + '</option><option value="seller">' + t('Seller') + '</option></select></div>'
    + '<label class="f-label" for="cm-prod">' + t('Product') + '</label><select class="f-select" id="cm-prod" onchange="cmFillAmount()">'
    + d.products.map(function (p) { return '<option translate="no" value="' + escHtml(p.product_key) + '">' + p.name + '</option>'; }).join('') + '</select>'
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
  var q = CM.parseQty(cmVal('cm-packets'));
  document.getElementById('cm-amount').value = q > 0 ? CM.round(q * cmProduct(cmVal('cm-prod')).price) : '';
}
function cmSaveSale() {
  var old = cmEditing, imported = !!(old && old.import_id);
  var who = cmVal('cm-who'), newName = who ? '' : cmVal('cm-newname');
  var q = CM.parseQty(cmVal('cm-packets')), amount = CM.parseMoney(cmVal('cm-amount'));
  var paid = imported ? amount : cmVal('cm-paid') ? CM.parseMoney(cmVal('cm-paid')) : 0;
  if (!(q > 0)) return cmError(t('Enter the number of packets.'));
  if (!(amount > 0) || !(paid >= 0)) return cmError(t('Enter a valid amount.'));
  // A walk-in sale may stay without a person while nothing is owed on it.
  if (!who && !newName && !(old && !old.contact_id && paid >= amount)) return cmError(t('Enter a name.'));
  var key = cmVal('cm-prod'), product = cmProduct(key);
  var back = old && !imported && old.product_key === key ? old.quantity : 0;   // its packets return first
  if (!imported && q > CM.round(CM.stock(cmStore.rows('entries'), key) + back) && !confirm(t('This is more than your recorded stock. Save anyway?'))) return;
  if (!who && newName) {
    who = cmId('c');
    cmStore.put('contacts', { contact_id: who, name: escHtml(newName), kind: cmVal('cm-newkind'), phone: '', quarter: '' });
  }
  var fields = { product_key: key, quantity: q, amount: amount, paid: paid, contact_id: who,
    date: cmVal('cm-date') || (old ? old.date : today()) };
  if (old) { cmStore.put('entries', CM.editedSale(old, fields, product.unit_profit)); cmChanged(); }
  else cmSaveEntry(Object.assign({ entry_type: 'sale', unit_profit: product.unit_profit }, fields));
  toast(old ? t('Saved') : t('Sale saved'));
  cmEditing = null; cmContactId = '';
  nav('chips', null);
}
```

In `cmEntryList`, replace the delete button expression with:

```js
      + '<div style="text-align:right">' + (e.amount ? money(e.amount) : '') + '<br>'
      + (e.entry_type === 'sale' ? '<button class="text-link" style="margin-right:12px" onclick="cmEdit(\'' + escHtml(e.offline_id) + '\')">' + t('Edit') + '</button>' : '')
      + '<button class="text-link" onclick="cmDelete(\'' + escHtml(e.offline_id) + '\')">' + t('Delete') + '</button></div></div>';
```

- [ ] **Step 5: Run** `node --test test_chipsme.mjs`, `node --test test_loadorder.mjs`, `node --test test_commands.mjs`. Expected: PASS.
- [ ] **Step 6: Commit** `git add public/chipsme.js public/chipsme-ui.js test_chipsme.mjs` with message `Let a sale be edited`.

---

### Task 6: "Not set" figures and import checks

**Files:**
- Modify: `public/chipsme.js`, `public/chipsme-ui.js`, `public/money-ui.js`
- Test: `test_chipsme.mjs`

**Interfaces:**
- Produces: `CM.ready(products, entries) -> {cash, stock, all, product(key)}`; `CM.missingKeys(file) -> string[]`.

- [ ] **Step 1: Write the failing tests** in `test_chipsme.mjs`:

```js
test('cash and stock are unknown until their opening figures are entered, 0 included', () => {
  const products = [{ product_key: 'mini' }, { product_key: 'max' }];
  const some = [e('opening_stock', { product_key: 'mini', quantity: 0 }), e('restock', { product_key: 'max', quantity: 3 })];
  const r = CM.ready(products, some);
  assert.deepEqual([r.cash, r.stock, r.all, r.product('mini'), r.product('max')], [false, false, false, true, false]);
  const full = CM.ready(products, [...some, e('opening_stock', { product_key: 'max' }), e('opening_cash')]);
  assert.equal(full.all, true);
});
test('a flagged debt says so in its note', () => {
  const f = { version: 1, contacts: [{ key: 'a', name: 'A' }], sales: [], debts: [
    { contact_key: 'a', amount: 1, flagged: true, note: 'check' }, { contact_key: 'a', amount: 1, flagged: true },
    { contact_key: 'a', amount: 1, note: 'plain' }] };
  assert.deepEqual(plain(CM.buildImport(f, {}, 'i', (s) => s).entries.map((x) => x.note)), ['Flagged: check', 'Flagged', 'plain']);
});
test('missing person keys are listed once each', () => {
  const f = { contacts: [{ key: 'a' }], sales: [{ contact_key: 'b' }, { contact_key: 'a' }], debts: [{ contact_key: 'b' }, { contact_key: 'c' }] };
  assert.deepEqual(plain(CM.missingKeys(f)), ['b', 'c']);
  assert.deepEqual(plain(CM.missingKeys({})), []);
});
```

- [ ] **Step 2: Run** `node --test test_chipsme.mjs`. Expected: FAIL.

- [ ] **Step 3: Edit `public/chipsme.js`.** Add before `buildImport`, and add both to the returned object:

```js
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
  function missingKeys(file) {
    if (!file || !Array.isArray(file.contacts) || !Array.isArray(file.sales) || !Array.isArray(file.debts)) return [];
    var known = new Set(file.contacts.map(function (c) { return c && c.key; }));
    var used = file.sales.concat(file.debts).map(function (x) { return x && x.contact_key; });
    return Array.from(new Set(used.filter(function (k) { return !known.has(k); }))).map(String);
  }
```

In `buildImport`, replace the debts loop with:

```js
    file.debts.forEach(function (d) {
      var note = String(d.note || '').replace(/\u0000/g, '');
      if (d.flagged) note = note ? 'Flagged: ' + note : 'Flagged';
      add({ entry_type: 'opening_debt', amount: num(d.amount), contact_id: contactId(d.contact_key),
        date: day(d.date), note: escape(note.slice(0, 500)) });
    });
```

- [ ] **Step 4: Edit `public/chipsme-ui.js`.** In `CM_PAGES.chips`, add `var r = CM.ready(d.products, d.entries);` after `var p = …`, and replace the summary strip with:

```js
    + '<div class="summary-strip">' + cmCard(t('Capital'), r.all ? cmMoneyText(CM.capital(d.products, d.entries)) : t('Not set'), 's-card-balance')
    + cmCard(t('Cash'), r.cash ? cmMoneyText(CM.cash(d.entries)) : t('Not set'), 's-card-income')
    + cmCard(t('Money owed'), cmMoneyText(CM.totalOwed(d.entries)), 's-card-budget')
    + cmCard(t('Stock value'), r.stock ? money(CM.stockValue(d.products, d.entries)) : t('Not set'), 's-card-expense') + '</div>'
    + (r.all ? '' : '<div class="card" style="margin-bottom:12px">' + t('Enter opening cash and a count for every product to see Cash, Stock value and Capital.') + '</div>')
```

In `CM_PAGES['chips-stock']`, add `var r = CM.ready(d.products, d.entries);` and replace the chip text `cmQty(CM.stock(d.entries, p.product_key)) + ' ' + t('packets')` with:

```js
(r.product(p.product_key) ? cmQty(CM.stock(d.entries, p.product_key)) + ' ' + t('packets') : t('Not set'))
```

In `cmReadImport`, insert before the `CM.buildImport` check:

```js
      var missing = CM.missingKeys(file);
      if (missing.length) {
        cmImportFile = null;
        document.getElementById('cm-preview').innerHTML = '';
        return cmError(t('Missing people in this file: {keys}', { keys: missing.join(', ') }));
      }
```

In `cmPreview`, make the first rows:

```js
  box.innerHTML = '<div class="set-list"><div class="set-row">' + t('People') + '<span class="set-val">' + people.length + '</span></div>'
    + '<div class="set-row">' + t('Past sales') + '<span class="set-val">' + file.sales.length + '</span></div>'
```

- [ ] **Step 5: Edit `public/money-ui.js`.** In `CM_PAGES.money`, add after the net-worth summary strip line:

```js
    + (CM.ready(d.products, d.entries).all ? '' : '<div class="card" style="margin-bottom:12px">' + t('ChipsMe figures need opening cash and stock counts. Enter them in ChipsMe.') + '</div>')
```

- [ ] **Step 6: Run** `node --test test_chipsme.mjs`, `node --test test_money.mjs`, `node --test test_loadorder.mjs`. Expected: PASS.
- [ ] **Step 7: Commit** `git add public/chipsme.js public/chipsme-ui.js public/money-ui.js test_chipsme.mjs` with message `Show unknown opening figures as Not set and check import files`.

---

### Task 7: Translations, cache, README, verification

**Files:**
- Modify: `public/i18n.js`, `public/service-worker.js`, `README.md`

- [ ] **Step 1: Translations.** In `public/i18n.js` (French block) delete the entries for `Connected. Your tabs were found.`, `Only ChipsMe sales and payments are sent. …`, `Records waiting`, `Send records dated from`, `{n} records sent.`, `Missing tab: {tab}`, `Unexpected header in …`, `Row {row} in {tab} is not empty. …`. Add each of these that is not already present (`Edit` and `Not set` exist):

```js
    'Edit sale': 'Modifier la vente',
    'People': 'Personnes',
    'Missing people in this file: {keys}': 'Personnes manquantes dans ce fichier : {keys}',
    'Enter opening cash and a count for every product to see Cash, Stock value and Capital.': 'Saisissez la caisse de départ et le stock compté de chaque produit pour voir la caisse, la valeur du stock et le capital.',
    'ChipsMe figures need opening cash and stock counts. Enter them in ChipsMe.': 'Les chiffres ChipsMe exigent la caisse de départ et les stocks comptés. Saisissez-les dans ChipsMe.',
    'Tab {tab} already exists and was not created by SpendWise. Rename your tab.': 'L’onglet {tab} existe déjà et n’a pas été créé par SpendWise. Renommez votre onglet.',
    'Sheet': 'Feuille',
    'Changes waiting': 'Modifications en attente',
    'Up to date': 'À jour',
    'Clear sheet': 'Vider la feuille',
    'Empty the SW tabs in your sheet? Sync will be switched off. Nothing in the app is deleted.': 'Vider les onglets SW de votre feuille ? La synchronisation sera désactivée. Rien n’est supprimé dans l’application.',
    'Sheet cleared. Sync is off.': 'Feuille vidée. La synchronisation est désactivée.',
    'Sheet updated.': 'Feuille mise à jour.',
    'Nothing to send yet.': 'Rien à envoyer pour le moment.',
    'Connected. The website can write its tabs.': 'Connecté. Le site peut écrire ses onglets.',
    'The website rewrites the tabs that start with SW. Do not type in them.': 'Le site réécrit les onglets qui commencent par SW. N’y saisissez rien.',
```

- [ ] **Step 2: Cache.** In `public/service-worker.js` change `spendwise-v7` to `spendwise-v8`.

- [ ] **Step 3: README.** Replace the "Google Sheets" feature bullet with:

```markdown
- Google Sheets: the website rewrites its own `SW ` tabs (sales, credit,
  customers, stock and money, monthly, overview) after each change, and can
  clear them. Other tabs are never touched. Nothing is read from the sheet.
```

Add `sheet_tables.py         Builds the tables written to the sheet` to the file list, replace the `sheets-script.gs` line with `public/sheets-script.gs  Apps Script that writes the website's tabs`, add `node --test test_sheets_ui.mjs` to the test commands, and replace the "Connecting a Google Sheet" text with:

```markdown
In the app: Money settings, Google Sheets. Copy the script, open your Google
Sheet, choose Extensions, Apps Script, replace everything with the script and
save. Choose Deploy, New deployment, Web app; execute as yourself, access for
anyone. Paste the web app address into the app, save, test the connection, turn
sync on and tap Send now. Keep the address and the script private. Do not type
in the `SW ` tabs: they are rewritten. Try it on a test sheet first.
```

- [ ] **Step 4: Run every check.** `.venv/Scripts/python -m pytest -q` (timeout 10 minutes); each of `node --test test_i18n.mjs`, `test_loadorder.mjs`, `test_prefsync.mjs`, `test_chipsme.mjs`, `test_chipsme_store.mjs`, `test_money.mjs`, `test_commands.mjs`, `test_sheets_script.mjs`, `test_sheets_ui.mjs`, `test_install.mjs`; and `.venv/Scripts/python tools/i18n_extract.py`. Expected: all PASS, `0 missing`.

- [ ] **Step 5: Check in the browser** on a local server with outbound requests blocked (`HTTPS_PROXY=http://127.0.0.1:9`), using a made-up local test account: ChipsMe shows `Not set`; add a sale, edit it, delete it; set cash and counts; the import preview shows people and refuses a made-up file with a missing key; the Google Sheets screen shows Clear sheet, asks for confirmation, and reports that the script could not be reached; French and phone width; no console errors. Stop the server (see the Windows note: kill the `uvicorn` Python processes).

- [ ] **Step 6: Commit** `git add public/i18n.js public/service-worker.js README.md` with message `Translate and document the sheet mirror`.

---

## After the tasks

1. One independent review of `git diff main...feature/sheet-mirror` (`agent-skills:code-reviewer`), fix real findings, rerun Task 7 Step 4.
2. Push the branch for a Vercel preview. The preview uses the live database, so the owner connects a **test** sheet only. Production keeps the old script behavior until release; the new script rejects its requests and writes nothing.
3. Give the owner the deploy steps and the six tests from their request.
4. When the owner sends `chipsme-import.json`: run the app's validator and report people, sales, debts, total owed and missing keys, then wait for their OK. Import happens in the website, by the owner, after release; an earlier import is removed first.
5. Release to `main` only on the owner's explicit OK, with a rollback note.
