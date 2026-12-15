/* Apex Velocity offline core (35.01). The build replaces the two
 * placeholders below with the versioned cache name and the hashed
 * asset list (tools/stamp-sw.mjs). Strategy mirrors
 * src/core/OfflineCache.ts: navigations network-first with a cached
 * shell fallback, hashed assets cache-first, the rest
 * stale-while-revalidate. Cross-origin requests pass through.
 *
 * 35.04: updates do NOT skipWaiting. A waiting worker activates
 * only when the page says the race is over (SKIP_WAITING message);
 * the previous version's cache is deleted only on activate, so a
 * rollback build can still fall back while the update waits. */

const CACHE_NAME = '__APEX_CACHE_NAME__';
const PRECACHE = __APEX_PRECACHE__;

self.addEventListener('install', (event) => {
  // 35.04: no skipWaiting here — the update waits until the page
  // has finished the current race (see the message listener).
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE))
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    event.waitUntil(self.skipWaiting());
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((n) => n.startsWith('apex-velocity-') && n !== CACHE_NAME)
            .map((n) => caches.delete(n))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        const shell = (await cache.match('./index.html')) || (await cache.match('./'));
        return shell || Response.error();
      })
    );
    return;
  }

  if (url.pathname.includes('/assets/')) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const hit = await cache.match(req, { ignoreSearch: true });
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      })
    );
    return;
  }

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const hit = await cache.match(req, { ignoreSearch: true });
      const network = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => hit);
      return hit || network;
    })
  );
});
