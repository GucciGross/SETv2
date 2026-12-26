/* Focus the requested SET screen without navigating away from another task. */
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
      icon: '/icon-192.png?v=4',
      badge: '/favicon-32.png?v=4',
      tag: data.url || 'set',
      data: { url: data.url || '/app' },
    })
  );
});

function destination(value) {
  try {
    const url = new URL(value, self.location.origin);
    if (url.origin === self.location.origin && !url.username && !url.password &&
        (url.pathname === '/app' || url.pathname.startsWith('/app/'))) return url.href;
  } catch { /* Open the workspace picker. */ }
  return new URL('/app', self.location.origin).href;
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = destination(event.notification.data?.url);
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async list => {
      const target = list.find(c => c.url === url && 'focus' in c);
      if (target) {
        try { return await target.focus(); } catch { /* The tab closed. */ }
      }
      return self.clients.openWindow(url);
    })
  );
});
