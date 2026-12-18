// Cache-clearing kill switch. The December demo registered a service
// worker that cached the demo page in visitors' browsers; this
// replacement removes it: on activate it deletes every cache,
// unregisters itself, and reloads any open pages so visitors land
// on the current site. It handles no fetches itself.
self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
    await self.registration.unregister();
    const wins = await self.clients.matchAll({ type: 'window' });
    wins.forEach((c) => { if (c.url) c.navigate(c.url); });
  })());
});
