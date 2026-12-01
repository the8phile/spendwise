# Google Sheets Sync and Installable App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** New ChipsMe sales and payments appear in the owner's sheet tabs, and the app installs on a phone and reports offline sync honestly.

**Architecture:** `app.py` selects unsent records from the database and posts them to an Apps Script web app (`public/sheets-script.gs`) that places them in the sheet. `public/sheets-ui.js` is the settings screen and automatic sending.

**Tech Stack:** FastAPI, httpx, SQLAlchemy Core, Google Apps Script, vanilla JS, `node --test`, pytest.

**Spec:** `docs/superpowers/specs/2026-12-01-sheets-install-design.md` (read it with this plan)

## Global Constraints

- Branch `feat/sheets-sync`. Never push to `main` without the owner's explicit OK.
- PUBLIC repository: no real names, figures from the owner's books, e-mail addresses, sheet addresses or secrets. Tests use made-up values.
- Existing sheet rows are never edited; the script writes only into rows after the last named row.
- Script address must match `https://script.google.com/macros/s/<id>/exec`; the only redirect followed is to `https://script.googleusercontent.com/`.
- Records, addresses and secrets are never logged. Settings are kept on the server, not in browser storage.
- At most 100 records per send; script timeout 25 seconds.
- All UI strings translated (`0 missing`); typed names carry `translate="no"`.
- Commit trailers name the model that wrote the code.

---

### Task 1: Server settings and sending

**Files:** modify `app.py`, `test_app.py`, the spec.

**Produces:** `GET /api/sheets -> {url, secret, since, enabled, last_sent_at, last_error, waiting}`; `PUT /api/sheets {url, since, enabled}` (same answer); `POST /api/sheets/test -> {ok: true}`; `POST /api/sheets/send -> {sent, waiting}`. Script request `{secret, action, records}`; record fields `id, type, date, name, product, packets, amount, paid, gain`.

- [ ] **Step 1: Failing tests** (append to `test_app.py`):

```python
# ── Google Sheets ────────────────────────────────────────────────────────────

SCRIPT = "https://script.google.com/macros/s/" + "A" * 40 + "/exec"
OTHER_SCRIPT = "https://script.google.com/macros/s/" + "B" * 40 + "/exec"


def sheet_on(token, url=SCRIPT, since="2026-01-01", enabled=True):
    return client.put("/api/sheets", headers=auth(token), json={"url": url, "since": since, "enabled": enabled})


def record(oid, entry_type="sale", **kw):
    return {"offline_id": oid, "entry_type": entry_type, "product_key": "mini", "quantity": 2, "amount": 4000,
            "paid": 1000, "unit_profit": 200, "contact_id": "c1", "date": "2026-12-01", **kw}


def fake_script(monkeypatch, answer=None, status=200, location=None, error=None):
    """Stands in for the Apps Script; by default it accepts everything it is sent."""
    calls = []

    def reply(payload):
        body = answer if answer is not None else {"ok": True, "accepted": [r["id"] for r in payload.get("records", [])]}
        return SimpleNamespace(status_code=status, headers={}, json=lambda: body)

    def post(url, **kwargs):
        calls.append(("POST", url, kwargs.get("json")))
        assert kwargs["follow_redirects"] is False
        if error:
            raise error
        if location:
            return SimpleNamespace(status_code=302, headers={"location": location}, json=lambda: None)
        return reply(kwargs["json"])

    def get(url, **kwargs):
        calls.append(("GET", str(url), None))
        return reply(calls[0][2])

    monkeypatch.setattr(srv.httpx, "post", post)
    monkeypatch.setattr(srv.httpx, "get", get)
    return calls


def test_sheet_settings_create_a_secret_and_stay_out_of_prefs(token):
    h = auth(token)
    first = client.get("/api/sheets", headers=h).json()
    assert first["url"] == "" and first["enabled"] is False and len(first["secret"]) >= 32 and first["waiting"] == 0
    assert sheet_on(token).status_code == 200
    assert client.get("/api/sheets", headers=h).json()["secret"] == first["secret"]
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


def test_sheet_cannot_be_enabled_without_address_or_with_a_bad_date(token):
    assert sheet_on(token, url="").status_code == 422
    assert sheet_on(token, since="soon").status_code == 422


def test_sheet_sends_only_new_chipsme_sales_and_payments(token, monkeypatch):
    h = auth(token)
    client.put("/api/contacts", headers=h, json=[{"contact_id": "c1", "name": "Buyer &amp; Co"}])
    client.put("/api/ledger", headers=h, json=[
        record("s1"), record("p1", "payment", amount=500, paid=0, quantity=0, product_key=""),
        record("w1", contact_id="", paid=4000),
        record("old", date="2025-12-31"), record("imp", import_id="imp-1"), record("ex", "expense"),
        record("gone"), record("ghost", contact_id="c9"),
        {"offline_id": "v1", "entity": "venture", "entry_type": "income", "amount": 9, "date": "2026-12-01"},
    ])
    client.delete("/api/ledger/gone", headers=h)
    sheet_on(token)
    assert client.get("/api/sheets", headers=h).json()["waiting"] == 3
    calls = fake_script(monkeypatch)
    assert client.post("/api/sheets/send", headers=h).json() == {"sent": 3, "waiting": 0}
    sent = calls[0][2]
    assert sent["action"] == "send" and sent["secret"] == client.get("/api/sheets", headers=h).json()["secret"]
    by_id = {r["id"]: r for r in sent["records"]}
    assert set(by_id) == {"s1", "p1", "w1"}
    assert by_id["s1"] == {"id": "s1", "type": "sale", "date": "2026-12-01", "name": "Buyer & Co",
                           "product": "ChipsMe Mini", "packets": 2, "amount": 4000, "paid": 1000, "gain": 400}
    assert by_id["w1"]["name"] == "Walk-in" and by_id["p1"]["type"] == "payment"
    assert client.post("/api/sheets/send", headers=h).json() == {"sent": 0, "waiting": 0}
    assert len(calls) == 1 and client.get("/api/sheets", headers=h).json()["last_sent_at"]


def test_sheet_marks_only_accepted_records_and_batches(token, monkeypatch):
    h = auth(token)
    client.put("/api/ledger", headers=h, json=[record(f"s{i:03}", contact_id="") for i in range(101)])
    sheet_on(token)
    fake_script(monkeypatch, answer={"ok": True, "accepted": ["s000", "s000", "nope"]})
    assert client.post("/api/sheets/send", headers=h).json() == {"sent": 1, "waiting": 100}
    calls = fake_script(monkeypatch)
    assert client.post("/api/sheets/send", headers=h).json() == {"sent": 100, "waiting": 0}
    assert len(calls[0][2]["records"]) == 100


def test_sheet_new_address_resends_because_the_script_skips_duplicates(token, monkeypatch):
    h = auth(token)
    client.put("/api/ledger", headers=h, json=[record("s1", contact_id="")])
    sheet_on(token)
    fake_script(monkeypatch)
    client.post("/api/sheets/send", headers=h)
    assert sheet_on(token).json()["waiting"] == 0            # same address
    assert sheet_on(token, url=OTHER_SCRIPT).json()["waiting"] == 1


def test_sheet_follows_only_googles_reply_redirect(token, monkeypatch):
    h = auth(token)
    client.put("/api/ledger", headers=h, json=[record("s1", contact_id="")])
    sheet_on(token)
    for bad in ("https://evil.example/x", "http://script.googleusercontent.com/x", ""):
        calls = fake_script(monkeypatch, location=bad)
        assert client.post("/api/sheets/send", headers=h).status_code == 502
        assert [c[0] for c in calls] == ["POST"]
    calls = fake_script(monkeypatch, location="https://script.googleusercontent.com/macros/echo?k=1")
    assert client.post("/api/sheets/send", headers=h).json()["sent"] == 1
    assert [c[0] for c in calls] == ["POST", "GET"]


@pytest.mark.parametrize("fake", [
    {"error": srv.httpx.ConnectError("down")}, {"status": 500}, {"answer": {"ok": False, "error": "wrong-secret"}},
    {"answer": ["not", "an", "object"]},
])
def test_sheet_failures_keep_records_waiting(token, monkeypatch, fake):
    h = auth(token)
    client.put("/api/ledger", headers=h, json=[record("s1", contact_id="")])
    sheet_on(token)
    fake_script(monkeypatch, **fake)
    assert client.post("/api/sheets/send", headers=h).status_code == 502
    state = client.get("/api/sheets", headers=h).json()
    assert state["waiting"] == 1 and state["last_error"]


def test_sheet_test_writes_nothing_and_send_needs_setup(token, monkeypatch):
    h = auth(token)
    assert client.post("/api/sheets/send", headers=h).status_code == 409
    assert client.post("/api/sheets/test", headers=h).status_code == 409
    sheet_on(token, enabled=False)
    calls = fake_script(monkeypatch)
    assert client.post("/api/sheets/test", headers=h).json() == {"ok": True}
    assert calls[0][2]["action"] == "test" and calls[0][2]["records"] == []
    assert client.post("/api/sheets/send", headers=h).status_code == 409    # switched off
```

- [ ] **Step 2:** `.venv/Scripts/python -m pytest -q` — new tests fail.
- [ ] **Step 3:** In `app.py` add `import html` and `import re` to the imports; add to `SCHEMA`:

```python
    """CREATE TABLE IF NOT EXISTS sheet_sent (
        user_id TEXT NOT NULL, record_id TEXT NOT NULL, sent_at TEXT NOT NULL,
        PRIMARY KEY (user_id, record_id))""",
```
Change the last line of `get_prefs` to:

```python
    return {key: json_or_raw(value) for key, value in rows if key != "sheets"}   # has its own routes
```
Add before the `# ── Local dev only` heading:

```python
# ── Google Sheets ────────────────────────────────────────────────────────────
# New ChipsMe sales and payments go to the owner's Apps Script web app, which
# places them in the sheet and skips any it already holds.

SHEET_URL = re.compile(r"https://script\.google\.com/macros/s/[A-Za-z0-9_-]{20,200}/exec")
SHEET_REPLY_HOST = "script.googleusercontent.com"
SHEET_BATCH = 100
PRODUCT_NAMES = {"mini": "ChipsMe Mini", "max": "ChipsMe Max", "peanut": "Peanut", "mata": "Mata chips"}

WAITING = text("""
    SELECT l.offline_id, l.entry_type, l.date, l.product_key, l.quantity, l.amount, l.paid, l.unit_profit,
           c.name AS person, p.name AS product
    FROM ledger_entries l
    LEFT JOIN contacts c ON c.user_id = l.user_id AND c.contact_id = l.contact_id
    LEFT JOIN products p ON p.user_id = l.user_id AND p.product_key = l.product_key
    LEFT JOIN sheet_sent s ON s.user_id = l.user_id AND s.record_id = l.offline_id
    WHERE l.user_id = :u AND l.entity = 'chipsme' AND l.entry_type IN ('sale', 'payment')
      AND l.deleted = 0 AND COALESCE(l.import_id, '') = '' AND l.date >= :since AND s.record_id IS NULL
      AND (COALESCE(l.contact_id, '') = '' OR c.contact_id IS NOT NULL)
    ORDER BY l.date, l.offline_id""")


class SheetsIn(BaseModel):
    url: str = Field("", max_length=300)
    since: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    enabled: bool = False

    @model_validator(mode="after")
    def address_is_a_script(self):
        if self.url and not SHEET_URL.fullmatch(self.url):
            raise ValueError("Use the web app address that ends in /exec")
        if self.enabled and not self.url:
            raise ValueError("Add the web app address first")
        return self


def load_sheets(conn, user_id: str) -> dict:
    raw = conn.execute(text("SELECT value FROM prefs WHERE user_id = :u AND key = 'sheets'"),
                       {"u": user_id}).scalar()
    empty = {"url": "", "secret": "", "since": "", "enabled": False, "last_sent_at": "", "last_error": ""}
    return {**empty, **(json.loads(raw) if raw else {})}


def save_sheets(conn, user_id: str, state: dict) -> None:
    conn.execute(
        text("INSERT INTO prefs (user_id, key, value, updated_at) VALUES (:u, 'sheets', :v, :t) "
             "ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"),
        {"u": user_id, "v": json.dumps(state), "t": now()})


def waiting_records(conn, user_id: str, state: dict) -> list:
    if not state["since"]:
        return []
    return conn.execute(WAITING, {"u": user_id, "since": state["since"]}).mappings().all()


def sheet_answer(user_id: str) -> dict:
    with engine.begin() as conn:
        state = load_sheets(conn, user_id)
        if not state["secret"]:
            state["secret"] = secrets.token_urlsafe(32)
            save_sheets(conn, user_id, state)
        return {**state, "waiting": len(waiting_records(conn, user_id, state))}


@app.get("/api/sheets")
def sheets_get(user: User):
    return sheet_answer(user["id"])


@app.put("/api/sheets")
def sheets_put(body: SheetsIn, user: User):
    sheet_answer(user["id"])   # makes the secret
    with engine.begin() as conn:
        state = load_sheets(conn, user["id"])
        if body.url != state["url"]:
            # Another sheet (or a new deployment): send again; the script skips rows it has.
            conn.execute(text("DELETE FROM sheet_sent WHERE user_id = :u"), {"u": user["id"]})
            state["last_sent_at"] = state["last_error"] = ""
        state.update(body.model_dump())
        save_sheets(conn, user["id"], state)
    return sheet_answer(user["id"])


def sheet_record(row) -> dict:
    quantity = row["quantity"] or 0
    product = html.unescape(row["product"] or "") or PRODUCT_NAMES.get(row["product_key"], row["product_key"] or "")
    return {"id": row["offline_id"], "type": row["entry_type"], "date": row["date"],
            "name": html.unescape(row["person"] or "") or "Walk-in", "product": product, "packets": quantity,
            "amount": row["amount"] or 0, "paid": row["paid"] or 0,
            "gain": round(quantity * (row["unit_profit"] or 0), 2)}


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


@app.post("/api/sheets/test")
def sheets_test(user: User):
    state = sheet_answer(user["id"])
    if not state["url"]:
        raise HTTPException(409, "Add the web app address first")
    call_script(state["url"], {"secret": state["secret"], "action": "test", "records": []})
    return {"ok": True}


def note_result(user_id: str, url: str, error: str, accepted: list) -> None:
    with engine.begin() as conn:
        state = load_sheets(conn, user_id)
        if state["url"] != url:   # changed while sending: what happened belongs to the old sheet
            return
        for record_id in accepted:
            conn.execute(text("INSERT INTO sheet_sent (user_id, record_id, sent_at) VALUES (:u, :r, :t) "
                              "ON CONFLICT (user_id, record_id) DO NOTHING"),
                         {"u": user_id, "r": record_id, "t": now()})
        state["last_error"] = error
        if not error:
            state["last_sent_at"] = now()
        save_sheets(conn, user_id, state)


@app.post("/api/sheets/send")
def sheets_send(user: User):
    with engine.connect() as conn:
        state = load_sheets(conn, user["id"])
        if not state["enabled"] or not state["url"]:
            raise HTTPException(409, "Sheet sync is off")
        rows = waiting_records(conn, user["id"], state)
    batch = [sheet_record(r) for r in rows[:SHEET_BATCH]]
    if not batch:
        return {"sent": 0, "waiting": 0}
    try:
        data = call_script(state["url"], {"secret": state["secret"], "action": "send", "records": batch})
    except HTTPException as e:
        note_result(user["id"], state["url"], e.detail, [])
        raise
    asked = {r["id"] for r in batch}
    listed = data.get("accepted")
    accepted = sorted(asked & {i for i in listed if isinstance(i, str)}) if isinstance(listed, list) else []
    note_result(user["id"], state["url"], "", accepted)
    return {"sent": len(accepted), "waiting": len(rows) - len(accepted)}
```
- [ ] **Step 4:** In the spec, under the server table, add the bullet: "Changing the address forgets what was accepted, so everything since the start date is sent to the new address; the script's notes prevent duplicates." Under "Screen", add to the setup steps: "delete test records in the app before switching to the real sheet's address".
- [ ] **Step 5:** pytest passes. Commit "Send new ChipsMe records to a sheet script".

---

### Task 2: The sheet script

**Files:** create `public/sheets-script.gs`, `test_sheets_script.mjs`.

- [ ] **Step 1: Failing tests** `test_sheets_script.mjs`:

```js
// Run with: node --test test_sheets_script.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('./public/sheets-script.gs', import.meta.url), 'utf8');

function sheet(headerRow, headers, rows = []) {
  const cells = new Map(), notes = new Map();
  let max = headerRow + 5;
  const key = (r, c) => r + ':' + c;
  headers.forEach((h, i) => cells.set(key(headerRow, i + 1), h));
  rows.forEach((row, i) => row.forEach((v, j) => { if (v !== '') cells.set(key(headerRow + 1 + i, j + 1), v); }));
  const range = (r, c, nr = 1, nc = 1) => {
    assert.ok(r + nr - 1 <= max, 'range beyond the sheet');
    const grid = (read) => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => read(r + i, c + j)));
    return {
      getValue: () => cells.get(key(r, c)) ?? '', getValues: () => grid((a, b) => cells.get(key(a, b)) ?? ''),
      getNotes: () => grid((a, b) => notes.get(key(a, b)) ?? ''),
      setValue: (v) => cells.set(key(r, c), v), setFormula: (v) => cells.set(key(r, c), v), setNote: (v) => notes.set(key(r, c), v),
      setValues: (values) => values.forEach((row, i) => row.forEach((v, j) => cells.set(key(r + i, c + j), v))),
    };
  };
  return { cells, notes, getRange: range, getMaxRows: () => max, insertRowsAfter: (_, n) => { max += n; },
    getLastRow: () => Math.max(0, ...[...cells.keys()].map((k) => Number(k.split(':')[0]))),
    row: (r, n) => Array.from({ length: n }, (_, j) => cells.get(key(r, j + 1)) ?? '') };
}

const SECRET = 'made-up-secret-for-tests';
function setup({ secret = SECRET, sales, debts, tabs } = {}) {
  const record = sales ?? sheet(10, ['ID', 'Buy Date', 'NAME', 'Product ', 'Packets '], [
    ['T001', 'd', 'Old Buyer', 'x', 1], ['T002', 'd', '', '', ''], ['T003', 'd', '', '', '']]);
  const pending = debts ?? sheet(5, ['Date', 'Clients Names'], [['d', 'Old Debtor', 100, 0, '=C6-D6', 'Pending']]);
  const book = tabs ?? { 'Backup Daily ChipsMe Record': record, 'Pending List': pending };
  const ctx = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: (n) => book[n] ?? null }), flush() {} },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ setMimeType: () => t }) },
  };
  vm.createContext(ctx);
  vm.runInContext(source.replaceAll('__SECRET__', secret), ctx);
  const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }));
  const send = (records, key = secret) => post({ secret: key, action: 'send', records });
  return { record, pending, post, send };
}

const sale = (o = {}) => ({ id: 's1', type: 'sale', date: '2026-12-01', name: 'Ana', product: 'ChipsMe Mini', packets: 4,
  amount: 8000, paid: 8000, gain: 800, ...o });

test('a paid sale fills the first row after the last name and keeps the ID cell', () => {
  const s = setup();
  assert.deepEqual(s.send([sale()]), { ok: true, accepted: ['s1'] });
  const row = s.record.row(12, 12);
  assert.equal(row[0], 'T002');
  assert.deepEqual([row[1].getFullYear(), row[1].getMonth(), row[1].getDate()], [2026, 11, 1]);
  assert.deepEqual(row.slice(2), ['Ana', 'ChipsMe Mini', 4, 100, 100, 10000, 2000, 8000, 800, 'Approved']);
  assert.equal(s.record.notes.get('12:3'), 'spendwise:s1');
  assert.equal(s.pending.row(7, 6)[1], '');
});
test('a sale not fully paid also gets a pending row; existing rows are untouched', () => {
  const s = setup();
  s.send([sale({ paid: 3000 })]);
  assert.equal(s.record.row(12, 12)[11], 'Pending');
  assert.deepEqual(s.pending.row(7, 6).slice(1), ['Ana', 8000, 3000, '=C7-D7', 'Pending']);
  assert.deepEqual(s.pending.row(6, 6), ['d', 'Old Debtor', 100, 0, '=C6-D6', 'Pending']);
  assert.equal(s.record.row(11, 3)[2], 'Old Buyer');
});
test('a payment adds a pending row with price 0', () => {
  const s = setup();
  s.send([{ id: 'p1', type: 'payment', date: '2026-12-02', name: 'Ana', product: '', packets: 0, amount: 500, paid: 0, gain: 0 }]);
  assert.deepEqual(s.pending.row(7, 6).slice(1), ['Ana', 0, 500, '=C7-D7', 'Payment']);
  assert.equal(s.record.row(12, 3)[2], '');
});
test('sending again writes nothing twice, and the sheet grows when needed', () => {
  const s = setup();
  const many = Array.from({ length: 12 }, (_, i) => sale({ id: 's' + i, paid: 0 }));
  assert.equal(s.send(many).accepted.length, 12);
  assert.equal(s.send(many).accepted.length, 12);
  assert.equal(s.record.getLastRow(), 23);
  assert.equal(s.pending.getLastRow(), 18);
});
test('a half-finished send completes the missing tab only', () => {
  const s = setup();
  s.record.getRange(12, 3).setValue('Ana'); s.record.getRange(12, 3).setNote('spendwise:s1');
  s.send([sale({ paid: 0 })]);
  assert.equal(s.record.row(13, 3)[2], '');
  assert.equal(s.pending.row(7, 6)[1], 'Ana');
});
test('names that look like formulas are written as text', () => {
  const s = setup();
  s.send([sale({ name: '  =HYPERLINK("x")', product: '+1' })]);
  assert.deepEqual(s.record.row(12, 4).slice(2), ['\'=HYPERLINK("x")', '\'+1']);
});
test('wrong secret, bad request, unfilled secret and test action write nothing', () => {
  const s = setup();
  assert.equal(s.send([sale()], 'other').error, 'wrong-secret');
  assert.equal(s.post('not json').error, 'bad-request');
  assert.equal(setup({ secret: '__SECRET__' }).send([sale()]).error, 'wrong-secret');
  assert.deepEqual(s.post({ secret: SECRET, action: 'test', records: [] }), { ok: true, accepted: [] });
  assert.equal(s.record.row(12, 3)[2], '');
});
test('a missing tab or unexpected header stops everything', () => {
  assert.match(setup({ tabs: {} }).send([sale()]).error, /Missing tab: Backup/);
  const s = setup({ debts: sheet(5, ['Date', 'Something else']) });
  assert.match(s.send([sale()]).error, /Unexpected header in Pending List/);
  assert.equal(s.record.row(12, 3)[2], '');
});
test('unknown or malformed records are skipped', () => {
  const s = setup();
  assert.deepEqual(s.send([sale({ id: 'bad id' }), sale({ type: 'delete' }), null, sale({ id: 's2', date: 'x' })]).accepted, []);
});
```
- [ ] **Step 2:** `node --test test_sheets_script.mjs` — fails (file missing).
- [ ] **Step 3: `public/sheets-script.gs`:**

```js
// SpendWise to Google Sheets.
// In your sheet: Extensions, Apps Script, replace everything with this file, then
// Deploy, New deployment, Web app. Execute as: Me. Who has access: Anyone.
// Keep the web app address and this file private: together they can add rows.
var SECRET = '__SECRET__';
var RECORD_TAB = { name: 'Backup Daily ChipsMe Record', header: 10, nameColumn: 3, expect: { 3: 'NAME', 5: 'Packets' } };
var PENDING_TAB = { name: 'Pending List', header: 5, nameColumn: 2, expect: { 1: 'Date', 2: 'Clients Names' } };
var PIECE_PRICE = 100, PIECES_PER_PACKET = 25, RETAIL_PRICE = 2500;   // change here if prices change

function doPost(e) {
  return ContentService.createTextOutput(JSON.stringify(handle(e))).setMimeType(ContentService.MimeType.JSON);
}
function fail(error) { return { ok: false, error: error }; }
function handle(e) {
  var body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return fail('bad-request'); }
  // The unfilled placeholder is short; a real code from the app is over 40 characters.
  if (!body || SECRET.length < 20 || body.secret !== SECRET) return fail('wrong-secret');
  var book = SpreadsheetApp.getActiveSpreadsheet();
  var problem = checkTab(book, RECORD_TAB) || checkTab(book, PENDING_TAB);
  if (problem) return fail(problem);
  if (body.action === 'test') return { ok: true, accepted: [] };
  if (body.action !== 'send' || !Array.isArray(body.records)) return fail('bad-request');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return fail('busy');
  try { return { ok: true, accepted: write(book, body.records) }; }
  finally { SpreadsheetApp.flush(); lock.releaseLock(); }
}
function checkTab(book, tab) {
  var sheet = book.getSheetByName(tab.name);
  if (!sheet) return 'Missing tab: ' + tab.name;
  for (var column in tab.expect) {
    var found = String(sheet.getRange(tab.header, Number(column)).getValue()).trim().toLowerCase();
    if (found !== tab.expect[column].toLowerCase()) {
      return 'Unexpected header in ' + tab.name + ', row ' + tab.header + ', column ' + column;
    }
  }
  return '';
}
/* The next free row is the one after the last row that has a name. Notes show what is already there. */
function openTab(book, tab) {
  var sheet = book.getSheetByName(tab.name), count = Math.max(sheet.getLastRow() - tab.header, 0);
  var next = tab.header + 1, seen = {};
  if (count) {
    var names = sheet.getRange(tab.header + 1, tab.nameColumn, count, 1);
    names.getValues().forEach(function (v, i) { if (String(v[0]).trim() !== '') next = tab.header + 2 + i; });
    names.getNotes().forEach(function (n) { if (n[0]) seen[n[0]] = true; });
  }
  return { sheet: sheet, next: next, seen: seen, column: tab.nameColumn };
}
function claim(tab, mark) {
  var row = tab.next++;
  if (row > tab.sheet.getMaxRows()) tab.sheet.insertRowsAfter(tab.sheet.getMaxRows(), 50);
  tab.seen[mark] = true;
  return row;
}
/* Typed text must never run as a formula. */
function text(value) {
  var v = String(value == null ? '' : value).trim().slice(0, 100);
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}
function number(value) { var n = Number(value); return n > 0 && isFinite(n) ? n : 0; }
function day(value) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}
function addDebt(tab, mark, date, name, price, given, remark) {
  if (tab.seen[mark]) return;
  var row = claim(tab, mark);
  tab.sheet.getRange(row, 1, 1, 4).setValues([[date, text(name), price, given]]);
  tab.sheet.getRange(row, 5).setFormula('=C' + row + '-D' + row);
  tab.sheet.getRange(row, 6).setValue(remark);
  tab.sheet.getRange(row, tab.column).setNote(mark);
}
function write(book, records) {
  var sales = openTab(book, RECORD_TAB), debts = openTab(book, PENDING_TAB), accepted = [];
  records.forEach(function (r) {
    if (!r || !/^[A-Za-z0-9_-]{1,64}$/.test(r.id) || (r.type !== 'sale' && r.type !== 'payment') || !day(r.date)) return;
    var mark = 'spendwise:' + r.id, date = day(r.date), amount = number(r.amount), paid = number(r.paid);
    if (r.type === 'payment') {
      addDebt(debts, mark, date, r.name, 0, amount, 'Payment');
    } else {
      if (!sales.seen[mark]) {
        var row = claim(sales, mark), packets = number(r.packets), full = packets * RETAIL_PRICE;
        // Columns B to L. Column A keeps the sheet's own ID.
        sales.sheet.getRange(row, 2, 1, 11).setValues([[date, text(r.name), text(r.product), packets, PIECE_PRICE,
          packets * PIECES_PER_PACKET, full, full - amount, amount, number(r.gain), paid >= amount ? 'Approved' : 'Pending']]);
        sales.sheet.getRange(row, sales.column).setNote(mark);
      }
      if (paid < amount) addDebt(debts, mark, date, r.name, amount, paid, 'Pending');
    }
    accepted.push(r.id);
  });
  return accepted;
}
```
- [ ] **Step 4:** tests pass. Commit "Add the Apps Script that places records in the sheet".

---

### Task 3: Sheets screen and automatic sending

**Files:** create `public/sheets-ui.js`; modify `public/index.html`, `public/chipsme-ui.js`, `public/money-ui.js`, `public/i18n.js`, `tools/i18n_extract.py` (add `"sheets-ui.js"` to the file loop and `"Google Sheets"` to `ALLOW`).

**Produces:** `CM_PAGES.sheets`, `sheetsAuto()`.

- [ ] **Step 1: `public/sheets-ui.js`:**

```js
/* Google Sheets: setup screen and automatic sending. Settings live on the server
 * only, so nothing here is written to browser storage. */
var sheets = sheetsFresh('');
function sheetsFresh(account) { return { account: account, data: null, message: '', busy: false, at: 0, timer: null }; }
function sheetsMine() {
  if (sheets.account !== prefsAccount()) { clearTimeout(sheets.timer); sheets = sheetsFresh(prefsAccount()); }
  return sheets;
}
function sheetsActive() { return document.getElementById('p-sheets').classList.contains('active'); }
function sheetsProblem(e) {
  if (!e.status) return t('No internet connection. Try again when you are online.');
  if (e.status === 401) return t('Log in again to use sheet sync.');
  if (e.message === 'wrong-secret') return t('Wrong secret code. Copy the script again and deploy it again.');
  if (e.message === 'busy') return t('The sheet is busy. Try again shortly.');
  if (e.status === 422) return t('Use the web app address that starts with https://script.google.com and ends with /exec.');
  return e.message;   // short message from the server or the script
}
/* One call for this account; null if the account changed meanwhile. */
async function sheetsCall(method, path, body) {
  var mine = sheetsMine(), out = await api(method, path, body);
  return mine === sheetsMine() ? out : null;
}
async function sheetsLoad() {
  var mine = sheetsMine();
  try { var data = await sheetsCall('GET', '/sheets'); if (data) mine.data = data; }
  catch (e) { mine.message = sheetsProblem(e); }
  sheetsDraw();
}
function sheetsStatusHtml(d) {
  var when = d.last_sent_at ? new Date(d.last_sent_at).toLocaleString(appLocale()) : t('Never');
  return '<div class="set-list">' + mnLine(t('Last sent'), escHtml(when)) + mnLine(t('Records waiting'), Number(d.waiting) || 0) + '</div>'
    + (d.last_error ? '<div class="card" style="margin-bottom:12px;color:var(--red)">' + escHtml(sheetsProblem({ status: 502, message: d.last_error })) + '</div>' : '');
}
function sheetsDraw() {
  if (!sheetsActive()) return;
  var s = sheetsMine(), box = document.getElementById('sheets-box'), head = cmHead('Google Sheets', 'money-settings');
  var message = s.message ? '<div class="card" style="margin-bottom:12px" role="status">' + escHtml(s.message) + '</div>' : '';
  if (!cloudSignedIn()) { box.innerHTML = head + '<div class="card">' + t('Log in with an account to use sheet sync.') + '</div>'; translateDom(box); return; }
  if (!s.data) { box.innerHTML = head + (message || '<div class="card">' + t('Checking…') + '</div>'); translateDom(box); return; }
  var d = s.data, off = s.busy ? ' disabled' : '';
  box.innerHTML = head + message
    + '<div class="card cm-form" style="margin-bottom:12px"><b>' + t('Set up') + '</b><ol style="margin:0;padding-left:18px">'
    + [t('Make a copy of your sheet and test there first.'), t('Copy the script below.'),
       t('In the sheet, open Extensions, then Apps Script. Paste the script and save.'),
       t('Choose Deploy, New deployment, Web app. Execute as yourself, access for anyone.'),
       t('Paste the web app address here, save, and test the connection.'),
       t('Before switching to your real sheet, delete test records in the app.')].map(function (x) { return '<li>' + x + '</li>'; }).join('')
    + '</ol><button class="btn-ghost" onclick="sheetsCopy()">' + t('Copy script') + '</button>'
    + '<textarea class="f-input" id="sheets-script" rows="6" readonly style="display:none" translate="no"></textarea>'
    + '<div class="nr-desc">' + t('Keep the address and the script private.') + '</div></div>'
    + '<div class="card cm-form" style="margin-bottom:12px"><label class="f-label" for="sheets-url">' + t('Web app address') + '</label><input class="f-input" id="sheets-url" type="url" autocomplete="off" maxlength="300" placeholder="https://script.google.com/macros/s/…/exec">'
    + '<label class="f-label" for="sheets-since">' + t('Send records dated from') + '</label><input class="f-input" id="sheets-since" type="date">'
    + '<label class="set-row">' + t('Sync on') + '<span class="switch"><input type="checkbox" id="sheets-on"><span></span></span></label>'
    + '<div class="ag-error"></div><button class="btn-primary" style="width:100%"' + off + ' onclick="sheetsSave()">' + t('Save changes') + '</button>'
    + '<button class="btn-ghost"' + off + ' onclick="sheetsTest()">' + t('Test connection') + '</button>'
    + '<button class="btn-ghost"' + off + ' onclick="sheetsSend()">' + t('Send now') + '</button></div>'
    + sheetsStatusHtml(d)
    + '<div class="nr-desc">' + t('Only ChipsMe sales and payments are sent. Editing or deleting in the app does not change the sheet.') + '</div>';
  var form = s.form || { url: d.url, since: d.since || today(), enabled: d.enabled };
  document.getElementById('sheets-url').value = form.url;
  document.getElementById('sheets-since').value = form.since;
  document.getElementById('sheets-on').checked = form.enabled;
  translateDom(box);
}
CM_PAGES.sheets = function () { var s = sheetsMine(); s.message = ''; s.form = null; sheetsDraw(); if (cloudSignedIn()) sheetsLoad(); };
function sheetsForm() {
  return { url: cmVal('sheets-url'), since: cmVal('sheets-since') || today(), enabled: document.getElementById('sheets-on').checked };
}
/* Runs one button's work; what the owner typed survives the redraw. */
async function sheetsDo(work) {
  var s = sheetsMine();
  if (s.busy || !s.data) return;
  s.form = sheetsForm(); s.busy = true; s.message = ''; sheetsDraw();
  try { await work(s); } catch (e) { s.message = sheetsProblem(e); }
  s.busy = false; sheetsDraw();
}
function sheetsSave() {
  return sheetsDo(async function (s) {
    var data = await sheetsCall('PUT', '/sheets', s.form);
    if (!data) return;
    s.data = data; s.form = null; s.message = t('Saved');
    if (data.enabled) sheetsAuto();
  });
}
function sheetsTest() {
  return sheetsDo(async function (s) {
    if (s.form.url !== s.data.url) { s.message = t('Save the address first.'); return; }
    if (await sheetsCall('POST', '/sheets/test')) s.message = t('Connected. Your tabs were found.');
  });
}
function sheetsSend() {
  return sheetsDo(async function (s) {
    try {
      var out = await sheetsCall('POST', '/sheets/send');
      if (out) s.message = t('{n} records sent.', { n: out.sent });
    } finally {
      var data = await sheetsCall('GET', '/sheets');
      if (data) s.data = data;
    }
  });
}
function sheetsCopy() {
  var s = sheetsMine();
  if (!s.data) return;
  var secret = s.data.secret;
  var source = fetch('/sheets-script.gs').then(function (r) { if (!r.ok) throw new Error(); return r.text(); })
    .then(function (text) { return text.split('__SECRET__').join(secret); });
  var show = function () {   // clipboard refused: show it to copy by hand
    source.then(function (text) { var box = document.getElementById('sheets-script'); if (!box) return; box.style.display = ''; box.value = text; box.select(); })
      .catch(function () { toast(t('Could not load the script.'), '⚠️'); });
  };
  // Safari allows copying only when started by the tap, so hand the clipboard a promise.
  try {
    navigator.clipboard.write([new ClipboardItem({ 'text/plain': source.then(function (text) { return new Blob([text], { type: 'text/plain' }); }) })])
      .then(function () { toast(t('Script copied')); }, show);
  } catch (e) { show(); }
}
/* After records reach the server: send them on, at most once every 15 seconds. */
function sheetsAuto() {
  var s = sheetsMine();
  if (s.timer || !cloudSignedIn() || !navigator.onLine) return;
  s.timer = setTimeout(async function () {
    s.timer = null;
    if (s !== sheetsMine() || !cloudSignedIn()) return;
    s.at = Date.now();
    try {
      if (!s.data) { var data = await sheetsCall('GET', '/sheets'); if (!data) return; s.data = data; }
      if (!s.data.enabled) return;
      var out = await sheetsCall('POST', '/sheets/send');
      if (out && out.sent && out.waiting) sheetsAuto();
    } catch (e) { if (e.status === 409) s.data = null; }   // switched off elsewhere; the screen shows errors
  }, Math.max(0, 15000 - (Date.now() - s.at)));
}
```

- [ ] **Step 2: hooks.**
  - `public/chipsme-ui.js`, in `cmSync`, after the `runDetector` line inside `then`: `if (ok && typeof sheetsAuto === 'function') sheetsAuto();`
  - `public/money-ui.js`, in `CM_PAGES['money-settings']`, append to the markup after the "Set starting balance" card: `+ '<div class="set-list">' + cmRow('ti-table', 'Google Sheets', "nav('sheets',null)") + '</div>'`
  - `public/index.html`: `<script src="sheets-ui.js"></script>` after `commands-ui.js`; container `<div id="p-sheets" class="page"><div class="form-narrow" id="sheets-box"></div></div>` before `<div id="p-money"`; `PINFO`: `sheets: {title:'Google Sheets', sub:'Send ChipsMe records to your sheet'},`; add `|| id === 'sheets'` to the `cmRender` condition in `nav()`; add `'sheets'` to `PROFILE_PAGES` and `'p-sheets'` to the `forms` list in `cloudRefreshViews`.
  - The `sheetsForm` guard: the sync inside `cmRender` runs `sheetsAuto`, which must not redraw the screen (it does not call `sheetsDraw`).
- [ ] **Step 3:** French for every missing string and for `'Send ChipsMe records to your sheet'`; run the extractor until `0 missing`.
- [ ] **Step 4:** All tests, `node --check`. Commit "Add the Google Sheets screen and automatic sending".

---

### Task 4: Install files, update fix and honest banner

**Files:** create `public/icons/icon-192.png`, `icon-512.png`, `apple-touch-180.png`, `test_install.mjs`; modify `public/manifest.json`, `public/index.html`, `public/service-worker.js`.

- [ ] **Step 1: Failing test** `test_install.mjs`:

```js
// Run with: node --test test_install.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const file = (p) => new URL('./public' + p, import.meta.url);
const read = (p) => readFileSync(file(p), 'utf8');
const html = read('/index.html'), manifest = JSON.parse(read('/manifest.json')), worker = read('/service-worker.js');

test('icons exist at the sizes they claim', () => {
  for (const icon of manifest.icons) {
    const png = readFileSync(file(icon.src));
    assert.equal(png.subarray(1, 4).toString(), 'PNG', icon.src);
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes, icon.src);
  }
  assert.ok(manifest.icons.some((i) => i.sizes === '192x192') && manifest.icons.some((i) => i.sizes === '512x512'));
});
test('the page links the files, not embedded data', () => {
  assert.match(html, /<link rel="manifest" href="\/manifest\.json">/);
  assert.match(html, /<link rel="apple-touch-icon" href="\/icons\/apple-touch-180\.png">/);
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.shortcuts, undefined);
});
test('everything precached exists, and every script the page loads is precached', () => {
  const list = [...worker.match(/const PRECACHE = \[([\s\S]*?)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  for (const p of list) assert.ok(p === '/' || existsSync(file(p)), p);
  for (const m of html.matchAll(/<script src="([a-z-]+\.js)"/g)) assert.ok(list.includes('/' + m[1]), m[1]);
});
test('the worker answers from its current cache only', () => {
  assert.doesNotMatch(worker, /caches\.match\(/);
});
```
- [ ] **Step 2:** run — fails.
- [ ] **Step 3: icons.** Run once from the repo root (script in the scratch folder, not committed): read `public/index.html`; decode the base64 PNG in the `apple-touch-icon` link into `public/icons/apple-touch-180.png`; decode the manifest data URL, and write its `192x192` and `512x512` icons to `icon-192.png` and `icon-512.png`; then replace the two `<link>` lines with `<link rel="apple-touch-icon" href="/icons/apple-touch-180.png">` and `<link rel="manifest" href="/manifest.json">`. Check the PNG header sizes; if the embedded apple icon is not 180×180, name the file and links after its real size.
- [ ] **Step 4: `public/manifest.json`:** `background_color` and `theme_color` `"#EEF0F3"`; delete `shortcuts`; icons: 192 and 512 each once with `"purpose": "any"` and once with `"purpose": "maskable"`, plus the apple icon entry.
- [ ] **Step 5: `public/service-worker.js`:** `spendwise-v7`; add to `PRECACHE` `'/sheets-ui.js'`, `'/sheets-script.gs'`, `'/icons/icon-192.png'`, `'/icons/icon-512.png'`, `'/icons/apple-touch-180.png'`; replace the `respondWith` body:

```js
  e.respondWith(
    caches.open(CACHE).then(cache => cache.match(e.request).then(cached => {
      const network = fetch(e.request).then(res => {
        if (res.ok) cache.put(e.request, res.clone());
        return res;
      }).catch(() => cached);
      return cached || network;
    }))
  );
```
- [ ] **Step 6: banner.** In the offline-bar script of `index.html` replace `onOnline` with:

```js
  function onOnline() {
    getEls(); if(!bar) return;
    document.body.classList.remove('is-offline');
    if (!cloudSignedIn()) { bar.style.display = 'none'; return; }   // guests have nothing to sync
    bar.style.display = 'block';
    bar.className = 'syncing';
    icon.innerHTML = '<i class="ti ti-refresh" aria-hidden="true"></i>';
    text.textContent = t('Back online — syncing your data...');
  }
  /* Called with the real outcome of the sync that follows a reconnect. */
  window.offlineBarResult = function(ok, waiting) {
    getEls(); if (!bar || bar.style.display === 'none' || bar.className !== 'syncing') return;
    var done = ok && !waiting;
    bar.className = done ? 'synced' : '';
    icon.innerHTML = '<i class="ti ti-' + (done ? 'circle-check' : 'alert-triangle') + '" aria-hidden="true"></i>';
    text.textContent = done ? t('All data synced successfully!')
      : waiting ? t('{n} changes still waiting to sync.', { n: waiting })
      : t('Could not sync yet. Your changes are saved on this device.');
    setTimeout(function() { if(bar) bar.style.display = 'none'; }, done ? 2500 : 6000);
  };
```
Replace `_netGoOnline`'s sync part:

```js
  // Two-way sync with the cloud if signed in; records of both kinds
  Promise.all([cloudSync(), cmStore.sync()]).then(function(done) {
    var ok = done[0] && done[1];
    offlineBarResult(ok, cmStore.unsynced() + pendingDeletes().length);
    if (!done[0]) { _updateNetDot(true); return; }
    cloudRefreshViews();
    _updateNetDot(true, t(ok ? 'Synced ✓' : 'Online'));
    _netSyncTimer = setTimeout(function() { _updateNetDot(true); }, 3000);
  });
```
- [ ] **Step 7:** French for the two new banner strings; tests, `node --check`, `0 missing`. Commit "Make the app installable and report sync honestly".

---

### Task 5: Browser check, review, preview

- [ ] Local server and browser, with the sheet calls faked in the page: setup screen, copy fallback, save/test/send messages, guest and offline states, account switch during a call, French, 375 px, reconnect banner results.
- [ ] All tests; one independent review of `git diff main..HEAD`; fix findings.
- [ ] `README.md`: feature lines, sheet setup, `node --test test_sheets_script.mjs` and `test_install.mjs`, new files in Structure.
- [ ] Scan branch history for private details; push the branch; on the preview check files, manifest and icons, 401 answers, service worker; no accounts created there.
- [ ] Owner tests on a **copy** of the sheet from the preview (preview uses the live database), then installs the app on the phone.

### Task 6: Go live (owner's OK only)

- [ ] Fast-forward `main`, push, verify deployment, logs and one-reload update, give the rollback note (do not roll back to a deployment older than stage 3 that holds the AI key).
