// Per-user secret encryption (no route). AES-256-GCM with a server key from env ENCRYPTION_KEY (never in code).
// ENCRYPTION_KEY: 32 random bytes as base64/base64url (recommended: `openssl rand -base64 32`); any other string is
// stretched with SHA-256. The google_sub is bound as additional data, so a row cannot be decrypted under another account.
// Plaintext keys and ENCRYPTION_KEY are never logged.
import { b64uToBytes, bytesToB64u } from './auth.js';

const enc = new TextEncoder();
const dec = new TextDecoder();
const keyCache = new Map();

async function aesKey(secret) {
  if (typeof secret !== 'string' || secret.length < 16) throw new Error('encryption_not_configured');
  if (keyCache.has(secret)) return keyCache.get(secret);
  let raw = null;
  try { const b = b64uToBytes(secret.trim()); if (b.length === 32) raw = b; } catch (_) {}
  if (!raw) raw = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(secret)));
  const k = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  keyCache.set(secret, k);
  return k;
}
const aad = (sub) => enc.encode('su3rah:gemini_key:' + sub);

export async function encryptSecret(plain, sub, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(sub) }, await aesKey(secret), enc.encode(plain));
  return 'v1.' + bytesToB64u(iv) + '.' + bytesToB64u(ct);
}
export async function decryptSecret(stored, sub, secret) {
  const p = String(stored || '').split('.');
  if (p.length !== 3 || p[0] !== 'v1') throw new Error('bad_ciphertext');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64uToBytes(p[1]), additionalData: aad(sub) }, await aesKey(secret), b64uToBytes(p[2]));
  return dec.decode(pt);
}
