# iPhone Notifications and Savings Cashback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add each day's savings cashback and send the owner a morning cashback notification and an evening ChipsMe summary on their iPhone.

**Architecture:** Two daily Vercel cron jobs call the FastAPI app, which computes from the database and sends Web Push messages to registered devices. `notify.py` holds the pure logic and the sending; the routes stay in `app.py`; a new screen registers the device and saves the cashback rate.

**Tech Stack:** FastAPI, SQLAlchemy Core, `pywebpush`, vanilla JavaScript, service worker, pytest, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-01-notifications-design.md`

## Global Constraints

- The repository is public: no real names or money figures in code, tests or docs. The cashback rate has no built-in value.
- Morning cron `0 7 * * *`, evening cron `0 19 * * *` (UTC); a day is the date in UTC+1.
- Cashback = balance × rate ÷ 100 ÷ 365, rounded to two decimals; id `cashback-<date>`; entity `savings`, type `cashback`.
- Cron routes need `Authorization: Bearer <CRON_SECRET>` and refuse everything when it is unset.
- Device addresses: HTTPS push services of Apple, Google, Mozilla and Microsoft only; at most five devices per account.
- Every new UI string has a French entry; `tools/i18n_extract.py` reports `0 missing`.
- Service worker cache becomes `spendwise-v13`.
- Work on branch `feature/notifications`. No push to `main` without the owner's OK.
- Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

---

### Task 1: Push logic

**Files:**
- Create: `notify.py`, `test_notify.py`
- Modify: `requirements.txt`

**Interfaces:**
- Produces: `new_keys() -> {"private","public"}`; `allowed_endpoint(url) -> bool`; `cashback(balance, rate) -> float`; `amount(value, lang) -> str`; `morning_message(lang, added, balance)`, `evening_message(lang, day)`, `test_message(lang)`, each `-> (title, body)`; `day` has `sales_count, packets, sales, profit, losses`; `send(private_key, device, title, body) -> "sent"|"gone"|"failed"` where `device` has `endpoint, p256dh, auth`.

- [ ] **Step 1: Add** `pywebpush>=2.0` to `requirements.txt` and run `.venv/Scripts/python -m pip install -r requirements.txt` (downloads `pywebpush` and what it needs from PyPI).

- [ ] **Step 2: Write the failing tests**, `test_notify.py`:

```python
"""Run with: python -m pytest -q"""
import base64
import os
from types import SimpleNamespace

import pytest
import requests
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

import notify

APPLE = "https://web.push.apple.com/QABC-def_123"


def device(endpoint=APPLE):
    """A device with real-looking keys, as a browser would make them."""
    public = ec.generate_private_key(ec.SECP256R1()).public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return {"endpoint": endpoint, "p256dh": notify.b64(public), "auth": notify.b64(os.urandom(16))}


@pytest.mark.parametrize("url", [
    APPLE, "https://fcm.googleapis.com/fcm/send/abc:def", "https://updates.push.services.mozilla.com/wpush/v2/x",
    "https://wns2-par02p.notify.windows.com/w/?token=a%2Bb", "https://web.push.apple.com:443/x"])
def test_push_service_addresses_are_accepted(url):
    assert notify.allowed_endpoint(url)


@pytest.mark.parametrize("url", [
    "http://web.push.apple.com/x", "https://evil.example/x", "https://web.push.apple.com.evil.example/x",
    "https://evil.example\\@web.push.apple.com/x", "https://user@web.push.apple.com/x",
    "https://evil.example/?https://web.push.apple.com/x", "https://web.push.apple.com:8443/x",
    "https://push.apple.com.evil/x", "https://169.254.169.254/x", APPLE + "\n", ""])
def test_other_addresses_are_refused(url):
    assert not notify.allowed_endpoint(url)


def test_cashback_is_one_day_of_the_yearly_rate():
    assert notify.cashback(100000, 3.5) == 9.59
    assert notify.cashback(0, 3.5) == notify.cashback(-5, 3.5) == notify.cashback(100000, 0) == 0


def test_messages_in_both_languages():
    assert notify.amount(1234567, "en") == "1 234 567" and notify.amount(9.5, "fr") == "9,50"
    assert notify.morning_message("en", 9.59, 100009.59)[1] == "+9.59 FCFA added. Savings: 100 009.59 FCFA."
    day = {"sales_count": 2, "packets": 5, "sales": 10000, "profit": -1000, "losses": 2000}
    assert notify.evening_message("en", day)[1] == (
        "5 packets sold, 10 000 FCFA sales, -1 000 FCFA profit. Losses: 2 000 FCFA.")
    quiet = {"sales_count": 0, "packets": 0, "sales": 0, "profit": 0, "losses": 0}
    assert notify.evening_message("en", quiet)[1] == "No sales recorded today."
    assert notify.evening_message("fr", quiet)[1] == "Aucune vente enregistrée aujourd’hui."


def fake_post(monkeypatch, status=201, error=None):
    calls = []

    def post(url, *args, **kwargs):
        calls.append(url)
        if error:
            raise error
        return SimpleNamespace(status_code=status, reason="x", text="", headers={}, json=lambda: None)

    monkeypatch.setattr(requests, "post", post)
    return calls


def test_the_library_accepts_our_keys_and_posts_to_the_device(monkeypatch):
    keys, calls = notify.new_keys(), fake_post(monkeypatch)
    assert len(base64.urlsafe_b64decode(keys["public"] + "=")) == 65
    assert notify.send(keys["private"], device(), "Title", "Body") == "sent"
    assert calls == [APPLE]


@pytest.mark.parametrize("status,result", [(404, "gone"), (410, "gone"), (429, "failed"), (500, "failed")])
def test_send_results(monkeypatch, status, result):
    fake_post(monkeypatch, status=status)
    assert notify.send(notify.new_keys()["private"], device(), "T", "B") == result


def test_send_never_raises_and_never_calls_another_address(monkeypatch):
    calls = fake_post(monkeypatch, error=requests.ConnectionError("down"))
    key = notify.new_keys()["private"]
    assert notify.send(key, device(), "T", "B") == "failed"
    assert notify.send(key, {**device(), "p256dh": "bad"}, "T", "B") == "failed"
    assert notify.send(key, device("https://evil.example/x"), "T", "B") == "gone"
    assert calls == [APPLE]
```

- [ ] **Step 3: Run** `.venv/Scripts/python -m pytest -q test_notify.py`. Expected: FAIL, `No module named 'notify'`.

- [ ] **Step 4: Write** `notify.py`:

```python
"""Web Push and the daily messages. Database access stays in app.py."""
import base64
import json
import re

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from pywebpush import WebPushException, webpush

SUBJECT = "https://spendwise-29.vercel.app"   # who sends, as the push services require
# Only real push services, so a made-up address cannot make the server call elsewhere.
ENDPOINT = re.compile(
    r"https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com"
    r"|[a-z0-9-]+(\.[a-z0-9-]+)*\.(push\.apple\.com|notify\.windows\.com))"
    r"(:443)?/[A-Za-z0-9._~:/?=&%+!,;-]*")


def b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def new_keys() -> dict:
    key = ec.generate_private_key(ec.SECP256R1())
    private = key.private_bytes(serialization.Encoding.DER, serialization.PrivateFormat.PKCS8,
                                serialization.NoEncryption())
    public = key.public_key().public_bytes(serialization.Encoding.X962,
                                           serialization.PublicFormat.UncompressedPoint)
    return {"private": b64(private), "public": b64(public)}


def allowed_endpoint(url: str) -> bool:
    return ENDPOINT.fullmatch(url) is not None


def cashback(balance: float, rate: float) -> float:
    return round(balance * rate / 100 / 365 + 1e-9, 2) if balance > 0 and rate > 0 else 0


def amount(value: float, lang: str) -> str:
    text = f"{value:,.2f}".replace(",", " ")
    if text.endswith(".00"):
        text = text[:-3]
    return text.replace(".", ",") if lang == "fr" else text


def morning_message(lang: str, added: float, balance: float) -> tuple:
    a, b = amount(added, lang), amount(balance, lang)
    if lang == "fr":
        return "Cashback épargne", f"+{a} FCFA ajoutés. Épargne : {b} FCFA."
    return "Savings cashback", f"+{a} FCFA added. Savings: {b} FCFA."


def evening_message(lang: str, day: dict) -> tuple:
    fr = lang == "fr"
    title = "ChipsMe aujourd’hui" if fr else "ChipsMe today"
    if not day["sales_count"] and not day["losses"]:
        return title, "Aucune vente enregistrée aujourd’hui." if fr else "No sales recorded today."
    packets, sales, profit, losses = (amount(day[k], lang) for k in ("packets", "sales", "profit", "losses"))
    if fr:
        body = f"{packets} paquets vendus, {sales} FCFA de ventes, {profit} FCFA de bénéfice."
        extra = f" Pertes : {losses} FCFA."
    else:
        body = f"{packets} packets sold, {sales} FCFA sales, {profit} FCFA profit."
        extra = f" Losses: {losses} FCFA."
    return title, body + (extra if day["losses"] else "")


def test_message(lang: str) -> tuple:
    return "SpendWise", "Les notifications fonctionnent." if lang == "fr" else "Notifications work."


test_message.__test__ = False   # not a pytest test


def send(private_key: str, device: dict, title: str, body: str) -> str:
    """"sent", "gone" (to be forgotten) or "failed". Never raises."""
    if not allowed_endpoint(device["endpoint"]):
        return "gone"
    try:
        webpush(subscription_info={"endpoint": device["endpoint"],
                                   "keys": {"p256dh": device["p256dh"], "auth": device["auth"]}},
                data=json.dumps({"title": title, "body": body}), vapid_private_key=private_key,
                vapid_claims={"sub": SUBJECT}, ttl=43200, timeout=10)
    except WebPushException as e:
        return "gone" if getattr(e.response, "status_code", None) in (404, 410) else "failed"
    except Exception:   # bad device keys or no network must not stop the other devices
        return "failed"
    return "sent"
```

- [ ] **Step 5: Run** `.venv/Scripts/python -m pytest -q test_notify.py`. Expected: PASS. If the library does not post through `requests.post`, read its installed `WebPusher.send` and patch the method it uses; the assertions stay.
- [ ] **Step 6: Commit** `git add notify.py test_notify.py requirements.txt` with message `Add web push and the daily messages`.

---

### Task 2: Server routes and jobs

**Files:**
- Modify: `app.py`
- Test: `test_app.py` (appended)

**Interfaces:**
- Consumes: Task 1.
- Produces: `GET /api/push` → `{public_key, devices, cashback: {enabled, rate}}`; `POST /api/push/subscribe` `{endpoint, keys: {p256dh, auth}, lang}`; `POST /api/push/unsubscribe` `{endpoint}`; `POST /api/push/test` → `{sent}`; `PUT /api/push/cashback` `{enabled, rate}`; `GET /api/cron/morning|evening` → `{day, accounts, done, failed}`.

- [ ] **Step 1: Write the failing tests** at the end of `test_app.py`:

```python
# ── Notifications and cashback ───────────────────────────────────────────────

APPLE = "https://web.push.apple.com/"


def subscribe(token, name="d1", lang="en"):
    return client.post("/api/push/subscribe", headers=auth(token), json={
        "endpoint": APPLE + name, "keys": {"p256dh": "p" * 87, "auth": "a" * 22}, "lang": lang,
        "expirationTime": None})


@pytest.fixture
def pushed(monkeypatch):
    """Records what would be sent; results can be set per address."""
    sent, results = [], {}

    def fake(key, device, title, body):
        sent.append((device["endpoint"], title, body))
        return results.get(device["endpoint"], "sent")

    monkeypatch.setattr(srv.notify, "send", fake)
    monkeypatch.setenv("CRON_SECRET", "cron-test-secret")
    with srv.engine.begin() as conn:   # other tests' accounts must not take part
        for table in ("push_devices", "push_sent"):
            conn.execute(text(f"DELETE FROM {table}"))
        conn.execute(text("DELETE FROM prefs WHERE key = 'cashback'"))
    return SimpleNamespace(sent=sent, results=results)


def cron(job, secret="cron-test-secret"):
    return client.get(f"/api/cron/{job}", headers={"Authorization": f"Bearer {secret}"})


def savings(token, *records):
    client.put("/api/ledger", headers=auth(token), json=[
        {"offline_id": oid, "entity": "savings", "entry_type": kind, "amount": value, "date": "2026-01-01"}
        for oid, kind, value in records])


def cashback_rows(token):
    return [r for r in client.get("/api/ledger", headers=auth(token)).json() if r["entry_type"] == "cashback"]


def cashback_on(token, rate=3.5, enabled=True):
    return client.put("/api/push/cashback", headers=auth(token), json={"enabled": enabled, "rate": rate})


def test_push_settings(token, pushed):
    h = auth(token)
    first = client.get("/api/push", headers=h).json()
    assert first["devices"] == 0 and first["cashback"] == {"enabled": False, "rate": 0}
    assert len(first["public_key"]) > 80 and client.get("/api/push", headers=h).json()["public_key"] == first["public_key"]
    assert cashback_on(token, rate=0).status_code == 422 and cashback_on(token, rate=101).status_code == 422
    assert cashback_on(token).status_code == 200
    assert client.get("/api/push", headers=h).json()["cashback"] == {"enabled": True, "rate": 3.5}
    assert "cashback" not in client.get("/api/prefs", headers=h).json()
    assert client.get("/api/push").status_code == 401


def test_push_devices_are_limited_validated_and_move_with_the_login(token, pushed):
    bad = client.post("/api/push/subscribe", headers=auth(token), json={
        "endpoint": "https://evil.example/x", "keys": {"p256dh": "p" * 87, "auth": "a" * 22}})
    assert bad.status_code == 422
    for i in range(7):
        assert subscribe(token, f"d{i}").status_code == 200
    assert client.get("/api/push", headers=auth(token)).json()["devices"] == 5
    other = signup().json()["token"]
    subscribe(other, "d6")
    assert client.get("/api/push", headers=auth(token)).json()["devices"] == 4
    client.post("/api/push/unsubscribe", headers=auth(token), json={"endpoint": APPLE + "d6"})
    assert client.get("/api/push", headers=auth(other)).json()["devices"] == 1   # not someone else's


def test_push_test_sends_and_forgets_gone_devices(token, pushed):
    h = auth(token)
    assert client.post("/api/push/test", headers=h).status_code == 409
    subscribe(token, "ok")
    subscribe(token, "old", lang="fr")
    pushed.results[APPLE + "old"] = "gone"
    assert client.post("/api/push/test", headers=h).json() == {"sent": 1}
    assert client.get("/api/push", headers=h).json()["devices"] == 1
    assert ("SpendWise", "Les notifications fonctionnent.") in [s[1:] for s in pushed.sent]


def test_cron_needs_the_secret(pushed, monkeypatch):
    assert cron("morning", "wrong").status_code == 401
    assert client.get("/api/cron/evening").status_code == 401
    monkeypatch.delenv("CRON_SECRET")
    assert cron("morning", "").status_code == 401
    monkeypatch.setenv("CRON_SECRET", "cron-test-secret")
    assert cron("noon").status_code == 422


def test_morning_adds_cashback_once_a_day(token, pushed):
    savings(token, ("a", "deposit", 110000), ("b", "withdraw", 10000))
    cashback_on(token)
    subscribe(token)
    idle = signup().json()["token"]
    savings(idle, ("c", "deposit", 100000))
    assert cron("morning").json()["done"] == 1
    assert cron("morning").json()["done"] == 0
    row, = cashback_rows(token)
    assert (row["amount"], row["entity"], row["offline_id"]) == (9.59, "savings", "cashback-" + srv.local_day())
    assert cashback_rows(idle) == []
    assert [s[2] for s in pushed.sent] == ["+9.59 FCFA added. Savings: 100 009.59 FCFA."]
    client.delete("/api/ledger/" + row["offline_id"], headers=auth(token))
    cron("morning")
    assert [r["deleted"] for r in cashback_rows(token)] == [True] and len(pushed.sent) == 1


def test_morning_without_savings_or_device(token, pushed):
    cashback_on(token)
    assert cron("morning").json() == {"day": srv.local_day(), "accounts": 1, "done": 0, "failed": 0}
    savings(token, ("a", "deposit", 100000))
    assert cron("morning").json()["done"] == 1 and pushed.sent == []   # added although no device


def test_evening_sums_todays_chipsme_once(token, pushed):
    day = srv.local_day()
    base = {"date": day, "product_key": "mini", "quantity": 0, "amount": 0, "unit_profit": 0}
    client.put("/api/ledger", headers=auth(token), json=[
        {**base, "offline_id": "s1", "entry_type": "sale", "quantity": 5, "amount": 10000, "unit_profit": 200},
        {**base, "offline_id": "l1", "entry_type": "loss", "quantity": 1, "amount": 2000},
        {**base, "offline_id": "s2", "entry_type": "sale", "quantity": 9, "amount": 9, "import_id": "imp"},
        {**base, "offline_id": "s3", "entry_type": "sale", "quantity": 9, "amount": 9, "date": "2000-01-01"},
        {**base, "offline_id": "s4", "entry_type": "sale", "quantity": 9, "amount": 9}])
    client.delete("/api/ledger/s4", headers=auth(token))
    subscribe(token)
    assert cron("evening").json()["done"] == 1
    assert cron("evening").json()["done"] == 0
    assert [s[2] for s in pushed.sent] == [
        "5 packets sold, 10 000 FCFA sales, -1 000 FCFA profit. Losses: 2 000 FCFA."]


def test_one_failing_account_does_not_stop_the_others(pushed, monkeypatch):
    for name in ("one", "two"):
        subscribe(signup().json()["token"], name)

    def flaky(key, device, title, body):
        if device["endpoint"].endswith("one"):
            raise RuntimeError("boom")
        return "sent"

    monkeypatch.setattr(srv.notify, "send", flaky)
    answer = cron("evening").json()
    assert (answer["done"], answer["failed"]) == (1, 1)
```

- [ ] **Step 2: Run** `.venv/Scripts/python -m pytest -q test_app.py -k "push or cron or morning or evening or failing"`. Expected: FAIL.

- [ ] **Step 3: Edit `app.py`.**
  - Imports: add `import logging`, add `timedelta` to the `datetime` import, add `import notify` beside the `sheet_tables` import.
  - Append to `SCHEMA`:

```python
    """CREATE TABLE IF NOT EXISTS app_secrets (key TEXT PRIMARY KEY, value TEXT NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS push_devices (
        endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL, p256dh TEXT NOT NULL,
        auth TEXT NOT NULL, lang TEXT NOT NULL, updated_at TEXT NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS push_sent (
        user_id TEXT NOT NULL, kind TEXT NOT NULL, day TEXT NOT NULL,
        PRIMARY KEY (user_id, kind, day))""",
```

  - `get_prefs`: replace `if key != "sheets"}` with `if key not in ("sheets", "cashback")}`.
  - `ENTRY_TYPES`: `"savings": {"deposit", "withdraw", "cashback"},`.
  - Insert before `# ── Local dev only`:

```python
# ── Notifications and savings cashback ───────────────────────────────────────
# Two daily cron jobs add the cashback and push the messages.

MAX_DEVICES = 5


def local_day() -> str:
    return (datetime.now(timezone.utc) + timedelta(hours=1)).date().isoformat()   # Cameroon, UTC+1


def one_value(conn, sql: str, **values):
    return conn.execute(text(sql), values).scalar()


def push_keys() -> dict:
    """Made once and kept in the database; two first requests end with the same pair."""
    read = "SELECT value FROM app_secrets WHERE key = 'push'"
    with engine.begin() as conn:
        raw = one_value(conn, read)
        if not raw:
            conn.execute(text("INSERT INTO app_secrets (key, value) VALUES ('push', :v) "
                              "ON CONFLICT (key) DO NOTHING"), {"v": json.dumps(notify.new_keys())})
            raw = one_value(conn, read)
    return json.loads(raw)


def load_cashback(conn, user_id: str) -> dict:
    raw = one_value(conn, "SELECT value FROM prefs WHERE user_id = :u AND key = 'cashback'", u=user_id)
    return json.loads(raw) if raw else {"enabled": False, "rate": 0}


class PushKeys(BaseModel):
    p256dh: str = Field(min_length=20, max_length=200, pattern=r"^[A-Za-z0-9_=-]+$")
    auth: str = Field(min_length=8, max_length=100, pattern=r"^[A-Za-z0-9_=-]+$")


class EndpointIn(BaseModel):
    endpoint: str = Field(max_length=1000)


class DeviceIn(EndpointIn):
    keys: PushKeys
    lang: Literal["en", "fr"] = "en"

    @model_validator(mode="after")
    def address_is_a_push_service(self):
        if not notify.allowed_endpoint(self.endpoint):
            raise ValueError("This push service is not supported")
        return self


class CashbackIn(BaseModel):
    enabled: bool = False
    rate: float = Field(0, ge=0, le=100, allow_inf_nan=False)

    @model_validator(mode="after")
    def rate_needed(self):
        if self.enabled and self.rate <= 0:
            raise ValueError("Enter a rate above 0")
        return self


def device_count(conn, user_id: str) -> int:
    return one_value(conn, "SELECT COUNT(*) FROM push_devices WHERE user_id = :u", u=user_id)


def push_to(user_id: str, message) -> int:
    """message(lang) gives (title, body). Sends to each device; returns how many were accepted."""
    with engine.connect() as conn:
        devices = [dict(r) for r in conn.execute(text(
            "SELECT endpoint, p256dh, auth, lang FROM push_devices WHERE user_id = :u"), {"u": user_id}).mappings()]
    sent = 0
    key = push_keys()["private"] if devices else ""
    for device in devices:
        result = notify.send(key, device, *message(device["lang"]))
        sent += result == "sent"
        if result == "gone":
            with engine.begin() as conn:
                conn.execute(text("DELETE FROM push_devices WHERE endpoint = :e"), {"e": device["endpoint"]})
    return sent


@app.get("/api/push")
def push_get(user: User):
    key = push_keys()["public"]
    with engine.connect() as conn:
        return {"public_key": key, "devices": device_count(conn, user["id"]),
                "cashback": load_cashback(conn, user["id"])}


@app.post("/api/push/subscribe")
def push_subscribe(body: DeviceIn, user: User):
    with engine.begin() as conn:
        conn.execute(text(
            "INSERT INTO push_devices (endpoint, user_id, p256dh, auth, lang, updated_at) "
            "VALUES (:e, :u, :p, :a, :l, :t) ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, "
            "p256dh = excluded.p256dh, auth = excluded.auth, lang = excluded.lang, updated_at = excluded.updated_at"),
            {"e": body.endpoint, "u": user["id"], "p": body.keys.p256dh, "a": body.keys.auth,
             "l": body.lang, "t": now()})
        conn.execute(text(
            "DELETE FROM push_devices WHERE user_id = :u AND endpoint NOT IN (SELECT endpoint FROM push_devices "
            "WHERE user_id = :u ORDER BY updated_at DESC, endpoint LIMIT :n)"), {"u": user["id"], "n": MAX_DEVICES})
    return {"ok": True}


@app.post("/api/push/unsubscribe")
def push_unsubscribe(body: EndpointIn, user: User):
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM push_devices WHERE user_id = :u AND endpoint = :e"),
                     {"u": user["id"], "e": body.endpoint})
    return {"ok": True}


@app.post("/api/push/test")
def push_test(user: User):
    with engine.connect() as conn:
        if not device_count(conn, user["id"]):
            raise HTTPException(409, "Turn on notifications first")
    return {"sent": push_to(user["id"], notify.test_message)}


@app.put("/api/push/cashback")
def push_cashback(body: CashbackIn, user: User):
    with engine.begin() as conn:
        conn.execute(text(
            "INSERT INTO prefs (user_id, key, value, updated_at) VALUES (:u, 'cashback', :v, :t) "
            "ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"),
            {"u": user["id"], "v": json.dumps(body.model_dump()), "t": now()})
    return body.model_dump()


def morning_job(user_id: str, day: str) -> bool:
    """Adds today's cashback. The id holds the date, so a day is added once and stays deleted."""
    with engine.begin() as conn:
        settings = load_cashback(conn, user_id)
        if not settings["enabled"]:
            return False
        balance = one_value(conn, (
            "SELECT COALESCE(SUM(CASE WHEN entry_type = 'withdraw' THEN -amount "
            "WHEN entry_type IN ('deposit', 'cashback') THEN amount ELSE 0 END), 0) "
            "FROM ledger_entries WHERE user_id = :u AND entity = 'savings' AND deleted = 0"), u=user_id)
        added = notify.cashback(balance, settings["rate"])
        if added <= 0:
            return False
        new = conn.execute(text(
            "INSERT INTO ledger_entries (user_id, offline_id, entity, entry_type, product_key, quantity, amount, "
            "paid, unit_profit, contact_id, note, date, import_id, rev, deleted, updated_at) VALUES "
            "(:u, :i, 'savings', 'cashback', '', 0, :a, 0, 0, '', '', :d, '', 0, 0, :t) "
            "ON CONFLICT (user_id, offline_id) DO NOTHING"),
            {"u": user_id, "i": "cashback-" + day, "a": added, "d": day, "t": now()}).rowcount
    if new:
        push_to(user_id, lambda lang: notify.morning_message(lang, added, round(balance + added, 2)))
    return bool(new)


def day_figures(conn, user_id: str, day: str) -> dict:
    rows = conn.execute(text(
        "SELECT entry_type, quantity, amount, unit_profit FROM ledger_entries WHERE user_id = :u "
        "AND deleted = 0 AND COALESCE(entity, '') IN ('', 'chipsme') AND COALESCE(import_id, '') = '' "
        "AND date = :d AND entry_type IN ('sale', 'loss')"), {"u": user_id, "d": day}).mappings().all()
    sales = [r for r in rows if r["entry_type"] == "sale"]
    losses = round(sum(r["amount"] or 0 for r in rows if r["entry_type"] == "loss"), 2)
    gain = sum((r["quantity"] or 0) * (r["unit_profit"] or 0) for r in sales)
    return {"sales_count": len(sales), "packets": round(sum(r["quantity"] or 0 for r in sales), 2),
            "sales": round(sum(r["amount"] or 0 for r in sales), 2), "profit": round(gain - losses, 2),
            "losses": losses}


def evening_job(user_id: str, day: str) -> bool:
    with engine.begin() as conn:
        first = conn.execute(text("INSERT INTO push_sent (user_id, kind, day) VALUES (:u, 'evening', :d) "
                                  "ON CONFLICT (user_id, kind, day) DO NOTHING"), {"u": user_id, "d": day}).rowcount
        if not first:
            return False
        figures = day_figures(conn, user_id, day)
    push_to(user_id, lambda lang: notify.evening_message(lang, figures))
    return True


@app.get("/api/cron/{job}")
def cron(job: Literal["morning", "evening"], authorization: Annotated[str | None, Header()] = None):
    secret = os.environ.get("CRON_SECRET", "")
    if not secret or not hmac.compare_digest((authorization or "").encode(), f"Bearer {secret}".encode()):
        raise HTTPException(401, "Not allowed")
    run = morning_job if job == "morning" else evening_job
    with engine.connect() as conn:
        users = conn.execute(text(
            "SELECT user_id FROM prefs WHERE key = 'cashback'" if job == "morning"
            else "SELECT DISTINCT user_id FROM push_devices")).scalars().all()
    day, done, failed = local_day(), 0, 0
    for user_id in users:   # ponytail: one after another; queue them if there are ever many accounts
        try:
            done += run(user_id, day)
        except Exception:
            logging.exception("%s job failed for one account", job)
            failed += 1
    return {"day": day, "accounts": len(users), "done": done, "failed": failed}
```

- [ ] **Step 4: Run** `.venv/Scripts/python -m pytest -q` (timeout 10 minutes). Expected: PASS.
- [ ] **Step 5: Commit** `git add app.py test_app.py` with message `Add cashback and notification jobs`.

---

### Task 3: Cashback in Savings

**Files:**
- Modify: `public/money.js`, `public/money-ui.js`
- Test: `test_money.mjs`

- [ ] **Step 1: Write the failing test** at the end of `test_money.mjs`:

```js
test('cashback adds to savings and leaves personal money alone', () => {
  const rows = [e('savings', 'deposit', { amount: 1000 }), e('savings', 'cashback', { amount: 0.1 }), e('savings', 'cashback', { amount: 0.2 })];
  assert.equal(MN.savings(rows), 1000.3);
  assert.equal(MN.personal(rows, []), -1000);
});
```

- [ ] **Step 2: Run** `node --test test_money.mjs`. Expected: FAIL.
- [ ] **Step 3: Edit.** In `public/money.js` `savings`:

```js
    return CM.round(total(s, 'deposit') + total(s, 'cashback') - total(s, 'withdraw'));
```

In `public/money-ui.js`: add `cashback: 'Cashback'` to `MN_LABEL`; add after `mnLine`:

```js
/* Cashback comes in cents: show them when a savings figure is not whole. */
function mnExact(n) {
  var currency = (typeof USER_PROFILE !== 'undefined' && USER_PROFILE.currency) || 'FCFA';
  if (Math.round(n) === n || currency !== 'FCFA') return cmMoneyText(n);
  return (n < 0 ? '−' : '') + 'FCFA ' + Math.abs(n).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
```

In `mnList` replace `money(e.amount)` with `(entity === 'savings' ? mnExact(e.amount) : money(e.amount))`, and in `CM_PAGES.savings` replace `cmMoneyText(MN.savings(mnRows()))` with `mnExact(MN.savings(mnRows()))`.

- [ ] **Step 4: Run** `node --test test_money.mjs` and `node --test test_loadorder.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `git add public/money.js public/money-ui.js test_money.mjs` with message `Show cashback in Savings`.

---

### Task 4: Notifications screen and service worker

**Files:**
- Create: `public/notify-ui.js`, `test_notify_ui.mjs`
- Modify: `public/index.html`, `public/money-ui.js`, `public/service-worker.js`, `test_install.mjs`

**Interfaces:**
- Consumes: Task 2 routes; `api`, `t`, `cmHead`, `cmVal`, `cloudSignedIn`, `prefsAccount`, `currentLang`, `translateDom`, `CM.parseQty`.
- Produces: page id `push`; `pushForget()` used by `doLogout`.

- [ ] **Step 1: Write the failing tests**, `test_notify_ui.mjs`:

```js
// Run with: node --test test_notify_ui.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function setup({ permission = 'granted', subscribed = false, serverDown = false } = {}) {
  const calls = [];
  const sub = { endpoint: 'https://web.push.apple.com/x', toJSON: () => ({ endpoint: 'https://web.push.apple.com/x', keys: { p256dh: 'p', auth: 'a' } }),
    unsubscribe: async () => { calls.push('unsubscribe'); } };
  const reg = { pushManager: { getSubscription: async () => (subscribed ? sub : null), subscribe: async () => { calls.push('subscribe'); return sub; } } };
  const ctx = { CM_PAGES: {}, atob, Uint8Array, t: (x) => x, currentLang: () => 'fr', prefsAccount: () => 'a', cloudSignedIn: () => true,
    navigator: { serviceWorker: { ready: Promise.resolve(reg), getRegistration: async () => reg } }, window: { PushManager: 1, Notification: 1 },
    Notification: { requestPermission: async () => permission }, document: { getElementById: () => ({ classList: { contains: () => false } }) },
    api: async (method, path, body) => { calls.push(method + ' ' + path); if (serverDown) throw new Error('down'); ctx.lastBody = body; return {}; } };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL('./public/notify-ui.js', import.meta.url), 'utf8'), ctx);
  return { ctx, calls };
}

test('the server key is decoded to bytes', () => {
  const { ctx } = setup();
  assert.deepEqual([...ctx.pushKey('AQIDBA')], [1, 2, 3, 4]);
  assert.deepEqual([...ctx.pushKey('-_8')], [251, 255]);
});
test('turning on subscribes and tells the server the language', async () => {
  const s = setup();
  s.ctx.pushMine().data = { public_key: 'AQIDBA' };
  await s.ctx.pushOn();
  assert.deepEqual(s.calls, ['subscribe', 'POST /push/subscribe']);
  assert.equal(s.ctx.lastBody.lang, 'fr');
  assert.equal(s.ctx.push.device, true);
});
test('a refused permission subscribes nothing', async () => {
  const s = setup({ permission: 'denied' });
  s.ctx.pushMine().data = { public_key: 'AQIDBA' };
  await s.ctx.pushOn();
  assert.deepEqual(s.calls, []);
});
test('forgetting unsubscribes even when the server cannot be told', async () => {
  const s = setup({ subscribed: true, serverDown: true });
  await assert.rejects(s.ctx.pushForget());
  assert.deepEqual(s.calls, ['POST /push/unsubscribe', 'unsubscribe']);
});
```

Add to `test_install.mjs`:

```js
test('the worker shows pushed messages and opens the app on a tap', () => {
  assert.match(worker, /addEventListener\('push'[\s\S]*showNotification/);
  assert.match(worker, /addEventListener\('notificationclick'/);
});
```

- [ ] **Step 2: Run** both. Expected: FAIL.

- [ ] **Step 3: Write** `public/notify-ui.js`:

```js
/* Phone notifications and the savings cashback setting. The server keeps both. */
var push = pushFresh('');
function pushFresh(account) { return { account: account, data: null, device: false, message: '', busy: false, form: null }; }
function pushMine() { if (push.account !== prefsAccount()) push = pushFresh(prefsAccount()); return push; }
function pushSupported() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
function pushKey(text) {
  var s = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4));
  return Uint8Array.from(s, function (c) { return c.charCodeAt(0); });
}
async function pushSubscription() {
  if (!pushSupported()) return null;
  var reg = await navigator.serviceWorker.getRegistration();   // unlike .ready, never hangs
  return reg ? reg.pushManager.getSubscription() : null;
}
/* Also used on log out: this device must stop receiving the account's figures. */
async function pushForget() {
  var sub = await pushSubscription();
  if (!sub) return;
  try { await api('POST', '/push/unsubscribe', { endpoint: sub.endpoint }); }
  finally { await sub.unsubscribe(); }
}
function pushProblem(e) {
  if (e.status === 401) return t('Log in again to use notifications.');
  return e.status ? t(e.message) : t('That did not work. Check your connection and try again.');
}
async function pushLoad() {
  var mine = pushMine();
  try { var data = await api('GET', '/push'), sub = await pushSubscription(); mine.data = data; mine.device = !!sub; }
  catch (e) { mine.message = pushProblem(e); }
  pushDraw();
}
async function pushDo(work) {
  var s = pushMine();
  if (s.busy) return;
  s.busy = true; s.message = ''; pushDraw();
  try { await work(s); } catch (e) { s.message = pushProblem(e); }
  s.busy = false; pushDraw();
}
function pushOn() {
  if (!pushMine().data) return;
  var asked = Notification.requestPermission();   // iPhone asks only from inside the tap
  return pushDo(async function (s) {
    if (await asked !== 'granted') { s.message = t('Notifications were not allowed. Allow them in your phone settings.'); return; }
    var reg = await navigator.serviceWorker.ready;
    var sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushKey(s.data.public_key) });
    await api('POST', '/push/subscribe', Object.assign(sub.toJSON(), { lang: currentLang() }));
    s.device = true; s.message = t('Notifications are on for this device.');
  });
}
function pushOff() {
  return pushDo(async function (s) { await pushForget(); s.device = false; s.message = t('Notifications are off for this device.'); });
}
function pushSendTest() {
  return pushDo(async function (s) {
    var out = await api('POST', '/push/test');
    s.message = out.sent ? t('Test sent.') : t('The test could not be sent. Turn notifications off and on again.');
  });
}
function pushSaveCashback() {
  var enabled = document.getElementById('push-cash').checked, raw = cmVal('push-rate'), rate = raw ? CM.parseQty(raw) : 0;
  push.form = { enabled: enabled, rate: raw };
  if (!(rate >= 0 && rate <= 100) || (enabled && !(rate > 0))) { push.message = t('Enter a rate above 0 and at most 100.'); return pushDraw(); }
  return pushDo(async function (s) {
    s.data.cashback = await api('PUT', '/push/cashback', { enabled: enabled, rate: rate });
    s.form = null; s.message = t('Saved');
  });
}
function pushDraw() {
  var page = document.getElementById('p-push');
  if (!page.classList.contains('active')) return;
  var s = pushMine(), box = document.getElementById('push-box'), head = cmHead(t('Phone notifications'), 'money-settings');
  var message = s.message ? '<div class="card" style="margin-bottom:12px" role="status">' + escHtml(s.message) + '</div>' : '';
  if (!cloudSignedIn()) { box.innerHTML = head + '<div class="card">' + t('Log in with an account to use notifications.') + '</div>'; translateDom(box); return; }
  if (!s.data) { box.innerHTML = head + (message || '<div class="card">' + t('Checking…') + '</div>'); translateDom(box); return; }
  var off = s.busy ? ' disabled' : '', device;
  if (!pushSupported()) device = '<div>' + t('To get notifications on an iPhone, add SpendWise to your Home Screen (Share, then Add to Home Screen) and open it from there.') + '</div>';
  else if (s.device) device = '<button class="btn-primary" style="width:100%"' + off + ' onclick="pushSendTest()">' + t('Send test') + '</button><button class="btn-ghost"' + off + ' onclick="pushOff()">' + t('Turn off notifications') + '</button>';
  else device = '<button class="btn-primary" style="width:100%"' + off + ' onclick="pushOn()">' + t('Turn on notifications') + '</button>';
  box.innerHTML = head + message
    + '<div class="card cm-form" style="margin-bottom:12px">' + device + '<div class="nr-desc">' + t('Amounts show on the locked screen unless your phone hides notification previews.') + '</div></div>'
    + '<div class="card cm-form"><b>' + t('Daily savings cashback') + '</b><label class="set-row">' + t('Cashback on') + '<span class="switch"><input type="checkbox" id="push-cash"><span></span></span></label>'
    + '<label class="f-label" for="push-rate">' + t('Yearly rate (%)') + '</label><input class="f-input" id="push-rate" type="text" inputmode="decimal" autocomplete="off">'
    + '<button class="btn-primary" style="width:100%"' + off + ' onclick="pushSaveCashback()">' + t('Save changes') + '</button>'
    + '<div class="nr-desc">' + t('Each morning the cashback is added to your savings. It is an estimate: check it against your savings account.') + '</div></div>';
  var form = s.form || { enabled: s.data.cashback.enabled, rate: s.data.cashback.rate || '' };
  document.getElementById('push-cash').checked = form.enabled;
  document.getElementById('push-rate').value = form.rate;
  translateDom(box);
}
CM_PAGES.push = function () { var s = pushMine(); s.message = ''; s.form = null; pushDraw(); if (cloudSignedIn()) pushLoad(); };
```

- [ ] **Step 4: Wire it.**
  - `public/index.html`: after the `p-sheets` div add `<div id="p-push" class="page"><div class="form-narrow" id="push-box"></div></div>`; after `<script src="sheets-ui.js"></script>` add `<script src="notify-ui.js"></script>`; in the page titles after `sheets:` add `push: {title:'Phone notifications', sub:'Daily cashback and ChipsMe summary'},`; add `|| id === 'push'` beside `id === 'sheets'` in the `cmRender` condition; add `'p-push'` to the `forms` list and `'push'` to `PROFILE_PAGES`; in `doLogout`, before the `/auth/logout` line, add `try { await pushForget(); } catch (e) {}`.
  - `public/money-ui.js`, Money settings, replace the Google Sheets list with:

```js
    + '<div class="set-list">' + cmRow('ti-bell', t('Phone notifications'), "nav('push',null)") + cmRow('ti-table', 'Google Sheets', "nav('sheets',null)") + '</div>';
```

  - `public/service-worker.js`: cache `spendwise-v13`, add `'/notify-ui.js'` to `PRECACHE`, and append:

```js
self.addEventListener('push', e => {
  let message = {};
  try { message = e.data.json(); } catch (err) { /* an empty push still shows something */ }
  e.waitUntil(self.registration.showNotification(message.title || 'SpendWise',
    { body: message.body || '', icon: '/icons/icon-192.png', badge: '/icons/icon-192.png' }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then(list => (list.length ? list[0].focus() : self.clients.openWindow('/'))));
});
```

- [ ] **Step 5: Run** `node --test test_notify_ui.mjs`, `test_install.mjs`, `test_loadorder.mjs`. Expected: PASS.
- [ ] **Step 6: Commit** these files with message `Add the phone notifications screen`.

---

### Task 5: Schedule, translations, documentation, verification

**Files:**
- Modify: `vercel.json`, `public/i18n.js`, `tools/i18n_extract.py`, `README.md`, `test_install.mjs`

- [ ] **Step 1: Test the schedule** in `test_install.mjs`:

```js
test('the two daily jobs are scheduled for 08:00 and 20:00 in Cameroon', () => {
  const config = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8'));
  assert.deepEqual(config.crons, [{ path: '/api/cron/morning', schedule: '0 7 * * *' }, { path: '/api/cron/evening', schedule: '0 19 * * *' }]);
});
```

Run it (FAIL), then add to `vercel.json` after `"regions"`:

```json
  "crons": [
    { "path": "/api/cron/morning", "schedule": "0 7 * * *" },
    { "path": "/api/cron/evening", "schedule": "0 19 * * *" }
  ],
```

- [ ] **Step 2: Translations.** Add `"notify-ui.js"` to the file list in `tools/i18n_extract.py`. Run it and add a French entry in `public/i18n.js` (keeping the file's Windows line endings) for every missing string; expected new keys and their French:

```js
    'Phone notifications': 'Notifications du téléphone',
    'Daily cashback and ChipsMe summary': 'Cashback quotidien et résumé ChipsMe',
    'Turn on notifications': 'Activer les notifications',
    'Turn off notifications': 'Désactiver les notifications',
    'Send test': 'Envoyer un essai',
    'Notifications are on for this device.': 'Les notifications sont activées sur cet appareil.',
    'Notifications are off for this device.': 'Les notifications sont désactivées sur cet appareil.',
    'Notifications were not allowed. Allow them in your phone settings.': 'Les notifications n’ont pas été autorisées. Autorisez-les dans les réglages du téléphone.',
    'To get notifications on an iPhone, add SpendWise to your Home Screen (Share, then Add to Home Screen) and open it from there.': 'Pour recevoir les notifications sur un iPhone, ajoutez SpendWise à l’écran d’accueil (Partager, puis Sur l’écran d’accueil) et ouvrez-le depuis là.',
    'Amounts show on the locked screen unless your phone hides notification previews.': 'Les montants s’affichent sur l’écran verrouillé sauf si votre téléphone masque les aperçus.',
    'Daily savings cashback': 'Cashback quotidien sur l’épargne',
    'Cashback on': 'Cashback activé',
    'Yearly rate (%)': 'Taux annuel (%)',
    'Each morning the cashback is added to your savings. It is an estimate: check it against your savings account.': 'Chaque matin, le cashback est ajouté à votre épargne. C’est une estimation : comparez avec votre compte d’épargne.',
    'Enter a rate above 0 and at most 100.': 'Saisissez un taux supérieur à 0 et au plus égal à 100.',
    'Cashback': 'Cashback',
    'Test sent.': 'Essai envoyé.',
    'The test could not be sent. Turn notifications off and on again.': 'L’essai n’a pas pu être envoyé. Désactivez puis réactivez les notifications.',
    'Log in with an account to use notifications.': 'Connectez-vous à un compte pour utiliser les notifications.',
    'Log in again to use notifications.': 'Reconnectez-vous pour utiliser les notifications.',
    'That did not work. Check your connection and try again.': 'Cela n’a pas fonctionné. Vérifiez votre connexion et réessayez.',
    'Turn on notifications first': 'Activez d’abord les notifications',
```

- [ ] **Step 3: README.** Add a feature bullet ("Phone notifications: daily savings cashback added each morning and a ChipsMe summary each evening"), the files `notify.py` and `public/notify-ui.js`, the test commands `node --test test_notify_ui.mjs`, and the variable row `CRON_SECRET | The two daily jobs (without it they refuse to run)`.

- [ ] **Step 4: Run every check:** `.venv/Scripts/python -m pytest -q`, each `test_*.mjs` with `node --test`, and `tools/i18n_extract.py`. Expected: PASS, `0 missing`.

- [ ] **Step 5: Check in the browser** on a local server with outbound requests blocked, with a made-up account: the screen at phone width and in French, the cashback setting saving and refusing a bad rate, a cron call with a local `CRON_SECRET` adding cashback once and showing it on Savings, the cron route refusing without the secret, no console errors. A real notification cannot be delivered locally.

- [ ] **Step 6: Commit** with message `Schedule and document the daily notifications`.

---

## After the tasks

1. One independent review of the new commits (`agent-skills:code-reviewer`), fix real findings, rerun Task 5 Step 4.
2. This branch also carries the four earlier changes that are not released. Releasing it releases them too.
3. Push the branch for a preview (cron jobs do not run there).
4. Release only on the owner's explicit OK, with a rollback note.
5. Owner steps after release: add `CRON_SECRET` (long random value) in Vercel for Production and redeploy; on the iPhone add the app to the Home Screen, open it, turn on notifications, send a test, type the rate, turn cashback on; set Savings to the real balance. Check the next morning and evening messages.
