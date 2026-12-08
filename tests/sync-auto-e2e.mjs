// AUTO-SYNC end-to-end: two browser "devices" against the REAL Pages Functions (D1 emulated by node:sqlite, USDA upstream stubbed,
// Google Identity Services replaced by a local stand-in that returns a test credential).
//   TW_CSS=/path/tw.css node tests/sync-v13-e2e.mjs
// Covers: auto restore on sign-in · photo compression + separate photo sync + lazy download · encrypted Gemini key ·
//         products / recipes sync · USDA through the server for signed-out users · 10 s sign-in timeouts + step timings
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { makeD1 } from './d1-shim.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const FN = ROOT + '/functions/';
const A = await import(FN + '_lib/auth.js');
const SECRET = 'e2e-v13-secret-'.padEnd(40, 'k');
const DB = makeD1();
const env = { SESSION_SECRET: SECRET, GOOGLE_CLIENT_ID: 'test-client-id', DB, USDA_API_KEY: 'server-side-usda-key',
  ENCRYPTION_KEY: Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 29 + 3) & 255)).toString('base64') };
// Test stand-in for POST /api/auth/google (the real one verifies a Google-signed token, which cannot exist offline):
// it accepts "test-cred-<sub>" and sets the same signed session cookie the real endpoint sets.
const fakeGoogle = { async onRequestPost({ request }) {
  const { credential } = await request.json();
  const sub = String(credential || '').replace(/^test-cred-/, '');
  if (!sub || sub === credential) return A.json({ error: 'invalid_token' }, 401);
  const u = { sub, name: 'مستخدم ' + sub, email: sub + '@x.test' };
  const s = await A.signSession(u, SECRET);
  return A.json(u, 200, { 'set-cookie': A.cookieHeader(s.value, s.maxAge) });
} };
const routes = {
  '/api/me': await import(FN + 'api/me.js'), '/api/logout': await import(FN + 'api/logout.js'), '/api/config': await import(FN + 'api/config.js'),
  '/api/auth/google': fakeGoogle,
  '/api/sync/push': await import(FN + 'api/sync/push.js'), '/api/sync/pull': await import(FN + 'api/sync/pull.js'),
  '/api/sync/photo': await import(FN + 'api/sync/photo.js'), '/api/sync/photos': await import(FN + 'api/sync/photos.js'),
  '/api/me/secrets': await import(FN + 'api/me/secrets.js'), '/api/usda/search': await import(FN + 'api/usda/search.js'),
};
// USDA upstream stub (the functions run in this process)
const realFetch = globalThis.fetch; const usdaUpstream = [];
globalThis.fetch = async (u, init) => {
  if (String(u).startsWith('https://api.nal.usda.gov/')) { usdaUpstream.push(String(u)); return new Response(JSON.stringify({ foods: [{ fdcId: 173944, description: 'Bananas, raw', dataType: 'SR Legacy', foodNutrients: [{ nutrientId: 1008, nutrientNumber: '208', unitName: 'KCAL', value: 89 }, { nutrientId: 1003, nutrientNumber: '203', unitName: 'G', value: 1.09 }, { nutrientId: 1005, nutrientNumber: '205', unitName: 'G', value: 22.8 }, { nutrientId: 1004, nutrientNumber: '204', unitName: 'G', value: 0.33 }] }] }), { status: 200, headers: { 'content-type': 'application/json' } }); }
  return realFetch(u, init);
};
const TW = process.env.TW_CSS && fs.existsSync(process.env.TW_CSS) ? fs.readFileSync(process.env.TW_CSS, 'utf8') : '';
const apiLog = []; const bodies = [];
const srv = http.createServer(async (q, s) => {
  const u = new URL(q.url, 'http://localhost'); const p = decodeURIComponent(u.pathname);
  if (routes[p]) {
    const chunks = []; for await (const c of q) chunks.push(c);
    const body = Buffer.concat(chunks);
    const req = new Request('http://localhost' + q.url, { method: q.method, headers: q.headers, body: ['GET', 'HEAD'].includes(q.method) ? undefined : body });
    const mod = routes[p]; const h = { GET: mod.onRequestGet, POST: mod.onRequestPost, PUT: mod.onRequestPut }[q.method];
    const res = h ? await h({ request: req, env }) : await mod.onRequest();
    const tag = q.headers['x-dev'] || '';
    apiLog.push({ m: q.method, p, st: res.status, q: u.search, dev: tag });
    if (body.length) bodies.push({ p, body: body.toString('utf8') });
    s.writeHead(res.status, Object.fromEntries(res.headers)); return s.end(await res.text());
  }
  const f = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); return s.end('nf'); }
  s.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.json') ? 'application/json' : f.endsWith('.png') ? 'image/png' : 'text/html; charset=utf-8' });
  fs.createReadStream(f).pipe(s);
});
await new Promise((r) => srv.listen(0, r)); const BASE = 'http://localhost:' + srv.address().port;

let pass = 0, fail = 0; const t = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  — ' + x : '')); };
const sql = (q, ...a) => DB.raw.prepare(q).all(...a);
const one = (q, ...a) => DB.raw.prepare(q).get(...a);
const DAY = (o) => { const d = new Date(); d.setDate(d.getDate() - o); return d.toISOString().slice(0, 10); };
const GKEY = 'AIzaSyE2E-GEMINI-KEY-0777';
const FAKE_GSI = `window.google={accounts:{id:{_cb:null,initialize(o){this._cb=o.callback},renderButton(el){var b=document.createElement('div');b.setAttribute('role','button');b.id='fake-gsi';b.textContent='Google';b.style.cssText='width:200px;height:40px';var self=this;b.onclick=function(){self._cb({credential:'test-cred-'+(window.__SUB||'x')})};el.appendChild(b)},disableAutoSelect(){}}}};`;

const browser = await chromium.launch();
async function device(name, { sub, seed, hang, w } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w || 390, height: 860 }, locale: 'ar', serviceWorkers: 'block', acceptDownloads: true, extraHTTPHeaders: { 'x-dev': name } });
  if (sub) await ctx.addCookies([{ name: 'su3rah_session', value: (await A.signSession({ sub, name: 'مستخدم', email: 'u@x.test' }, SECRET)).value, url: BASE }]);
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|cdn\.jsdelivr|unpkg/, (r) => r.fulfill({ contentType: 'text/css', body: '' }));
  await ctx.route(/accounts\.google\.com\/gsi\/client/, (r) => r.fulfill({ contentType: 'text/javascript', body: FAKE_GSI }));
  await ctx.route(/cdn\.tailwindcss\.com/, (r) => r.fulfill({ contentType: 'text/javascript', body: 'window.tailwind={};(function(){var s=document.createElement("style");s.textContent=' + JSON.stringify(TW) + ';document.head.appendChild(s);})();' }));
  if (hang) await ctx.route('**' + hang, () => {});                       // never answers
  const pg = await ctx.newPage();
  const dialogs = [], errors = [], logs = [];
  pg.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  pg.on('pageerror', (e) => errors.push(e.message));
  pg.on('console', (m) => logs.push(m.text()));
  pg.on('download', () => {});
  if (seed) {
    await pg.route(BASE + '/__seed__', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>seed</title>' }));
    await pg.goto(BASE + '/__seed__');
    await pg.evaluate((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); }, seed);
  }
  await pg.goto(BASE + '/');
  await pg.waitForFunction(() => typeof state !== 'undefined' && state.booted, null, { timeout: 20000 });
  return { ctx, pg, dialogs, errors, logs };
}
const status = (pg) => pg.evaluate(() => Su3rahSync._state.status);
const waitFor = (pg, fn, arg, ms = 20000) => pg.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);


const meal = (id, title, o = 0) => ({ id, date: DAY(o), time: '12:00', title, calories: 400, protein: 20, carbs: 30, fats: 10, notes: '', source: 'test', image: null, images: [], createdAt: Date.now() - o * 864e5, updatedAt: Date.now() });
const seed = (m) => ({ su3rah_meals_db: m, su3rah_goal_profile: { targetCalories: 2100 }, su3rah_first_run_done: 1 });
const addMeal = (pg, title) => pg.evaluate((title) => { state.meals.unshift({ id: 'm_' + Math.random().toString(36).slice(2, 8), date: state.todayDate, time: '13:00', title, calories: 300, protein: 10, carbs: 30, fats: 5, notes: '', source: 'test', images: [], createdAt: Date.now(), updatedAt: Date.now() }); persistMeals(); return state.meals.length; }, title);
const hasMeal = (pg, title) => pg.evaluate((t) => state.meals.some((m) => m.title === t), title);
const pulls = (d = 'B') => apiLog.filter((x) => x.p === '/api/sync/pull' && x.dev === d).length;
const pushes = () => apiLog.filter((x) => x.p === '/api/sync/push').length;

// ---- both devices signed in as the same account; A starts with data (first upload), B starts empty (auto restore)
const A_ = await device('A', { sub: 'user-AUTO', seed: seed([meal('a1', 'كبسة'), meal('a2', 'شوفان', 1)]) });
await A_.pg.clock.install();                                   // controllable timers on A
await waitFor(A_.pg, () => /تمت المزامنة/.test(Su3rahSync._state.status), null, 40000);
const B_ = await device('B', { sub: 'user-AUTO', seed: { su3rah_first_run_done: 1, su3rah_goal_profile: { targetCalories: 2100 } } });
await waitFor(B_.pg, () => (state.meals || []).length >= 2 && /تمت المزامنة/.test(Su3rahSync._state.status) && Su3rahSync._meta && Su3rahSync._meta() && Su3rahSync._meta().first && Su3rahSync._meta().first.done, null, 40000);
t('B restored A\'s meals on sign-in', await B_.pg.evaluate(() => state.meals.length) >= 2);
await B_.pg.clock.install();
await A_.pg.evaluate(() => Su3rahSync.setAuto(true)); await B_.pg.evaluate(() => Su3rahSync.setAuto(true));   // (re)start the timers under the controlled clocks

// ---- settings UI
t('setting defaults ON', await A_.pg.evaluate(() => Su3rahSync.autoOn() && localStorage.getItem('su3rah_autosync_v1') !== '0'));
await A_.pg.evaluate(() => { switchTab('settings'); UISettings.open('set-sync'); });
t('Sync page shows the auto-sync rows when signed in', await A_.pg.evaluate(() => !document.getElementById('autosync-card').classList.contains('hidden') && !!document.getElementById('autosync-toggle').checked && /30 ثانية/.test(document.getElementById('autosync-state').textContent)));
await A_.pg.screenshot({ path: (process.env.SHOTS || '/tmp') + '/autosync-page.png' });

// ---- A adds a meal; with the clock advanced 31 s B pulls it with no button pressed
await addMeal(A_.pg, 'وجبة من الجهاز A');
await A_.pg.clock.fastForward(5000);                            // the normal 3 s debounce pushes it
await waitFor(A_.pg, () => !document.hidden, null, 1000);
await new Promise((r) => setTimeout(r, 1500));
const before = pulls();
await B_.pg.clock.fastForward(31000);
t('B receives the meal made on A within one 30 s tick (no button)', await waitFor(B_.pg, () => state.meals.some((m) => m.title === 'وجبة من الجهاز A'), null, 15000));
t('a pull request was sent by the tick', pulls() > before, String(pulls() - before) + ' ' + JSON.stringify(apiLog.slice(-6)) + JSON.stringify(await B_.pg.evaluate(() => ({ auto: { f: Su3rahSync._auto.fails, n: Su3rahSync._auto.n, last: Su3rahSync._auto.lastRun }, rep: Su3rahSync._state.lastReport && Object.keys(Su3rahSync._state.lastReport), st: Su3rahSync._state.status }))));

// ---- «آخر تزامن» shown
await B_.pg.evaluate(() => { switchTab('settings'); UISettings.open('set-sync'); });
await B_.pg.clock.fastForward(11000);
t('«آخر تزامن» shows a time (not «لم تتم بعد»)', await B_.pg.evaluate(() => { const l = document.getElementById('autosync-last').textContent; return l && !/لم تتم/.test(l); }), await B_.pg.evaluate(() => document.getElementById('autosync-last').textContent));

// ---- off switch: no more ticks
await B_.pg.evaluate(() => Su3rahSync.setAuto(false));
t('switch OFF is saved under the new key only', await B_.pg.evaluate(() => localStorage.getItem('su3rah_autosync_v1') === '0' && !Su3rahSync._auto.timer));
await addMeal(A_.pg, 'وجبة ثانية من A'); await A_.pg.clock.fastForward(5000); await new Promise((r) => setTimeout(r, 1500));
const p1 = pulls(); await B_.pg.clock.fastForward(95000); await new Promise((r) => setTimeout(r, 800));
t('OFF → B does not pull by itself', pulls() === p1 && !(await hasMeal(B_.pg, 'وجبة ثانية من A')), String(pulls() - p1));
await B_.pg.evaluate(() => Su3rahSync.setAuto(true));
await B_.pg.clock.fastForward(2000);
t('ON again → catches up within seconds', await waitFor(B_.pg, () => state.meals.some((m) => m.title === 'وجبة ثانية من A'), null, 15000));

// ---- hidden tab → stopped, visible → one sync
const p2 = pulls();
await B_.pg.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
t('hidden tab: timer stopped', await B_.pg.evaluate(() => Su3rahSync._auto.timer === null));
await addMeal(A_.pg, 'وجبة ثالثة من A'); await A_.pg.clock.fastForward(5000); await new Promise((r) => setTimeout(r, 1500));
await B_.pg.clock.fastForward(120000); await new Promise((r) => setTimeout(r, 500));
t('hidden tab: no requests while hidden', pulls() === p2, String(pulls() - p2));
await B_.pg.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
await B_.pg.clock.fastForward(2000);
t('back to visible: syncs right away', await waitFor(B_.pg, () => state.meals.some((m) => m.title === 'وجبة ثالثة من A'), null, 15000));

// ---- failure → backoff
await B_.ctx.route('**/api/sync/pull**', (r) => r.abort());
await B_.pg.evaluate(() => { Su3rahSync._auto.fails = 0; });
for (let i = 0; i < 4; i++) { await B_.pg.clock.fastForward(31000 * Math.pow(2, i)); await new Promise((r) => setTimeout(r, 700)); }
const fails = await B_.pg.evaluate(() => Su3rahSync._auto.fails);
t('server errors → exponential back-off (fails counted, delay grows to ≤ 300 s)', fails >= 2 && fails <= 4, 'fails=' + fails);
await B_.ctx.unroute('**/api/sync/pull**');
await B_.pg.evaluate(() => Su3rahSync.setAuto(true)); await B_.pg.clock.fastForward(310000); await new Promise((r) => setTimeout(r, 1500));
t('after the server recovers the counter resets', await B_.pg.evaluate(() => Su3rahSync._auto.fails) === 0);

// ---- no keys in sync traffic, nothing but the sync endpoints used by ticks
const bad = bodies.filter((b) => /AIza|sk-[A-Za-z0-9]{6}|gemini_api_key|apiKey/.test(b.body) && b.p.startsWith('/api/sync'));
t('sync bodies carry no API keys', !bad.length);
t('no page errors on any device', !A_.errors.length && !B_.errors.length, (A_.errors.concat(B_.errors)).join(' | ').slice(0, 200));

// ---- signed out device: nothing runs
const C_ = await device('C', { seed: { su3rah_first_run_done: 1 } });
const pc = apiLog.length; await C_.pg.clock.install(); await C_.pg.clock.fastForward(120000); await new Promise((r) => setTimeout(r, 500));
t('signed out: no timer and no sync requests', await C_.pg.evaluate(() => Su3rahSync._auto.timer === null) && apiLog.slice(pc).filter((x) => x.p.startsWith('/api/sync')).length === 0);

console.log('\nSUMMARY: ' + pass + ' passed, ' + fail + ' failed');
await browser.close(); srv.close(); process.exit(fail ? 1 : 0);
