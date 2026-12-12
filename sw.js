/* سُعرة — Service Worker (app-shell cache) — V10
 * - index.html / navigations: network-first (updates arrive immediately), cache fallback offline.
 * - Other same-origin files + fonts / Tailwind / barcode-reader CDN (ZXing, pinned 0.1.5): stale-while-revalidate.
 * - API calls are NEVER intercepted or cached: Gemini (googleapis.com — Interactions API, generateContent, Live), USDA (api.nal.usda.gov),
 *   Open Food Facts, DeepSeek.
 * - This worker never touches IndexedDB or localStorage. It only deletes its OWN old caches.
 */
const VERSION = 'v16.4.0';
const SHELL_CACHE = `su3rah-shell-${VERSION}`;
const RUNTIME_CACHE = `su3rah-runtime-${VERSION}`;
const OWN_CACHE_PREFIXES = ['su3rah-shell-', 'su3rah-runtime-'];
const SHELL_FILES = ['./', './index.html', './manifest.json', './icon.png', './icon-512.png', './icon-maskable.png', './sync-merge.js?v=14', './sync-client.js?v=15', './brand/wordmark-ivory.png', './brand/wm-body-ivory.png', './brand/wm-damma-ivory.png', './brand/damma.png'];
// Cold start (first open / after a long idle): wait at most this long for the network, then open from the cache while the fetch finishes in the background.
const SHELL_WAIT_MS = 2500;
const TAILWIND_CDN = 'https://cdn.tailwindcss.com';

// Static asset hosts that may be cached for offline use.
const CACHEABLE_CDN = new Set(['fonts.googleapis.com', 'fonts.gstatic.com', 'cdn.tailwindcss.com', 'cdn.jsdelivr.net', 'unpkg.com']);
// API hosts: never cached, never intercepted.
const API_HOSTS = ['api.nal.usda.gov', 'world.openfoodfacts.org', 'openfoodfacts.org', 'api.deepseek.com', 'deepseek.com'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => Promise.all(SHELL_FILES.map((u) => cache.add(new Request(u, { cache: 'reload' })).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
  // The render-blocking Tailwind script is kept offline too, so a later cold start never waits for the CDN (opaque response → fetch + put).
  // Bounded to 8 s: a slow CDN must not delay this worker's activation.
  event.waitUntil((async () => {
    try {
      const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetch(new Request(TAILWIND_CDN, { mode: 'no-cors' }), { signal: ctrl.signal }); clearTimeout(t);
      await (await caches.open(RUNTIME_CACHE)).put(TAILWIND_CDN, res);
    } catch (_) {}
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((k) => OWN_CACHE_PREFIXES.some((p) => k.startsWith(p)) && k !== SHELL_CACHE && k !== RUNTIME_CACHE)
        .map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isApiRequest(url) {
  const h = url.hostname;
  if (API_HOSTS.some((a) => h === a || h.endsWith('.' + a))) return true;
  if (h === 'googleapis.com' || h.endsWith('.googleapis.com')) return h !== 'fonts.googleapis.com';
  return false;
}

// Network first, but never hang: with a cached copy and a slow / asleep network, the cached page opens after SHELL_WAIT_MS
// (the fetch keeps running and refreshes the cache for the next launch).
async function raceWithCache(event, net, cached) {
  event.waitUntil(net.catch(() => {}));
  if (!cached) return net;
  try { const res = await Promise.race([net, new Promise((r) => setTimeout(() => r(null), SHELL_WAIT_MS))]); return res || cached; }
  catch (err) { return cached; }
}
async function networkFirst(event) {
  const request = event.request;
  const cache = await caches.open(SHELL_CACHE);
  const cached = (await cache.match('./index.html')) || (await cache.match('./'));
  const net = fetch(request, { cache: 'no-store' }).then((fresh) => { if (fresh && fresh.ok) cache.put('./index.html', fresh.clone()).catch(() => {}); return fresh; });
  try { return await raceWithCache(event, net, cached); } catch (err) { return cached || Response.error(); }
}

// App scripts (sync-client.js …) are network-first: stale-while-revalidate kept serving the OLD script for one extra launch after a deploy,
// so a fix could appear «not applied» (e.g. sync still failing with invalid_id after the fix was published).
async function networkFirstAsset(event) {
  const request = event.request;
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request);
  const net = fetch(request, { cache: 'no-store' }).then((fresh) => { if (fresh && fresh.ok) cache.put(request, fresh.clone()).catch(() => {}); return fresh; });
  try { return await raceWithCache(event, net, cached); } catch (err) { return cached || Response.error(); }
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((res) => { if (res && (res.ok || res.type === 'opaque')) cache.put(request, res.clone()).catch(() => {}); return res; })
    .catch(() => cached || Response.error());
  return cached || network;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;                 // POST (AI calls) go straight to the network
  let url;
  try { url = new URL(request.url); } catch (_) { return; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (isApiRequest(url)) return;                        // never cache API calls
  if (url.origin === self.location.origin && url.pathname.startsWith('/api/')) return;   // own auth endpoints (/api/me …): never cached

  const sameOrigin = url.origin === self.location.origin;
  const isShellDoc = request.mode === 'navigate' || (sameOrigin && /\/(index\.html)?$/.test(url.pathname));
  if (sameOrigin && isShellDoc) { event.respondWith(networkFirst(event)); return; }
  if (sameOrigin && url.pathname.endsWith('/sw.js')) return;
  if (sameOrigin && url.pathname.endsWith('.js')) { event.respondWith(networkFirstAsset(event)); return; }
  if (sameOrigin) { event.respondWith(staleWhileRevalidate(request, SHELL_CACHE)); return; }
  if (CACHEABLE_CDN.has(url.hostname)) { event.respondWith(staleWhileRevalidate(request, RUNTIME_CACHE)); return; }
  // Everything else: default browser behaviour.
});

// Notifications are shown through this worker (phones refuse `new Notification()` in the page).
// Tapping one focuses the open app (or opens it) and tells the page which notification it was.
self.addEventListener('notificationclick', (event) => {
  const tag = (event.notification && event.notification.data && event.notification.data.tag) || event.notification.tag || '';
  event.notification.close();
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = all.find((c) => 'focus' in c);
    if (client) { await client.focus(); client.postMessage({ type: 'su3rah-notif-click', tag }); return; }
    if (self.clients.openWindow) await self.clients.openWindow('./');
  })());
});
