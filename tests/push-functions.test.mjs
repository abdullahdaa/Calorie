// /api/push/* with D1 emulated (node:sqlite) and the push service mocked; the sent message is decrypted (RFC 8291).
import assert from 'node:assert/strict';
import { makeD1 } from './d1-shim.mjs';
import { b64uToBytes, bytesToB64u } from '../functions/_lib/auth.js';
import * as key from '../functions/api/push/key.js';
import * as subscribe from '../functions/api/push/subscribe.js';
import * as planEp from '../functions/api/push/plan.js';
import * as cron from '../functions/api/push/cron.js';
import * as test from '../functions/api/push/test.js';
import * as unsub from '../functions/api/push/unsubscribe.js';

const env = { CRON_GAP_MS: 0, DB: makeD1(), ENCRYPTION_KEY: bytesToB64u(crypto.getRandomValues(new Uint8Array(32))) };
const post = (body) => new Request('https://x/api', { method: 'POST', body: JSON.stringify(body) });

// Device keys (what the browser would make).
const ua = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
const uaPub = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey));
const authSecret = crypto.getRandomValues(new Uint8Array(16));
const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/test123', keys: { p256dh: bytesToB64u(uaPub), auth: bytesToB64u(authSecret) } };

async function hmac(k, d) { const kk = await crypto.subtle.importKey('raw', k, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); return new Uint8Array(await crypto.subtle.sign('HMAC', kk, d)); }
const te = new TextEncoder();
async function decrypt(body) {
  const salt = body.slice(0, 16); const idlen = body[20]; const asPub = body.slice(21, 21 + idlen); const ct = body.slice(21 + idlen);
  const asKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, ua.privateKey, 256));
  const prkKey = await hmac(authSecret, ecdh);
  const ikm = await hmac(prkKey, new Uint8Array([...te.encode('WebPush: info\0'), ...uaPub, ...asPub, 1]));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, new Uint8Array([...te.encode('Content-Encoding: aes128gcm\0'), 1]))).slice(0, 16);
  const nonce = (await hmac(prk, new Uint8Array([...te.encode('Content-Encoding: nonce\0'), 1]))).slice(0, 12);
  const k = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  const pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, k, ct));
  return JSON.parse(new TextDecoder().decode(pt.slice(0, pt.lastIndexOf(2))));
}

const calls = [];
globalThis.fetch = async (url, init) => { calls.push({ url, init }); return new Response(null, { status: 201 }); };

let res = await key.onRequestGet({ env });
const { publicKey } = await res.json();
assert.equal(b64uToBytes(publicKey).length, 65);
res = await key.onRequestGet({ env });
assert.equal((await res.json()).publicKey, publicKey, 'VAPID key stays the same');

assert.equal((await subscribe.onRequestPost({ request: post({ subscription: { endpoint: 'https://evil.example/x', keys: sub.keys } }), env })).status, 400);
const todayRiyadh = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
const nowHM = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(Date.now() - 60000));
res = await subscribe.onRequestPost({ request: post({ subscription: sub, tz: 'Asia/Riyadh', plan: [] }), env });
assert.equal(res.status, 200);
res = await planEp.onRequestPost({ request: post({ endpoint: sub.endpoint, auth: sub.keys.auth, tz: 'Asia/Riyadh', plan: [{ key: 'night', day: todayRiyadh, at: nowHM, title: 'سُعرة', body: 'باقي لك 500 سعرة', action: 'add' }] }), env });
assert.equal(res.status, 200);
assert.equal((await planEp.onRequestPost({ request: post({ endpoint: sub.endpoint, auth: 'AAAAAAAAAAAAAAAAAAAAAA', plan: [] }), env })).status, 404, 'wrong auth');

res = await cron.onRequestGet({ env });
let out = await res.json();
assert.equal(out.sent, 1);
assert.equal(calls.length, 1);
assert.equal(calls[0].url, sub.endpoint);
assert.match(calls[0].init.headers.Authorization, /^vapid t=.+, k=/);
const msg = await decrypt(new Uint8Array(calls[0].init.body));
assert.equal(msg.body, 'باقي لك 500 سعرة'); assert.equal(msg.action, 'add');

out = await (await cron.onRequestGet({ env })).json();
assert.equal(out.sent, 0, 'sent once only');

res = await test.onRequestPost({ request: post({ endpoint: sub.endpoint, auth: sub.keys.auth }), env });
assert.equal(res.status, 200);
assert.equal((await test.onRequestPost({ request: post({ endpoint: sub.endpoint, auth: sub.keys.auth }), env })).status, 429);

// Gone subscription is removed.
globalThis.fetch = async () => new Response(null, { status: 410 });
await planEp.onRequestPost({ request: post({ endpoint: sub.endpoint, auth: sub.keys.auth, plan: [{ key: 'other', day: todayRiyadh, at: nowHM, title: 't', body: 'b' }] }), env });
out = await (await cron.onRequestGet({ env })).json();
assert.equal(out.gone, 1);
assert.equal(env.DB.raw.prepare('SELECT COUNT(*) n FROM push_subs').get().n, 0);
assert.equal((await unsub.onRequestPost({ request: post({ endpoint: sub.endpoint, auth: sub.keys.auth }), env })).status, 200);
assert.equal((await key.onRequestGet({ env: { DB: env.DB } })).status, 503, 'no ENCRYPTION_KEY → 503');
console.log('push functions tests ok');
