// Run with: node --test test_prefsync.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('./public/index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const syncSrc = [...html.matchAll(/<script>\n([\s\S]*?)<\/script>/g)]
  .map(m => m[1]).find(s => s.includes('function cloudQueuePrefs'));
// The real save paths, so the test also covers how they call into the sync block.
const appSrc = ['save', 'saveProfile', 'saveQuickAddItems', 'loadQuickAddItems', 'loadUserData', 'switchToUserAccount', 'doLogout']
  .map(name => html.match(new RegExp(`\\n(?:async )?function ${name}\\([\\s\\S]*?\\n\\}`))[0]).join('\n');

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
    confirm: () => true, agShowGate() {}, document: { getElementById: () => ({ style: {} }) },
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
  // hook: runs before a request is answered; rows: the cloud's expenses per token
  const net = { online, onPut: null, hook: null, rows: {} };
  const calls = [];
  const realApi = ctx.api;
  ctx.api = async (method, path, body) => {
    if (!net.online) throw new Error('offline');
    const token = store.get('sw_api_token');
    calls.push(`${token} ${method} ${path}`);
    if (net.hook) await net.hook(method, path, token);
    if (method === 'GET') return path === '/prefs' ? clone(cloud) : clone(net.rows[token] || []);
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
    ctx, store, cloud, puts, net, calls, realApi,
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
  money: { venture_name: 'Cloud shop', savings_name: 'Pot', capital_target: 100, daily_limit: 0 },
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
  assert.deepEqual(Object.keys(d.cloud).sort(), ['categories', 'money', 'profile', 'quick_add']);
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

test('a late PUT after an account switch keeps the newer edit of the old account', async () => {
  const d = await synced();
  d.ctx.categories.food.budget = DEFAULTS.food.budget;
  d.ctx.save();
  d.net.onPut = async () => {
    d.net.onPut = null;
    d.ctx.categories.food.budget = 2; d.ctx.save();
    d.net.online = false;
    await logout(d);
    d.ctx.switchToUserAccount('b@x.com', 'Bea');     // B's categories equal what A sent
  };
  await d.flush();
  assert.deepEqual(d.dirty(), ['categories']);
});

test('guests are never marked dirty', async () => {
  const d = device({ email: '', online: false });
  d.ctx.categories.food.budget = 1;
  d.ctx.save(); d.ctx.saveProfile(); d.ctx.saveQuickAddItems([]);
  assert.deepEqual([...d.store.keys()].filter(k => k.startsWith('sw_prefs_')), []);
});

const logout = d => d.ctx.doLogout();

test('logging out and back in never pushes guest values over the account', async () => {
  const d = await synced();
  await logout(d);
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
  await logout(d);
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

const row = id => ({ offline_id: String(id), name: 'x', amount: 1, date: '2026-01-01', cat: 'food', type: 'out', deleted: false });

for (const held of ['DELETE /expenses/9', 'PUT /expenses', 'GET /expenses', 'GET /prefs']) {
  test(`switching account while "${held}" is in flight leaks nothing into the next one`, async () => {
    const d = await synced();
    d.ctx.expenses = [{ id: 1 }];
    d.ctx.save();
    if (held.startsWith('DELETE')) d.store.set('sw_pending_deletes', '["9"]');
    d.net.rows = { tok: [row(111)], tokB: [row(222)] };
    let release, reached;
    const arrived = new Promise(r => { reached = r; });
    d.net.hook = (method, path, token) => {
      if (token !== 'tok' || `${method} ${path}` !== held) return;
      reached();
      return new Promise(r => { release = r; });
    };
    const slow = d.sync();
    await arrived;

    await logout(d);
    d.ctx.switchToUserAccount('b@x.com', 'Bea');
    d.store.set('sw_api_token', 'tokB');
    const own = d.sync();
    assert.notEqual(own, slow, 'B was handed the sync of A');
    assert.equal(await own, true);

    const before = d.calls.length;
    release();
    assert.equal(await slow, false);
    assert.deepEqual(d.calls.slice(before), []);
    assert.deepEqual(clone(d.ctx.expenses).map(e => e.id), [222]);
    assert.deepEqual(JSON.parse(d.store.get('exp_b@x.com')).map(e => e.id), [222]);
  });
}

test('a late 401 for a previous session does not clear the new token', async () => {
  const d = device();
  let answer;
  d.ctx.fetch = () => new Promise(r => { answer = r; });
  const late = d.realApi('GET', '/expenses');
  d.store.set('sw_api_token', 'tokB');
  answer({ status: 401, ok: false, json: async () => ({}) });
  await assert.rejects(late);
  assert.equal(d.store.get('sw_api_token'), 'tokB');
});

for (const how of ['logout', 'guest mode', 'direct sign-up after an expired session']) {
  test(`${how}: a new account starts clean and the old one gets its settings back`, async () => {
    // Account A with its own settings and nothing recorded yet, as right after the upgrade.
    const store = new Map([
      ['sw_quick_add', JSON.stringify([{ label: 'Mine' }])],
      ['sw_profile', JSON.stringify({ name: 'Ana', currency: 'KES', photo: 'pic', accountEmail: EMAIL })],
    ]);
    const first = device({ store, online: false });
    if (how === 'logout') await logout(first);
    if (how === 'guest mode') first.ctx.switchToUserAccount('');

    const c = device({ store, cloud: {} });
    c.ctx.switchToUserAccount('c@x.com');
    c.ctx.USER_PROFILE.name = 'Cee'; c.ctx.saveProfile();
    await c.sync();
    assert.deepEqual(c.cloud.quick_add, QA);
    assert.equal(c.cloud.profile.currency, 'FCFA');
    assert.equal(c.cloud.profile.photo, '');
    assert.equal(c.cloud.profile.name, 'Cee');
    await logout(c);

    const a = device({ store, cloud: {} });
    a.ctx.switchToUserAccount(EMAIL, 'Ana');
    await a.sync();
    assert.deepEqual(a.cloud.quick_add, [{ label: 'Mine' }]);
    assert.equal(a.cloud.profile.currency, 'KES');
    assert.equal(a.cloud.profile.photo, 'pic');
  });
}

test('logging out keeps unsynced marks and leaves the guest default settings', async () => {
  const d = await synced();
  d.net.online = false;
  d.ctx.saveQuickAddItems([{ label: 'Mine' }]);
  await logout(d);
  assert.deepEqual(d.dirty(), ['quick_add']);
  assert.deepEqual(clone(d.ctx.loadQuickAddItems()), QA);
  assert.equal(d.ctx.USER_PROFILE.currency, 'FCFA');
});

const MINE = { venture_name: 'My shop', savings_name: 'Savings', capital_target: 900, daily_limit: 2500 };

test('offline money settings survive reload and sync, and are PUT', async () => {
  const first = await synced();
  assert.equal(first.ctx.mnSettings().venture_name, 'Cloud shop');
  first.net.online = false;
  first.ctx.mnSaveSettings(MINE);
  await first.flush();
  assert.deepEqual(first.dirty(), ['money']);

  const d = device({ store: first.store, cloud: first.cloud });
  await d.sync();
  assert.deepEqual(d.cloud.money, MINE);
  assert.deepEqual(d.puts, ['money']);
  assert.deepEqual(d.dirty(), []);
});

test('money settings: defaults when unset or damaged, limit 0 stays off', () => {
  const d = device();
  assert.deepEqual(clone(d.ctx.mnSettings()),
    { venture_name: 'Second business', savings_name: 'Savings', capital_target: 0, daily_limit: 3000 });
  d.ctx.mnSaveSettings({ daily_limit: 0, capital_target: -5 });
  assert.equal(d.ctx.mnSettings().daily_limit, 0);
  assert.equal(d.ctx.mnSettings().capital_target, 0);
  d.store.set('sw_money', 'not json');
  assert.equal(d.ctx.mnSettings().daily_limit, 3000);
});

test('money settings stay with their account across a switch', async () => {
  const a = await synced();
  a.net.online = false;
  a.ctx.mnSaveSettings(MINE);
  await logout(a);
  assert.equal(a.ctx.mnSettings().venture_name, 'Second business');

  const b = device({ store: a.store, cloud: {} });
  b.ctx.switchToUserAccount('b@x.com', 'Bea');
  await b.sync();
  assert.equal(b.cloud.money.venture_name, 'Second business');
  await logout(b);

  const back = device({ store: a.store, cloud: a.cloud });
  back.ctx.switchToUserAccount(EMAIL, 'Ana');
  await back.sync();
  assert.deepEqual(back.cloud.money, MINE);
});

// Another device uploaded untouched defaults before this one ever synced the key.
const UNTOUCHED = { venture_name: 'Second business', savings_name: 'Savings', capital_target: 0, daily_limit: 3000 };

test('settings typed before the first sync beat auto-uploaded defaults', async () => {
  const d = device({ cloud: { money: clone(UNTOUCHED) }, online: false });
  d.ctx.mnSaveSettings(MINE);
  d.net.online = true;
  d.store.set('sw_api_token', 'tok');
  await d.sync();
  assert.deepEqual(clone(d.ctx.mnSettings()), MINE);
  assert.deepEqual(d.cloud.money, MINE);
});

test('settings typed while the first sync is in flight are kept', async () => {
  const d = device({ cloud: { money: clone(UNTOUCHED) } });
  d.net.hook = (method, path) => { if (`${method} ${path}` === 'GET /prefs') { d.net.hook = null; d.ctx.mnSaveSettings(MINE); } };
  await d.sync();
  assert.deepEqual(d.cloud.money, MINE);
});

test('unsent but untouched settings never replace the cloud on a first sync', async () => {
  const d = device({ cloud: { money: clone(MINE) }, online: false });
  d.ctx.mnSaveSettings(UNTOUCHED);
  d.net.online = true;
  d.store.set('sw_api_token', 'tok');
  await d.sync();
  assert.deepEqual(clone(d.ctx.mnSettings()), MINE);
  assert.deepEqual(d.cloud.money, MINE);
});

test('an expense deleted while a sync is reading is not brought back', async () => {
  const d = await synced();
  const row = { offline_id: '7', name: 'x', amount: 1, category: 'food', type: 'out', date: '2026-01-01', deleted: 0 };
  d.net.rows.tok = [row];
  d.ctx.expenses = [d.ctx.expenseFromApi(row)];
  d.net.hook = async (method, path) => {
    if (method !== 'GET' || path !== '/expenses') return;
    d.net.hook = null;
    d.ctx.expenses = [];                          // deleted while the answer is on its way
    await d.ctx.cloudDeleteExpense('7');
  };
  assert.equal(await d.sync(), true);
  assert.deepEqual(d.ctx.expenses.map(e => String(e.id)), []);
});
