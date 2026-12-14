// GET|POST /api/push/cron → sends every reminder that is due now, once. Called on a schedule (GitHub Actions, every
// 10 minutes). Safe to call by anyone and any number of times: an item is sent at most once (recorded in `sent`),
// only on its own local day, and at most 90 minutes after its time. A call less than 50 s after the last full run does
// nothing (so a script calling it in a loop cannot make it read the whole table again and again).
import { json, configured, ensureSchema } from './_common.js';
import { sendPush, dueItems, localNow } from '../../_lib/webpush.js';
import { runNudges } from '../../_lib/nudges.js';

const MAX_SUBS = 2000;

async function run(env) {
  const bad = configured(env); if (bad) return bad;
  await ensureSchema(env.DB);
  const gap = env.CRON_GAP_MS !== undefined ? Number(env.CRON_GAP_MS) : 50e3;
  if (gap > 0) {
    const t = Date.now();
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS cron_runs (name TEXT PRIMARY KEY, at INTEGER NOT NULL)').run();
    const got = await env.DB.prepare('INSERT INTO cron_runs (name, at) VALUES (?1, ?2) ON CONFLICT(name) DO UPDATE SET at = excluded.at WHERE cron_runs.at <= ?3')
      .bind('push', t, t - gap).run();
    if (!got.meta || !got.meta.changes) return json({ ok: true, skipped: 'too_soon' });
  }
  const { results } = await env.DB.prepare('SELECT * FROM push_subs ORDER BY updated_at DESC LIMIT ?').bind(MAX_SUBS).all();
  const now = new Date();
  let sentCount = 0, gone = 0, failed = 0;
  for (const row of results || []) {
    let plan = [], sent = {};
    try { plan = JSON.parse(row.plan || '[]'); } catch (_) {}
    try { sent = JSON.parse(row.sent || '{}'); } catch (_) {}
    const due = dueItems(plan, sent, row.tz, now);
    if (!due.length) continue;
    // Several due at once (a late run): send only the latest of each kind, mark all as sent.
    const latest = new Map(); for (const it of due) latest.set(it.key, it);
    for (const it of due) sent[it.day + ':' + it.key] = Date.now();
    // Keep `sent` small: drop marks older than 3 days.
    const cutoff = localNow(row.tz, new Date(now.getTime() - 3 * 864e5)).day;
    for (const k of Object.keys(sent)) if (k !== 'test' && k.slice(0, 10) < cutoff) delete sent[k];
    await env.DB.prepare('UPDATE push_subs SET sent = ? WHERE endpoint = ?').bind(JSON.stringify(sent), row.endpoint).run();
    for (const it of latest.values()) {
      let status = 0;
      try { status = await sendPush(env, row, { key: it.key, day: it.day, title: it.title, body: it.body, action: it.action || 'open', tag: 'su3rah-' + it.key + '-' + it.day }, { ttl: 3 * 3600, urgency: 'high', topic: it.key.slice(0, 32) }); }
      catch (e) { console.error('[push] send failed', e && e.message); }
      if (status === 404 || status === 410) { gone++; await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(row.endpoint).run(); break; }
      if (status >= 200 && status < 300) sentCount++;
      else { failed++; await env.DB.prepare('UPDATE push_subs SET fails = fails + 1 WHERE endpoint = ?').bind(row.endpoint).run(); }
    }
  }
  await env.DB.prepare('DELETE FROM push_subs WHERE fails >= 30').run();
  // Friend nudges run after the reminders and can never break them.
  let friends = null;
  try { friends = await runNudges(env, now); } catch (e) { console.error('[push] nudges failed', e && e.message); friends = { error: true }; }
  return json({ ok: true, checked: (results || []).length, sent: sentCount, gone, failed, friends });
}
export async function onRequestGet({ env }) {
  try { return await run(env); } catch (e) { console.error('[push] cron failed', e && e.message); return json({ error: 'push_unavailable' }, 500); }
}
export const onRequestPost = onRequestGet;
