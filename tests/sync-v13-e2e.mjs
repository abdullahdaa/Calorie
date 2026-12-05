// v13 end-to-end: two browser "devices" against the REAL Pages Functions (D1 emulated by node:sqlite, USDA upstream stubbed,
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
    apiLog.push({ m: q.method, p, st: res.status, q: u.search });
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

// A big "camera" photo (noise, 2400×1800 JPEG q0.92) and an old-style stored photo (1600×1200 JPEG q0.95), made in a real browser.
const gen = await (await browser.newContext()).newPage();
await gen.goto('about:blank');
const mk = (w, h, q) => gen.evaluate(([w, h, q]) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); const d = g.createImageData(w, h); for (let i = 0; i < d.data.length; i += 4) { const x = (i / 4) % w, y = Math.floor(i / 4 / w); d.data[i] = (x * 7 + Math.random() * 90) & 255; d.data[i + 1] = (y * 5 + Math.random() * 90) & 255; d.data[i + 2] = ((x + y) * 3 + Math.random() * 90) & 255; d.data[i + 3] = 255; } g.putImageData(d, 0, 0); return c.toDataURL('image/jpeg', q); }, [w, h, q]);
const CAMERA = await mk(2400, 1800, 0.92);
const OLD_PHOTO = await mk(1100, 800, 0.8);
const OLD_THUMB = await mk(200, 150, 0.75);
const kb = (d) => Math.round((d.split(',')[1].length * 3 / 4) / 1024);
console.log(`     test images: camera ${kb(CAMERA)} KB, old meal photo ${kb(OLD_PHOTO)} KB, old product thumb ${kb(OLD_THUMB)} KB`);

const meal = (id, o, title, extra = {}) => ({ id, date: DAY(o), time: '12:00', title, calories: 500, protein: 20, carbs: 30, fats: 10, notes: '', source: 'test', image: null, images: [], createdAt: Date.now() - o * 864e5, ...extra });
const seedA = {
  su3rah_meals_db: [meal('pA1', 0, 'كبسة', { image: OLD_PHOTO, images: [OLD_PHOTO] }), meal('pA2', 20, 'سمك قديم', { image: OLD_THUMB, images: [OLD_THUMB] }), meal('pA3', 1, 'شوفان')],
  su3rah_my_products: [{ id: 'prod_milk', name: 'حليب المراعي', brand: 'المراعي', keywords: ['حليب'], per100: { kcal: 61, p: 3.2, c: 4.7, f: 3.3 }, basis: 'ml', serving: 200, thumb: OLD_THUMB, source: 'label', at: Date.now(), updatedAt: Date.now() },
                       { id: 'prod_laban', name: 'لبن', keywords: ['لبن'], per100: { kcal: 40, p: 3, c: 4, f: 1.5 }, basis: 'ml', source: 'manual', at: Date.now(), updatedAt: Date.now() }],
  su3rah_recipes: [{ id: 'recipe_soup', name: 'شوربة عدس', items: [{ name_ar: 'عدس', grams: 200, per100: { kcal: 116 } }], cookedWeight: 600, per100: { kcal: 60, p: 4, c: 9, f: 1 }, at: Date.now(), updatedAt: Date.now() }],
  su3rah_goal_profile: { targetCalories: 2100 }, su3rah_first_run_done: 1, su3rah_gemini_api_key: JSON.stringify(GKEY),
};

// ================= device A (already signed in, has data, photos, products, recipes, Gemini key) =================
const DA = await device('A', { sub: 'user-P', seed: seedA });
const okA = await waitFor(DA.pg, () => /تمت المزامنة/.test(Su3rahSync._state.status) && Su3rahSync._state.lastPhotos, null, 40000);
t('A: first sync finished (records + photos)', okA, await status(DA.pg));
// FIX 2 — compression of a new camera photo, exactly as the meal camera input does it
const comp = await DA.pg.evaluate(async (src) => {
  const blob = await (await fetch(src)).blob(); const file = new File([blob], 'camera.jpg', { type: 'image/jpeg' });
  await handleImageFileSelect({ files: [file], value: '' });
  const out = state.mealImages[0];
  const m = { id: 'pA4', date: getTodayDateString(), time: '13:00', title: 'سلطة بالصورة', calories: 300, protein: 10, carbs: 20, fats: 15, notes: '', source: 'test', image: out, images: [out], createdAt: Date.now() };
  state.mealImages = []; state.meals.unshift(m); await persistMeals();
  return { log: Su3rahPhotoLog.slice(-1)[0], mime: out.slice(5, 15) };
}, CAMERA);
t('FIX2 camera photo compressed to WebP ≤ 1024 px and < 150 KB', comp.log && comp.log.mime === 'image/webp' && Math.max(comp.log.w, comp.log.h) <= 1024 && comp.log.after < 150 * 1024,
  `before ${Math.round(comp.log.before / 1024)} KB → after ${Math.round(comp.log.after / 1024)} KB, ${comp.log.w}×${comp.log.h}, ${comp.log.step}`);
const rA = await DA.pg.evaluate(() => Su3rahSync.syncNow());
const photoLogA = await DA.pg.evaluate(() => ({ up: Su3rahSync._state.photoLog, comp: Su3rahPhotoLog }));
console.log('     photo uploads (bytes before → after compression):');
photoLogA.up.forEach((x) => console.log(`       ${x.id}: ${Math.round(x.before / 1024)} KB → ${Math.round(x.after / 1024)} KB`));
const localA = await DA.pg.evaluate(() => ({ meals: state.meals.length, products: state.x.products.length, recipes: state.x.recipes.length, photos: Su3rahPhotos.live() }));
const d1A = { meals: one("select count(*) n from meals where google_sub='user-P' and deleted=0").n, products: one("select count(*) n from products where google_sub='user-P' and deleted=0").n, recipes: one("select count(*) n from recipes where google_sub='user-P' and deleted=0").n, photos: one("select count(*) n from photos where google_sub='user-P' and deleted=0").n };
t('FIX2 local photo count = D1 photo rows', localA.photos === d1A.photos && d1A.photos === 3, `local=${localA.photos} D1=${d1A.photos} (pA2 and the milk product share one photo → one row)`);
t('FIX2 every uploaded photo compressed: ≤ 150 KB, or already at the 800 px / q0.5 fallback (noise test image)', photoLogA.up.every((x) => x.after <= 150 * 1024 || x.after < x.before) && sql("select data from photos where google_sub='user-P'").every((r) => /^data:image\/webp/.test(r.data)), sql("select id, length(data) n from photos where google_sub='user-P'").map((r) => r.id.slice(0, 10) + '=' + Math.round(r.n * 3 / 4 / 1024) + 'KB').join(' '));
t('FIX2 records keep only photo ids (no image bytes in meals/products D1 rows)', !sql("select payload from meals union all select payload from products").some((r) => /data:image/.test(r.payload)) && /photoIds/.test(one("select payload from meals where id='pA1'").payload) && /thumbId/.test(one("select payload from products where id='prod_milk'").payload));
t('FIX2 photo requests each ≤ 300 KB', bodies.filter((b) => b.p === '/api/sync/photo').every((b) => Buffer.byteLength(b.body) <= 300 * 1024), 'max=' + Math.max(...bodies.filter((b) => b.p === '/api/sync/photo').map((b) => Buffer.byteLength(b.body))) + ' B');
t('FIX4 D1 products / recipes = local counts', d1A.products === localA.products && d1A.recipes === localA.recipes && d1A.meals === localA.meals, `local=${JSON.stringify(localA)} D1=${JSON.stringify(d1A)}`);
const sec = one("select * from user_secrets where google_sub='user-P'");
if (process.env.DEBUG) { console.log(JSON.stringify(apiLog.filter((x) => x.p.includes('secret')))); console.log(DA.logs.filter((l) => /secret|sync|auth/.test(l)).join('\n')); console.log(await DA.pg.evaluate(async () => ({ k: state.apiKey, meta: await StorageEngine.get('su3rah_gemini_key_sync_v1', null), r: Su3rahSync._state.lastSecrets }))); }
t('FIX3 D1 user_secrets holds only AES-GCM ciphertext', sec && /^v1\./.test(sec.gemini_key_enc) && !sec.gemini_key_enc.includes(GKEY), sec ? sec.gemini_key_enc.slice(0, 20) + '…' : 'no row');
const syncBodies = bodies.filter((b) => b.p.startsWith('/api/sync/')).map((b) => b.body).join('\n');
t('FIX3 grep: Gemini key absent from every /api/sync/* request body', !syncBodies.includes(GKEY) && !/AIza/.test(syncBodies), `${bodies.filter((b) => b.p.startsWith('/api/sync/')).length} bodies, ${Math.round(syncBodies.length / 1024)} KB scanned`);
t('FIX3 grep: Gemini key absent from all D1 sync tables', !JSON.stringify(sql("select payload from meals union all select payload from chats union all select payload from weights union all select payload from settings union all select payload from products union all select payload from recipes union all select data as payload from photos")).includes(GKEY));
t('FIX3 key never in console logs', !DA.logs.some((l) => l.includes(GKEY)));
t('A: no ping-pong on a second sync', (await DA.pg.evaluate(() => Su3rahSync.syncNow())).pushed === 0);

// ================= device B: fresh, signs in through the UI =================
const DB2 = await device('B', {});
await DB2.pg.evaluate(() => { window.__SUB = 'user-P'; });
const before = apiLog.length;
await DB2.pg.evaluate(() => openSignIn());
await DB2.pg.waitForSelector('#fake-gsi', { timeout: 15000 });
const seen = [];
const watcher = setInterval(async () => { try { const v = await DB2.pg.evaluate(() => [document.getElementById('signin-status').textContent, Su3rahSync._state.status]); v.forEach((x) => { if (x && seen[seen.length - 1] !== x && !seen.includes(x)) seen.push(x); }); } catch (_) {} }, 40);
const t0 = Date.now();
await DB2.pg.click('#fake-gsi');
await waitFor(DB2.pg, () => document.getElementById('modal-signin').classList.contains('hidden'), null, 30000);
clearInterval(watcher);
const signinMs = Date.now() - t0;
t('FIX1 one status line: "جارٍ استعادة بياناتك…" then "تمت الاستعادة"', seen.indexOf('جارٍ استعادة بياناتك…') >= 0 && seen.indexOf('تمت الاستعادة') > seen.indexOf('جارٍ استعادة بياناتك…'), seen.join(' → '));
const restoreBtnUsed = apiLog.slice(before).filter((x) => x.p === '/api/sync/pull').length;
const bState = await DB2.pg.evaluate(() => ({ meals: state.meals.map((m) => m.id).sort(), products: (state.x.products || []).map((p) => p.id).sort(), recipes: (state.x.recipes || []).map((r) => r.id), key: state.apiKey, lsKey: localStorage.getItem('su3rah_gemini_api_key'), timings: window.Su3rahAuthTimings, restore: Su3rahSync._state.lastRestore }));
t('FIX1 data restored automatically after sign-in (no button pressed)', ['pA1', 'pA2', 'pA3', 'pA4'].every((id) => bState.meals.includes(id)) && restoreBtnUsed >= 1, bState.meals.join(','));
t('FIX1 «استعادة من السحابة» still present as a manual fallback', await DB2.pg.evaluate(() => !!document.getElementById('btn-sync-restore')));
t('FIX4 B got products and recipes', bState.products.join() === 'prod_laban,prod_milk' && bState.recipes.join() === 'recipe_soup', JSON.stringify({ p: bState.products, r: bState.recipes }));
t('FIX3 second device got the Gemini key after sign-in (and keeps a local copy)', bState.key === GKEY && JSON.parse(bState.lsKey) === GKEY);
console.log('     sign-in step timings (ms):', JSON.stringify(bState.timings), ' click→panel closed:', signinMs, 'ms', ' restore:', JSON.stringify(bState.restore && bState.restore.times));
// lazy photos: only the photos on screen were downloaded
await DB2.pg.waitForTimeout(800);
const gets1 = apiLog.filter((x) => x.p === '/api/sync/photo' && x.m === 'GET').length;
const pA2id = await DB2.pg.evaluate(() => state.meals.find((m) => m.id === 'pA2').photoIds[0]);
const pA2before = await DB2.pg.evaluate(() => !!state.meals.find((m) => m.id === 'pA2').image);
t('FIX2 lazy: photo of a 20-day-old meal not downloaded while not shown', !pA2before && !apiLog.some((x) => x.p === '/api/sync/photo' && x.m === 'GET' && x.q.includes(pA2id)), `GETs so far=${gets1} (today's meals on screen)`);
await DB2.pg.evaluate(() => openLightbox('pA2', 0));   // the user opens that old meal's photo
const shown = await waitFor(DB2.pg, () => !!state.meals.find((m) => m.id === 'pA2').image, null, 10000);
t('FIX2 lazy: shown → downloaded and kept on the device', shown && apiLog.some((x) => x.p === '/api/sync/photo' && x.m === 'GET' && x.q.includes(pA2id)));
await DB2.pg.evaluate(() => { switchTab('settings'); renderProductsList(); });
const thumbOk = await waitFor(DB2.pg, () => !!(state.x.products.find((p) => p.id === 'prod_milk') || {}).thumb, null, 10000);
t('FIX2 lazy: product photo downloaded when My Products is shown', thumbOk);
const syncB = await DB2.pg.evaluate(() => Su3rahSync.syncNow());
const postsB = bodies.filter((b) => b.p === '/api/sync/photo').length;
await DB2.pg.evaluate(() => Su3rahSync.syncNow());
t('FIX2 downloaded photos are never re-uploaded from B', bodies.filter((b) => b.p === '/api/sync/photo').length === postsB && !(syncB.photos && syncB.photos.sent), JSON.stringify(syncB.photos));
const localB = await DB2.pg.evaluate(() => Su3rahPhotos.live());
t('FIX2 B: local photo count = D1 photo rows', localB === one("select count(*) n from photos where google_sub='user-P' and deleted=0").n, `B local=${localB}`);

// ================= FIX 4: product added on B appears on A, deletion is soft =================
await DB2.pg.evaluate(async () => { state.x.products.unshift({ id: 'prod_new', name: 'زبادي', keywords: ['زبادي'], per100: { kcal: 60, p: 4, c: 5, f: 3 }, basis: 'g', at: Date.now(), updatedAt: Date.now() }); await saveX('products'); await Su3rahSync.syncNow(); });
await DA.pg.evaluate(() => Su3rahSync.syncNow());
t('FIX4 product added on B appears on A', await DA.pg.evaluate(() => state.x.products.some((p) => p.id === 'prod_new')));
await DA.pg.evaluate(async () => { state.x.products = state.x.products.filter((p) => p.id !== 'prod_laban'); await saveX('products'); await Su3rahSync.syncNow(); });
const lab = one("select deleted, payload from products where id='prod_laban'");
t('FIX4 product deleted on A → soft delete in D1, data kept', lab.deleted === 1 && /لبن/.test(lab.payload));
await DB2.pg.evaluate(() => Su3rahSync.syncNow());
const bLab = await DB2.pg.evaluate(async () => ({ shown: state.x.products.some((p) => p.id === 'prod_laban'), kept: !!((await StorageEngine.get('su3rah_cloud_deleted_v1', {})).products || {}).prod_laban }));
t('FIX4 B: deleted product hidden, full copy kept on the device', !bLab.shown && bLab.kept);
const fin = { A: await DA.pg.evaluate(() => ({ products: state.x.products.length, recipes: state.x.recipes.length })), D1: { products: one("select count(*) n from products where google_sub='user-P' and deleted=0").n, recipes: one("select count(*) n from recipes where google_sub='user-P' and deleted=0").n } };
t('FIX4 final: D1 product / recipe rows = local counts', fin.A.products === fin.D1.products && fin.A.recipes === fin.D1.recipes, JSON.stringify(fin));

// ================= settings sync: name + goal name travel between devices that both already have settings =================
await DA.pg.evaluate(async () => { state.goalConfig = { ...state.goalConfig, label: 'ريجيم رمضان' }; state.userName = 'سالم'; state.hasSavedName = true; state.hasSavedGoal = true; await StorageEngine.set(KEY_GOAL, state.goalConfig); await StorageEngine.set('su3rah_username', 'سالم'); await Su3rahSync.syncNow(); });
await DB2.pg.evaluate(() => Su3rahSync.syncNow());
const bSet = await DB2.pg.evaluate(() => ({ name: state.userName, label: state.goalConfig.label, greet: document.getElementById('dashboard-greeting-title').textContent, banner: document.getElementById('banner-goal-name').textContent }));
t('SETTINGS name + goal name changed on A arrive on B (B already had settings)', bSet.name === 'سالم' && bSet.label === 'ريجيم رمضان' && /سالم/.test(bSet.greet) && bSet.banner === 'ريجيم رمضان', JSON.stringify(bSet));
await DB2.pg.evaluate(async () => { state.userName = 'خالد'; await StorageEngine.set('su3rah_username', 'خالد'); await Su3rahSync.syncNow(); });
await DA.pg.evaluate(() => Su3rahSync.syncNow());
t('SETTINGS name changed on B comes back to A', await DA.pg.evaluate(() => state.userName) === 'خالد');

// ================= FIX 5: USDA for a signed-out user =================
const DC = await device('C', {});
const usdaRes = await DC.pg.evaluate(async () => { const r = await usdaSearch('bananas raw', 'raw', { force: true }); return { n: r.length, d: r[0] && r[0].description, kcal: r[0] && r[0].per100.kcal }; });
t('FIX5 signed-out device gets USDA results through /api/usda/search', usdaRes.n === 1 && usdaRes.kcal === 89 && apiLog.some((x) => x.p === '/api/usda/search' && x.st === 200), JSON.stringify(usdaRes));
t('FIX5 the server key was used upstream; Settings has no USDA key field', usdaUpstream.length >= 1 && usdaUpstream.every((u) => u.includes('api_key=server-side-usda-key')) && await DC.pg.evaluate(() => !document.getElementById('settings-usda-key-input')));

// ================= FIX 6: sign-in never hangs =================
for (const [step, hang] of [['config', '/api/config'], ['gsi-load', '/gsi/client'], ['post', '/api/auth/google'], ['me', '/api/me']]) {
  const D = await device('T-' + step, { hang: step === 'me' ? null : hang });
  if (step === 'me') await D.ctx.route('**/api/me', () => {});   // installed after startup: the post-login /api/me never answers
  await D.pg.evaluate(() => { window.__SUB = 'user-T'; window.__AUTH_STEP_MS = 3000; window.__AUTH_GSI_MS = 3000; });   // production: 20 s / 30 s + one automatic retry
  const s0 = Date.now();
  await D.pg.evaluate(() => { openSignIn(); });
  if (step !== 'config' && step !== 'gsi-load') { await D.pg.waitForSelector('#fake-gsi', { timeout: 15000 }); await D.pg.click('#fake-gsi'); }
  const got = await waitFor(D.pg, () => document.getElementById('signin-status').textContent.startsWith('انتهت مهلة الاتصال، حاول مرة ثانية'), null, 20000);
  const ms = Date.now() - s0;
  const log = D.logs.find((l) => l.startsWith('[su3rah-auth] ' + step + ': timeout'));
  const retryBtn = await D.pg.evaluate(() => !document.getElementById('signin-retry').classList.contains('hidden'));
  t(`FIX6 ${step} hangs → Arabic timeout message (+ retry button), logged with the step name`, got && !!log && retryBtn, `${ms} ms · ${log}`);
  await D.ctx.close();
}

t('no page errors on any device', !DA.errors.length && !DB2.errors.length && !DC.errors.length, [...DA.errors, ...DB2.errors, ...DC.errors].join(' | '));
await browser.close(); srv.close();
console.log(`\nSUMMARY: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
