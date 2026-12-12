// POST /api/push/plan { endpoint, auth, tz, plan } → replaces this device's reminder plan (auth must match).
import { json, configured, readBody, subFrom, cleanTz, ensureSchema } from './_common.js';
import { cleanPlan } from '../../_lib/webpush.js';

export async function onRequestPost({ request, env }) {
  const bad = configured(env); if (bad) return bad;
  const r = await readBody(request); if (r.error) return r.error;
  const s = subFrom(r.body);
  if (!s) return json({ error: 'invalid_subscription' }, 400);
  try {
    await ensureSchema(env.DB);
    const res = await env.DB.prepare('UPDATE push_subs SET plan = ?, tz = ?, updated_at = ? WHERE endpoint = ? AND auth = ?')
      .bind(JSON.stringify(cleanPlan(r.body.plan)), cleanTz(r.body.tz), Date.now(), s.endpoint, s.auth).run();
    if (!res.meta || !res.meta.changes) return json({ error: 'not_subscribed' }, 404);
  } catch (e) { console.error('[push] plan failed', e && e.message); return json({ error: 'db_error' }, 500); }
  return json({ ok: true });
}
export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'POST' });
