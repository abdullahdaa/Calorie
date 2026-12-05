// POST /api/sync/photo  { id, data, updated_at, deleted }   one photo per request, request body <= 300 KB → else 413
// GET  /api/sync/photo?id=ph_…                              → { id, data, updated_at, deleted } (lazy download, only when shown)
// The user is ONLY the session's google_sub.
import { json } from '../../_lib/auth.js';
import { requireUser } from '../../_lib/sync.js';
import { MAX_PHOTO_REQUEST_BYTES, PHOTO_ID, PHOTO_DATA, photoUpsert } from '../../_lib/photos.js';

const enc = new TextEncoder();

export async function onRequestPost({ request, env }) {
  const u = await requireUser(request, env);
  if (u.error) return u.error;
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_PHOTO_REQUEST_BYTES) return json({ error: 'photo_too_large', max_bytes: MAX_PHOTO_REQUEST_BYTES }, 413);
  const text = await request.text();
  if (enc.encode(text).length > MAX_PHOTO_REQUEST_BYTES) return json({ error: 'photo_too_large', max_bytes: MAX_PHOTO_REQUEST_BYTES }, 413);
  let b;
  try { b = JSON.parse(text); } catch (_) { return json({ error: 'invalid_json' }, 400); }
  if (!b || typeof b !== 'object') return json({ error: 'invalid_json' }, 400);
  const id = b.id, ts = Number(b.updated_at), deleted = b.deleted ? 1 : 0;
  const data = typeof b.data === 'string' ? b.data : '';
  if (typeof id !== 'string' || !PHOTO_ID.test(id)) return json({ error: 'invalid_id' }, 400);
  if (!Number.isSafeInteger(ts) || ts <= 0) return json({ error: 'invalid_updated_at' }, 400);
  if (!deleted && !PHOTO_DATA.test(data)) return json({ error: 'invalid_data' }, 400);
  if (deleted && data && !PHOTO_DATA.test(data)) return json({ error: 'invalid_data' }, 400);
  let r;
  try { r = await photoUpsert(env.DB, u.sub, { id, data, updated_at: ts, deleted }).run(); }
  catch (e) { console.error('[sync] photo push failed', e && e.message); return json({ error: 'db_error' }, 500); }
  const applied = !!(r && r.meta && r.meta.changes);
  return json({ ok: true, id, applied, bytes: data.length, server_time: Date.now() });
}

export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env);
  if (u.error) return u.error;
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!PHOTO_ID.test(id)) return json({ error: 'invalid_id' }, 400);
  let row;
  try { row = await env.DB.prepare('SELECT id, data, updated_at, deleted FROM photos WHERE google_sub = ?1 AND id = ?2').bind(u.sub, id).first(); }
  catch (e) { console.error('[sync] photo get failed', e && e.message); return json({ error: 'db_error' }, 500); }
  if (!row) return json({ error: 'not_found' }, 404);
  return json({ id: row.id, data: row.data, updated_at: Number(row.updated_at), deleted: row.deleted ? 1 : 0 }, 200, { 'cache-control': 'private, max-age=86400' });
}
export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'GET, POST' });
