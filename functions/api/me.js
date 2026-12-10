// GET /api/me → { sub, name, email } from a valid session cookie, else 401.
// Sliding session: every app open renews the 30-day cookie, so an account in use is never signed out (sync used to stop after 30 days).
import { json, readSession, signSession, cookieHeader } from '../_lib/auth.js';

export async function onRequestGet({ request, env }) {
  const u = await readSession(request, env.SESSION_SECRET);
  if (!u) return json({ error: 'unauthorized' }, 401);
  const s = await signSession(u, env.SESSION_SECRET);
  return json(u, 200, { 'set-cookie': cookieHeader(s.value, s.maxAge) });
}
export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'GET' });
