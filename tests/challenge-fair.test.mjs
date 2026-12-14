// v17.7 fair challenges + moving an old challenge to «all»: node tests/challenge-fair.test.mjs   (D1 emulated with node:sqlite)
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

// ---- unit ----
t('goals 300 apart → ok', L.fairness({ cal: 2000 }, { cal: 1700 }) === 'ok');
t('goals 500 apart → strict', L.fairness({ cal: 2250 }, { cal: 1750 }) === 'strict');
t('goals 1250 apart → unfair', L.fairness({ cal: 2250 }, { cal: 1000 }) === 'unfair');
const TA = L.targetsFor({ cal: 2250, pr: 30, cr: 40, fr: 30 }), TB = L.targetsFor({ cal: 1000, pr: 30, cr: 40, fr: 30 });
const dA = (k, p, c, f) => L.dayScore('all', { kcal: k, p, c, f, meals: 2, target: TA });
const dB = (k, p, c, f) => L.dayScore('all', { kcal: k, p, c, f, meals: 2, target: TB });
t('spot on → precision 100', dA(TA.cal, TA.p, TA.c, TA.f).exact === 100);
t('10% under everything → precision 90', dA(TA.cal * .9, TA.p * .9, TA.c * .9, TA.f * .9).exact === 90);
t('extra protein up to 1.5× costs nothing', dA(TA.cal, TA.p * 1.4, TA.c, TA.f).exact === 100);
// both closed: A exact, B at the edge of the bands
const a = dA(TA.cal, TA.p, TA.c, TA.f), b = dB(TB.cal * 0.92, TB.p * 0.96, TB.c * 0.88, TB.f * 1.12);
t('both closed', a.closed && b.closed, JSON.stringify([a, b]));
let pd = L.pairDay(a, b, false, false); t('normal rules: both closed → both get it', pd[0] && pd[1]);
pd = L.pairDay(a, b, false, true); t('strict: both closed → the more precise one only', pd[0] && !pd[1]);
pd = L.pairDay(a, dB(TB.cal, TB.p, TB.c, TB.f), false, true); t('strict: both spot on → both', pd[0] && pd[1]);
// nobody closed: different shapes
const a2 = dA(TA.cal * 0.8, TA.p * 0.8, TA.c * 0.8, TA.f * 0.8), b2 = dB(TB.cal, TB.p * 0.5, TB.c, TB.f);
pd = L.pairDay(a2, b2, false, true); t('strict, nobody closed → precise closeness decides', pd[0] !== pd[1], JSON.stringify([a2.exact, b2.exact, a2.close, b2.close]));

// ---- end to end ----
const ca = await cookieFor('sub-A', 'Abood'), cb = await cookieFor('sub-B', 'Ali');
await POST('/profile', { handle: 'abood' }, ca); await POST('/profile', { handle: 'ali' }, cb);
const r1 = await POST('/request', { handle: 'ali' }, ca); await POST('/respond', { id: r1.j.id, accept: true }, cb);
const P = (records, c) => sync.onRequestPost({ request: req('/api/sync/push', 'POST', { records }, c), env });
const goal = (cal, u = 1) => ({ type: 'settings', id: 'settings', updated_at: u, payload: { goal: { targetCalories: cal, proteinRatio: 30, carbsRatio: 40, fatsRatio: 30 } } });
await P([goal(2250)], ca); await P([goal(1000)], cb);
const D1 = '2026-12-14', D2 = '2026-12-15';
let r = await call('/challenge?today=' + D1, 'POST', { handle: 'ali' }, ca);
t('goals 1250 apart → asks first (409 unfair_goals)', r.s === 409 && r.j.error === 'unfair_goals', JSON.stringify(r.j));
t('nothing was made yet', !(await env.DB.prepare('SELECT 1 FROM challenges').first()));
r = await call('/challenge?today=' + D1, 'POST', { handle: 'ali', confirm_unfair: true }, ca);
t('with confirm_unfair it is sent', r.s === 200 && r.j.fair === 'unfair', JSON.stringify(r.j));
r = await GET('?today=' + D1, cb);
t('the invite shows it is unfair', r.j.challenges[0].incoming && r.j.challenges[0].fair === 'unfair');
await call('/challenge-end', 'POST', { id: r.j.challenges[0].id }, cb);

// an old «both» challenge with goals 500 apart, then moved to «all»
await P([goal(1750, 5)], cb);
r = await call('/challenge?today=' + D1, 'POST', { handle: 'ali', kind: 'both' }, ca); t('goals 500 apart → sent without asking', r.s === 200 && r.j.fair === 'strict');
const cid = r.j.id; await call('/challenge-respond?today=' + D1, 'POST', { id: cid, accept: true }, cb);
const meal = (id, date, kcal, p, c, f) => ({ type: 'meals', id, updated_at: 2, payload: { id, date, title: 'x', calories: kcal, protein: p, carbs: c, fats: f } });
const TA2 = L.targetsFor({ cal: 2250, pr: 30, cr: 40, fr: 30 }), TB2 = L.targetsFor({ cal: 1750, pr: 30, cr: 40, fr: 30 });
// day 1: both short on protein (nobody passes «both»); A is nearer overall
await P([meal('a1', D1, TA2.cal * 0.97, TA2.p * 0.8, TA2.c, TA2.f)], ca);
await P([meal('b1', D1, TB2.cal * 0.97, TB2.p * 0.5, TB2.c * 1.3, TB2.f * 1.3)], cb);
r = await GET('?today=' + D2, ca);
let ch = r.j.challenges.find((x) => x.id === cid);
t('old rule: day 1 nobody won', ch.kind === 'both' && !ch.me.days[0].point && !ch.other.days[0].point && ch.fair === 'strict');
r = await POST('/challenge-kind', { id: cid, kind: 'all' }, cb); t('either player can move it to «all»', r.s === 200 && r.j.kind === 'all');
r = await POST('/challenge-kind', { id: cid, kind: 'protein' }, ca); t('only «all» is accepted', r.s === 400);
const cc = await cookieFor('sub-C', 'Other'); await POST('/profile', { handle: 'other' }, cc);
r = await POST('/challenge-kind', { id: cid, kind: 'all' }, cc); t('someone outside it cannot', r.s === 404);
r = await GET('?today=' + D2, ca);
ch = r.j.challenges.find((x) => x.id === cid);
t('re-scored: day 1 now goes to whoever did better (A)', ch.kind === 'all' && ch.me.days[0].point && !ch.other.days[0].point && ch.me.points === 1, JSON.stringify([ch.me.days[0], ch.other.days[0]]));
t('days carry precise closeness, no food amounts', typeof ch.other.days[0].exact === 'number' && !/kcal|carbs|fats|grams/.test(JSON.stringify(ch.other)));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
