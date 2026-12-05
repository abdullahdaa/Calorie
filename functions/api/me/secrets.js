// GET /api/me/secrets → { gemini_key, updated_at }   the ONLY response that ever carries the key back to the browser.
// PUT /api/me/secrets { gemini_key, updated_at } → stores AES-GCM ciphertext in user_secrets (never plaintext).
// Only the verified session can read or write its own row (google_sub from the signed cookie; a body sub is ignored).
// Responses are no-store. Nothing here logs the key.
import { json, readSession } from '../../_lib/auth.js';
import { encryptSecret, decryptSecret } from '../../_lib/secrets.js';

async function gate(request, env) {
  const u = await readSession(request, env.SESSION_SECRET);
  if (!u) return { error: json({ error: 'unauthorized' }, 401) };
  if (!env.DB) return { error: json({ error: 'db_not_configured' }, 500) };
  if (!env.ENCRYPTION_KEY || String(env.ENCRYPTION_KEY).length < 16) return { error: json({ error: 'encryption_not_configured' }, 500) };
  return { sub: u.sub };
}
const NO_STORE = { 'cache-control': 'no-store, private', pragma: 'no-cache' };

export async function onRequestGet({ request, env }) {
  const g = await gate(request, env); if (g.error) return g.error;
  let row;
  try { row = await env.DB.prepare('SELECT gemini_key_enc, updated_at FROM user_secrets WHERE google_sub = ?1').bind(g.sub).first(); }
  catch (e) { console.error('[secrets] read failed'); return json({ error: 'db_error' }, 500); }
  if (!row) return json({ gemini_key: null, updated_at: 0 }, 200, NO_STORE);
  let key;
  try { key = await decryptSecret(row.gemini_key_enc, g.sub, env.ENCRYPTION_KEY); }
  catch (_) { console.error('[secrets] decrypt failed'); return json({ error: 'decrypt_failed' }, 500); }
  return json({ gemini_key: key, updated_at: Number(row.updated_at) }, 200, NO_STORE);
}

async function write({ request, env }) {
  const g = await gate(request, env); if (g.error) return g.error;
  if (Number(request.headers.get('content-length') || 0) > 4096) return json({ error: 'request_too_large' }, 413);
  let b;
  try { b = JSON.parse(await request.text()); } catch (_) { return json({ error: 'invalid_json' }, 400); }
  const key = b && typeof b.gemini_key === 'string' ? b.gemini_key.trim() : '';
  if (!key || key.length > 512 || /\s/.test(key)) return json({ error: 'invalid_key' }, 400);
  const ts = Number(b.updated_at) || Date.now();
  if (!Number.isSafeInteger(ts) || ts <= 0) return json({ error: 'invalid_updated_at' }, 400);
  let r;
  try {
    const ct = await encryptSecret(key, g.sub, env.ENCRYPTION_KEY);
    r = await env.DB.prepare(
      'INSERT INTO user_secrets (google_sub, gemini_key_enc, updated_at) VALUES (?1, ?2, ?3) ' +
      'ON CONFLICT(google_sub) DO UPDATE SET gemini_key_enc = excluded.gemini_key_enc, updated_at = excluded.updated_at ' +
      'WHERE excluded.updated_at > user_secrets.updated_at'
    ).bind(g.sub, ct, ts).run();
  } catch (e) { console.error('[secrets] write failed'); return json({ error: 'db_error' }, 500); }
  return json({ ok: true, applied: !!(r && r.meta && r.meta.changes), updated_at: ts }, 200, NO_STORE);
}
export const onRequestPut = write;
export const onRequestPost = write;
export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'GET, PUT, POST' });
