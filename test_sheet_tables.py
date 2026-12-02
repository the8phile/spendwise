"""Run with: python -m pytest -q"""
import json
from pathlib import Path

from sheet_tables import DEFAULT_PRODUCTS, TAB_NAMES, build_tables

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


def test_gain_is_rounded_once_like_the_months():
    built = tables(entries=[entry(i, "sale", quantity=4.8, amount=9600, paid=9600, unit_profit=208.33)
                            for i in ("a", "b")])
    assert dict(built["SW Overview"]["rows"])["Gain"] == built["SW Monthly"]["rows"][0][3] == 1999.97


def test_missing_cash_is_money_to_repay():
    me = [{"contact_id": "me", "name": "Me", "kind": "customer", "deleted": 0}]
    built = tables(contacts=me, entries=[entry("a", "opening_cash", amount=70000),
                                         entry("b", "cash_short", amount=10000, contact_id="me")])
    shown = dict(built["SW Overview"]["rows"])
    assert (shown["Cash"], shown["Money owed"]) == (60000, 10000)
    assert built["SW Credit"]["rows"] == [["2026-03-01", "Me", "Cash to repay", 10000, 0, ""]]
    assert built["SW Customers"]["rows"][0][5] == 10000
    assert built["SW Monthly"]["rows"] == []


def test_default_profits_match_the_app():
    assert [p[3] for p in DEFAULT_PRODUCTS] == [200, 250, 250, 0]
