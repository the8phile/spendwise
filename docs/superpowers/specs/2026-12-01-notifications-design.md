# iPhone notifications: daily savings cashback and ChipsMe summary

## Goal

Each morning the app adds the day's savings cashback to Savings and notifies the owner. Each
evening it notifies the owner of that day's ChipsMe results. Notifications appear in the phone's
Notification Center.

## Decisions

- Web Push from the app itself, started by Vercel cron jobs. No outside messaging service.
- Cashback is added to Savings.
- Morning is 08:00 and evening is 20:00, Cameroon time (UTC+1, no summer time). The free Vercel plan
  runs a daily job at any minute within the hour, so each message can arrive up to 59 minutes late.

## Requirements on the phone

An iPhone needs iOS 16.4 or newer, the app added to the Home Screen and opened from there, and the
owner's permission. A Safari tab cannot receive notifications; the screen says so and explains how
to add the app.

## Notifications screen

Reached from Money settings.

- "Turn on notifications" asks permission and registers this device. "Turn off" removes it.
- "Send test" sends one notification now.
- "Daily savings cashback": a switch, off until the owner turns it on, and the yearly rate in
  percent, typed by the owner (above 0, at most 100). Cashback works with or without notifications.
- A line warns that amounts show on the locked screen unless the phone hides previews.

## Who can use them

Only the accounts listed in `AI_ALLOWED_EMAILS` can register a device or turn cashback on, and the
jobs run only for them. Anyone can create an account, so this keeps strangers out of the jobs.
Changing the password removes every registered device; a device registers again when its screen is
opened.

## Morning job

For each account with cashback on:

- Balance is Savings as the app computes it (deposits minus withdrawals plus cashback), from the
  records dated before today. Money saved today earns from tomorrow.
- First, the cashback of the last seven days is recomputed, at each day's own rate, so a record
  that reached the server late is taken into account.
- Cashback is balance × rate ÷ 100 ÷ 365, rounded to two decimals. Nothing happens when the balance
  or the result is 0 or less.
- It is saved as a new savings record type, `cashback`, with the id `cashback-<date>`. So a day is
  added once, however often the job runs, and a record the owner deleted does not come back.
- The notification states the amount added and the new balance.
- A day the job does not run is not added later.

`cashback` records show on the Savings screen as "Cashback" and can be deleted. They do not change
Personal money. Savings amounts show two decimals when they are not whole.

## Evening job

For each account with a registered device, from that day's ChipsMe records on the server:

- Packets sold, money value of the sales, profit (gain minus losses) and, when there are any,
  losses.
- With no sale and no loss: "No sales recorded today."
- Imported history is not counted.
- Records still waiting on a phone are not counted.

## Server

- `GET /api/push` returns the public key, whether this account has cashback on and its rate.
- `POST /api/push/subscribe` and `/unsubscribe` register or remove a device, at most five per
  account. The language (English or French) is saved with the device.
- `PUT /api/push/cashback` saves the switch and the rate.
- `POST /api/push/test` sends a test to the account's devices.
- `GET /api/cron/morning` and `/api/cron/evening` run the jobs. They require
  `Authorization: Bearer <CRON_SECRET>` and refuse every request when `CRON_SECRET` is not set.
- A device address is accepted only on the push services of Apple, Google, Mozilla and Microsoft,
  over HTTPS, so the server cannot be made to call other addresses.
- The server creates its push key pair once and keeps it in the database.
- A device the push service reports as gone is removed. One account's failure does not stop the
  others.
- Each account gets each message at most once per day.
- New dependency: `pywebpush`.
- `vercel.json` gets two daily crons, `0 7 * * *` and `0 19 * * *` (UTC).

## App and service worker

The service worker shows the pushed message and opens the app when it is tapped. A phone still on
an old cached app ignores `cashback` records until it reloads.

## Owner setup

Add `CRON_SECRET` (a long random value) in the Vercel project settings for Production, then
redeploy. The owner types the value; it is never put in code or chat.

## Testing

- Python: cashback arithmetic, once per day, deleted record stays deleted, nothing on zero, other
  accounts untouched, evening figures, once per day sending, cron secret required, address rules,
  gone devices removed. Sending is replaced by a fake.
- JavaScript: Savings and Personal money with `cashback`, the screen's states, the service worker's
  handlers.
- Owner on the iPhone: add to Home Screen, turn on, send test, next morning and evening messages.
  Cron jobs run only on the live site, not on previews.

## Not included

- Reading anything from the savings app. The amount is an estimate the owner can check and correct.
- Notification times set by the owner.
- Backfilling missed days.
