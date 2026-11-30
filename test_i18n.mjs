// Run with: node --test test_i18n.mjs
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

// ---- translateDom against a minimal fake DOM ----
const NF = { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 };
function el(name, attrs = {}, kids = []) {
  const e = { nodeName: name, attrs: { ...attrs }, dataset: {}, children: kids, parentNode: null, parentElement: null };
  kids.forEach((k) => { k.parentNode = e; k.parentElement = e; });
  e.hasAttribute = (a) => a in e.attrs;
  e.getAttribute = (a) => (a in e.attrs ? e.attrs[a] : null);
  e.setAttribute = (a, v) => { e.attrs[a] = String(v); };
  e.closest = (sel) => {
    for (let n = e; n; n = n.parentElement) if (n.attrs && n.attrs.translate === 'no') return n;
    return null;
  };
  const all = () => e.children.flatMap((k) => (k.children ? [k, ...k.querySelectorAll('*')] : []));
  e.querySelectorAll = (sel) => (sel === '*' ? all() : all().filter((n) => ['placeholder', 'title', 'aria-label'].some((a) => a in n.attrs)));
  return e;
}
const txt = (v) => ({ nodeType: 3, nodeValue: v, parentNode: null, parentElement: null });
function loadDom(body) {
  const document = {
    body,
    documentElement: {},
    createTreeWalker(root, _show, filter) {
      const out = [];
      (function walk(n) {
        for (const k of n.children) {
          if (k.children) walk(k);
          else if (filter.acceptNode(k) === NF.FILTER_ACCEPT) out.push(k);
        }
      })(root);
      let i = 0;
      return { nextNode: () => out[i++] || null };
    },
  };
  const ctx = { WeakMap, document, NodeFilter: NF };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL('./public/i18n.js', import.meta.url), 'utf8'), ctx);
  return ctx;
}

test('translateDom: translate, restore English, keep whitespace', () => {
  const n = txt('  Dashboard \n');
  const c = loadDom(el('BODY', {}, [el('DIV', {}, [n])]));
  c.setLanguage('fr'); c.translateDom();
  assert.equal(n.nodeValue, '  Tableau de bord \n');
  c.setLanguage('en'); c.translateDom();
  assert.equal(n.nodeValue, '  Dashboard \n');
});

test('translateDom: translate="no", SCRIPT and STYLE are untouched', () => {
  const a = txt('Dashboard'), b = txt('Dashboard'), s = txt('Dashboard');
  const keep = el('SPAN', { translate: 'no', title: 'Dashboard' }, [a, el('B', { 'aria-label': 'Dashboard' }, [])]);
  const body = el('BODY', {}, [keep, el('SCRIPT', {}, [b]), el('STYLE', {}, [s])]);
  const c = loadDom(body);
  c.setLanguage('fr'); c.translateDom();
  assert.equal(a.nodeValue, 'Dashboard');
  assert.equal(b.nodeValue, 'Dashboard');
  assert.equal(s.nodeValue, 'Dashboard');
  assert.equal(keep.attrs.title, 'Dashboard');
  assert.equal(keep.children[1].attrs['aria-label'], 'Dashboard');
});

test('translateDom: placeholder/title/aria-label round trip', () => {
  const i = el('INPUT', { placeholder: 'Dashboard', title: 'Dashboard', 'aria-label': 'Dashboard' });
  const c = loadDom(el('BODY', {}, [i]));
  c.setLanguage('fr'); c.translateDom();
  for (const a of ['placeholder', 'title', 'aria-label']) assert.equal(i.attrs[a], 'Tableau de bord');
  c.setLanguage('en'); c.translateDom();
  for (const a of ['placeholder', 'title', 'aria-label']) assert.equal(i.attrs[a], 'Dashboard');
});

test('translateDom: text changed by app code is translated as new text, not overwritten', () => {
  const n = txt('Dashboard');
  const c = loadDom(el('BODY', {}, [el('DIV', {}, [n])]));
  c.setLanguage('fr'); c.translateDom();
  n.nodeValue = 'No such string anywhere';
  c.translateDom();
  assert.equal(n.nodeValue, 'No such string anywhere');
  n.nodeValue = 'Dashboard';
  c.translateDom();
  assert.equal(n.nodeValue, 'Tableau de bord');
  n.nodeValue = 'Brand new';
  c.setLanguage('en'); c.translateDom();
  assert.equal(n.nodeValue, 'Brand new');
});

test('translateDom: attribute changed by app code is not overwritten by the stale original', () => {
  const i = el('INPUT', { title: 'Dashboard' });
  const c = loadDom(el('BODY', {}, [i]));
  c.setLanguage('fr'); c.translateDom();
  i.setAttribute('title', 'Fresh English');
  c.setLanguage('en'); c.translateDom();
  assert.equal(i.attrs.title, 'Fresh English');
});
