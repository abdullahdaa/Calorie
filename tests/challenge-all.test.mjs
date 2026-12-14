// v17.6 «تقفيل اليوم كله» challenge: node tests/challenge-all.test.mjs   (D1 emulated with node:sqlite)
import { makeD1 } from './d1-shim.mjs';
const R = new URL('../functions/', import.meta.url).pathname;
const A = await import(R + '_lib/auth.js');
const L = await import(R + '_lib/friends.js');
const sync = await import(R + 'api/sync/push.js');
const F = await import(R + 'api/friends/[[path]].js');
const SECRET = 'z'.repeat(40);
const env = { SESSION_SECRET: SECRET, DB: makeD1() };
let pass = 0, fail = 0; const t = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  — ' + x : '')); };
const cookieFor = async (sub, name) => 'su3rah_session=' + (await A.signSession({ sub, name, email: sub + '@x' }, SECRET)).value;
const req = (url, method, body, cookie) => new Request('http://x' + url, { method, headers: { ...(cookie ? { cookie } : {}), 'content-type': 'application/json' }, body: body == null ? undefined : JSON.stringify(body) });
const call = async (path, method, body, c) => { const r = await F.onRequest({ request: req('/api/friends' + path, method, body, c), env }); let j = null; try { j = await r.json(); } catch (_) {} return { s: r.status, j }; };
const GET = (p, c) => call(p, 'GET', null, c), POST = (p, b, c) => call(p, 'POST', b, c);

// ---- unit: closeness and the head-to-head day ----
const T = L.targetsFor({ cal: 2000, pr: 30, cr: 40, fr: 30 }); // p 150, c 200, f 67
const day = (kcal, p, c, f) => ({ kcal, p, c, f, meals: 2, target: T });
let x = L.closeness(day(1980, 155, 205, 66)); t('everything inside its band → closed, 100', x.closed && x.score === 100, JSON.stringify(x));
x = L.closeness(day(1980, 120, 205, 66)); t('protein short → not closed, under 100', !x.closed && x.score < 100 && x.score > 90, JSON.stringify(x));
x = L.closeness(day(1980, 220, 205, 66)); t('extra protein (up to 150%) still closes', x.closed);
x = L.closeness(day(1980, 10, 20, 205)); t('calories closed but nearly all fat → not closed, low score, fat/protein near 0', !x.closed && x.score < 40 && x.pct.f === 0 && x.pct.p < 15 && x.pct.cal === 100, JSON.stringify(x));
x = L.closeness(day(2600, 150, 300, 90)); t('far over on calories/carbs/fat → low score', x.score < 70, JSON.stringify(x));
const s = (k, p, c, f) => L.dayScore('all', day(k, p, c, f));
let pd = L.pairDay(s(1980, 155, 205, 66), s(1500, 90, 150, 40), false); t('the one who closed wins', pd[0] && !pd[1]);
pd = L.pairDay(s(1980, 155, 205, 66), s(2000, 150, 200, 67), false); t('both closed → both get a point', pd[0] && pd[1]);
pd = L.pairDay(s(1900, 130, 190, 60), s(1500, 90, 150, 40), false); t('nobody closed → the closer one wins', pd[0] && !pd[1]);
pd = L.pairDay(s(1900, 130, 190, 60), s(1500, 90, 150, 40), true); t('today, nobody closed → no point yet', !pd[0] && !pd[1]);
pd = L.pairDay(L.dayScore('all', null), L.dayScore('all', null), false); t('nobody logged → no point', !pd[0] && !pd[1]);
pd = L.pairDay(s(1200, 60, 100, 30), L.dayScore('all', null), false); t('logging something beats not logging', pd[0] && !pd[1]);

// ---- end to end ----
const ca = await cookieFor('sub-A', 'Abood'), cb = await cookieFor('sub-B', 'Khaled');
await POST('/profile', { handle: 'abood' }, ca); await POST('/profile', { handle: 'khaled' }, cb);
const r1 = await POST('/request', { handle: 'khaled' }, ca); await POST('/respond', { id: r1.j.id, accept: true }, cb);
const D1 = '2026-12-14', D2 = '2026-12-15', D3 = '2026-12-16';
let r = await call('/challenge?today=' + D1, 'POST', { handle: 'khaled' }, ca); t('a new challenge is «all» by default', r.s === 200);
const kind = (await env.DB.prepare('SELECT kind FROM challenges WHERE id = ?1').bind(r.j.id).first()).kind; t('stored kind = all', kind === 'all', kind);
await call('/challenge-respond?today=' + D1, 'POST', { id: r.j.id, accept: true }, cb);
const P = (records, c) => sync.onRequestPost({ request: req('/api/sync/push', 'POST', { records }, c), env });
const goal = { type: 'settings', id: 'settings', updated_at: 1, payload: { goal: { targetCalories: 2000, proteinRatio: 30, carbsRatio: 40, fatsRatio: 30 } } };
const meal = (id, date, kcal, p, c, f) => ({ type: 'meals', id, updated_at: 2, payload: { id, date, title: 'x', calories: kcal, protein: p, carbs: c, fats: f } });
await P([goal, meal('a1', D1, 1980, 155, 205, 66), meal('a2', D2, 1900, 130, 190, 60), meal('a3', D3, 1700, 100, 170, 55)], ca); // A: closed, close, today partial
await P([goal, meal('b1', D1, 1500, 90, 150, 40), meal('b2', D2, 2000, 150, 200, 67), meal('b3', D3, 1300, 80, 120, 40)], cb); // B: far, closed, today partial
r = await GET('?today=' + D3, ca);
const ch = r.j.challenges[0];
t('day 1: A closed → A gets it', ch.me.days[0].point && !ch.other.days[0].point, JSON.stringify(ch.me.days[0]) + JSON.stringify(ch.other.days[0]));
t('day 2: B closed, A did not → B gets it', !ch.me.days[1].point && ch.other.days[1].point);
t('day 3 (today), nobody closed yet → no point', !ch.me.days[2].point && !ch.other.days[2].point);
t('score 1–1', ch.me.points === 1 && ch.other.points === 1, ch.me.points + '-' + ch.other.points);
t('closeness % is shown for today', typeof ch.me.days[2].close === 'number' && ch.me.days[2].close > ch.other.days[2].close, ch.me.days[2].close + ' vs ' + ch.other.days[2].close);
t('the friend sees no calories or macros in the challenge', !/kcal|carbs|fats|grams|"meals"/.test(JSON.stringify(ch.other)));
const pv = ch.other.days.flatMap((d) => d.parts ? Object.values(d.parts) : []);
t('per-goal parts are only closeness % (0–100)', pv.length > 0 && pv.every((v) => Number.isInteger(v) && v >= 0 && v <= 100), JSON.stringify(ch.other.days[2].parts));
r = await GET('?today=2026-12-17', ca);
const ch2 = r.j.challenges[0];
t('once day 3 is over, the closer one (A) gets it → 2–1', ch2.me.points === 2 && ch2.other.points === 1, ch2.me.points + '-' + ch2.other.points);
r = await GET('?today=2026-12-17', cb);
t('B sees the same score from the other side', r.j.challenges[0].me.points === 1 && r.j.challenges[0].other.points === 2);
r = await POST('/challenge', { handle: 'abood', kind: 'protein' }, cb); t('an open challenge still blocks a second one', r.s === 409);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
