// Accounts, terms acceptance, privacy choice and the developer (admin) area. No route: exports no onRequest* handler.
//
// Who is an admin: ONLY a row in the `admins` table, keyed by the Google account's fixed id (sub). It is added by hand
// in D1; nothing in a request, the browser or an email address can make anyone an admin.
// Entering the admin area also needs a 6-digit code from an authenticator app (TOTP, RFC 6238), and then gives a
// separate 1-hour cookie that only /api/admin/* receives. Every admin sign-in, failed code and view of a person's data is
// written to `admin_log`, and each admin sign-in sends a push alert to the admin's own devices.
import { json, readSession, b64uToBytes, bytesToB64u } from './auth.js';
import { sendPush } from './webpush.js';

export const TERMS_VERSION = '2026-12-14';
const enc = new TextEncoder();
const dec = new TextDecoder();

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS accounts (google_sub TEXT PRIMARY KEY, email TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, terms_version TEXT NOT NULL DEFAULT '', terms_at INTEGER NOT NULL DEFAULT 0, review_ok INTEGER NOT NULL DEFAULT 1, review_at INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS idx_accounts_seen ON accounts (last_seen)`,
  `CREATE TABLE IF NOT EXISTS admins (google_sub TEXT PRIMARY KEY, note TEXT NOT NULL DEFAULT '', totp TEXT NOT NULL DEFAULT '', totp_ok INTEGER NOT NULL DEFAULT 0, added_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS admin_log (id INTEGER PRIMARY KEY AUTOINCREMENT, admin_sub TEXT NOT NULL, action TEXT NOT NULL, target_sub TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_admin_log_at ON admin_log (at)`,
];
let ready = false;
export async function ensureAdminSchema(db) {
  if (ready) return;
  await db.batch(SCHEMA.map((q) => db.prepare(q)));
  ready = true;
}

// ---- accounts ----
export async function touchAccount(db, u) {
  await ensureAdminSchema(db);
  const now = Date.now();
  await db.prepare(
    `INSERT INTO accounts (google_sub, email, name, created_at, last_seen) VALUES (?1, ?2, ?3, ?4, ?4)
     ON CONFLICT(google_sub) DO UPDATE SET email = excluded.email, name = excluded.name, last_seen = excluded.last_seen`
  ).bind(u.sub, String(u.email || '').slice(0, 254), String(u.name || '').slice(0, 120), now).run();
  const a = await db.prepare('SELECT terms_version, terms_at, review_ok FROM accounts WHERE google_sub = ?1').bind(u.sub).first();
  const adm = await db.prepare('SELECT 1 AS x FROM admins WHERE google_sub = ?1').bind(u.sub).first();
  return {
    terms: { version: (a && a.terms_version) || '', at: (a && a.terms_at) || 0, current: TERMS_VERSION },
    review_ok: a ? !!a.review_ok : true,
    // Only tells the app to show the hidden entry; every admin route checks again on the server, with the code.
    admin: !!adm,
  };
}

// ---- small crypto helpers ----
async function hmac(keyBytes, msg, hash = 'SHA-256') {
  const k = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, typeof msg === 'string' ? enc.encode(msg) : msg));
}
function timingSafeEq(a, b) {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function aesKey(secret) {
  if (typeof secret !== 'string' || secret.length < 16) throw new Error('encryption_not_configured');
  let raw = null;
  try { const b = b64uToBytes(secret.trim()); if (b.length === 32) raw = b; } catch (_) {}
  if (!raw) raw = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(secret)));
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
const totpAad = (sub) => enc.encode('su3rah:admin_totp:' + sub);
async function sealTotp(b32, sub, env) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: totpAad(sub) }, await aesKey(env.ENCRYPTION_KEY || env.SESSION_SECRET), enc.encode(b32));
  return 'v1.' + bytesToB64u(iv) + '.' + bytesToB64u(ct);
}
async function openTotp(stored, sub, env) {
  const p = String(stored || '').split('.');
  if (p.length !== 3 || p[0] !== 'v1') throw new Error('bad_ciphertext');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64uToBytes(p[1]), additionalData: totpAad(sub) }, await aesKey(env.ENCRYPTION_KEY || env.SESSION_SECRET), b64uToBytes(p[2]));
  return dec.decode(pt);
}

// ---- TOTP (RFC 6238: HMAC-SHA1, 30 s, 6 digits) ----
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(bytes) {
  let bits = 0, val = 0, out = '';
  for (const b of bytes) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
export function base32Decode(s) {
  s = String(s).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, val = 0; const out = [];
  for (const c of s) { val = (val << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return new Uint8Array(out);
}
export async function totpAt(b32, counter) {
  const msg = new Uint8Array(8); let c = counter;
  for (let i = 7; i >= 0; i--) { msg[i] = c & 255; c = Math.floor(c / 256); }
  const h = await hmac(base32Decode(b32), msg, 'SHA-1');
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1e6).padStart(6, '0');
}
export async function totpCheck(b32, code, now = Date.now()) {
  code = String(code || '').replace(/\D/g, '');
  if (code.length !== 6) return false;
  const t = Math.floor(now / 30000);
  for (const d of [0, -1, 1]) if (timingSafeEq(await totpAt(b32, t + d), code)) return true;
  return false;
}

// ---- admin session (separate cookie, 1 hour, only sent to /api/admin) ----
const ADMIN_COOKIE = 'su3rah_admin';
const ADMIN_TTL = 3600;
async function adminMac(sub, exp, secret) { return bytesToB64u(await hmac(enc.encode('admin:' + secret), sub + '|' + exp)); }
export async function adminCookie(sub, secret) {
  const exp = Math.floor(Date.now() / 1000) + ADMIN_TTL;
  const v = bytesToB64u(enc.encode(sub)) + '.' + exp + '.' + (await adminMac(sub, exp, secret));
  return `${ADMIN_COOKIE}=${v}; HttpOnly; Secure; SameSite=Strict; Path=/api/admin; Max-Age=${ADMIN_TTL}`;
}
export const clearAdminCookie = () => `${ADMIN_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/api/admin; Max-Age=0`;
async function readAdminCookie(request, sub, secret) {
  const m = new RegExp('(?:^|;\\s*)' + ADMIN_COOKIE + '=([^;]+)').exec(request.headers.get('cookie') || '');
  if (!m) return false;
  const [s64, exp, mac] = m[1].split('.');
  try {
    if (dec.decode(b64uToBytes(s64)) !== sub) return false;
    if (!(Number(exp) > Math.floor(Date.now() / 1000))) return false;
    return timingSafeEq(mac || '', await adminMac(sub, Number(exp), secret));
  } catch (_) { return false; }
}

const notFound = () => json({ error: 'not_found' }, 404);
// Returns { sub, row, unlocked } for an admin account, else { error } (a plain 404, so the area's existence is not revealed).
export async function adminContext(request, env) {
  if (!env.DB || !env.SESSION_SECRET) return { error: notFound() };
  const u = await readSession(request, env.SESSION_SECRET);
  if (!u) return { error: notFound() };
  await ensureAdminSchema(env.DB);
  const row = await env.DB.prepare('SELECT * FROM admins WHERE google_sub = ?1').bind(u.sub).first();
  if (!row) return { error: notFound() };
  const unlocked = !!row.totp_ok && await readAdminCookie(request, u.sub, env.SESSION_SECRET);
  return { sub: u.sub, user: u, row, unlocked };
}

export const clientIp = (request) => String(request.headers.get('cf-connecting-ip') || '').slice(0, 64);
export async function logAdmin(db, adminSub, action, target = '', detail = '', ip = '') {
  await db.prepare('INSERT INTO admin_log (admin_sub, action, target_sub, detail, ip, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
    .bind(adminSub, action, target, String(detail || '').slice(0, 300), ip, Date.now()).run();
}

export async function startEnroll(env, ctx) {
  if (ctx.row.totp_ok) return { error: json({ error: 'already_enrolled' }, 409) };
  const b32 = base32Encode(crypto.getRandomValues(new Uint8Array(20)));
  await env.DB.prepare('UPDATE admins SET totp = ?2, totp_ok = 0 WHERE google_sub = ?1').bind(ctx.sub, await sealTotp(b32, ctx.sub, env)).run();
  const label = encodeURIComponent('سُعرة:' + (ctx.user.email || 'admin'));
  return { secret: b32, uri: `otpauth://totp/${label}?secret=${b32}&issuer=${encodeURIComponent('سُعرة')}&algorithm=SHA1&digits=6&period=30` };
}

// Up to 5 wrong codes in 15 minutes, then the area stays locked for those 15 minutes.
export async function verifyCode(env, ctx, code, ip) {
  const since = Date.now() - 15 * 60e3;
  const f = await env.DB.prepare("SELECT COUNT(*) AS n FROM admin_log WHERE admin_sub = ?1 AND action = 'code_wrong' AND at > ?2").bind(ctx.sub, since).first();
  if (f && f.n >= 5) return { error: json({ error: 'locked', minutes: 15 }, 429) };
  if (!ctx.row.totp) return { error: json({ error: 'not_enrolled' }, 409) };
  const b32 = await openTotp(ctx.row.totp, ctx.sub, env);
  if (!(await totpCheck(b32, code))) { await logAdmin(env.DB, ctx.sub, 'code_wrong', '', '', ip); return { error: json({ error: 'wrong_code', left: Math.max(0, 4 - ((f && f.n) || 0)) }, 401) }; }
  if (!ctx.row.totp_ok) await env.DB.prepare('UPDATE admins SET totp_ok = 1 WHERE google_sub = ?1').bind(ctx.sub).run();
  await logAdmin(env.DB, ctx.sub, ctx.row.totp_ok ? 'sign_in' : 'enrolled_and_sign_in', '', '', ip);
  try { await alertAdmin(env, ctx.sub); } catch (_) {}
  return { cookie: await adminCookie(ctx.sub, env.SESSION_SECRET) };
}

// A push to every device where this admin account turned reminders on.
async function alertAdmin(env, sub) {
  const rows = await env.DB.prepare(
    'SELECT ps.* FROM push_accounts pa JOIN push_subs ps ON ps.endpoint = pa.endpoint WHERE pa.google_sub = ?1 LIMIT 5'
  ).bind(sub).all();
  const t = new Date().toLocaleTimeString('ar-SA-u-nu-latn', { timeZone: 'Asia/Riyadh', hour: 'numeric', minute: '2-digit' });
  for (const d of (rows && rows.results) || []) {
    try { await sendPush(env, d, { key: 'admin-' + Date.now(), title: 'سُعرة · لوحة المبرمج', body: 'دخول جديد إلى لوحة المبرمج الساعة ' + t + '. إذا لم تكن أنت، أوقف حسابك فوراً.', tag: 'su3rah-admin' }, { ttl: 3600, urgency: 'high', topic: 'admin' }); } catch (_) {}
  }
}
