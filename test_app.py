"""Run with: python -m pytest -q"""
import json
import os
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
