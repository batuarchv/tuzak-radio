// Tuzak Panel: yüklenebilir olsun diye basit bir service worker. Her şey ağdan gelir
// (panel her zaman güncel veriyi göstermeli); sadece internet yokken son sayfa açılır.
const CACHE = 'panel-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) { const c = res.clone(); caches.open(CACHE).then((x) => x.put('/', c)); }
    return res;
  }).catch(() => caches.match('/')));
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { /* boş */ }
  e.waitUntil(self.registration.showNotification(d.baslik || 'Tuzak Radio', {
    body: d.mesaj || '', icon: '/icons/icon-192.png', tag: d.tag || 'tuzak', renotify: true, data: { url: 'https://tuzakradio.com/' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.openWindow((e.notification.data && e.notification.data.url) || '/'));
});
