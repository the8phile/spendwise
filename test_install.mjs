// Run with: node --test test_install.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const file = (p) => new URL('./public' + p, import.meta.url);
const read = (p) => readFileSync(file(p), 'utf8');
const html = read('/index.html'), manifest = JSON.parse(read('/manifest.json')), worker = read('/service-worker.js');

test('icons exist at the sizes they claim', () => {
  for (const icon of manifest.icons) {
    const png = readFileSync(file(icon.src));
    assert.equal(png.subarray(1, 4).toString(), 'PNG', icon.src);
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes, icon.src);
  }
  assert.ok(manifest.icons.some((i) => i.sizes === '192x192') && manifest.icons.some((i) => i.sizes === '512x512'));
});
test('the page links the files, not embedded data', () => {
  assert.match(html, /<link rel="manifest" href="\/manifest\.json">/);
  assert.match(html, /<link rel="apple-touch-icon" href="\/icons\/apple-touch-180\.png">/);
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.shortcuts, undefined);
});
test('everything precached exists, and every script the page loads is precached', () => {
  const list = [...worker.match(/const PRECACHE = \[([\s\S]*?)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  for (const p of list) assert.ok(p === '/' || existsSync(file(p)), p);
  for (const m of html.matchAll(/<script src="([a-z-]+\.js)"/g)) assert.ok(list.includes('/' + m[1]), m[1]);
});
test('the worker answers from its current cache only', () => {
  assert.doesNotMatch(worker, /caches\.match\(/);
});
test('the worker shows pushed messages and opens the app on a tap', () => {
  assert.match(worker, /addEventListener\('push'[\s\S]*showNotification/);
  assert.match(worker, /addEventListener\('notificationclick'/);
});
test('the two daily jobs are scheduled for 08:00 and 20:00 in Cameroon', () => {
  const config = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8'));
  assert.deepEqual(config.crons, [{ path: '/api/cron/morning', schedule: '0 7 * * *' }, { path: '/api/cron/evening', schedule: '0 19 * * *' }]);
});
test('an open page reloads in the background after an update, but never over a form', () => {
  const script = html.split('SERVICE WORKER (hosted only)')[1].match(/<script>([\s\S]*?)<\/script>/)[1];
  for (const [controlled, typing, expected] of [[true, false, 1], [true, true, 0], [false, false, 0]]) {
    const on = {}, doc = { hidden: false, addEventListener: (n, f) => { on[n] = f; }, querySelector: () => (typing ? {} : null) };
    let reloads = 0, updates = 0;
    const location = { protocol: 'https:', hostname: 'x', href: 'x', reload: () => reloads++ };
    const serviceWorker = { controller: controlled ? {} : null, addEventListener: (n, f) => { on[n] = f; },
      register: () => new Promise(() => {}), getRegistration: async () => ({ update: async () => updates++ }) };
    new Function('window', 'navigator', 'document', 'location', 'console', script)({ location }, { serviceWorker }, doc, location, console);
    on.controllerchange();
    assert.equal(reloads, 0, 'not while it is being used');
    doc.hidden = true; on.visibilitychange();
    assert.equal(reloads, expected, JSON.stringify([controlled, typing]));
  }
});
test('FCFA amounts separate thousands with a comma, in both languages', () => {
  const money = new Function('USER_PROFILE', html.match(/function money\(n\) \{[\s\S]*?\n\}/)[0] + '; return money;')({ currency: 'FCFA' });
  assert.equal(money(18000), 'FCFA\u00a018,000');
  assert.equal(money(2342879.4), 'FCFA\u00a02,342,879');
  assert.doesNotMatch(read('/money-ui.js') + html, /FCFA[^\n]{0,80}'fr-FR'|\.toLocaleString\(\)/);
});

const dashboard = html.slice(html.indexOf('id="p-dashboard"'), html.indexOf('id="p-expenses"'));
test('the dashboard order: figures, spent today, weekly chart, net worth card, ChipsMe', () => {
  const order = ['class="summary-strip"', 'id="mn-home"', 'id="weekChart"', 'id="mn-card"', "nav('chips'", 'id="d-budgets"', 'id="d-recent"'];
  const at = order.map((part) => dashboard.indexOf(part));
  assert.ok(at.every((i, n) => i >= 0 && (n === 0 || i > at[n - 1])), JSON.stringify(at));
  assert.doesNotMatch(dashboard, /quick-row/);                     // the plus button covers those
  assert.doesNotMatch(dashboard, /nav\('command'/);                 // Command lives on New sale
});
test('a phone shows the dashboard figures two in each row, never a sideways strip', () => {
  assert.doesNotMatch(html, /\.summary-strip[^{}\n]*\{[^}]*(overflow-x:auto|display:flex)/);
  assert.match(html, /\.summary-strip\{grid-template-columns:1fr 1fr;gap:10px\}/);
});
test('spent today and the net worth card are drawn in their own places', () => {
  const boxes = { 'mn-home': {}, 'mn-card': {} };
  const source = read('/money-ui.js').match(/function mnDashboard\(\) \{[\s\S]*?\n\}/)[0];
  new Function('document', 'mnCardHtml', 'mnTotals', 'mnTodayCard', 'translateDom', source + '; mnDashboard();')(
    { getElementById: (id) => boxes[id] }, () => 'CARD', () => ({}), () => 'TODAY', () => {});
  assert.deepEqual([boxes['mn-home'].innerHTML, boxes['mn-card'].innerHTML], ['TODAY', 'CARD']);
});

test('Command is offered on New sale, not while editing a sale, and its back arrow returns there', () => {
  const sale = read('/chipsme-ui.js').split("CM_PAGES['chips-sale'] = ")[1].split('function cmFillAmount')[0];
  assert.match(sale, /\(old \? '' : '<div class="set-list">' \+ cmRow\('ti-microphone', t\('Command'\), "nav\('command',null\)"\)/);
  assert.match(read('/commands-ui.js'), /cmHead\(t\('Command'\), 'chips-sale'\)/);
});
