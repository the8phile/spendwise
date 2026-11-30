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
 * because a French string is never a dictionary key. Anything inside an
 * element with translate="no" (user-entered text) is never touched. */
function translateDom(root) {
  root = root || document.body;
  var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: function (n) {
      var tag = n.parentNode && n.parentNode.nodeName;
      if (tag === 'SCRIPT' || tag === 'STYLE') return NodeFilter.FILTER_REJECT;
      if (n.parentElement && n.parentElement.closest('[translate="no"]')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  var node;
  while ((node = walker.nextNode())) {
    // {orig, out}: if app code changed the node since we wrote `out`, the current text is the new original
    var rec = _i18nOrig.get(node);
    var orig = (rec && node.nodeValue === rec.out) ? rec.orig : node.nodeValue;
    var key = orig.trim();
    if (!key) continue;
    var out = t(key);
    if (out !== key || rec) {
      var val = orig.replace(key, function () { return out; });
      _i18nOrig.set(node, { orig: orig, out: val });
      node.nodeValue = val;
    }
  }
  root.querySelectorAll('[placeholder],[title],[aria-label]').forEach(function (el) {
    if (el.closest('[translate="no"]')) return;
    I18N_ATTRS.forEach(function (a) {
      if (!el.hasAttribute(a)) return;
      var store = 'i18n' + a.replace(/-/g, '');
      var cur = el.getAttribute(a);
      var known = el.dataset[store] !== undefined;
      var orig = (known && cur === el.dataset[store + 'out']) ? el.dataset[store] : cur;
      var out = t(orig);
      if (out !== orig || known) {
        el.dataset[store] = orig;
        el.dataset[store + 'out'] = out;
        if (out !== cur) el.setAttribute(a, out);
      }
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
