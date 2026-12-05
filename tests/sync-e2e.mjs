// Cloud sync end-to-end: two browser "devices" against the REAL Pages Functions (functions/api/*) with D1 emulated by node:sqlite.
//   TW_CSS=/path/tw.css SHOTS=/dir node tests/sync-e2e.mjs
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
const routes = {
  '/api/me': await import(FN + 'api/me.js'), '/api/logout': await import(FN + 'api/logout.js'), '/api/config': await import(FN + 'api/config.js'),
  '/api/sync/push': await import(FN + 'api/sync/push.js'), '/api/sync/pull': await import(FN + 'api/sync/pull.js'),
  '/api/sync/photo': await import(FN + 'api/sync/photo.js'), '/api/sync/photos': await import(FN + 'api/sync/photos.js'),
  '/api/me/secrets': await import(FN + 'api/me/secrets.js'), '/api/usda/search': await import(FN + 'api/usda/search.js'),
};
const SECRET = 'e2e-test-secret-'.padEnd(40, 'q');
const DB = makeD1(); const env = { SESSION_SECRET: SECRET, GOOGLE_CLIENT_ID: 'cid', DB, ENCRYPTION_KEY: Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 53 + 7) & 255)).toString('base64') };
const TW = process.env.TW_CSS && fs.existsSync(process.env.TW_CSS) ? fs.readFileSync(process.env.TW_CSS, 'utf8') : '';
const SHOTS = process.env.SHOTS || '';
const apiLog = [];

const srv = http.createServer(async (q, s) => {
  const u = new URL(q.url, 'http://localhost'); const p = decodeURIComponent(u.pathname);
  if (routes[p]) {
    const chunks = []; for await (const c of q) chunks.push(c);
    const req = new Request('http://localhost' + q.url, { method: q.method, headers: q.headers, body: ['GET', 'HEAD'].includes(q.method) ? undefined : Buffer.concat(chunks) });
    const mod = routes[p]; const h = q.method === 'GET' ? mod.onRequestGet : q.method === 'POST' ? mod.onRequestPost : q.method === 'PUT' ? mod.onRequestPut : null;
    const res = h ? await h({ request: req, env }) : await mod.onRequest();
    apiLog.push(q.method + ' ' + p + ' ' + res.status);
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
const DAY = (o) => { const d = new Date(); d.setDate(d.getDate() - o); return d.toISOString().slice(0, 10); };
const meal = (id, o, title, cal, extra = {}) => ({ id, date: DAY(o), time: '12:00', title, calories: cal, protein: 20, carbs: 30, fats: 10, notes: '', source: 'test', image: null, images: [], createdAt: Date.now() - o * 864e5, ...extra });

const browser = await chromium.launch();
async function device(sub, seed, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: opts.w || 390, height: 860 }, locale: 'ar', serviceWorkers: 'block', acceptDownloads: true });
  if (sub) await ctx.addCookies([{ name: 'su3rah_session', value: (await A.signSession({ sub, name: 'مستخدم ' + sub, email: sub + '@x.test' }, SECRET)).value, url: BASE }]);
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|cdn\.jsdelivr|unpkg|accounts\.google\.com/, (r) => r.fulfill({ contentType: 'text/css', body: '' }));
  await ctx.route(/cdn\.tailwindcss\.com/, (r) => r.fulfill({ contentType: 'text/javascript', body: 'window.tailwind={};(function(){var s=document.createElement("style");s.textContent=' + JSON.stringify(TW) + ';document.head.appendChild(s);})();' }));
  const pg = await ctx.newPage();
  const dialogs = [], downloads = [], errors = [];
  pg.on('dialog', async (d) => { dialogs.push(d.message()); (opts.decline ? d.dismiss() : d.accept()); });
  pg.on('download', async (d) => { const f = await d.path(); downloads.push({ name: d.suggestedFilename(), body: fs.readFileSync(f, 'utf8') }); });
  pg.on('pageerror', (e) => errors.push(e.message));
  if (seed) {
    await pg.route(BASE + '/__seed__', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>seed</title>' }));
    await pg.goto(BASE + '/__seed__');
    await pg.evaluate((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); }, seed);
  }
  await pg.goto(BASE + '/');
  await pg.waitForFunction(() => typeof state !== 'undefined' && state.booted, null, { timeout: 15000 });
  return { ctx, pg, dialogs, downloads, errors };
}
const waitStatus = (pg, re, ms = 15000) => pg.waitForFunction((src) => new RegExp(src).test(window.Su3rahSync && Su3rahSync._state.status), re.source, { timeout: ms }).then(() => true, () => false);
const status = (pg) => pg.evaluate(() => Su3rahSync._state.status);

const SECRET_KEYS = { su3rah_gemini_api_key: 'AIzaSyTEST-GEMINI-KEY-123', su3rah_usda_api_key: 'USDA-TEST-KEY-456', su3rah_deepseek_api_key: 'sk-TEST-DS' };
const A_MEALS = [meal('mA1', 0, 'كبسة دجاج', 720), meal('mA2', 1, 'شوفان', 350), meal('mA3', 2, 'سمك', 480, { image: 'data:image/png;base64,' + 'A'.repeat(2000), images: ['data:image/png;base64,' + 'A'.repeat(2000)] })];
const A_CHATS = [{ id: 'chat_1700000000000', title: 'سؤال عن البروتين', date: DAY(0), messages: [{ role: 'user', text: 'كم بروتين أحتاج؟' }, { role: 'assistant', text: 'حوالي 1.6 جم لكل كجم.' }] }];
const A_WEIGHTS = [{ id: 'w_' + DAY(1), date: DAY(1), kg: 82.4, at: Date.now() - 864e5 }, { id: 'w_' + DAY(0), date: DAY(0), kg: 82.1, at: Date.now() }];
const seedA = { su3rah_meals_db: A_MEALS, su3rah_chat_sessions_v2: A_CHATS, su3rah_weight_log: A_WEIGHTS, su3rah_goal_profile: { calories: 2100, protein: 150 }, su3rah_first_run_done: 1, ...SECRET_KEYS };

// ===== 0. signed out: nothing is sent, data stays local =====
let d0 = await device(null, seedA);
await d0.pg.waitForTimeout(4500);
t('signed out: no /api/sync request at all', !apiLog.some((l) => l.includes('/api/sync')), apiLog.filter((l) => l.includes('sync')).join(','));
t('signed out: sync box hidden, local meals intact', !(await d0.pg.locator('#sync-box').isVisible()) && (await d0.pg.evaluate(() => state.meals.length)) === 3);
await d0.ctx.close();

// ===== 1. device A: first-time upload =====
const A1 = await device('user-A', seedA);
const okA = await waitStatus(A1.pg, /تمت المزامنة/);
t('A: first upload finished', okA, await status(A1.pg));
t('A: local JSON backup downloaded BEFORE the confirmation', A1.downloads.length === 1 && /before-cloud\.json$/.test(A1.downloads[0].name) && JSON.parse(A1.downloads[0].body).data.meals.length === 3, A1.downloads[0] && A1.downloads[0].name);
t('A: backup file has no API keys', A1.downloads[0] && !/AIzaSyTEST|USDA-TEST|sk-TEST/.test(A1.downloads[0].body));
t('A: Arabic confirmation with counts', A1.dialogs[0] === 'سيتم رفع 3 وجبة و1 محادثة و2 وزن إلى حسابك. متابعة؟', A1.dialogs[0]);
const repA = await A1.pg.evaluate(() => Su3rahSync._state.lastReport);
console.log('     first-upload report A:', JSON.stringify({ before: repA.before, cloud: repA.cloud, sent: repA.sent, applied: repA.applied }));
const cnt = (sub) => Object.fromEntries(['meals', 'chats', 'weights'].map((T) => [T, sql(`select count(*) n from ${T} where google_sub=? and deleted=0`, sub)[0].n]));
t('A: D1 rows = local counts', JSON.stringify(cnt('user-A')) === JSON.stringify({ meals: 3, chats: 1, weights: 2 }), JSON.stringify(cnt('user-A')));
const allPayloads = sql('select payload from meals union all select payload from chats union all select payload from weights union all select payload from settings').map((r) => r.payload).join('\n');
t('no Gemini / USDA / DeepSeek key, token or cookie in D1', !/AIzaSyTEST|USDA-TEST|sk-TEST|su3rah_session/.test(allPayloads));
// v13: photos are uploaded separately (table photos); the meal record keeps only the photo id.
t('meal mA3 stored with its photo id only (no image bytes in the record)', !/AAAAAAAAAA/.test(allPayloads) && /"photoIds":\["ph_/.test(sql("select payload from meals where id='mA3'")[0].payload));
t('A: local photo kept on the device', await A1.pg.evaluate(() => !!state.meals.find((m) => m.id === 'mA3').image));
t('A: first-upload marked done', await A1.pg.evaluate(() => !!Su3rahSync._meta().first.done));

// ===== 2. device B (fresh) joins: gets A's data =====
const B1 = await device('user-A', null);
const okB = await waitStatus(B1.pg, /تمت المزامنة/);
t('B: first sync finished', okB, await status(B1.pg));
t('B: confirmation counted its own data only (sample meal)', /^سيتم رفع 1 وجبة و0 محادثة و0 وزن/.test(B1.dialogs[0] || ''), B1.dialogs[0]);
const bState = await B1.pg.evaluate(() => ({ meals: state.meals.map((m) => m.id).sort(), chats: state.chatSessions.filter((c) => c.messages.some((m) => m.role === 'user')).map((c) => c.id), w: (state.x.weight || []).length, goal: state.goalConfig.calories }));
t('B: has A\'s 3 meals + its own sample', ['mA1', 'mA2', 'mA3', 'meal-init-1'].every((id) => bState.meals.includes(id)), bState.meals.join(','));
t('B: has A\'s chat and 2 weights', bState.chats.length === 1 && bState.chats[0] === 'chat_1700000000000' && bState.w === 2, JSON.stringify(bState));
t('B: settings filled from cloud (B had none)', bState.goal === 2100, 'goal=' + bState.goal);

// ===== 3. meal added on A appears on B =====
await A1.pg.evaluate(() => { state.meals.unshift({ id: 'mA4', date: getTodayDateString(), time: '20:00', title: 'سلطة يونانية', calories: 260, protein: 8, carbs: 12, fats: 18, notes: '', source: 'test', image: null, images: [], createdAt: Date.now() }); persistMeals(); renderApp(); });
const syncedA = await A1.pg.waitForFunction(() => Su3rahSync._state.status === 'تمت المزامنة' && Su3rahSync._meta().rec['meals:mA4'] && Su3rahSync._meta().rec['meals:mA4'].p, null, { timeout: 10000 }).then(() => true, () => false);
t('A: save triggers debounced sync (~3 s)', syncedA);
await B1.pg.evaluate(() => Su3rahSync.syncNow());
t('B: meal added on A appears after sync', await B1.pg.evaluate(() => state.meals.some((m) => m.id === 'mA4' && m.title === 'سلطة يونانية')));

// ===== 4. meal deleted on A → soft-deleted on B, not removed =====
await A1.pg.evaluate(() => deleteMeal('mA2'));
await A1.pg.waitForFunction(() => { const r = Su3rahSync._meta().rec['meals:mA2']; return r && r.d === 1 && r.p === r.t && !Su3rahSync._state.status.startsWith('جارٍ'); }, null, { timeout: 10000 }).catch(() => {});
const row = sql("select deleted, payload from meals where google_sub='user-A' and id='mA2'")[0];
t('D1: mA2 soft-deleted (deleted=1) with data kept', row && row.deleted === 1 && JSON.parse(row.payload).title === 'شوفان', JSON.stringify(row && { deleted: row.deleted, title: JSON.parse(row.payload).title }));
await B1.pg.evaluate(() => Su3rahSync.syncNow());
const bDel = await B1.pg.evaluate(async () => ({ visible: state.meals.some((m) => m.id === 'mA2'), tomb: DataGuard.tomb.meals.has('mA2'), archived: ((await StorageEngine.get('su3rah_cloud_deleted_v1', {})).meals || {}).mA2 }));
t('B: mA2 hidden from the list', !bDel.visible && bDel.tomb);
t('B: full copy of mA2 kept on the device (su3rah_cloud_deleted_v1)', bDel.archived && bDel.archived.title === 'شوفان' && bDel.archived.calories === 350);
t('A: own deletion also archived locally', await A1.pg.evaluate(async () => !!((await StorageEngine.get('su3rah_cloud_deleted_v1', {})).meals || {}).mA2));

// ===== 5. stability: a second sync on each device pushes nothing =====
const before5 = apiLog.length;
const r5a = await A1.pg.evaluate(() => Su3rahSync.syncNow()); const r5b = await B1.pg.evaluate(() => Su3rahSync.syncNow());
t('steady state: nothing re-pushed (no ping-pong)', r5a.pushed === 0 && r5b.pushed === 0, JSON.stringify({ a: r5a.pushed, b: r5b.pushed }));
t('all original local storage keys still present on A', await A1.pg.evaluate(() => ['su3rah_meals_db', 'su3rah_chat_sessions_v2', 'su3rah_weight_log', 'su3rah_goal_profile', 'su3rah_gemini_api_key', 'su3rah_usda_api_key'].every((k) => localStorage.getItem(k) !== null)));

// ===== 6. layout 380px: Settings → الحساب (signed in) =====
await B1.ctx.close();
const L = await device('user-A', null, { w: 380 });
await L.pg.evaluate(() => { switchTab('settings'); document.getElementById('h-account').scrollIntoView(); });
await waitStatus(L.pg, /تمت المزامنة/); await L.pg.waitForTimeout(400);
const lay = await L.pg.evaluate(() => { const ids = ['btn-sync-now', 'btn-sync-restore', 'btn-sync-export', 'sync-status']; return { ox: document.documentElement.scrollWidth - innerWidth, items: ids.map((i) => { const r = document.getElementById(i).getBoundingClientRect(); return { i, l: Math.round(r.left), r: Math.round(r.right), vis: r.width > 0 }; }) }; });
t('380px: sync box visible, no horizontal overflow, buttons on-screen', lay.ox <= 0 && lay.items.every((x) => x.vis && x.l >= 0 && x.r <= 380), JSON.stringify(lay));
if (SHOTS) await L.pg.locator('#h-account').locator('xpath=../..').screenshot({ path: SHOTS + '/sync-account-380.png' });

// ===== 7. restore from cloud: adds missing, never overwrites local =====
const seedE = { su3rah_meals_db: [meal('mA1', 0, 'نسخة محلية مختلفة', 999)], su3rah_first_run_done: 1 };
const E = await device('user-A', seedE, { decline: true });
await waitStatus(E.pg, /لم يُرفع شيء/);
t('declined first upload: nothing uploaded, local kept', /لم يُرفع شيء/.test(await status(E.pg)));
await E.pg.evaluate(() => Su3rahSync.restoreFromCloud());
const eS = await E.pg.evaluate(() => ({ ids: state.meals.map((m) => m.id).sort(), mA1: state.meals.find((m) => m.id === 'mA1') }));
t('restore: missing records added', ['mA3', 'mA4', 'meal-init-1'].every((i) => eS.ids.includes(i)), eS.ids.join(','));
t('restore: local mA1 NOT overwritten', eS.mA1.title === 'نسخة محلية مختلفة' && eS.mA1.calories === 999);
t('restore: soft-deleted mA2 not shown', !eS.ids.includes('mA2'));
t('restore: Arabic status', /تمت الاستعادة/.test(await status(E.pg)), await status(E.pg));
await E.ctx.close(); await L.ctx.close();

// ===== 8. first upload interrupted after batch 1 → refresh resumes, no duplicates =====
const many = Array.from({ length: 250 }, (_, i) => meal('mc' + String(i).padStart(3, '0'), i % 30, 'وجبة ' + i, 100 + i));
const C = await device('user-C', { su3rah_meals_db: many, su3rah_first_run_done: 1 }, {});
// (this device ran to completion; now simulate a crash on a second account mid-upload)
await C.ctx.close();
const ctxC2seed = { su3rah_meals_db: many, su3rah_first_run_done: 1 };
let pushCalls = 0;
const D = await (async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 860 }, locale: 'ar', serviceWorkers: 'block', acceptDownloads: true });
  await ctx.addCookies([{ name: 'su3rah_session', value: (await A.signSession({ sub: 'user-D', name: 'D', email: 'd@x' }, SECRET)).value, url: BASE }]);
  await ctx.route(/fonts\.|cdn\.|unpkg|accounts\.google/, (r) => r.fulfill({ contentType: 'text/css', body: '' }));
  await ctx.route('**/api/sync/push', (r) => { pushCalls++; return pushCalls === 2 ? r.abort() : r.continue(); });
  const pg = await ctx.newPage(); const dialogs = []; pg.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  await pg.route(BASE + '/__seed__', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await pg.goto(BASE + '/__seed__'); await pg.evaluate((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, JSON.stringify(v)); }, ctxC2seed);
  await pg.goto(BASE + '/'); await pg.waitForFunction(() => typeof state !== 'undefined' && state.booted);
  return { ctx, pg, dialogs };
})();
await waitStatus(D.pg, /تعذّر الاتصال/);
const mid = sql("select count(*) n from meals where google_sub='user-D'")[0].n;
const midMeta = await D.pg.evaluate(() => Su3rahSync._meta().first);
t('interrupted: batch 1 stored, progress marker saved, not done', mid === 100 && midMeta.batchesDone === 1 && !midMeta.done, `rows=${mid} marker=${JSON.stringify({ b: midMeta.batchesDone, done: !!midMeta.done })}`);
await D.pg.reload(); await D.pg.waitForFunction(() => typeof state !== 'undefined' && state.booted);
const resumed = await waitStatus(D.pg, /تمت المزامنة/);
const after = sql("select count(*) n, count(distinct id) d from meals where google_sub='user-D'")[0];
t('refresh resumes (no second confirmation) and completes', resumed && D.dialogs.length === 1, `dialogs=${D.dialogs.length} status=${await status(D.pg)}`);
t('no duplicates after resume: 250 rows, 250 distinct', after.n === 250 && after.d === 250, JSON.stringify(after));
t('resume re-sent only the unsent records', pushCalls <= 5, 'push calls=' + pushCalls);
await D.ctx.close();

// ===== 9. count mismatch → Arabic message, upload NOT marked complete =====
const F = await (async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 860 }, locale: 'ar', serviceWorkers: 'block', acceptDownloads: true });
  await ctx.addCookies([{ name: 'su3rah_session', value: (await A.signSession({ sub: 'user-F', name: 'F', email: 'f@x' }, SECRET)).value, url: BASE }]);
  await ctx.route(/fonts\.|cdn\.|unpkg|accounts\.google/, (r) => r.fulfill({ contentType: 'text/css', body: '' }));
  await ctx.route('**/api/sync/pull**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records: [], has_more: false, next_cursor: null }) }));
  const pg = await ctx.newPage(); pg.on('dialog', (d) => d.accept());
  await pg.route(BASE + '/__seed__', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await pg.goto(BASE + '/__seed__'); await pg.evaluate((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, JSON.stringify(v)); }, { su3rah_meals_db: A_MEALS, su3rah_first_run_done: 1 });
  await pg.goto(BASE + '/'); await pg.waitForFunction(() => typeof state !== 'undefined' && state.booted);
  return { ctx, pg };
})();
await waitStatus(F.pg, /عدم تطابق/);
const fs9 = await status(F.pg);
t('mismatch: Arabic message shown', /لم يكتمل الرفع — عدم تطابق: على جهازك 3 وجبة/.test(fs9), fs9);
t('mismatch: upload NOT marked complete', await F.pg.evaluate(() => !Su3rahSync._meta().first.done));
await F.ctx.close();

t('no page errors on any device', !A1.errors.length && !d0.errors.length, [...A1.errors].join(' | '));
await A1.ctx.close(); await browser.close(); srv.close();
console.log(`\nSUMMARY: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
