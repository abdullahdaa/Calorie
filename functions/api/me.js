// GET /api/me → { sub, name, email, terms, admin, plan? } from a valid session cookie, else 401.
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
  // 17.12.1: the account's saved plan (goal + name only), so a new phone or address can skip the first-run questions
  // even when the full restore is slow or fails. Read-only here; nothing is written.
  if (env.DB) {
    try {
      const row = await env.DB.prepare('SELECT payload FROM settings WHERE google_sub = ?1').bind(u.sub).first();
      const pl = row && JSON.parse(row.payload || '{}');
      if (pl && pl.goal && typeof pl.goal === 'object') extra.plan = { goal: pl.goal, userName: typeof pl.userName === 'string' ? pl.userName : undefined };
    } catch (_) {}
  }
  return json({ ...u, ...extra }, 200, { 'set-cookie': cookieHeader(s.value, s.maxAge) });
}
export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'GET' });
