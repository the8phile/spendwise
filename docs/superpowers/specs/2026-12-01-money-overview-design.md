# Money overview (business stage 2) — design spec

Date: 2026-12-01
Branch: `feat/money-overview`, from `main`
Status: design approved in chat, awaiting review of this spec

## Goal

One page showing all of the owner's money: combined net worth across ChipsMe, a
second business, savings and personal money, with startup-capital recovery and a
daily personal spending limit.

## Privacy rule

The repository is public. The second business and the savings account get
**generic names in the code** ("Second business", "Savings"). The owner types the
real names and the startup-capital figure in the app, where they are stored with
the account, never in the repository. No real business name or figure appears in
code, tests or documents.

## Settings

Stored as one preference, `money`, synced like the other preferences (including
unsynced-change tracking and per-account separation):

| Field | Default |
|---|---|
| `venture_name` | Second business |
| `savings_name` | Savings |
| `capital_target` | 0 (progress bar hidden until set) |
| `daily_limit` | 3000 (0 turns the limit off) |

Edited on a "Money settings" screen reached from Profile and from the overview.

## Records

The same `ledger_entries` table and local store as ChipsMe. `entity` chooses the
owner of a record, and each calculation counts only its own entity (records
without an entity are ChipsMe).

| entity | entry types |
|---|---|
| `chipsme` | as in stage 1 |
| `venture` | `venture_cash`, `income`, `cost`, `capital_repay` |
| `savings` | `deposit`, `withdraw` |
| `personal` | `opening_balance` |

The server rejects a type that does not belong to its entity. No other entity
reuses a ChipsMe type: a cached older app ignores `entity`, and would count such a
record as ChipsMe's, or delete it when ChipsMe cash is set.

`opening_balance` stores a signed figure as `amount` (positive part) and `paid`
(negative part): value = amount − paid.

## Calculations

- Second business cash = newest venture_cash + income − cost − capital_repay.
  "Set cash" stores the difference from the other records, as in stage 1; if the
  typed figure is lower, the app asks for a cost to be recorded.
- Capital recovered = Σ capital_repay, shown against `capital_target`, capped at
  100%.
- Savings balance = Σ deposit − Σ withdraw. A withdrawal above the balance warns
  and still saves.
- Personal money = starting balance + changes after it was set. Without a
  starting balance, all changes count from zero.
  - Changes: personal income − personal expenses (the existing transactions)
    + second-business capital_repay − savings deposit + savings withdraw
    − ChipsMe capital_in.
  - "After it was set": dated later than the starting balance, or dated the same
    day and created after it (record ids start with their creation time).
  - Setting a new starting balance replaces the earlier one; the newest counts.
- Transfers between pockets never appear as personal income or expenses.
- Net worth = ChipsMe capital + second business cash + savings balance +
  personal money.
- Money owed to the owner = ChipsMe total owed. Losses = ChipsMe losses, this
  month and all time.
- Today's spending = personal expenses dated today, all categories.
- "Today" means the device's local date. The existing `today()` helper uses UTC
  and is corrected.

## Screens

| Screen | Content |
|---|---|
| Overview | net worth; a card per pocket; money owed; losses; today's spending against the limit; capital recovery bar |
| Second business | cash, income and costs this month, recovery bar; Income, Cost, Repay capital, Set cash; history with delete |
| Savings | balance; Deposit, Withdraw; history with delete |
| Money settings | names, capital target, daily limit, personal starting balance |

Entry points: a net-worth card on the dashboard (opens Overview), Profile rows,
and a desktop sidebar link. The bottom bar does not change. English and French.
Guests can use everything; their data stays on the device. Names typed by the
owner are never translated.

## Alerts

With a limit above 0: a warning on the Notifications page and the dashboard at
80% of the limit, and a stronger one above it. Business records do not change the
personal health score.

## Code layout

- `public/money.js` — pure calculations, tested with `node --test`.
- `public/money-ui.js` — screens.
- `app.py` — new entity and type values with the pairing check; `money` added to
  the allowed preference keys.

## Error handling

Invalid amounts are rejected with a message. Offline changes are kept and synced
later, with the "not synced yet" notice.

## Known limit

A phone still running the cached stage 1 app lists the new records in ChipsMe
History until it reloads, without counting them in ChipsMe totals. The service
worker version is raised so one reload fixes it.

## Testing

- `test_money.mjs`: every calculation, including the personal "after" rule, newest
  opening figures, transfers and entity filtering; ChipsMe totals unchanged by
  other entities.
- `test_app.py`: entity and type pairing, the new preference key.
- Preference sync tests for `money`, including account switching.
- Browser checks at phone and desktop sizes in both languages, then a preview for
  the owner before go-live.

## Out of scope

Products or customers for the second business, bank connections, a separate alert
rules table, and stages 3 and 4.
