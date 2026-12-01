const CACHE = 'spendwise-v11';
const PRECACHE = ['/', '/index.html', '/manifest.json', '/i18n.js', '/chipsme.js', '/money.js', '/commands.js', '/chipsme-store.js', '/chipsme-ui.js', '/money-ui.js', '/commands-ui.js', '/sheets-ui.js', '/sheets-script.gs', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-180.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  if (!e.request.url.startsWith('http')) return;
  if (new URL(e.request.url).pathname.startsWith('/api/')) return;   // live data, never cached
  e.respondWith(
    caches.open(CACHE).then(cache => cache.match(e.request).then(cached => {
      const network = fetch(e.request).then(res => {
        if (res.ok) cache.put(e.request, res.clone());
        return res;
      }).catch(() => cached);
      return cached || network;
    }))
  );
});
