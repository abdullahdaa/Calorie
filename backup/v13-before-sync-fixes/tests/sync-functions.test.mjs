// Sync endpoints: node tests/sync-functions.test.mjs  (D1 emulated with node:sqlite; real session cookies signed with a test secret)
import { makeD1 } from './d1-shim.mjs';
const R = new URL('../functions/', import.meta.url).pathname;
const A = await import(R + '_lib/auth.js');
const push = await import(R + 'api/sync/push.js');
const pull = await import(R + 'api/sync/pull.js');
const SECRET = 'z'.repeat(40);
const DB = makeD1(); const env = { SESSION_SECRET: SECRET, DB };
let pass = 0, fail = 0; const t = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  — ' + x : '')); };
const cookieFor = async (sub) => 'su3rah_session=' + (await A.signSession({ sub, name: 'n', email: 'e' }, SECRET)).value;
const ca = await cookieFor('user-A'), cb = await cookieFor('user-B');
const P = (body, cookie) => push.onRequestPost({ request: new Request('http://x/api/sync/push', { method: 'POST', headers: cookie ? { cookie, 'content-type': 'application/json' } : {}, body: typeof body === 'string' ? body : JSON.stringify(body) }), env });
const G = (qs, cookie) => pull.onRequestGet({ request: new Request('http://x/api/sync/pull' + qs, { headers: cookie ? { cookie } : {} }), env });
const meal = (id, ts, p = {}, del = 0) => ({ type: 'meals', id, updated_at: ts, deleted: del, payload: { id, title: 'وجبة ' + id, ...p } });
const count = (sql, ...a) => DB.raw.prepare(sql).get(...a).n;

let r = await P({ records: [meal('m1', 10)] }); t('push without cookie → 401', r.status === 401);
r = await G('?since=0'); t('pull without cookie → 401', r.status === 401);
r = await P({ records: [meal('m1', 10)] }, 'su3rah_session=forged.sig'); t('push with forged cookie → 401', r.status === 401);
r = await P('{not json', ca); t('malformed JSON → 400', r.status === 400 && (await r.json()).error === 'invalid_json');
r = await P({ records: Array.from({ length: 101 }, (_, i) => meal('b' + i, 1)) }, ca); t('101 records → 400', r.status === 400);
r = await P({ records: [meal('big', 5, { blob: 'x'.repeat(512 * 1024) })] }, ca); t('record > 512 KB → 413', r.status === 413);
t('oversized record not stored', count('select count(*) n from meals') === 0);
r = await P({ records: [{ type: 'evil', id: 'x', updated_at: 1, payload: {} }] }, ca); t('unknown type → 400', r.status === 400);

// another user's id injected in body → ignored (row stored under the session's sub)
r = await P({ google_sub: 'user-B', sub: 'user-B', records: [{ ...meal('m1', 100), google_sub: 'user-B' }] }, ca);
t('push valid → 200', r.status === 200);
t('injected google_sub ignored: row belongs to A only', count("select count(*) n from meals where google_sub='user-A' and id='m1'") === 1 && count("select count(*) n from meals where google_sub='user-B'") === 0);
r = await G('?since=0', cb); let j = await r.json(); t('user B cannot see A\'s data', r.status === 200 && j.records.length === 0);
r = await G('?since=0&google_sub=user-A', cb); j = await r.json(); t('user B with ?google_sub=user-A still sees nothing', j.records.length === 0);

// newer-only upsert
r = await P({ records: [meal('m1', 50, { title: 'older' })] }, ca); j = await r.json(); t('older update skipped', j.applied === 0 && j.skipped === 1);
r = await P({ records: [meal('m1', 200, { title: 'newer' })] }, ca); j = await r.json(); t('newer update applied', j.applied === 1);
t('stored payload is the newer one', JSON.parse(DB.raw.prepare("select payload from meals where id='m1'").get().payload).title === 'newer');

// idempotency: same batch twice
const batch = { records: Array.from({ length: 100 }, (_, i) => meal('i' + i, 1000 + i)) };
const r1 = await (await P(batch, ca)).json(); const before = DB.raw.prepare('select id,payload,updated_at,deleted from meals order by id').all();
const r2 = await (await P(batch, ca)).json(); const after = DB.raw.prepare('select id,payload,updated_at,deleted from meals order by id').all();
t('idempotent: first push applied 100', r1.applied === 100);
t('idempotent: second push applied 0, nothing changed, no duplicates', r2.applied === 0 && JSON.stringify(before) === JSON.stringify(after) && after.length === 101, `rows=${after.length}`);

// soft delete keeps data
r = await P({ records: [{ type: 'meals', id: 'm1', updated_at: 300, deleted: 1, payload: { id: 'm1' } }] }, ca);
const row = DB.raw.prepare("select payload,deleted from meals where id='m1'").get();
t('soft delete: deleted=1 and data kept', row.deleted === 1 && JSON.parse(row.payload).title === 'newer');
t('never hard-deleted (row still there)', count("select count(*) n from meals where id='m1'") === 1);

// settings: secrets stripped
r = await P({ records: [{ type: 'settings', updated_at: 5, payload: { goal: { cal: 2000 }, apiKey: 'AIza-should-not-store', usda_api_key: 'x', sessionToken: 'y' } }] }, ca);
const st = DB.raw.prepare("select payload from settings where google_sub='user-A'").get().payload;
t('settings stored without secret-looking fields', r.status === 200 && !/AIza|usda_api_key|sessionToken/.test(st) && /2000/.test(st), st);

// paging
await P({ records: Array.from({ length: 100 }, (_, i) => ({ type: 'chats', id: 'c' + i, updated_at: 5000, payload: { id: 'c' + i } })) }, ca);
await P({ records: Array.from({ length: 100 }, (_, i) => ({ type: 'weights', id: 'w' + i, updated_at: 5000 + i, payload: { id: 'w' + i } })) }, ca);
let all = [], cur = null, pages = 0;
do { j = await (await G('?since=0' + (cur ? '&cursor=' + encodeURIComponent(cur) : ''), ca)).json(); all.push(...j.records); cur = j.next_cursor; pages++; } while (cur && pages < 10);
const total = count("select (select count(*) from meals where google_sub='user-A')+(select count(*) from chats where google_sub='user-A')+(select count(*) from weights where google_sub='user-A')+(select count(*) from settings where google_sub='user-A') n");
t('pull pages at 200 and returns every record exactly once', pages === 2 && all.length === total && new Set(all.map((x) => x.type + x.id)).size === total, `pages=${pages} got=${all.length} total=${total}`);
j = await (await G('?since=5050', ca)).json(); t('since filter: only updated_at > since', j.records.every((x) => x.updated_at > 5050) && j.records.length === 49, 'n=' + j.records.length);
r = await G('?since=abc', ca); t('bad since → 400', r.status === 400);
r = await G('?cursor=garbage', ca); t('bad cursor → 400', r.status === 400);
r = await push.onRequestPost({ request: new Request('http://x', { method: 'POST', headers: { cookie: ca }, body: '{}' }), env: { SESSION_SECRET: SECRET } }); t('no DB binding → 500 db_not_configured', r.status === 500);
t('wrong method → 405', (await push.onRequest()).status === 405 && (await pull.onRequest()).status === 405);
console.log(`\nSUMMARY: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
