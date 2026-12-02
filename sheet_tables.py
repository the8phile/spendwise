"""The tables the website writes to the owner's sheet. Pure: records in, tables out.
Totals follow public/chipsme.js; test_sheet_cases.json holds both to the same figures."""
import html

TAB_NAMES = ["SW Sales", "SW Credit", "SW Customers", "SW Stock and money", "SW Monthly", "SW Overview"]
DEFAULT_PRODUCTS = [("mini", "ChipsMe Mini", 2000, 200), ("max", "ChipsMe Max", 2000, 250),
                    ("peanut", "Peanut", 2000, 250), ("mata", "Mata chips", 2000, 0)]   # price, profit
NOT_SET = "Not set"
OPENINGS = ("opening_cash", "opening_stock")
STOCK_AND_MONEY = {"restock": "Restock", "loss": "Lost packets", "expense": "Expense",
                   "capital_in": "Money I put in", "opening_stock": "Opening stock", "opening_cash": "Opening cash"}
MONTH_FIELDS = ("sales", "packets", "gain", "losses", "expenses", "given", "received")


def money(value) -> float:
    return round(value + 1e-9, 2)


def plain(value) -> str:
    return html.unescape(value or "")   # the app stores typed text HTML-escaped


def newest_openings(entries: list) -> list:
    """Two devices can each set an opening figure; only the newest (largest id) counts."""
    newest = {}
    for e in entries:
        if e["entry_type"] in OPENINGS:
            slot = (e["entry_type"], e["product_key"] or "")
            if slot not in newest or e["offline_id"] >= newest[slot]["offline_id"]:
                newest[slot] = e
    return [e for e in entries
            if e["entry_type"] not in OPENINGS or newest[(e["entry_type"], e["product_key"] or "")] is e]


def build_tables(products: list, contacts: list, entries: list) -> list:
    # name and cost of one packet (price minus profit), as stockValue in chipsme.js
    catalog = {key: (name, max(price - profit, 0)) for key, name, price, profit in DEFAULT_PRODUCTS}
    for p in products:
        catalog[p["product_key"]] = (plain(p["name"]), max((p["price"] or 0) - (p["unit_profit"] or 0), 0))
    people = {c["contact_id"]: c for c in contacts}
    sales, credit, stock_money, months, customers = [], [], [], {}, {}
    stock, opened, cash, owed, cash_set = {key: 0 for key in catalog}, set(), 0, 0, False
    total_gain = 0

    def product(key):
        return catalog[key][0] if key in catalog else key

    def person(contact_id):
        return plain(people[contact_id]["name"]) if contact_id in people else "Walk-in"

    def customer(contact_id):
        key = contact_id if contact_id in people else ""
        return customers.setdefault(key, {"packets": 0, "bought": 0, "gain": 0, "owes": 0})

    def count(date, field, value):
        if date:
            months.setdefault(date[:7], dict.fromkeys(MONTH_FIELDS, 0))[field] += value

    def owe(date, contact_id, kind, added, paid, note):
        nonlocal owed
        owed += added - paid
        customer(contact_id)["owes"] += added - paid
        credit.append([date, person(contact_id), kind, money(added), money(paid), note])

    for contact_id, c in people.items():
        if not c["deleted"]:
            customer(contact_id)

    for e in newest_openings(sorted(entries, key=lambda e: (e["date"] or "", e["offline_id"]))):
        kind, date, who, key = e["entry_type"], e["date"] or "", e["contact_id"] or "", e["product_key"] or ""
        quantity, amount, paid = e["quantity"] or 0, e["amount"] or 0, e["paid"] or 0
        note, imported = plain(e["note"]), bool(e["import_id"])
        if kind == "sale":
            gain = quantity * (e["unit_profit"] or 0)
            total_gain += gain   # rounded once, at the end
            left = 0 if imported else max(amount - paid, 0)
            sales.append([date, person(who), product(key), quantity, amount, paid, money(left), money(gain)])
            for field, value in (("packets", quantity), ("bought", amount), ("gain", gain)):
                customer(who)[field] += value
            for field, value in (("sales", 1), ("packets", quantity), ("gain", gain)):
                count(date, field, value)
            if not imported:   # imported sales are history: no effect on stock, cash or debt
                stock[key] = stock.get(key, 0) - quantity
                cash += paid
                if amount > paid:
                    owe(date, who, "Credit sale", amount, paid, note)
                    count(date, "given", amount - paid)
                elif paid > amount:
                    owe(date, who, "Payment", 0, paid - amount, note)
                    count(date, "received", paid - amount)
        elif kind == "opening_debt":
            owe(date, who, "Old debt", amount, 0, note)
            count(date, "given", amount)
        elif kind == "cash_short":   # counted cash was short: owed back, so capital is unchanged
            cash -= amount
            owe(date, who, "Cash to repay", amount, 0, note)
        elif kind == "payment":
            cash += amount
            owe(date, who, "Payment", 0, amount, note)
            count(date, "received", amount)
        elif kind in ("opening_stock", "restock"):
            stock[key] = stock.get(key, 0) + quantity
            if kind == "opening_stock":
                opened.add(key)
        elif kind == "loss":
            stock[key] = stock.get(key, 0) - quantity
            count(date, "losses", amount)
        elif kind == "expense":
            cash -= amount
            count(date, "expenses", amount)
        elif kind in ("capital_in", "opening_cash"):
            cash += amount
            cash_set = cash_set or kind == "opening_cash"
        if kind in STOCK_AND_MONEY:
            stock_money.append([
                date, STOCK_AND_MONEY[kind], product(key),
                quantity if kind in ("restock", "loss", "opening_stock") else "",
                amount if kind in ("loss", "expense", "capital_in", "opening_cash") else "", note])

    people_rows = []
    for contact_id, c in customers.items():
        kind = "" if not contact_id else "Seller" if people[contact_id]["kind"] == "seller" else "Customer"
        people_rows.append([person(contact_id), kind] + [money(c[f]) for f in ("packets", "bought", "gain", "owes")])
    people_rows.sort(key=lambda r: (-r[5], r[0].lower()))

    monthly = [[month + "-01", m["sales"], money(m["packets"]), money(m["gain"]), money(m["losses"]),
                money(m["gain"] - m["losses"]), money(m["expenses"]), money(m["given"]), money(m["received"])]
               for month, m in sorted(months.items())]

    ready = cash_set and all(key in opened for key in catalog)
    capital = sum(max(stock[key], 0) * cost for key, (_, cost) in catalog.items()) + cash + owed
    overview = [
        ["Number of sales", len(sales)], ["Total sold", money(sum(r[4] for r in sales))],
        ["Gain", money(total_gain)], ["Packets sold", money(sum(r[3] for r in sales))],
        ["Money owed", money(owed)], ["Cash", money(cash) if cash_set else NOT_SET]]
    overview += [["Stock: " + name, money(stock[key]) if key in opened else NOT_SET]
                 for key, (name, _) in catalog.items()]
    overview.append(["Capital", money(capital) if ready else NOT_SET])

    headers = [
        ["Date", "Customer", "Product", "Packets", "Selling price", "Paid at sale", "Left on credit", "Gain"],
        ["Date", "Customer", "Type", "Added", "Paid", "Note"],
        ["Customer", "Kind", "Packets", "Bought", "Gain", "Owes now"],
        ["Date", "Type", "Product", "Packets", "Amount", "Note"],
        ["Month", "Sales", "Packets", "Gain", "Losses", "Profit", "Expenses", "Credit given", "Payments received"],
        ["Item", "Value"]]
    rows = [sales, credit, people_rows, stock_money, monthly, overview]
    return [{"name": n, "headers": h, "rows": r} for n, h, r in zip(TAB_NAMES, headers, rows)]
