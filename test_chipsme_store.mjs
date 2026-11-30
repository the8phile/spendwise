// Run with: node --test test_chipsme_store.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('./public/chipsme-store.js', import.meta.url), 'utf8');
function mem() { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)) }; }
function server() {
  const db = {}; const calls = [];
  const ids = { products: 'product_key', contacts: 'contact_id', ledger: 'offline_id' };
  return { db, calls, offline: false, hold: null,
    async api(user, method, path, body) {
      if (this.offline) throw new Error('offline');
      calls.push([user, method, path]);
      if (this.hold) await this.hold;
      const [, table, id] = path.split('/');
      const t = (db[user + table] ||= new Map());
      if (method === 'GET') return [...t.values()].map(r => ({ ...r }));
      if (method === 'PUT') { for (const r of body) { const old = t.get(r[ids[table]]); if (!old?.deleted) t.set(r[ids[table]], { ...r, deleted: false }); } return {}; }
      const row = t.get(decodeURIComponent(id));
      if (!row) throw Object.assign(new Error('nf'), { status: 404 });
      row.deleted = true; return {};
    } };
}
function device(srv, storage = mem()) {
  const ctx = { console: { warn() {} } }; vm.createContext(ctx); vm.runInContext(src, ctx);
  const d = { user: 'a@x.com', signed: true, token: 't1' };
  d.store = ctx.createChipsStore({ storage, account: () => d.user, signedIn: () => d.signed && !!d.user,
    token: () => d.token, escape: s => String(s).replace(/</g, '&lt;'), unescape: s => String(s).replace(/&lt;/g, '<'),
    api: (m, p, b) => srv.api(d.user, m, p, b === undefined ? b : JSON.parse(JSON.stringify(b))) });
  return d;
}
const sale = id => ({ offline_id: id, entry_type: 'sale', amount: 1 });
const ids = d => Array.from(d.store.rows('entries'), r => r.offline_id).sort();

test('offline create syncs later and reaches a second device', async () => {
  const srv = server(), a = device(srv), b = device(srv);
  srv.offline = true; a.store.put('entries', sale('1'));
  assert.equal(await a.store.sync(), false); assert.deepEqual(ids(a), ['1']);
  srv.offline = false; await a.store.sync(); await b.store.sync();
  assert.deepEqual(ids(b), ['1']);
});
test('offline delete wins and propagates', async () => {
  const srv = server(), a = device(srv), b = device(srv);
  a.store.put('entries', [sale('1'), sale('2')]); await a.store.sync(); await b.store.sync();
  srv.offline = true; a.store.remove('entries', '1');
  srv.offline = false; await a.store.sync(); await b.store.sync();
  assert.deepEqual(ids(a), ['2']); assert.deepEqual(ids(b), ['2']);
});
test('delete of a never-synced row is dropped cleanly', async () => {
  const srv = server(), a = device(srv);
  a.store.put('entries', sale('1')); a.store.remove('entries', '1');
  assert.equal(await a.store.sync(), true); assert.deepEqual(ids(a), []);
});
test('unsynced local edit is not overwritten by the older server copy', async () => {
  const srv = server(), a = device(srv);
  a.store.put('contacts', { contact_id: 'c', name: 'old' }); await a.store.sync();
  let release; srv.hold = new Promise(r => (release = r));
  const running = a.store.sync();
  a.store.put('contacts', { contact_id: 'c', name: 'new' });
  release(); srv.hold = null; await running;
  assert.equal(a.store.rows('contacts')[0].name, 'new');
  await a.store.sync(); assert.equal(srv.db['a@x.comcontacts'].get('c').name, 'new');
});
test('accounts and guest never share data, even mid-sync', async () => {
  const srv = server(), a = device(srv);
  a.store.put('entries', sale('1')); await a.store.sync(); a.store.put('entries', sale('2'));
  let release; srv.hold = new Promise(r => (release = r));
  const running = a.store.sync();
  a.user = 'b@x.com';
  assert.deepEqual(ids(a), []);
  release(); srv.hold = null; assert.equal(await running, false);
  assert.deepEqual(ids(a), []);
  assert.ok(!srv.calls.some(c => c[0] === 'b@x.com'));
  a.user = ''; assert.equal(await a.store.sync(), false); assert.deepEqual(ids(a), []);
  a.user = 'a@x.com'; assert.deepEqual(ids(a), ['1', '2']);
});
test('one rejected kind does not block the others, and stays pending', async () => {
  const srv = server(), a = device(srv);
  const real = srv.api.bind(srv);
  srv.api = (u, m, p, b) => (m === 'PUT' && p === '/contacts')
    ? Promise.reject(Object.assign(new Error('too long'), { status: 422 })) : real(u, m, p, b);
  a.store.put('contacts', { contact_id: 'c', name: 'x' }); a.store.put('entries', sale('1'));
  assert.equal(await a.store.sync(), false);
  assert.equal(srv.db['a@x.comledger'].size, 1);
  assert.equal(a.store.unsynced(), 1);
});
test('rows from the server are cleaned; unsafe ids are ignored', async () => {
  const srv = server();
  srv.db['a@x.comledger'] = new Map([
    ["x');alert(1)//", { offline_id: "x');alert(1)//", entry_type: 'sale', deleted: false }],
    ['ok', { offline_id: 'ok', entry_type: 'sale', date: '<img>', note: '<b>', contact_id: 'a"b', amount: '5', deleted: false }]]);
  const a = device(srv);
  await a.store.sync();
  assert.deepEqual(ids(a), ['ok']);
  const row = a.store.rows('entries')[0];
  assert.deepEqual([row.date, row.note, row.contact_id, row.amount], ['', '&lt;b>', '', 5]);
});
test('a different session token stops the running sync', async () => {
  const srv = server(), a = device(srv);
  a.store.put('entries', sale('1'));
  let release; srv.hold = new Promise(r => (release = r));
  const running = a.store.sync();
  a.token = 'other';
  release(); srv.hold = null;
  assert.equal(await running, false);
});

test('more than 1000 rows upload in chunks', async () => {
  const srv = server(), a = device(srv);
  a.store.put('entries', Array.from({ length: 2500 }, (_, i) => sale('r' + i)));
  await a.store.sync();
  assert.equal(srv.calls.filter(c => c[1] === 'PUT').length, 3);
});
