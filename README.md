# SpendWise

Personal finance tracker: offline-first web app with cloud sync, a spending
detector, a saving planner and a receipt scanner.

## Structure

```
public/index.html         the whole app (HTML, CSS, JS)
public/i18n.js            English / French translations
public/service-worker.js  offline cache (never caches /api)
app.py                    FastAPI backend: accounts, sync, receipt scanner
test_app.py               backend tests
test_*.mjs                translation, load-order and prefs-sync tests
tools/i18n_extract.py     lists strings missing a French translation
vercel.json               Vercel settings (FastAPI preset, headers)
```

## How it runs

- Vercel serves `public/` from its CDN and runs `app.py` for every `/api/...` route.
- Data is stored in a Neon Postgres database connected to the Vercel project
  (`DATABASE_URL`). Locally, without `DATABASE_URL`, it uses a `dev.db` SQLite file.
- The app keeps a copy of everything in the browser, so it works offline and
  syncs when the connection comes back.

### Features

- Accounts and sync across devices (guest mode works without an account)
- Notifications page, grouped by day
- Edit Profile with a synced photo
- Password change (Security & Password page)
- English and French
- ChipsMe: sales to customers and sellers, payments, debts, stock, losses,
  low-stock alerts, and a one-time import of spreadsheet history
- Money overview: net worth across ChipsMe, a second business, savings and
  personal money, startup-capital recovery, and a daily spending limit. Names,
  the capital target and the limit are typed in the app (Money settings).

### Importing the ChipsMe spreadsheet

Run locally (needs `pip install openpyxl`), writing the output outside this
folder because the repository is public:

```
python tools/chipsme_import.py export.xlsx C:\somewhere\chipsme-import.json --seller "Name"
```

Then in the app: ChipsMe, Import, choose the file, check the names, confirm.

### Environment variables (Vercel project settings)

| Name | Needed for |
|------|-----------|
| `DATABASE_URL` | Added automatically when Neon is connected to the project |
| `ANTHROPIC_API_KEY` | Receipt scanner (optional; without it the scanner says it isn't set up) |

## Local development

```
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app:app --reload
```

Open http://localhost:8000.

Tests (the `.mjs` ones need Node; plain `node --test` does not pick them up, so name them):

```
python -m pytest -q
node --test test_i18n.mjs
node --test test_loadorder.mjs
node --test test_prefsync.mjs
node --test test_chipsme.mjs
node --test test_chipsme_store.mjs
node --test test_money.mjs
python tools/i18n_extract.py
```

The last command should report `0 missing`.

## Deploy

Push to `main`; Vercel builds and deploys automatically. Pushes to other branches
get a preview deployment first.
