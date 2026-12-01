// Run with: node --test test_notify_ui.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function setup({ permission = 'granted', subscribed = false, serverDown = false } = {}) {
  const calls = [];
  const sub = { endpoint: 'https://web.push.apple.com/x', toJSON: () => ({ endpoint: 'https://web.push.apple.com/x', keys: { p256dh: 'p', auth: 'a' } }),
    unsubscribe: async () => { calls.push('unsubscribe'); } };
  const reg = { pushManager: { getSubscription: async () => (subscribed ? sub : null), subscribe: async () => { calls.push('subscribe'); return sub; } } };
  const ctx = { CM_PAGES: {}, atob, Uint8Array, t: (x) => x, currentLang: () => 'fr', prefsAccount: () => 'a', cloudSignedIn: () => true,
    navigator: { serviceWorker: { ready: Promise.resolve(reg), getRegistration: async () => reg } }, window: { PushManager: 1, Notification: 1 },
    Notification: { requestPermission: async () => permission }, document: { getElementById: () => ({ classList: { contains: () => false } }) },
    api: async (method, path, body) => { calls.push(method + ' ' + path); if (serverDown) throw new Error('down'); ctx.lastBody = body; return {}; } };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL('./public/notify-ui.js', import.meta.url), 'utf8'), ctx);
  return { ctx, calls };
}

test('the server key is decoded to bytes', () => {
  const { ctx } = setup();
  assert.deepEqual([...ctx.pushKey('AQIDBA')], [1, 2, 3, 4]);
  assert.deepEqual([...ctx.pushKey('-_8')], [251, 255]);
});
test('turning on subscribes and tells the server the language', async () => {
  const s = setup();
  s.ctx.pushMine().data = { public_key: 'AQIDBA' };
  await s.ctx.pushOn();
  assert.deepEqual(s.calls, ['subscribe', 'POST /push/subscribe']);
  assert.equal(s.ctx.lastBody.lang, 'fr');
  assert.equal(s.ctx.push.device, true);
});
test('a refused permission subscribes nothing', async () => {
  const s = setup({ permission: 'denied' });
  s.ctx.pushMine().data = { public_key: 'AQIDBA' };
  await s.ctx.pushOn();
  assert.deepEqual(s.calls, []);
});
test('forgetting unsubscribes even when the server cannot be told', async () => {
  const s = setup({ subscribed: true, serverDown: true });
  await assert.rejects(s.ctx.pushForget());
  assert.deepEqual(s.calls, ['POST /push/unsubscribe', 'unsubscribe']);
});
test('a subscription the browser holds is registered again before the screen says on', async () => {
  for (const serverDown of [false, true]) {
    const s = setup({ subscribed: true });
    s.ctx.api = async (method, path) => {
      s.calls.push(method + ' ' + path);
      if (method === 'GET') return { allowed: true, cashback: {} };
      if (serverDown) throw new Error('down');
      return {};
    };
    await s.ctx.pushLoad();
    assert.deepEqual(s.calls, ['GET /push', 'POST /push/subscribe']);
    assert.equal(s.ctx.push.device, !serverDown);
  }
});
