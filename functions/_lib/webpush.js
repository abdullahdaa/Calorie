// Web Push for سُعرة (no route: this file exports no onRequest* handler). Web Crypto only, no dependencies.
// RFC 8291 (aes128gcm message encryption) + RFC 8292 (VAPID). The VAPID key pair is made on first use and kept in D1,
// its private half encrypted with ENCRYPTION_KEY (never in code, never logged).
import { b64uToBytes, bytesToB64u } from './auth.js';
import { encryptSecret, decryptSecret } from './secrets.js';

const enc = new TextEncoder();
const VAPID_SUB = 'https://calorie-2cj.pages.dev/';
const KEY_ROW = '__vapid__';

const concat = (...parts) => {
  const n = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(n); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

export const PUSH_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS push_config (id TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS push_subs (
     endpoint    TEXT PRIMARY KEY,
     p256dh      TEXT NOT NULL,
     auth        TEXT NOT NULL,
     tz          TEXT NOT NULL DEFAULT 'Asia/Riyadh',
     plan        TEXT NOT NULL DEFAULT '[]',
     sent        TEXT NOT NULL DEFAULT '{}',
     fails       INTEGER NOT NULL DEFAULT 0,
     created_at  INTEGER NOT NULL,
     updated_at  INTEGER NOT NULL
   )`,
];
let schemaReady = false;
export async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch(PUSH_SCHEMA.map((s) => db.prepare(s)));
  schemaReady = true;
}

// ---- VAPID keys ----
let vapidCache = null;
export async function getVapid(env) {
  if (vapidCache) return vapidCache;
  await ensureSchema(env.DB);
  const row = await env.DB.prepare('SELECT value FROM push_config WHERE id = ?').bind(KEY_ROW).first();
  let jwk;
  if (row) {
    const v = JSON.parse(row.value);
    jwk = JSON.parse(await decryptSecret(v.priv, KEY_ROW, env.ENCRYPTION_KEY));
  } else {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const priv = await encryptSecret(JSON.stringify(jwk), KEY_ROW, env.ENCRYPTION_KEY);
    // INSERT OR IGNORE: if two requests race, the first stored pair wins and both re-read it.
    await env.DB.prepare('INSERT OR IGNORE INTO push_config (id, value, updated_at) VALUES (?, ?, ?)').bind(KEY_ROW, JSON.stringify({ priv }), Date.now()).run();
    const again = await env.DB.prepare('SELECT value FROM push_config WHERE id = ?').bind(KEY_ROW).first();
    jwk = JSON.parse(await decryptSecret(JSON.parse(again.value).priv, KEY_ROW, env.ENCRYPTION_KEY));
  }
  const publicRaw = concat(new Uint8Array([4]), b64uToBytes(jwk.x), b64uToBytes(jwk.y));
  const signKey = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: jwk.d, x: jwk.x, y: jwk.y, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  vapidCache = { publicKey: bytesToB64u(publicRaw), signKey };
  return vapidCache;
}

async function vapidHeader(endpoint, vapid) {
  const aud = new URL(endpoint).origin;
  const h = bytesToB64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const p = bytesToB64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: VAPID_SUB })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, vapid.signKey, enc.encode(h + '.' + p));
  return `vapid t=${h}.${p}.${bytesToB64u(sig)}, k=${vapid.publicKey}`;
}

// RFC 8291. `salt` and `asKeyPair` may be passed only by tests (fixed vectors).
export async function encryptPayload(plaintext, p256dhB64u, authB64u, opts = {}) {
  const uaPublic = b64uToBytes(p256dhB64u);
  const authSecret = b64uToBytes(authB64u);
  const asPair = opts.asKeyPair || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', asPair.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asPair.privateKey, 256));
  const prkKey = await hmac(authSecret, ecdh);
  const ikm = await hmac(prkKey, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic, new Uint8Array([1])));
  const salt = opts.salt || crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);
  const key = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const body = typeof plaintext === 'string' ? enc.encode(plaintext) : plaintext;
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(body, new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 0x10, 0]); // 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, ct);
}

// Returns the push service's HTTP status (201/200 = accepted; 404/410 = subscription gone).
export async function sendPush(env, sub, message, { ttl = 3600, urgency = 'normal', topic } = {}) {
  const vapid = await getVapid(env);
  const body = await encryptPayload(JSON.stringify(message), sub.p256dh, sub.auth);
  const headers = {
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    TTL: String(ttl),
    Urgency: urgency,
    Authorization: await vapidHeader(sub.endpoint, vapid),
  };
  if (topic) headers.Topic = topic;
  const res = await fetch(sub.endpoint, { method: 'POST', headers, body });
  return res.status;
}

// Only well-known push services are accepted as endpoints (the server POSTs to them).
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /^web\.push\.apple\.com$/, /\.push\.apple\.com$/];
export function validEndpoint(u) {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' && u.length <= 1000 && PUSH_HOSTS.some((r) => r.test(url.hostname));
  } catch (_) { return false; }
}

// Local day 'YYYY-MM-DD' and minutes since midnight in an IANA time zone.
export function localNow(tz, now = new Date()) {
  let parts;
  try { parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now); }
  catch (_) { parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now); }
  const g = (t) => parts.find((p) => p.type === t).value;
  return { day: `${g('year')}-${g('month')}-${g('day')}`, min: Number(g('hour')) * 60 + Number(g('minute')) };
}

// Plan items sent by the app: { key, day:'YYYY-MM-DD', at:'HH:MM', title, body, action? }. Cleaned and bounded here.
export function cleanPlan(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const it of list.slice(0, 24)) {
    if (!it || typeof it !== 'object') continue;
    const key = String(it.key || '').slice(0, 40);
    const day = String(it.day || '');
    const at = String(it.at || '');
    if (!/^[a-z0-9_-]+$/i.test(key) || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(at)) continue;
    out.push({ key, day, at, title: String(it.title || 'سُعرة').slice(0, 80), body: String(it.body || '').slice(0, 240), action: it.action === 'add' ? 'add' : '' });
  }
  return out;
}

// Items that are due now: same local day, at or after their time, at most 90 minutes late, not sent yet.
export function dueItems(plan, sent, tz, now = new Date()) {
  const { day, min } = localNow(tz, now);
  return plan.filter((it) => {
    if (it.day !== day) return false;
    const [h, m] = it.at.split(':').map(Number);
    const at = h * 60 + m;
    return min >= at && min - at <= 90 && !sent[it.day + ':' + it.key];
  });
}
