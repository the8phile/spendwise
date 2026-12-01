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


def amount(value: float) -> str:
    """18,000 or 9.59, as the app shows amounts."""
    text = f"{value:,.2f}"
    return text[:-3] if text.endswith(".00") else text


def morning_message(lang: str, added: float, balance: float) -> tuple:
    a, b = amount(added), amount(balance)
    if lang == "fr":
        return "Cashback épargne", f"+{a} FCFA ajoutés. Épargne : {b} FCFA."
    return "Savings cashback", f"+{a} FCFA added. Savings: {b} FCFA."


def evening_message(lang: str, day: dict) -> tuple:
    fr = lang == "fr"
    title = "ChipsMe aujourd’hui" if fr else "ChipsMe today"
    if not day["sales_count"] and not day["losses"]:
        return title, "Aucune vente enregistrée aujourd’hui." if fr else "No sales recorded today."
    packets, sales, profit, losses = (amount(day[k]) for k in ("packets", "sales", "profit", "losses"))
    if fr:
        body = f"{packets} paquets vendus, {sales} FCFA de ventes, {profit} FCFA de bénéfice."
        extra = f" Pertes : {losses} FCFA."
    else:
        body = f"{packets} packets sold, {sales} FCFA sales, {profit} FCFA profit."
        extra = f" Losses: {losses} FCFA."
    return title, body + (extra if day["losses"] else "")


def box_problem(lang: str, kind: str) -> str:
    """What the iPhone shortcut shows when there are no figures."""
    if kind == "stopped":
        return ("Cette clé ne fonctionne plus. Créez-en une nouvelle dans SpendWise." if lang == "fr"
                else "This key no longer works. Make a new one in SpendWise.")
    return "Ouvrez SpendWise une fois, puis réessayez." if lang == "fr" else "Open SpendWise once, then try again."


def box_message(lang: str, box: dict, saved: str) -> str:
    """The figures the iPhone shortcut shows. saved is the app's last save, local time."""
    fr = lang == "fr"

    def money(value: float) -> str:
        return f"{amount(round(value, 2) + 0.0)} FCFA"   # never "-0"

    def gain(value: float) -> str:
        return ("+" if value >= 0 else "") + money(value)

    lines = [("Valeur nette : " if fr else "Net worth: ") + money(box["net"])]
    if box["change"] is not None:
        percent = ""
        if box["percent"] is not None:
            number = f"{box['percent']:+}"
            percent = f" ({number.replace('.', ',')} %)" if fr else f" ({number}%)"
        lines.append(("Ce mois-ci : " if fr else "This month: ") + gain(box["change"]) + percent)
    today = box["today"]
    active = today["sales_count"] or today["losses"]
    prefix = ("Aujourd’hui : " if fr else "Today: ") if active else ""
    lines.append(prefix + evening_message(lang, today)[1])
    lines.append(("On me doit : " if fr else "Owed to me: ") + money(box["owed"]))
    cashback = f" (cashback {gain(box['last_cashback'])})" if box["last_cashback"] else ""
    lines.append(("Épargne : " if fr else "Savings: ") + money(box["savings"]) + cashback)
    lines.append(("Enregistré par l’application : " if fr else "Saved by the app: ") + saved)
    return "\n".join(lines)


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
