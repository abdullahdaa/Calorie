// GET /api/sync/photos?since=<ms>&after=<id>  → pull path for photos: ids + timestamps only (no bytes), 500 per page.
// Bytes are fetched lazily one by one through GET /api/sync/photo?id=… when a photo is shown.
import { json } from '../../_lib/auth.js';
import { requireUser } from '../../_lib/sync.js';
import { PHOTO_PAGE, PHOTO_ID } from '../../_lib/photos.js';

export async function onRequestGet({ request, env }) {
  const u = await requireUser(request, env);
  if (u.error) return u.error;
  const q = new URL(request.url).searchParams;
  const since = q.has('since') ? Number(q.get('since')) : 0;
  if (!Number.isSafeInteger(since) || since < 0) return json({ error: 'invalid_since' }, 400);
  const cur = q.get('cursor') || '';
  let cts = since, cid = '';
  if (cur) {
    const m = /^(\d{1,16}):(.{1,90})$/.exec(cur);
    if (!m || !PHOTO_ID.test(m[2])) return json({ error: 'invalid_cursor' }, 400);
    cts = Number(m[1]); cid = m[2];
  }
  let rows;
  try {
    rows = (await env.DB.prepare(
      'SELECT id, updated_at, deleted, length(data) AS bytes FROM photos WHERE google_sub = ?1 AND (updated_at > ?2 OR (updated_at = ?2 AND id > ?3)) ' +
      `ORDER BY updated_at, id LIMIT ${PHOTO_PAGE + 1}`
    ).bind(u.sub, cts, cur ? cid : '￿').all()).results || [];
  } catch (e) { console.error('[sync] photos list failed', e && e.message); return json({ error: 'db_error' }, 500); }
  const has_more = rows.length > PHOTO_PAGE;
  const page = rows.slice(0, PHOTO_PAGE).map((r) => ({ id: r.id, updated_at: Number(r.updated_at), deleted: r.deleted ? 1 : 0, bytes: Number(r.bytes) }));
  const last = page[page.length - 1];
  return json({ photos: page, has_more, next_cursor: has_more ? last.updated_at + ':' + last.id : null, server_time: Date.now() });
}
export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'GET' });
