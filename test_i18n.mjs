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
