// Run with: node --test test_sheets_ui.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function setup(enabled = true) {
  const timers = new Map(), calls = [];
  let next = 0;
  const ctx = { CM_PAGES: {}, prefsAccount: () => 'a', cloudSignedIn: () => true, navigator: { onLine: true },
    setTimeout: (f, ms) => { timers.set(++next, { f, ms }); return next; }, clearTimeout: (id) => timers.delete(id),
    api: async (method, path) => { calls.push(method + ' ' + path); return method === 'GET' ? { enabled } : { sent: true }; } };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL('./public/sheets-ui.js', import.meta.url), 'utf8'), ctx);
  return { ctx, timers, calls, fire: () => Promise.all([...timers.values()].map((t) => t.f())) };
}

test('several saves send once, 15 seconds after the last', async () => {
  const s = setup();
  s.ctx.sheetsAuto(); s.ctx.sheetsAuto(); s.ctx.sheetsAuto();
  assert.deepEqual([...s.timers.values()].map((t) => t.ms), [15000]);
  await s.fire();
  assert.deepEqual(s.calls, ['GET /sheets', 'POST /sheets/send']);
});
test('turning sync back on saves the saved address and rewrites at once', async () => {
  const s = setup(false);
  s.ctx.cmVal = () => 'typed but not saved';
  s.ctx.t = (x) => x;
  s.ctx.document = { getElementById: () => ({ checked: false, classList: { contains: () => false } }) };
  const bodies = [], api = s.ctx.api;
  s.ctx.api = (method, path, body) => { bodies.push(body); return api(method, path, body); };
  s.ctx.sheetsMine().data = { url: 'saved', enabled: false };
  await s.ctx.sheetsTurnOn();
  assert.deepEqual(s.calls, ['PUT /sheets', 'POST /sheets/send', 'GET /sheets']);
  assert.deepEqual(JSON.parse(JSON.stringify(bodies.slice(0, 2))), [{ url: 'saved', enabled: true }, { force: true }]);
  assert.equal(s.ctx.sheetsMine().message, 'Sync is on. Sheet updated.');
});
test('nothing is sent while sync is off or the phone is offline', async () => {
  const off = setup(false);
  off.ctx.sheetsAuto(); await off.fire();
  assert.deepEqual(off.calls, ['GET /sheets']);
  const away = setup();
  away.ctx.navigator.onLine = false;
  away.ctx.sheetsAuto();
  assert.equal(away.timers.size, 0);
});
test('an old script in the sheet is named as such', () => {
  const s = setup();
  s.ctx.t = (x) => x;
  for (const message of ['bad-request', 'Missing tab: Pending List', 'Unexpected header in X, row 5, column 1']) {
    assert.match(s.ctx.sheetsProblem({ status: 502, message }), /old script/, message);
  }
});
