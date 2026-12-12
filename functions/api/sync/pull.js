// GET /api/sync/pull?since=<ms>&cursor=<opaque>  → this user's records changed after `since`, 200 per page.
import { json } from '../../_lib/auth.js';
import { requireUser, ensureSyncSchema, pullStatements, mergePulled, encodeCursor, decodeCursor, PAGE } from '../../_lib/sync.js';

export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env);
  if (u.error) return u.error;
  const q = new URL(request.url).searchParams;
  const since = q.has('since') ? Number(q.get('since')) : 0;
  if (!Number.isSafeInteger(since) || since < 0) return json({ error: 'invalid_since' }, 400);
  const cursor = decodeCursor(q.get('cursor'));
  if (cursor === undefined) return json({ error: 'invalid_cursor' }, 400);
  let rows;
  try { await ensureSyncSchema(env.DB); rows = mergePulled(await env.DB.batch(pullStatements(env.DB, u.sub, since, cursor))); }
  catch (e) { console.error('[sync] pull failed', e && e.message); return json({ error: 'db_error' }, 500); }
  const has_more = rows.length > PAGE;
  const page = rows.slice(0, PAGE).map((r) => {
    let payload = {}; try { payload = JSON.parse(r.payload); } catch (_) {}
    return { type: r.type, id: r.id, updated_at: Number(r.updated_at), deleted: r.deleted ? 1 : 0, payload };
  });
  return json({ records: page, has_more, next_cursor: has_more ? encodeCursor(page[page.length - 1]) : null, server_time: Date.now() });
}
export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'GET' });
