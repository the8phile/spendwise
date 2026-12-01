# iPhone Home Screen box

## Goal

A box on the owner's iPhone Home Screen shows net worth, today's ChipsMe results, money owed and
Savings, without opening SpendWise.

An iPhone does not let a web app make its own Home Screen box. The box is drawn by the free
Scriptable app, which the owner installs from the App Store and which runs a short script copied
from SpendWise.

## Decisions

- The app saves a small summary to the server after each full sync. The box reads it. The money rules
  stay in one place, the app.
- What the server can already work out (today's results and Savings) it reads from the records when
  the box asks, so these are current even when the app stays closed.
- Rejected: calculating every figure on the server (a second copy of the money rules), and sending
  all records to the box (its key would then open customer names).

## What the box shows

Made for the medium (wide) size. Amounts are in FCFA with a comma between thousands.

| Line | Content |
|---|---|
| Net worth | The total, and this month's change with its percentage |
| Today | Packets sold, sales and profit; or "No sales recorded today" |
| Owed to me | Total customers owe |
| Savings | Balance and the last cashback, two decimals when not whole |
| Footer | When the app last saved the summary |

A small box shows the Net worth and Today lines only.

## Box screen

Reached from Money settings, as "Home Screen box". It needs a signed-in account.

- Off: "Create script" makes a key and shows the script with a "Copy" button. The key is shown only
  this once.
- On: shows when the summary was last saved, "Make a new script" (the old key stops) and "Turn off".
- A line warns that the amounts are visible to anyone who sees the Home Screen, and that the script
  holds a key and must not be shared.
- Steps for Scriptable are written on the screen.

## The key

- A long random value, separate from the sign-in session. The server stores only its hash.
- It can read the box figures of its own account and nothing else: no names, no single records, no
  changes. It is not accepted as a sign-in, and a sign-in token is not accepted in its place.
- It is sent in the `Authorization` header, never in the address.
- One per account. "Make a new script", "Turn off" and changing the password stop it. Logging out
  does not, because the box is meant to work while the app is closed.
- Scriptable may keep scripts in the owner's iCloud Drive, so the key can be stored there too.

## Summary saved by the app

Net worth, the Savings amount included in it, this month's earnings, the cashback included in those
earnings, the month they belong to, and the total owed. They are the numbers the app's own screens
show.

The app saves it only while the box is on, a few seconds after a change or after opening, and only
when both record stores have synced with nothing left waiting. So a phone with old or unsent records
cannot replace newer figures. A device sends it only when its figures differ from what it last sent,
and names the account they belong to; the server refuses a summary sent under another account.

## Server

One new table, one row per account: key hash, summary, time saved.

| Route | Who | Does |
|---|---|---|
| `GET /api/box` | signed in | Whether the box is on and when the summary was saved |
| `POST /api/box` | signed in | Makes or replaces the key and returns it once |
| `DELETE /api/box` | signed in | Turns the box off |
| `PUT /api/box/summary` | signed in | Saves the summary; refused while the box is off. Only finite numbers and a month are accepted |
| `GET /api/box/view` | box key | The figures to draw; 401 for a missing or stopped key |

`GET /api/box/view` puts together, for the current day in Cameroon time (UTC+1):

- Today: the same figures and rules as the evening notification.
- Savings and the last cashback: from the records on the server.
- Net worth: saved net worth, minus the saved Savings amount, plus Savings now.
- This month's change: saved earnings, minus the saved cashback, plus this month's cashback on the
  server. The percentage is that change against net worth minus the change, and is left out when
  that is 0 or less. When the summary belongs to an earlier month, no change line is shown.
- Owed: from the summary.
- Before the first summary is saved, it answers that the app must be opened once.

Every account may use the box. The routes cost little and show only that account's figures.

## Script

`public/home-box.js` is the template. The app fills in its own address, the key and the English or
French labels, following the app's language at the time of copying.

- Asks iOS to refresh after 15 minutes. iOS decides the real time.
- Without a connection it shows the last figures it received, with their time.
- When the key is refused it forgets the stored figures and asks for a new script.
- A tap opens SpendWise in Safari.

## App

New page `box` with its own script file, in the same style as the notifications and Google Sheets
screens. It joins the pages that a background sync does not redraw. The service worker cache version
goes up. All new text is in English and French.

## Testing

- Python: key made, replaced, turned off and stopped by a password change; the key and the sign-in
  token not accepted in each other's place; one account never sees another's figures; summary
  validation; today's figures; cashback added after the summary; a new month.
- JavaScript: the summary matches the screens; nothing is saved while the box is off or while records
  wait to sync; the script draws the figures, the offline case and the refused key, with stand-ins
  for Scriptable.
- Owner on the iPhone: install Scriptable, create and paste the script, add the box, compare it with
  the app. The preview uses the live data.

## Not included

- Opening the installed web app from a tap, hiding amounts on the box, other layouts, Android.
- Instant updates. Figures other than today's results and Savings change after the app next syncs.
