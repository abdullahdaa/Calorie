// Shared request checks for /api/push/* (a file starting with _ is not a route).
import { json } from '../../_lib/auth.js';
import { ensureSchema, validEndpoint } from '../../_lib/webpush.js';

export function configured(env) {
  if (!env.DB) return json({ error: 'db_not_configured' }, 503);
  if (!env.ENCRYPTION_KEY || String(env.ENCRYPTION_KEY).length < 16) return json({ error: 'encryption_not_configured' }, 503);
  return null;
}
export async function readBody(request) {
  const text = await request.text();
  if (text.length > 32 * 1024) return { error: json({ error: 'too_large' }, 413) };
  try { return { body: JSON.parse(text || '{}') }; } catch (_) { return { error: json({ error: 'invalid_json' }, 400) }; }
}
export function subFrom(body) {
  const s = body && body.subscription ? body.subscription : body;
  const endpoint = s && String(s.endpoint || '');
  const auth = s && (s.keys ? s.keys.auth : s.auth);
  const p256dh = s && (s.keys ? s.keys.p256dh : s.p256dh);
  if (!validEndpoint(endpoint)) return null;
  if (typeof auth !== 'string' || !/^[A-Za-z0-9_-]{16,32}$/.test(auth)) return null;
  if (p256dh !== undefined && (typeof p256dh !== 'string' || !/^[A-Za-z0-9_-]{80,100}$/.test(p256dh))) return null;
  return { endpoint, auth, p256dh };
}
export function cleanTz(tz) {
  const t = String(tz || 'Asia/Riyadh').slice(0, 64);
  try { new Intl.DateTimeFormat('en', { timeZone: t }); return t; } catch (_) { return 'Asia/Riyadh'; }
}
export { json, ensureSchema };
