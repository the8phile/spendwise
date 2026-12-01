# AI commands and voice (business stage 3) — design spec

Date: 2026-12-01
Branch: `feat/ai-commands`, from `main`
Status: design approved in chat, awaiting review of this spec

## Goal

Record money by typing or speaking one sentence, in English or French, for
example "I sold 40 packets today: Ana 5, Ben 2". The app shows what it
understood, and saves only after the owner confirms.

## Approach

Claude reads the sentence and returns proposed actions. The server writes
nothing. The app turns the actions into rows, does all arithmetic, shows a
preview, and saves confirmed rows through the same code as the manual screens,
so offline storage, sync and checks are unchanged.

Rejected: the server writing records itself (duplicates app logic and breaks
offline sync), and the browser calling Claude directly (exposes the API key).

## Who may use it

The app is public and anyone can create an account, while the AI keys are paid
by the owner.

- `AI_ALLOWED_EMAILS` (comma separated, case ignored) lists the accounts that
  may use AI commands, transcription and the receipt scanner. Unset or empty
  means nobody.
- Guests cannot use these features.
- The owner sets a monthly spend limit in the Anthropic console.

## Commands covered

| Pocket | Actions |
|---|---|
| ChipsMe | sale, payment, restock, loss, expense, money put in |
| Second business | income, cost, capital repayment |
| Savings | deposit, withdraw |
| Personal | expense, income |

One sentence may contain several actions. Not covered: editing, deleting, "set"
figures (cash, stock count, starting balance) and questions such as how much a
person owes.

## Server

All routes require sign-in.

| Route | Does |
|---|---|
| `GET /api/ai/status` | `{allowed, commands, voice}`: whether this account is listed, whether commands work (listed and `ANTHROPIC_API_KEY` set), whether transcription works (listed and `GROQ_API_KEY` set) |
| `POST /api/ai/command` | reads one command, returns proposed actions |
| `POST /api/voice/transcribe` | turns one recording into text |
| `POST /api/receipt` | unchanged, except it now also requires a listed account |

### Command request

`text` (1 to 500 characters), `today` (`YYYY-MM-DD`), `language` (`en`/`fr`),
`products` (key and name, at most 50), `people` (names, at most 1,000),
`categories` (keys and names, at most 100), `venture_name`, `savings_name`.
Each name has a maximum length.

Sent to Anthropic: the sentence and those names. No amounts, balances, totals or
history are sent. The server stores and logs none of it.

### Command response

`{actions: [...], unclear: "..."}`. Each action has every field below; unused
text fields are empty and unused numbers are 0.

| Field | Values |
|---|---|
| `kind` | `sale`, `sales_total`, `payment`, `restock`, `loss`, `chips_expense`, `capital_in`, `venture_income`, `venture_cost`, `venture_repay`, `savings_deposit`, `savings_withdraw`, `personal_expense`, `personal_income` |
| `person` | the listed name if it matches, else as heard; empty for none or walk-in |
| `product` | a product key, or empty if not said |
| `packets` | number |
| `amount` | money said, else 0 |
| `paid_state` | `unsaid`, `full`, `none`, `part` |
| `paid_amount` | money paid when `part` |
| `category` | a category key, or empty |
| `label` | short name for a personal expense or income |
| `date` | `YYYY-MM-DD` if said, else empty |
| `note` | short extra detail |

`sales_total` carries the total number of packets stated ("I sold 40"). `unclear`
holds what could not be understood, in the user's language.

### Model

`claude-haiku-5-5`, chosen by the owner for cost, with a JSON schema output
format and low effort. The receipt scanner keeps its current model. The sentence
and names are data: the model's answer can only fill the preview.

## App rules

The app builds the preview from the actions:

- **Walk-in packets** = stated total − packets of the other sales of that
  product. A negative remainder is shown as an error. A total with no other sale
  becomes one walk-in sale.
- **Sale amount** = packets × product price unless an amount was said.
- **Paid**: a named person owes the whole amount unless payment was said; a
  walk-in sale is paid in full unless said otherwise.
- **Product** not said: the first product is preselected and the row is marked
  "check".
- **People** are matched ignoring case and extra spaces. An unmatched name in a
  sale offers "new person" or picking an existing one. A payment needs an
  existing person.
- **Loss amount** = packets × product price, as on the manual screen.
- **Category** missing or unknown: "Other", or the first category if the owner
  has no "Other".
- **Date** missing, invalid or in the future: today.
- Selling more than the stock, or withdrawing more than the savings, shows the
  same warning as the manual screens and can still be saved.

Every row can be edited (person, product, packets, amount, paid, category, date)
or removed. "Save all" is disabled while any row is invalid (missing person,
packets or amount, or a negative remainder), and while saving. New people are
saved first. A wrong record is deleted from History, as today.

## Voice

1. If `voice` is true: the app records at most 60 seconds, using the audio format
   the phone supports (WebM or MP4), and uploads it. The server accepts WebM,
   MP4, M4A, WAV and Ogg up to 4 MB and sends it to Groq Whisper
   (`whisper-large-v3-turbo`) with the app language.
2. Otherwise, if the browser has speech recognition, the app uses it in the app
   language.
3. Otherwise the microphone is hidden, with a hint to use keyboard dictation.

The heard text is put in the text box and read immediately; the preview is the
confirmation. The owner can correct the text and send it again.

Audio goes to Groq, or, with browser recognition, to the browser maker's speech
service. The app does not store recordings.

**Read aloud**: a speaker switch, remembered per device, speaks a summary after
reading a command and after saving. The app writes the summary itself, in the app
language, from the rows.

## Screen

One "Command" screen: text box, Send, microphone, speaker switch, preview and
Save all. Opened from a dashboard button and a desktop sidebar link. The bottom
bar does not change. English and French. Names typed by the owner are never
translated.

When the account is not allowed, the app is offline, or the visitor is a guest,
the screen says why and points to the manual screens.

## Errors

| Case | Response | Screen |
|---|---|---|
| Not signed in | 401 | log in |
| Account not listed | 403 | not enabled for this account |
| Key missing | 503 | not set up yet |
| Input too long or invalid | 422 | check the text |
| Model declines or answer is cut off | 422 | could not understand, rephrase |
| Provider busy | 429 | try again shortly |
| Provider error or unreachable | 502 | try again or use the manual screens |

Nothing is saved in any of these cases. The typed text stays in the box.

## Code layout

- `app.py` — the allowed-account check and the three new routes. No business
  arithmetic.
- `public/commands.js` — pure: actions to preview rows, validation, summary
  data. Tested with `node --test`.
- `public/commands-ui.js` — screen, microphone, speech.
- `requirements.txt` gains `python-multipart`. The service worker version is
  raised and caches the two new files.

## Set by the owner

In the Vercel project settings, never in chat or in the repository:
`ANTHROPIC_API_KEY`, `AI_ALLOWED_EMAILS` and, optionally, `GROQ_API_KEY`.
Preview and production need them separately selected.

## Testing

- `test_app.py`: allowed-account check, limits, request and response handling,
  each error, with Claude and Groq replaced by fakes.
- `test_commands.mjs`: every app rule above, including the walk-in remainder,
  paid defaults, name matching and invalid rows.
- Browser checks at phone and desktop sizes in both languages with faked server
  answers.
- A test with real keys on a preview deployment once the owner has added them.
  Microphone behaviour can only be confirmed on the owner's phone.

## Out of scope

Commands that edit or delete, answering questions, offline queuing of commands
and stage 4.
