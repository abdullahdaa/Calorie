// POST /api/push/unsubscribe { endpoint, auth } → removes this device (auth must match).
import { json, configured, readBody, subFrom, ensureSchema } from './_common.js';

export async function onRequestPost({ request, env }) {
  const bad = configured(env); if (bad) return bad;
  const r = await readBody(request); if (r.error) return r.error;
  const s = subFrom(r.body);
  if (!s) return json({ error: 'invalid_subscription' }, 400);
  try { await ensureSchema(env.DB); await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ? AND auth = ?').bind(s.endpoint, s.auth).run(); }
  catch (e) { console.error('[push] unsubscribe failed', e && e.message); return json({ error: 'db_error' }, 500); }
  return json({ ok: true });
}
export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'POST' });
