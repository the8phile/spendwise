import datetime as dt

import pytest

openpyxl = pytest.importorskip("openpyxl")
from tools.chipsme_import import build, main  # noqa: E402


def workbook(tmp_path):
    wb = openpyxl.Workbook()
    s = wb.active
    s.title = "Backup Daily ChipsMe Record"
    for col, v in enumerate(["ID", "Buy Date", "NAME", "Product", "Packets", "UNIT", "QTY",
                             "FIX PRICE", "SELLER PROFITE", "SELLING PRICE", "ChipsMe Gain", "Status"], 1):
        s.cell(10, col, v)
    rows = [["N1", dt.datetime(2025, 3, 3), "Ana  ", "ChipsMe Mini", 2, 100, 50, 5000, 1000, 4000, 300, "Approve"],
            ["N2", dt.datetime(2025, 3, 4), "ana", "ChipsMe Max", 4, 100, 100, 10000, 2000, 8000, 1000, "Approve"],
            ["N3", dt.datetime(2025, 3, 5), None, None, None]]
    for r in rows:
        s.append(r)
    p = wb.create_sheet("Pending List")
    for col, v in enumerate(["Date", "Clients Names", "Item Price", "Money given", "Money Felt", "REMARK"], 1):
        p.cell(5, col, v)
    p.append(["", "Ben", 2000, 1500, 500, "Pending"])
    p.append([dt.datetime(2026, 1, 8), "Ana", 4000, 0, 4000, "Complete "])
    p.append([None, "Cleo", 1000, 1000, 0, "Complete"])
    path = tmp_path / "in.xlsx"
    wb.save(path)
    return path


def test_build(tmp_path):
    data = build(workbook(tmp_path), sellers=["BEN"])
    assert [(c["name"], c["kind"]) for c in data["contacts"]] == [("Ana", "customer"), ("Ben", "seller")]
    first = data["sales"][0]
    assert (first["quantity"], first["amount"], first["unit_profit"], first["date"], first["product_key"]) == \
        (2, 4000, 150, "2025-03-03", "mini")
    assert data["sales"][1]["product_key"] == "max" and data["sales"][1]["contact_key"] == first["contact_key"]
    assert [(d["amount"], d["flagged"], d["date"]) for d in data["debts"]] == \
        [(500, False, ""), (4000, True, "2026-01-08")]
    assert data["total_owed"] == 4500 and data["skipped"] == 0


def test_text_amounts_are_reported_not_zeroed(tmp_path):
    path = workbook(tmp_path)
    wb = openpyxl.load_workbook(path)
    wb["Backup Daily ChipsMe Record"].append(
        ["N4", dt.datetime(2025, 3, 6), "Dee", "ChipsMe Mini", 1, 100, 25, 2500, 500, "2 000", 150, "Approve"])
    wb["Pending List"].append([None, "Eve", 2000, 0, "2 000", "Pending"])
    wb.save(path)
    data = build(path)
    assert data["skipped"] == 2 and len(data["skipped_rows"]) == 2
    assert all(c["name"] not in ("Dee", "Eve") for c in data["contacts"])


def test_refuses_output_inside_repo(tmp_path):
    with pytest.raises(SystemExit):
        main([str(workbook(tmp_path)), "chipsme-import.json"])
