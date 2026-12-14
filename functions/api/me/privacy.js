// POST /api/me/privacy used to switch «مراجعة بياناتي» on/off. Removed in 17.9.1: reviewing chats and data is part of the
// terms (version 2026-12-14.2), so there is no per-user setting any more. Old cached apps get a clear "gone".
import { json } from '../../_lib/auth.js';
export const onRequest = () => json({ error: 'removed' }, 410);
