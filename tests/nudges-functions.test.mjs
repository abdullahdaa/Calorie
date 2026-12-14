// v17.5 friend nudges: node tests/nudges-functions.test.mjs   (D1 emulated with node:sqlite, push service mocked, message decrypted)
import { makeD1 } from './d1-shim.mjs';
const R = new URL('../functions/', import.meta.url).pathname;
const A = await import(R + '_lib/auth.js');
const sync = await import(R + 'api/sync/push.js');
const F = await import(R + 'api/friends/[[path]].js');
const subscribe = await import(R + 'api/push/subscribe.js');
const cron = await import(R + 'api/push/cron.js');
const { runNudges } = await import(R + '_lib/nudges.js');
const SECRET = 'z'.repeat(40);
const env = { CRON_GAP_MS: 0, SESSION_SECRET: SECRET, DB: makeD1(), ENCRYPTION_KEY: A.bytesToB64u(crypto.getRandomValues(new Uint8Array(32))) };
let pass = 0, fail = 0; const t = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  — ' + x : '')); };
const cookieFor = async (sub, name) => 'su3rah_session=' + (await A.signSession({ sub, name, email: sub + '@x' }, SECRET)).value;
const req = (url, method, body, cookie) => new Request('http://x' + url, { method, headers: { ...(cookie ? { cookie } : {}), 'content-type': 'application/json' }, body: body == null ? undefined : JSON.stringify(body) });
const call = async (path, method, body, c) => { const r = await F.onRequest({ request: req('/api/friends' + path, method, body, c), env }); let j = null; try { j = await r.json(); } catch (_) {} return { s: r.status, j }; };
const GET = (p, c) => call(p, 'GET', null, c), POST = (p, b, c) => call(p, 'POST', b, c);
const DAY = '2026-12-12';
const AT = (hhmmRiyadh) => new Date(DAY + 'T' + hhmmRiyadh + ':00+03:00');

// ---- devices: real keys so the sent message can be decrypted ----
const te = new TextEncoder();
async function hmac(k, d) { const kk = await crypto.subtle.importKey('raw', k, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); return new Uint8Array(await crypto.subtle.sign('HMAC', kk, d)); }
async function device(name) {
  const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey)); const secret = crypto.getRandomValues(new Uint8Array(16));
  return { ua, pub, secret, sub: { endpoint: 'https://fcm.googleapis.com/fcm/send/' + name, keys: { p256dh: A.bytesToB64u(pub), auth: A.bytesToB64u(secret) } } };
}
async function decrypt(dev, body) {
  const salt = body.slice(0, 16); const idlen = body[20]; const asPub = body.slice(21, 21 + idlen); const ct = body.slice(21 + idlen);
  const asKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, dev.ua.privateKey, 256));
  const ikm = await hmac(await hmac(dev.secret, ecdh), new Uint8Array([...te.encode('WebPush: info\0'), ...dev.pub, ...asPub, 1]));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, new Uint8Array([...te.encode('Content-Encoding: aes128gcm\0'), 1]))).slice(0, 16);
  const nonce = (await hmac(prk, new Uint8Array([...te.encode('Content-Encoding: nonce\0'), 1]))).slice(0, 12);
  const k = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  const pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, k, ct));
  return JSON.parse(new TextDecoder().decode(pt.slice(0, pt.lastIndexOf(2))));
}
let calls = []; let pushStatus = 201;
globalThis.fetch = async (url, init) => { calls.push({ url, init }); return new Response(null, { status: pushStatus }); };
const sentTo = (dev) => calls.filter((c) => c.url === dev.sub.endpoint);
const msgOf = async (dev) => { const c = sentTo(dev).at(-1); return c ? decrypt(dev, new Uint8Array(await new Response(c.init.body).arrayBuffer())) : null; };

const ca = await cookieFor('sub-A', 'عبدالرحمن'), cb = await cookieFor('sub-B', 'Khaled'), cc = await cookieFor('sub-C', 'Sara'), cd = await cookieFor('sub-D', 'Noor');
for (const [c, h] of [[ca, 'abood'], [cb, 'khaled'], [cc, 'sara'], [cd, 'noor']]) await POST('/profile', { handle: h }, c);
const P = (records, c) => sync.onRequestPost({ request: req('/api/sync/push', 'POST', { records }, c), env });
const goal = { type: 'settings', id: 'settings', updated_at: 1, payload: { goal: { targetCalories: 2000, proteinRatio: 30, carbsRatio: 40, fatsRatio: 30 } } }; // protein target 150 g
const meal = (id, p, kcal = 600) => ({ type: 'meals', id, updated_at: 2, payload: { id, date: DAY, title: 'وجبة', calories: kcal, protein: p, carbs: 50, fats: 20 } });
await P([goal, meal('b1', 90, 900), meal('b2', 70, 800)], cb);      // Khaled: 160 g protein, 1700 kcal → protein done
await P([goal, meal('a1', 60)], ca);                                // Abood: 60 g → 90 g left
await P([goal, meal('c1', 155)], cc);                               // Sara: protein already done
await P([goal, meal('d1', 40)], cd);                                // Noor: 40 g

// follows: A → B (macros shared), C → B (macros shared), D → B (macros NOT shared)
const follow = async (viewer, ownerHandle, share) => { const r = await POST('/request', { handle: ownerHandle }, viewer); await POST('/respond', { id: r.j.id, accept: true, share }, cb); return r.j.id; };
await follow(ca, 'khaled', { meals: true, macros: true }); await follow(cc, 'khaled', { macros: true }); await follow(cd, 'khaled', { macros: false });

// devices with push on, linked to accounts
const devA = await device('A'), devC = await device('C'), devD = await device('D'), devB = await device('B');
for (const [dev, c] of [[devA, ca], [devC, cc], [devD, cd], [devB, cb]]) {
  await subscribe.onRequestPost({ request: req('/api/push/subscribe', 'POST', { subscription: dev.sub, tz: 'Asia/Riyadh', plan: [] }), env });
  const r = await POST('/device', { endpoint: dev.sub.endpoint, nudges: true }, c); t('device linked ' + dev.sub.endpoint.slice(-1), r.s === 200);
}

let o = await runNudges(env, AT('09:00'));
t('before 1 PM Riyadh: nothing is sent', o.window === false && calls.length === 0, JSON.stringify(o));

o = await runNudges(env, AT('16:00'));
t('in the window: one nudge sent', o.sent === 1, JSON.stringify(o));
const m = await msgOf(devA);
t('Abood gets it: Khaled reached protein, 90 g left', m && m.body.includes('Khaled') && m.body.includes('90') && m.body.includes('البروتين'), JSON.stringify(m));
t('it opens the friends page', m && m.action === 'friends');
t('Sara (already done) gets nothing', sentTo(devC).length === 0);
t('Noor gets nothing: Khaled does not share macros with her', sentTo(devD).length === 0);
t('Khaled gets nothing (follows nobody)', sentTo(devB).length === 0);
t('no e-mail or Google id inside the message', !JSON.stringify(m).includes('sub-') && !JSON.stringify(m).includes('@x'));

o = await runNudges(env, AT('16:05'));
t('next run the same day: not sent again', o.sent === 0 && sentTo(devA).length === 1, JSON.stringify(o));

// prefs
let r = await GET('?today=' + DAY, ca); t('overview shows nudges on and a linked device', r.j.prefs && r.j.prefs.nudges === true && r.j.prefs.device === true, JSON.stringify(r.j.prefs));
r = await POST('/prefs', { nudges: false }, cd); t('Noor turns nudges off', r.s === 200 && r.j.nudges === false);
r = await GET('?today=' + DAY, cd); t('overview shows them off', r.j.prefs.nudges === false);

// challenge point: Noor ↔ Khaled, protein kind; Noor turns nudges back on
await POST('/request', { handle: 'noor' }, cb); // B follows D, so they are connected both ways for the challenge
const pend = (await GET('?today=' + DAY, cd)).j.requests[0]; await POST('/respond', { id: pend.id, accept: true }, cd);
r = await POST('/challenge?today=' + DAY, { handle: 'noor', kind: 'protein' }, cb); t('Khaled invites Noor to a protein challenge', r.s === 200, JSON.stringify(r.j));
const chId = (await GET('?today=' + DAY, cd)).j.challenges[0].id;
r = await POST('/challenge-respond?today=' + DAY, { id: chId, accept: true }, cd); t('Noor accepts', r.s === 200);
await POST('/prefs', { nudges: true }, cd);
o = await runNudges(env, AT('17:00'));
const mn = await msgOf(devD);
t('Noor now gets the challenge-point nudge (no macros needed for it)', mn && mn.body.includes('نقطة اليوم') && mn.body.includes('Khaled'), JSON.stringify(mn));

// a gone device is cleaned up
pushStatus = 410;
await env.DB.prepare(`DELETE FROM nudge_log`).run();
o = await runNudges(env, AT('18:00'));
const left = await env.DB.prepare(`SELECT COUNT(*) AS n FROM push_accounts WHERE endpoint = ?1`).bind(devA.sub.endpoint).first();
t('a device the push service says is gone is removed', o.gone >= 1 && left.n === 0, JSON.stringify(o));
pushStatus = 201;

// cron still works and reports nudges separately
const cr = await (await cron.onRequestGet({ env })).json();
t('cron answers ok with a friends part', cr.ok === true && cr.friends && typeof cr.friends === 'object', JSON.stringify(cr));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
