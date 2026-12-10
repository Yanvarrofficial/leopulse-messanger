/* Leopulse service worker: lets the app install and open offline-first shell.
   Only the app's own files are cached; Firebase traffic goes straight to the network. */
const CACHE = 'leopulse-v3';
/* push: Firebase Cloud Messaging */
try {
  self.window = self;
  importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js', 'https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js', './firebase-config.js');
  firebase.initializeApp(self.LEO_CONFIG.firebase);
  firebase.messaging().onBackgroundMessage(p => {
    const d = (p && p.data) || {}, call = d.kind === 'call';
    return self.registration.showNotification(d.title || 'Leopulse', { body: d.body || '', icon: 'icon-192.png', badge: 'icon-192.png', tag: d.tag || d.chat || 'leo',
      renotify: true, requireInteraction: call, vibrate: call ? [500, 250, 500, 250, 500] : [120, 60, 120], data: { chat: d.chat || '', kind: d.kind || '' } });
  });
} catch (e) { /* без интернета или без настроек — уведомления просто не работают */ }
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const chat = (e.notification.data && e.notification.data.chat) || '';
  const url = new URL('./', self.registration.scope).href + (chat ? '#chat=' + encodeURIComponent(chat) : '');
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    for (const c of cs) if (c.url.startsWith(self.registration.scope)) { c.postMessage({ leoOpenChat: chat }); return c.focus(); }
    return clients.openWindow(url);
  }));
});
const SHELL = ['./', './index.html', './leo-firebase.js', './firebase-config.js', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-store' }).then(r => { const copy = r.clone(); if (r.ok) caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request).then(r => r || caches.match('./index.html'))));
});
