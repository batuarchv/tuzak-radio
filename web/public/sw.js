// Tuzak Radio service worker: sadece sitenin kabuğunu önbelleğe alır.
// Şarkılar, klipler ve playlist her zaman ağdan gelir (canlı yayın).
const CACHE = 'tuzak-v2';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/manifest.webmanifest'])));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

// Yeni sürüm yayınlanınca: sayfanın artık kullanmadığı eski /assets/ dosyalarını sil
// (adları her derlemede değişiyor; silinmezse telefonda birikirler).
// Sadece yerine yenisi gelmiş dosyaları siler: "index-ESKI.js" sayfada "index-YENI.js" varsa gider.
// Sayfada adı geçmeyen ama sonradan yüklenen parçalar (hls-*.js gibi) dokunulmadan kalır.
async function pruneAssets(html) {
  const used = new Set((html.match(/\/assets\/[^"' )]+/g) || []));
  const stem = (p) => p.replace(/-[^-./]+(\.[a-z0-9]+)$/i, '$1'); // /assets/index-abc123.js → /assets/index.js
  const usedStems = new Set([...used].map(stem));
  const c = await caches.open(CACHE);
  for (const req of await c.keys()) {
    const p = new URL(req.url).pathname;
    if (p.startsWith('/assets/') && !used.has(p) && usedStems.has(stem(p))) await c.delete(req);
  }
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/media/') || url.pathname.startsWith('/api/') || url.pathname.startsWith('/data/')) return;
  if (e.request.mode === 'navigate') {
    // Sayfa: önce ağ, internet yoksa önbellek
    e.respondWith(fetch(e.request).then((res) => {
      const copy = res.clone();
      const forPrune = res.clone();
      e.waitUntil((async () => {
        if (!res.ok) return; // hata sayfası çevrimdışı sayfa olmasın
        const c = await caches.open(CACHE);
        await c.put('/', copy);
        await pruneAssets(await forPrune.text());
      })());
      return res;
    }).catch(() => caches.match('/')));
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    // Derlenmiş dosyalar (adı içeriğe göre değişir): önce önbellek
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
      }
      return res;
    })));
    return;
  }
  if (url.pathname.startsWith('/icons/')) {
    // İkonlar: önbellekten hemen ver, arkada yenile (logo değişirse bir sonraki açılışta güncel)
    e.respondWith(caches.open(CACHE).then(async (c) => {
      const hit = await c.match(e.request);
      const net = fetch(e.request).then((res) => { if (res.ok) c.put(e.request, res.clone()); return res; });
      if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
      return net;
    }));
  }
});

// Bildirimler (prömiyer hatırlatması, duyurular)
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { /* boş */ }
  e.waitUntil(self.registration.showNotification(d.baslik || 'Tuzak Radio', {
    body: d.mesaj || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/favicon-64.png',
    tag: d.tag || 'tuzak',
    renotify: true,
    data: { url: d.url || '/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const hedef = new URL(e.notification.data && e.notification.data.url ? e.notification.data.url : '/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) {
      if (new URL(c.url).origin === self.location.origin) { c.focus(); if ('navigate' in c) c.navigate(hedef); return; }
    }
    return self.clients.openWindow(hedef);
  }));
});
