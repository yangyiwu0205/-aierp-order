/* 景麒查貨：沒網路也打得開＋iPhone 新品通知。版本 8e0fcbf369 由 發佈網頁.js 換上 */
const CACHE = 'jingqi-app-8e0fcbf369';
const CORE = ['./', './app.js', './loc.js', './quote.js', './app.css', './zxing.min.js', './manifest.webmanifest', './icon-192.png'];

self.addEventListener('install', (e) => e.waitUntil((async () => {
  const c = await caches.open(CACHE);
  await c.addAll(CORE.map((u) => new Request(u, { cache: 'reload' })));
  await self.skipWaiting();
})()));

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('jingqi-app-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

// 每一版的檔案整組存起來一起換，畫面跟程式不會一新一舊；新版下載好，下次打開就是新的
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.endsWith('.apk')) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true });
    return hit || fetch(e.request);
  })());
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { /* 空的 */ }
  e.waitUntil(self.registration.showNotification(d.title || '有新品', { body: d.body || '', icon: 'icon-192.png', tag: 'news' }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const url = self.registration.scope + '#news';
    const w = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find((c) => c.url.startsWith(self.registration.scope));
    if (!w) return self.clients.openWindow(url);
    await w.focus();
    return w.navigate(url).catch(() => null);
  })());
});
