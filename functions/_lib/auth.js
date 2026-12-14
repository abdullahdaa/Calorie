// Shared helpers for سُعرة Google sign-in (Cloudflare Pages Functions, Web Crypto only — no dependencies).
// This file exports no onRequest* handler, so it does not become a route.

export const COOKIE = 'su3rah_session';
export const SESSION_DAYS = 30;

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64uToBytes(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function bytesToB64u(buf) {
  const b = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const parseJsonPart = (p) => JSON.parse(dec.decode(b64uToBytes(p)));

export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  });
}

// ---- Google JWKS (cached in the isolate, refreshed on kid miss or after 1h) ----
const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
let jwksCache = { keys: null, at: 0 };

async function getJwks(force = false) {
  const now = Date.now();
  if (!force && jwksCache.keys && now - jwksCache.at < 3600e3) return jwksCache.keys;
  const res = await fetch(JWKS_URL, { cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!res.ok) throw new Error('jwks_fetch_failed');
  const data = await res.json();
  if (!data || !Array.isArray(data.keys)) throw new Error('jwks_bad');
  jwksCache = { keys: data.keys, at: now };
  return data.keys;
}

// Verifies a Google ID token. Returns { sub, name, email } or throws Error('invalid_token' | ...).
export async function verifyGoogleIdToken(token, clientId) {
  if (typeof token !== 'string' || token.length > 4096) throw new Error('invalid_token');
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('invalid_token');
  let header, payload;
  try { header = parseJsonPart(parts[0]); payload = parseJsonPart(parts[1]); } catch (_) { throw new Error('invalid_token'); }
  if (!header || header.alg !== 'RS256' || !header.kid) throw new Error('invalid_token');

  let keys = await getJwks();
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) { keys = await getJwks(true); jwk = keys.find((k) => k.kid === header.kid); }
  if (!jwk) throw new Error('invalid_token');

  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  let sig;
  try { sig = b64uToBytes(parts[2]); } catch (_) { throw new Error('invalid_token'); }
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sig, enc.encode(parts[0] + '.' + parts[1]));
  if (!ok) throw new Error('invalid_token');

  // Claims — only checked AFTER the signature is proven valid.
  const now = Math.floor(Date.now() / 1000);
  if (!clientId || payload.aud !== clientId) throw new Error('invalid_token');
  if (payload.iss !== 'accounts.google.com' && payload.iss !== 'https://accounts.google.com') throw new Error('invalid_token');
  if (typeof payload.exp !== 'number' || payload.exp <= now) throw new Error('invalid_token');
  if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('invalid_token');
  return {
    sub: payload.sub,
    name: String(payload.name || payload.given_name || '').slice(0, 120),
    email: String(payload.email || '').slice(0, 254),
  };
}

// ---- Session cookie: base64url(payload).base64url(HMAC-SHA256) ----
async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function signSession(user, secret) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const body = bytesToB64u(enc.encode(JSON.stringify({ sub: user.sub, name: user.name, email: user.email, exp })));
  const mac = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(body));
  return { value: body + '.' + bytesToB64u(mac), maxAge: SESSION_DAYS * 86400 };
}

export async function readSession(request, secret) {
  if (!secret) return null;
  const m = /(?:^|;\s*)su3rah_session=([^;]+)/.exec(request.headers.get('cookie') || '');
  if (!m) return null;
  const parts = m[1].split('.');
  if (parts.length !== 2) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), b64uToBytes(parts[1]), enc.encode(parts[0]));
    if (!ok) return null;
    const p = parseJsonPart(parts[0]);
    if (!p || typeof p.exp !== 'number' || p.exp <= Math.floor(Date.now() / 1000) || !p.sub) return null;
    return { sub: p.sub, name: p.name || '', email: p.email || '' };
  } catch (_) { return null; }
}

export function cookieHeader(value, maxAge) {
  return `${COOKIE}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}
