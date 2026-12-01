"""Run with: python -m pytest -q"""
import json
import os
import re
import uuid
from types import SimpleNamespace

os.environ["DATABASE_URL"] = "sqlite://"  # in-memory, set before app import
os.environ.pop("ANTHROPIC_API_KEY", None)

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

import app as srv  # noqa: E402

client = TestClient(srv.app)


def new_email() -> str:
    return f"user-{uuid.uuid4().hex[:8]}@example.com"


def signup(email=None, password="secret1", name="Ana"):
    return client.post("/api/auth/signup",
                       json={"email": email or new_email(), "password": password, "name": name})


def auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def token() -> str:
    return signup().json()["token"]


@pytest.fixture
def listed(monkeypatch) -> str:
    """A signed-in account that may use the AI features (list is case-insensitive)."""
    email = new_email()
    monkeypatch.setenv("AI_ALLOWED_EMAILS", f" other@example.com, {email.upper()} ")
    return signup(email=email).json()["token"]


# ── Auth ─────────────────────────────────────────────────────────────────────

def test_signup_returns_token_and_stores_only_hashes():
    email = new_email()
    r = signup(email=email.upper(), password="secret1")
    assert r.status_code == 201
    body = r.json()
    assert body["user"]["email"] == email  # stored lowercase
    assert body["user"]["name"] == "Ana"
    with srv.engine.connect() as c:
        user = c.execute(text("SELECT pw_hash FROM users WHERE email = :e"), {"e": email}).one()
        sessions = c.execute(text("SELECT token_hash FROM sessions WHERE user_id = :u"),
                             {"u": body["user"]["id"]}).scalars().all()
    assert user.pw_hash != "secret1" and len(user.pw_hash) == 64
    assert sessions == [srv.sha256_hex(body["token"])]


def test_duplicate_email_is_409_case_insensitive():
    email = new_email()
    assert signup(email=email).status_code == 201
    assert signup(email=email.upper()).status_code == 409


@pytest.mark.parametrize("payload", [
    {"email": "not-an-email", "password": "secret1", "name": "Ana"},
    {"email": "a@b.co", "password": "12345", "name": "Ana"},
    {"email": "a@b.co", "password": "secret1", "name": ""},
])
def test_signup_validation(payload):
    assert client.post("/api/auth/signup", json=payload).status_code == 422


def test_login_and_logout():
    email = new_email()
    signup(email=email, password="secret1")
    assert client.post("/api/auth/login", json={"email": email, "password": "wrong!"}).status_code == 401
    assert client.post("/api/auth/login",
                       json={"email": new_email(), "password": "secret1"}).status_code == 401

    r = client.post("/api/auth/login", json={"email": f"  {email.upper()} ", "password": "secret1"})
    assert r.status_code == 200
    tok = r.json()["token"]
    assert r.json()["user"]["email"] == email
    assert client.get("/api/expenses", headers=auth(tok)).status_code == 200

    assert client.post("/api/auth/logout", headers=auth(tok)).status_code == 204
    assert client.get("/api/expenses", headers=auth(tok)).status_code == 401


@pytest.mark.parametrize("method,path", [
    ("get", "/api/expenses"), ("put", "/api/expenses"), ("delete", "/api/expenses/1"),
    ("get", "/api/prefs"), ("put", "/api/prefs/profile"), ("post", "/api/receipt"),
    ("post", "/api/auth/logout"), ("post", "/api/auth/password"),
    ("get", "/api/ledger"), ("put", "/api/ledger"), ("delete", "/api/ledger/1"),
    ("get", "/api/contacts"), ("put", "/api/contacts"), ("delete", "/api/contacts/1"),
    ("get", "/api/products"), ("put", "/api/products"),
])
@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer nope"}, {"Authorization": "Basic x"}])
def test_protected_routes_reject_missing_or_bad_tokens(method, path, headers):
    assert client.request(method, path, headers=headers, json=[]).status_code == 401


# ── Password change ──────────────────────────────────────────────────────────

def test_change_password_flow():
    email = new_email()
    tok_a = signup(email=email, password="secret1").json()["token"]
    tok_b = client.post("/api/auth/login", json={"email": email, "password": "secret1"}).json()["token"]

    wrong = client.post("/api/auth/password", headers=auth(tok_a),
                        json={"current_password": "nope!!", "new_password": "newpass1"})
    assert wrong.status_code == 403
    assert client.get("/api/expenses", headers=auth(tok_a)).status_code == 200  # still signed in

    ok = client.post("/api/auth/password", headers=auth(tok_a),
                     json={"current_password": "secret1", "new_password": "newpass1"})
    assert ok.status_code == 204
    assert client.get("/api/expenses", headers=auth(tok_a)).status_code == 200  # this device kept
    assert client.get("/api/expenses", headers=auth(tok_b)).status_code == 401  # other device out
    assert client.post("/api/auth/login", json={"email": email, "password": "secret1"}).status_code == 401
    assert client.post("/api/auth/login", json={"email": email, "password": "newpass1"}).status_code == 200


def test_change_password_validation(token):
    short = client.post("/api/auth/password", headers=auth(token),
                        json={"current_password": "secret1", "new_password": "12345"})
    assert short.status_code == 422


# ── Expenses ─────────────────────────────────────────────────────────────────

EXP ={"offline_id": 1732950000000, "name": "Taxi", "amount": 2500, "date": "2026-11-29",
       "cat": "transport", "type": "out", "recur": False, "freq": "", "note": "", "method": "momo"}


def test_expenses_bulk_upsert_update_and_tombstone(token):
    h = auth(token)
    second = {**EXP, "offline_id": "abc", "name": "Rent", "amount": 1234567.89,
              "recur": True, "freq": "monthly"}
    assert client.put("/api/expenses", headers=h, json=[EXP, second]).json() == {"saved": 2}

    rows = {r["offline_id"]: r for r in client.get("/api/expenses", headers=h).json()}
    assert set(rows) == {"1732950000000", "abc"}  # numeric ids come back as text
    assert rows["abc"]["amount"] == 1234567.89  # no float4 rounding
    assert rows["abc"]["recur"] is True and rows["1732950000000"]["recur"] is False
    assert rows["1732950000000"]["method"] == "momo"
    assert not any(r["deleted"] for r in rows.values())

    # {"expenses": [...]} form updates in place
    client.put("/api/expenses", headers=h, json={"expenses": [{**EXP, "amount": 3000}]})
    rows = {r["offline_id"]: r for r in client.get("/api/expenses", headers=h).json()}
    assert len(rows) == 2 and rows["1732950000000"]["amount"] == 3000

    # delete -> tombstone stays visible, and a stale re-upload can't resurrect it
    assert client.delete("/api/expenses/1732950000000", headers=h).status_code == 200
    client.put("/api/expenses", headers=h, json=[{**EXP, "amount": 9999}])
    row = next(r for r in client.get("/api/expenses", headers=h).json()
               if r["offline_id"] == "1732950000000")
    assert row["deleted"] is True and row["amount"] == 3000

    assert client.delete("/api/expenses/missing", headers=h).status_code == 404
    assert client.put("/api/expenses", headers=h, json=[]).json() == {"saved": 0}


def test_expenses_are_private_per_user(token):
    client.put("/api/expenses", headers=auth(token), json=[EXP])
    other = signup().json()["token"]
    assert client.get("/api/expenses", headers=auth(other)).json() == []
    assert client.delete(f"/api/expenses/{EXP['offline_id']}", headers=auth(other)).status_code == 404


def test_expense_validation(token):
    # Old long rows must still upload: one 422 blocks its whole 1000-row chunk.
    limits = {"name": 1000, "note": 5000, "cat": 128, "date": 64, "freq": 64, "method": 64, "type": 32}
    longest = {**EXP, **{field: "x" * n for field, n in limits.items()}}
    assert client.put("/api/expenses", headers=auth(token), json=[longest]).status_code == 200
    for field, n in limits.items():
        bad = {**EXP, field: "x" * (n + 1)}
        assert client.put("/api/expenses", headers=auth(token), json=[bad]).status_code == 422, field


# ── Prefs ────────────────────────────────────────────────────────────────────

def test_prefs_roundtrip_and_key_whitelist(token):
    h = auth(token)
    cats = {"food": {"label": "Food", "budget": 50000}}
    assert client.put("/api/prefs/categories", headers=h, json=cats).status_code == 200
    client.put("/api/prefs/profile", headers=h, json={"name": "Ana", "currency": "FCFA"})
    client.put("/api/prefs/profile", headers=h, json={"name": "Ana B", "currency": "EUR"})
    assert client.get("/api/prefs", headers=h).json() == {
        "categories": cats, "profile": {"name": "Ana B", "currency": "EUR"}}
    assert client.put("/api/prefs/password", headers=h, json={}).status_code == 422


def test_prefs_returns_raw_text_when_not_json(token):
    with srv.engine.begin() as c:
        user_id = c.execute(text("SELECT user_id FROM sessions WHERE token_hash = :h"),
                            {"h": srv.sha256_hex(token)}).scalar_one()
        c.execute(text("INSERT INTO prefs VALUES (:u, 'quick_add', 'not json', 't')"), {"u": user_id})
    assert client.get("/api/prefs", headers=auth(token)).json() == {"quick_add": "not json"}


# ── Receipt ──────────────────────────────────────────────────────────────────

RECEIPT = {"image_base64": "aGVsbG8=", "media_type": "image/jpeg",
           "categories": ["food", "transport"], "currency": "FCFA"}


def test_receipt_is_503_without_api_key(listed, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    assert client.post("/api/receipt", headers=auth(listed), json=RECEIPT).status_code == 503


def test_receipt_rejects_unknown_media_type(listed, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    bad = {**RECEIPT, "media_type": "application/pdf"}
    assert client.post("/api/receipt", headers=auth(listed), json=bad).status_code == 422


def test_receipt_success_with_mocked_claude(listed, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    sent = {}
    answer = '{"name": "Dovv", "amount": 18500, "date": "2026-11-29", "cat": "food", "type": "out", "note": ""}'

    class FakeMessages:
        def create(self, **kwargs):
            sent.update(kwargs)
            return SimpleNamespace(stop_reason="end_turn", content=[
                SimpleNamespace(type="thinking", thinking=""),
                SimpleNamespace(type="text", text=answer),
            ])

    fake = SimpleNamespace(beta=SimpleNamespace(messages=FakeMessages()))
    monkeypatch.setattr(srv.anthropic, "Anthropic", lambda: fake)

    r = client.post("/api/receipt", headers=auth(listed), json=RECEIPT)
    assert r.status_code == 200
    assert r.json()["amount"] == 18500 and r.json()["cat"] == "food"

    # Prompt and schema are built server-side from the request fields.
    assert sent["model"] == srv.RECEIPT_MODEL
    schema = sent["output_config"]["format"]["schema"]
    assert schema["properties"]["cat"]["enum"] == ["food", "transport"]
    image = sent["messages"][0]["content"][0]
    assert image["source"] == {"type": "base64", "media_type": "image/jpeg", "data": "aGVsbG8="}


def test_receipt_refusal_is_422(listed, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    refused = SimpleNamespace(stop_reason="refusal", content=[])
    fake = SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(create=lambda **_: refused)))
    monkeypatch.setattr(srv.anthropic, "Anthropic", lambda: fake)
    assert client.post("/api/receipt", headers=auth(listed), json=RECEIPT).status_code == 422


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
    ("/api/ledger", {**SALE, "offline_id": "x');alert(1)//"}),
    ("/api/ledger", {**SALE, "date": "<img src=x>"}),
    ("/api/ledger", {**SALE, "contact_id": 'a"b'}),
    ("/api/contacts", {**CONTACT, "contact_id": "a/b"}),
])
def test_chips_validation(token, path, row):
    assert client.put(path, headers=auth(token), json=[row]).status_code == 422


# ── Money overview ───────────────────────────────────────────────────────────

@pytest.mark.parametrize("entity,entry_type", [
    ("venture", "income"), ("venture", "capital_repay"), ("venture", "venture_cash"), ("venture", "cost"),
    ("savings", "deposit"), ("savings", "withdraw"), ("personal", "opening_balance"),
])
def test_money_entity_type_pairs_accepted(token, entity, entry_type):
    row = {"offline_id": "m1", "entity": entity, "entry_type": entry_type, "amount": 5}
    assert client.put("/api/ledger", headers=auth(token), json=[row]).status_code == 200
    assert client.get("/api/ledger", headers=auth(token)).json()[0]["entity"] == entity


@pytest.mark.parametrize("entity,entry_type", [
    ("venture", "sale"), ("venture", "opening_cash"), ("venture", "expense"), ("savings", "income"), ("personal", "deposit"), ("chipsme", "income"), ("bank", "income"),
])
def test_money_entity_type_pairs_rejected(token, entity, entry_type):
    row = {"offline_id": "m1", "entity": entity, "entry_type": entry_type, "amount": 5}
    assert client.put("/api/ledger", headers=auth(token), json=[row]).status_code == 422


def test_other_pockets_never_reuse_chipsme_types():
    # A cached older app ignores entity, so a shared type would be counted as ChipsMe's.
    others = set().union(*(v for k, v in srv.ENTRY_TYPES.items() if k != "chipsme"))
    assert not others & srv.ENTRY_TYPES["chipsme"]


def test_money_pref_allowed(token):
    value = {"venture_name": "X", "daily_limit": 3000}
    assert client.put("/api/prefs/money", headers=auth(token), json=value).status_code == 200
    assert client.get("/api/prefs", headers=auth(token)).json()["money"] == value


# ── AI access ────────────────────────────────────────────────────────────────

def test_ai_status_for_unlisted_account(token, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    for value in (None, "", "someone@example.com"):
        if value is None:
            monkeypatch.delenv("AI_ALLOWED_EMAILS", raising=False)
        else:
            monkeypatch.setenv("AI_ALLOWED_EMAILS", value)
        assert client.get("/api/ai/status", headers=auth(token)).json() == {
            "allowed": False, "commands": False, "voice": False}


def test_ai_status_for_listed_account(listed, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    assert client.get("/api/ai/status", headers=auth(listed)).json() == {
        "allowed": True, "commands": False, "voice": False}
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    assert client.get("/api/ai/status", headers=auth(listed)).json() == {
        "allowed": True, "commands": True, "voice": True}


def test_receipt_needs_a_listed_account(token, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    assert client.post("/api/receipt", headers=auth(token), json=RECEIPT).status_code == 403


def test_ai_status_needs_sign_in():
    assert client.get("/api/ai/status").status_code == 401


# ── AI commands ──────────────────────────────────────────────────────────────

COMMAND = {"text": "  I sold 4 mini to Buyer One  ", "today": "2026-12-01", "language": "en",
           "products": [{"key": "mini", "name": "Mini"}], "people": ["Buyer One"],
           "categories": [{"key": "food", "name": "Food"}, {"key": "other", "name": "Other"}],
           "venture_name": "Shop", "savings_name": "Pot"}
ANSWER = {"actions": [{"kind": "sale", "person": "Buyer One", "product": "mini", "packets": 4, "amount": 0,
                       "paid_state": "unsaid", "paid_amount": 0, "category": "", "label": "", "date": "",
                       "note": ""}], "unclear": ""}


def fake_claude(monkeypatch, stop_reason="end_turn", answer=ANSWER, error=None):
    sent = {}

    def create(**kwargs):
        sent.update(kwargs)
        if error:
            raise error
        return SimpleNamespace(stop_reason=stop_reason, content=[
            SimpleNamespace(type="thinking", thinking=""),
            SimpleNamespace(type="text", text=json.dumps(answer))])

    fake = SimpleNamespace(messages=SimpleNamespace(create=create))
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    monkeypatch.setattr(srv.anthropic, "Anthropic", lambda **_: fake)
    return sent


def test_command_returns_proposed_actions_and_writes_nothing(listed, monkeypatch):
    sent = fake_claude(monkeypatch)
    r = client.post("/api/ai/command", headers=auth(listed), json=COMMAND)
    assert r.status_code == 200 and r.json() == ANSWER
    assert client.get("/api/ledger", headers=auth(listed)).json() == []
    assert sent["model"] == "claude-haiku-5-5" and "fallbacks" not in sent
    assert sent["output_config"]["effort"] == "low"
    props = sent["output_config"]["format"]["schema"]["properties"]["actions"]["items"]["properties"]
    assert props["product"]["enum"] == ["", "mini"] and props["category"]["enum"] == ["", "food", "other"]
    asked = json.loads(sent["messages"][0]["content"])
    assert asked["sentence"] == "I sold 4 mini to Buyer One" and asked["people"] == ["Buyer One"]
    assert asked["second_business"] == "Shop" and asked["savings_account"] == "Pot"


@pytest.mark.parametrize("change", [
    {"text": "   "}, {"text": "x" * 501}, {"today": "yesterday"}, {"language": "de"}, {"products": []},
    {"categories": []}, {"people": ["x" * 101]}, {"people": ["a"] * 1001},
])
def test_command_validation(listed, monkeypatch, change):
    fake_claude(monkeypatch)
    r = client.post("/api/ai/command", headers=auth(listed), json={**COMMAND, **change})
    assert r.status_code == 422


def test_command_access_and_setup(token, listed, monkeypatch):
    assert client.post("/api/ai/command", json=COMMAND).status_code == 401
    assert client.post("/api/ai/command", headers=auth(token), json=COMMAND).status_code == 403
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    assert client.post("/api/ai/command", headers=auth(listed), json=COMMAND).status_code == 503


@pytest.mark.parametrize("stop_reason", ["refusal", "max_tokens"])
def test_command_not_understood_is_422(listed, monkeypatch, stop_reason):
    fake_claude(monkeypatch, stop_reason=stop_reason)
    assert client.post("/api/ai/command", headers=auth(listed), json=COMMAND).status_code == 422


def test_command_provider_unreachable_is_502(listed, monkeypatch):
    fake_claude(monkeypatch, error=srv.anthropic.APIConnectionError(request=None))
    assert client.post("/api/ai/command", headers=auth(listed), json=COMMAND).status_code == 502


# ── Voice ────────────────────────────────────────────────────────────────────

def upload(token, data=b"sound", ctype="audio/webm;codecs=opus", language="fr"):
    return client.post("/api/voice/transcribe", headers=auth(token) if token else {},
                       files={"file": ("clip", data, ctype)}, data={"language": language})


def fake_groq(monkeypatch, status=200, body=None, error=None):
    sent = {}

    def post(url, **kwargs):
        sent.update(kwargs, url=url)
        if error:
            raise error
        return SimpleNamespace(status_code=status, json=lambda: body or {"text": "  bonjour  "})

    monkeypatch.setenv("GROQ_API_KEY", "test-key")
    monkeypatch.setattr(srv.httpx, "post", post)
    return sent


def test_transcribe_sends_audio_to_groq(listed, monkeypatch):
    sent = fake_groq(monkeypatch)
    r = upload(listed)
    assert r.status_code == 200 and r.json() == {"text": "bonjour"}
    assert sent["url"] == "https://api.groq.com/openai/v1/audio/transcriptions"
    assert sent["headers"]["Authorization"] == "Bearer test-key"
    assert sent["data"] == {"model": "whisper-large-v3-turbo", "language": "fr", "response_format": "json"}
    assert sent["files"]["file"] == ("audio.webm", b"sound", "audio/webm")


def test_transcribe_does_not_cut_a_long_command_short(listed, monkeypatch):
    # The app refuses to send over 500 characters; a silent cut could turn 15000 into 15.
    fake_groq(monkeypatch, body={"text": "x" * 900})
    assert len(upload(listed).json()["text"]) == 900


def test_transcribe_access_setup_and_input(token, listed, monkeypatch):
    assert upload(None).status_code == 401
    assert upload(token).status_code == 403
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    assert upload(listed).status_code == 503
    fake_groq(monkeypatch)
    assert upload(listed, data=b"").status_code == 422
    assert upload(listed, ctype="text/plain").status_code == 422
    assert upload(listed, language="de").status_code == 422
    assert upload(listed, data=b"x" * 4_000_001).status_code == 422


@pytest.mark.parametrize("provider,expected", [(429, 429), (400, 502), (500, 502)])
def test_transcribe_provider_errors(listed, monkeypatch, provider, expected):
    fake_groq(monkeypatch, status=provider)
    assert upload(listed).status_code == expected


def test_transcribe_provider_unreachable(listed, monkeypatch):
    fake_groq(monkeypatch, error=srv.httpx.ConnectError("no network"))
    assert upload(listed).status_code == 502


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
    assert calls[0][2]["action"] == "check" and calls[0][2]["tables"] == [{"name": n} for n in srv.TAB_NAMES]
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


# ── Review findings ──

def test_an_older_upload_never_reverts_an_edited_record(token):
    h = auth(token)

    def put(**kw):
        client.put("/api/ledger", headers=h, json=[record("s1", **kw)])
        return client.get("/api/ledger", headers=h).json()[0]

    assert put(amount=20000)["rev"] == 0
    assert put(amount=2000, rev=1)["amount"] == 2000
    assert put(amount=20000)["amount"] == 2000            # a retry from the phone that missed the reply
    assert put(amount=2500, rev=1)["amount"] == 2500      # the same revision: the last upload wins


def test_the_revision_column_is_added_to_an_existing_table_once():
    old = srv.make_engine("sqlite://")
    with old.begin() as conn:
        conn.execute(text("CREATE TABLE ledger_entries (user_id TEXT, offline_id TEXT)"))
        conn.execute(text("INSERT INTO ledger_entries VALUES ('u', 'a')"))
    srv.add_missing_columns(old)
    srv.add_missing_columns(old)
    with old.connect() as conn:
        assert conn.execute(text("SELECT offline_id, rev FROM ledger_entries")).one() == ("a", 0)


def test_sheet_a_failed_send_is_sent_again_even_if_the_records_go_back(token, monkeypatch):
    with_records(token)
    sheet_on(token)
    fake_script(monkeypatch)
    send(token)
    with_records(token, record("s2", contact_id=""))
    fake_script(monkeypatch, status=500)                 # the sheet may have been written all the same
    assert send(token).status_code == 502
    client.delete("/api/ledger/s2", headers=auth(token))
    fake_script(monkeypatch)
    assert sheet_state(token)["changed"] is True
    assert send(token).json()["sent"] is True


def test_sheet_a_send_overtaken_by_clear_is_not_recorded(monkeypatch):
    made = signup().json()
    token = made["token"]
    with_records(token)
    sheet_on(token)

    def script(url, payload):
        if payload["action"] == "mirror":
            srv.sheets_clear({"id": made["user"]["id"]})
        return {"ok": True}

    monkeypatch.setattr(srv, "call_script", script)
    send(token)
    state = sheet_state(token)
    assert state["enabled"] is False and state["changed"] is True and state["last_sent_at"] == ""


def test_sheet_a_send_the_script_ignored_is_not_recorded(token, monkeypatch):
    with_records(token)
    sheet_on(token)
    fake_script(monkeypatch, answer={"ok": True, "stale": True})
    assert send(token).json() == {"sent": False, "empty": False}
    assert sheet_state(token)["changed"] is True and sheet_state(token)["last_sent_at"] == ""
    assert client.post("/api/sheets/clear", headers=auth(token)).status_code == 502


def test_sheet_an_address_changed_by_older_code_counts_as_behind(monkeypatch):
    made = signup().json()
    token = made["token"]
    with_records(token)
    sheet_on(token)
    fake_script(monkeypatch)
    send(token)
    uid = made["user"]["id"]
    with srv.engine.begin() as conn:     # the older code saves the address and keeps the fingerprint
        srv.save_sheets(conn, uid, {**srv.load_sheets(conn, uid), "url": OTHER_SCRIPT})
    assert sheet_state(token)["changed"] is True
    assert send(token).json()["sent"] is True


def test_missing_cash_record_is_accepted_for_chipsme_only(token):
    h = auth(token)
    short = {"offline_id": "k1", "entry_type": "cash_short", "amount": 10, "contact_id": "me"}
    assert client.put("/api/ledger", headers=h, json=[short]).status_code == 200
    assert client.put("/api/ledger", headers=h, json=[{**short, "entity": "savings"}]).status_code == 422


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
    monkeypatch.setattr(srv, "is_listed", lambda user: not user["email"].startswith("stranger"))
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


def cashback_on(token, rate=4, enabled=True):
    return client.put("/api/push/cashback", headers=auth(token), json={"enabled": enabled, "rate": rate})


def test_push_settings(token, pushed):
    h = auth(token)
    first = client.get("/api/push", headers=h).json()
    assert first["devices"] == 0 and first["cashback"] == {"enabled": False, "rate": 0}
    assert len(first["public_key"]) > 80 and client.get("/api/push", headers=h).json()["public_key"] == first["public_key"]
    assert cashback_on(token, rate=0).status_code == 422 and cashback_on(token, rate=101).status_code == 422
    assert cashback_on(token).status_code == 200
    assert client.get("/api/push", headers=h).json()["cashback"] == {"enabled": True, "rate": 4}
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
    assert (row["amount"], row["entity"], row["offline_id"]) == (10.96, "savings", "cashback-" + srv.local_day())
    assert cashback_rows(idle) == []
    assert [s[2] for s in pushed.sent] == ["+10.96 FCFA added. Savings: 100,010.96 FCFA."]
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
        "5 packets sold, 10,000 FCFA sales, -1,000 FCFA profit. Losses: 2,000 FCFA."]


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


def test_push_is_only_for_listed_accounts(pushed):
    stranger = signup(email="stranger-" + new_email()).json()["token"]
    h = auth(stranger)
    assert client.get("/api/push", headers=h).json()["allowed"] is False
    assert subscribe(stranger).status_code == 403 and cashback_on(stranger).status_code == 403
    assert client.post("/api/push/test", headers=h).status_code == 403
    uid = client.post("/api/push/unsubscribe", headers=h, json={"endpoint": APPLE + "x"})
    assert uid.status_code == 200
    with srv.engine.begin() as conn:   # left over from when the account was listed
        conn.execute(text("INSERT INTO push_devices VALUES (:e, (SELECT id FROM users WHERE email LIKE 'stranger-%' "
                          "LIMIT 1), 'p', 'a', 'en', 't')"), {"e": APPLE + "left"})
    assert cron("evening").json()["accounts"] == 0 and pushed.sent == []


def test_changing_the_password_drops_every_device(token, pushed):
    subscribe(token)
    changed = client.post("/api/auth/password", headers=auth(token),
                          json={"current_password": "secret1", "new_password": "secret22"})
    assert changed.status_code == 204
    assert client.get("/api/push", headers=auth(token)).json()["devices"] == 0


def test_a_sale_below_cost_keeps_its_negative_profit(token):
    h = auth(token)
    sale = {"offline_id": "low", "entry_type": "sale", "quantity": 1, "unit_profit": -1800}
    assert client.put("/api/ledger", headers=h, json=[sale]).status_code == 200
    assert client.get("/api/ledger", headers=h).json()[0]["unit_profit"] == -1800


def dated(token, oid, kind, value, day):
    client.put("/api/ledger", headers=auth(token), json=[
        {"offline_id": oid, "entity": "savings", "entry_type": kind, "amount": value, "date": day}])


def test_a_record_that_arrives_late_corrects_the_cashback(token, pushed, monkeypatch):
    monkeypatch.setattr(srv, "local_day", lambda: "2026-03-02")
    dated(token, "a", "deposit", 100000, "2026-03-01")
    cashback_on(token)
    cron("morning")
    monkeypatch.setattr(srv, "local_day", lambda: "2026-03-03")
    cron("morning")
    cashback_on(token, rate=8)                                    # a new rate leaves past days alone
    dated(token, "b", "withdraw", 50000, "2026-03-01")            # reaches the server two days late
    monkeypatch.setattr(srv, "local_day", lambda: "2026-03-04")
    cron("morning")
    rows = {r["date"]: r for r in cashback_rows(token)}
    assert [rows[d]["amount"] for d in ("2026-03-02", "2026-03-03")] == [5.48, 5.48]
    assert [rows[d]["rev"] for d in ("2026-03-02", "2026-03-03")] == [1, 1]
    assert rows["2026-03-04"]["amount"] == 10.96


def test_money_saved_today_earns_from_tomorrow(token, pushed):
    dated(token, "a", "deposit", 100000, srv.local_day())
    cashback_on(token)
    assert cron("morning").json()["done"] == 0


# ── Home Screen box ──────────────────────────────────────────────────────────

BOX_SUMMARY = {"net": 1000, "savings": 400, "owed": 50, "month": "2026-03",
               "month_earned": 100, "month_cashback": 0}


def box_key(token):
    return client.post("/api/box", headers=auth(token)).json()["key"]


def box_text(key, lang=""):
    return client.get("/api/box/text" + (f"?lang={lang}" if lang else ""), headers=auth(key))


def email_of(token):
    with srv.engine.connect() as conn:
        return conn.execute(text("SELECT u.email FROM sessions s JOIN users u ON u.id = s.user_id "
                                 "WHERE s.token_hash = :h"), {"h": srv.sha256_hex(token)}).scalar()


def box_save(token, **changes):
    body = {**BOX_SUMMARY, "account": email_of(token), **changes}
    return client.put("/api/box/summary", headers=auth(token), json=body)


def test_a_summary_is_saved_only_under_its_own_account(token):
    key = box_key(token)
    other = signup().json()["token"]
    assert box_save(token, account=email_of(other)).status_code == 409
    assert box_text(key).status_code == 409                        # nothing was saved
    assert box_save(token, account=f" {email_of(token).upper()} ").status_code == 200


def test_box_key_is_made_replaced_and_turned_off(token):
    h = auth(token)
    assert client.get("/api/box", headers=h).json() == {"on": False, "saved_at": ""}
    assert box_save(token).status_code == 409
    first = box_key(token)
    assert box_text(first).status_code == 409                      # nothing saved yet
    assert box_text(first).text == "Open SpendWise once, then try again."
    assert box_save(token).status_code == 200
    assert client.get("/api/box", headers=h).json()["saved_at"]
    second = box_key(token)
    assert box_text(first).status_code == 401
    assert box_text(first).text == "This key no longer works. Make a new one in SpendWise."
    assert box_text(first, "fr").text.startswith("Cette clé ne fonctionne plus")
    assert box_text(second).status_code == 200                     # the summary stays
    assert box_text(second).headers["cache-control"] == "no-store"
    with srv.engine.connect() as conn:
        assert second not in conn.execute(text("SELECT key_hash FROM home_boxes")).scalars().all()
    assert client.delete("/api/box", headers=h).json() == {"on": False, "saved_at": ""}
    assert box_text(second).status_code == 401


def test_a_new_password_stops_the_box(token):
    key = box_key(token)
    box_save(token)
    r = client.post("/api/auth/password", headers=auth(token),
                    json={"current_password": "secret1", "new_password": "secret2"})
    assert r.status_code == 204 and box_text(key).status_code == 401


def test_box_key_and_sign_in_do_not_swap_and_accounts_stay_apart(token):
    key = box_key(token)
    box_save(token, savings=0)
    assert box_text(token).status_code == 401
    assert client.get("/api/box/text").status_code == 401
    assert client.get("/api/ledger", headers=auth(key)).status_code == 401
    assert [client.get("/api/box").status_code, client.post("/api/box").status_code,
            client.delete("/api/box").status_code,
            client.put("/api/box/summary", json=BOX_SUMMARY).status_code] == [401] * 4
    other = signup().json()["token"]
    other_key = box_key(other)
    box_save(other, net=9, savings=0)
    assert box_text(other_key).text.startswith("Net worth: 9 FCFA\n")
    assert box_text(key).text.startswith("Net worth: 1,000 FCFA\n")


def test_box_summary_takes_only_numbers_and_a_month(token):
    box_key(token)
    for bad in ({"net": "x"}, {"owed": None}, {"month": "2026-3"}):
        assert box_save(token, **bad).status_code == 422
    for number in (float("inf"), float("nan")):
        with pytest.raises(ValueError):
            srv.BoxSummaryIn(**{**BOX_SUMMARY, "account": "a@example.com", "net": number})


def test_box_figures_follow_the_records(token, monkeypatch):
    monkeypatch.setattr(srv, "local_day", lambda: "2026-03-02")
    key = box_key(token)
    dated(token, "d", "deposit", 400, "2026-03-01")
    box_save(token)
    dated(token, "c", "cashback", 20, "2026-03-02")                # added after the app saved
    client.put("/api/ledger", headers=auth(token), json=[
        {"offline_id": "s", "entry_type": "sale", "product_key": "max", "quantity": 2, "amount": 4000,
         "unit_profit": 200, "date": "2026-03-02"},
        {"offline_id": "l", "entry_type": "loss", "amount": 100, "date": "2026-03-02"}])
    answer = box_text(key)
    assert answer.headers["content-type"] == "text/plain; charset=utf-8"
    lines = answer.text.split("\n")
    assert lines[:5] == ["Net worth: 1,020 FCFA", "This month: +120 FCFA (+13.3%)",
                         "Today: 2 packets sold, 4,000 FCFA sales, 300 FCFA profit. Losses: 100 FCFA.",
                         "Owed to me: 50 FCFA", "Savings: 420 FCFA (cashback +20 FCFA)"]
    assert re.fullmatch(r"Saved by the app: \d\d/\d\d \d\d:\d\d", lines[5]) and len(lines) == 6
    assert box_text(key, "fr").text.split("\n")[:2] == ["Valeur nette : 1,020 FCFA", "Ce mois-ci : +120 FCFA (+13,3 %)"]
    box_save(token, net=100, savings=420, month_cashback=20)       # nothing held before the earnings
    assert box_text(key).text.split("\n")[1] == "This month: +100 FCFA"
    monkeypatch.setattr(srv, "local_day", lambda: "2026-04-01")
    assert box_text(key).text.split("\n")[:3] == [
        "Net worth: 100 FCFA", "No sales recorded today.", "Owed to me: 50 FCFA"]
