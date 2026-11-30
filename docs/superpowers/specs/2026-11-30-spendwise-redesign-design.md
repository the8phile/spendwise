# SpendWise redesign — design spec

Date: 2026-11-30
Branch: `feat/redesign` (based on `feat/fastapi-backend`)
Status: approved in chat, awaiting review of this written spec

## Goal

Give SpendWise the look of the "Finans" mobile banking UI kit the owner supplied
(light gray background, white rounded cards, black type, yellow primary buttons,
yellow center action button), add the kit's account screens that fit an expense
tracker, and make the whole app available in English and French.

The live site keeps running the old Supabase version until this branch and the
FastAPI backend go live together.

## Scope

In scope:

- New visual system applied to every existing screen, light by default, with a
  matching dark theme.
- New screens: Welcome, Profile, Edit Profile, Notifications, Security & Password,
  Language.
- Logout (the app has none today).
- Change-password endpoint on the backend.
- Full French translation of all app text.

Out of scope (decided with the owner):

- The kit's money-movement screens: Transfer, Request by QR, Add Money keypad,
  Select Currency, Touch ID confirm, Verify Identity. SpendWise does not move money.
- Two-factor login, changing the account email, password reset by email.
- A custom on-screen number keypad (phones show their own number keyboard).

## 1. Visual system

All colours already flow from CSS variables in `:root` (dark) and
`[data-theme="light"]` in `public/index.html`. The redesign replaces those values
and adds the few tokens the kit needs.

### Tokens

| Token | Light (default) | Dark |
|---|---|---|
| `--bg` page | `#EEF0F3` | `#0E0F12` |
| `--bg2` cards | `#FFFFFF` | `#1A1C21` |
| `--bg3` inputs, chips | `#F5F6F8` | `#22252B` |
| `--bg4` / `--bg5` | `#E6E8EC` / `#D9DCE2` | `#2A2E35` / `#343842` |
| `--text1` | `#111214` | `#F4F5F7` |
| `--text2` | `#6B7078` | `#9BA0A8` |
| `--text3` | `#A3A7AE` | `#5F646C` |
| `--accent` (fills) | `#FFDD33` | `#FFDD33` |
| `--accent-ink` (text on accent) | `#111214` | `#111214` |
| `--accent-text` (accent used as text) | `#8A6D00` | `#FFDD33` |
| `--accent-bg` / `--accent-bd` | `rgba(255,221,51,.18)` / `.55` | same |
| `--green` (switches, income) | `#22C55E` | `#34D399` |
| `--r` / `--r2` radius | `14px` / `20px` | same |
| `--shadow` | `0 1px 2px rgba(17,18,20,.04), 0 8px 24px rgba(17,18,20,.06)` | `0 8px 24px rgba(0,0,0,.4)` |

`--accent-text` exists because yellow text on white is unreadable. Every place that
uses `color: var(--accent)` for text moves to `--accent-text`; `--accent` stays for
fills, borders and the active nav pill.

Summary cards (existing `--card-*` tokens):

| Card | Background | Text |
|---|---|---|
| Balance | `#111214` | white |
| Income | `#BDEFCB` (mint) | `#111214` |
| Expenses | `--bg2` (white) | `#111214` |
| Budget left | `#FFDD33` | `#111214` |

In dark mode the Expenses card uses `#22252B`; the other three keep their colours.

### Shape and type

- Cards: `--r2` corners, `--shadow`, no visible border in light mode.
- Primary buttons: full-width, `999px` radius, `--accent` fill, `--accent-ink`
  text, 52px tall on mobile. Secondary buttons: `--bg3` fill.
- Settings rows: 36px rounded-square icon tile in a tint (yellow, purple, green,
  orange, red), label, chevron or switch on the right.
- Switches: green when on.
- Page header on sub-pages: back arrow left, small centred title, optional
  action icon right (as in the kit).
- Background: `--bg` plus a faint yellow/peach radial glow in the top corners
  (light mode only).
- Font: Plus Jakarta Sans (400–800) from Google Fonts, replacing Sora. Amounts use
  the same font with `font-variant-numeric: tabular-nums`; JetBrains Mono is
  removed.
- Icons: Tabler icon font stays, pinned to an exact version instead of `@latest`.

### Theme default

No saved preference → light. A saved `sw_theme` is respected, so people who chose
dark keep it. The OS dark-mode listener is removed.

## 2. Navigation and existing screens

Mobile bottom bar keeps its shape: Home, Stats, yellow center `+`, Transactions,
Profile. The Profile tab replaces the "More" drawer, which is removed. Desktop keeps
the left sidebar, restyled; its user row shows the real name and photo (today it
shows a hard-coded "Jane Doe").

| Screen | Change |
|---|---|
| Auth gate | Becomes the Welcome screen: kit-style hero ("Good finances, better life.", short line, Get Started). Get Started reveals the existing Login / Sign up forms, restyled. Guest option stays. |
| Dashboard | Header: avatar + greeting, bell icon with badge. Horizontally swipeable summary cards (Balance, Income, Expenses, Budget left). Quick actions row: Add expense, Add income, Scan receipt, Mobile Money SMS. Recent transactions list with "View all". Existing charts and budget overview stay below, restyled. |
| Add expense | Large amount display at the top (kit "Add Money" style), fields below as rounded inputs, yellow Continue/Save button. Uses the native number keyboard. |
| Expenses | Search pill, All / Expenses / Income tabs, rows with category icon tile, name, date, amount. |
| Categories, Budgets, Insights, Alerts (detector), Planner, Story | Same content and logic; new tokens, cards, buttons, headers. |
| Settings modal | Removed. Name and currency move to Edit Profile, theme to Profile. |
| Onboarding modal | Kept for first visits, restyled. |
| Notification panel | Replaced by the Notifications page. |

New pages are ordinary `.page` sections handled by the existing `nav()` function:
`p-profile`, `p-edit-profile`, `p-notifications`, `p-security`, `p-language`.

## 3. New screens

### Profile (`p-profile`)

Card with avatar, name, email (or "Guest"), Edit Profile pill. Settings list:

1. Notifications — switch (`USER_PROFILE.notifications`, default on)
2. Language — current language, opens Language
3. Transactions — opens Expenses
4. Categories, Budgets, Planner, Story — open those pages
5. Dark mode — switch
6. Security & Password — opens Security (hidden for guests)
7. Logout (for guests: "Log in / Sign up")

### Edit Profile (`p-edit-profile`)

- Photo: tap to choose an image; resized with the existing `shrinkImage()` to
  256px JPEG and stored as a data URL in `USER_PROFILE.photo`. Without a photo the
  avatar shows initials.
- Name (required, max 100), currency (existing currency list), email shown
  read-only.
- Save writes `USER_PROFILE`, which syncs through the existing profile pref.

### Notifications (`p-notifications`)

- Source: the alerts `analyzeSpending()` already produces (`cachedAlerts`).
- Alerts have no dates, so the first time an alert key (`type:cat`) is seen its
  timestamp is stored in localStorage (`sw_alert_seen`); the list groups by that
  date into Today, Yesterday and older dates, newest first, like the kit.
- Each row: coloured icon tile by severity, title, description.
- Bell badge = count of critical + warning alerts (existing `syncAlertBadges`).
- With Notifications switched off: no badge and no alert toasts; the page still
  lists alerts.

### Security & Password (`p-security`)

- Change password form: current, new (min 6), confirm new.
- Calls `POST /api/auth/password`. On success: updates the local account hash
  (`agSaveLocalAccount`) so offline login uses the new password, shows a toast.
- Errors: wrong current password, passwords don't match, too short, offline.
- Only shown to signed-in cloud accounts. Two-factor is not shown.

### Language (`p-language`)

- List: English, Français, with a check on the current one.
- Choice saved in localStorage (`sw_lang`) and in `USER_PROFILE.language` (synced).

### Logout

Confirm dialog → push pending prefs → `POST /api/auth/logout` (best effort) →
clear token → switch to the guest bucket (`USER_PROFILE.accountEmail = ''`) → show
Welcome. The account's local data bucket is kept, so logging back in on the same
device works offline.

## 4. Backend changes (`app.py`)

`POST /api/auth/password`, signed in:

- Body: `{"current_password": str, "new_password": str (6–256)}`.
- Wrong current password → 403 `"Current password is wrong"` (not 401: the client
  treats any 401 as "session gone" and clears its token).
- Success: new salt + PBKDF2 hash, delete every other session of the user, keep
  the current one, return 204.

Profile pref gains optional `photo` (data URL, ~30–60 KB) and `language` keys.
Both fit the existing 200 KB pref limit; no schema change.

## 5. French translation

- One dictionary in `index.html`: `I18N = { fr: { "English text": "Texte français", ... } }`,
  keyed by the exact English string.
- `t(text, vars)` returns the translation (or the English text when missing) and
  fills `{name}` placeholders. JS-built strings switch to it, e.g.
  `` `Overall spending up ${n}% this week` `` →
  `t('Overall spending up {n}% this week', {n})`.
- Static HTML: on load and on language change, a pass walks visible text nodes
  and the `placeholder`, `title` and `aria-label` attributes, and replaces exact
  dictionary matches. Originals are remembered so switching back to English works.
- `<html lang>` follows the language. Date labels, month names and weekday names
  format with `fr-FR` / `en-US`. `money()` keeps its per-currency number format
  (FCFA already uses French digit grouping).
- Default category and quick-add labels are translated at display time when they
  still equal the built-in English label; user-written labels are never changed.
- Language on first load: `sw_lang` → synced profile → `navigator.language`
  starting with `fr` → English.
- Size: roughly 290 static strings and 350 script strings today.

## 6. Error handling

- Every new network action (password change, logout, profile save sync) works or
  fails with a visible message; nothing waits forever (same pattern as login).
- Photo upload: non-image or unreadable file → message, profile unchanged.
- Missing translation → English text, never a blank.

## 7. Testing

- `test_app.py`: password change — wrong current (403), success (204), old
  password rejected, new password accepted, other sessions revoked, current session
  still valid, validation (422).
- Browser checks at 375×812 and 1280×800, light and dark, English and French:
  Welcome → Sign up → add expense → Notifications → Edit Profile with photo →
  change password → Logout → Login with the new password → Guest mode.
- French completeness check: a script lists visible text nodes that are still
  identical to their English source (allowlist: SpendWise, MTN MoMo, Orange Money,
  currency codes, numbers).
- Contrast: yellow is never used as text on white (`--accent-text` instead).
- Existing 36 backend tests keep passing.

## 8. Rollout

1. Build on `feat/redesign`; Vercel gives it a preview URL.
2. Owner reviews the preview.
3. Merge into `main` (this also ships the FastAPI backend); Vercel deploys to
   production. Vercel's instant rollback is the fallback.

## Risks

- Translation volume: many template strings across insights, detector, planner
  and story need `t()`; the completeness check catches misses.
- Accent contrast: every `color: var(--accent)` must be reviewed.
- While this is built, the old Supabase site can pause after 7 idle days; device
  data is unaffected.
