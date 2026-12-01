// Run with: node --test test_box_ui.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function app({ on = true, cloud = true, ledger = true, waiting = 0, deletes = [], lang = 'en', refuse = false } = {}) {
  const calls = [], copied = [];
  const ctx = { CM_PAGES: {}, t: (x) => x, prefsAccount: () => 'a', cloudSignedIn: () => true, currentLang: () => lang,
    confirm: () => true, toast() {}, location: { origin: 'https://app.test' }, setTimeout, clearTimeout,
    navigator: { onLine: true, clipboard: { writeText: async (text) => { if (refuse) throw new Error('no'); copied.push(text); } } },
    document: { getElementById: () => ({ classList: { contains: () => false }, style: {}, select() {} }) },
    cloudSync: async () => cloud, cmStore: { sync: async () => ledger, unsynced: () => waiting }, pendingDeletes: () => deletes,
    today: () => '2026-03-02', mnTotals: () => ({ net: 100, savings: 40, owed: 7, chips: 1 }),
    mnMonth: () => ({ total: 12, cashback: 2 }),
    api: async (method, path, body) => {
      calls.push(method + ' ' + path);
      if (method === 'GET') return { on, saved_at: '' };
      if (method === 'POST') return { key: 'k1' };
      ctx.sent = body; return {};
    } };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL('./public/box-ui.js', import.meta.url), 'utf8'), ctx);
  return { ctx, calls, copied };
}
const settle = () => new Promise(setImmediate);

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

test('nothing is saved when the account changes during the sync', async () => {
  const s = app();
  let account = 'a';
  s.ctx.prefsAccount = () => account;
  s.ctx.cloudSync = async () => { account = 'b'; return true; };
  await s.ctx.boxSend();
  assert.deepEqual(s.calls, ['GET /box']);
});

test('a new key is on screen before the first save, and leaving the page then keeps it', async () => {
  const s = app();
  let release;
  s.ctx.cloudSync = () => new Promise((done) => { release = () => done(true); });
  const shown = [];
  s.ctx.boxDraw = () => shown.push(s.ctx.homeBox.key);
  const done = s.ctx.boxCreate();
  await settle();
  assert.equal(shown.at(-1), 'k1');
  s.ctx.CM_PAGES.box();                                          // left and came back while saving
  assert.equal(s.ctx.homeBox.key, 'k1');
  release();
  await done;
  assert.equal(s.ctx.homeBox.key, 'k1');
  s.ctx.CM_PAGES.box();                                          // shown only this once
  assert.equal(s.ctx.homeBox.key, '');
});

test('the address never holds the key, and carries the language', async () => {
  for (const [lang, address] of [['en', 'https://app.test/api/box/text'], ['fr', 'https://app.test/api/box/text?lang=fr']]) {
    const s = app({ lang });
    s.ctx.boxMine().key = 'k1';
    s.ctx.boxCopy('address');
    s.ctx.boxCopy('key');
    await settle();
    assert.deepEqual(s.copied, [address, 'Bearer k1']);
  }
});

test('a refused clipboard shows the text to copy by hand', async () => {
  const s = app({ refuse: true });
  s.ctx.boxMine().key = 'k1';
  s.ctx.boxCopy('key');
  await settle();
  assert.equal(s.ctx.homeBox.shown, 'Bearer k1');
});
