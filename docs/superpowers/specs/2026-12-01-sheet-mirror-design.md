# Google Sheets mirror

## Goal

The owner records everything in the website. The website rewrites its own tabs in the Google Sheet
from the database, so additions, edits and deletions all show. The owner never types in those tabs.

This replaces the append-only sync of `2026-12-01-sheets-install-design.md`. The installable app and
the offline banner from that design stay as they are.

## Decisions

- The website writes new tabs whose names start with `SW `. The owner's other tabs are never touched.
- All ChipsMe records are shown. Second business, savings and personal records never go to the sheet.
- The server builds every table from the database. The Apps Script only places tables, so a later
  column change needs no new paste.
- Fix price, seller profit, status and flag are not stored by the website, so they are not shown.

## Tabs

| Tab | Columns |
|---|---|
| `SW Sales` | Date, Customer, Product, Packets, Selling price, Paid at sale, Left on credit, Gain |
| `SW Credit` | Date, Customer, Type, Added, Paid, Note |
| `SW Customers` | Customer, Kind, Packets, Bought, Gain, Owes now |
| `SW Stock and money` | Date, Type, Product, Packets, Amount, Note |
| `SW Monthly` | Month, Sales, Packets, Gain, Losses, Profit, Expenses, Credit given, Payments received |
| `SW Overview` | Item, Value |

Every tab has "Do not type in this tab, it is rewritten" in row 1, "Last updated: <date and time>"
in row 2, headers in row 4 and data from row 5. Records are ordered by date, undated first.

### Rules

- Only records that are not deleted are used.
- A sale without a person shows as `Walk-in`.
- Imported sales show as fully paid at sale.
- `SW Sales`: Left on credit is the selling price minus the amount paid at sale, never below zero.
  Gain is packets times profit per packet.
- Missing counted cash (`cash_short`) shows in `SW Credit` as `Cash to repay`: cash goes down and
  money owed goes up.
- A sale's gain is the money received minus what its packets cost (price minus usual profit), so
  a discounted sale shows less gain, or a negative one.
- `SW Credit` also has three sale-related types. `Old debt`: Added is the debt. `Credit sale` (a sale paid less than
  its price): Added is the price, Paid is what was paid at sale. `Payment`: Paid is the amount. A sale
  paid more than its price shows the extra as a `Payment`. Total Added minus total Paid equals the
  money owed. No debt is linked to a sale.
- `SW Customers` lists every customer, plus `Walk-in` if such records exist.
- `SW Stock and money` lists restock, lost packets, expense, money put in, opening stock and opening
  cash. Opening figures are shown as stored.
- `SW Monthly` counts dated records only. An undated debt counts in the money owed and in no month.
  Profit is gain minus losses, as in the app. Credit given is the unpaid part of credit sales plus
  dated old debts. Payments received includes overpaid extras.
- `SW Overview`: Number of sales, Total sold, Gain, Packets sold, Money owed, Cash, Stock for each
  product, Capital.

### Opening figures

Cash is `Not set` until opening cash is recorded. A product's stock is `Not set` until its opening
count is recorded. Capital is `Not set` until cash and all products are set. A count of 0 is valid
when the owner enters it. The owner enters these in the app: "Set cash on hand" and, on the Stock
screen, "Set count".

In the app, the ChipsMe screen shows `Not set` for Cash, Stock value and Capital under the same
rules, with one line telling the owner what to enter. The Stock screen shows `Not set` for a product
without a count. The Money overview says that its business figures need these opening figures.

## Sending

- The app asks the server to send 15 seconds after the last successful sync (debounced). A sync
  already happens after each save, when the app opens and when the internet returns.
- The server builds the tables and compares a fingerprint with the last one sent. Same fingerprint:
  nothing is sent.
- "Send now" always rewrites. This restores a tab that someone typed in.
- An account with no ChipsMe record that is not deleted sends nothing. So the sheet is never blanked,
  and deleting the very last record leaves the sheet as it was.
- A failed send changes nothing in the app. The next sync tries again.
- Each send carries the time the tables were built. The script ignores a send older than one it
  already wrote, and the server records no result that is older than a later send or clear.
- A failed send marks the sheet as behind, because it may be partly written.
- If the app is closed within 15 seconds of a save, the sheet updates the next time the app opens.

## Clear sheet

A "Clear sheet" button empties the `SW` tabs.

- It asks for confirmation first.
- Only tabs the website created are emptied. The tabs stay, and so does their mark.
- Sync is switched off afterwards, so the tabs stay empty until the owner turns it on again.
- Whenever an address is saved and sync is off, the screen says so and shows a "Turn sync on"
  button. It switches sync on and rewrites the tabs at once.
- Nothing in the app is deleted.
- `POST /api/sheets/clear` does this. A send built before the clear is ignored by the script.

## Server

- New module `sheet_tables.py`: a pure function that turns products, contacts and ledger rows into
  `[{name, headers, rows}]`. Totals follow `public/chipsme.js`, and a test checks both on the same
  records.
- `GET /api/sheets` returns `url`, `secret`, `enabled`, `last_sent_at`, `last_error` and `changed`
  (whether the sheet is behind).
- `PUT /api/sheets` takes `url` and `enabled`. A new address is saved switched off, as today.
- `POST /api/sheets/test` sends the tab names with the action `check`; nothing is written. The old
  script refuses this action.
- `POST /api/sheets/send` takes `force`.
- The "records dated from" setting and the sent marks are removed from the code. The old
  `sheet_sent` table stays in the database, unused.
- The strict address rule and the single allowed redirect stay.

## Apps Script

- Same secret check, `LockService` and web app settings as today.
- It accepts only tab names starting with `SW `.
- A tab it creates gets a developer metadata mark holding the tab's own id, so a duplicate of a
  tab does not count as created by the website. Before writing anything it checks every name: if
  a tab exists without the mark, it writes nothing and reports that tab.
- Each tab is written with one `setValues`, then leftover rows and columns are cleared.
- Text that starts with `=`, `+`, `-` or `@` is stored as text.
- Dates sent as `YYYY-MM-DD` become real dates.

The old script answers the new request with an error and writes nothing, so the owner pastes the
new script and deploys again. Rows the old sync added stay where they are.

## Editing a sale

Today a record can only be deleted. A sale gets an `Edit` button next to `Delete`.

- It opens the sale form filled with the record, and saving keeps the same record.
- The profit per packet stays as recorded unless the product changes.
- An imported sale stays imported and fully paid, so its "Paid now" field is hidden.
- Each edit raises the record's revision (`ledger_entries.rev`, a new column, default 0). The
  server ignores an upload with a lower revision, so a retried old upload cannot undo an edit.
  Two edits made offline from the same revision: the last upload wins.
- Other record types are still corrected by deleting and entering them again.

## Import

The import file format is unchanged.

- A flagged debt gets `Flagged` at the start of its note.
- The preview also shows the number of people.
- A file that uses a person key missing from its people is refused, and the missing keys are listed.
- Debts without a date are accepted. Debts are never linked to sales.
- An earlier import must be removed first, as today.

## Testing

- Python: table contents for each rule above, "Not set" cases, fingerprint skip, force, empty
  account, other pockets excluded, failed send, clear switches sync off.
- Script (Node with a fake spreadsheet): creates and marks tabs, refuses an unmarked tab without
  writing, clears leftovers, ignores an older send, escapes formulas.
- App: debounce, sale editing, flag in imported note, missing keys listed, `Not set` display.
- Owner on a test sheet: add, edit and delete; offline then online; typed cell restored by "Send
  now"; own `SW Sales` tab reported; empty account; totals after import.

## Not included

- Reading anything from the sheet.
- Fix price, seller profit, status and flag columns.
- Editing records other than sales and people.
