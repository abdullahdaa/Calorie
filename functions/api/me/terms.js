// POST /api/me/terms { version } → records that this account accepted the terms of that version.
import { json, readSession } from '../../_lib/auth.js';
import { touchAccount, TERMS_VERSION } from '../../_lib/admin.js';

export async function onRequestPost({ request, env }) {
  const u = await readSession(request, env.SESSION_SECRET);
  if (!u) return json({ error: 'unauthorized' }, 401);
  if (!env.DB) return json({ error: 'db_not_configured' }, 500);
  let v = '';
  try { v = String((await request.json()).version || ''); } catch (_) {}
  if (v !== TERMS_VERSION) return json({ error: 'old_version', current: TERMS_VERSION }, 409);
  await touchAccount(env.DB, u);
  await env.DB.prepare('UPDATE accounts SET terms_version = ?2, terms_at = ?3 WHERE google_sub = ?1').bind(u.sub, v, Date.now()).run();
  return json({ ok: true, version: v });
}
export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'POST' });
