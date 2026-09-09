/** The CRM's own service worker (PWA + staff push), served at /sw.js so its
 * scope is the whole app. Deliberately minimal on caching: only the offline
 * fallback + icons are pre-cached, navigations are network-first, and API/data
 * requests are never cached — a CRM must not show stale customer data. */
export const dynamic = "force-static";

const SW = `/* Roveki CRM service worker */
const CACHE = 'roveki-app-v1';
const PRECACHE = ['/offline', '/icons/icon-192.png', '/icons/badge-96.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network-first for page navigations; offline fallback when the network is gone.
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request).catch(() => caches.match('/offline')));
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { /* non-JSON push payload — fall back to defaults below */ }
  const title = data.title || 'Roveki CRM';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    tag: data.tag || undefined,
    data: { url: data.url || '/dashboard' }
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/dashboard';
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const client of list) {
      if ('focus' in client) { client.navigate(url); return client.focus(); }
    }
    if (clients.openWindow) return clients.openWindow(url);
  }));
});`;

export async function GET() {
  return new Response(SW, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      // The browser re-checks hourly; bump CACHE above to force-refresh clients.
      "Cache-Control": "public, max-age=3600",
    },
  });
}
