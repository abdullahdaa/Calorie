// POST /api/push/test { endpoint, auth } → sends one sample notification to this device now (at most once every 20 s).
import { json, configured, readBody, subFrom, ensureSchema } from './_common.js';
import { sendPush } from '../../_lib/webpush.js';

export async function onRequestPost({ request, env }) {
  const bad = configured(env); if (bad) return bad;
  const r = await readBody(request); if (r.error) return r.error;
  const s = subFrom(r.body);
  if (!s) return json({ error: 'invalid_subscription' }, 400);
  try {
    await ensureSchema(env.DB);
    const row = await env.DB.prepare('SELECT * FROM push_subs WHERE endpoint = ? AND auth = ?').bind(s.endpoint, s.auth).first();
    if (!row) return json({ error: 'not_subscribed' }, 404);
    let sent = {}; try { sent = JSON.parse(row.sent || '{}'); } catch (_) {}
    if (sent.test && Date.now() - sent.test < 20000) return json({ error: 'too_soon' }, 429);
    sent.test = Date.now();
    await env.DB.prepare('UPDATE push_subs SET sent = ? WHERE endpoint = ?').bind(JSON.stringify(sent), s.endpoint).run();
    const status = await sendPush(env, row, {
      key: 'test', title: 'سُعرة', body: 'هكذا ستصلك تذكيراتي، حتى والتطبيق مغلق.', action: 'open', tag: 'su3rah-test-' + Date.now(),
    }, { ttl: 120, urgency: 'high' });
    if (status === 404 || status === 410) { await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(s.endpoint).run(); return json({ error: 'subscription_gone' }, 410); }
    if (status >= 300) return json({ error: 'push_rejected', status }, 502);
    return json({ ok: true, status });
  } catch (e) { console.error('[push] test failed', e && e.message); return json({ error: 'push_unavailable' }, 500); }
}
export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'POST' });
