/* SET push service worker — shows notifications for mentions, comments and
   assignments; clicking one focuses the app at the right page. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    /* payload wasn't JSON — show a generic notification */
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'SET', {
      body: data.body || '',
      icon: '/icon-192.png?v=3',
      badge: '/favicon-32.png?v=3',
      tag: data.url || 'set',
      data: { url: data.url || '/app' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/app';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) {
          c.navigate(url);
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});
