// GET /api/config → public client config. The Google client ID is public by design (not a secret).
import { json } from '../_lib/auth.js';

export async function onRequestGet({ env }) {
  return json({ googleClientId: env.GOOGLE_CLIENT_ID || '' });
}
export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'GET' });
