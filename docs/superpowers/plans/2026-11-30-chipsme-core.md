# ChipsMe Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add ChipsMe business tracking to SpendWise: sales, payments, debts, stock, losses, overview, and a one-time spreadsheet history import.

**Architecture:** The server stores three tables (`products`, `contacts`, `ledger_entries`) and does no business math. `public/chipsme.js` computes every total from records, `public/chipsme-store.js` keeps a per-account local copy and syncs it, `public/chipsme-ui.js` renders the screens. `public/index.html` only gets page containers, entry points and small hooks.

**Tech Stack:** FastAPI + SQLAlchemy Core, vanilla JS, `node --test`, pytest, Python + openpyxl (local import tool only).

**Spec:** `docs/superpowers/specs/2026-11-30-chipsme-core-design.md`

## Global Constraints

- Branch `feat/chipsme-core`. Never push to `main` without the owner's explicit OK (Task 10).
- The repository is PUBLIC: no spreadsheet, import file, customer name or real debt figure in any commit, including tests.
- Default price 2000 per packet; default unit profit Mini 200, Max 250, Peanut 200, Mata chips 0; low-stock level 20.
- `entry_type` is one of: sale, payment, restock, loss, expense, capital_in, opening_stock, opening_cash, opening_debt. `entity` is `chipsme`. `kind` is `customer` or `seller`.
- Amounts and quantities: `DOUBLE PRECISION`, finite, not negative. Upserts capped at 5000 rows. A tombstoned row is never revived.
- Free text is stored HTML-escaped (`escHtml`); inputs show `unescHtml` values.
- Every user-visible string goes through `t()` or static markup with a French entry in `public/i18n.js`. User-entered text carries `translate="no"`.
- Error boxes with class `ag-error` are shown with `style.display = 'block'`.
- Local storage and the delete queue are separate per account; sync never mixes accounts.
- ChipsMe records never change personal `expenses`.
- Python: `.venv/Scripts/python`. Tests: `.venv/Scripts/python -m pytest -q`; each `.mjs` file by name (`node --test test_chipsme.mjs`); `.venv/Scripts/python tools/i18n_extract.py` must report `0 missing`.
- Commit messages end with a `Co-Authored-By:` trailer naming the model that wrote the code.

## Shared data shapes (JavaScript and API)

```js
product = { product_key, name, price, unit_profit, low_stock }
contact = { contact_id, name, kind, phone, quarter }
entry   = { offline_id, entity: 'chipsme', entry_type, product_key, quantity, amount,
            paid, unit_profit, contact_id, note, date, import_id }   // date 'YYYY-MM-DD' or ''
```
API rows additionally carry `deleted` (boolean) and `updated_at`.

---

### Task 1: Backend tables and routes

**Files:**
- Modify: `app.py` (append to `SCHEMA`; new section before "Receipt scanner")
- Test: `test_app.py`

**Interfaces:**
- Consumes: `User`, `engine`, `text`, `now()`.
- Produces: `GET/PUT /api/products`, `GET/PUT /api/contacts`, `DELETE /api/contacts/{contact_id}`, `GET/PUT /api/ledger`, `DELETE /api/ledger/{offline_id}`. PUT body is a JSON list; PUT returns `{"saved": n}`; GET returns rows with `deleted`; DELETE returns 404 for unknown id.

- [ ] **Step 1: Write failing tests** — append to `test_app.py`:

```python
# ── ChipsMe ──────────────────────────────────────────────────────────────────

CONTACT = {"contact_id": "c1", "name": "Buyer One", "kind": "seller"}
SALE = {"offline_id": "s1", "entry_type": "sale", "product_key": "mini", "quantity": 4.8,
        "amount": 9600, "paid": 1000, "unit_profit": 200, "contact_id": "c1", "date": "2026-11-30"}
PRODUCT = {"product_key": "mini", "name": "Mini", "price": 2000, "unit_profit": 200, "low_stock": 20}


@pytest.mark.parametrize("path,row,key", [
    ("/api/contacts", CONTACT, "contact_id"),
    ("/api/ledger", SALE, "offline_id"),
])
def test_chips_upsert_delete_and_tombstone(token, path, row, key):
    h = auth(token)
    assert client.put(path, headers=h, json=[row]).json() == {"saved": 1}
    assert client.get(path, headers=h).json()[0]["deleted"] is False
    assert client.delete(f"{path}/{row[key]}", headers=h).status_code == 200
    client.put(path, headers=h, json=[row])  # stale re-upload
    rows = client.get(path, headers=h).json()
    assert len(rows) == 1 and rows[0]["deleted"] is True
    assert client.delete(f"{path}/missing", headers=h).status_code == 404


def test_chips_products_and_values_roundtrip(token):
    h = auth(token)
    client.put("/api/products", headers=h, json=[PRODUCT])
    client.put("/api/products", headers=h, json=[{**PRODUCT, "price": 2500}])
    assert [p["price"] for p in client.get("/api/products", headers=h).json()] == [2500]
    client.put("/api/ledger", headers=h, json=[SALE])
    row = client.get("/api/ledger", headers=h).json()[0]
    assert row["quantity"] == 4.8 and row["paid"] == 1000 and row["entity"] == "chipsme"


def test_chips_rows_are_private(token):
    client.put("/api/ledger", headers=auth(token), json=[SALE])
    other = signup().json()["token"]
    assert client.get("/api/ledger", headers=auth(other)).json() == []
    assert client.delete("/api/ledger/s1", headers=auth(other)).status_code == 404


@pytest.mark.parametrize("path,row", [
    ("/api/ledger", {**SALE, "entry_type": "gift"}),
    ("/api/ledger", {**SALE, "entity": "other"}),
    ("/api/ledger", {**SALE, "quantity": -1}),
    ("/api/ledger", {**SALE, "amount": "NaN"}),
    ("/api/contacts", {**CONTACT, "kind": "boss"}),
    ("/api/contacts", {**CONTACT, "name": ""}),
    ("/api/products", {**PRODUCT, "price": -5}),
])
def test_chips_validation(token, path, row):
    assert client.put(path, headers=auth(token), json=[row]).status_code == 422
```

Add to the protected-routes parametrize list: `("get", "/api/ledger"), ("put", "/api/ledger"), ("delete", "/api/ledger/1"), ("get", "/api/contacts"), ("put", "/api/contacts"), ("delete", "/api/contacts/1"), ("get", "/api/products"), ("put", "/api/products"),`

- [ ] **Step 2:** Run `.venv/Scripts/python -m pytest -q -k "chips or protected"` — expected FAIL (404/405).

- [ ] **Step 3: Implement.** Append to `SCHEMA`:

```python
    """CREATE TABLE IF NOT EXISTS products (
        user_id TEXT NOT NULL, product_key TEXT NOT NULL, name TEXT,
        price DOUBLE PRECISION, unit_profit DOUBLE PRECISION, low_stock DOUBLE PRECISION,
        deleted INTEGER DEFAULT 0, updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, product_key))""",
    """CREATE TABLE IF NOT EXISTS contacts (
        user_id TEXT NOT NULL, contact_id TEXT NOT NULL, name TEXT, kind TEXT, phone TEXT,
        quarter TEXT, deleted INTEGER DEFAULT 0, updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, contact_id))""",
    """CREATE TABLE IF NOT EXISTS ledger_entries (
        user_id TEXT NOT NULL, offline_id TEXT NOT NULL, entity TEXT, entry_type TEXT,
        product_key TEXT, quantity DOUBLE PRECISION, amount DOUBLE PRECISION,
        paid DOUBLE PRECISION, unit_profit DOUBLE PRECISION, contact_id TEXT, note TEXT,
        date TEXT, import_id TEXT, deleted INTEGER DEFAULT 0, updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, offline_id))""",
```

Add the section:

```python
# ── ChipsMe business records (storage only; the app computes every total) ────

Num = Annotated[float, Field(ge=0, allow_inf_nan=False)]
Key = Annotated[str, Field(min_length=1, max_length=64)]


class ProductIn(BaseModel):
    product_key: Key
    name: str = Field(min_length=1, max_length=200)
    price: Num = 2000
    unit_profit: Num = 0
    low_stock: Num = 20


class ContactIn(BaseModel):
    contact_id: Key
    name: str = Field(min_length=1, max_length=1000)
    kind: Literal["customer", "seller"] = "customer"
    phone: str = Field("", max_length=64)
    quarter: str = Field("", max_length=1000)


class EntryIn(BaseModel):
    offline_id: Key
    entity: Literal["chipsme"] = "chipsme"
    entry_type: Literal["sale", "payment", "restock", "loss", "expense", "capital_in",
                        "opening_stock", "opening_cash", "opening_debt"]
    product_key: str = Field("", max_length=64)
    quantity: Num = 0
    amount: Num = 0
    paid: Num = 0
    unit_profit: Num = 0
    contact_id: str = Field("", max_length=64)
    note: str = Field("", max_length=5000)
    date: str = Field("", max_length=32)
    import_id: str = Field("", max_length=64)


def chips_routes(path: str, table: str, key: str, model: type[BaseModel], deletable: bool):
    """List / bulk upsert / tombstone for one table. Table and column names are
    constants from this file, never from the request."""
    cols = list(model.model_fields)
    upsert = text(
        f"INSERT INTO {table} (user_id, {', '.join(cols)}, deleted, updated_at) "
        f"VALUES (:user_id, {', '.join(':' + c for c in cols)}, 0, :updated_at) "
        f"ON CONFLICT (user_id, {key}) DO UPDATE SET "
        + ", ".join(f"{c} = excluded.{c}" for c in cols if c != key)
        + f", updated_at = excluded.updated_at WHERE {table}.deleted = 0"
    )

    def list_rows(user: User):
        with engine.connect() as conn:
            rows = conn.execute(
                text(f"SELECT {', '.join(cols)}, deleted, updated_at FROM {table} WHERE user_id = :u"),
                {"u": user["id"]},
            ).mappings().all()
        return [{**r, "deleted": bool(r["deleted"])} for r in rows]

    def put_rows(items: Annotated[list[model], Body(max_length=5000)], user: User):
        if items:
            stamp = now()
            with engine.begin() as conn:
                conn.execute(upsert, [{**i.model_dump(), "user_id": user["id"], "updated_at": stamp}
                                      for i in items])
        return {"saved": len(items)}

    app.get(path, name=f"list_{table}")(list_rows)
    app.put(path, name=f"put_{table}")(put_rows)

    if deletable:
        def delete_row(row_id: str, user: User):
            with engine.begin() as conn:
                found = conn.execute(
                    text(f"UPDATE {table} SET deleted = 1, updated_at = :t "
                         f"WHERE user_id = :u AND {key} = :k"),
                    {"t": now(), "u": user["id"], "k": row_id},
                ).rowcount
            if not found:
                raise HTTPException(404, "Record not found")
            return {"deleted": row_id}

        app.delete(path + "/{row_id}", name=f"delete_{table}")(delete_row)


chips_routes("/api/products", "products", "product_key", ProductIn, deletable=False)
chips_routes("/api/contacts", "contacts", "contact_id", ContactIn, deletable=True)
chips_routes("/api/ledger", "ledger_entries", "offline_id", EntryIn, deletable=True)
```

- [ ] **Step 4:** Run `.venv/Scripts/python -m pytest -q` — all pass.
- [ ] **Step 5:** Commit `app.py test_app.py`: "Store ChipsMe products, contacts and ledger entries".

---

### Task 2: Calculations (`public/chipsme.js`)

**Files:** Create `public/chipsme.js`, `test_chipsme.mjs`.

**Interfaces — Produces** global `CM` with:
`DEFAULT_PRODUCTS`, `withDefaults(products) -> product[]`, `stock(entries, key)`, `balances(entries) -> {contact_id: owed}`, `cash(entries)`, `profit(entries, from, to) -> {profit, losses}`, `stockValue(products, entries)`, `totalOwed(entries)`, `capital(products, entries)`, `contactStats(entries, id) -> {packets, spent, balance}`, `lowStock(products, entries) -> [{product, qty}]`. All money/quantity results rounded to 2 decimals. Callers pass only non-deleted rows.

- [ ] **Step 1: Failing test** `test_chipsme.mjs`:

```js
// Run with: node --test test_chipsme.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = {}; vm.createContext(ctx);
vm.runInContext(readFileSync(new URL('./public/chipsme.js', import.meta.url), 'utf8'), ctx);
const CM = ctx.CM;
const plain = (x) => JSON.parse(JSON.stringify(x));
const e = (entry_type, o = {}) => ({ entry_type, product_key: '', quantity: 0, amount: 0, paid: 0,
  unit_profit: 0, contact_id: '', date: '2026-11-10', import_id: '', ...o });

const rows = [
  e('opening_stock', { product_key: 'mini', quantity: 100 }),
  e('opening_cash', { amount: 5000 }),
  e('restock', { product_key: 'mini', quantity: 10 }),
  e('sale', { product_key: 'mini', quantity: 4.8, amount: 9600, paid: 1000, unit_profit: 200, contact_id: 'a' }),
  e('payment', { amount: 3000, contact_id: 'a' }),
  e('loss', { product_key: 'mini', quantity: 1, amount: 2000 }),
  e('expense', { amount: 500 }),
  e('capital_in', { amount: 700 }),
  e('opening_debt', { amount: 800, contact_id: 'b' }),
  e('payment', { amount: 1000, contact_id: 'b' }),
  e('sale', { product_key: 'mini', quantity: 10, amount: 20000, paid: 20000, unit_profit: 150,
              contact_id: 'a', date: '2025-03-03', import_id: 'imp-1' }),
];

test('stock ignores imported sales', () => assert.equal(CM.stock(rows, 'mini'), 104.2));
test('balances: partial payment, opening debt, credit', () =>
  assert.deepEqual(plain(CM.balances(rows)), { a: 5600, b: -200 }));
test('cash ignores imported sales', () => assert.equal(CM.cash(rows), 5000 + 700 + 3000 + 1000 + 1000 - 500));
test('profit by period includes imported sales and subtracts losses', () => {
  assert.deepEqual(plain(CM.profit(rows, '2026-11-01', '2026-11-30')), { profit: 960 - 2000, losses: 2000 });
  assert.deepEqual(plain(CM.profit(rows, '2025-03-01', '2025-03-31')), { profit: 1500, losses: 0 });
});
test('stock value, owed and capital', () => {
  const products = CM.withDefaults([]);
  assert.equal(CM.stockValue(products, rows), 208400);
  assert.equal(CM.totalOwed(rows), 5400);
  assert.equal(CM.capital(products, rows), 208400 + 10200 + 5400);
});
test('negative stock adds no value', () =>
  assert.equal(CM.stockValue(CM.withDefaults([]), [e('loss', { product_key: 'max', quantity: 3 })]), 0));
test('contact stats include imported purchases', () =>
  assert.deepEqual(plain(CM.contactStats(rows, 'a')), { packets: 14.8, spent: 29600, balance: 5600 }));
test('defaults fill missing products and keep edits', () => {
  const p = CM.withDefaults([{ product_key: 'mini', name: 'Mini', price: 2500, unit_profit: 200, low_stock: 5 }]);
  assert.deepEqual(plain(p.map(x => [x.product_key, x.price])),
    [['mini', 2500], ['max', 2000], ['peanut', 2000], ['mata', 2000]]);
});
test('low stock only for products that have stock records', () => {
  const low = CM.lowStock(CM.withDefaults([]), [e('opening_stock', { product_key: 'max', quantity: 20 })]);
  assert.deepEqual(plain(low.map(x => [x.product.product_key, x.qty])), [['max', 20]]);
});
```

- [ ] **Step 2:** `node --test test_chipsme.mjs` — FAIL (file missing).

- [ ] **Step 3: Create `public/chipsme.js`:**

```js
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

  function withDefaults(products) {
    var mine = {};
    products.forEach(function (p) { mine[p.product_key] = p; });
    var out = DEFAULT_PRODUCTS.map(function (d) { return mine[d.product_key] || Object.assign({}, d); });
    products.forEach(function (p) {
      if (!DEFAULT_PRODUCTS.some(function (d) { return d.product_key === p.product_key; })) out.push(p);
    });
    return out;
  }
  function stock(entries, key) {
    return sum(entries, function (e) {
      if (e.product_key !== key) return 0;
      if (e.entry_type === 'opening_stock' || e.entry_type === 'restock') return e.quantity;
      if ((e.entry_type === 'sale' && live(e)) || e.entry_type === 'loss') return -e.quantity;
      return 0;
    });
  }
  function owedChange(e) {
    if (e.entry_type === 'sale' && live(e)) return e.amount - e.paid;
    if (e.entry_type === 'opening_debt') return e.amount;
    if (e.entry_type === 'payment') return -e.amount;
    return 0;
  }
  function balances(entries) {
    var out = {};
    entries.forEach(function (e) {
      if (!e.contact_id) return;
      var d = owedChange(e);
      if (d || e.contact_id in out) out[e.contact_id] = round((out[e.contact_id] || 0) + d);
    });
    return out;
  }
  function totalOwed(entries) { return sum(entries, owedChange); }
  function cash(entries) {
    return sum(entries, function (e) {
      if (e.entry_type === 'opening_cash' || e.entry_type === 'capital_in' || e.entry_type === 'payment') return e.amount;
      if (e.entry_type === 'sale' && live(e)) return e.paid;
      if (e.entry_type === 'expense') return -e.amount;
      return 0;
    });
  }
  function profit(entries, from, to) {
    var period = entries.filter(function (e) { return e.date >= from && e.date <= to; });
    var losses = sum(period, function (e) { return e.entry_type === 'loss' ? e.amount : 0; });
    var gain = sum(period, function (e) { return e.entry_type === 'sale' ? e.quantity * e.unit_profit : 0; });
    return { profit: round(gain - losses), losses: losses };
  }
  function stockValue(products, entries) {
    return sum(products, function (p) { return Math.max(stock(entries, p.product_key), 0) * p.price; });
  }
  function capital(products, entries) {
    return round(stockValue(products, entries) + cash(entries) + totalOwed(entries));
  }
  function contactStats(entries, id) {
    var mine = entries.filter(function (e) { return e.contact_id === id; });
    var sales = mine.filter(function (e) { return e.entry_type === 'sale'; });
    return { packets: sum(sales, function (e) { return e.quantity; }),
             spent: sum(sales, function (e) { return e.amount; }),
             balance: totalOwed(mine) };
  }
  function lowStock(products, entries) {
    return products.filter(function (p) {
      return entries.some(function (e) {
        return e.product_key === p.product_key && (e.entry_type === 'opening_stock' || e.entry_type === 'restock');
      });
    }).map(function (p) { return { product: p, qty: stock(entries, p.product_key) }; })
      .filter(function (x) { return x.qty <= x.product.low_stock; });
  }
  return { DEFAULT_PRODUCTS: DEFAULT_PRODUCTS, round: round, withDefaults: withDefaults, stock: stock,
           balances: balances, totalOwed: totalOwed, cash: cash, profit: profit, stockValue: stockValue,
           capital: capital, contactStats: contactStats, lowStock: lowStock };
})();
```

- [ ] **Step 4:** `node --test test_chipsme.mjs` — all pass.
- [ ] **Step 5:** Commit: "Add ChipsMe calculations".

---

### Task 3: Local store and sync (`public/chipsme-store.js`)

**Files:** Create `public/chipsme-store.js`, `test_chipsme_store.mjs`.

**Interfaces — Consumes:** Task 1 routes. **Produces** global `createChipsStore({storage, api, account, signedIn})` returning:
- `rows(kind)` — kind in `'products'|'contacts'|'entries'`; array of local rows for the current account.
- `put(kind, rowOrArray)` — insert/replace by id and mark pending.
- `remove(kind, idOrArray)` — contacts and entries only; removes locally and queues the delete.
- `sync() -> Promise<boolean>`.
`account()` returns the lowercased email or `''` for guest; `api(method, path, body)` throws errors with `.status`.

- [ ] **Step 1: Failing test** `test_chipsme_store.mjs`:

```js
// Run with: node --test test_chipsme_store.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('./public/chipsme-store.js', import.meta.url), 'utf8');
function mem() { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)) }; }
function server() {
  const db = {}; const calls = [];
  const ids = { products: 'product_key', contacts: 'contact_id', ledger: 'offline_id' };
  return { db, calls, offline: false, hold: null,
    async api(user, method, path, body) {
      if (this.offline) throw new Error('offline');
      calls.push([user, method, path]);
      if (this.hold) await this.hold;
      const [, table, id] = path.split('/');
      const t = (db[user + table] ||= new Map());
      if (method === 'GET') return [...t.values()].map(r => ({ ...r }));
      if (method === 'PUT') { for (const r of body) { const old = t.get(r[ids[table]]); if (!old?.deleted) t.set(r[ids[table]], { ...r, deleted: false }); } return {}; }
      const row = t.get(decodeURIComponent(id));
      if (!row) throw Object.assign(new Error('nf'), { status: 404 });
      row.deleted = true; return {};
    } };
}
function device(srv, storage = mem()) {
  const ctx = {}; vm.createContext(ctx); vm.runInContext(src, ctx);
  const d = { user: 'a@x.com', signed: true };
  d.store = ctx.createChipsStore({ storage, account: () => d.user, signedIn: () => d.signed && !!d.user,
    api: (m, p, b) => srv.api(d.user, m, p, b === undefined ? b : JSON.parse(JSON.stringify(b))) });
  return d;
}
const sale = id => ({ offline_id: id, entry_type: 'sale', amount: 1 });
const ids = d => d.store.rows('entries').map(r => r.offline_id).sort();

test('offline create syncs later and reaches a second device', async () => {
  const srv = server(), a = device(srv), b = device(srv);
  srv.offline = true; a.store.put('entries', sale('1'));
  assert.equal(await a.store.sync(), false); assert.deepEqual(ids(a), ['1']);
  srv.offline = false; await a.store.sync(); await b.store.sync();
  assert.deepEqual(ids(b), ['1']);
});
test('offline delete wins and propagates', async () => {
  const srv = server(), a = device(srv), b = device(srv);
  a.store.put('entries', [sale('1'), sale('2')]); await a.store.sync(); await b.store.sync();
  srv.offline = true; a.store.remove('entries', '1');
  srv.offline = false; await a.store.sync(); await b.store.sync();
  assert.deepEqual(ids(a), ['2']); assert.deepEqual(ids(b), ['2']);
});
test('delete of a never-synced row is dropped cleanly', async () => {
  const srv = server(), a = device(srv);
  a.store.put('entries', sale('1')); a.store.remove('entries', '1');
  assert.equal(await a.store.sync(), true); assert.deepEqual(ids(a), []);
});
test('unsynced local edit is not overwritten by the older server copy', async () => {
  const srv = server(), a = device(srv);
  a.store.put('contacts', { contact_id: 'c', name: 'old' }); await a.store.sync();
  let release; srv.hold = new Promise(r => (release = r));
  const running = a.store.sync();
  a.store.put('contacts', { contact_id: 'c', name: 'new' });
  release(); srv.hold = null; await running;
  assert.equal(a.store.rows('contacts')[0].name, 'new');
  await a.store.sync(); assert.equal(srv.db['a@x.comcontacts'].get('c').name, 'new');
});
test('accounts and guest never share data, even mid-sync', async () => {
  const srv = server(), a = device(srv);
  a.store.put('entries', sale('1')); await a.store.sync(); a.store.put('entries', sale('2'));
  let release; srv.hold = new Promise(r => (release = r));
  const running = a.store.sync();
  a.user = 'b@x.com';
  assert.deepEqual(ids(a), []);
  release(); srv.hold = null; assert.equal(await running, false);
  assert.deepEqual(ids(a), []);
  assert.ok(!srv.calls.some(c => c[0] === 'b@x.com'));
  a.user = ''; assert.equal(await a.store.sync(), false); assert.deepEqual(ids(a), []);
  a.user = 'a@x.com'; assert.deepEqual(ids(a), ['1', '2']);
});
test('more than 1000 rows upload in chunks', async () => {
  const srv = server(), a = device(srv);
  a.store.put('entries', Array.from({ length: 2500 }, (_, i) => sale('r' + i)));
  await a.store.sync();
  assert.equal(srv.calls.filter(c => c[1] === 'PUT').length, 3);
});
```

- [ ] **Step 2:** run it — FAIL.

- [ ] **Step 3: Create `public/chipsme-store.js`:**

```js
/* ChipsMe local store: one JSON blob per account, read from storage on every
 * call, so switching accounts can never leave another account's rows in memory.
 * Sync: queued deletes, then pending rows, then pull; local pending rows win. */
function createChipsStore(opts) {
  var KINDS = {
    products: { id: 'product_key', path: '/products' },
    contacts: { id: 'contact_id',  path: '/contacts' },
    entries:  { id: 'offline_id',  path: '/ledger' }
  };
  var running = {};

  function keyFor(acct) { return 'sw_cm_' + (acct || 'guest'); }
  function load(acct) {
    var s = null;
    try { s = JSON.parse(opts.storage.getItem(keyFor(acct))); } catch (e) {}
    s = s || {};
    s.pending = s.pending || {}; s.deletes = s.deletes || {};
    Object.keys(KINDS).forEach(function (k) {
      s[k] = s[k] || []; s.pending[k] = s.pending[k] || {}; s.deletes[k] = s.deletes[k] || [];
    });
    return s;
  }
  function write(acct, s) { opts.storage.setItem(keyFor(acct), JSON.stringify(s)); }
  var stamp = 0;

  function put(kind, rows) {
    var acct = opts.account(), s = load(acct), id = KINDS[kind].id;
    var byId = new Map(s[kind].map(function (r) { return [r[id], r]; }));
    [].concat(rows).forEach(function (r) {
      byId.set(r[id], Object.assign({}, r));
      s.pending[kind][r[id]] = Date.now() + '-' + (++stamp);   // changes on every edit
    });
    s[kind] = Array.from(byId.values());
    write(acct, s);
  }
  function remove(kind, ids) {
    var acct = opts.account(), s = load(acct), id = KINDS[kind].id;
    var gone = new Set([].concat(ids));
    s[kind] = s[kind].filter(function (r) { return !gone.has(r[id]); });
    gone.forEach(function (x) {
      delete s.pending[kind][x];
      if (acct && s.deletes[kind].indexOf(x) < 0) s.deletes[kind].push(x);
    });
    write(acct, s);
  }

  async function syncOnce(acct) {
    var switched = function () { return opts.account() !== acct || !opts.signedIn(); };
    for (var kind in KINDS) {
      var info = KINDS[kind], id = info.id;
      for (var x of load(acct).deletes[kind]) {
        if (switched()) return false;
        try { await opts.api('DELETE', info.path + '/' + encodeURIComponent(x)); }
        catch (e) { if (e.status !== 404) throw e; }
        var s1 = load(acct);
        s1.deletes[kind] = s1.deletes[kind].filter(function (y) { return y !== x; });
        write(acct, s1);
      }
      var s2 = load(acct), sent = Object.assign({}, s2.pending[kind]);
      var out = s2[kind].filter(function (r) { return r[id] in sent; });
      for (var i = 0; i < out.length; i += 1000) {
        if (switched()) return false;
        var chunk = out.slice(i, i + 1000);
        await opts.api('PUT', info.path, chunk);
        var s3 = load(acct);
        chunk.forEach(function (r) {
          if (s3.pending[kind][r[id]] === sent[r[id]]) delete s3.pending[kind][r[id]];
        });
        write(acct, s3);
      }
      if (switched()) return false;
      var remote = await opts.api('GET', info.path);
      if (switched()) return false;
      var s4 = load(acct);
      var local = new Map(s4[kind].map(function (r) { return [r[id], r]; }));
      var queued = new Set(s4.deletes[kind]);
      remote.forEach(function (r) {
        if (r[id] in s4.pending[kind] || queued.has(r[id])) return;
        if (r.deleted) { local.delete(r[id]); return; }
        var copy = Object.assign({}, r); delete copy.deleted; delete copy.updated_at;
        local.set(r[id], copy);
      });
      s4[kind] = Array.from(local.values());
      write(acct, s4);
    }
    return true;
  }

  function sync() {
    var acct = opts.account();
    if (!acct || !opts.signedIn()) return Promise.resolve(false);
    if (!running[acct]) {
      running[acct] = syncOnce(acct).catch(function (e) {
        console.warn('[ChipsMe] Sync failed:', e.message); return false;
      }).finally(function () { delete running[acct]; });
    }
    return running[acct];
  }

  return { rows: function (kind) { return load(opts.account())[kind]; }, put: put, remove: remove, sync: sync };
}
```

- [ ] **Step 4:** run test — all pass.
- [ ] **Step 5:** Commit: "Add ChipsMe local store and sync".

---

### Task 4: Import tool (`tools/chipsme_import.py`)

**Files:** Create `tools/chipsme_import.py`, `test_chipsme_import.py`.

**Interfaces — Produces** import file:
```json
{"version": 1,
 "contacts": [{"key": "name-key", "name": "Name", "kind": "customer"}],
 "sales":  [{"contact_key": "", "product_key": "mini", "quantity": 1, "amount": 2000, "unit_profit": 200, "date": "2025-03-03"}],
 "debts":  [{"contact_key": "", "amount": 500, "date": "", "note": "", "flagged": false}],
 "skipped": 0, "total_owed": 500}
```
CLI: `python tools/chipsme_import.py <export.xlsx> <out.json> [--seller NAME ...]`. Requires `pip install openpyxl` (local only; do NOT add to requirements.txt). The script must refuse an output path inside the repository.

- [ ] **Step 1:** `.venv/Scripts/python -m pip install openpyxl`, then failing test `test_chipsme_import.py`:

```python
import datetime as dt
import pytest

openpyxl = pytest.importorskip("openpyxl")
from tools.chipsme_import import build, main  # noqa: E402


def workbook(tmp_path):
    wb = openpyxl.Workbook()
    s = wb.active
    s.title = "Backup Daily ChipsMe Record"
    for col, v in enumerate(["ID", "Buy Date", "NAME", "Product", "Packets", "UNIT", "QTY",
                             "FIX PRICE", "SELLER PROFITE", "SELLING PRICE", "ChipsMe Gain", "Status"], 1):
        s.cell(10, col, v)
    rows = [["N1", dt.datetime(2025, 3, 3), "Ana  ", "ChipsMe Mini", 2, 100, 50, 5000, 1000, 4000, 300, "Approve"],
            ["N2", dt.datetime(2025, 3, 4), "ana", "ChipsMe Max", 4, 100, 100, 10000, 2000, 8000, 1000, "Approve"],
            ["N3", dt.datetime(2025, 3, 5), None, None, None]]
    for r in rows:
        s.append(r)
    p = wb.create_sheet("Pending List")
    for col, v in enumerate(["Date", "Clients Names", "Item Price", "Money given", "Money Felt", "REMARK"], 1):
        p.cell(5, col, v)
    p.append(["", "Ben", 2000, 1500, 500, "Pending"])
    p.append([dt.datetime(2026, 1, 8), "Ana", 4000, 0, 4000, "Complete "])
    p.append([None, "Cleo", 1000, 1000, 0, "Complete"])
    path = tmp_path / "in.xlsx"
    wb.save(path)
    return path


def test_build(tmp_path):
    data = build(workbook(tmp_path), sellers=["BEN"])
    assert [(c["name"], c["kind"]) for c in data["contacts"]] == [("Ana", "customer"), ("Ben", "seller")]
    first = data["sales"][0]
    assert (first["quantity"], first["amount"], first["unit_profit"], first["date"], first["product_key"]) == \
        (2, 4000, 150, "2025-03-03", "mini")
    assert data["sales"][1]["product_key"] == "max" and data["sales"][1]["contact_key"] == first["contact_key"]
    assert [(d["amount"], d["flagged"], d["date"]) for d in data["debts"]] == \
        [(500, False, ""), (4000, True, "2026-01-08")]
    assert data["total_owed"] == 4500 and data["skipped"] == 0


def test_refuses_output_inside_repo(tmp_path):
    with pytest.raises(SystemExit):
        main([str(workbook(tmp_path)), "chipsme-import.json"])
```

- [ ] **Step 2:** run — FAIL.

- [ ] **Step 3: Create `tools/__init__.py` (empty) and `tools/chipsme_import.py`:**

```python
"""Turn the ChipsMe spreadsheet export into an import file for the app.

    python tools/chipsme_import.py export.xlsx C:/somewhere-outside-repo/import.json --seller "Name"

Needs openpyxl (local use only). The repository is public: keep both files out of it.
"""
import argparse
import datetime as dt
import json
from pathlib import Path

import openpyxl

REPO = Path(__file__).resolve().parent.parent


def clean(name) -> str:
    return " ".join(str(name or "").split())


def number(value) -> float:
    return float(value) if isinstance(value, (int, float)) else 0.0


def day(value) -> str:
    return value.date().isoformat() if isinstance(value, dt.datetime) else ""


def product(value) -> str:
    v = str(value or "").lower()
    return next((k for k in ("max", "peanut", "mata") if k in v), "mini")


def build(path, sellers=()) -> dict:
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    contacts: dict[str, dict] = {}
    seller_keys = {clean(s).casefold() for s in sellers}

    def contact(name: str) -> str:
        key = name.casefold()
        contacts.setdefault(key, {"key": key, "name": name,
                                  "kind": "seller" if key in seller_keys else "customer"})
        return key

    sales, debts, skipped = [], [], 0
    for row in wb["Backup Daily ChipsMe Record"].iter_rows(min_row=11, max_col=12, values_only=True):
        _, date, name, prod, packets, *_, due, gain, _status = row
        name = clean(name)
        if not name and not packets:
            continue
        if not name or number(packets) <= 0 or number(due) < 0:
            skipped += 1
            continue
        sales.append({"contact_key": contact(name), "product_key": product(prod),
                      "quantity": number(packets), "amount": number(due),
                      "unit_profit": round(max(number(gain), 0) / number(packets), 2), "date": day(date)})
    for row in wb["Pending List"].iter_rows(min_row=6, max_col=6, values_only=True):
        date, name, _price, _given, left, remark = row
        name = clean(name)
        if number(left) <= 0:
            continue
        if not name:
            name = "Unknown"
        remark = clean(remark)
        debts.append({"contact_key": contact(name), "amount": number(left), "date": day(date),
                      "note": remark, "flagged": remark.casefold() != "pending"})
    return {"version": 1, "contacts": list(contacts.values()), "sales": sales, "debts": debts,
            "skipped": skipped, "total_owed": round(sum(d["amount"] for d in debts), 2)}


def main(argv=None) -> None:
    p = argparse.ArgumentParser()
    p.add_argument("xlsx")
    p.add_argument("out")
    p.add_argument("--seller", action="append", default=[])
    args = p.parse_args(argv)
    out = Path(args.out).resolve()
    if out.is_relative_to(REPO):
        raise SystemExit("Refusing to write customer data inside the repository.")
    data = build(args.xlsx, args.seller)
    out.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    print(f"{len(data['sales'])} sales, {len(data['debts'])} open debts, {len(data['contacts'])} names, "
          f"{data['skipped']} rows skipped. Total owed: {data['total_owed']}")


if __name__ == "__main__":
    main()
```

- [ ] **Step 4:** `.venv/Scripts/python -m pytest -q` — all pass.
- [ ] **Step 5:** Commit: "Add ChipsMe spreadsheet import tool".

---

### Task 5: Screens shell, overview and new sale

**Files:** Create `public/chipsme-ui.js`. Modify `public/index.html`, `public/i18n.js`, `public/service-worker.js`, `tools/i18n_extract.py`.

**Interfaces — Consumes:** `CM`, `createChipsStore`; app globals `t, escHtml, unescHtml, money, nav, toast, today, prefsAccount, cloudSignedIn, api, translateDom`.
**Produces:** `cmStore`, `cmRender(pageId)`, `cmData()` -> `{products, contacts, entries}`, `cmId(prefix)`, `cmSaveEntry(fields)`, `cmSync()`, `cmOpen(pageId, contactId)`; page containers `p-chips`, `p-chips-sale`, `p-chips-contacts`, `p-chips-contact`, `p-chips-stock`, `p-chips-history`, `p-chips-import`.

- [ ] **Step 1: index.html**
  - After `<script src="i18n.js"></script>` add `<script src="chipsme.js"></script><script src="chipsme-store.js"></script>`; add `<script src="chipsme-ui.js"></script>` as the last script before `</body>`.
  - After the `p-language` page add seven containers, each `<div id="p-chips…" class="page"><div class="form-narrow" id="cm-…"></div></div>` with inner ids `cm-home, cm-sale, cm-contacts, cm-contact, cm-stock, cm-history, cm-import`.
  - `PINFO`: add `'chips': {title:'ChipsMe', sub:'Sales, debts and stock'}`, `'chips-sale': {title:'New sale', sub:'Record packets sold'}`, `'chips-contacts': {title:'Customers & sellers', sub:'Who owes what'}`, `'chips-contact': {title:'Person', sub:'Purchases and payments'}`, `'chips-stock': {title:'Stock', sub:'Packets on hand'}`, `'chips-history': {title:'History', sub:'All ChipsMe records'}`, `'chips-import': {title:'Import', sub:'Bring in your spreadsheet history'}`.
  - In `nav()`, before `translateDom();`: `if (id.indexOf('chips') === 0 && typeof cmRender === 'function') cmRender(id);`
  - Add all seven ids to `PROFILE_PAGES`.
  - Entry points: after the dashboard `.quick-row` add `<button class="set-row set-list" onclick="nav('chips',null)"><span class="set-ico ico-yellow"><i class="ti ti-package" aria-hidden="true"></i></span>ChipsMe<i class="ti ti-chevron-right" aria-hidden="true"></i></button>`; add the same button (without `set-list`) as the first row of the Profile "Your money" list; add `<a class="nav-item" onclick="nav('chips',this)"><div class="ni"><i class="ti ti-package" aria-hidden="true"></i></div>ChipsMe</a>` just before the sidebar "Account" section. Append `'chips'` to the `order` array in `nav()` at the position matching the sidebar order.
- [ ] **Step 2: Create `public/chipsme-ui.js`:**

```js
/* ChipsMe screens. Totals come from CM, data from cmStore. Stored free text is
 * already HTML-escaped; it is shown with translate="no". */
var cmStore = createChipsStore({ storage: localStorage, api: function (m, p, b) { return api(m, p, b); },
  account: function () { return prefsAccount(); }, signedIn: function () { return cloudSignedIn(); } });
var cmContactId = '';
var CM_PAGES = {};

function cmData() {
  return { products: CM.withDefaults(cmStore.rows('products')), contacts: cmStore.rows('contacts'),
           entries: cmStore.rows('entries') };
}
function cmId(prefix) { return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8); }
function cmNum(id) { var n = parseFloat(String(document.getElementById(id).value).replace(',', '.')); return isFinite(n) ? n : NaN; }
function cmVal(id) { return document.getElementById(id).value.trim(); }
function cmQty(n) { return String(CM.round(n)); }
function cmError(msg) { var e = document.querySelector('.page.active .ag-error'); e.textContent = msg; e.style.display = 'block'; }
function cmHead(title, back) {
  return '<div class="sub-head"><button class="sub-head-btn" onclick="nav(\'' + back + '\',null)" aria-label="Back"><i class="ti ti-arrow-left" aria-hidden="true"></i></button><div class="sub-head-title">' + title + '</div><span style="width:40px"></span></div>';
}
function cmSaveEntry(fields) {
  var row = Object.assign({ offline_id: cmId('e'), entity: 'chipsme', product_key: '', quantity: 0, amount: 0,
    paid: 0, unit_profit: 0, contact_id: '', note: '', date: today(), import_id: '' }, fields);
  cmStore.put('entries', row);
  cmSync();
  return row;
}
/* Re-render list pages after a sync; never redraw a form the user may be filling. */
function cmSync() {
  return cmStore.sync().then(function (ok) {
    var a = document.querySelector('.page.active');
    if (ok && a && ['p-chips', 'p-chips-contacts', 'p-chips-contact', 'p-chips-history'].indexOf(a.id) >= 0) {
      CM_PAGES[a.id.slice(2)](); translateDom(a);
    }
    return ok;
  });
}
function cmRender(page) { if (CM_PAGES[page]) { CM_PAGES[page](); cmSync(); } }
function cmOpen(page, contactId) { cmContactId = contactId || ''; nav(page, null); }

function cmCard(label, value, cls) {
  return '<div class="s-card ' + cls + '"><div><div class="s-label">' + label + '</div><div class="s-value">' + value + '</div></div></div>';
}
function cmSigned(n) { return (n < 0 ? '−' : '') + money(n); }

CM_PAGES.chips = function () {
  var d = cmData(), month = today().slice(0, 7);
  var p = CM.profit(d.entries, month + '-01', month + '-31');
  document.getElementById('cm-home').innerHTML =
    cmHead('ChipsMe', 'dashboard')
    + '<div class="summary-strip">' + cmCard(t('Capital'), cmSigned(CM.capital(d.products, d.entries)), 's-card-balance')
    + cmCard(t('Cash'), cmSigned(CM.cash(d.entries)), 's-card-income')
    + cmCard(t('Money owed'), cmSigned(CM.totalOwed(d.entries)), 's-card-budget')
    + cmCard(t('Stock value'), money(CM.stockValue(d.products, d.entries)), 's-card-expense') + '</div>'
    + '<div class="set-list"><div class="set-row">' + t('Profit this month') + '<span class="set-val">' + cmSigned(p.profit) + '</span></div>'
    + '<div class="set-row">' + t('Losses this month') + '<span class="set-val">' + money(p.losses) + '</span></div></div>'
    + '<div class="quick-row">'
    + '<button class="quick-btn primary" onclick="cmOpen(\'chips-sale\')"><i class="ti ti-plus"></i>' + t('New sale') + '</button>'
    + '<button class="quick-btn" onclick="cmOpen(\'chips-contacts\')"><i class="ti ti-cash"></i>' + t('Record payment') + '</button>'
    + '<button class="quick-btn" onclick="cmOpen(\'chips-stock\')"><i class="ti ti-package"></i>' + t('Restock') + '</button>'
    + '<button class="quick-btn" onclick="cmMoney(\'expense\')"><i class="ti ti-receipt"></i>' + t('Expense') + '</button></div>'
    + '<div class="set-list">'
    + cmRow('ti-users', t('Customers & sellers'), "cmOpen('chips-contacts')")
    + cmRow('ti-package', t('Stock'), "cmOpen('chips-stock')")
    + cmRow('ti-history', t('History'), "cmOpen('chips-history')")
    + cmRow('ti-cash', t('Money put in'), "cmMoney('capital_in')")
    + cmRow('ti-wallet', t('Set cash on hand'), "cmMoney('opening_cash')")
    + cmRow('ti-file-import', t('Import'), "cmOpen('chips-import')") + '</div>';
};
function cmRow(icon, label, action) {
  return '<button class="set-row" onclick="' + action + '"><span class="set-ico ico-blue"><i class="ti ' + icon + '"></i></span>' + label + '<i class="ti ti-chevron-right"></i></button>';
}
/* ponytail: native prompt for the three one-number actions; a form if the owner asks. */
function cmMoney(type) {
  var raw = prompt(t('Amount in FCFA'));
  if (raw === null) return;
  var n = parseFloat(raw.replace(/\s/g, '').replace(',', '.'));
  if (!isFinite(n) || n < 0 || (n === 0 && type !== 'opening_cash')) { toast(t('Enter a valid amount.'), '⚠️'); return; }
  if (type === 'opening_cash') {
    // "Set cash on hand" means the total now; store the difference from the other records.
    var others = CM.cash(cmStore.rows('entries').filter(function (e) { return e.entry_type !== 'opening_cash'; }));
    if (n - others < 0) { toast(t('Record an expense for missing cash instead.'), '⚠️'); return; }
    n = CM.round(n - others);
    cmReplaceOpening('opening_cash', '');
  }
  cmSaveEntry({ entry_type: type, amount: n });
  toast(t('Saved'));
  CM_PAGES.chips();
}
function cmReplaceOpening(type, productKey) {
  var old = cmStore.rows('entries').filter(function (e) { return e.entry_type === type && e.product_key === productKey; })
    .map(function (e) { return e.offline_id; });
  if (old.length) cmStore.remove('entries', old);
}

CM_PAGES['chips-sale'] = function () {
  var d = cmData();
  var people = d.contacts.slice().sort(function (a, b) { return a.name.localeCompare(b.name); });
  document.getElementById('cm-sale').innerHTML = cmHead(t('New sale'), 'chips') + '<div class="card">'
    + '<label class="f-label">' + t('Customer or seller') + '</label><select class="f-select" id="cm-who" onchange="document.getElementById(\'cm-newwrap\').style.display=this.value?\'none\':\'\'">'
    + '<option value="">' + t('New person…') + '</option>'
    + people.map(function (c) { return '<option translate="no" value="' + escHtml(c.contact_id) + '"' + (c.contact_id === cmContactId ? ' selected' : '') + '>' + c.name + '</option>'; }).join('') + '</select>'
    + '<div id="cm-newwrap" style="' + (cmContactId ? 'display:none' : '') + '"><label class="f-label">' + t('Name') + '</label><input class="f-input" id="cm-newname" maxlength="100">'
    + '<label class="f-label">' + t('Type') + '</label><select class="f-select" id="cm-newkind"><option value="customer">' + t('Customer') + '</option><option value="seller">' + t('Seller') + '</option></select></div>'
    + '<label class="f-label">' + t('Product') + '</label><select class="f-select" id="cm-prod" onchange="cmFillAmount()">'
    + d.products.map(function (p) { return '<option translate="no" value="' + escHtml(p.product_key) + '">' + p.name + '</option>'; }).join('') + '</select>'
    + '<label class="f-label">' + t('Packets') + '</label><input class="f-input" id="cm-packets" type="number" inputmode="decimal" min="0" step="0.1" oninput="cmFillAmount()">'
    + '<label class="f-label">' + t('Amount') + '</label><input class="f-input" id="cm-amount" type="number" inputmode="decimal" min="0">'
    + '<label class="f-label">' + t('Paid now') + '</label><input class="f-input" id="cm-paid" type="number" inputmode="decimal" min="0" placeholder="0">'
    + '<label class="f-label">' + t('Date') + '</label><input class="f-input" id="cm-date" type="date" value="' + today() + '">'
    + '<div class="ag-error"></div><button class="btn-primary" style="width:100%" onclick="cmSaveSale()">' + t('Save sale') + '</button></div>';
};
function cmProduct(key) { return cmData().products.find(function (p) { return p.product_key === key; }); }
function cmFillAmount() {
  var q = cmNum('cm-packets');
  document.getElementById('cm-amount').value = q > 0 ? CM.round(q * cmProduct(cmVal('cm-prod')).price) : '';
}
function cmSaveSale() {
  var who = cmVal('cm-who'), newName = who ? '' : cmVal('cm-newname');
  var q = cmNum('cm-packets'), amount = cmNum('cm-amount'), paid = cmVal('cm-paid') ? cmNum('cm-paid') : 0;
  if (!who && !newName) return cmError(t('Enter a name.'));
  if (!(q > 0)) return cmError(t('Enter the number of packets.'));
  if (!(amount > 0) || !(paid >= 0)) return cmError(t('Enter a valid amount.'));
  var key = cmVal('cm-prod'), product = cmProduct(key);
  if (q > CM.stock(cmStore.rows('entries'), key) && !confirm(t('This is more than your recorded stock. Save anyway?'))) return;
  if (!who) {
    who = cmId('c');
    cmStore.put('contacts', { contact_id: who, name: escHtml(newName), kind: cmVal('cm-newkind'), phone: '', quarter: '' });
  }
  cmSaveEntry({ entry_type: 'sale', product_key: key, quantity: q, amount: amount, paid: paid,
    unit_profit: product.unit_profit, contact_id: who, date: cmVal('cm-date') || today() });
  toast(t('Sale saved'));
  cmContactId = '';
  nav('chips', null);
}
window.addEventListener('online', function () { cmSync(); });
```

- [ ] **Step 3:** `public/service-worker.js`: bump to `spendwise-v4`; add `'/chipsme.js', '/chipsme-store.js', '/chipsme-ui.js'` to `PRECACHE`.
- [ ] **Step 4:** `tools/i18n_extract.py`: also scan `public/chipsme-ui.js` — after reading `SRC`, append `SRC += "<script>" + (ROOT / "public/chipsme-ui.js").read_text(encoding="utf-8") + "</script>"` (only `t()` keys come from it). Add French entries for every new string to `public/i18n.js` until it reports `0 missing`.
- [ ] **Step 5:** Tests: all `.mjs` files, pytest, `node --check` on the three new JS files and inline scripts. Browser (local server): guest → ChipsMe from dashboard, Profile and sidebar; set cash; new sale with new person, partial payment; overview numbers match (capital = stock value + cash + owed); phone 375px no horizontal scroll; French.
- [ ] **Step 6:** Commit: "Add ChipsMe overview and new sale".

---

### Task 6: People and payments

**Files:** Modify `public/chipsme-ui.js`, `public/i18n.js`.

**Interfaces — Consumes:** Task 5 helpers. **Produces:** `CM_PAGES['chips-contacts']`, `CM_PAGES['chips-contact']`, `cmPay(contactId)`, `cmSaveContact()`.

- [ ] **Step 1:** Append:

```js
CM_PAGES['chips-contacts'] = function () {
  var d = cmData(), owed = CM.balances(d.entries);
  var people = d.contacts.slice().sort(function (a, b) {
    return (owed[b.contact_id] || 0) - (owed[a.contact_id] || 0) || a.name.localeCompare(b.name);
  });
  document.getElementById('cm-contacts').innerHTML = cmHead(t('Customers & sellers'), 'chips')
    + (people.length ? '<div class="set-list">' + people.map(function (c) {
      var b = owed[c.contact_id] || 0, id = escHtml(c.contact_id);
      return '<div class="set-row"><button class="text-link" translate="no" onclick="cmOpen(\'chips-contact\',\'' + id + '\')">' + c.name + '</button>'
        + '<span class="set-val">' + (b < 0 ? t('Credit') + ' ' : '') + money(b) + '</span>'
        + '<button class="pill-btn" style="margin-left:8px" onclick="cmPay(\'' + id + '\')">' + t('Record payment') + '</button></div>';
    }).join('') + '</div>' : '<div class="card">' + t('No one yet. Record a sale to add a person.') + '</div>');
};
function cmPay(contactId) {
  var raw = prompt(t('Amount received in FCFA'));
  if (raw === null) return;
  var n = parseFloat(raw.replace(/\s/g, '').replace(',', '.'));
  if (!(n > 0) || !isFinite(n)) { toast(t('Enter a valid amount.'), '⚠️'); return; }
  cmSaveEntry({ entry_type: 'payment', amount: n, contact_id: contactId });
  toast(t('Payment saved'));
  var active = document.querySelector('.page.active').id.slice(2);
  CM_PAGES[active]();
}
CM_PAGES['chips-contact'] = function () {
  var d = cmData(), c = d.contacts.find(function (x) { return x.contact_id === cmContactId; });
  var box = document.getElementById('cm-contact');
  if (!c) { box.innerHTML = cmHead(t('Person'), 'chips-contacts') + '<div class="card">' + t('This person no longer exists.') + '</div>'; return; }
  var s = CM.contactStats(d.entries, c.contact_id);
  var mine = d.entries.filter(function (e) { return e.contact_id === c.contact_id; });
  box.innerHTML = cmHead('<span translate="no">' + c.name + '</span>', 'chips-contacts')
    + '<div class="set-list"><div class="set-row">' + t('Balance') + '<span class="set-val">' + (s.balance < 0 ? t('Credit') + ' ' : '') + money(s.balance) + '</span></div>'
    + '<div class="set-row">' + t('Packets bought') + '<span class="set-val">' + cmQty(s.packets) + '</span></div>'
    + '<div class="set-row">' + t('Total spent') + '<span class="set-val">' + money(s.spent) + '</span></div></div>'
    + '<div class="quick-row"><button class="quick-btn primary" onclick="cmPay(cmContactId)"><i class="ti ti-cash"></i>' + t('Record payment') + '</button>'
    + '<button class="quick-btn" onclick="cmOpen(\'chips-sale\',cmContactId)"><i class="ti ti-plus"></i>' + t('New sale') + '</button></div>'
    + '<div class="card"><label class="f-label">' + t('Name') + '</label><input class="f-input" id="cm-cname" maxlength="100">'
    + '<label class="f-label">' + t('Type') + '</label><select class="f-select" id="cm-ckind"><option value="customer">' + t('Customer') + '</option><option value="seller">' + t('Seller') + '</option></select>'
    + '<label class="f-label">' + t('Phone') + '</label><input class="f-input" id="cm-cphone" maxlength="40" inputmode="tel">'
    + '<label class="f-label">' + t('Neighbourhood') + '</label><input class="f-input" id="cm-cquarter" maxlength="100">'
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
  cmSync(); toast(t('Saved')); CM_PAGES['chips-contact']();
}
var CM_TYPE_LABEL = { sale: 'Sale', payment: 'Payment', restock: 'Restock', loss: 'Loss', expense: 'Expense',
  capital_in: 'Money put in', opening_stock: 'Opening stock', opening_cash: 'Opening cash', opening_debt: 'Opening debt' };
function cmEntryList(entries, d) {
  var names = {}; d.contacts.forEach(function (c) { names[c.contact_id] = c.name; });
  var prods = {}; d.products.forEach(function (p) { prods[p.product_key] = p.name; });
  var rows = entries.slice().sort(function (a, b) { return b.date.localeCompare(a.date) || b.offline_id.localeCompare(a.offline_id); });
  var more = rows.length - 200;   // ponytail: newest 200 only; add paging if search is not enough
  return '<div class="set-list">' + rows.slice(0, 200).map(function (e) {
    var detail = [e.date || t('Undated'), '<span translate="no">' + (names[e.contact_id] || '') + '</span>',
      e.quantity ? cmQty(e.quantity) + ' × <span translate="no">' + (prods[e.product_key] || '') + '</span>' : ''].filter(Boolean).join(' · ');
    return '<div class="notif-row"><div style="min-width:0;flex:1"><div class="nr-title">' + t(CM_TYPE_LABEL[e.entry_type])
      + (e.import_id ? ' · ' + t('Imported') : '') + '</div><div class="nr-desc">' + detail + '</div></div>'
      + '<div style="text-align:right">' + (e.amount ? money(e.amount) : '') + '<br><button class="text-link" onclick="cmDelete(\'' + escHtml(e.offline_id) + '\')">' + t('Delete') + '</button></div></div>';
  }).join('') + (more > 0 ? '<div class="notif-row nr-desc">' + t('{n} older records not shown', { n: more }) + '</div>' : '') + '</div>';
}
function cmDelete(id) {
  if (!confirm(t('Delete this record?'))) return;
  cmStore.remove('entries', id); cmSync();
  CM_PAGES[document.querySelector('.page.active').id.slice(2)]();
}
```

- [ ] **Step 2:** French entries until `0 missing` (also add the nine `CM_TYPE_LABEL` values by hand: the extractor cannot see them); tests; `node --check`.
- [ ] **Step 3:** Browser: payment from list and person page reduces balance and raises cash; overpayment shows "Credit"; rename keeps history; delete restores totals.
- [ ] **Step 4:** Commit: "Add ChipsMe people and payments".

---

### Task 7: Stock, history, low-stock alerts

**Files:** Modify `public/chipsme-ui.js`, `public/index.html` (`analyzeSpending` hook), `public/i18n.js`.

- [ ] **Step 1:** Append to `chipsme-ui.js`:

```js
CM_PAGES['chips-stock'] = function () {
  var d = cmData(), low = CM.lowStock(d.products, d.entries).map(function (x) { return x.product.product_key; });
  document.getElementById('cm-stock').innerHTML = cmHead(t('Stock'), 'chips') + d.products.map(function (p) {
    var k = escHtml(p.product_key);
    return '<div class="card" style="margin-bottom:12px"><div class="card-head"><div class="card-title" translate="no">' + p.name + '</div>'
      + '<span class="chip ' + (low.indexOf(p.product_key) >= 0 ? 'chip-purple' : 'chip-muted') + '">' + cmQty(CM.stock(d.entries, p.product_key)) + ' ' + t('packets') + (low.indexOf(p.product_key) >= 0 ? ' · ' + t('Low') : '') + '</span></div>'
      + '<div class="quick-row">'
      + '<button class="quick-btn primary" onclick="cmStockAction(\'restock\',\'' + k + '\')"><i class="ti ti-plus"></i>' + t('Restock') + '</button>'
      + '<button class="quick-btn" onclick="cmStockAction(\'loss\',\'' + k + '\')"><i class="ti ti-trash"></i>' + t('Loss') + '</button>'
      + '<button class="quick-btn" onclick="cmStockAction(\'opening_stock\',\'' + k + '\')"><i class="ti ti-clipboard"></i>' + t('Set count') + '</button></div>'
      + '<div class="form-grid">' + cmField(k, 'price', t('Price'), p.price) + cmField(k, 'unit_profit', t('Profit per packet'), p.unit_profit)
      + cmField(k, 'low_stock', t('Low-stock level'), p.low_stock) + '</div></div>';
  }).join('');
};
function cmField(k, field, label, value) {
  return '<div><label class="f-label">' + label + '</label><input class="f-input" type="number" min="0" value="' + Number(value) + '" onchange="cmSetProduct(\'' + k + '\',\'' + field + '\',this.value)"></div>';
}
function cmSetProduct(key, field, raw) {
  var n = parseFloat(raw);
  if (!(n >= 0) || !isFinite(n)) { toast(t('Enter a valid amount.'), '⚠️'); return CM_PAGES['chips-stock'](); }
  var p = Object.assign({}, cmProduct(key)); p[field] = n;
  cmStore.put('products', p); cmSync(); toast(t('Saved'));
}
function cmStockAction(type, key) {
  var raw = prompt(t(type === 'opening_stock' ? 'How many packets do you have now?' : 'How many packets?'));
  if (raw === null) return;
  var q = parseFloat(raw.replace(',', '.'));
  if (!isFinite(q) || q < 0 || (q === 0 && type !== 'opening_stock')) { toast(t('Enter the number of packets.'), '⚠️'); return; }
  if (type === 'opening_stock') {
    // "Set count" means: this is what is on the shelf now.
    // Check before removing anything, so a refused count changes nothing.
    var rest = CM.stock(cmStore.rows('entries').filter(function (e) { return e.entry_type !== 'opening_stock'; }), key);
    if (q - rest < 0) { toast(t('Record a loss for missing packets instead.'), '⚠️'); return CM_PAGES['chips-stock'](); }
    q = CM.round(q - rest);
    cmReplaceOpening('opening_stock', key);
  }
  cmSaveEntry({ entry_type: type, product_key: key, quantity: q,
    amount: type === 'loss' ? CM.round(q * cmProduct(key).price) : 0 });
  toast(t('Saved')); CM_PAGES['chips-stock']();
}
var cmFilter = { q: '', type: '' };
CM_PAGES['chips-history'] = function () {
  document.getElementById('cm-history').innerHTML = cmHead(t('History'), 'chips')
    + '<div class="search-pill"><i class="ti ti-search"></i><input id="cm-q" type="search" placeholder="Search" oninput="cmFilter.q=this.value;cmHistoryList()"></div>'
    + '<select class="f-select" id="cm-type" onchange="cmFilter.type=this.value;cmHistoryList()"><option value="">' + t('All') + '</option>'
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
    return { type: 'chips-stock', sev: 'warning', icon: '📦', cat: x.product.product_key,
      title: t('Low stock: {name}', { name: x.product.name }),
      desc: t('{n} packets left', { n: cmQty(x.qty) }), tags: [] };
  });
}
```

Note: the stock test in Task 2 defines stock as opening + restock − sales − losses; "Set count" therefore stores the difference so the result equals the typed count.

- [ ] **Step 2:** In `analyzeSpending()` in `index.html`, immediately before its `return` of the alerts array, add `if (typeof cmAlerts === 'function') alerts.push.apply(alerts, cmAlerts());` (use the array's real variable name). Check `computeScore`, `renderDetector` and `miniAlertCard` tolerate the new alert (no `cat` lookup in personal categories may print the raw product key; the title already names the product).
- [ ] **Step 3:** French entries until `0 missing`; tests; browser: set count, restock, loss lower/raise stock and values; low stock shows on Notifications; history search and filter; delete works.
- [ ] **Step 4:** Commit: "Add ChipsMe stock, history and low-stock alerts".

---

### Task 8: Import screen

**Files:** Modify `public/chipsme-ui.js`, `public/chipsme.js`, `test_chipsme.mjs`, `public/i18n.js`.

**Interfaces — Produces:** `CM.buildImport(file, choices, importId, escape) -> {contacts, entries}` where `choices = {merge: {key: targetKey}, kind: {key: 'customer'|'seller'}}`; throws `Error` on a malformed file.

- [ ] **Step 1: Failing tests** (append to `test_chipsme.mjs`):

```js
const file = { version: 1, total_owed: 700, skipped: 0,
  contacts: [{ key: 'ana', name: 'Ana', kind: 'customer' }, { key: 'anna', name: 'Anna <b>', kind: 'customer' }],
  sales: [{ contact_key: 'anna', product_key: 'mini', quantity: 2, amount: 4000, unit_profit: 150, date: '2025-03-03' }],
  debts: [{ contact_key: 'ana', amount: 700, date: '', note: 'x', flagged: false }] };
const esc = s => String(s).replace(/</g, '&lt;');

test('import: merged names, paid sales, debts, no effect on stock or cash', () => {
  const r = CM.buildImport(file, { merge: { anna: 'ana' }, kind: { ana: 'seller' } }, 'imp-9', esc);
  assert.equal(r.contacts.length, 1); assert.equal(r.contacts[0].kind, 'seller');
  assert.deepEqual(plain(r.entries.map(e => [e.entry_type, e.amount, e.paid, e.import_id, e.contact_id === r.contacts[0].contact_id])),
    [['sale', 4000, 4000, 'imp-9', true], ['opening_debt', 700, 0, 'imp-9', true]]);
  assert.equal(CM.stock(r.entries, 'mini'), 0); assert.equal(CM.cash(r.entries), 0); assert.equal(CM.totalOwed(r.entries), 700);
});
test('import escapes names and rejects bad files', () => {
  assert.equal(CM.buildImport(file, {}, 'imp-1', esc).contacts[1].name, 'Anna &lt;b>');
  assert.throws(() => CM.buildImport({ version: 2 }, {}, 'i', esc));
  assert.throws(() => CM.buildImport({ ...file, debts: [{ contact_key: 'nobody', amount: 1 }] }, {}, 'i', esc));
  assert.throws(() => CM.buildImport({ ...file, debts: [{ contact_key: 'ana', amount: -1 }] }, {}, 'i', esc));
});
```

- [ ] **Step 2:** Add to `chipsme.js` (and export `buildImport`):

```js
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
        contacts.push({ contact_id: ids.get(target), name: escape(String(c.name).slice(0, 100)),
          kind: (kinds[target] || c.kind) === 'seller' ? 'seller' : 'customer', phone: '', quarter: '' });
      }
      return ids.get(target);
    }
    function num(v) { if (typeof v !== 'number' || !isFinite(v) || v < 0) bad(); return v; }
    function add(fields) {
      entries.push(Object.assign({ offline_id: importId + '-' + entries.length, entity: 'chipsme', product_key: '',
        quantity: 0, amount: 0, paid: 0, unit_profit: 0, contact_id: '', note: '', date: '', import_id: importId }, fields));
    }
    file.contacts.forEach(function (c) { contactId(c.key); });
    file.sales.forEach(function (s) {
      add({ entry_type: 'sale', product_key: String(s.product_key).slice(0, 64), quantity: num(s.quantity),
        amount: num(s.amount), paid: s.amount, unit_profit: num(s.unit_profit), contact_id: contactId(s.contact_key),
        date: String(s.date || '').slice(0, 10) });
    });
    file.debts.forEach(function (d) {
      add({ entry_type: 'opening_debt', amount: num(d.amount), contact_id: contactId(d.contact_key),
        date: String(d.date || '').slice(0, 10), note: escape(String(d.note || '').slice(0, 500)) });
    });
    return { contacts: contacts, entries: entries };
  }
```

- [ ] **Step 3:** Append to `chipsme-ui.js`:

```js
var cmImportFile = null;
CM_PAGES['chips-import'] = function () {
  var box = document.getElementById('cm-import');
  var active = cmStore.rows('entries').some(function (e) { return e.import_id; });
  cmImportFile = null;
  box.innerHTML = cmHead(t('Import'), 'chips') + (active
    ? '<div class="card"><p>' + t('Your history has been imported.') + '</p><button class="btn-ghost" onclick="cmRemoveImport()">' + t('Remove import') + '</button></div>'
    : '<div class="card"><p>' + t('Choose the import file made from your spreadsheet.') + '</p><input type="file" accept=".json,application/json" onchange="cmReadImport(this)"><div class="ag-error"></div><div id="cm-preview"></div></div>');
};
function cmReadImport(input) {
  var f = input.files && input.files[0];
  if (!f) return;
  var reader = new FileReader();
  reader.onload = function () {
    try {
      var file = JSON.parse(reader.result);
      CM.buildImport(file, {}, 'check', escHtml);   // validates everything before any preview
      cmImportFile = file;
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
  var people = file.contacts.slice().sort(function (a, b) { return a.key.localeCompare(b.key); });
  var options = people.map(function (c) { return '<option translate="no" value="' + escHtml(c.key) + '">' + escHtml(c.name) + '</option>'; }).join('');
  var flagged = file.debts.filter(function (d) { return d.flagged; }).length;
  var undated = file.debts.filter(function (d) { return !d.date; }).length;
  var owed = file.debts.reduce(function (s, d) { return s + d.amount; }, 0);
  var box = document.getElementById('cm-preview');
  box.innerHTML = '<div class="set-list"><div class="set-row">' + t('Past sales') + '<span class="set-val">' + file.sales.length + '</span></div>'
    + '<div class="set-row">' + t('Open debts') + '<span class="set-val">' + file.debts.length + ' · ' + money(owed) + '</span></div>'
    + '<div class="set-row">' + t('Debts to check') + '<span class="set-val">' + flagged + '</span></div>'
    + '<div class="set-row">' + t('Undated debts') + '<span class="set-val">' + undated + '</span></div></div>'
    + '<p>' + t('Merge names that are the same person, and mark sellers.') + '</p><div class="set-list">'
    + people.map(function (c, i) {
      return '<div class="set-row" style="flex-wrap:wrap"><span translate="no">' + escHtml(c.name) + '</span>'
        + '<select class="f-select cm-kind" data-key="' + escHtml(c.key) + '" style="width:auto;margin-left:auto"><option value="customer">' + t('Customer') + '</option><option value="seller"' + (c.kind === 'seller' ? ' selected' : '') + '>' + t('Seller') + '</option></select>'
        + '<select class="f-select cm-merge" data-key="' + escHtml(c.key) + '" style="width:auto"><option value="">' + t('Keep separate') + '</option>' + options + '</select></div>';
    }).join('') + '</div><button class="btn-primary" style="width:100%" onclick="cmConfirmImport()">' + t('Confirm import') + '</button>';
  translateDom(box);
}
function cmConfirmImport() {
  if (!cmImportFile || cmStore.rows('entries').some(function (e) { return e.import_id; })) return;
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
  cmSync(); toast(t('Import complete')); nav('chips', null);
}
function cmRemoveImport() {
  if (!confirm(t('Remove all imported records?'))) return;
  var entries = cmStore.rows('entries');
  var used = new Set(entries.filter(function (e) { return !e.import_id; }).map(function (e) { return e.contact_id; }));
  var imported = entries.filter(function (e) { return e.import_id; });
  var people = Array.from(new Set(imported.map(function (e) { return e.contact_id; }))).filter(function (c) { return c && !used.has(c); });
  cmStore.remove('entries', imported.map(function (e) { return e.offline_id; }));
  if (people.length) cmStore.remove('contacts', people);
  cmSync(); CM_PAGES['chips-import']();
}
```

`ponytail:` removing a large import sends one delete request per row. If the owner's import (about 500 rows) makes removal too slow, add a bulk delete route.

- [ ] **Step 4:** French entries until `0 missing`; all tests; browser with a small made-up JSON file: preview, merge, confirm, totals, second import refused, remove import, bad file message.
- [ ] **Step 5:** Commit: "Add ChipsMe history import".

---

### Task 9: Full check, real-file check, preview

- [ ] **Step 1:** All tests (`pytest`, every `.mjs`), extractor `0 missing`, `node --check`. README: add ChipsMe to Features, the new test files, and the import tool usage. Commit.
- [ ] **Step 2:** Controller only, nothing committed: run the import tool on the owner's downloaded spreadsheet (output in the session temp folder) and confirm the printed total owed equals the sheet's own pending total.
- [ ] **Step 3:** Browser matrix on the local server: 375×812 and 1280×800, light/dark, English/French, guest and signed-in, offline create/delete then reconnect, second-device sync, account switch shows no other account's ChipsMe data.
- [ ] **Step 4:** `git push -u origin feat/chipsme-core`; on the Vercel preview repeat a sale, payment, stock change and a made-up import with a `preview-cm-<timestamp>@example.com` account; check runtime logs.
- [ ] **Step 5:** Report preview link to the owner and ask for the go-live OK. Note: preview and production share one database, so test rows are real rows under test accounts.

### Task 10: Go live (only after the owner's explicit OK)

- [ ] **Step 1:** `git fetch origin && git merge-base --is-ancestor origin/main feat/chipsme-core && git push origin feat/chipsme-core:main`
- [ ] **Step 2:** Wait for the production deployment READY; sign in with a test account, record and delete a sale; check logs.
- [ ] **Step 3:** On failure use Vercel Instant Rollback. Then tell the owner how to import: run the tool, open ChipsMe → Import, choose the file, review names, confirm, then set current stock counts and cash.
