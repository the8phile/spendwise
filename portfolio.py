"""Additive portfolio module: Crypto (BTC, TRX), BRVM stocks, and House Piggy Bank.

All database tables are created with CREATE TABLE IF NOT EXISTS and scoped by
user_id, leaving all existing SpendWise tables and endpoints untouched.
"""
from __future__ import annotations

import logging
import re
import time
from datetime import datetime, timezone
from typing import Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text

logger = logging.getLogger("spendwise.portfolio")

CRYPTO_ASSETS = {
    "bitcoin": {"coingecko_id": "bitcoin", "symbol": "BTC", "name": "Bitcoin"},
    "tron": {"coingecko_id": "tron", "symbol": "TRX", "name": "TRON"},
}
CRYPTO_BY_SYMBOL = {v["symbol"]: k for k, v in CRYPTO_ASSETS.items()}

BRVM_STOCKS = {
    "SNTS": {"ticker": "SNTS", "company_name": "Sonatel SN", "slug": "cotation_SNTS.sn"},
    "ORAC": {"ticker": "ORAC", "company_name": "Orange CI", "slug": "cotation_ORAC.ci"},
    "ETIT": {"ticker": "ETIT", "company_name": "Ecobank TI", "slug": "cotation_ETIT.tg"},
    "ECOC": {"ticker": "ECOC", "company_name": "Ecobank CI", "slug": "cotation_ECOC.ci"},
}

COINGECKO_URL = "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,tron&vs_currencies=xaf"
SIKA_BASE_URL = "https://www.sikafinance.com/marches/"
CRYPTO_CACHE_TTL_SECONDS = 600  # 10 minutes rate-limit cache
BRVM_CLOSE_HOUR_GMT = 15
BRVM_CLOSE_MINUTE_GMT = 30

CATEGORY_KEYWORDS = [
    ("savings_transfer", ["piggy", "biggy", "savings"]),
    ("gifts_family", ["hairstyle", "hairstyles", "rosy", "foku", "grace", "gift", "gifts"]),
    ("connectivity", ["mtn", "orange", "camtel", "data", "bundle", "nigh bundle", "credit", "crédit", "internet", "mb", "gb"]),
    ("social", ["juice", "pizza", "somewhere", "chilling", "betpawa"]),
    ("food", ["pus pus", "beans", "bread", "soya", "meat", "tomato", "pepper", "groundnut", "gâteau", "gateau", "food", "snacks", "ya gout", "y’a goût", "y'a gout", "socision"]),
    ("transit", ["transport", "phibmat", "santa lucia", "top rank", "bonanjo", "saker", "mabanda", "tradex", "dikolo", "from "]),
    ("tech", ["render", "iphone", "battery", "charger", "windows", "hosting", "server", "ssd", "laptop"]),
    ("business_ops", ["chipsme", "sachet", "sachets", "plastic", "photocopy", "photos", "print"]),
]


def classify_category(text_value: str, fallback: str = "other") -> str:
    """Classify an expense description/note into one of the 8 custom SpendWise categories."""
    low = (text_value or "").lower()
    if not low.strip():
        return fallback
    for cat_id, keywords in CATEGORY_KEYWORDS:
        for kw in keywords:
            if kw in low:
                return cat_id
    return fallback

PORTFOLIO_SCHEMA = [
    """CREATE TABLE IF NOT EXISTS crypto_holdings (
        user_id TEXT NOT NULL,
        id TEXT NOT NULL,
        coingecko_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        quantity DOUBLE PRECISION DEFAULT 0,
        total_invested_xaf DOUBLE PRECISION DEFAULT 0,
        last_price_xaf DOUBLE PRECISION DEFAULT 0,
        note TEXT DEFAULT '',
        deleted INTEGER DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, id))""",
    """CREATE TABLE IF NOT EXISTS brvm_portfolio (
        user_id TEXT NOT NULL,
        id TEXT NOT NULL,
        ticker TEXT NOT NULL,
        company_name TEXT NOT NULL,
        shares_count INTEGER DEFAULT 0,
        avg_buy_price_xof DOUBLE PRECISION DEFAULT 0,
        last_price_xof DOUBLE PRECISION DEFAULT 0,
        dividends_received_xof DOUBLE PRECISION DEFAULT 0,
        note TEXT DEFAULT '',
        deleted INTEGER DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, id))""",
    """CREATE TABLE IF NOT EXISTS piggy_bank_ledger (
        user_id TEXT NOT NULL,
        id TEXT NOT NULL,
        entry_type TEXT NOT NULL,
        amount DOUBLE PRECISION NOT NULL,
        from_daily_cash INTEGER DEFAULT 1,
        date TEXT NOT NULL,
        note TEXT DEFAULT '',
        deleted INTEGER DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, id))""",
    """CREATE TABLE IF NOT EXISTS market_prices_cache (
        asset_key TEXT PRIMARY KEY,
        price_xaf DOUBLE PRECISION NOT NULL,
        source TEXT NOT NULL,
        fetched_at TEXT NOT NULL,
        trading_day TEXT DEFAULT '')""",
    """CREATE TABLE IF NOT EXISTS crypto_chart_cache (
        user_id TEXT NOT NULL,
        asset TEXT NOT NULL,
        chart_data TEXT NOT NULL,
        fetched_at TEXT NOT NULL,
        PRIMARY KEY (user_id, asset))""",
]


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def init_schema(eng) -> None:
    """Create additive portfolio tables if they do not exist."""
    with eng.begin() as conn:
        for stmt in PORTFOLIO_SCHEMA:
            conn.execute(text(stmt))


# ── Price Cache Helpers ──────────────────────────────────────────────────────

def load_cached_prices(conn) -> dict:
    rows = conn.execute(
        text("SELECT asset_key, price_xaf, source, fetched_at, trading_day FROM market_prices_cache")
    ).mappings()
    return {r["asset_key"]: dict(r) for r in rows}


def save_cached_price(conn, asset_key: str, price_xaf: float, source: str, fetched_at: str, trading_day: str = "") -> None:
    conn.execute(
        text(
            "INSERT INTO market_prices_cache (asset_key, price_xaf, source, fetched_at, trading_day) "
            "VALUES (:k, :p, :s, :f, :d) "
            "ON CONFLICT (asset_key) DO UPDATE SET "
            "price_xaf = excluded.price_xaf, source = excluded.source, "
            "fetched_at = excluded.fetched_at, trading_day = excluded.trading_day"
        ),
        {"k": asset_key, "p": float(price_xaf), "s": source, "f": fetched_at, "d": trading_day},
    )


def _is_fresh(fetched_at: str, ttl_seconds: int) -> bool:
    if not fetched_at:
        return False
    try:
        dt = datetime.fromisoformat(fetched_at)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return (datetime.now(timezone.utc) - dt).total_seconds() < ttl_seconds
    except ValueError:
        return False


def _current_brvm_trading_day(now_utc: datetime | None = None) -> str:
    """Returns the latest BRVM trading day (YYYY-MM-DD) after 15:30 GMT, or previous day if earlier."""
    now_utc = now_utc or datetime.now(timezone.utc)
    after_close = (now_utc.hour, now_utc.minute) >= (BRVM_CLOSE_HOUR_GMT, BRVM_CLOSE_MINUTE_GMT)
    if after_close and now_utc.weekday() < 5:
        return now_utc.strftime("%Y-%m-%d")
    # Before 15:30 GMT or weekend: use today's date only as target marker if weekday after close;
    # otherwise allow refresh if cache is from an older date than today when after close,
    # or if no cache exists at all.
    return now_utc.strftime("%Y-%m-%d") if after_close else ""


# ── External Price Fetchers (Safe try/except with DB fallback) ───────────────

def fetch_crypto_prices(engine, force: bool = False) -> dict:
    """Fetch BTC & TRX prices in XAF from CoinGecko with 5-minute cache and offline fallback."""
    with engine.connect() as conn:
        cached = load_cached_prices(conn)

    btc_cache = cached.get("crypto:bitcoin")
    trx_cache = cached.get("crypto:tron")
    if not force and btc_cache and trx_cache:
        if _is_fresh(btc_cache["fetched_at"], CRYPTO_CACHE_TTL_SECONDS) and _is_fresh(trx_cache["fetched_at"], CRYPTO_CACHE_TTL_SECONDS):
            return {
                "bitcoin": {"price_xaf": btc_cache["price_xaf"], "fetched_at": btc_cache["fetched_at"], "cached": True},
                "tron": {"price_xaf": trx_cache["price_xaf"], "fetched_at": trx_cache["fetched_at"], "cached": True},
            }

    fetched_at = _now_iso()
    out = {}
    try:
        resp = httpx.get(COINGECKO_URL, timeout=10.0, headers={"Accept": "application/json"})
        resp.raise_for_status()
        data = resp.json()
        with engine.begin() as conn:
            for cg_id in CRYPTO_ASSETS:
                price = data.get(cg_id, {}).get("xaf")
                if isinstance(price, (int, float)) and price > 0:
                    save_cached_price(conn, f"crypto:{cg_id}", float(price), "coingecko", fetched_at)
                    # Also update user holdings' last_price_xaf snapshot
                    conn.execute(
                        text("UPDATE crypto_holdings SET last_price_xaf = :p WHERE coingecko_id = :c AND deleted = 0"),
                        {"p": float(price), "c": cg_id},
                    )
                    out[cg_id] = {"price_xaf": float(price), "fetched_at": fetched_at, "cached": False}
    except Exception as exc:
        logger.warning("CoinGecko fetch failed, using cached prices: %s", exc)

    # Fallback to cached prices for any coin not freshly fetched
    for cg_id in CRYPTO_ASSETS:
        if cg_id not in out:
            c = cached.get(f"crypto:{cg_id}")
            out[cg_id] = {
                "price_xaf": float(c["price_xaf"]) if c else 0.0,
                "fetched_at": c["fetched_at"] if c else "",
                "cached": True,
                "stale": True,
            }
    return out


_SIKA_PRICE_PATTERNS = [
    re.compile(r'([\d\s\xa0]+)\s*XOF', re.IGNORECASE),
    re.compile(r'id=["\']?lblCours["\']?[^>]*>\s*([0-9\s.,]+)', re.IGNORECASE),
    re.compile(r'class=["\'][^"\']*cours[^"\']*["\'][^>]*>\s*([0-9\s.,]+)', re.IGNORECASE),
    re.compile(r'Dernier\s*cours[^0-9]{0,80}([0-9][0-9\s.,]{1,15})\s*(?:FCFA|XOF)?', re.IGNORECASE),
    re.compile(r'"lastPrice"\s*:\s*([0-9]+(?:\.[0-9]+)?)', re.IGNORECASE),
]


def parse_sikafinance_price(html_text: str) -> float | None:
    """Extract closing price in XOF from Sika Finance HTML."""
    if not html_text:
        return None
    for pat in _SIKA_PRICE_PATTERNS:
        m = pat.search(html_text)
        if m:
            raw = m.group(1).replace("\xa0", "").replace(" ", "").replace(",", ".")
            # Handle thousands dots like 18.500 vs decimals
            if raw.count(".") > 1:
                raw = raw.replace(".", "")
            try:
                val = float(raw)
                if val > 0:
                    return val
            except ValueError:
                continue
    return None


def fetch_brvm_prices(engine, force: bool = False, delay_seconds: float = 1.0) -> dict:
    """Fetch BRVM daily closing prices in XOF (1:1 XAF) once per trading day after 15:30 GMT."""
    with engine.connect() as conn:
        cached = load_cached_prices(conn)

    today_utc = datetime.now(timezone.utc)
    trading_day = _current_brvm_trading_day(today_utc)
    out = {}
    need_fetch = []

    for ticker, info in BRVM_STOCKS.items():
        c = cached.get(f"brvm:{ticker}")
        if not force and c and c["price_xaf"] > 0:
            # Already fetched for today's trading day, or market hasn't closed yet today
            if not trading_day or c.get("trading_day") == trading_day or _is_fresh(c["fetched_at"], 43200):
                out[ticker] = {
                    "price_xof": float(c["price_xaf"]),
                    "fetched_at": c["fetched_at"],
                    "trading_day": c.get("trading_day", ""),
                    "cached": True,
                }
                continue
        need_fetch.append((ticker, info))

    fetched_at = _now_iso()
    day_stamp = trading_day or today_utc.strftime("%Y-%m-%d")

    for idx, (ticker, info) in enumerate(need_fetch):
        if idx > 0 and delay_seconds > 0:
            time.sleep(delay_seconds)
        url = f"{SIKA_BASE_URL}{info['slug']}"
        try:
            resp = httpx.get(
                url,
                timeout=10.0,
                headers={"User-Agent": "Mozilla/5.0 (compatible; SpendWise/1.0)"},
                follow_redirects=True,
            )
            resp.raise_for_status()
            price = parse_sikafinance_price(resp.text)
            if price and price > 0:
                with engine.begin() as conn:
                    save_cached_price(conn, f"brvm:{ticker}", price, "sikafinance", fetched_at, day_stamp)
                    conn.execute(
                        text("UPDATE brvm_portfolio SET last_price_xof = :p WHERE ticker = :t AND deleted = 0"),
                        {"p": price, "t": ticker},
                    )
                out[ticker] = {
                    "price_xof": price,
                    "fetched_at": fetched_at,
                    "trading_day": day_stamp,
                    "cached": False,
                }
                continue
        except Exception as exc:
            logger.warning("Sika Finance fetch failed for %s, using cached price: %s", ticker, exc)

        c = cached.get(f"brvm:{ticker}")
        out[ticker] = {
            "price_xof": float(c["price_xaf"]) if c else 0.0,
            "fetched_at": c["fetched_at"] if c else "",
            "trading_day": c.get("trading_day", "") if c else "",
            "cached": True,
            "stale": True,
        }
    return out


# ── Pure P&L & Aggregation Helpers ───────────────────────────────────────────

def compute_crypto_summary(holdings: list[dict], prices: dict) -> dict:
    items = []
    total_val = 0.0
    total_inv = 0.0
    for h in holdings:
        if h.get("deleted"):
            continue
        cg_id = h["coingecko_id"]
        qty = float(h.get("quantity") or 0)
        inv = float(h.get("total_invested_xaf") or 0)
        live = prices.get(cg_id, {}).get("price_xaf") or 0
        price = float(live) if live > 0 else float(h.get("last_price_xaf") or 0)
        val = round(qty * price, 2)
        pnl = round(val - inv, 2)
        total_val += val
        total_inv += inv
        items.append({
            **h,
            "last_price_xaf": price,
            "current_value_xaf": val,
            "unrealized_pnl_xaf": pnl,
        })
    return {
        "items": items,
        "total_value_xaf": round(total_val, 2),
        "total_invested_xaf": round(total_inv, 2),
        "unrealized_pnl_xaf": round(total_val - total_inv, 2),
    }


def compute_brvm_summary(positions: list[dict], prices: dict) -> dict:
    items = []
    total_val = 0.0
    total_cost = 0.0
    total_divs = 0.0
    for p in positions:
        if p.get("deleted"):
            continue
        ticker = p["ticker"]
        shares = int(p.get("shares_count") or 0)
        avg_buy = float(p.get("avg_buy_price_xof") or 0)
        divs = float(p.get("dividends_received_xof") or 0)
        live = prices.get(ticker, {}).get("price_xof") or 0
        price = float(live) if live > 0 else float(p.get("last_price_xof") or 0)
        val = round(shares * price, 2)
        cost = round(shares * avg_buy, 2)
        pnl = round((val - cost) + divs, 2)
        total_val += val
        total_cost += cost
        total_divs += divs
        items.append({
            **p,
            "last_price_xof": price,
            "current_value_xof": val,
            "net_pnl_xof": pnl,
        })
    return {
        "items": items,
        "total_value_xof": round(total_val, 2),
        "total_cost_xof": round(total_cost, 2),
        "total_dividends_xof": round(total_divs, 2),
        "net_pnl_xof": round((total_val - total_cost) + total_divs, 2),
    }


def compute_piggy_summary(entries: list[dict]) -> dict:
    balance = 0.0
    daily_cash_delta = 0.0
    active = []
    for e in entries:
        if e.get("deleted"):
            continue
        amt = float(e.get("amount") or 0)
        sign = 1.0 if e.get("entry_type") == "deposit" else -1.0
        balance += sign * amt
        if e.get("from_daily_cash", 1):
            # Transfer from daily cash into piggy bank reduces daily cash; withdraw increases it.
            daily_cash_delta -= sign * amt
        active.append(e)
    return {
        "items": active,
        "balance_xaf": round(balance, 2),
        "daily_cash_delta_xaf": round(daily_cash_delta, 2),
    }


# ── Pydantic Models ──────────────────────────────────────────────────────────

class CryptoIn(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    coingecko_id: Literal["bitcoin", "tron"]
    quantity: float = Field(..., ge=0)
    total_invested_xaf: float = Field(..., ge=0)
    last_price_xaf: float = Field(0, ge=0)
    note: str = Field("", max_length=200)


class BrvmIn(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    ticker: Literal["SNTS", "ORAC", "ETIT", "ECOC"]
    shares_count: int = Field(..., ge=0)
    avg_buy_price_xof: float = Field(..., ge=0)
    last_price_xof: float = Field(0, ge=0)
    dividends_received_xof: float = Field(0, ge=0)
    note: str = Field("", max_length=200)


class PiggyIn(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    entry_type: Literal["deposit", "withdraw"]
    amount: float = Field(..., gt=0)
    from_daily_cash: bool = True
    date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    note: str = Field("", max_length=200)


# ── Router Factory ───────────────────────────────────────────────────────────

def recategorize_rows(rows: list[dict]) -> dict:
    """Compute non-destructive category updates for existing expense rows."""
    before_counts: dict[str, int] = {}
    after_counts: dict[str, int] = {}
    changes = []
    flagged = []

    for r in rows:
        old_cat = r.get("cat") or "other"
        before_counts[old_cat] = before_counts.get(old_cat, 0) + 1
        text_val = f"{r.get('name') or ''} {r.get('note') or ''}".replace("&amp;", "&")
        new_cat = classify_category(text_val, fallback="")
        if not new_cat:
            new_cat = "transit" if old_cat == "transport" else old_cat
        if (
            (r.get("date") == "2026-11-30" and (old_cat == "transport" or new_cat == "transit"))
            or ("socision" in text_val.lower() and not (r.get("amount") or 0))
        ):
            flagged.append({
                "offline_id": r.get("offline_id"),
                "date": r.get("date"),
                "name": r.get("name"),
                "amount": r.get("amount"),
                "old_cat": old_cat,
                "new_cat": new_cat,
            })
        after_counts[new_cat] = after_counts.get(new_cat, 0) + 1
        if new_cat != old_cat:
            changes.append({
                "offline_id": r.get("offline_id"),
                "name": r.get("name"),
                "date": r.get("date"),
                "from": old_cat,
                "to": new_cat,
            })
    return {
        "total_rows": len(rows),
        "updated_count": len(changes),
        "before_counts": before_counts,
        "after_counts": after_counts,
        "flagged": flagged,
        "changes": changes,
    }


def _ensure_trx_holding(conn, user_id: str) -> None:
    """Auto-seed the Dec 21, 2023 TRX baseline for a user (additive, no overwrite)."""
    ts = _now_iso()
    conn.execute(
        text(
            """
            INSERT INTO crypto_holdings
            (user_id, id, coingecko_id, symbol, quantity, total_invested_xaf, last_price_xaf, note, deleted, updated_at)
            VALUES (:u, :id, 'tron', 'TRX', 9.5835, 614, 64.07, :note, 0, :ts)
            ON CONFLICT (user_id, id) DO NOTHING
            """
        ),
        {
            "u": user_id,
            "id": "tron_2023_12_21",
            "note": "Bought Dec 21, 2023 ($1.00)",
            "ts": ts,
        },
    )


def _compute_tron_chart_public(eng, user, range: str):
    # user is dict from app auth
    return _compute_tron_chart_standalone(eng, user, range)

def _update_tron_quantity_public(eng, user, body: dict):
    qty = body.get("quantity")
    try:
        qty = float(qty)
    except Exception:
        raise HTTPException(400, "Invalid quantity")
    if qty < 0:
        raise HTTPException(400, "Quantity must be >= 0")
    with eng.begin() as conn:
        _ensure_trx_holding(conn, user["id"])
        conn.execute(
            text("UPDATE crypto_holdings SET quantity=:q, updated_at=:ts WHERE user_id=:u AND coingecko_id='tron' AND deleted=0"),
            {"q": qty, "ts": _now_iso(), "u": user["id"]},
        )
    return {"ok": True, "quantity": qty}

def _compute_tron_chart_standalone(eng, user: dict, range: str):
    # mirror of router logic (kept small and safe)
    holding_row = None
    with eng.begin() as conn:
        _ensure_trx_holding(conn, user["id"])
    with eng.connect() as conn:
        holding_row = conn.execute(
            text("SELECT * FROM crypto_holdings WHERE user_id = :u AND coingecko_id = 'tron' AND deleted = 0"),
            {"u": user["id"]},
        ).mappings().first()
    if not holding_row:
        raise HTTPException(404, "TRX holdings not found")
    qty = float(holding_row["quantity"])
    total_inv = float(holding_row["total_invested_xaf"])
    avg_buy_price = (total_inv / qty) if qty > 0 else 0
    with eng.connect() as conn:
        chart_cache = conn.execute(
            text("SELECT chart_data, fetched_at FROM crypto_chart_cache WHERE user_id = :u AND asset = 'tron'"),
            {"u": user["id"]},
        ).mappings().first()
    now = datetime.now(timezone.utc)
    fetched_at = now.isoformat()
    ttl_map = {"1d": 60, "7d": 300, "30d": 600, "90d": 900, "since_2023": 1800}
    ttl = ttl_map.get(range, 300)
    chart_data = None
    source = "cached"
    if chart_cache and _is_fresh(chart_cache["fetched_at"], ttl):
        try:
            import json as _json
            cached = _json.loads(chart_cache["chart_data"])
            if cached.get("range") == range and float(cached.get("quantity", qty)) == qty:
                chart_data = cached
                source = "cached"
        except Exception:
            chart_data = None
    if chart_data is None:
        try:
            if range == "since_2023":
                start = int(datetime(2023, 12, 21, tzinfo=timezone.utc).timestamp())
                end = int(now.timestamp())
                url = f"https://api.coingecko.com/api/v3/coins/tron/market_chart/range?vs_currency=xaf&from={start}&to={end}"
            else:
                days_map = {"1d": 1, "7d": 7, "30d": 30, "90d": 90}
                days = days_map.get(range, 7)
                url = f"https://api.coingecko.com/api/v3/coins/tron/market_chart?vs_currency=xaf&days={days}"
            resp = httpx.get(url, timeout=15.0, headers={"Accept": "application/json"})
            resp.raise_for_status()
            data = resp.json()
            raw_prices = data.get("prices", [])
            prices = [[int(ts), float(price)] for ts, price in raw_prices]
            position_series = [[int(ts), float(price) * qty] for ts, price in raw_prices]
            current_price = prices[-1][1] if prices else float(holding_row.get("last_price_xaf") or 0)
            current_value = current_price * qty
            unrealized_pnl = current_value - total_inv
            unrealized_pnl_pct = (unrealized_pnl / total_inv * 100) if total_inv > 0 else 0
            chart_data = {
                "range": range, "prices": prices, "position_series": position_series,
                "current_price_xaf": current_price, "avg_buy_price_xaf": avg_buy_price,
                "quantity": qty, "total_invested_xaf": total_inv,
                "current_value_xaf": current_value, "unrealized_pnl_xaf": unrealized_pnl,
                "unrealized_pnl_pct": unrealized_pnl_pct,
            }
            import json as _json
            with eng.begin() as conn:
                conn.execute(
                    text("""
                        INSERT INTO crypto_chart_cache (user_id, asset, chart_data, fetched_at)
                        VALUES (:u, 'tron', :cd, :fa)
                        ON CONFLICT (user_id, asset) DO UPDATE SET
                            chart_data = excluded.chart_data, fetched_at = excluded.fetched_at
                    """),
                    {"u": user["id"], "cd": _json.dumps(chart_data), "fa": fetched_at},
                )
                conn.execute(text("UPDATE crypto_holdings SET last_price_xaf=:p, updated_at=:ts WHERE user_id=:u AND coingecko_id='tron' AND deleted=0"),
                             {"p": float(current_price), "ts": fetched_at, "u": user["id"]})
            source = "live"
        except Exception:
            if chart_cache:
                import json as _json
                chart_data = _json.loads(chart_cache["chart_data"])
                source = "cached"
            else:
                current_price = float(holding_row.get("last_price_xaf") or 0)
                current_value = current_price * qty
                unrealized_pnl = current_value - total_inv
                unrealized_pnl_pct = (unrealized_pnl / total_inv * 100) if total_inv > 0 else 0
                chart_data = {"range": range,"prices":[],"position_series":[],"current_price_xaf":current_price,"avg_buy_price_xaf":avg_buy_price,"quantity":qty,"total_invested_xaf":total_inv,"current_value_xaf":current_value,"unrealized_pnl_xaf":unrealized_pnl,"unrealized_pnl_pct":unrealized_pnl_pct}
                source = "cached"
    return {**chart_data, "source": source, "updated_at": fetched_at}



def create_router(get_engine, get_current_user) -> APIRouter:
    router = APIRouter(prefix="/api/portfolio", tags=["portfolio"])

    @router.get("")
    def get_portfolio(refresh: bool = False, user: dict = Depends(get_current_user)):
        eng = get_engine()
        with eng.begin() as conn:
            _ensure_trx_holding(conn, user["id"])
        if refresh:
            crypto_prices = fetch_crypto_prices(eng, force=False)
            brvm_prices = fetch_brvm_prices(eng, force=False)
        else:
            with eng.connect() as conn:
                cached = load_cached_prices(conn)
            crypto_prices = {
                cg_id: {
                    "price_xaf": float(cached[f"crypto:{cg_id}"]["price_xaf"]) if f"crypto:{cg_id}" in cached else 0.0,
                    "fetched_at": cached[f"crypto:{cg_id}"]["fetched_at"] if f"crypto:{cg_id}" in cached else "",
                    "cached": True,
                }
                for cg_id in CRYPTO_ASSETS
            }
            brvm_prices = {
                t: {
                    "price_xof": float(cached[f"brvm:{t}"]["price_xaf"]) if f"brvm:{t}" in cached else 0.0,
                    "fetched_at": cached[f"brvm:{t}"]["fetched_at"] if f"brvm:{t}" in cached else "",
                    "trading_day": cached[f"brvm:{t}"].get("trading_day", "") if f"brvm:{t}" in cached else "",
                    "cached": True,
                }
                for t in BRVM_STOCKS
            }

        with eng.connect() as conn:
            crypto_rows = [
                dict(r)
                for r in conn.execute(
                    text("SELECT * FROM crypto_holdings WHERE user_id = :u AND deleted = 0 ORDER BY updated_at DESC"),
                    {"u": user["id"]},
                ).mappings()
            ]
            brvm_rows = [
                dict(r)
                for r in conn.execute(
                    text("SELECT * FROM brvm_portfolio WHERE user_id = :u AND deleted = 0 ORDER BY updated_at DESC"),
                    {"u": user["id"]},
                ).mappings()
            ]
            piggy_rows = [
                dict(r)
                for r in conn.execute(
                    text("SELECT * FROM piggy_bank_ledger WHERE user_id = :u AND deleted = 0 ORDER BY date DESC, updated_at DESC"),
                    {"u": user["id"]},
                ).mappings()
            ]

        crypto_sum = compute_crypto_summary(crypto_rows, crypto_prices)
        brvm_sum = compute_brvm_summary(brvm_rows, brvm_prices)
        piggy_sum = compute_piggy_summary(piggy_rows)
        market_pnl = round(crypto_sum["unrealized_pnl_xaf"] + brvm_sum["net_pnl_xof"], 2)

        return {
            "prices": {"crypto": crypto_prices, "brvm": brvm_prices},
            "crypto": crypto_sum,
            "brvm": brvm_sum,
            "piggy": piggy_sum,
            "market_pnl_xaf": market_pnl,
        }

    @router.post("/refresh")
    def refresh_prices(force: bool = False, user: dict = Depends(get_current_user)):
        eng = get_engine()
        crypto_prices = fetch_crypto_prices(eng, force=force)
        brvm_prices = fetch_brvm_prices(eng, force=force)
        return {"crypto": crypto_prices, "brvm": brvm_prices}

    def _resolve_tron_holding(eng, user_id: str):
        with eng.begin() as conn:
            _ensure_trx_holding(conn, user_id)
        with eng.connect() as conn:
            row = conn.execute(
                text("SELECT * FROM crypto_holdings WHERE user_id = :u AND coingecko_id = 'tron' AND deleted = 0"),
                {"u": user_id},
            ).mappings().first()
        return row

    def _compute_tron_chart(eng, user: dict, range: str):
        """Real-time TRX chart with caching and offline fallback."""
        holding_row = _resolve_tron_holding(eng, user["id"])
        if not holding_row:
            raise HTTPException(404, "TRX holdings not found")
        qty = float(holding_row["quantity"])
        total_inv = float(holding_row["total_invested_xaf"])
        avg_buy_price = (total_inv / qty) if qty > 0 else 0
        with eng.connect() as conn:
            chart_cache = conn.execute(
                text("SELECT chart_data, fetched_at FROM crypto_chart_cache WHERE user_id = :u AND asset = 'tron' AND range = :r"),
                {"u": user["id"], "r": range},
            ).mappings().first() if False else conn.execute(
                text("SELECT chart_data, fetched_at FROM crypto_chart_cache WHERE user_id = :u AND asset = 'tron'"),
                {"u": user["id"]},
            ).mappings().first()
        now = datetime.now(timezone.utc)
        fetched_at = now.isoformat()
        ttl_map = {"1d": 60, "7d": 300, "30d": 600, "90d": 900, "since_2023": 1800}
        ttl = ttl_map.get(range, 300)
        chart_data = None
        source = "cached"
        if chart_cache and _is_fresh(chart_cache["fetched_at"], ttl):
            try:
                import json as _json
                cached = _json.loads(chart_cache["chart_data"])
                if cached.get("range") == range and cached.get("quantity") == qty:
                    chart_data = cached
                    source = "cached"
            except Exception:
                chart_data = None
        if chart_data is None:
            try:
                days_map = {"1d": 1, "7d": 7, "30d": 30, "90d": 90, "since_2023": "max"}
                days = days_map.get(range, 7)
                url = f"https://api.coingecko.com/api/v3/coins/tron/market_chart?vs_currency=xaf&days={days}"
                if range == "since_2023":
                    # from 2023-12-21 to now
                    start = int(datetime(2023, 12, 21, tzinfo=timezone.utc).timestamp())
                    end = int(now.timestamp())
                    url = f"https://api.coingecko.com/api/v3/coins/tron/market_chart/range?vs_currency=xaf&from={start}&to={end}"
                resp = httpx.get(url, timeout=15.0, headers={"Accept": "application/json"})
                resp.raise_for_status()
                data = resp.json()
                raw_prices = data.get("prices", [])
                prices = [[int(ts), float(price)] for ts, price in raw_prices]
                position_series = [[int(ts), float(price) * qty] for ts, price in raw_prices]
                current_price = prices[-1][1] if prices else float(holding_row.get("last_price_xaf") or 0)
                current_value = current_price * qty
                unrealized_pnl = current_value - total_inv
                unrealized_pnl_pct = (unrealized_pnl / total_inv * 100) if total_inv > 0 else 0
                chart_data = {
                    "range": range,
                    "prices": prices,
                    "position_series": position_series,
                    "current_price_xaf": current_price,
                    "avg_buy_price_xaf": avg_buy_price,
                    "quantity": qty,
                    "total_invested_xaf": total_inv,
                    "current_value_xaf": current_value,
                    "unrealized_pnl_xaf": unrealized_pnl,
                    "unrealized_pnl_pct": unrealized_pnl_pct,
                }
                import json as _json
                with eng.begin() as conn:
                    conn.execute(
                        text("""
                            INSERT INTO crypto_chart_cache (user_id, asset, chart_data, fetched_at)
                            VALUES (:u, 'tron', :cd, :fa)
                            ON CONFLICT (user_id, asset) DO UPDATE SET
                                chart_data = excluded.chart_data, fetched_at = excluded.fetched_at
                        """),
                        {"u": user["id"], "cd": _json.dumps(chart_data), "fa": fetched_at},
                    )
                    # update holding last price snapshot
                    conn.execute(text("UPDATE crypto_holdings SET last_price_xaf=:p, updated_at=:ts WHERE user_id=:u AND coingecko_id='tron' AND deleted=0"),
                                 {"p": float(current_price), "ts": fetched_at, "u": user["id"]})
                source = "live"
            except Exception:
                if chart_cache:
                    import json as _json
                    chart_data = _json.loads(chart_cache["chart_data"])
                    source = "cached"
                else:
                    current_price = float(holding_row.get("last_price_xaf") or 0)
                    current_value = current_price * qty
                    unrealized_pnl = current_value - total_inv
                    unrealized_pnl_pct = (unrealized_pnl / total_inv * 100) if total_inv > 0 else 0
                    chart_data = {
                        "range": range,
                        "prices": [],
                        "position_series": [],
                        "current_price_xaf": current_price,
                        "avg_buy_price_xaf": avg_buy_price,
                        "quantity": qty,
                        "total_invested_xaf": total_inv,
                        "current_value_xaf": current_value,
                        "unrealized_pnl_xaf": unrealized_pnl,
                        "unrealized_pnl_pct": unrealized_pnl_pct,
                    }
                    source = "cached"
        return {**chart_data, "source": source, "updated_at": fetched_at}

    @router.get("/tron/chart")
    def tron_chart(range: Literal["1d", "7d", "30d", "90d", "since_2023"] = "7d", user: dict = Depends(get_current_user)):
        return _compute_tron_chart(get_engine(), user, range)

    @router.post("/tron/quantity")
    def update_tron_quantity(body: dict, user: dict = Depends(get_current_user)):
        qty = body.get("quantity")
        try:
            qty = float(qty)
        except Exception:
            raise HTTPException(400, "Invalid quantity")
        if qty < 0:
            raise HTTPException(400, "Quantity must be >= 0")
        eng = get_engine()
        with eng.begin() as conn:
            _ensure_trx_holding(conn, user["id"])
            conn.execute(
                text("UPDATE crypto_holdings SET quantity=:q, updated_at=:ts WHERE user_id=:u AND coingecko_id='tron' AND deleted=0"),
                {"q": qty, "ts": _now_iso(), "u": user["id"]},
            )
        return {"ok": True, "quantity": qty}

    @router.put("/crypto")
    def upsert_crypto(body: CryptoIn, user: dict = Depends(get_current_user)):
        eng = get_engine()
        info = CRYPTO_ASSETS[body.coingecko_id]
        ts = _now_iso()
        with eng.begin() as conn:
            cached = load_cached_prices(conn).get(f"crypto:{body.coingecko_id}")
            price = body.last_price_xaf or (float(cached["price_xaf"]) if cached else 0.0)
            conn.execute(
                text(
                    "INSERT INTO crypto_holdings "
                    "(user_id, id, coingecko_id, symbol, quantity, total_invested_xaf, last_price_xaf, note, deleted, updated_at) "
                    "VALUES (:u, :id, :cg, :sym, :qty, :inv, :px, :note, 0, :ts) "
                    "ON CONFLICT (user_id, id) DO UPDATE SET "
                    "coingecko_id = excluded.coingecko_id, symbol = excluded.symbol, "
                    "quantity = excluded.quantity, total_invested_xaf = excluded.total_invested_xaf, "
                    "last_price_xaf = excluded.last_price_xaf, note = excluded.note, "
                    "deleted = 0, updated_at = excluded.updated_at"
                ),
                {
                    "u": user["id"],
                    "id": body.id,
                    "cg": body.coingecko_id,
                    "sym": info["symbol"],
                    "qty": body.quantity,
                    "inv": body.total_invested_xaf,
                    "px": price,
                    "note": body.note,
                    "ts": ts,
                },
            )
        return {"ok": True, "id": body.id, "updated_at": ts}

    @router.delete("/crypto/{item_id}")
    def delete_crypto(item_id: str, user: dict = Depends(get_current_user)):
        eng = get_engine()
        ts = _now_iso()
        with eng.begin() as conn:
            conn.execute(
                text("UPDATE crypto_holdings SET deleted = 1, updated_at = :ts WHERE user_id = :u AND id = :id"),
                {"u": user["id"], "id": item_id, "ts": ts},
            )
        return {"ok": True}

    @router.put("/brvm")
    def upsert_brvm(body: BrvmIn, user: dict = Depends(get_current_user)):
        eng = get_engine()
        info = BRVM_STOCKS[body.ticker]
        ts = _now_iso()
        with eng.begin() as conn:
            cached = load_cached_prices(conn).get(f"brvm:{body.ticker}")
            price = body.last_price_xof or (float(cached["price_xaf"]) if cached else 0.0)
            conn.execute(
                text(
                    "INSERT INTO brvm_portfolio "
                    "(user_id, id, ticker, company_name, shares_count, avg_buy_price_xof, last_price_xof, dividends_received_xof, note, deleted, updated_at) "
                    "VALUES (:u, :id, :t, :co, :sh, :avg, :px, :div, :note, 0, :ts) "
                    "ON CONFLICT (user_id, id) DO UPDATE SET "
                    "ticker = excluded.ticker, company_name = excluded.company_name, "
                    "shares_count = excluded.shares_count, avg_buy_price_xof = excluded.avg_buy_price_xof, "
                    "last_price_xof = excluded.last_price_xof, dividends_received_xof = excluded.dividends_received_xof, "
                    "note = excluded.note, deleted = 0, updated_at = excluded.updated_at"
                ),
                {
                    "u": user["id"],
                    "id": body.id,
                    "t": body.ticker,
                    "co": info["company_name"],
                    "sh": body.shares_count,
                    "avg": body.avg_buy_price_xof,
                    "px": price,
                    "div": body.dividends_received_xof,
                    "note": body.note,
                    "ts": ts,
                },
            )
        return {"ok": True, "id": body.id, "updated_at": ts}

    @router.delete("/brvm/{item_id}")
    def delete_brvm(item_id: str, user: dict = Depends(get_current_user)):
        eng = get_engine()
        ts = _now_iso()
        with eng.begin() as conn:
            conn.execute(
                text("UPDATE brvm_portfolio SET deleted = 1, updated_at = :ts WHERE user_id = :u AND id = :id"),
                {"u": user["id"], "id": item_id, "ts": ts},
            )
        return {"ok": True}

    @router.put("/piggy")
    def upsert_piggy(body: PiggyIn, user: dict = Depends(get_current_user)):
        eng = get_engine()
        ts = _now_iso()
        with eng.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO piggy_bank_ledger "
                    "(user_id, id, entry_type, amount, from_daily_cash, date, note, deleted, updated_at) "
                    "VALUES (:u, :id, :et, :amt, :fdc, :dt, :note, 0, :ts) "
                    "ON CONFLICT (user_id, id) DO UPDATE SET "
                    "entry_type = excluded.entry_type, amount = excluded.amount, "
                    "from_daily_cash = excluded.from_daily_cash, date = excluded.date, "
                    "note = excluded.note, deleted = 0, updated_at = excluded.updated_at"
                ),
                {
                    "u": user["id"],
                    "id": body.id,
                    "et": body.entry_type,
                    "amt": body.amount,
                    "fdc": 1 if body.from_daily_cash else 0,
                    "dt": body.date,
                    "note": body.note,
                    "ts": ts,
                },
            )
        return {"ok": True, "id": body.id, "updated_at": ts}

    @router.delete("/piggy/{item_id}")
    def delete_piggy(item_id: str, user: dict = Depends(get_current_user)):
        eng = get_engine()
        ts = _now_iso()
        with eng.begin() as conn:
            conn.execute(
                text("UPDATE piggy_bank_ledger SET deleted = 1, updated_at = :ts WHERE user_id = :u AND id = :id"),
                {"u": user["id"], "id": item_id, "ts": ts},
            )
        return {"ok": True}

    @router.post("/recategorize")
    def recategorize_expenses(dry_run: bool = True, user: dict = Depends(get_current_user)):
        """Non-destructively preview (dry_run=true) or apply 8-category re-classification on existing expenses."""
        eng = get_engine()
        with eng.connect() as conn:
            rows = [
                dict(r)
                for r in conn.execute(
                    text("SELECT offline_id, name, note, date, cat FROM expenses WHERE user_id = :u AND deleted = 0"),
                    {"u": user["id"]},
                ).mappings()
            ]
        report = recategorize_rows(rows)
        if not dry_run and report["changes"]:
            ts = _now_iso()
            with eng.begin() as conn:
                for ch in report["changes"]:
                    conn.execute(
                        text("UPDATE expenses SET cat = :c, updated_at = :ts WHERE user_id = :u AND offline_id = :id"),
                        {"c": ch["to"], "ts": ts, "u": user["id"], "id": ch["offline_id"]},
                    )
        return {"dry_run": dry_run, **report}

    @router.get("/net-worth", include_in_schema=True)
    def get_net_worth(refresh: bool = False, user: dict = Depends(get_current_user)):
        """Unified Net Worth (XAF) aggregator combining Daily Cash, Savings, Piggy Bank, ChipsMe, KOPIA, Crypto & BRVM."""
        eng = get_engine()
        pf = get_portfolio(refresh=refresh, user=user)
        with eng.connect() as conn:
            exp_rows = [
                dict(r)
                for r in conn.execute(
                    text("SELECT amount, type, cat FROM expenses WHERE user_id = :u AND deleted = 0"),
                    {"u": user["id"]},
                ).mappings()
            ]
            ledger_rows = [
                dict(r)
                for r in conn.execute(
                    text("SELECT entity, entry_type, amount, paid, quantity, unit_profit, import_id FROM ledger_entries WHERE user_id = :u AND deleted = 0"),
                    {"u": user["id"]},
                ).mappings()
            ]

        # Personal cash (excluding savings_transfer category since piggy/savings transfers are tracked via ledger)
        personal_in = sum(float(r["amount"] or 0) for r in exp_rows if r["type"] == "in")
        personal_out = sum(float(r["amount"] or 0) for r in exp_rows if r["type"] == "out" and r.get("cat") != "savings_transfer")
        savings_bal = sum(
            (float(r["amount"] or 0) if r["entry_type"] in ("deposit", "cashback") else -float(r["amount"] or 0))
            for r in ledger_rows if r.get("entity") == "savings"
        )
        kopia_bal = sum(
            (float(r["amount"] or 0) if r["entry_type"] in ("venture_cash", "income") else -float(r["amount"] or 0))
            for r in ledger_rows if r.get("entity") == "venture"
        )
        chips_cash = 0.0
        for r in ledger_rows:
            if (r.get("entity") or "chipsme") != "chipsme" or r.get("import_id"):
                continue
            et = r.get("entry_type")
            if et in ("opening_cash", "capital_in", "payment"):
                chips_cash += float(r["amount"] or 0)
            elif et == "sale":
                chips_cash += float(r["paid"] or 0)
            elif et in ("expense", "cash_short"):
                chips_cash -= float(r["amount"] or 0)

        daily_cash = round((personal_in - personal_out) + pf["piggy"]["daily_cash_delta_xaf"], 2)
        piggy_bal = pf["piggy"]["balance_xaf"]
        crypto_val = pf["crypto"]["total_value_xaf"]
        brvm_val = pf["brvm"]["total_value_xof"]
        total_nw = round(daily_cash + savings_bal + piggy_bal + chips_cash + kopia_bal + crypto_val + brvm_val, 2)

        return {
            "total_net_worth_xaf": total_nw,
            "market_pnl_xaf": pf["market_pnl_xaf"],
            "breakdown": {
                "daily_cash_xaf": daily_cash,
                "savings_xaf": round(savings_bal, 2),
                "piggy_bank_xaf": piggy_bal,
                "chipsme_xaf": round(chips_cash, 2),
                "kopia_xaf": round(kopia_bal, 2),
                "crypto_xaf": crypto_val,
                "brvm_xaf": brvm_val,
            },
        }

    return router
