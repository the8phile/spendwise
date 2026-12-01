/* ChipsMe local store: one JSON blob per account, read from storage on every
 * call, so switching accounts can never leave another account's rows in memory.
 * Sync: queued deletes, then pending rows, then pull; local pending rows win. */
function createChipsStore(opts) {
  var KINDS = {
    products: { id: 'product_key', path: '/products' },
    contacts: { id: 'contact_id',  path: '/contacts' },
    entries:  { id: 'offline_id',  path: '/ledger' }
  };
  var running = {};
  var stamp = 0;

  var SAFE_ID = /^[A-Za-z0-9_-]+$/;
  var TEXT = ['name', 'phone', 'quarter', 'note'];
  var NUMBERS = ['quantity', 'amount', 'paid', 'unit_profit', 'price', 'low_stock', 'rev'];
  /* Rows from the server are untrusted: they end up in innerHTML. */
  function clean(remote) {
    var r = Object.assign({}, remote);
    delete r.deleted; delete r.updated_at;
    TEXT.forEach(function (f) { if (f in r) r[f] = opts.escape(opts.unescape(String(r[f] || ''))); });
    NUMBERS.forEach(function (f) { if (f in r) r[f] = Number(r[f]) || 0; });
    ['contact_id', 'product_key', 'import_id'].forEach(function (f) {
      if (f in r && !SAFE_ID.test(r[f])) r[f] = '';
    });
    if ('date' in r && !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) r.date = '';
    if ('kind' in r && r.kind !== 'seller') r.kind = 'customer';
    return r;
  }

  function keyFor(acct) { return 'sw_cm_' + (acct || 'guest'); }
  function load(acct) {
    var s = null;
    try { s = JSON.parse(opts.storage.getItem(keyFor(acct))); } catch (e) {}
    s = s || {};
    s.pending = s.pending || {}; s.deletes = s.deletes || {};
    Object.keys(KINDS).forEach(function (k) {
      s[k] = s[k] || []; s.pending[k] = s.pending[k] || {}; s.deletes[k] = s.deletes[k] || [];
    });
    return s;
  }
  function write(acct, s) { opts.storage.setItem(keyFor(acct), JSON.stringify(s)); }

  function put(kind, rows) {
    var acct = opts.account(), s = load(acct), id = KINDS[kind].id;
    var byId = new Map(s[kind].map(function (r) { return [r[id], r]; }));
    [].concat(rows).forEach(function (r) {
      byId.set(r[id], Object.assign({}, r));
      s.pending[kind][r[id]] = Date.now() + '-' + (++stamp);   // changes on every edit
    });
    s[kind] = Array.from(byId.values());
    write(acct, s);
  }
  function remove(kind, ids) {
    var acct = opts.account(), s = load(acct), id = KINDS[kind].id;
    var gone = new Set([].concat(ids));
    s[kind] = s[kind].filter(function (r) { return !gone.has(r[id]); });
    gone.forEach(function (x) {
      delete s.pending[kind][x];
      if (acct && s.deletes[kind].indexOf(x) < 0) s.deletes[kind].push(x);
    });
    write(acct, s);
  }

  async function syncKind(acct, kind, switched) {
    var info = KINDS[kind], id = info.id;
    for (var x of load(acct).deletes[kind]) {
      if (switched()) return false;
      try { await opts.api('DELETE', info.path + '/' + encodeURIComponent(x)); }
      catch (e) { if (e.status !== 404) throw e; }
      var s1 = load(acct);
      s1.deletes[kind] = s1.deletes[kind].filter(function (y) { return y !== x; });
      write(acct, s1);
    }
    var s2 = load(acct), sent = Object.assign({}, s2.pending[kind]);
    var out = s2[kind].filter(function (r) { return r[id] in sent; });
    for (var i = 0; i < out.length; i += 1000) {
      if (switched()) return false;
      var chunk = out.slice(i, i + 1000);
      await opts.api('PUT', info.path, chunk);
      var s3 = load(acct);
      chunk.forEach(function (r) {
        if (s3.pending[kind][r[id]] === sent[r[id]]) delete s3.pending[kind][r[id]];
      });
      write(acct, s3);
    }
    if (switched()) return false;
    var remote = await opts.api('GET', info.path);
    if (switched()) return false;
    var s4 = load(acct);
    var local = new Map(s4[kind].map(function (r) { return [r[id], r]; }));
    var queued = new Set(s4.deletes[kind]);
    remote.forEach(function (r) {
      if (!SAFE_ID.test(r[id]) || r[id] in s4.pending[kind] || queued.has(r[id])) return;
      if (r.deleted) { local.delete(r[id]); return; }
      local.set(r[id], clean(r));
    });
    s4[kind] = Array.from(local.values());
    write(acct, s4);
    return true;
  }

  async function syncOnce(acct) {
    // Checked before every request: the token by then may belong to someone else.
    var token = opts.token();
    var switched = function () { return opts.account() !== acct || !opts.signedIn() || opts.token() !== token; };
    var ok = true;
    for (var kind in KINDS) {
      try {
        if (!(await syncKind(acct, kind, switched))) return false;
      } catch (e) {
        // One refused kind must not block the others; its rows stay pending.
        console.warn('[ChipsMe] Sync of ' + kind + ' failed:', e.message);
        ok = false;
        if (!e.status || e.status === 401) break;   // offline or signed out
      }
    }
    return ok;
  }

  function unsynced() {
    var s = load(opts.account());
    return Object.keys(KINDS).reduce(function (n, k) {
      return n + Object.keys(s.pending[k]).length + s.deletes[k].length;
    }, 0);
  }

  function sync() {
    var acct = opts.account();
    if (!acct || !opts.signedIn()) return Promise.resolve(false);
    if (!running[acct]) {
      running[acct] = syncOnce(acct).catch(function (e) {
        console.warn('[ChipsMe] Sync failed:', e.message); return false;
      }).finally(function () { delete running[acct]; });
    }
    return running[acct];
  }

  return { rows: function (kind) { return load(opts.account())[kind]; }, put: put, remove: remove, sync: sync,
           unsynced: unsynced };
}
