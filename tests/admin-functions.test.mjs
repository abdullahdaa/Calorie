// Developer area + terms checks: node tests/admin-functions.test.mjs (in-memory D1, no network, no secrets).
import { makeD1 } from './d1-shim.mjs';
const R = new URL('../functions/', import.meta.url).pathname;
const A = await import(R + '_lib/auth.js');
const AD = await import(R + '_lib/admin.js');
const me = await import(R + 'api/me.js');
const terms = await import(R + 'api/me/terms.js');
const priv = await import(R + 'api/me/privacy.js');
const adm = await import(R + 'api/admin/[[path]].js');
let pass = 0, fail = 0; const t = (n, c, x = '') => { (c ? pass++ : fail++); console.log((c ? 'PASS' : 'FAIL') + ' ' + n + (x ? '  — ' + x : '')); };
globalThis.fetch = async (u) => { throw new Error('unexpected fetch ' + u); };
const DB = makeD1();
const env = { DB, SESSION_SECRET: 's'.repeat(40) };
const sess = async (u) => A.COOKIE + '=' + (await A.signSession(u, env.SESSION_SECRET)).value;
const boss = { sub: 'boss1', name: 'المطور', email: 'dev@example.com' };
const bob = { sub: 'bob2', name: 'Bob <img src=x onerror=alert(1)>', email: 'bob@example.com' };
const eve = { sub: 'eve3', name: 'Eve', email: 'eve@example.com' };
const cB = await sess(boss), cBob = await sess(bob), cEve = await sess(eve);
const call = (path, cookie, opts = {}) => adm.onRequest({ request: new Request('https://x/api/admin/' + path, { method: opts.method || 'GET', headers: { cookie: cookie || '', 'content-type': 'application/json' }, body: opts.body }), env, params: { path: path.split('?')[0].split('/') } });

// /api/me creates accounts and reports terms
for (const c of [cB, cBob, cEve]) await me.onRequestGet({ request: new Request('https://x/api/me', { headers: { cookie: c } }), env });
let r = await me.onRequestGet({ request: new Request('https://x/api/me', { headers: { cookie: cBob } }), env }); let j = await r.json();
t('me: account touched, terms not yet', r.status === 200 && j.sub === 'bob2' && j.terms && j.terms.current === AD.TERMS_VERSION && !j.terms.version && j.review_ok === undefined && !j.admin);
t('me: no saved plan -> no plan field', j.plan === undefined);
DB.raw.prepare('INSERT INTO settings (google_sub, payload, updated_at) VALUES (?, ?, ?)').run('eve3', JSON.stringify({ goal: { targetCalories: 2250, label: 'تنشيف', months: 6 }, userName: 'Eve', replyLength: 'detailed' }), 5);
r = await me.onRequestGet({ request: new Request('https://x/api/me', { headers: { cookie: cEve } }), env }); j = await r.json();
t('me: saved plan comes back (goal + name only)', j.plan && j.plan.goal.targetCalories === 2250 && j.plan.userName === 'Eve' && j.plan.replyLength === undefined);
t('me: reading the plan writes nothing to settings', DB.raw.prepare('SELECT updated_at FROM settings WHERE google_sub = ?').get('eve3').updated_at === 5);
r = await terms.onRequestPost({ request: new Request('https://x/api/me/terms', { method: 'POST', headers: { cookie: cBob }, body: JSON.stringify({ version: 'old' }) }), env });
t('terms: wrong version refused', r.status === 409);
r = await terms.onRequestPost({ request: new Request('https://x/api/me/terms', { method: 'POST', headers: { cookie: cBob }, body: JSON.stringify({ version: AD.TERMS_VERSION }) }), env });
t('terms: accept', r.status === 200);
r = await terms.onRequestPost({ request: new Request('https://x/api/me/terms', { method: 'POST', body: JSON.stringify({ version: AD.TERMS_VERSION }) }), env });
t('terms: no session -> 401', r.status === 401);
j = await (await me.onRequestGet({ request: new Request('https://x/api/me', { headers: { cookie: cBob } }), env })).json();
t('me: terms accepted shows', j.terms.version === AD.TERMS_VERSION && j.terms.at > 0);
r = await priv.onRequest({ request: new Request('https://x/api/me/privacy', { method: 'POST', headers: { cookie: cEve }, body: JSON.stringify({ review_ok: false }) }), env });
t('privacy switch removed (410)', r.status === 410);

// seed data
const now = Date.now();
const ins = (tb, sub, id, payload, del = 0) => DB.prepare(`INSERT INTO ${tb} (google_sub, id, payload, updated_at, deleted) VALUES (?1,?2,?3,?4,?5)`).bind(sub, id, JSON.stringify(payload), now, del).run();
await ins('meals', 'bob2', 'm1', { date: '2026-12-14', title: 'كبسة', calories: 700, image: 'data:image/jpeg;base64,AAAA' });
await ins('meals', 'bob2', 'm2', { date: '2026-12-14', title: 'سر محذوف', calories: 1 }, 1);
await ins('chats', 'bob2', 'c1', { title: 'سؤال', messages: [{ role: 'user', text: 'مرحبا' }, { role: 'model', text: 'أهلاً' }] });
await ins('meals', 'eve3', 'e1', { date: '2026-12-14', title: 'سلطة', calories: 200 });

// not an admin: everything is a plain 404
for (const p of ['status', 'stats', 'users', 'log', 'user?sub=bob2&reason=test', 'chats?sub=bob2&reason=test']) {
  r = await call(p, cBob); t('non-admin 404: ' + p, r.status === 404);
}
r = await call('status', ''); t('signed out 404', r.status === 404);
r = await call('enter', cBob, { method: 'POST', body: '{}' }); t('non-admin enter 404', r.status === 404);
r = await call('enter', '', { method: 'POST', body: '{}' }); t('signed-out enter 404', r.status === 404);

await DB.prepare('INSERT INTO admins (google_sub, note, added_at) VALUES (?1, ?2, ?3)').bind('boss1', 'test', now).run();
r = await call('status', cB); j = await r.json(); t('admin status: locked until enter', r.status === 200 && j.admin && !j.unlocked && j.enrolled === undefined);
r = await call('stats', cB); t('admin without entering -> 401', r.status === 401);
r = await call('enter', cB); t('enter must be POST', r.status !== 200 && !r.headers.get('set-cookie'));
r = await call('enter', cB, { method: 'POST', body: '{}' });
const setc = r.headers.get('set-cookie') || '';
t('Google session of an admin -> admin cookie (HttpOnly, Strict, /api/admin, 1h)', r.status === 200 && /HttpOnly/.test(setc) && /SameSite=Strict/.test(setc) && /Path=\/api\/admin/.test(setc) && /Max-Age=3600/.test(setc), setc);
const ac = setc.split(';')[0];
const both = cB + '; ' + ac;
r = await call('stats', both); j = await r.json(); t('stats', r.status === 200 && j.accounts === 3 && j.meals_total === 2 && j.review_off === undefined && j.terms_accepted === 1 && j.terms_current === 1, JSON.stringify(j));
r = await call('stats', cBob + '; ' + ac); t('admin cookie with another person session -> 404', r.status === 404);
r = await call('users', both); j = await r.json(); t('users list', r.status === 200 && j.users.length === 3);
r = await call('user?sub=bob2', both); t('no reason refused', r.status === 400);
r = await call('user?sub=../x&reason=test', both); t('bad sub refused', r.status === 400);
r = await call('user?sub=bob2&reason=' + encodeURIComponent('فحص خطأ'), both); j = await r.json();
t('user view: deleted meal hidden, photo removed', r.status === 200 && j.meals.length === 1 && j.meals[0].image === '[صورة]' && !JSON.stringify(j).includes('سر محذوف'));
r = await call('chats?sub=bob2&reason=test', both); j = await r.json(); t('chats view', r.status === 200 && j.chats.length === 1 && j.chats[0].messages.length === 2);
r = await call('user?sub=eve3&reason=test', both); j = await r.json(); t('no opt-out any more: eve readable', r.status === 200 && !j.blocked && j.meals.length === 1);
// app-style user view (overview + day + history + chat list + one chat)
await ins('meals', 'bob2', 'm3', { date: '2026-12-13', time: '09:00', title: 'فول', calories: 300, protein: 15, carbs: 40, fats: 9, breakdown: [{ name_ar: 'فول', grams: 200, kcal: 300 }] });
await ins('exercises', 'bob2', 'x1', { date: '2026-12-14', kind: 'walk', intensity: 'moderate', minutes: 30, kcal: 150 });
await ins('weights', 'bob2', 'w1', { date: '2026-12-14', kg: 81.5 });
await ins('chats', 'bob2', 'c2', { title: 'محذوفة', messages: [{ role: 'user', text: 'سر' }] }, 1);
DB.raw.prepare('INSERT INTO settings (google_sub, payload, updated_at) VALUES (?, ?, ?)').run('bob2', JSON.stringify({ goal: { targetCalories: 2000, proteinRatio: 35, carbsRatio: 40, fatsRatio: 25, label: 'تنشيف' }, apiKey: 'SECRET-KEY' }), 6);
for (const v of ['overview', 'day?date=2026-12-14', 'history', 'chatlist', 'chat?id=c1']) {
  r = await call(v + (v.includes('?') ? '&' : '?') + 'sub=bob2', both); t('new view needs a reason: ' + v, r.status === 400);
  r = await call(v + (v.includes('?') ? '&' : '?') + 'sub=bob2&reason=test', cBob); t('new view non-admin 404: ' + v, r.status === 404);
}
r = await call('overview?sub=bob2&reason=test', both); j = await r.json();
t('overview: goal targets, days, last date, no key', r.status === 200 && j.goal.calories === 2000 && j.goal.protein === 175 && j.goal.fats === 56 && j.days === 2 && j.last_meal_date === '2026-12-14' && !JSON.stringify(j).includes('SECRET'), JSON.stringify(j));
r = await call('day?sub=bob2&reason=test&date=bad', both); t('day: bad date refused', r.status === 400);
r = await call('day?sub=bob2&reason=test&date=2026-12-14', both); j = await r.json();
t('day: only that date, deleted hidden, photo flagged not sent, exercise named', r.status === 200 && j.meals.length === 1 && j.meals[0].photo === true && !JSON.stringify(j).includes('base64') && !JSON.stringify(j).includes('سر محذوف') && j.exercises.length === 1 && j.exercises[0].name === 'مشي' && j.exercises[0].kcal === 150, JSON.stringify(j));
r = await call('day?sub=bob2&reason=test&date=2026-12-13', both); j = await r.json(); t('day: breakdown items', j.meals[0].items[0].name === 'فول' && j.meals[0].items[0].grams === 200);
r = await call('history?sub=bob2&reason=test', both); j = await r.json();
t('history: per-day totals newest first + burned + weights', r.status === 200 && j.days.length === 2 && j.days[0].date === '2026-12-14' && j.days[0].calories === 700 && j.days[0].burned === 150 && j.days[1].protein === 15 && j.weights[0].kg === 81.5, JSON.stringify(j));
r = await call('chatlist?sub=bob2&reason=test', both); j = await r.json();
t('chat list: no messages, deleted hidden, preview', r.status === 200 && j.chats.length === 1 && j.chats[0].count === 2 && j.chats[0].preview === 'مرحبا' && !j.chats[0].messages);
r = await call('chat?sub=bob2&reason=test&id=c1', both); j = await r.json(); t('one chat', r.status === 200 && j.messages.length === 2 && j.messages[1].role === 'model');
r = await call('chat?sub=bob2&reason=test&id=c2', both); t('deleted chat not readable', r.status === 404);
r = await call('chat?sub=eve3&reason=test&id=c1', both); t('chat of another account not readable', r.status === 404);
const before = DB.raw.prepare('SELECT COUNT(*) AS n FROM meals').get().n;
t('views write no user data', before === DB.raw.prepare('SELECT COUNT(*) AS n FROM meals').get().n && DB.raw.prepare('SELECT updated_at FROM settings WHERE google_sub = ?').get('bob2').updated_at === 6);
r = await call('log', both); j = await r.json(); const acts = j.log.map((l) => l.action);
t('log records views with reason', acts.includes('view_user') && acts.includes('view_chats') && acts.includes('view_day') && acts.includes('view_history') && acts.includes('view_chat') && acts.includes('sign_in') && j.log.some((l) => l.detail === 'فحص خطأ'));
r = await call('logout', both, { method: 'POST', body: '{}' }); t('logout clears cookie', /Max-Age=0/.test(r.headers.get('set-cookie') || ''));
// forged admin cookie
const forged = 'su3rah_admin=' + A.bytesToB64u(new TextEncoder().encode('boss1')) + '.' + (Date.now() + 3600e3) + '.AAAA';
r = await call('stats', cB + '; ' + forged); t('forged admin cookie -> 401', r.status === 401);
r = await call('status', cB + '; ' + ac); j = await r.json(); t('status unlocked with cookie', j.unlocked === true);
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
