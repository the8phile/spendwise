"""Turn the ChipsMe spreadsheet export into an import file for the app.

    python tools/chipsme_import.py export.xlsx C:/somewhere-outside-repo/import.json --seller "Name"

Needs openpyxl (local use only). The repository is public: keep both files out of it.
"""
import argparse
import datetime as dt
import json
from pathlib import Path

import openpyxl

REPO = Path(__file__).resolve().parent.parent


def clean(name) -> str:
    return " ".join(str(name or "").split())


def number(value):
    """A cell as a number: empty is 0, text is None (reported, never guessed)."""
    if value is None or (isinstance(value, str) and not value.strip()):
        return 0.0
    return float(value) if isinstance(value, (int, float)) else None


def day(value) -> str:
    return value.date().isoformat() if isinstance(value, dt.datetime) else ""


def product(value) -> str:
    v = str(value or "").lower()
    return next((k for k in ("max", "peanut", "mata") if k in v), "mini")


def build(path, sellers=()) -> dict:
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    contacts: dict[str, dict] = {}
    seller_keys = {clean(s).casefold() for s in sellers}

    def contact(name: str) -> str:
        key = name.casefold()
        contacts.setdefault(key, {"key": key, "name": name,
                                  "kind": "seller" if key in seller_keys else "customer"})
        return key

    sales, debts, skipped = [], [], []
    for index, row in enumerate(wb["Backup Daily ChipsMe Record"].iter_rows(min_row=11, max_col=12, values_only=True), 11):
        row = tuple(row) + (None,) * (12 - len(row))
        _, date, name, prod, packets, _unit, _qty, _fix, _margin, due, gain, _status = row
        name = clean(name)
        if not name and not packets:
            continue
        values = [number(packets), number(due), number(gain)]
        if not name or None in values or values[0] <= 0 or values[1] < 0:
            skipped.append(f"Backup Daily ChipsMe Record row {index}")
            continue
        sales.append({"contact_key": contact(name), "product_key": product(prod),
                      "quantity": number(packets), "amount": number(due),
                      "unit_profit": round(max(number(gain), 0) / number(packets), 2), "date": day(date)})
    for index, row in enumerate(wb["Pending List"].iter_rows(min_row=6, max_col=6, values_only=True), 6):
        row = tuple(row) + (None,) * (6 - len(row))
        date, name, _price, _given, left, remark = row
        name = clean(name)
        if number(left) is None:
            skipped.append(f"Pending List row {index}")
            continue
        if number(left) <= 0:
            continue
        if not name:
            name = "Unknown"
        remark = clean(remark)
        debts.append({"contact_key": contact(name), "amount": number(left), "date": day(date),
                      "note": remark, "flagged": remark.casefold() != "pending"})
    wb.close()
    return {"version": 1, "contacts": list(contacts.values()), "sales": sales, "debts": debts,
            "skipped": len(skipped), "skipped_rows": skipped,
            "total_owed": round(sum(d["amount"] for d in debts), 2)}


def main(argv=None) -> None:
    p = argparse.ArgumentParser()
    p.add_argument("xlsx")
    p.add_argument("out")
    p.add_argument("--seller", action="append", default=[])
    args = p.parse_args(argv)
    out = Path(args.out).resolve()
    if out.is_relative_to(REPO):
        raise SystemExit("Refusing to write customer data inside the repository.")
    data = build(args.xlsx, args.seller)
    out.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    print(f"{len(data['sales'])} sales, {len(data['debts'])} open debts, {len(data['contacts'])} names, "
          f"{data['skipped']} rows skipped. Total owed: {data['total_owed']}")
    for row in data["skipped_rows"]:
        print("  skipped (check this row):", row)


if __name__ == "__main__":
    main()
