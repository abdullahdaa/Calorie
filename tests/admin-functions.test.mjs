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
t('me: account touched, terms not yet', r.status === 200 && j.sub === 'bob2' && j.terms && j.terms.current === AD.TERMS_VERSION && !j.terms.version && j.review_ok === true && !j.admin);
r = await terms.onRequestPost({ request: new Request('https://x/api/me/terms', { method: 'POST', headers: { cookie: cBob }, body: JSON.stringify({ version: 'old' }) }), env });
t('terms: wrong version refused', r.status === 409);
r = await terms.onRequestPost({ request: new Request('https://x/api/me/terms', { method: 'POST', headers: { cookie: cBob }, body: JSON.stringify({ version: AD.TERMS_VERSION }) }), env });
t('terms: accept', r.status === 200);
r = await terms.onRequestPost({ request: new Request('https://x/api/me/terms', { method: 'POST', body: JSON.stringify({ version: AD.TERMS_VERSION }) }), env });
t('terms: no session -> 401', r.status === 401);
j = await (await me.onRequestGet({ request: new Request('https://x/api/me', { headers: { cookie: cBob } }), env })).json();
t('me: terms accepted shows', j.terms.version === AD.TERMS_VERSION && j.terms.at > 0);
r = await priv.onRequestPost({ request: new Request('https://x/api/me/privacy', { method: 'POST', headers: { cookie: cEve }, body: JSON.stringify({ review_ok: false }) }), env });
t('privacy: eve turns review off', r.status === 200);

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
r = await call('enroll', cBob, { method: 'POST', body: '{}' }); t('non-admin enroll 404', r.status === 404);

await DB.prepare('INSERT INTO admins (google_sub, note, added_at) VALUES (?1, ?2, ?3)').bind('boss1', 'test', now).run();
r = await call('status', cB); j = await r.json(); t('admin status: not enrolled, locked', r.status === 200 && j.admin && !j.enrolled && !j.unlocked);
r = await call('stats', cB); t('admin without code -> 401', r.status === 401);
r = await call('verify', cB, { method: 'POST', body: JSON.stringify({ code: '123456' }) }); t('verify before enroll refused', r.status >= 400);
r = await call('enroll', cB, { method: 'POST', body: '{}' }); j = await r.json(); const secret = j.secret;
t('enroll gives secret + otpauth', r.status === 200 && /^[A-Z2-7]{16,}$/.test(secret) && j.uri.startsWith('otpauth://totp/'));
const row = await DB.prepare('SELECT totp FROM admins WHERE google_sub = ?1').bind('boss1').first();
t('secret stored sealed (not plain)', row.totp && !row.totp.includes(secret));
const code = await AD.totpAt(secret, Math.floor(Date.now() / 30000));
r = await call('verify', cB, { method: 'POST', body: JSON.stringify({ code: code === '000000' ? '111111' : String((Number(code) + 1) % 1e6).padStart(6, '0') }) }); t('wrong code refused', r.status === 401 || r.status === 403);
r = await call('enroll', cB, { method: 'POST', body: '{}' }); t('second enroll before verify allowed? (not yet verified)', r.status === 200 || r.status === 409);
const row2 = await DB.prepare('SELECT totp FROM admins WHERE google_sub = ?1').bind('boss1').first();
let sec = secret; if (row2.totp !== row.totp) { const j2 = await r.json(); sec = j2.secret; }
r = await call('verify', cB, { method: 'POST', body: JSON.stringify({ code: await AD.totpAt(sec, Math.floor(Date.now() / 30000)) }) });
const setc = r.headers.get('set-cookie') || '';
t('right code -> admin cookie (HttpOnly, Strict, /api/admin, 1h)', r.status === 200 && /HttpOnly/.test(setc) && /SameSite=Strict/.test(setc) && /Path=\/api\/admin/.test(setc) && /Max-Age=3600/.test(setc), setc);
const ac = setc.split(';')[0];
r = await call('enroll', cB, { method: 'POST', body: '{}' }); t('enroll again after verified refused', r.status === 409);
const both = cB + '; ' + ac;
r = await call('stats', both); j = await r.json(); t('stats', r.status === 200 && j.accounts === 3 && j.meals_total === 2 && j.review_off === 1 && j.terms_accepted === 1, JSON.stringify(j));
r = await call('stats', cBob + '; ' + ac); t('admin cookie with another person session -> 404', r.status === 404);
r = await call('users', both); j = await r.json(); t('users list', r.status === 200 && j.users.length === 3);
r = await call('user?sub=bob2', both); t('no reason refused', r.status === 400);
r = await call('user?sub=../x&reason=test', both); t('bad sub refused', r.status === 400);
r = await call('user?sub=bob2&reason=' + encodeURIComponent('فحص خطأ'), both); j = await r.json();
t('user view: deleted meal hidden, photo removed', r.status === 200 && j.meals.length === 1 && j.meals[0].image === '[صورة]' && !JSON.stringify(j).includes('سر محذوف'));
r = await call('chats?sub=bob2&reason=test', both); j = await r.json(); t('chats view', r.status === 200 && j.chats.length === 1 && j.chats[0].messages.length === 2);
r = await call('user?sub=eve3&reason=test', both); j = await r.json(); t('opted-out user: counts only', r.status === 200 && j.blocked && !j.meals && j.counts.meals === 1);
r = await call('chats?sub=eve3&reason=test', both); j = await r.json(); t('opted-out chats refused', j.blocked && !j.chats);
r = await call('log', both); j = await r.json(); const acts = j.log.map((l) => l.action);
t('log records views with reason', acts.includes('view_user') && acts.includes('view_chats') && acts.includes('view_user_counts_only') && acts.includes('code_wrong') && j.log.some((l) => l.detail === 'فحص خطأ'));
r = await call('logout', both, { method: 'POST', body: '{}' }); t('logout clears cookie', /Max-Age=0/.test(r.headers.get('set-cookie') || ''));
// forged admin cookie
const forged = 'su3rah_admin=' + A.bytesToB64u(new TextEncoder().encode('boss1')) + '.' + (Date.now() + 3600e3) + '.AAAA';
r = await call('stats', cB + '; ' + forged); t('forged admin cookie -> 401', r.status === 401);
// lockout after 5 wrong codes
for (let i = 0; i < 5; i++) await call('verify', cB, { method: 'POST', body: JSON.stringify({ code: '000001' }) });
r = await call('verify', cB, { method: 'POST', body: JSON.stringify({ code: await AD.totpAt(sec, Math.floor(Date.now() / 30000)) }) }); t('locked after 5 wrong codes', r.status === 429);
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
