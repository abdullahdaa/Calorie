// v13 endpoints: node tests/sync-v13-functions.test.mjs   (D1 emulated with node:sqlite; USDA upstream stubbed)
//   products / recipes sync · photos (300 KB cap, lazy GET, list) · encrypted Gemini key · USDA proxy + 60/min/IP guard
import { makeD1 } from './d1-shim.mjs';
const R = new URL('../functions/', import.meta.url).pathname;
const A = await import(R + '_lib/auth.js');
const push = await import(R + 'api/sync/push.js');
const pull = await import(R + 'api/sync/pull.js');
const photo = await import(R + 'api/sync/photo.js');
const photos = await import(R + 'api/sync/photos.js');
const secrets = await import(R + 'api/me/secrets.js');
const usda = await import(R + 'api/usda/search.js');
const SECRET = 'z'.repeat(40);
const ENCRYPTION_KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 37 + 11) & 255)).toString('base64');   // test-only key
const DB = makeD1(); const env = { SESSION_SECRET: SECRET, DB, ENCRYPTION_KEY, USDA_API_KEY: 'server-usda-test-key' };
let pass = 0, fail = 0; const t = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  — ' + x : '')); };
const cookieFor = async (sub) => 'su3rah_session=' + (await A.signSession({ sub, name: 'n', email: 'e' }, SECRET)).value;
const ca = await cookieFor('user-A'), cb = await cookieFor('user-B');
const req = (url, method, body, cookie, extra = {}) => new Request('http://x' + url, { method, headers: { ...(cookie ? { cookie } : {}), 'content-type': 'application/json', ...extra }, body: body == null ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
const P = (body, c) => push.onRequestPost({ request: req('/api/sync/push', 'POST', body, c), env });
const G = (qs, c) => pull.onRequestGet({ request: req('/api/sync/pull' + qs, 'GET', null, c), env });
const sql = (q, ...a) => DB.raw.prepare(q).all(...a);

// ---- products / recipes ----
const img = 'data:image/webp;base64,' + 'U'.repeat(4000);
let r = await P({ records: [
  { type: 'products', id: 'prod_1', updated_at: 10, payload: { id: 'prod_1', name: 'حليب المراعي', per100: { kcal: 61 }, thumbId: 'ph_abcdef123', thumb: img } },
  { type: 'recipes', id: 'recipe_1', updated_at: 11, payload: { id: 'recipe_1', name: 'شوربة عدس', per100: { kcal: 90 } } },
  { type: 'meals', id: 'm1', updated_at: 12, payload: { id: 'm1', title: 'x', photoIds: ['ph_abcdef123'], images: [img], image: img } },
] }, ca);
let j = await r.json();
t('push products + recipes → 200, applied 3', r.status === 200 && j.applied === 3, JSON.stringify(j));
const prodRow = sql("select payload from products where google_sub='user-A' and id='prod_1'")[0];
t('D1 products row keeps only the photo id (inline bytes dropped server-side)', prodRow && !/data:image/.test(prodRow.payload) && /"thumbId":"ph_abcdef123"/.test(prodRow.payload), prodRow && prodRow.payload.slice(0, 120));
t('D1 meals row keeps only photoIds', !/data:image/.test(sql("select payload from meals where id='m1'")[0].payload));
t('D1 recipes row stored', sql("select count(*) n from recipes where google_sub='user-A'")[0].n === 1);
j = await (await G('?since=0', ca)).json();
t('pull returns products and recipes', ['products', 'recipes'].every((ty) => j.records.some((x) => x.type === ty)), j.records.map((x) => x.type).join(','));
j = await (await G('?since=0', cb)).json(); t('user B sees none of A\'s products / recipes', j.records.length === 0);
r = await P({ records: [{ type: 'products', id: 'prod_1', updated_at: 20, deleted: 1, payload: { id: 'prod_1' } }] }, ca);
const pd = sql("select deleted, payload from products where id='prod_1'")[0];
t('product soft delete keeps data', pd.deleted === 1 && /حليب المراعي/.test(pd.payload));

// ---- exercises (17.1): synced like products / recipes; the table is also created at runtime ----
r = await P({ records: [{ type: 'exercises', id: 'ex_1', updated_at: 30, payload: { id: 'ex_1', date: '2026-12-12', kind: 'walk', minutes: 45, kcal: 190 } }] }, ca);
j = await r.json(); t('push exercises → applied 1', r.status === 200 && j.applied === 1, JSON.stringify(j));
j = await (await G('?since=25', ca)).json(); t('pull returns the exercise', j.records.length === 1 && j.records[0].type === 'exercises' && j.records[0].payload.kcal === 190, JSON.stringify(j.records));
j = await (await G('?since=0', cb)).json(); t('user B sees none of A\'s exercises', !j.records.some((x) => x.type === 'exercises'));
r = await P({ records: [{ type: 'exercises', id: 'ex_1', updated_at: 31, deleted: 1, payload: { id: 'ex_1' } }] }, ca);
const ed = sql("select deleted, payload from exercises where id='ex_1'")[0]; t('exercise soft delete keeps data', ed.deleted === 1 && /"kcal":190/.test(ed.payload));
r = await G('?since=0&cursor=' + encodeURIComponent('30:exercises:ex_1'), ca); t('cursor on an exercise row is accepted', r.status === 200);

// ---- photos ----
const P1 = (body, c, extra) => photo.onRequestPost({ request: req('/api/sync/photo', 'POST', body, c, extra), env });
const PG = (id, c) => photo.onRequestGet({ request: req('/api/sync/photo?id=' + encodeURIComponent(id), 'GET', null, c), env });
const PL = (qs, c) => photos.onRequestGet({ request: req('/api/sync/photos' + qs, 'GET', null, c), env });
r = await P1({ id: 'ph_abcdef123', data: img, updated_at: 5 }); t('photo push without session → 401', r.status === 401);
r = await P1({ id: 'ph_abcdef123', data: img, updated_at: 5 }, ca); j = await r.json(); t('photo push → 200 applied', r.status === 200 && j.applied === true);
r = await P1({ id: 'ph_abcdef123', data: img, updated_at: 4 }, ca); j = await r.json(); t('older photo push skipped', j.applied === false);
r = await P1({ id: 'ph_big000001', data: 'data:image/webp;base64,' + 'Q'.repeat(310 * 1024), updated_at: 5 }, ca); t('photo request > 300 KB → 413', r.status === 413);
t('oversized photo not stored', sql("select count(*) n from photos where id='ph_big000001'")[0].n === 0);
r = await P1({ id: '../etc', data: img, updated_at: 5 }, ca); t('bad photo id → 400', r.status === 400);
r = await P1({ id: 'ph_abcdef999', data: 'data:text/html;base64,PGgxPg==', updated_at: 5 }, ca); t('non-image data → 400', r.status === 400);
r = await PG('ph_abcdef123', ca); j = await r.json(); t('lazy GET returns the bytes', r.status === 200 && j.data === img);
r = await PG('ph_abcdef123', cb); t('user B cannot read A\'s photo (404)', r.status === 404);
await P1({ id: 'ph_second0001', data: img, updated_at: 6 }, ca);
j = await (await PL('?since=0', ca)).json(); t('photo list: ids only, no bytes', j.photos.length === 2 && j.photos.every((p) => !('data' in p)), JSON.stringify(j.photos));
r = await P1({ id: 'ph_second0001', updated_at: 9, deleted: 1 }, ca);
const ps = sql("select deleted, length(data) n from photos where id='ph_second0001'")[0];
t('photo soft delete keeps bytes', ps.deleted === 1 && ps.n === img.length);
t('D1 photo rows (live) = 1 for A', sql("select count(*) n from photos where google_sub='user-A' and deleted=0")[0].n === 1);

// ---- encrypted Gemini key ----
const SG = (c, e = env) => secrets.onRequestGet({ request: req('/api/me/secrets', 'GET', null, c), env: e });
const SP = (body, c, e = env) => secrets.onRequestPut({ request: req('/api/me/secrets', 'PUT', body, c), env: e });
const GKEY = 'AIzaSyTEST-SECRET-GEMINI-KEY-0001';
r = await SG(); t('secrets GET without session → 401', r.status === 401);
r = await SP({ gemini_key: GKEY }); t('secrets PUT without session → 401', r.status === 401);
r = await SG(ca); j = await r.json(); t('no key yet → gemini_key null', r.status === 200 && j.gemini_key === null);
r = await SP({ gemini_key: GKEY, updated_at: 100, google_sub: 'user-B' }, ca); j = await r.json(); t('PUT → 200 applied', r.status === 200 && j.applied === true);
const row = sql("select * from user_secrets")[0];
t('D1 stores only ciphertext (v1.<iv>.<ct>), never the key', row.google_sub === 'user-A' && /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/.test(row.gemini_key_enc) && !row.gemini_key_enc.includes(GKEY) && !JSON.stringify(sql('select * from user_secrets')).includes('AIza'), row.gemini_key_enc.slice(0, 24) + '…');
t('injected google_sub in body ignored', sql("select count(*) n from user_secrets where google_sub='user-B'")[0].n === 0);
r = await SG(ca); j = await r.json(); t('GET (session A) returns the key decrypted, no-store', j.gemini_key === GKEY && /no-store/.test(r.headers.get('cache-control')));
r = await SG(cb); j = await r.json(); t('session B cannot read A\'s key', j.gemini_key === null);
DB.raw.prepare("insert into user_secrets values ('user-B', ?, 1)").run(row.gemini_key_enc);
r = await SG(cb); t('A\'s ciphertext copied to B\'s row does not decrypt (sub bound as AAD)', r.status === 500 && (await r.json()).error === 'decrypt_failed');
r = await SG(ca, { ...env, ENCRYPTION_KEY: 'another-encryption-key-123456' }); t('wrong ENCRYPTION_KEY cannot decrypt', r.status === 500);
r = await SG(ca, { ...env, ENCRYPTION_KEY: '' }); t('missing ENCRYPTION_KEY → 500 encryption_not_configured', r.status === 500 && (await r.json()).error === 'encryption_not_configured');
r = await SP({ gemini_key: 'AIza-OLDER' , updated_at: 50 }, ca); j = await r.json(); t('older key write skipped', j.applied === false);
r = await SP({ gemini_key: '' }, ca); t('empty key → 400', r.status === 400);
// the key never appears in any sync payload
const syncDump = JSON.stringify(sql('select payload from meals union all select payload from chats union all select payload from weights union all select payload from settings union all select payload from products union all select payload from recipes'));
j = await (await G('?since=0', ca)).json();
t('grep: no Gemini key in D1 sync tables or in a pull response', !syncDump.includes(GKEY) && !JSON.stringify(j).includes(GKEY) && !/AIza/.test(JSON.stringify(j)));

// ---- USDA proxy ----
const realFetch = globalThis.fetch; let upstream = [];
globalThis.fetch = async (u, init) => {
  if (String(u).startsWith('https://api.nal.usda.gov/')) { upstream.push(String(u)); return new Response(JSON.stringify({ foods: [{ fdcId: 1, description: 'Bananas, raw', dataType: 'SR Legacy', foodNutrients: [{ nutrientId: 1008, nutrientNumber: '208', unitName: 'KCAL', value: 89 }, { nutrientId: 1003, nutrientNumber: '203', unitName: 'G', value: 1.09 }, { nutrientId: 1093, unitName: 'MG', value: 1 }] }] }), { status: 200, headers: { 'content-type': 'application/json' } }); }
  return realFetch(u, init);
};
const U = (q, ip = '1.1.1.1', e = env) => usda.onRequestGet({ request: new Request('http://x/api/usda/search?query=' + encodeURIComponent(q), { headers: { 'cf-connecting-ip': ip } }), env: e });
usda._resetRate();
r = await U('bananas raw'); j = await r.json();
t('USDA without any session → 200 (works for everyone)', r.status === 200 && j.foods[0].description === 'Bananas, raw');
t('USDA upstream got the SERVER key; response carries no key', upstream[0].includes('api_key=server-usda-test-key') && !JSON.stringify(j).includes('server-usda-test-key'));
t('USDA response trimmed to the needed nutrients', j.foods[0].foodNutrients.length === 2);
usda._resetRate();
let codes = [];
for (let i = 0; i < 61; i++) codes.push((await U('apple', '9.9.9.9')).status);
t('rate guard: 60 per minute per IP allowed, 61st → 429', codes.slice(0, 60).every((c) => c === 200) && codes[60] === 429, '61st=' + codes[60]);
r = await U('apple', '8.8.8.8'); t('another IP is not affected', r.status === 200);
usda._resetRate();
r = await U('apple', '1.2.3.4', { ...env, USDA_API_KEY: '' }); t('no USDA_API_KEY → 503 usda_not_configured', r.status === 503);
globalThis.fetch = realFetch;

console.log(`\nSUMMARY: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
