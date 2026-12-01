# Google Sheets sync and installable app (business stage 4) — design spec

Date: 2026-12-01
Branch: `feat/sheets-sync`, from `main`
Status: design approved in chat, awaiting review of this spec

## Goal

New ChipsMe sales and payments appear in the owner's existing Google Sheet tabs,
and SpendWise can be installed on a phone and reports its offline sync honestly.

## Approach

The server reads the account's new records from its database and posts them to a
small script bound to the owner's sheet (a Google Apps Script web app). The
script places them in the tabs. Data moves one way, app to sheet.

Rejected: the browser posting to the script (Apps Script answers cannot be read
reliably from a browser) and the app reading the sheet back.

## Which records are sent

All of these must hold:

- the account is signed in and sync is turned on;
- `entity` is ChipsMe and the type is `sale` or `payment`;
- the record is not deleted and was not imported from the spreadsheet;
- its date is on or after the start date the owner chose (default: the day sync is
  turned on);
- it has not been accepted by the script before;
- the person it names, if any, has reached the server.

Nothing else is sent: no restock, loss or expense, no second business, savings or
personal money.

## Where rows go

The layout lives in the script, so the owner can adjust it.

**`Backup Daily ChipsMe Record`** (header row 10), one row per sale, written into
the first row after the last row that has a name:

| Column | Value |
|---|---|
| A (ID) | left as it is |
| B | date |
| C | person's name, or "Walk-in" |
| D | product name |
| E | packets |
| F | 100 (price of one piece) |
| G | packets × 25 |
| H | packets × 2,500 |
| I | H − J |
| J | amount due |
| K | packets × profit per packet |
| L | `Approved` when fully paid, else `Pending` |

**`Pending List`** (header row 5), written into the first row after the last row
that has a name:

| Case | A | B | C | D | E | F |
|---|---|---|---|---|---|---|
| sale not fully paid | date | name | amount | paid | formula C − D | `Pending` |
| sale paid above its amount | date | name | amount | paid | formula C − D (below zero) | `Overpaid` |
| payment | date | name | 0 | money received | formula C − D | `Payment` |

Rules:

- Existing rows are never edited. If any cell a new row would use is filled or
  merged (column B of the record tab excepted, which may hold a pre-filled date),
  the script writes nothing more and names the row.
- Each written row carries a note `spendwise:<record id>` on its name cell. A
  record whose note already exists in that tab is not written again. Each tab is
  checked separately, so a half-finished send completes later.
- A name or product starting with `=`, `+`, `-` or `@` is written as text.
- If a tab or its expected headers are missing, the script writes nothing and
  says which.
- One send runs at a time (script lock).

## Server

All routes require sign-in and act only on the signed-in account. Settings are
kept on the server and are not part of the synced preferences.

| Route | Does |
|---|---|
| `GET /api/sheets` | address, secret, start date, on/off, last send time, last error, number waiting |
| `PUT /api/sheets` | saves address, start date and on/off; creates the secret the first time |
| `POST /api/sheets/test` | asks the script to check its tabs; writes nothing |
| `POST /api/sheets/send` | sends up to 100 waiting records and marks the accepted ones |

- A new table `sheet_sent (user_id, record_id, sent_at)` records what the script
  accepted.
- Changing the address forgets what was accepted, so everything since the start
  date is sent to the new address; the script's notes prevent duplicates. A new address is always saved switched off.
- The address must match
  `https://script.google.com/macros/s/<id>/exec`. The only redirect followed is
  to `https://script.googleusercontent.com/`.
- Request to the script: `{secret, action: "test" | "send", records: [...]}`.
  Each record: `id`, `type`, `date`, `name`, `product`, `packets`, `amount`,
  `paid`, `gain`. Stored names are unescaped before sending.
- Answer: `{ok, accepted: [ids], error}`. Only listed ids that were sent are
  marked.
- Timeout 25 seconds. Nothing from the records is logged.

## The script

`public/sheets-script.gs` is part of the app and holds no secret. The app shows it
with the account's secret filled in, ready to copy. The script rejects a request
whose secret does not match.

## Screen

"Google Sheets", opened from Money settings. English and French.

- Setup steps, in order: make a copy of the sheet and test there first; copy the
  script; in the sheet choose Extensions, Apps Script, paste, deploy as a web app
  (execute as the owner, access for anyone with the link); paste the web app
  address; Test connection; turn sync on. Before switching to the real sheet's
  address, delete test records in the app.
- Start date, on/off switch, Test connection, Send now.
- Last send time, number of records waiting, last error.
- A reminder that edits and deletions in the app do not change the sheet.

Guests see a message to sign in.

When sync is on, the app sends by itself after its records have synced to the
server, at most once every 15 seconds, and again while records are waiting.

## Known limits of the sheet

- Owner totals on `Pending List` add hand-picked cells, so new rows count only in
  the final total.
- Summary formulas on the record tab stop near row 878; the owner extends them.
- A later payment does not change the status of the earlier sale row.
- Deleting a record in the app after it was sent leaves its row in the sheet.

## Installable app

- Real icon files in `public/icons/` (192, 512 and 180 pixels), made from the icon
  the app already embeds.
- The page links `/manifest.json` and the icon files instead of embedded data.
  Manifest colours match the app. Its shortcuts are removed, because the app does
  not read the addresses they open.
- The service worker precaches the manifest and icons, and answers only from its
  current cache, so an update shows after one reload.

## Offline

Records are already saved on the device and synced on reconnect. The reconnect
banner is changed to report the real result: "synced" only when the sync succeeded
and nothing is waiting, otherwise the number of changes still waiting. Guests see
no sync message. Commands and voice still need a connection.

## Errors

| Case | Screen |
|---|---|
| Address not accepted | explains the expected form |
| Script unreachable or too slow | try again; records stay waiting |
| Wrong secret | copy the script again and redeploy |
| Tab or header missing | names what is missing |
| Any other script error | shows its short message |

A failed send never changes app data.

## Code layout

- `app.py` — settings, selection, sending.
- `public/sheets-script.gs` — placement in the sheet.
- `public/sheets-ui.js` — the screen and automatic sending.
- `public/index.html`, `public/service-worker.js`, `public/manifest.json` — install
  and banner changes.

## Testing

- `test_app.py`: selection rules, address and redirect checks, marking accepted
  records, errors, account isolation, with the script replaced by a fake.
- `test_sheets_script.mjs`: the script run against a fake spreadsheet: placement,
  no duplicates, half-finished sends, text safety, missing headers, wrong secret.
- Browser checks at phone and desktop sizes in both languages, and installability.
- The owner tests real sending on a copy of the sheet before using the real one.

## Out of scope

Reading from the sheet, other tabs, sending edits or deletions, other pockets of
money, and offline commands.
