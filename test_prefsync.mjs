// Run with: node --test test_prefsync.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('./public/index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const syncSrc = [...html.matchAll(/<script>\n([\s\S]*?)<\/script>/g)]
  .map(m => m[1]).find(s => s.includes('function cloudQueuePrefs'));
// The real save paths, so the test also covers how they call into the sync block.
const appSrc = ['save', 'saveProfile', 'saveQuickAddItems', 'loadQuickAddItems', 'loadUserData', 'switchToUserAccount']
  .map(name => html.match(new RegExp(`\\nfunction ${name}\\([\\s\\S]*?\\n\\}`))[0]).join('\n');

const EMAIL = 'Ana@Example.com';
const DIRTY = 'sw_prefs_dirty_ana@example.com';
const DEFAULTS = { food: { label: 'Food', budget: 100 } };
const QA = [{ label: 'Coffee' }];
const clone = v => JSON.parse(JSON.stringify(v));

/** One browser tab. `store` (localStorage) and `cloud` outlive it, like a reload or another device. */
function device({ store = new Map(), cloud = {}, email = EMAIL, online = true } = {}) {
  const puts = [];
  const timers = [];
  const ctx = vm.createContext({
    console: { log() {}, warn() {} },
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k),
    },
    setTimeout: fn => timers.push(fn),
    clearTimeout: id => { if (id) timers[id - 1] = null; },
    t: s => s, toast() {}, agIsFileProtocol: () => false,
    escHtml: s => s, unescHtml: s => s,
    lang: 'en',
    DEFAULT_CATS: DEFAULTS, QA_DEFAULTS: QA, expenses: [],
    getUserExpKey: () => 'exp_' + ctx.USER_PROFILE.accountEmail,
    getUserCatKey: () => 'cat_' + ctx.USER_PROFILE.accountEmail,
  });
  ctx.setLanguage = l => { ctx.lang = l; };
  ctx.currentLang = () => ctx.lang;
  const saved = store.get('sw_profile');
  ctx.USER_PROFILE = saved ? JSON.parse(saved) : { name: 'Ana', currency: 'FCFA', accountEmail: email };
  ctx.categories = JSON.parse(store.get('cat_' + ctx.USER_PROFILE.accountEmail) || JSON.stringify(DEFAULTS));
  vm.runInContext(syncSrc + appSrc, ctx);
  const net = { online, onPut: null };
  ctx.api = async (method, path, body) => {
    if (!net.online) throw new Error('offline');
    if (method === 'GET') return path === '/prefs' ? clone(cloud) : [];
    if (path.startsWith('/prefs/')) {
      const key = path.slice('/prefs/'.length);
      const sent = clone(body);
      if (net.onPut) await net.onPut(key);
      cloud[key] = sent; puts.push(key);
    }
    return {};
  };
  if (online) store.set('sw_api_token', 'tok'); else store.delete('sw_api_token');
  return {
    ctx, store, cloud, puts, net,
    sync: () => ctx.cloudSync(),
    flush: async () => {
      for (const fn of timers.splice(0)) if (fn) fn();
      await new Promise(setImmediate);   // let the pushes they started finish
    },
    cats: () => clone(ctx.categories),
    dirty: () => Object.keys(JSON.parse(store.get(DIRTY) || '{}')),
  };
}

const cloudCopy = () => ({
  categories: { food: { label: 'Food', budget: 500 } },
  profile: { name: 'Ana Cloud', currency: 'EUR', photo: 'pic', language: 'en', notifications: true },
  quick_add: [{ label: 'Cloud' }],
});

/** A device that has already synced once with a populated cloud. */
async function synced() {
  const d = device({ cloud: cloudCopy() });
  assert.equal(await d.sync(), true);
  await d.flush();
  return d;
}

test('a sync never marks what it pulled as dirty', async () => {
  const d = await synced();
  assert.deepEqual(d.dirty(), []);
  assert.deepEqual(d.puts, []);
  assert.equal(d.cats().food.budget, 500);
  assert.equal(d.ctx.USER_PROFILE.name, 'Ana Cloud');
});

for (const token of [true, false]) {
  test(`offline budget edit (token ${token ? 'kept' : 'missing'}) survives reload and sync, and is PUT`, async () => {
    const first = await synced();
    first.net.online = false;
    if (!token) first.store.delete('sw_api_token');
    first.ctx.categories.food.budget = 900;
    first.ctx.save();
    await first.flush();
    assert.deepEqual(first.dirty(), ['categories']);

    const d = device({ store: first.store, cloud: first.cloud });
    assert.equal(await d.sync(), true);
    assert.equal(d.cats().food.budget, 900);
    assert.equal(d.cloud.categories.food.budget, 900);
    assert.deepEqual(d.puts, ['categories']);
    assert.deepEqual(d.dirty(), []);
  });
}

test('a key without local changes takes the cloud copy', async () => {
  const d = await synced();
  d.net.online = false;
  d.ctx.categories.food.budget = 900;
  d.ctx.save();
  d.cloud.profile.currency = 'GBP';
  d.cloud.quick_add = [{ label: 'Other device' }];
  d.net.online = true;
  await d.sync();
  assert.equal(d.ctx.USER_PROFILE.currency, 'GBP');
  assert.deepEqual(clone(d.ctx.loadQuickAddItems()), [{ label: 'Other device' }]);
  assert.equal(d.cloud.categories.food.budget, 900);
});

test('saving an expense does not mark unchanged categories', async () => {
  const d = await synced();
  d.ctx.expenses = [{ id: 1 }];
  d.ctx.save();
  assert.deepEqual(d.dirty(), []);
});

test('first sync of a device keeps local-only categories, cloud wins on shared ids', async () => {
  const store = new Map([['cat_' + EMAIL, JSON.stringify({ ...DEFAULTS, pets: { label: 'Pets', budget: 7 } })]]);
  const d = device({ store, cloud: cloudCopy() });
  await d.sync();
  assert.equal(d.cats().food.budget, 500);
  assert.equal(d.cats().pets.budget, 7);
  assert.deepEqual(d.cloud.categories, d.cats());
  assert.deepEqual(d.puts, ['categories']);
  assert.equal(d.ctx.USER_PROFILE.currency, 'EUR');
  assert.deepEqual(d.dirty(), []);
});

test('a merged result whose upload fails is retried on the next sync', async () => {
  const store = new Map([['cat_' + EMAIL, JSON.stringify({ pets: { label: 'Pets' } })]]);
  const d = device({ store, cloud: cloudCopy() });
  d.net.onPut = () => { throw new Error('offline'); };
  await d.sync();
  assert.deepEqual(d.dirty(), ['categories']);
  d.net.onPut = null;
  await d.sync();
  assert.ok(d.cloud.categories.pets && d.cloud.categories.food);
  assert.deepEqual(d.dirty(), []);
});

test('the debounced push cannot overwrite the cloud before the first pull', async () => {
  const d = device({ cloud: cloudCopy() });
  d.ctx.save(); d.ctx.saveProfile();
  await d.flush();
  assert.deepEqual(d.puts, []);
});

test('a brand-new account uploads local prefs', async () => {
  const d = device();
  await d.sync();
  assert.deepEqual(Object.keys(d.cloud).sort(), ['categories', 'profile', 'quick_add']);
  assert.deepEqual(d.dirty(), []);
});

test('an edit made while its PUT is in flight stays dirty', async () => {
  const d = await synced();
  d.ctx.categories.food.budget = 1;
  d.ctx.save();
  d.net.onPut = () => { d.net.onPut = null; d.ctx.categories.food.budget = 2; d.ctx.save(); };
  await d.flush();
  assert.equal(d.cloud.categories.food.budget, 1);
  assert.deepEqual(d.dirty(), ['categories']);
  await d.flush();                                    // the second debounced push
  assert.equal(d.cloud.categories.food.budget, 2);
  assert.deepEqual(d.dirty(), []);
});

test('guests are never marked dirty', async () => {
  const d = device({ email: '', online: false });
  d.ctx.categories.food.budget = 1;
  d.ctx.save(); d.ctx.saveProfile(); d.ctx.saveQuickAddItems([]);
  assert.deepEqual([...d.store.keys()].filter(k => k.startsWith('sw_prefs_')), []);
});

/** What doLogout() does to local state. */
function logout(d) {
  d.store.delete('sw_api_token');
  d.ctx.switchToUserAccount('');
  d.ctx.USER_PROFILE.name = ''; d.ctx.USER_PROFILE.photo = '';
  d.ctx.saveProfile();
}

test('logging out and back in never pushes guest values over the account', async () => {
  const d = await synced();
  logout(d);
  d.ctx.USER_PROFILE.currency = 'NGN'; d.ctx.saveProfile();
  d.ctx.saveQuickAddItems([{ label: 'Guest' }]);
  d.ctx.switchToUserAccount(EMAIL, 'Signup name');
  d.ctx.saveProfile();
  d.ctx.save();
  assert.deepEqual(d.dirty(), []);
  d.store.set('sw_api_token', 'tok');
  await d.sync();
  assert.deepEqual(d.puts, []);
  assert.deepEqual(d.cloud, cloudCopy());
});

test('offline profile and quick-add edits survive logout and login', async () => {
  const d = await synced();
  d.net.online = false;
  d.ctx.USER_PROFILE.currency = 'KES'; d.ctx.saveProfile();
  d.ctx.saveQuickAddItems([{ label: 'Mine' }]);
  logout(d);
  d.ctx.saveQuickAddItems([{ label: 'Guest' }]);
  d.ctx.switchToUserAccount(EMAIL, 'Signup name');
  d.ctx.saveProfile();
  d.net.online = true;
  d.store.set('sw_api_token', 'tok');
  await d.sync();
  assert.equal(d.cloud.profile.currency, 'KES');
  assert.equal(d.cloud.profile.photo, 'pic');
  assert.equal(d.cloud.profile.name, 'Ana Cloud');
  assert.deepEqual(d.cloud.quick_add, [{ label: 'Mine' }]);
});
