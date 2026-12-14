// GET /api/me → { sub, name, email, terms, review_ok, admin } from a valid session cookie, else 401.
// Sliding session: every app open renews the 30-day cookie, so an account in use is never signed out (sync used to stop after 30 days).
// Each open also records the account (last seen) so the developer area can count users; that never blocks sign-in.
import { json, readSession, signSession, cookieHeader } from '../_lib/auth.js';
import { touchAccount } from '../_lib/admin.js';

export async function onRequestGet({ request, env }) {
  const u = await readSession(request, env.SESSION_SECRET);
  if (!u) return json({ error: 'unauthorized' }, 401);
  const s = await signSession(u, env.SESSION_SECRET);
  let extra = {};
  if (env.DB) { try { extra = await touchAccount(env.DB, u); } catch (_) {} }
  return json({ ...u, ...extra }, 200, { 'set-cookie': cookieHeader(s.value, s.maxAge) });
}
export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'GET' });
