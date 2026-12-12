// GET /api/push/key → { publicKey } (the VAPID public key the app subscribes with).
import { json, configured } from './_common.js';
import { getVapid } from '../../_lib/webpush.js';

export async function onRequestGet({ env }) {
  const bad = configured(env); if (bad) return bad;
  try { const v = await getVapid(env); return json({ publicKey: v.publicKey }); }
  catch (e) { console.error('[push] key failed', e && e.message); return json({ error: 'push_unavailable' }, 500); }
}
export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'GET' });
