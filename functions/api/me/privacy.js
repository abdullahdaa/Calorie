// POST /api/me/privacy { review_ok: true|false } → whether the سُعرة team may review this account's chats and data to improve the app.
import { json, readSession } from '../../_lib/auth.js';
import { touchAccount } from '../../_lib/admin.js';

export async function onRequestPost({ request, env }) {
  const u = await readSession(request, env.SESSION_SECRET);
  if (!u) return json({ error: 'unauthorized' }, 401);
  if (!env.DB) return json({ error: 'db_not_configured' }, 500);
  let ok;
  try { ok = (await request.json()).review_ok; } catch (_) {}
  if (typeof ok !== 'boolean') return json({ error: 'review_ok_required' }, 400);
  await touchAccount(env.DB, u);
  await env.DB.prepare('UPDATE accounts SET review_ok = ?2, review_at = ?3 WHERE google_sub = ?1').bind(u.sub, ok ? 1 : 0, Date.now()).run();
  return json({ ok: true, review_ok: ok });
}
export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'POST' });
