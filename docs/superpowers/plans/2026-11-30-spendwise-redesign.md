# SpendWise Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give SpendWise the "Finans" kit look (light gray, white cards, black type, yellow buttons), add Profile / Edit Profile / Notifications / Security & Password / Language screens with logout and password change, and translate the whole app into French.

**Architecture:** The app is one file, `public/index.html` (~7,200 lines: CSS, markup, and inline scripts), served by Vercel next to a FastAPI backend in `app.py`. Colours already come from CSS variables, so the look changes by replacing those variables, running a one-off colour/font migration script, and adding one "redesign layer" of CSS rules at the end of the main `<style>`. New screens are new `.page` sections driven by the existing `nav()` function. Translation lives in a new `public/i18n.js` (dictionary + `t()` + a DOM pass), tested with Node.

**Tech Stack:** FastAPI + SQLAlchemy Core (Python 3.12), pytest, vanilla JS in `index.html`, Node 24 `node --test` for `i18n.js`, Tabler icon font, Google Fonts (Plus Jakarta Sans), Vercel, Neon Postgres.

**Spec:** `docs/superpowers/specs/2026-11-30-spendwise-redesign-design.md`

## Global Constraints

- Work on branch `feat/redesign`. Never push to `main` without the owner's explicit OK in chat (Task 14).
- Light theme tokens: `--bg #EEF0F3`, `--bg2 #FFFFFF`, `--bg3 #F5F6F8`, `--bg4 #E6E8EC`, `--bg5 #D9DCE2`, `--text1 #111214`, `--text2 #6B7078`, `--text3 #A3A7AE`.
- Dark theme tokens: `--bg #0E0F12`, `--bg2 #1A1C21`, `--bg3 #22252B`, `--bg4 #2A2E35`, `--bg5 #343842`, `--text1 #F4F5F7`, `--text2 #9BA0A8`, `--text3 #5F646C`.
- Accent: `--accent #FFDD33` (fills), `--accent-ink #111214` (text on accent), `--accent-text` `#8A6D00` light / `#FFDD33` dark (accent used as text). Yellow is never used as text on white.
- `--green` `#22C55E` light / `#34D399` dark. Radius `--r 14px`, `--r2 20px`. Buttons `999px` radius.
- Summary cards: Balance `#111214` white text; Income `#BDEFCB` dark text; Expenses white (dark mode `#22252B`); Budget left `#FFDD33` dark text.
- Font: Plus Jakarta Sans 400–800 only; amounts use `font-variant-numeric: tabular-nums`. No Sora, no JetBrains Mono.
- Tabler icon font pinned to `@tabler/icons-webfont@3.52.0`.
- No saved theme → light. Saved `sw_theme` is respected. No OS dark-mode listener.
- Free text in app state is stored HTML-escaped (existing convention, see `escHtml`). Inputs show it un-escaped (`unescHtml`) and save it escaped.
- Translation keys are the exact English strings. Language: localStorage `sw_lang` and `USER_PROFILE.language` (`'en'` or `'fr'`).
- Profile photo: 256px JPEG data URL from `shrinkImage()`, stored in `USER_PROFILE.photo`, only rendered if it matches `^data:image/(jpeg|png|webp);base64,`.
- Password rules: min 6 chars, max 256. Wrong current password → HTTP 403 (never 401: the client clears its token on 401).
- Out of scope: transfer/QR/card screens, two-factor login, email change, password reset email, custom keypad.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Shared names (defined once, used across tasks)

| Name | Defined in | Signature / meaning |
|---|---|---|
| `POST /api/auth/password` | Task 1 | body `{current_password, new_password}` → 204; 403 wrong current; 422 invalid |
| `I18N`, `I18N_LANGS` | Task 2 | `{fr: {english: french}}`, `{en:'English', fr:'Français'}` |
| `t(text, vars)` | Task 2 | translated string, `{name}` placeholders filled from `vars` |
| `setLanguage(lang)`, `currentLang()`, `appLocale()`, `detectLang(saved, profileLang, navLang)` | Task 2 | language state; `appLocale()` → `'fr-FR'` / `'en-US'` |
| `translateDom(root)` | Task 2 | translates text nodes + `placeholder`/`title`/`aria-label` under `root` (default `document.body`) |
| `applyLanguage(lang)` | Task 2 (index.html) | sets language, saves profile, re-translates, re-renders the active page |
| `.sub-head`, `.set-list`, `.set-row`, `.set-ico` + `.ico-*`, `.switch`, `.avatar-circle`, `.profile-card`, `.pill-btn`, `.group-title`, `.notif-row`, `.quick-row`, `.quick-btn`, `.amount-hero*`, `.seg`, `.search-pill`, `.form-narrow` | Task 4 | CSS components |
| `agGetStarted(tab)` | Task 5 | hides welcome hero, shows login (`'login'`) or signup (`'signup'`) form |
| `avatarHtml(size, photo)` | Task 6 | `<span class="avatar-circle">` with photo or initials; `photo` defaults to `USER_PROFILE.photo` |
| `renderUserChrome()` | Task 6 | fills topbar avatar `#tb-avatar` and sidebar `#sb-avatar/#sb-name/#sb-role` |
| `renderProfile()`, `setNotificationsEnabled(on)`, `setThemeDark(on)`, `doLogout()` | Task 6 | Profile page |
| `PROFILE_PAGES` | Task 6 | pages that highlight the Profile tab |
| `unescHtml(s)`, `renderEditProfile()`, `pickProfilePhoto(input)`, `removeProfilePhoto()`, `saveEditProfile()` | Task 7 | Edit Profile |
| `alertKey(a)`, `alertSeenDates(alerts)`, `notifGroupLabel(ts)`, `renderNotifications()` | Task 8 | Notifications |
| `renderSecurity()`, `changePassword()` | Task 9 | Security & Password |
| `renderLanguage()` | Task 10 | Language |
| `quickAddType(type)`, `setExpType(type, btn)`, `applyExpFilters()` | Task 11 | Dashboard / Expenses |
| `catLabel(id)` | Task 12 | category label, translated only if still the built-in default |

New page ids: `p-profile`, `p-edit-profile`, `p-notifications`, `p-security`, `p-language` (navigated as `nav('profile')`, `nav('edit-profile')`, …).

---

### Task 1: Change-password endpoint

**Files:**
- Modify: `app.py` (add after the `logout` route)
- Test: `test_app.py`

**Interfaces:**
- Consumes: `current_user` / `User`, `hash_password`, `engine`, `text` (existing in `app.py`).
- Produces: `POST /api/auth/password` (see Shared names).

- [ ] **Step 1: Create the local Python environment (once)**

```bash
cd /c/Users/THEO/spendwise09
py -3.12 -m venv .venv
.venv/Scripts/python -m pip install -q -r requirements.txt
.venv/Scripts/python -m pytest -q
```
Expected: `36 passed`. (`.venv/` is already in `.gitignore`.)

- [ ] **Step 2: Write the failing tests** — append to `test_app.py`:

```python
# ── Password change ──────────────────────────────────────────────────────────

def test_change_password_flow():
    email = new_email()
    tok_a = signup(email=email, password="secret1").json()["token"]
    tok_b = client.post("/api/auth/login", json={"email": email, "password": "secret1"}).json()["token"]

    wrong = client.post("/api/auth/password", headers=auth(tok_a),
                        json={"current_password": "nope!!", "new_password": "newpass1"})
    assert wrong.status_code == 403
    assert client.get("/api/expenses", headers=auth(tok_a)).status_code == 200  # still signed in

    ok = client.post("/api/auth/password", headers=auth(tok_a),
                     json={"current_password": "secret1", "new_password": "newpass1"})
    assert ok.status_code == 204
    assert client.get("/api/expenses", headers=auth(tok_a)).status_code == 200  # this device kept
    assert client.get("/api/expenses", headers=auth(tok_b)).status_code == 401  # other device out
    assert client.post("/api/auth/login", json={"email": email, "password": "secret1"}).status_code == 401
    assert client.post("/api/auth/login", json={"email": email, "password": "newpass1"}).status_code == 200


def test_change_password_validation(token):
    short = client.post("/api/auth/password", headers=auth(token),
                        json={"current_password": "secret1", "new_password": "12345"})
    assert short.status_code == 422
```

Also add `("post", "/api/auth/password"),` to the `@pytest.mark.parametrize("method,path", [...])` list of `test_protected_routes_reject_missing_or_bad_tokens`.

- [ ] **Step 3: Run tests to verify they fail**

Run: `.venv/Scripts/python -m pytest -q -k "password or protected"`
Expected: FAIL — `/api/auth/password` returns 404/405.

- [ ] **Step 4: Implement** — in `app.py`, after the `logout` function:

```python
class PasswordChangeIn(BaseModel):
    current_password: str = Field(max_length=256)
    new_password: str = Field(min_length=6, max_length=256)


@app.post("/api/auth/password", status_code=204)
def change_password(body: PasswordChangeIn, user: User):
    with engine.connect() as conn:
        row = conn.execute(
            text("SELECT pw_salt, pw_hash FROM users WHERE id = :u"), {"u": user["id"]}
        ).mappings().one()
    candidate = hash_password(body.current_password, row["pw_salt"])
    if not hmac.compare_digest(candidate, row["pw_hash"]):
        # 403, not 401: the app treats 401 as "session gone" and would log the user out.
        raise HTTPException(403, "Current password is wrong")
    salt = secrets.token_hex(16)
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE users SET pw_salt = :s, pw_hash = :h WHERE id = :u"),
            {"s": salt, "h": hash_password(body.new_password, salt), "u": user["id"]},
        )
        # Sign out every other device; keep the session making this request.
        conn.execute(
            text("DELETE FROM sessions WHERE user_id = :u AND token_hash <> :h"),
            {"u": user["id"], "h": user["token_hash"]},
        )
    return Response(status_code=204)
```

- [ ] **Step 5: Run all tests**

Run: `.venv/Scripts/python -m pytest -q`
Expected: all pass (36 earlier + 2 new + 3 new protected-route cases).

- [ ] **Step 6: Commit**

```bash
git add app.py test_app.py
git commit -m "Add change-password endpoint that signs out other devices

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Translation core (`i18n.js`)

**Files:**
- Create: `public/i18n.js`
- Create: `test_i18n.mjs`
- Modify: `public/index.html` (script tag, `applyLanguage`, `nav()`, `agBootApp()`, gate)
- Modify: `public/service-worker.js` (precache)

**Interfaces:**
- Produces: `I18N`, `I18N_LANGS`, `t`, `setLanguage`, `currentLang`, `appLocale`, `detectLang`, `translateDom` (global functions), `applyLanguage(lang)` in `index.html`.

- [ ] **Step 1: Write the failing test** — create `test_i18n.mjs`:

```js
// Run with: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function load() {
  const ctx = { WeakMap };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL('./public/i18n.js', import.meta.url), 'utf8'), ctx);
  return ctx;
}

test('English is returned unchanged', () => {
  const c = load();
  c.setLanguage('en');
  assert.equal(c.t('Dashboard'), 'Dashboard');
  assert.equal(c.appLocale(), 'en-US');
});

test('French translations and placeholders', () => {
  const c = load();
  c.setLanguage('fr');
  assert.equal(c.currentLang(), 'fr');
  assert.equal(c.appLocale(), 'fr-FR');
  assert.equal(c.t('Dashboard'), 'Tableau de bord');
  assert.equal(c.t('Overall spending up {n}% this week', { n: 25 }), 'Dépenses globales en hausse de 25 % cette semaine');
});

test('missing keys fall back to English', () => {
  const c = load();
  c.setLanguage('fr');
  assert.equal(c.t('No such string anywhere'), 'No such string anywhere');
});

test('unknown language falls back to English', () => {
  const c = load();
  c.setLanguage('de');
  assert.equal(c.currentLang(), 'en');
});

test('detectLang order: saved, then profile, then browser', () => {
  const c = load();
  assert.equal(c.detectLang('en', 'fr', 'fr-CM'), 'en');
  assert.equal(c.detectLang(null, 'fr', 'en-US'), 'fr');
  assert.equal(c.detectLang(null, null, 'fr-CM'), 'fr');
  assert.equal(c.detectLang(null, undefined, 'en-GB'), 'en');
  assert.equal(c.detectLang('xx', 'yy', ''), 'en');
});

test('every French entry is non-empty and keeps the same placeholders', () => {
  const c = load();
  const ph = (s) => (s.match(/\{\w+\}/g) || []).sort().join(',');
  for (const [en, fr] of Object.entries(c.I18N.fr)) {
    assert.ok(fr && fr.trim(), `empty translation for "${en}"`);
    assert.equal(ph(fr), ph(en), `placeholders differ for "${en}"`);
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test`
Expected: FAIL — `ENOENT ... public/i18n.js`.

- [ ] **Step 3: Create `public/i18n.js`**

```js
/* SpendWise translations.
 * Keys are the exact English text shown in the app; values are the French text.
 * {name} placeholders must appear in both. Missing keys fall back to English. */
var I18N = {
  fr: {
    'Dashboard': 'Tableau de bord',
    'Overall spending up {n}% this week': 'Dépenses globales en hausse de {n} % cette semaine'
  }
};

var I18N_LANGS = { en: 'English', fr: 'Français' };

var _lang = 'en';
var _i18nOrig = new WeakMap();   // text node -> its original English text

function currentLang() { return _lang; }
function appLocale() { return _lang === 'fr' ? 'fr-FR' : 'en-US'; }

function t(text, vars) {
  var dict = I18N[_lang];
  var out = (dict && Object.prototype.hasOwnProperty.call(dict, text)) ? dict[text] : text;
  if (vars) {
    out = out.replace(/\{(\w+)\}/g, function (m, k) {
      return Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m;
    });
  }
  return out;
}

function detectLang(saved, profileLang, navLang) {
  if (saved === 'en' || saved === 'fr') return saved;
  if (profileLang === 'en' || profileLang === 'fr') return profileLang;
  return /^fr\b/i.test(navLang || '') ? 'fr' : 'en';
}

function setLanguage(lang) {
  _lang = lang === 'fr' ? 'fr' : 'en';
  try { localStorage.setItem('sw_lang', _lang); } catch (e) {}
  if (typeof document !== 'undefined') document.documentElement.lang = _lang;
}

var I18N_ATTRS = ['placeholder', 'title', 'aria-label'];

/* Translate static text under `root`. Originals are remembered, so switching
 * back to English restores them. Text already produced by t() is left alone,
 * because a French string is never a dictionary key. */
function translateDom(root) {
  root = root || document.body;
  var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: function (n) {
      var tag = n.parentNode && n.parentNode.nodeName;
      return (tag === 'SCRIPT' || tag === 'STYLE') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    }
  });
  var node;
  while ((node = walker.nextNode())) {
    var known = _i18nOrig.has(node);
    var orig = known ? _i18nOrig.get(node) : node.nodeValue;
    var key = orig.trim();
    if (!key) continue;
    var out = t(key);
    if (out !== key || known) {
      _i18nOrig.set(node, orig);
      node.nodeValue = orig.replace(key, out);
    }
  }
  root.querySelectorAll('[placeholder],[title],[aria-label]').forEach(function (el) {
    I18N_ATTRS.forEach(function (a) {
      if (!el.hasAttribute(a)) return;
      var store = 'i18n' + a.replace(/-/g, '');
      var orig = el.dataset[store] || el.getAttribute(a);
      var out = t(orig);
      if (out !== orig) { el.dataset[store] = orig; el.setAttribute(a, out); }
      else if (el.dataset[store]) el.setAttribute(a, orig);
    });
  });
}

/* Browser start-up: pick the language before any screen renders. The synced
 * profile language is applied later by cloud sync (applyLanguage). */
if (typeof window !== 'undefined') {
  var _savedLang = null;
  try { _savedLang = localStorage.getItem('sw_lang'); } catch (e) {}
  setLanguage(detectLang(_savedLang, null, navigator.language));
}
```

- [ ] **Step 4: Run tests**

Run: `node --test`
Expected: 6 tests pass.

- [ ] **Step 5: Wire into `public/index.html`**

1. Immediately before the line `<!-- ═══ CLOUD SYNC: SpendWise API (app.py on Vercel, Neon Postgres) ═══ -->` add:
   ```html
   <script src="i18n.js"></script>
   ```
   (Relative path, so it also loads when the file is opened from disk.)
2. After `function saveProfile() { … }` add:
   ```js
   /** Switch language, remember it (synced via the profile), re-translate and re-render. */
   function applyLanguage(lang) {
     setLanguage(lang);
     USER_PROFILE.language = currentLang();
     saveProfile();
     translateDom();
     var active = document.querySelector('.page.active');
     if (active) nav(active.id.slice(2), null);
   }
   ```
3. In `function nav(id, el)`: change the two title lines to
   ```js
   document.getElementById('pt').textContent = t(PINFO[id].title);
   document.getElementById('ps').textContent = t(PINFO[id].sub);
   ```
   and add as the last line of the function: `translateDom();`
4. At the end of `function agBootApp(){ … }` (after the `updateAuthUI(...)` line) add: `translateDom();`
5. In the **second** `function agShowGate()` (the multi-line one near `decideAuthFlow`), add as its last line: `try { translateDom(document.getElementById('auth-gate')); } catch (e) {}`

- [ ] **Step 6: Service worker** — in `public/service-worker.js`:

```js
const CACHE = 'spendwise-v3';
const PRECACHE = ['/', '/index.html', '/manifest.json', '/i18n.js'];
```

- [ ] **Step 7: Check in the browser**

Start the app (keep it running for later tasks):
```bash
.venv/Scripts/python -m uvicorn app:app --port 8000
```
Open http://localhost:8000, log in as guest, then in the console: `applyLanguage('fr')` → the topbar title reads "Tableau de bord"; `applyLanguage('en')` → "Dashboard". No console errors.

- [ ] **Step 8: Commit**

```bash
git add public/i18n.js test_i18n.mjs public/index.html public/service-worker.js
git commit -m "Add translation core (t, translateDom, language detection)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Colour tokens, font, accent migration, light default

**Files:**
- Modify: `public/index.html` (`<head>` links, token blocks, theme init)

**Interfaces:**
- Produces: tokens `--accent-ink`, `--accent-text`, `--green`, `--green-bg`, `--card-*-ink`; all other tokens keep their names.

- [ ] **Step 1: Replace font and icon links** — in `<head>`, delete both lines that load `family=Sora…JetBrains+Mono` and put in their place:

```html
<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
```
Change `@tabler/icons-webfont@latest` to `@tabler/icons-webfont@3.52.0`.

- [ ] **Step 2: Replace the dark token block** — replace the whole `:root{ … }` block that starts with `--bg:#0f1117` (ends before the `THEME VARIABLES — LIGHT` comment) with:

```css
:root{
  --bg:#0E0F12;--bg2:#1A1C21;--bg3:#22252B;--bg4:#2A2E35;--bg5:#343842;
  --border:rgba(255,255,255,.07);--border2:rgba(255,255,255,.12);--border3:rgba(255,255,255,.2);
  --text1:#F4F5F7;--text2:#9BA0A8;--text3:#5F646C;
  --accent:#FFDD33;--accent2:#F5CF00;--accent-ink:#111214;--accent-text:#FFDD33;
  --accent-bg:rgba(255,221,51,.18);--accent-bd:rgba(255,221,51,.55);
  --green:#34D399;--green-bg:rgba(52,211,153,.14);
  --red:#ff6b6b;--red-bg:rgba(255,107,107,.1);--red-bd:rgba(255,107,107,.28);
  --amber:#ffa94d;--amber-bg:rgba(255,169,77,.1);--amber-bd:rgba(255,169,77,.28);
  --blue:#74b9ff;--blue-bg:rgba(116,185,255,.1);--blue-bd:rgba(116,185,255,.28);
  --purple:#a29bfe;--purple-bg:rgba(162,155,254,.1);
  --pink:#fd79a8;--pink-bg:rgba(253,121,168,.1);
  --teal:#55efc4;--teal-bg:rgba(85,239,196,.1);
  --orange:#e17055;--orange-bg:rgba(225,112,85,.1);
  --yellow:#fdcb6e;--yellow-bg:rgba(253,203,110,.1);
  --sidebar-w:230px;--r:14px;--r2:20px;
  --shadow:0 8px 24px rgba(0,0,0,.4);--shadow2:0 12px 40px rgba(0,0,0,.55);

  --card-balance-bg:#111214;--card-balance-border:rgba(255,255,255,.08);--card-balance-icon-bg:rgba(255,255,255,.12);--card-balance-val:#FFFFFF;--card-balance-ink:#FFFFFF;
  --card-expense-bg:#22252B;--card-expense-border:rgba(255,255,255,.08);--card-expense-icon-bg:rgba(255,255,255,.08);--card-expense-val:#F4F5F7;--card-expense-ink:#F4F5F7;
  --card-income-bg:#BDEFCB;--card-income-border:transparent;--card-income-icon-bg:rgba(17,18,20,.08);--card-income-val:#111214;--card-income-ink:#111214;
  --card-budget-bg:#FFDD33;--card-budget-border:transparent;--card-budget-icon-bg:rgba(17,18,20,.08);--card-budget-val:#111214;--card-budget-ink:#111214;
}
```

- [ ] **Step 3: Replace the light token block** — replace the whole `[data-theme="light"]{ … }` token block (the one starting `--bg:#f0f4f8`) with:

```css
[data-theme="light"]{
  --bg:#EEF0F3;--bg2:#FFFFFF;--bg3:#F5F6F8;--bg4:#E6E8EC;--bg5:#D9DCE2;
  --border:rgba(17,18,20,.07);--border2:rgba(17,18,20,.12);--border3:rgba(17,18,20,.2);
  --text1:#111214;--text2:#6B7078;--text3:#A3A7AE;
  --accent:#FFDD33;--accent2:#F5CF00;--accent-ink:#111214;--accent-text:#8A6D00;
  --accent-bg:rgba(255,221,51,.18);--accent-bd:rgba(255,221,51,.55);
  --green:#22C55E;--green-bg:rgba(34,197,94,.12);
  --red:#e53e3e;--red-bg:rgba(229,62,62,.08);--red-bd:rgba(229,62,62,.25);
  --amber:#d97706;--amber-bg:rgba(217,119,6,.08);--amber-bd:rgba(217,119,6,.25);
  --blue:#2b6cb0;--blue-bg:rgba(43,108,176,.08);--blue-bd:rgba(43,108,176,.25);
  --purple:#6b46c1;--purple-bg:rgba(107,70,193,.08);
  --pink:#d53f8c;--pink-bg:rgba(213,63,140,.08);
  --teal:#2c7a7b;--teal-bg:rgba(44,122,123,.08);
  --orange:#c05621;--orange-bg:rgba(192,86,33,.08);
  --yellow:#b7791f;--yellow-bg:rgba(183,121,31,.08);
  --shadow:0 1px 2px rgba(17,18,20,.04),0 8px 24px rgba(17,18,20,.06);--shadow2:0 12px 40px rgba(17,18,20,.12);

  --card-balance-bg:#111214;--card-balance-border:transparent;--card-balance-icon-bg:rgba(255,255,255,.14);--card-balance-val:#FFFFFF;--card-balance-ink:#FFFFFF;
  --card-expense-bg:#FFFFFF;--card-expense-border:transparent;--card-expense-icon-bg:#F5F6F8;--card-expense-val:#111214;--card-expense-ink:#111214;
  --card-income-bg:#BDEFCB;--card-income-border:transparent;--card-income-icon-bg:rgba(17,18,20,.08);--card-income-val:#111214;--card-income-ink:#111214;
  --card-budget-bg:#FFDD33;--card-budget-border:transparent;--card-budget-icon-bg:rgba(17,18,20,.08);--card-budget-val:#111214;--card-budget-ink:#111214;
}
```

- [ ] **Step 4: Run the one-off migration script** — create it in the scratchpad (not the repo) and run it from the repo root:

```python
# redesign_migrate.py — one-off: purple -> yellow, Sora/JetBrains -> Plus Jakarta Sans
import pathlib, re
p = pathlib.Path("public/index.html")
s = p.read_text(encoding="utf-8")
PURPLE = r"#(?:8B5CF6|7C3AED|6D28D9|A78BFA|5B21B6|4C1D95|534AB7)\b"
steps = [
    (r"(?<![-\w])color\s*:\s*" + PURPLE, "color:var(--accent-text)"),   # purple used as text
    (PURPLE, "#FFDD33"),                                                 # fills, gradients, canvas colours
    (r"rgba\(\s*139\s*,\s*92\s*,\s*246\s*,", "rgba(255,221,51,"),       # translucent purple
    (r"(?<![-\w])color\s*:\s*var\(--accent\)", "color:var(--accent-text)"),
    (r"font-family\s*:\s*'JetBrains Mono'\s*,\s*monospace", "font-family:inherit;font-variant-numeric:tabular-nums"),
    (r"JetBrains Mono", "Plus Jakarta Sans"),
    (r"\bSora\b", "Plus Jakarta Sans"),
]
for pattern, repl in steps:
    s, n = re.subn(pattern, repl, s, flags=re.I)
    print(f"{n:4d}  {pattern}")
p.write_text(s, encoding="utf-8", newline="")
```
Run: `.venv/Scripts/python <scratchpad>/redesign_migrate.py`
Expected: non-zero counts (about 30, 40, 89, 49, 43, 0+, 70).

Then verify:
```bash
grep -c -i -E "8B5CF6|7C3AED|6D28D9|A78BFA|5B21B6|4C1D95|534AB7|139,92,246|Sora|JetBrains" public/index.html   # expect 0
grep -c "color:var(--accent)" public/index.html                                                                 # expect 0
```

- [ ] **Step 5: Light by default** — in the theme start-up code, delete the line `var osLight = window.matchMedia && …;`, change `var theme = saved || (osLight ? 'light' : 'dark');` to `var theme = saved || 'light';`, and delete the following `if (window.matchMedia) { … }` block (the listener that calls `applyTheme(e.matches ? 'light' : 'dark', true)`).

- [ ] **Step 6: Check in the browser** (server from Task 2): hard-reload with `localStorage.removeItem('sw_theme')` first. Expect light gray page, black text, yellow where purple was, Plus Jakarta Sans everywhere (DevTools → Computed → font-family). Toggle dark via console `applyTheme('dark', true)`: near-black page, yellow accents. No console errors.

- [ ] **Step 7: Commit**

```bash
git add public/index.html
git commit -m "Switch colour tokens, font and accent to the Finans look; light by default

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Redesign component layer (CSS)

**Files:**
- Modify: `public/index.html` — insert one CSS block just before the `</style>` that closes the **main** stylesheet (the `</style>` immediately before `</head>`).

**Interfaces:**
- Produces: the CSS components listed in Shared names. Selectors are prefixed with `[data-theme]` to beat existing theme-specific rules.

- [ ] **Step 1: Insert the layer**

```css
/* ═══ REDESIGN LAYER (Finans look) — overrides earlier rules ═══ */
[data-theme="light"] body{
  background:
    radial-gradient(420px 320px at 0% 0%, rgba(255,221,51,.22), transparent 70%),
    radial-gradient(380px 300px at 100% 0%, rgba(255,190,150,.20), transparent 70%),
    var(--bg);
  background-attachment:fixed;
}
[data-theme] .card,[data-theme] .modal{border-radius:var(--r2);box-shadow:var(--shadow)}
[data-theme="light"] .card,[data-theme="light"] .modal,[data-theme="light"] .s-card{border-color:transparent}

/* Summary cards */
[data-theme] .s-card{border-radius:var(--r2);box-shadow:var(--shadow)}
[data-theme] .s-card::before,[data-theme] .s-card::after{display:none}
[data-theme] .s-card-balance{background:var(--card-balance-bg);border-color:var(--card-balance-border);color:var(--card-balance-ink)}
[data-theme] .s-card-expense{background:var(--card-expense-bg);border-color:var(--card-expense-border);color:var(--card-expense-ink)}
[data-theme] .s-card-income{background:var(--card-income-bg);border-color:var(--card-income-border);color:var(--card-income-ink)}
[data-theme] .s-card-budget{background:var(--card-budget-bg);border-color:var(--card-budget-border);color:var(--card-budget-ink)}
[data-theme] .s-card .s-label,[data-theme] .s-card .s-trend{color:inherit;opacity:.72}
[data-theme] .s-card .s-value,[data-theme] .s-card .s-icon{color:inherit}
[data-theme] .s-value{font-variant-numeric:tabular-nums}

/* Buttons */
[data-theme] .btn-primary,[data-theme] .btn-add,[data-theme] .ag-btn-primary{
  background:var(--accent);color:var(--accent-ink);border:none;border-radius:999px;font-weight:700;box-shadow:none}
[data-theme] .btn-primary:hover,[data-theme] .btn-add:hover,[data-theme] .ag-btn-primary:hover{background:var(--accent2);box-shadow:none;transform:none}
[data-theme] .btn-primary{padding:14px 18px;font-size:14.5px}
[data-theme] .btn-ghost{border-radius:999px;background:var(--bg3);border-color:transparent}
[data-theme] .chip{border-radius:999px}

/* Inputs */
[data-theme] .f-input,[data-theme] .f-select,[data-theme] .f-textarea{border-radius:var(--r);background:var(--bg3);border:1px solid transparent;padding:12px 14px}
[data-theme] .f-input:focus,[data-theme] .f-select:focus,[data-theme] .f-textarea:focus{border-color:var(--accent);box-shadow:0 0 0 4px var(--accent-bg)}
[data-theme] .f-label{text-transform:none;letter-spacing:0;font-size:12px;color:var(--text2)}

/* Chrome: topbar, sidebar */
[data-theme] .topbar{background:transparent;border-bottom:none;box-shadow:none}
[data-theme] .sidebar{background:var(--bg2);border-right:none}
[data-theme] .nav-item.active{background:var(--accent);color:var(--accent-ink)}
[data-theme] .nav-item.active .ni{background:rgba(17,18,20,.08);color:var(--accent-ink)}
.tb-avatar{cursor:pointer;margin-right:10px;display:inline-flex}

/* Shared new components */
.form-narrow{max-width:560px;margin:0 auto}
.sub-head{display:flex;align-items:center;justify-content:space-between;margin:0 0 18px}
.sub-head-btn{width:40px;height:40px;border-radius:50%;border:none;background:var(--bg2);color:var(--text1);display:flex;align-items:center;justify-content:center;font-size:18px;cursor:pointer;box-shadow:var(--shadow)}
.sub-head-title{font-size:15px;font-weight:700}
.group-title{font-size:12.5px;font-weight:600;color:var(--text3);margin:4px 4px 8px}
.set-list{background:var(--bg2);border-radius:var(--r2);box-shadow:var(--shadow);padding:6px 0;margin-bottom:16px}
.set-row{display:flex;align-items:center;gap:12px;width:100%;padding:12px 16px;background:none;border:none;color:var(--text1);font:inherit;font-size:14px;font-weight:600;text-align:left;cursor:pointer}
.set-row + .set-row{border-top:1px solid var(--border)}
.set-row .set-val{margin-left:auto;color:var(--text3);font-size:13px;font-weight:500}
.set-row .ti-chevron-right{margin-left:auto;color:var(--text3)}
.set-row .set-val + .ti-chevron-right{margin-left:6px}
.set-ico{width:36px;height:36px;border-radius:11px;display:flex;align-items:center;justify-content:center;font-size:17px;font-weight:800;flex-shrink:0}
.ico-yellow{background:rgba(255,221,51,.24);color:#8A6D00}
.ico-purple{background:rgba(124,109,240,.14);color:#5B4BD1}
.ico-green{background:rgba(34,197,94,.14);color:#15803D}
.ico-orange{background:rgba(249,115,22,.14);color:#C2410C}
.ico-red{background:rgba(239,68,68,.12);color:#B91C1C}
.ico-blue{background:rgba(59,130,246,.12);color:#1D4ED8}
[data-theme="dark"] .ico-yellow{color:#FFDD33}
[data-theme="dark"] .ico-purple{color:#A5B4FC}
[data-theme="dark"] .ico-green{color:#6EE7B7}
[data-theme="dark"] .ico-orange{color:#FDBA74}
[data-theme="dark"] .ico-red{color:#FCA5A5}
[data-theme="dark"] .ico-blue{color:#93C5FD}
.switch{position:relative;width:44px;height:26px;margin-left:auto;flex-shrink:0}
.switch input{opacity:0;width:0;height:0;position:absolute}
.switch span{position:absolute;inset:0;border-radius:999px;background:var(--bg5);cursor:pointer;transition:background .2s}
.switch span::after{content:'';position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;transition:transform .2s;box-shadow:0 1px 3px rgba(0,0,0,.2)}
.switch input:checked + span{background:var(--green)}
.switch input:checked + span::after{transform:translateX(18px)}
.switch input:focus-visible + span{outline:2px solid var(--accent-text);outline-offset:2px}
.avatar-circle{width:var(--size,44px);height:var(--size,44px);border-radius:50%;background:var(--accent);color:var(--accent-ink);display:inline-flex;align-items:center;justify-content:center;font-weight:800;font-size:calc(var(--size,44px) * .38);overflow:hidden;flex-shrink:0}
.avatar-circle img{width:100%;height:100%;object-fit:cover}
.profile-card{display:flex;align-items:center;gap:14px;background:var(--bg2);border-radius:var(--r2);box-shadow:var(--shadow);padding:16px;margin-bottom:18px}
.profile-card .pc-name{font-weight:800;font-size:15px}
.profile-card .pc-email{font-size:12.5px;color:var(--text2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pill-btn{margin-left:auto;padding:8px 14px;border-radius:999px;border:none;background:var(--accent);color:var(--accent-ink);font:inherit;font-size:12.5px;font-weight:700;cursor:pointer;white-space:nowrap}
.notif-row{display:flex;gap:12px;align-items:flex-start;padding:12px 16px}
.notif-row + .notif-row{border-top:1px solid var(--border)}
.notif-row .nr-title{font-weight:700;font-size:13.5px}
.notif-row .nr-desc{font-size:12px;color:var(--text2);margin-top:2px}
.quick-row{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:18px}
.quick-btn{display:flex;flex-direction:column;align-items:center;gap:6px;padding:12px 6px;border:none;border-radius:var(--r2);background:var(--bg2);box-shadow:var(--shadow);color:var(--text1);font:inherit;font-size:11.5px;font-weight:600;cursor:pointer}
.quick-btn i{width:38px;height:38px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:18px;background:var(--bg3)}
.quick-btn.primary i{background:var(--accent);color:var(--accent-ink)}
.amount-hero{margin:4px 0 18px}
.amount-hero-label{font-size:12.5px;color:var(--text2);margin-bottom:6px}
.amount-hero-row{display:flex;align-items:baseline;gap:8px}
.amount-hero-cur{font-size:22px;font-weight:700;color:var(--text3)}
[data-theme] .amount-hero-row .f-input{font-size:38px;font-weight:800;padding:0;background:none;border:none;box-shadow:none;letter-spacing:-1px;font-variant-numeric:tabular-nums}
.seg{display:flex;gap:6px;background:var(--bg3);padding:4px;border-radius:999px;margin-bottom:12px}
.seg button{flex:1;padding:8px 10px;border:none;border-radius:999px;background:none;color:var(--text2);font:inherit;font-size:13px;font-weight:700;cursor:pointer}
.seg button.active{background:var(--bg2);color:var(--text1);box-shadow:var(--shadow)}
.search-pill{display:flex;align-items:center;gap:8px;background:var(--bg2);border-radius:999px;padding:10px 16px;margin-bottom:12px;box-shadow:var(--shadow);color:var(--text3)}
.search-pill input{flex:1;border:none;background:none;outline:none;font:inherit;color:var(--text1)}

@media(max-width:768px){
  [data-theme] .mobile-nav{border:none;box-shadow:var(--shadow);border-radius:24px}
  [data-theme] .mob-tab.active{color:var(--text1)}
  [data-theme] .mob-tab.active::before{background:var(--bg3)}
  [data-theme] .mobile-fab{background:var(--accent);color:var(--accent-ink);border:4px solid var(--bg);box-shadow:0 6px 18px rgba(255,221,51,.45)}
  [data-theme] .summary-strip{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;gap:12px;margin:0 -14px 18px;padding:2px 14px 6px;scrollbar-width:none}
  [data-theme] .summary-strip::-webkit-scrollbar{display:none}
  [data-theme] .summary-strip .s-card{flex:0 0 78%;scroll-snap-align:start}
  .quick-row{gap:8px}
}
```

- [ ] **Step 2: Check in the browser** at 375×812 and 1280×800, light and dark: dashboard cards are black / white / mint / yellow with readable text; the "+" button is a yellow circle with a black icon; primary buttons are yellow pills with black text; the active sidebar item is a yellow pill. Search for white text on yellow: in the console run
  ```js
  [...document.querySelectorAll('*')].filter(e => { const s = getComputedStyle(e); return s.backgroundColor === 'rgb(255, 221, 51)' && s.color === 'rgb(255, 255, 255)' && e.offsetParent; }).map(e => e.className || e.id)
  ```
  Expected `[]`. For each hit, add a `[data-theme] <selector>{color:var(--accent-ink)}` rule to the layer.

- [ ] **Step 3: Commit**

```bash
git add public/index.html
git commit -m "Add redesign CSS layer: cards, buttons, inputs, nav, shared components

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Welcome screen

**Files:**
- Modify: `public/index.html` (auth gate `<style>` and markup, `agShowGate`)

**Interfaces:**
- Produces: `agGetStarted(tab)`, markup `#ag-welcome`.

- [ ] **Step 1: CSS** — add at the end of the `<style>` inside `#auth-gate` (before its `</style>`):

```css
#auth-gate{background:radial-gradient(420px 320px at 0% 0%,rgba(255,221,51,.28),transparent 70%),radial-gradient(380px 300px at 100% 0%,rgba(255,190,150,.24),transparent 70%),#EEF0F3}
[data-theme="dark"] #auth-gate{background:#0E0F12}
.ag-welcome{width:100%;max-width:400px;display:flex;flex-direction:column;gap:16px}
.ag-welcome-brand{display:flex;align-items:center;gap:8px;font-weight:800;font-size:17px;color:#111214}
.ag-welcome-mark{width:30px;height:30px;border-radius:9px;background:#FFDD33;display:inline-flex;align-items:center;justify-content:center;font-size:16px;color:#111214}
.ag-welcome-art{position:relative;height:190px;margin:6px 0 4px}
.ag-mini-card{position:absolute;width:62%;border-radius:20px;padding:16px;box-shadow:0 12px 30px rgba(17,18,20,.14);display:flex;flex-direction:column;gap:6px}
.ag-mini-card span{font-size:11px;opacity:.7}
.ag-mini-card b{font-size:20px;font-weight:800;font-variant-numeric:tabular-nums}
.ag-mini-dark{left:0;top:10px;background:#111214;color:#fff;transform:rotate(-6deg)}
.ag-mini-green{right:0;top:70px;background:#BDEFCB;color:#111214;transform:rotate(5deg)}
.ag-welcome-title{font-size:42px;line-height:1.05;font-weight:800;letter-spacing:-1.5px;color:#111214;margin:0}
.ag-welcome-text{font-size:13.5px;line-height:1.55;color:#6B7078;margin:0}
.ag-welcome-login{background:none;border:none;color:#111214;font:inherit;font-weight:700;font-size:13.5px;cursor:pointer;padding:6px}
[data-theme="dark"] .ag-welcome-brand,[data-theme="dark"] .ag-welcome-title,[data-theme="dark"] .ag-welcome-login{color:#F4F5F7}
[data-theme="dark"] .ag-welcome-text{color:#9BA0A8}
.ag-logo-icon{color:#111214;box-shadow:none}
```

- [ ] **Step 2: Markup** — insert directly before `<div class="ag-card">`:

```html
<div class="ag-welcome" id="ag-welcome">
  <div class="ag-welcome-brand"><span class="ag-welcome-mark"><i class="ti ti-wallet" aria-hidden="true"></i></span>SpendWise</div>
  <div class="ag-welcome-art" aria-hidden="true">
    <div class="ag-mini-card ag-mini-dark"><span>Total Balance</span><b>FCFA 1 250 000</b></div>
    <div class="ag-mini-card ag-mini-green"><span>Saved this month</span><b>FCFA 85 000</b></div>
  </div>
  <h1 class="ag-welcome-title">Good finances,<br>better life.</h1>
  <p class="ag-welcome-text">Track every franc, see where it goes, and get simple tips to save more each month.</p>
  <button class="ag-btn-primary" onclick="agGetStarted('signup')">Get Started</button>
  <button class="ag-welcome-login" onclick="agGetStarted('login')">I already have an account</button>
</div>
```
And change `<div class="ag-card">` to `<div class="ag-card" style="display:none">`.

- [ ] **Step 3: JS** — delete the one-line duplicate `function agShowGate(){dismissSplash();var g=document.getElementById('auth-gate');if(g)g.style.display='flex';}`. In the remaining multi-line `function agShowGate()`, before its `translateDom` line add:

```js
  var w = document.getElementById('ag-welcome'); if (w) w.style.display = '';
  var c = document.querySelector('#auth-gate .ag-card'); if (c) c.style.display = 'none';
```
After `function agSwitchTab(tab){ … }` add:

```js
function agGetStarted(tab) {
  document.getElementById('ag-welcome').style.display = 'none';
  document.querySelector('#auth-gate .ag-card').style.display = '';
  agSwitchTab(tab);
}
```

- [ ] **Step 4: Check in the browser** — `localStorage.removeItem('sw_api_token'); location.reload()`: the welcome hero shows; "Get Started" opens Sign up; "I already have an account" opens Login; Continue As Guest still enters the app. Phone width 375px: nothing overflows horizontally.

- [ ] **Step 5: Commit**

```bash
git add public/index.html
git commit -m "Add Finans-style welcome screen before login and sign up

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Profile page, navigation, logout, real user chrome

**Files:**
- Modify: `public/index.html`

**Interfaces:**
- Consumes: `t`, `I18N_LANGS`, `currentLang` (Task 2); CSS components (Task 4); existing `cloudSignedIn`, `cloudPushPrefs`, `api`, `apiSetToken`, `switchToUserAccount`, `saveProfile`, `applyTheme`, `runDetector`, `escHtml`.
- Produces: `avatarHtml`, `renderUserChrome`, `renderProfile`, `setNotificationsEnabled`, `setThemeDark`, `doLogout`, `PROFILE_PAGES`, page `p-profile`.

- [ ] **Step 1: Profile page markup** — after the closing `</div>` of `<div id="p-story" class="page">`, add:

```html
<!-- ══════════════════ PROFILE ══════════════════ -->
<div id="p-profile" class="page">
  <div class="form-narrow">
    <div class="profile-card" id="profile-card"></div>
    <div class="group-title">Settings</div>
    <div class="set-list">
      <label class="set-row"><span class="set-ico ico-yellow"><i class="ti ti-bell" aria-hidden="true"></i></span>Notifications<span class="switch"><input type="checkbox" id="pf-notif" onchange="setNotificationsEnabled(this.checked)"><span></span></span></label>
      <button class="set-row" onclick="nav('language',null)"><span class="set-ico ico-purple"><i class="ti ti-language" aria-hidden="true"></i></span>Language<span class="set-val" id="pf-lang-val"></span><i class="ti ti-chevron-right" aria-hidden="true"></i></button>
      <label class="set-row"><span class="set-ico ico-blue"><i class="ti ti-moon" aria-hidden="true"></i></span>Dark mode<span class="switch"><input type="checkbox" id="pf-dark" onchange="setThemeDark(this.checked)"><span></span></span></label>
    </div>
    <div class="group-title">Your money</div>
    <div class="set-list">
      <button class="set-row" onclick="nav('expenses',null)"><span class="set-ico ico-green"><i class="ti ti-arrows-exchange" aria-hidden="true"></i></span>Transactions<i class="ti ti-chevron-right" aria-hidden="true"></i></button>
      <button class="set-row" onclick="nav('categories',null)"><span class="set-ico ico-orange"><i class="ti ti-tag" aria-hidden="true"></i></span>Categories<i class="ti ti-chevron-right" aria-hidden="true"></i></button>
      <button class="set-row" onclick="nav('budgets',null)"><span class="set-ico ico-yellow"><i class="ti ti-target-arrow" aria-hidden="true"></i></span>Budgets<i class="ti ti-chevron-right" aria-hidden="true"></i></button>
      <button class="set-row" onclick="nav('detector',null)"><span class="set-ico ico-red"><i class="ti ti-brain" aria-hidden="true"></i></span>Alerts<i class="ti ti-chevron-right" aria-hidden="true"></i></button>
      <button class="set-row" onclick="nav('planner',null)"><span class="set-ico ico-green"><i class="ti ti-map-2" aria-hidden="true"></i></span>Saving Plan<i class="ti ti-chevron-right" aria-hidden="true"></i></button>
      <button class="set-row" onclick="nav('story',null)"><span class="set-ico ico-purple"><i class="ti ti-book-2" aria-hidden="true"></i></span>Monthly Story<i class="ti ti-chevron-right" aria-hidden="true"></i></button>
    </div>
    <div class="group-title">Account</div>
    <div class="set-list">
      <button class="set-row" id="pf-security-row" onclick="nav('security',null)"><span class="set-ico ico-orange"><i class="ti ti-shield-lock" aria-hidden="true"></i></span>Security &amp; Password<i class="ti ti-chevron-right" aria-hidden="true"></i></button>
      <button class="set-row" onclick="doLogout()"><span class="set-ico ico-red"><i class="ti ti-logout" aria-hidden="true"></i></span><span id="pf-logout-label">Logout</span><i class="ti ti-chevron-right" aria-hidden="true"></i></button>
    </div>
  </div>
</div>
```

- [ ] **Step 2: Bottom bar** — replace the `<button class="mob-tab" id="mt-more" …>…</button>` element with:

```html
  <button class="mob-tab" id="mt-profile" data-page="profile" aria-label="Profile">
    <span class="mob-icon"><i class="ti ti-user" aria-hidden="true"></i></span>
  </button>
```
Delete the whole `<div id="mob-more-drawer" …>…</div>` block.

- [ ] **Step 3: Sidebar and topbar**
  - Sidebar: before `</nav>` of `sidebar-nav`, add `<div class="nav-section">Account</div><a class="nav-item" onclick="nav('profile',this)"><div class="ni"><i class="ti ti-user" aria-hidden="true"></i></div>Profile</a>`.
  - Replace `<div class="avatar">JD</div>` + `<div><div class="u-name">Jane Doe</div><div class="u-role">Personal · Free</div></div>` with `<span id="sb-avatar"></span><div><div class="u-name" id="sb-name"></div><div class="u-role" id="sb-role"></div></div>` and add `onclick="nav('profile',null)" style="cursor:pointer"` to `<div class="user-row">`.
  - Topbar: insert `<span class="tb-avatar" id="tb-avatar" onclick="nav('profile',null)"></span>` as the first child of the topbar's left `<div>` (before `#welcome-name-chip`). Delete the `<button class="theme-toggle" id="theme-toggle-btn" …>` and the settings `<button class="tb-btn" onclick="openSettings()" …>`.

- [ ] **Step 4: Remove the settings modal** — delete the whole `<div id="settings-modal" …>…</div>` block. Replace the functions `openSettings`, `closeSettings`, `saveSettings` with:

```js
function openSettings() { nav('profile', null); }
```
Then `grep -n "closeSettings\|saveSettings\|theme-toggle-btn\|theme-toggle-icon" public/index.html`: every remaining reference must be null-guarded (`if (el)`) or removed.

- [ ] **Step 5: JS** — add after `function updateGreeting() { … }`:

```js
/** Round avatar: photo if set (and safe), otherwise initials. */
function avatarHtml(size, photo) {
  if (photo === undefined) photo = USER_PROFILE.photo;
  var style = ' style="--size:' + size + 'px"';
  if (photo && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(photo)) {
    return '<span class="avatar-circle"' + style + '><img src="' + photo + '" alt=""></span>';
  }
  var name = (USER_PROFILE.name || '').replace(/&[#a-z0-9]+;/gi, ' ').trim();
  var initials = name ? name.split(/\s+/).slice(0, 2).map(function (w) { return w.charAt(0).toUpperCase(); }).join('') : '?';
  return '<span class="avatar-circle"' + style + '>' + escHtml(initials) + '</span>';
}

function renderUserChrome() {
  var tb = document.getElementById('tb-avatar'); if (tb) tb.innerHTML = avatarHtml(36);
  var sa = document.getElementById('sb-avatar'); if (sa) sa.innerHTML = avatarHtml(34);
  var sn = document.getElementById('sb-name');   if (sn) sn.innerHTML = USER_PROFILE.name || t('Guest');
  var sr = document.getElementById('sb-role');   if (sr) sr.textContent = USER_PROFILE.accountEmail ? t('Cloud backup on') : t('Guest mode');
}

function renderProfile() {
  var email = USER_PROFILE.accountEmail;
  document.getElementById('profile-card').innerHTML =
    avatarHtml(56)
    + '<div style="min-width:0"><div class="pc-name">' + (USER_PROFILE.name || t('Guest')) + '</div>'
    + '<div class="pc-email">' + (email ? escHtml(email) : t('Guest mode — data stays on this device')) + '</div></div>'
    + '<button class="pill-btn" onclick="nav(\'edit-profile\',null)">' + t('Edit Profile') + '</button>';
  document.getElementById('pf-notif').checked = USER_PROFILE.notifications !== false;
  document.getElementById('pf-dark').checked = document.documentElement.getAttribute('data-theme') === 'dark';
  document.getElementById('pf-lang-val').textContent = I18N_LANGS[currentLang()];
  document.getElementById('pf-security-row').style.display = (email && cloudSignedIn()) ? '' : 'none';
  document.getElementById('pf-logout-label').textContent = email ? t('Logout') : t('Log in / Sign up');
}

function setNotificationsEnabled(on) {
  USER_PROFILE.notifications = !!on;
  saveProfile();
  runDetector();
}

function setThemeDark(on) {
  var theme = on ? 'dark' : 'light';
  applyTheme(theme, true);
  try { localStorage.setItem('sw_theme', theme); } catch (e) {}
}

async function doLogout() {
  if (!USER_PROFILE.accountEmail) { agShowGate(); return; }        // guest: go to log in / sign up
  if (!confirm(t('Log out of SpendWise on this device?'))) return;
  try { await cloudPushPrefs(); } catch (e) {}
  try { if (cloudSignedIn()) await api('POST', '/auth/logout'); } catch (e) {}
  apiSetToken('');                     // before saveProfile, so nothing more is pushed
  switchToUserAccount('', false);      // guest bucket; this account's local data stays for offline re-login
  USER_PROFILE.name = ''; USER_PROFILE.photo = '';
  saveProfile();
  document.getElementById('app-layout').style.display = 'none';
  agShowGate();
}

var PROFILE_PAGES = ['profile', 'edit-profile', 'security', 'language', 'categories', 'budgets', 'planner', 'story', 'detector'];
```
At the end of `updateGreeting()` add `renderUserChrome();`.

- [ ] **Step 6: Navigation wiring**
  - `PINFO`: add
    ```js
    profile:        {title:'Profile',             sub:'Your account and settings'},
    'edit-profile': {title:'Edit Profile',        sub:'Name, photo and currency'},
    notifications:  {title:'Notifications',       sub:'Spending alerts and budget warnings'},
    security:       {title:'Security & Password', sub:'Keep your account safe'},
    language:       {title:'Language',            sub:'Choose the app language'},
    ```
  - In `nav()`: append `'profile'` to the `order` array, add `if (id==='profile') renderProfile();`, and before `translateDom();` add `try { setMobTab(id); } catch (e) {}`.
  - Replace `setMobTab` with:
    ```js
    function setMobTab(id) {
      document.querySelectorAll('.mob-tab').forEach(function (t) { t.classList.remove('active'); });
      var el = document.getElementById('mt-' + id)
        || (PROFILE_PAGES.indexOf(id) >= 0 ? document.getElementById('mt-profile') : null);
      if (el) el.classList.add('active');
    }
    ```
  - In `bindMobileNav()`: delete the `if (page === 'more') { toggleMobMore(); } else { … }` branch so tabs always do `nav(page, null); setMobTab(page);`; delete the "More drawer buttons" loop and the "Close drawer on outside tap" listener; remove `closeMobMore();` from the FAB handler.
  - Delete `toggleMobMore` and `closeMobMore`; then `grep -n "MobMore\|mob-more\|mt-more" public/index.html` → no matches.

- [ ] **Step 7: Check in the browser** (375×812 and 1280×800): Profile tab opens Profile; card shows name/email and initials; Dark mode switch changes theme and survives reload; Notifications switch saves; rows open Transactions, Categories, Budgets, Alerts, Saving Plan, Story; sidebar shows the real name (no "Jane Doe"); Logout asks to confirm, then shows the welcome screen; logging back in returns your data. Guest: Logout row reads "Log in / Sign up", Security row hidden.

- [ ] **Step 8: Commit**

```bash
git add public/index.html
git commit -m "Add Profile page, logout, real user avatar; replace More menu and settings modal

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Edit Profile and synced profile fields

**Files:**
- Modify: `public/index.html`

**Interfaces:**
- Consumes: `avatarHtml(size, photo)`, `shrinkImage(dataUrl, maxSide, done)` (existing), `escHtml`, `toast`, `nav`, `localPrefs`, `_cloudSyncOnce`, `cloudRefreshViews`.
- Produces: `unescHtml`, `renderEditProfile`, `pickProfilePhoto`, `removeProfilePhoto`, `saveEditProfile`; profile pref fields `photo`, `language`, `notifications`.

- [ ] **Step 1: Markup** — after the `p-profile` page:

```html
<!-- ══════════════════ EDIT PROFILE ══════════════════ -->
<div id="p-edit-profile" class="page">
  <div class="form-narrow">
    <div class="sub-head">
      <button class="sub-head-btn" onclick="nav('profile',null)" aria-label="Back"><i class="ti ti-arrow-left" aria-hidden="true"></i></button>
      <div class="sub-head-title">Edit Profile</div><span style="width:40px"></span>
    </div>
    <div style="display:flex;flex-direction:column;align-items:center;gap:8px;margin-bottom:20px">
      <span id="ep-avatar"></span>
      <label class="text-link" style="cursor:pointer">Change Profile Picture<input type="file" accept="image/*" id="ep-photo" style="display:none" onchange="pickProfilePhoto(this)"></label>
      <button class="text-link" id="ep-photo-remove" onclick="removeProfilePhoto()">Remove photo</button>
    </div>
    <div class="card">
      <div class="form-group" style="margin-bottom:14px"><label class="f-label" for="ep-name">Full name</label><input class="f-input" id="ep-name" maxlength="100" autocomplete="name"></div>
      <div class="form-group" style="margin-bottom:14px"><label class="f-label" for="ep-email">Email</label><input class="f-input" id="ep-email" readonly></div>
      <div class="form-group" style="margin-bottom:18px"><label class="f-label" for="ep-currency">Currency</label>
        <select class="f-select" id="ep-currency">
          <option value="FCFA">FCFA (XAF)</option><option value="USD">USD ($)</option><option value="EUR">EUR (€)</option>
          <option value="GBP">GBP (£)</option><option value="NGN">NGN (₦)</option><option value="GHS">GHS (₵)</option><option value="KES">KES (KSh)</option>
        </select>
      </div>
      <div class="ag-error" id="ep-error"></div>
      <button class="btn-primary" style="width:100%" onclick="saveEditProfile()">Save changes</button>
    </div>
  </div>
</div>
```

- [ ] **Step 2: JS** — after `doLogout`:

```js
function unescHtml(s) { var ta = document.createElement('textarea'); ta.innerHTML = s || ''; return ta.value; }

var _epPhoto = '';   // photo being edited; '' = none

function renderEpAvatar() {
  document.getElementById('ep-avatar').innerHTML = avatarHtml(96, _epPhoto);
  document.getElementById('ep-photo-remove').style.display = _epPhoto ? '' : 'none';
}

function renderEditProfile() {
  _epPhoto = USER_PROFILE.photo || '';
  document.getElementById('ep-name').value = unescHtml(USER_PROFILE.name || '');
  document.getElementById('ep-email').value = USER_PROFILE.accountEmail || t('Guest');
  document.getElementById('ep-currency').value = USER_PROFILE.currency || 'FCFA';
  document.getElementById('ep-error').style.display = 'none';
  renderEpAvatar();
}

function epError(msg) { var e = document.getElementById('ep-error'); e.textContent = msg; e.style.display = ''; }

function pickProfilePhoto(input) {
  var file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  if (!/^image\//.test(file.type)) { epError(t('Please choose an image file.')); return; }
  var reader = new FileReader();
  reader.onload = function (e) {
    shrinkImage(e.target.result, 256, function (dataUrl) {
      if (!/^data:image\/jpeg;base64,/.test(dataUrl)) { epError(t('This image could not be read. Try a JPEG or PNG photo.')); return; }
      _epPhoto = dataUrl;
      document.getElementById('ep-error').style.display = 'none';
      renderEpAvatar();
    });
  };
  reader.onerror = function () { epError(t('This image could not be read. Try a JPEG or PNG photo.')); };
  reader.readAsDataURL(file);
}

function removeProfilePhoto() { _epPhoto = ''; renderEpAvatar(); }

function saveEditProfile() {
  var raw = document.getElementById('ep-name').value.trim();
  if (!raw) { epError(t('Please enter your name.')); return; }
  USER_PROFILE.name = escHtml(raw);
  USER_PROFILE.currency = document.getElementById('ep-currency').value;
  USER_PROFILE.photo = _epPhoto;
  saveProfile();
  updateGreeting();
  toast(t('Profile saved'));
  nav('profile', null);
}
```
In `nav()` add `if (id==='edit-profile') renderEditProfile();`.

- [ ] **Step 3: Sync the new profile fields** — in the CLOUD SYNC block:
  - In `localPrefs()` replace the `profile:` line with
    ```js
    profile: { name: USER_PROFILE.name || '', currency: USER_PROFILE.currency || 'FCFA',
               photo: USER_PROFILE.photo || '', language: currentLang(),
               notifications: USER_PROFILE.notifications !== false },
    ```
  - In `_cloudSyncOnce()` replace the `if (prefs.profile) { … }` block with
    ```js
    if (prefs.profile) {
      var pp = prefs.profile;
      USER_PROFILE.name     = pp.name     || USER_PROFILE.name;
      USER_PROFILE.currency = pp.currency || USER_PROFILE.currency;
      if (typeof pp.photo === 'string') USER_PROFILE.photo = pp.photo;
      if (typeof pp.notifications === 'boolean') USER_PROFILE.notifications = pp.notifications;
      if ((pp.language === 'en' || pp.language === 'fr') && pp.language !== currentLang()) {
        setLanguage(pp.language);
        USER_PROFILE.language = pp.language;
      }
    }
    ```
  - Replace `cloudRefreshViews()` with
    ```js
    function cloudRefreshViews() {
      [updateGreeting, syncBadges, runDetector, invalidatePlanner, renderQuickAdd]
        .forEach(function(fn) { try { fn(); } catch (e) {} });
      var active = document.querySelector('.page.active');
      if (active) { try { nav(active.id.slice(2), null); } catch (e) {} }   // re-render + translate
    }
    ```

- [ ] **Step 4: Check in the browser** (signed-in test account on the local server): Edit Profile shows name, read-only email, currency; choose a photo → round preview; Save → photo in topbar, sidebar, Profile; `JSON.stringify(USER_PROFILE.photo).length` is under 60000; reload keeps it. Second browser profile (or clear storage and log in again): photo, name, currency come back from the cloud. A `.txt` file shows "Please choose an image file." Empty name shows "Please enter your name."

- [ ] **Step 5: Commit**

```bash
git add public/index.html
git commit -m "Add Edit Profile with synced photo, language and notification setting

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Notifications page

**Files:**
- Modify: `public/index.html`

**Interfaces:**
- Consumes: `cachedAlerts`, `analyzeSpending()`, `syncAlertBadges(count)`, `runDetector()` (existing), `t`, `appLocale`.
- Produces: `alertKey`, `alertSeenDates`, `notifGroupLabel`, `renderNotifications`, page `p-notifications`.

- [ ] **Step 1: Markup** — after `p-edit-profile`:

```html
<!-- ══════════════════ NOTIFICATIONS ══════════════════ -->
<div id="p-notifications" class="page">
  <div class="form-narrow">
    <div class="sub-head">
      <button class="sub-head-btn" onclick="nav('dashboard',null)" aria-label="Back"><i class="ti ti-arrow-left" aria-hidden="true"></i></button>
      <div class="sub-head-title">Notification</div>
      <button class="sub-head-btn" onclick="nav('detector',null)" aria-label="Full analysis"><i class="ti ti-chart-dots" aria-hidden="true"></i></button>
    </div>
    <div id="notif-list"></div>
  </div>
</div>
```

- [ ] **Step 2: JS** — add after `renderDetector` (or near the alert badge code):

```js
var ALERT_SEEN_KEY = 'sw_alert_seen';
var NOTIF_ICO = { critical: 'ico-red', warning: 'ico-orange', info: 'ico-blue', positive: 'ico-green' };

function alertKey(a) { return a.type + ':' + (a.cat || ''); }

/** First time each alert was seen on this device (alerts themselves carry no date). */
function alertSeenDates(alerts) {
  var seen = {};
  try { seen = JSON.parse(localStorage.getItem(ALERT_SEEN_KEY) || '{}'); } catch (e) {}
  var now = Date.now(), changed = false;
  alerts.forEach(function (a) { var k = alertKey(a); if (!seen[k]) { seen[k] = now; changed = true; } });
  if (changed) { try { localStorage.setItem(ALERT_SEEN_KEY, JSON.stringify(seen)); } catch (e) {} }
  return seen;
}

function notifGroupLabel(ts) {
  var today = new Date(); today.setHours(0, 0, 0, 0);
  var day = new Date(ts); day.setHours(0, 0, 0, 0);
  var diff = Math.round((today - day) / 86400000);
  if (diff <= 0) return t('Today');
  if (diff === 1) return t('Yesterday');
  return new Date(ts).toLocaleDateString(appLocale(), { day: 'numeric', month: 'long', year: 'numeric' });
}

function renderNotifications() {
  var alerts = (cachedAlerts && cachedAlerts.length) ? cachedAlerts : analyzeSpending();
  var list = document.getElementById('notif-list');
  if (!alerts.length) {
    list.innerHTML = '<div class="set-list" style="padding:28px 16px;text-align:center">'
      + '<div style="font-size:28px">✅</div>'
      + '<div style="font-weight:700;margin-top:6px">' + t('All clear!') + '</div>'
      + '<div style="color:var(--text2);font-size:12.5px;margin-top:4px">' + t('Your spending looks healthy. No alerts right now — keep it up!') + '</div></div>';
    return;
  }
  var seen = alertSeenDates(alerts);
  var sorted = alerts.slice().sort(function (a, b) { return seen[alertKey(b)] - seen[alertKey(a)]; });
  var html = '', last = null;
  sorted.forEach(function (a) {
    var label = notifGroupLabel(seen[alertKey(a)]);
    if (label !== last) {
      if (last !== null) html += '</div>';
      html += '<div class="group-title">' + label + '</div><div class="set-list">';
      last = label;
    }
    html += '<div class="notif-row"><span class="set-ico ' + (NOTIF_ICO[a.sev] || 'ico-blue') + '">' + a.icon + '</span>'
      + '<div style="min-width:0"><div class="nr-title">' + a.title + '</div><div class="nr-desc">' + a.desc + '</div></div></div>';
  });
  list.innerHTML = html + '</div>';
}
```
In `nav()` add `if (id==='notifications') renderNotifications();`.

- [ ] **Step 3: Replace the notification panel**
  - Change the bell's `onclick="toggleNotifPanel()"` to `onclick="nav('notifications',null)"`.
  - Delete the `<div id="notif-panel" …>…</div>` block and `<div id="notif-backdrop" …></div>`.
  - Delete `toggleNotifPanel`, `closeNotifPanel`, `markAllRead`, `renderNotifPanel`, and the `keydown` listener that calls `closeNotifPanel`.
  - In `runDetector()` replace the "If the panel is currently open" lines with
    ```js
    if (document.getElementById('p-notifications').classList.contains('active')) renderNotifications();
    ```
  - First line of `syncAlertBadges(count)`: `if (USER_PROFILE.notifications === false) count = 0;`
  - `grep -n "NotifPanel\|markAllRead\|notif-panel\|notif-backdrop\|mob-nb-alerts" public/index.html` → only harmless CSS rules may remain; delete them too.
  - There are no alert toasts today (`toast(` is never called from the detector), so switching Notifications off only needs the badge change.

- [ ] **Step 4: Check in the browser**: with demo data that triggers alerts (add a few large expenses), the bell shows a count; tapping it opens Notifications grouped under "Today"; in the console set `localStorage.setItem('sw_alert_seen', JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(localStorage.sw_alert_seen)).map(([k]) => [k, Date.now() - 86400000]))))` and reopen → grouped under "Yesterday". Switch Notifications off in Profile → badge disappears; the page still lists alerts.

- [ ] **Step 5: Commit**

```bash
git add public/index.html
git commit -m "Replace alert panel with a Notifications page grouped by day

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Security & Password page

**Files:**
- Modify: `public/index.html`

**Interfaces:**
- Consumes: `POST /api/auth/password` (Task 1), `api`, `cloudSignedIn`, `agSaveLocalAccount(name, email, pw)`, `agSetLoading(id, on, label)` (existing).
- Produces: `renderSecurity`, `changePassword`, page `p-security`.

- [ ] **Step 1: Markup** — after `p-notifications`:

```html
<!-- ══════════════════ SECURITY & PASSWORD ══════════════════ -->
<div id="p-security" class="page">
  <div class="form-narrow">
    <div class="sub-head">
      <button class="sub-head-btn" onclick="nav('profile',null)" aria-label="Back"><i class="ti ti-arrow-left" aria-hidden="true"></i></button>
      <div class="sub-head-title">Security &amp; Password</div><span style="width:40px"></span>
    </div>
    <div class="card">
      <div class="card-title" style="margin-bottom:14px">Change Password</div>
      <div class="form-group" style="margin-bottom:12px"><label class="f-label" for="sec-current">Current password</label><input class="f-input" id="sec-current" type="password" autocomplete="current-password"></div>
      <div class="form-group" style="margin-bottom:12px"><label class="f-label" for="sec-new">New password</label><input class="f-input" id="sec-new" type="password" autocomplete="new-password" placeholder="At least 6 characters"></div>
      <div class="form-group" style="margin-bottom:16px"><label class="f-label" for="sec-confirm">Confirm new password</label><input class="f-input" id="sec-confirm" type="password" autocomplete="new-password"></div>
      <div class="ag-error" id="sec-error"></div>
      <div class="ag-success" id="sec-success"></div>
      <button class="btn-primary" id="sec-btn" style="width:100%" onclick="changePassword()">Update password</button>
    </div>
  </div>
</div>
```

- [ ] **Step 2: JS**

```js
function renderSecurity() {
  ['sec-current', 'sec-new', 'sec-confirm'].forEach(function (id) { document.getElementById(id).value = ''; });
  document.getElementById('sec-error').style.display = 'none';
  document.getElementById('sec-success').style.display = 'none';
}

async function changePassword() {
  var cur = document.getElementById('sec-current').value;
  var pw  = document.getElementById('sec-new').value;
  var pw2 = document.getElementById('sec-confirm').value;
  var err = document.getElementById('sec-error'), ok = document.getElementById('sec-success');
  err.style.display = 'none'; ok.style.display = 'none';
  function fail(msg) { err.textContent = msg; err.style.display = ''; }
  if (!cloudSignedIn() || !USER_PROFILE.accountEmail) { fail(t('Log in with an account to change your password.')); return; }
  if (pw.length < 6) { fail(t('Password must be at least 6 characters.')); return; }
  if (pw !== pw2) { fail(t('Passwords do not match.')); return; }
  agSetLoading('sec-btn', true);
  try {
    await api('POST', '/auth/password', { current_password: cur, new_password: pw });
    await agSaveLocalAccount(USER_PROFILE.name, USER_PROFILE.accountEmail, pw);   // offline login uses the new password
    renderSecurity();
    ok.textContent = t('Password updated. Your other devices have been signed out.');
    ok.style.display = '';
  } catch (e) {
    fail(e.status === 403 ? t('Current password is wrong.')
       : e.status ? e.message
       : t('No internet connection. Try again when you are online.'));
  } finally {
    agSetLoading('sec-btn', false, t('Update password'));
  }
}
```
In `nav()` add `if (id==='security') renderSecurity();`.

- [ ] **Step 3: Check in the browser** (local server, signed-in test account): wrong current password → "Current password is wrong." and you stay signed in; mismatch → "Passwords do not match."; success message shows; Logout, then log in with the new password works and the old one fails.

- [ ] **Step 4: Commit**

```bash
git add public/index.html
git commit -m "Add Security & Password page for changing the account password

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Language page

**Files:**
- Modify: `public/index.html`

**Interfaces:**
- Consumes: `I18N_LANGS`, `currentLang`, `applyLanguage` (Task 2).
- Produces: `renderLanguage`, page `p-language`.

- [ ] **Step 1: Markup** — after `p-security`:

```html
<!-- ══════════════════ LANGUAGE ══════════════════ -->
<div id="p-language" class="page">
  <div class="form-narrow">
    <div class="sub-head">
      <button class="sub-head-btn" onclick="nav('profile',null)" aria-label="Back"><i class="ti ti-arrow-left" aria-hidden="true"></i></button>
      <div class="sub-head-title">Language</div><span style="width:40px"></span>
    </div>
    <div class="set-list" id="lang-list"></div>
  </div>
</div>
```

- [ ] **Step 2: JS**

```js
function renderLanguage() {
  document.getElementById('lang-list').innerHTML = Object.keys(I18N_LANGS).map(function (code) {
    var check = code === currentLang()
      ? '<i class="ti ti-check" aria-hidden="true" style="margin-left:auto;color:var(--green);font-size:18px"></i>' : '';
    return '<button class="set-row" onclick="applyLanguage(\'' + code + '\')">'
      + '<span class="set-ico ' + (code === 'fr' ? 'ico-blue' : 'ico-red') + '">' + code.toUpperCase() + '</span>'
      + I18N_LANGS[code] + check + '</button>';
  }).join('');
}
```
In `nav()` add `if (id==='language') renderLanguage();`.

- [ ] **Step 3: Check in the browser**: Profile → Language → Français: the check moves, titles already in the dictionary turn French ("Tableau de bord" on the dashboard), the choice survives reload, and Profile shows "Français". Switching back restores English.

- [ ] **Step 4: Commit**

```bash
git add public/index.html
git commit -m "Add Language page (English / Français)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: Dashboard quick actions, amount hero, Expenses search and tabs

**Files:**
- Modify: `public/index.html`

**Interfaces:**
- Consumes: `openReceiptScanner()`, `openMomoParser()`, `renderExpenses(list)`, `catOf(id)`, `unescHtml` (Task 7).
- Produces: `quickAddType`, `setExpType`, `applyExpFilters`.

- [ ] **Step 1: Quick actions** — right after the closing `</div>` of `<div class="summary-strip">` on the dashboard:

```html
<div class="quick-row">
  <button class="quick-btn primary" onclick="quickAddType('out')"><i class="ti ti-minus" aria-hidden="true"></i>Add expense</button>
  <button class="quick-btn" onclick="quickAddType('in')"><i class="ti ti-plus" aria-hidden="true"></i>Add income</button>
  <button class="quick-btn" onclick="nav('add',null);openReceiptScanner()"><i class="ti ti-scan" aria-hidden="true"></i>Scan receipt</button>
  <button class="quick-btn" onclick="nav('add',null);openMomoParser()"><i class="ti ti-device-mobile-message" aria-hidden="true"></i>MoMo SMS</button>
</div>
```
JS:
```js
function quickAddType(type) {
  nav('add', null);
  var sel = document.getElementById('f-type');
  sel.value = type;
  sel.dispatchEvent(new Event('change'));
  document.getElementById('f-amount').focus();
}
```

- [ ] **Step 2: Amount hero** — on the Add page, delete the grid cell `<div><label class="f-label">Amount *</label><div class="f-input-prefix"><span>$</span><input … id="f-amount" …></div></div>` and insert right after the add card's `</div>` that closes `card-head`:

```html
<div class="amount-hero">
  <div class="amount-hero-label">Amount *</div>
  <div class="amount-hero-row">
    <span class="amount-hero-cur" id="f-amount-cur">FCFA</span>
    <input class="f-input" id="f-amount" type="number" inputmode="decimal" min="0" step="0.01" placeholder="0">
  </div>
</div>
```
In `nav()` add `if (id==='add') document.getElementById('f-amount-cur').textContent = USER_PROFILE.currency || 'FCFA';`.
Then `grep -n "f-input-prefix" public/index.html`: delete any JS that updated the old `$` span.

- [ ] **Step 3: Expenses search and tabs** — in `p-expenses`, insert before `<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px">`:

```html
<div class="search-pill"><i class="ti ti-search" aria-hidden="true"></i><input id="exp-search" type="search" placeholder="Search transactions" oninput="applyExpFilters()"></div>
<div class="seg" id="exp-type-seg">
  <button class="active" onclick="setExpType('all',this)">All</button>
  <button onclick="setExpType('out',this)">Expenses</button>
  <button onclick="setExpType('in',this)">Income</button>
</div>
```
Replace `function filterExp(cat, btn) { … }` with:

```js
var _expCat = 'all', _expType = 'all';

function filterExp(cat, btn) {
  document.querySelectorAll('#filter-bar button').forEach(b => { b.className = 'chip chip-muted'; });
  btn.className = cat === '__recurring' ? 'chip chip-purple' : 'chip chip-green';
  _expCat = cat;
  applyExpFilters();
}

function setExpType(type, btn) {
  _expType = type;
  document.querySelectorAll('#exp-type-seg button').forEach(function (b) { b.classList.toggle('active', b === btn); });
  applyExpFilters();
}

function applyExpFilters() {
  var q = ((document.getElementById('exp-search') || {}).value || '').trim().toLowerCase();
  renderExpenses(expenses.filter(function (e) {
    if (_expType !== 'all' && e.type !== _expType) return false;
    if (_expCat === '__recurring' && !e.recur) return false;
    if (_expCat !== 'all' && _expCat !== '__recurring' && e.cat !== _expCat) return false;
    if (q) {
      var hay = (unescHtml(e.name) + ' ' + unescHtml(e.note) + ' ' + unescHtml(catOf(e.cat).label)).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  }));
}
```
In `nav()` change `if (id==='expenses') renderExpenses(expenses);` to `if (id==='expenses') applyExpFilters();`. Leave the other `renderExpenses(expenses)` calls (after delete/sync) as they are.

- [ ] **Step 4: Check in the browser** (375×812): dashboard cards swipe sideways; the four quick buttons work (Add income preselects "in"); Add page shows a large amount with the profile currency; Expenses search narrows by name, note or category; the tabs and category chips combine.

- [ ] **Step 5: Commit**

```bash
git add public/index.html
git commit -m "Add dashboard quick actions, big amount entry, and expense search with type tabs

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: French translation of every screen

**Files:**
- Modify: `public/index.html` (wrap script strings in `t()`, dates, labels)
- Modify: `public/i18n.js` (dictionary)
- Create: `tools/i18n_extract.py`, `tools/i18n_audit.js`

**Interfaces:**
- Consumes: `t`, `appLocale`, `applyLanguage`, `DEFAULT_CATS`, `QA_DEFAULTS`, `catOf`.
- Produces: `catLabel(id)`; a complete `I18N.fr`.

- [ ] **Step 1: Create `tools/i18n_extract.py`** (lists English strings that still lack a French entry):

```python
"""List English UI strings in public/index.html that have no entry in I18N.fr (public/i18n.js).

Run from the repo root: .venv/Scripts/python tools/i18n_extract.py > missing.json
"""
import html, json, pathlib, re, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = (ROOT / "public/index.html").read_text(encoding="utf-8")
ALLOW = {"SpendWise", "MTN MoMo", "Orange Money", "Mobile Money", "FCFA", "XAF", "USD", "EUR",
         "GBP", "NGN", "GHS", "KES", "English", "Français"}

def has_words(s):
    return re.search(r"[A-Za-z]{2}", s) is not None

found = set()
body = re.sub(r"<(script|style)[^>]*>.*?</\1>", "", SRC, flags=re.S)
for txt in re.findall(r">([^<>]+)<", body):
    s = html.unescape(txt).strip()
    if has_words(s):
        found.add(s)
for s in re.findall(r'(?:placeholder|title|aria-label)="([^"]+)"', body):
    s = html.unescape(s).strip()
    if has_words(s):
        found.add(s)
for quote, s in re.findall(r"""\bt\(\s*(['"])((?:\\.|(?!\1).)*)\1""", SRC):
    found.add(s.replace("\\'", "'").replace('\\"', '"'))

keys = json.loads(subprocess.check_output([
    "node", "-e",
    "const vm=require('vm'),fs=require('fs');const c={WeakMap};vm.createContext(c);"
    "vm.runInContext(fs.readFileSync(process.argv[1],'utf8'),c);"
    "process.stdout.write(JSON.stringify(Object.keys(c.I18N.fr)))",
    str(ROOT / "public/i18n.js")]))
missing = sorted(found - set(keys) - ALLOW)
json.dump(missing, sys.stdout, ensure_ascii=False, indent=1)
print(f"\n{len(missing)} missing", file=sys.stderr)
```

- [ ] **Step 2: Wrap script-built text in `t()`** — in every function that builds visible text (`renderDashboard`, `renderExpenses`, `renderCategories`, `renderBudgets`, `renderInsights`, `analyzeSpending`, `renderDetector`, `miniAlertCard`, `renderPlanner` and its helpers, `renderStory` and its helpers, `computeMonthGrade`, quick-add, receipt scanner, MoMo parser, auth gate `agShowError`/`toast` messages, the CLOUD SYNC toasts, onboarding): every English literal shown to the user becomes `t('…')`; template literals with values become placeholders. Examples:

```js
// before
title:`Overall spending up ${Math.round(chg)}% this week`,
toast('Transaction saved ✓');
desc:`You spent ${money(thisWeekTotal)} this week vs ${money(lastWeekTotal)} last week.`
// after
title: t('Overall spending up {n}% this week', { n: Math.round(chg) }),
toast(t('Transaction saved ✓'));
desc: t('You spent {now} this week vs {before} last week.', { now: money(thisWeekTotal), before: money(lastWeekTotal) })
```
Do not wrap: user data, `money()` output, CSS, ids, keys, log messages (`console.*`).

- [ ] **Step 3: Dates and weekday names**
  - `toLocaleDateString(\`en\`` → `toLocaleDateString(appLocale()` (4 places).
  - `toLocaleString('default',` → `toLocaleString(appLocale(),` (2 places).
  - bare `toLocaleDateString()` → `toLocaleDateString(appLocale())`.
  - Each weekday array literal (`['Mon','Tue',…]`, `['Sun','Mon',…]`): append `.map(function (d) { return t(d); })` at the place it is used for display. If the array is a top-level constant, apply the `.map` where it is read, not where it is defined, so a language switch takes effect.

- [ ] **Step 4: Built-in labels** — after `const DEFAULT_CATS = {…};` add:

```js
/** Category label for display: translated only while it is still the built-in default. */
function catLabel(id) {
  var c = catOf(id), d = DEFAULT_CATS[id];
  return (d && c.label === d.label) ? t(c.label) : c.label;
}
```
Replace display uses of `catOf(X).label` and `categories[k].label` in render code with `catLabel(X)` / `catLabel(k)` (keep the raw label where it is saved or edited). For quick-add buttons, display `t(item.label)` only when the item still equals its `QA_DEFAULTS` entry (compare `name` and `label`).

- [ ] **Step 5: Fill the dictionary**

Run: `.venv/Scripts/python tools/i18n_extract.py > <scratchpad>/missing.json`
Add every string to `I18N.fr` in `public/i18n.js`, grouped by screen with a comment per group. Style rules: Cameroonian/standard French, "vous" form, sentence case like the English, keep emoji and punctuation, keep `{placeholders}` exactly, keep brand/product names (SpendWise, MTN MoMo, Orange Money, Mobile Money). Common terms: Dashboard → Tableau de bord, Expenses → Dépenses, Income → Revenus, Budget → Budget, Balance → Solde, Transactions → Transactions, Categories → Catégories, Insights → Analyses, Saving Plan → Plan d'épargne, Monthly Story → Bilan du mois, Alerts → Alertes, Profile → Profil, Settings → Paramètres, Logout → Se déconnecter, Get Started → Commencer, Save changes → Enregistrer, Today → Aujourd'hui, Yesterday → Hier.
Repeat until the script prints `0 missing`, then run `node --test` (placeholder check must pass).

- [ ] **Step 6: Create `tools/i18n_audit.js`** (browser check for text that stays English):

```js
/* Paste into the browser console with the app open (signed in, some data present).
 * Visits every page in English and in French and lists visible text that did not change.
 * Ignore your own expense names/notes in the output; everything else needs a t() or a dictionary entry. */
(function i18nAudit() {
  var pages = ['dashboard', 'expenses', 'add', 'categories', 'budgets', 'insights', 'detector', 'planner', 'story',
               'profile', 'edit-profile', 'notifications', 'security', 'language'];
  var allow = /^(SpendWise|MTN MoMo|Orange Money|Mobile Money|English|Français|FCFA|XAF|USD|EUR|GBP|NGN|GHS|KES|[^A-Za-z]*|.*\d.*)$/;
  function texts() {
    var out = [], w = document.createTreeWalker(document.querySelector('.page.active'), NodeFilter.SHOW_TEXT), n;
    while ((n = w.nextNode())) {
      var s = n.nodeValue.trim();
      if (s && n.parentElement && n.parentElement.offsetParent !== null) out.push(s);
    }
    return out;
  }
  var report = {};
  pages.forEach(function (p) {
    applyLanguage('en'); nav(p, null); var en = texts();
    applyLanguage('fr'); nav(p, null); var fr = new Set(texts());
    var same = en.filter(function (s) { return fr.has(s) && !allow.test(s); });
    if (same.length) report[p] = Array.from(new Set(same));
  });
  console.log(JSON.stringify(report, null, 1));
  return report;
})();
```
Run it on the local server; fix every reported string that is app text (add `t()` and/or a dictionary entry); re-run until only user data remains. Then also open the welcome, login and sign-up screens in French and read them.

- [ ] **Step 7: Run all checks**

```bash
node --test
.venv/Scripts/python -m pytest -q
.venv/Scripts/python tools/i18n_extract.py > /dev/null   # stderr: 0 missing
```

- [ ] **Step 8: Commit**

```bash
git add public/index.html public/i18n.js tools/i18n_extract.py tools/i18n_audit.js
git commit -m "Translate every screen into French

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 13: Full check, preview deploy, end-to-end on Neon

**Files:**
- Modify: `README.md` (features + language note)

- [ ] **Step 1: Local checks**
  - `node --test` and `.venv/Scripts/python -m pytest -q` pass.
  - Inline script syntax: extract each inline `<script>` from `public/index.html` and run `node --check` on it (0 errors).
  - `grep -c -i -E "8B5CF6|139,92,246|Sora|JetBrains|Jane Doe|color:var\(--accent\)" public/index.html` → 0.

- [ ] **Step 2: Browser matrix on the local server** — for 375×812 and 1280×800, light and dark, English and French: Welcome → Sign up → add expense (amount hero) → add income via quick action → Expenses search/tabs → Notifications → Edit Profile with photo → Language switch → Security change password → Logout → Login with new password → Guest mode. Screenshot each new screen once per theme. No console errors; no horizontal scrolling at 375px; no white text on yellow (Task 4 console check returns `[]`).

- [ ] **Step 3: README** — under "How it runs" add a "Features" list (accounts and sync, notifications, profile with photo, password change, English/French) and under "Local development" add `node --test` for the translation tests. Commit:

```bash
git add README.md
git commit -m "Document redesign features and translation tests

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 4: Push and preview**

```bash
git push -u origin feat/redesign
```
Wait for the Vercel preview of `feat/redesign` to be READY (Vercel MCP `list_deployments` with `branch: feat/redesign`), get a share link (`get_access_to_vercel_url`), and repeat the Step 2 flow on it against Neon with a fresh `preview-redesign-<timestamp>@example.com` account. Check `get_runtime_logs` for the deployment: no errors.

- [ ] **Step 5: Report to the owner** with the preview link, screenshots, what was checked, and anything not checked. Ask for the go-live OK.

---

### Task 14: Go live (only after the owner's explicit OK)

- [ ] **Step 1: Fast-forward `main`**

```bash
git fetch origin
git merge-base --is-ancestor origin/main feat/redesign && echo "fast-forward OK"
git push origin feat/redesign:main
```
Expected: `fast-forward OK`, then the push succeeds (no force push).

- [ ] **Step 2: Watch production** — Vercel production deployment for the new `main` commit reaches READY; open https://spendwise-29.vercel.app, sign in with the test account, add and delete an expense, switch language, and check `get_runtime_logs` (production) for errors.

- [ ] **Step 3: If anything is wrong** — roll back with Vercel (dashboard "Instant Rollback", or MCP `request_rollback` to the previous production deployment), then investigate on the branch.

- [ ] **Step 4: Tell the owner** it is live, and list the clean-up option for test accounts (SQL in the Neon console: delete rows where email LIKE `preview-%@example.com` from `expenses`, `prefs`, then `users`).
