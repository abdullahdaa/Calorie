// سُعرة — friendly friend nudges (v17.5). No route. Called by /api/push/cron every few minutes.
// Who gets one: a signed-in person who follows a friend, has push reminders on for a device (push_accounts ↔ push_subs),
// and has not turned nudges off (friend_prefs). What it says: only what that friend already shares with them.
//  - protein: the friend reached their OWN protein goal today (needs share.macros), and the person has not yet.
//  - point:   in an active challenge between them, the friend earned today's point, and the person has not yet.
// Limits: Riyadh 13:00–21:30, one nudge per friend per day, at most 2 a day per person. No names of anyone but the friend.
import { ensureFriendSchema, readDays, parseShare, dayScore, riyadhToday, addDays } from './friends.js';
import { sendPush } from './webpush.js';

const START_MIN = 13 * 60, END_MIN = 21 * 60 + 30, PER_DAY = 2, MAX_PEOPLE = 500, MAX_FRIENDS = 30;

function riyadhMinutes(now) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const g = (t) => Number(p.find((x) => x.type === t).value);
  return g('hour') * 60 + g('minute');
}
const nameOf = (p) => (p && (p.name || p.handle)) || 'صديقك';

// Returns { checked, sent, gone } — never throws for one person's failure.
export async function runNudges(env, now = new Date(), { force = false } = {}) {
  const db = env.DB;
  await ensureFriendSchema(db);
  const min = riyadhMinutes(now);
  if (!force && (min < START_MIN || min > END_MIN)) return { checked: 0, sent: 0, gone: 0, window: false };
  const day = riyadhToday(now);
  // People with at least one push device and nudges on.
  const { results: people } = await db.prepare(
    `SELECT DISTINCT pa.google_sub AS sub FROM push_accounts pa JOIN push_subs ps ON ps.endpoint = pa.endpoint
     LEFT JOIN friend_prefs fp ON fp.google_sub = pa.google_sub
     WHERE pa.nudges = 1 AND COALESCE(fp.nudges, 1) = 1 LIMIT ${MAX_PEOPLE}`
  ).all();
  let checked = 0, sent = 0, gone = 0;
  const cache = new Map();
  const today = async (sub) => {
    if (!cache.has(sub)) cache.set(sub, readDays(db, sub, day, day).then((D) => D.days[day]).catch(() => null));
    return cache.get(sub);
  };
  for (const { sub } of people || []) {
    try {
      const done = await db.prepare(`SELECT key FROM nudge_log WHERE google_sub = ?1 AND day = ?2`).bind(sub, day).all();
      const doneKeys = new Set((done.results || []).map((r) => r.key));
      if (doneKeys.size >= PER_DAY) continue;
      checked++;
      const mine = await today(sub);
      const { results: follows } = await db.prepare(
        `SELECT f.owner_sub, f.share, p.handle, p.name FROM follows f LEFT JOIN profiles p ON p.google_sub = f.owner_sub
         WHERE f.viewer_sub = ?1 AND f.status = 'active' ORDER BY f.updated_at DESC LIMIT ${MAX_FRIENDS}`
      ).bind(sub).all();
      if (!follows || !follows.length) continue;
      const { results: chs } = await db.prepare(
        `SELECT * FROM challenges WHERE status = 'active' AND (a_sub = ?1 OR b_sub = ?1) AND start_day <= ?2 LIMIT 10`
      ).bind(sub, day).all();
      let msg = null;
      for (const f of follows) {
        if (doneKeys.has('f:' + f.owner_sub)) continue;
        const theirs = await today(f.owner_sub);
        if (!theirs || !theirs.meals) continue;
        const name = nameOf(f);
        // 1) a challenge point
        const c = (chs || []).find((x) => (x.a_sub === f.owner_sub || x.b_sub === f.owner_sub) && addDays(x.start_day, x.days - 1) >= day);
        if (c && dayScore(c.kind, theirs).point && !dayScore(c.kind, mine).point) {
          msg = { owner: f.owner_sub, key: 'point', body: `نقطة اليوم في التحدي صارت لـ${name}. نقطتك باقية لك، تقدر تلحق.` };
          break;
        }
        // 2) protein goal (only when they share macros)
        if (parseShare(f.share).macros) {
          const pT = theirs.baseTarget && theirs.target ? theirs.target.p : 0;
          const myT = mine && mine.target ? mine.target.p : 0;
          const myP = mine ? mine.p : 0;
          if (pT > 0 && theirs.p >= pT * 0.95 && myT > 0 && myP < myT * 0.95) {
            const left = Math.max(1, Math.round(myT - myP));
            msg = { owner: f.owner_sub, key: 'protein', body: `هدف البروتين اليوم اكتمل عند ${name}. باقي لك ${left} غ، تقدر تلحق.` };
            break;
          }
        }
      }
      if (!msg) continue;
      // Claim it first (at most once even if two cron runs overlap).
      const claim = await db.prepare(`INSERT OR IGNORE INTO nudge_log (google_sub, day, key, at) VALUES (?1, ?2, ?3, ?4)`).bind(sub, day, 'f:' + msg.owner, Date.now()).run();
      if (!claim.meta || !claim.meta.changes) continue;
      const { results: devices } = await db.prepare(
        `SELECT ps.* FROM push_accounts pa JOIN push_subs ps ON ps.endpoint = pa.endpoint WHERE pa.google_sub = ?1 AND pa.nudges = 1 LIMIT 5`
      ).bind(sub).all();
      for (const d of devices || []) {
        let status = 0;
        try {
          status = await sendPush(env, d, { key: 'friend-' + msg.key, day, title: 'سُعرة', body: msg.body, action: 'friends', tag: 'su3rah-friend-' + day }, { ttl: 2 * 3600, urgency: 'normal', topic: 'friend' });
        } catch (e) { console.error('[nudges] send failed', e && e.message); }
        if (status === 404 || status === 410) { gone++; await db.prepare('DELETE FROM push_subs WHERE endpoint = ?1').bind(d.endpoint).run(); await db.prepare('DELETE FROM push_accounts WHERE endpoint = ?1').bind(d.endpoint).run(); }
        else if (status >= 200 && status < 300) sent++;
      }
    } catch (e) { console.error('[nudges] person failed', e && e.message); }
  }
  await db.prepare(`DELETE FROM nudge_log WHERE day < ?1`).bind(addDays(day, -3)).run();
  return { checked, sent, gone, window: true };
}
