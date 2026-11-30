# ChipsMe core (business stage 1) — design spec

Date: 2026-11-30
Branch: `feat/chipsme-core`, from `main`
Status: design approved in chat, awaiting review of this spec

## Goal

Run the ChipsMe snack business inside SpendWise: sales to customers and sellers,
payments, money owed, stock, losses, an overview, and a one-time import of the
existing spreadsheet history.

## Stages (this spec covers stage 1 only)

1. **ChipsMe core** (this spec).
2. Overview and other money: the other businesses, savings, a daily personal
   spending limit, combined net worth, alert rules.
3. AI commands and voice (Claude; Groq Whisper with browser speech fallback).
4. Google Sheets sync (only `https://script.google.com/...`), installable app,
   offline queue.

## Business rules

- A packet sells for 2,500 FCFA retail (25 pieces at 100). A seller keeps 500;
  ChipsMe receives 2,000.
- Every sale, to a seller or direct, defaults to 2,000 per packet. The amount can
  be changed on any sale.
- A seller owes the money as soon as they take packets (sale on credit). Stock
  goes down at that moment.
- Packet quantities may be fractions.
- Stock is tracked by quantity only. No production batches or ingredient costs.

## Data

All amounts and quantities are `DOUBLE PRECISION`. Free text is stored
HTML-escaped, like the rest of the app. Rows are per user and deleted with a
tombstone (`deleted = 1`); a tombstoned row is never revived.

| Table | Columns | Key |
|---|---|---|
| `products` | user_id, product_key, name, price, unit_profit, low_stock, deleted, updated_at | (user_id, product_key) |
| `contacts` | user_id, contact_id, name, kind (`customer`/`seller`), phone, quarter, deleted, updated_at | (user_id, contact_id) |
| `ledger_entries` | user_id, offline_id, entity, entry_type, product_key, quantity, amount, paid, unit_profit, contact_id, note, date, import_id, deleted, updated_at | (user_id, offline_id) |

Default products, created on first use: Mini (profit 200), Max (250), Peanut
(200), Mata chips (profit set by the owner). Price 2,000 and low-stock level 20
for all.

`entity` is `chipsme` in this stage. It exists so stage 2 can add other
businesses.

### Entry types

| entry_type | quantity | amount | paid |
|---|---|---|---|
| `sale` | packets | what ChipsMe is due | paid at the time of sale |
| `payment` | — | money received from a contact | — |
| `restock` | packets added | — | — |
| `loss` | packets lost | quantity × price | — |
| `expense` | — | money spent | — |
| `capital_in` | — | money put in | — |
| `opening_stock` | packets on hand | — | — |
| `opening_cash` | — | cash on hand | — |
| `opening_debt` | — | owed at import | — |

`unit_profit` is copied from the product onto each sale, so changing a product
later does not rewrite past profit.

## Calculations

Nothing below is stored; each is computed from non-deleted rows.
"Live" means `import_id` is empty.

- Stock of a product = opening_stock + restock − live sales − losses (quantities).
- Owed by a contact = Σ(sale amount − sale paid) over live sales
  + opening_debt − payment. A negative value is shown as credit.
- Cash = opening_cash + capital_in + payment + paid on live sales − expense.
- Profit for a period = Σ(sale quantity × unit_profit) − loss amounts, over all
  sales dated in the period (imported sales included).
- Stock value = Σ over products of max(stock, 0) × price.
- ChipsMe capital = stock value + cash + Σ owed (credits subtract).

Imported sales count in customer history and past profit only. Stock and cash
start from the opening figures the owner types. The app stores the difference
between the typed figure and the other records, so the total equals what was
typed. Setting it again replaces the earlier one; if two devices each set one,
only the newest counts.

## Code layout

- `public/chipsme.js` — pure calculation functions, no DOM, tested with
  `node --test`.
- `public/chipsme-store.js` — per-account local storage and sync.
- `public/chipsme-ui.js` — screens. `public/index.html` gets only page
  containers, entry points and small hooks; translations in `public/i18n.js`.
- `app.py` — stores and returns rows; no business calculations.
- `tools/chipsme_import.py` — turns the spreadsheet export into an import file.

## API

All routes require sign-in and are scoped to the signed-in user.

| Route | Does |
|---|---|
| `GET /api/products`, `PUT /api/products` | list, bulk upsert |
| `GET /api/contacts`, `PUT /api/contacts` | list, bulk upsert |
| `DELETE /api/contacts/{id}` | tombstone |
| `GET /api/ledger`, `PUT /api/ledger` | list (with tombstones), bulk upsert |
| `DELETE /api/ledger/{offline_id}` | tombstone |

Upserts are capped at 5,000 rows; text fields have maximum lengths;
`entry_type`, `entity` and `kind` accept only the listed values; numbers must be
finite and not negative.

## Screens

Reached from a ChipsMe card on the dashboard, a row in Profile, and a sidebar
link on desktop. The bottom bar does not change. Signed-in accounts and guests
can both use them; guest data stays on the device.

| Screen | Content |
|---|---|
| ChipsMe overview | capital, cash, owed, stock value, this month's profit and losses; New sale, Record payment, Restock, Expense, Money put in |
| New sale | contact (pick or add), product, packets, amount (prefilled), paid now |
| Customers & sellers | balances, largest first; Record payment per row |
| Person page | sales, payments, packets bought, total spent, balance; edit name, kind, phone, quarter |
| Stock | per product: quantity, restock, loss, price, profit, low-stock level, opening figure |
| History | all records, search and type filter, delete |
| Import | choose file, preview, resolve names, confirm, remove import |

Behaviour:

- Records are saved locally first and synced later; offline deletes are queued.
  Local storage and the delete queue are separate per account, and sync never
  mixes accounts.
- A wrong entry is corrected by deleting it and adding it again.
- Selling more than the stock shows a warning and still saves.
- Low-stock products appear on the Notifications page.
- ChipsMe records never change personal expense totals.
- English and French.

## History import

1. `tools/chipsme_import.py <export.xlsx> <out.json>` runs locally. The output
   and the spreadsheet stay outside the repository (the repository is public).
2. Sources:
   - `Backup Daily ChipsMe Record`, rows with a name and packets: imported
     sales, `paid = amount`, amount from the selling-price column, unit profit
     from the gain column divided by packets.
   - `Pending List`, rows with money still left: `opening_debt` per person. The
     money-left column decides, whatever the remark says; rows whose remark says
     otherwise are flagged. Rows without a date are marked undated.
   - `Sheet8` is not imported (it overlaps).
3. Name variants that differ only by case or spacing are merged. Similar names
   are listed in the preview to merge or keep apart. Shared names stay as
   written. The owner picks who is a seller.
4. Nothing is saved before Confirm. A second import is refused while one is
   active. "Remove import" tombstones all of its rows; a later import uses new
   ids.
5. The script prints the total owed so it can be checked against the sheet.

## Error handling

- Invalid input (empty name, zero or negative packets or amount) is rejected on
  screen with a message.
- A failed sync keeps data locally and retries; the user sees the offline state.
- A malformed import file is rejected with a message and changes nothing.

## Testing

- `test_chipsme.mjs`: every calculation, including partial payment, credit,
  fractions, imported rows, tombstones.
- `test_app.py`: new routes, validation, tombstones, user isolation.
- Import script test on a small made-up spreadsheet; a local-only check that the
  real file's owed total matches the sheet.
- Sync tests: offline create and delete, second device, account switching.
- Browser checks at phone and desktop sizes, English and French, then a preview
  for the owner before go-live.

## Out of scope

Production batches and ingredient costs, several cash accounts, editing an entry
in place, roles for sellers, and everything in stages 2–4.
