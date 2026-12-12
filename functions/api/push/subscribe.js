// POST /api/push/subscribe { subscription, tz, plan } → stores this device's push subscription and its reminder plan.
// No account needed: the subscription itself (endpoint + auth secret) identifies the device. Nothing about meals is stored,
// only the reminder texts the app prepared (title / body / time).
import { json, configured, readBody, subFrom, cleanTz, ensureSchema } from './_common.js';
import { cleanPlan } from '../../_lib/webpush.js';

export async function onRequestPost({ request, env }) {
  const bad = configured(env); if (bad) return bad;
  const r = await readBody(request); if (r.error) return r.error;
  const s = subFrom(r.body);
  if (!s || !s.p256dh) return json({ error: 'invalid_subscription' }, 400);
  const tz = cleanTz(r.body.tz);
  const plan = JSON.stringify(cleanPlan(r.body.plan));
  const now = Date.now();
  try {
    await ensureSchema(env.DB);
    await env.DB.prepare(
      `INSERT INTO push_subs (endpoint, p256dh, auth, tz, plan, sent, fails, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, '{}', 0, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, tz = excluded.tz,
         plan = excluded.plan, fails = 0, updated_at = excluded.updated_at`
    ).bind(s.endpoint, s.p256dh, s.auth, tz, plan, now, now).run();
  } catch (e) { console.error('[push] subscribe failed', e && e.message); return json({ error: 'db_error' }, 500); }
  return json({ ok: true });
}
export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'POST' });
