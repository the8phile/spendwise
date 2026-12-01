"""List English UI strings in public/index.html that have no entry in I18N.fr (public/i18n.js).

Run from the repo root: .venv/Scripts/python tools/i18n_extract.py > missing.json
"""
import html, json, pathlib, re, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = (ROOT / "public/index.html").read_text(encoding="utf-8")
# Screens kept in their own file: only their t() calls count (wrapped so the markup passes skip them).
for name in ("chipsme-ui.js", "money-ui.js", "commands-ui.js", "sheets-ui.js", "notify-ui.js", "box-ui.js"):
    SRC += "<script>" + (ROOT / "public" / name).read_text(encoding="utf-8") + "</script>"
ALLOW = {"SpendWise", "MTN MoMo", "Orange Money", "Mobile Money", "FCFA", "XAF", "USD", "EUR",
         "GBP", "NGN", "GHS", "KES", "English", "Français", "ChipsMe", "Google Sheets"}

def has_words(s):
    return re.search(r"[A-Za-z]{2}", s) is not None

found = set()
body = re.sub(r"<(script|style)[^>]*>.*?</\1>", "", SRC, flags=re.S)
for txt in re.findall(r">([^<>]+)<", body):
    s = html.unescape(txt).strip()
    if has_words(s):
        found.add(s)
for s in re.findall(r'(?:placeholder|title|aria-label|label)="([^"]+)"', body):
    s = html.unescape(s).strip()
    if has_words(s):
        found.add(s)
calls = [s for _, s in re.findall(r"""\bt\(\s*(['"])((?:\\.|(?!\1).)*)\1""", SRC)]
# both branches of t(n === 1 ? 'a' : 'b'); conditions containing quotes, commas or ")" are not matched
for m in re.findall(r"""\bt\(\s*[^'",?)]*\?\s*(['"])((?:\\.|(?!\1).)*)\1\s*:\s*(['"])((?:\\.|(?!\3).)*)\3""", SRC):
    calls += [m[1], m[3]]
for s in calls:
    found.add(s.replace("\\'", "'").replace('\\"', '"'))

keys = json.loads(subprocess.check_output([
    "node", "-e",
    "const vm=require('vm'),fs=require('fs');const c={WeakMap};vm.createContext(c);"
    "vm.runInContext(fs.readFileSync(process.argv[1],'utf8'),c);"
    "process.stdout.write(JSON.stringify(Object.keys(c.I18N.fr)))",
    str(ROOT / "public/i18n.js")]))
missing = sorted(found - set(keys) - ALLOW)
sys.stdout.reconfigure(encoding="utf-8")  # Windows consoles default to cp1252
json.dump(missing, sys.stdout, ensure_ascii=False, indent=1)
print(f"\n{len(missing)} missing", file=sys.stderr)
