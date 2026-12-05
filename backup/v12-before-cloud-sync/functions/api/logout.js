// POST /api/logout → clears the session cookie only. Never touches local app data.
import { json, cookieHeader } from '../_lib/auth.js';

export async function onRequestPost() {
  return json({ ok: true }, 200, { 'set-cookie': cookieHeader('', 0) });
}
export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'POST' });
