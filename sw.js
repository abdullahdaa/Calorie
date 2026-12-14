/* سُعرة — Service Worker (app-shell cache) — V10
 * - index.html / navigations: network-first (updates arrive immediately), cache fallback offline.
 * - Other same-origin files + fonts / Tailwind / barcode-reader CDN (ZXing, pinned 0.1.5): stale-while-revalidate.
 * - API calls are NEVER intercepted or cached: Gemini (googleapis.com — Interactions API, generateContent, Live), USDA (api.nal.usda.gov),
 *   Open Food Facts, DeepSeek.
 * - This worker never touches IndexedDB or localStorage. It only deletes its OWN old caches.
 */
const VERSION = 'v17.12.0';
const SHELL_CACHE = `su3rah-shell-${VERSION}`;
const RUNTIME_CACHE = `su3rah-runtime-${VERSION}`;
const OWN_CACHE_PREFIXES = ['su3rah-shell-', 'su3rah-runtime-'];
const SHELL_FILES = ['./', './index.html', './manifest.json', './icon.png', './icon-512.png', './icon-maskable.png', './foods/home-dishes.js?v=11', './sync-merge.js?v=14', './sync-client.js?v=16', './friends.js?v=8', './social.js?v=2', './brand/wordmark-ivory.png', './brand/wm-body-ivory.png', './brand/wm-damma-ivory.png', './brand/damma.png', './badge-96.png'];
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
      .then((cache) => Promise.all(SHELL_FILES.map((u) => fetch(new Request(u, { cache: 'reload' })).then(plain).then((r) => (r && r.ok ? cache.put(u, r) : null)).catch(() => {}))))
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
// Safari refuses a page that a service worker answers with a redirected response («تعذّر الوصول»), so a copy that came
// through a redirect is re-wrapped as a plain response before it is stored or served.
async function plain(res) {
  if (!res || !res.redirected) return res;
  const body = await res.blob();
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}
// When the network can't be reached and nothing is cached yet, show سُعرة's own small page instead of the browser's error.
function offlinePage() {
  const html = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>سُعرة</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f0e0c;color:#efe6d6;'
    + 'font-family:-apple-system,system-ui,sans-serif;text-align:center;padding:24px}h1{font-size:22px;margin:0 0 10px}p{opacity:.75;margin:0 0 22px;line-height:1.7}'
    + 'button{background:#efe6d6;color:#0f0e0c;border:0;border-radius:14px;padding:12px 26px;font-size:16px;font-weight:600}</style></head><body><div>'
    + '<h1>تعذّر الوصول إلى سُعرة الآن</h1><p>يبدو أن الاتصال بالإنترنت ضعيف أو أن الشبكة تحجب الموقع.<br>جرّب شبكة أخرى (بيانات الجوال أو الواي فاي) ثم أعد المحاولة.</p>'
    + '<button onclick="location.reload()">إعادة المحاولة</button></div></body></html>';
  return new Response(html, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}
async function networkFirst(event) {
  const request = event.request;
  const cache = await caches.open(SHELL_CACHE);
  const cached = await plain((await cache.match('./index.html')) || (await cache.match('./')));
  // Only the app itself (/ or /index.html) is stored as the cached app page. Other pages (privacy, update) are never
  // stored under that name and never replaced by the cached app page while the network is up.
  const isApp = /\/(index\.html)?$/.test(new URL(request.url).pathname);
  const net = fetch(request, { cache: 'no-store' }).then(plain).then((fresh) => { if (isApp && fresh && fresh.ok) cache.put('./index.html', fresh.clone()).catch(() => {}); return fresh; });
  const fallback = () => cached || (request.mode === 'navigate' ? offlinePage() : Response.error());
  if (!isApp) { try { return await net; } catch (err) { return fallback(); } }
  try { return await raceWithCache(event, net, cached); } catch (err) { return fallback(); }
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
  if (sameOrigin && (url.pathname.endsWith('/sw.js') || url.pathname.endsWith('/version.json'))) return;
  if (sameOrigin && url.pathname.endsWith('.js')) { event.respondWith(networkFirstAsset(event)); return; }
  if (sameOrigin) { event.respondWith(staleWhileRevalidate(request, SHELL_CACHE)); return; }
  if (CACHEABLE_CDN.has(url.hostname)) { event.respondWith(staleWhileRevalidate(request, RUNTIME_CACHE)); return; }
  // Everything else: default browser behaviour.
});

// Notifications are shown through this worker (phones refuse `new Notification()` in the page).
// Tapping one focuses the open app (or opens it) and tells the page which notification it was.
self.addEventListener('notificationclick', (event) => {
  const data = (event.notification && event.notification.data) || {};
  const tag = data.tag || event.notification.tag || '';
  event.notification.close();
  if (event.action === 'later') return; // «لاحقاً»: just close it.
  const wantsAdd = event.action === 'add' || (!event.action && data.action === 'add');
  const wantsFriends = !event.action && data.action === 'friends';
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = all.find((c) => 'focus' in c);
    if (client) {
      await client.focus();
      client.postMessage({ type: 'su3rah-notif-click', tag });
      if (wantsAdd) client.postMessage({ type: 'su3rah-open-add' });
      if (wantsFriends) client.postMessage({ type: 'su3rah-open-friends' });
      return;
    }
    if (self.clients.openWindow) await self.clients.openWindow(wantsAdd ? './?add=1' : wantsFriends ? './?friends=1' : './');
  })());
});

// Reminders sent by the server (Web Push), so they arrive even when the app is closed.
// When the app is open on screen, the page shows its own quiet toast instead of a system notification.
self.addEventListener('push', (event) => {
  let msg = {};
  try { msg = event.data ? event.data.json() : {}; } catch (_) { msg = { body: event.data ? event.data.text() : '' }; }
  const title = msg.title || 'سُعرة';
  const body = msg.body || '';
  const tag = msg.tag || 'su3rah-reminder';
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const visible = all.find((c) => c.visibilityState === 'visible');
    // A test notification is always shown as a real system notification, even with the app on screen.
    if (visible && msg.key !== 'test') { visible.postMessage({ type: 'su3rah-push', msg: { ...msg, title, body, tag } }); return; }
    const opts = {
      body, tag, lang: 'ar', dir: 'rtl',
      icon: './icon-512.png', badge: './badge-96.png',
      vibrate: [70, 40, 70], renotify: true, timestamp: Date.now(),
      data: { tag, action: msg.action || 'open', key: msg.key || '', day: msg.day || '' },
    };
    if (msg.action === 'add') opts.actions = [{ action: 'add', title: 'سجّل وجبة' }, { action: 'later', title: 'لاحقاً' }];
    await self.registration.showNotification(title, opts);
  })());
});

// The browser may replace an expired subscription: tell the server about the new one.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    try {
      const keyRes = await fetch('/api/push/key', { cache: 'no-store' });
      if (!keyRes.ok) return;
      const { publicKey } = await keyRes.json();
      const raw = atob(publicKey.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((publicKey.length + 3) % 4));
      const appKey = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) appKey[i] = raw.charCodeAt(i);
      const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey });
      await fetch('/api/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subscription: sub.toJSON(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone, plan: [] }) });
    } catch (_) {}
  })());
});
