// GET /api/me → { sub, name, email } from a valid session cookie, else 401.
import { json, readSession } from '../_lib/auth.js';

export async function onRequestGet({ request, env }) {
  const u = await readSession(request, env.SESSION_SECRET);
  return u ? json(u) : json({ error: 'unauthorized' }, 401);
}
export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'GET' });
