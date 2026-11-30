# SpendWise

Personal finance tracker: offline-first web app with cloud sync, a spending
detector, a saving planner and a receipt scanner.

## Structure

```
public/index.html         the whole app (HTML, CSS, JS)
public/service-worker.js  offline cache (never caches /api)
app.py                    FastAPI backend: accounts, sync, receipt scanner
test_app.py               backend tests
vercel.json               Vercel settings (FastAPI preset, headers)
```

## How it runs

- Vercel serves `public/` from its CDN and runs `app.py` for every `/api/...` route.
- Data is stored in a Neon Postgres database connected to the Vercel project
  (`DATABASE_URL`). Locally, without `DATABASE_URL`, it uses a `dev.db` SQLite file.
- The app keeps a copy of everything in the browser, so it works offline and
  syncs when the connection comes back.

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

Open http://localhost:8000. Run the tests with `python -m pytest -q`.

## Deploy

Push to `main`; Vercel builds and deploys automatically. Pushes to other branches
get a preview deployment first.
