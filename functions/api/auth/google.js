// POST /api/auth/google  { credential }  → verifies the Google ID token, sets the signed session cookie.
import { json, verifyGoogleIdToken, signSession, cookieHeader } from '../../_lib/auth.js';
import { rateHit, ipOf } from '../../_lib/rate.js';

export async function onRequestPost({ request, env }) {
  if (!env.GOOGLE_CLIENT_ID || !env.SESSION_SECRET) return json({ error: 'server_not_configured' }, 500);
  const rl = rateHit('signin', ipOf(request), 20, 60e3);
  if (!rl.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(rl.retry) });
  let credential;
  try { credential = (await request.json()).credential; } catch (_) { return json({ error: 'invalid_token' }, 401); }
  let user;
  try { user = await verifyGoogleIdToken(credential, env.GOOGLE_CLIENT_ID); }
  catch (e) { return json({ error: e && e.message === 'jwks_fetch_failed' ? 'verification_unavailable' : 'invalid_token' }, e && e.message === 'jwks_fetch_failed' ? 503 : 401); }
  const s = await signSession(user, env.SESSION_SECRET);
  return json({ sub: user.sub, name: user.name, email: user.email }, 200, { 'set-cookie': cookieHeader(s.value, s.maxAge) });
}

export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'POST' });
