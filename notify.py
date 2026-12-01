"""Web Push and the daily messages. Database access stays in app.py."""
import base64
import json
import re

import requests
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
    session = requests.Session()
    session.max_redirects = 0   # the checked address is the only one called
    try:
        webpush(requests_session=session, subscription_info={"endpoint": device["endpoint"],
                                   "keys": {"p256dh": device["p256dh"], "auth": device["auth"]}},
                data=json.dumps({"title": title, "body": body}), vapid_private_key=private_key,
                vapid_claims={"sub": SUBJECT}, ttl=43200, timeout=10)
    except WebPushException as e:
        return "gone" if getattr(e.response, "status_code", None) in (404, 410) else "failed"
    except Exception:   # bad device keys or no network must not stop the other devices
        return "failed"
    return "sent"
