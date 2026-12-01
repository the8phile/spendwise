# SpendWise

Personal finance tracker: offline-first web app with cloud sync, a spending
detector, a saving planner and a receipt scanner.

## Structure

```
public/index.html         the whole app (HTML, CSS, JS)
public/i18n.js            English / French translations
public/service-worker.js  offline cache (never caches /api)
public/chipsme*.js        ChipsMe calculations, local store and screens
public/money*.js          money overview calculations and screens
public/commands*.js       typed and spoken commands: rows, screen, voice
public/sheets-ui.js       Google Sheets screen and automatic sending
public/sheets-script.gs   Apps Script that writes the website's tabs
public/manifest.json      install settings (icons in public/icons/)
app.py                    FastAPI backend: accounts, sync, receipt scanner, AI routes
sheet_tables.py           builds the tables written to the sheet
notify.py                 web push and the daily messages
public/notify-ui.js       phone notifications screen
test_app.py               backend tests
test_*.mjs                frontend tests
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
- Commands: type or say one sentence in English or French; Claude proposes the
  records, you check them, then save. Only listed accounts can use it.
- Google Sheets: the website rewrites its own `SW ` tabs (sales, credit,
  customers, stock and money, monthly, overview) after each change, and can
  clear them. Other tabs are never touched. Nothing is read from the sheet.
- Installable on phones; works offline and reports what is still waiting.
- Phone notifications: daily savings cashback added each morning and a ChipsMe
  summary each evening. On an iPhone the app must be on the Home Screen.

### Importing the ChipsMe spreadsheet

Run locally (needs `pip install openpyxl`), writing the output outside this
folder because the repository is public:

```
python tools/chipsme_import.py export.xlsx C:\somewhere\chipsme-import.json --seller "Name"
```

Then in the app: ChipsMe, Import, choose the file, check the names, confirm.

### Connecting a Google Sheet

In the app: Money settings, Google Sheets. Copy the script, open your Google
Sheet, choose Extensions, Apps Script, replace everything with the script and
save. Choose Deploy, New deployment, Web app; execute as yourself, access for
anyone. Paste the web app address into the app, save, test the connection, turn
sync on and tap Send now. Keep the address and the script private. Do not type
in the `SW ` tabs: they are rewritten. Try it on a test sheet first.

### Environment variables (Vercel project settings)

| Name | Needed for |
|------|-----------|
| `DATABASE_URL` | Added automatically when Neon is connected to the project |
| `ANTHROPIC_API_KEY` | Commands and receipt scanner (optional; without it they say they aren't set up) |
| `AI_ALLOWED_EMAILS` | Comma-separated emails allowed to use AI features; empty means nobody. List only emails that already have an account: sign-up does not verify them |
| `GROQ_API_KEY` | Voice transcription (optional; without it the browser's speech recognition is used) |
| `CRON_SECRET` | The two daily jobs (without it they refuse to run); a long random value |

Select both Production and Preview for them, then redeploy. Set a monthly spend
limit in the Anthropic console.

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
node --test test_commands.mjs
node --test test_sheets_script.mjs
node --test test_sheets_ui.mjs
node --test test_notify_ui.mjs
node --test test_install.mjs
python tools/i18n_extract.py
```

The last command should report `0 missing`.

## Deploy

Push to `main`; Vercel builds and deploys automatically. Pushes to other branches
get a preview deployment first.
