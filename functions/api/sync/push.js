// POST /api/sync/push  { records: [{ type, id, updated_at, deleted, payload }] }  (≤ 100 records, each payload ≤ 512 KB)
// Upserts a record only if its updated_at is newer than the stored one. The user is ONLY the session's google_sub.
import { json } from '../../_lib/auth.js';
import { requireUser, ensureSyncSchema, validateBatch, upsertStatement } from '../../_lib/sync.js';

export async function onRequestPost({ request, env }) {
  const u = await requireUser(request, env);
  if (u.error) return u.error;
  const len = Number(request.headers.get('content-length') || 0);
  if (len > 60 * 1024 * 1024) return json({ error: 'request_too_large' }, 413);
  const v = validateBatch(await request.text());
  if (v.error) return v.error;
  if (!v.records.length) return json({ ok: true, received: 0, applied: 0, skipped: 0 });
  let results;
  try { await ensureSyncSchema(env.DB); results = await env.DB.batch(v.records.map((r) => upsertStatement(env.DB, u.sub, r))); }
  catch (e) { console.error('[sync] push failed', e && e.message); return json({ error: 'db_error' }, 500); }
  const applied = results.reduce((a, r) => a + ((r && r.meta && r.meta.changes) ? 1 : 0), 0);
  return json({ ok: true, received: v.records.length, applied, skipped: v.records.length - applied, server_time: Date.now() });
}
export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'POST' });
