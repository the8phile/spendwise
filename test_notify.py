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
    assert notify.cashback(100000, 4) == 10.96
    assert notify.cashback(0, 4) == notify.cashback(-5, 4) == notify.cashback(100000, 0) == 0


def test_messages_in_both_languages():
    assert notify.amount(1234567) == "1,234,567" and notify.amount(9.5) == "9.50" and notify.amount(-18000) == "-18,000"
    assert notify.morning_message("en", 10.96, 100010.96)[1] == "+10.96 FCFA added. Savings: 100,010.96 FCFA."
    day = {"sales_count": 2, "packets": 5, "sales": 10000, "profit": -1000, "losses": 2000}
    assert notify.evening_message("en", day)[1] == (
        "5 packets sold, 10,000 FCFA sales, -1,000 FCFA profit. Losses: 2,000 FCFA.")
    quiet = {"sales_count": 0, "packets": 0, "sales": 0, "profit": 0, "losses": 0}
    assert notify.evening_message("en", quiet)[1] == "No sales recorded today."
    assert notify.evening_message("fr", quiet)[1] == "Aucune vente enregistrée aujourd’hui."


def fake_post(monkeypatch, status=201, error=None):
    calls = []

    def post(session, url, *args, **kwargs):
        assert session.max_redirects == 0   # the address check must hold: no redirect is followed
        calls.append(url)
        if error:
            raise error
        return SimpleNamespace(status_code=status, reason="x", text="", headers={}, json=lambda: None)

    monkeypatch.setattr(requests.Session, "post", post)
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


def test_a_zero_that_rounds_from_below_shows_no_minus():
    box = {"net": -0.0001, "change": -0.0, "percent": None, "owed": 0, "savings": 0, "last_cashback": 0,
           "today": {"sales_count": 0, "losses": 0}}
    assert notify.box_message("en", box, "01/01 08:00").split("\n")[:2] == ["Net worth: 0 FCFA", "This month: +0 FCFA"]
