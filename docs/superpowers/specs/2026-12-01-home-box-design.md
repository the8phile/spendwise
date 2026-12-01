# iPhone Home Screen box

## Goal

The owner sees net worth, today's ChipsMe results, money owed and Savings from the iPhone Home
Screen, without opening SpendWise.

An iPhone does not let a web app make its own Home Screen box. The first version used the Scriptable
app, which does not run on the owner's iPhone (iOS 16.7). It is replaced by an iOS Shortcut: a
Shortcuts box or icon named SpendWise which, when tapped, asks SpendWise for the figures and shows
them in a pop-up. The box itself shows only the name.

## Decisions

- The app saves a small summary to the server after each change. The shortcut reads it. The money
  rules stay in one place, the app.
- What the server can already work out (today's results and Savings) it reads from the records when
  asked, so these are current even when the app stays closed.
- The server answers with ready text, so the shortcut needs only two actions: "Get Contents of URL"
  and "Show Result".
- Rejected: calculating every figure on the server (a second copy of the money rules), and sending
  all records to the phone (its key would then open customer names).

## What the pop-up shows

Amounts are in FCFA with a comma between thousands, in English or French.

- Net worth, and this month's change with its percentage.
- Today: packets sold, sales, profit and any losses; or "No sales recorded today."
- Total customers owe.
- Savings, with the last cashback.
- When the app last saved the summary (Cameroon time).

## Box screen

Reached from Money settings, as "Home Screen box". It needs a signed-in account.

- Off: "Create key" makes a key and shows "Copy address" and "Copy key". The key can be copied only
  then.
- On: shows when the summary was last saved, "Make a new key" (the old key stops) and "Turn off".
- A line warns that the key must not be shared, and that anyone using the unlocked phone can open
  the shortcut.
- Steps for the Shortcuts app are written on the screen.

## The key

- A long random value, separate from the sign-in session. The server stores only its hash.
- It can read these figures of its own account and nothing else: no names, no single records, no
  changes. It is not accepted as a sign-in, and a sign-in token is not accepted in its place.
- It is sent in the `Authorization` header (`Bearer <key>`), never in the address.
- One per account. "Make a new key", "Turn off" and changing the password stop it. Logging out does
  not, because the shortcut is meant to work while the app is closed.
- The Shortcuts app may keep the shortcut, with the key, in the owner's iCloud.

## Summary saved by the app

Net worth, the Savings amount included in it, this month's earnings, the cashback included in those
earnings, the month they belong to, and the total owed. They are the numbers the app's own screens
show.

The app saves it only while the box is on, a few seconds after a change or after opening, and only
when both record stores have synced with nothing left waiting. So a phone with old or unsent records
cannot replace newer figures. A device sends it only when its figures differ from what it last sent,
and names the account they belong to; the server refuses a summary sent under another account.

## Server

One table, one row per account: key hash, summary, time saved.

| Route | Who | Does |
|---|---|---|
| `GET /api/box` | signed in | Whether the box is on and when the summary was saved |
| `POST /api/box` | signed in | Makes or replaces the key and returns it once |
| `DELETE /api/box` | signed in | Turns the box off |
| `PUT /api/box/summary` | signed in | Saves the summary; refused while the box is off. Only finite numbers, a month and the account are accepted |
| `GET /api/box/text` | box key | The figures as plain text; `?lang=fr` for French |

`GET /api/box/text` puts together, for the current day in Cameroon time (UTC+1):

- Today: the same figures and rules as the evening notification.
- Savings and the last cashback: from the records on the server.
- Net worth: saved net worth, minus the saved Savings amount, plus Savings now.
- This month's change: saved earnings, minus the saved cashback, plus this month's cashback on the
  server. The percentage is that change against net worth minus the change, and is left out when
  that is 0 or less. When the summary belongs to an earlier month, no change line is shown.
- Owed: from the summary.

A stopped key (401) and a box with no saved summary yet (409) answer with a sentence the pop-up can
show. Every account may use the box. The routes cost little and show only that account's figures.

## Testing

- Python: key made, replaced, turned off and stopped by a password change; the key and the sign-in
  token not accepted in each other's place; one account never sees another's figures; summary
  validation; the text in both languages; cashback added after the summary; a new month.
- JavaScript: the summary matches the screens; nothing is saved while the box is off or while records
  wait to sync; the key screen; copying the address and the key.
- Owner on the iPhone, on the live site: build the shortcut, tap it, compare with the app.

## Not included

- Figures drawn on the box itself, Android, instant updates. Figures other than today's results and
  Savings change after the app next syncs.
