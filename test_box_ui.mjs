// Run with: node --test test_box_ui.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');

function app({ on = true, cloud = true, ledger = true, waiting = 0, deletes = [], lang = 'en' } = {}) {
  const calls = [];
  const ctx = { CM_PAGES: {}, t: (x) => x, prefsAccount: () => 'a', cloudSignedIn: () => true, currentLang: () => lang, confirm: () => true,
    location: { origin: 'https://app.test' }, navigator: { onLine: true }, setTimeout, clearTimeout,
    document: { getElementById: () => ({ classList: { contains: () => false } }) },
    cloudSync: async () => cloud, cmStore: { sync: async () => ledger, unsynced: () => waiting }, pendingDeletes: () => deletes,
    today: () => '2026-03-02', mnTotals: () => ({ net: 100, savings: 40, owed: 7, chips: 1 }),
    mnMonth: () => ({ total: 12, cashback: 2 }),
    api: async (method, path, body) => { calls.push(method + ' ' + path); if (method === 'GET') return { on, saved_at: '' }; ctx.sent = body; return {}; } };
  vm.createContext(ctx);
  vm.runInContext(read('./public/box-ui.js'), ctx);
  return { ctx, calls };
}

test('the summary carries the figures the screens show', async () => {
  const s = app();
  await s.ctx.boxSend();
  assert.deepEqual(s.calls, ['GET /box', 'PUT /box/summary']);
  assert.deepEqual({ ...s.ctx.sent }, { account: 'a', net: 100, savings: 40, owed: 7, month: '2026-03', month_earned: 12, month_cashback: 2 });
});

test('nothing is saved while the box is off or records wait to sync', async () => {
  for (const state of [{ on: false }, { cloud: false }, { ledger: false }, { waiting: 1 }, { deletes: ['x'] }]) {
    const s = app(state);
    await s.ctx.boxSend();
    assert.deepEqual(s.calls, ['GET /box'], JSON.stringify(state));
  }
});

test('unchanged figures cost no sync, changed ones are saved again', async () => {
  const s = app();
  await s.ctx.boxSend();
  s.calls.length = 0;
  let synced = 0;
  s.ctx.cloudSync = async () => { synced++; return true; };
  await s.ctx.boxSend();
  assert.deepEqual([s.calls, synced], [[], 0]);
  s.ctx.mnTotals = () => ({ net: 101, savings: 40, owed: 7 });
  await s.ctx.boxSend();
  assert.deepEqual([s.calls, synced], [['PUT /box/summary'], 1]);
  assert.ok(s.ctx.homeBox.data.saved_at);                       // the screen shows the new time
});

function creating() {
  const s = app();
  let release;
  s.ctx.cloudSync = () => new Promise((done) => { release = () => done(true); });
  s.ctx.fetch = async () => ({ ok: true, text: async () => "key '__KEY__'" });
  s.ctx.api = async (method, path) => { s.calls.push(method + ' ' + path); return method === 'POST' ? { key: 'k1' } : { on: true, saved_at: '' }; };
  const shown = [];
  s.ctx.boxDraw = () => shown.push(s.ctx.homeBox.script);
  return { ...s, shown, release: () => release() };
}
const settle = () => new Promise(setImmediate);

test('a new script is on screen before the first save, and leaving the page then keeps it', async () => {
  const s = creating();
  const done = s.ctx.boxCreate();
  await settle();
  assert.equal(s.shown.at(-1), "key 'k1'");
  s.ctx.CM_PAGES.box();                                          // left and came back while saving
  assert.equal(s.ctx.homeBox.script, "key 'k1'");
  s.release();
  await done;
  assert.equal(s.ctx.homeBox.script, "key 'k1'");
});

test('no key is made for another account that signs in meanwhile', async () => {
  const s = creating();
  let account = 'a';
  s.ctx.prefsAccount = () => account;
  s.ctx.fetch = async () => { account = 'b'; return { ok: true, text: async () => '__KEY__' }; };
  await s.ctx.boxCreate();
  assert.deepEqual(s.calls, []);
});

test('nothing is saved when the account changes during the sync', async () => {
  const s = app();
  let account = 'a';
  s.ctx.prefsAccount = () => account;
  s.ctx.cloudSync = async () => { account = 'b'; return true; };
  await s.ctx.boxSend();
  assert.deepEqual(s.calls, ['GET /box']);
});

const day = new Date(Date.now() + 3600000).toISOString().slice(0, 10);
const FIGURES = { day, net: 1020, change: 120, percent: 13.3, owed: 50, savings: 420.5, last_cashback: 9.16,
  today: { sales_count: 1, packets: 2, sales: 4000, profit: 300, losses: 0 }, saved_at: '2026-03-02T08:00:00.123456+00:00' };
const STORE = 'spendwise-box-secret-k';

async function widget({ status = 200, data = FIGURES, offline = false, cached = null, family = 'medium', lang = 'en' } = {}) {
  const lines = [], items = [], store = new Map(), seen = {};
  if (cached) store.set(STORE, JSON.stringify(cached));
  class Request {
    constructor(url) { seen.url = url; }
    async loadJSON() { seen.headers = this.headers; if (offline) throw new Error('offline'); this.response = { statusCode: status }; return data; }
  }
  class ListWidget { addText(text) { lines.push(text); const item = {}; items.push(item); return item; } addSpacer() {} }
  const ctx = { Request, ListWidget, LinearGradient: class {}, Color: class { static white() {} },
    Font: { systemFont() {}, boldSystemFont() {} },
    Keychain: { contains: (k) => store.has(k), get: (k) => store.get(k), set: (k, v) => store.set(k, v), remove: (k) => store.delete(k) },
    config: { widgetFamily: family, runsInWidget: true }, Script: { setWidget() {}, complete() {} } };
  vm.createContext(ctx);
  const source = app({ lang }).ctx.boxScript(read('./public/home-box.js'), 'secret-key');
  await vm.runInContext('(async () => {' + source + '})()', ctx);
  return { text: lines.join('\n'), lines, items, store, seen };
}

test('the box draws every figure and keeps the key out of the address', async () => {
  const w = await widget();
  for (const part of ['Net worth  FCFA 1,020', '▲ +FCFA 120 (+13.3%) this month',
    'Today: 2 packets · Sales FCFA 4,000 · profit FCFA 300', 'Owed to me  FCFA 50',
    'Savings  FCFA 420.50 · cashback +FCFA 9.16', 'App saved']) assert.ok(w.text.includes(part), part + '\n' + w.text);
  assert.equal(w.seen.url, 'https://app.test/api/box/view');
  assert.equal(w.seen.headers.Authorization, 'Bearer secret-key');
  assert.ok(w.store.has(STORE));
});

test('a quiet day says so, and a small box shows net worth and today only', async () => {
  const quiet = { ...FIGURES, change: null, today: { sales_count: 0, packets: 0, sales: 0, profit: 0, losses: 0 } };
  const w = await widget({ data: quiet, family: 'small' });
  assert.deepEqual(w.lines, ['SpendWise', 'Net worth', 'FCFA 1,020', 'No sales recorded today.']);
  assert.equal(w.items.at(-1).lineLimit, 4);                    // wraps instead of being cut off
  assert.ok((await widget({ lang: 'fr' })).text.includes('(+13,3%)'));
});

test('without a connection the last figures stay, and an old day shows no results', async () => {
  const w = await widget({ offline: true, cached: { ...FIGURES, day: '2000-01-01' } });
  assert.ok(w.text.includes('Net worth  FCFA 1,020') && w.text.includes('Today: No connection'), w.text);
  assert.ok(!w.text.includes('this month'));
  assert.ok((await widget({ offline: true })).text.includes('No connection'));
});

test('a refused key forgets the stored figures', async () => {
  const w = await widget({ status: 401, data: { detail: 'x' }, cached: FIGURES });
  assert.ok(w.text.includes('This script no longer works') && !w.text.includes('FCFA'), w.text);
  assert.equal(w.store.size, 0);
  assert.ok((await widget({ status: 409, data: { detail: 'x' } })).text.includes('Open SpendWise once'));
});
