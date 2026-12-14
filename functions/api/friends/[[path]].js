// /api/friends/*  (v17.3) — usernames, follow requests with the owner's consent, a friend's day and week, weekly challenges.
// The signed-in user is ONLY the session's google_sub. Other people are addressed by follow / challenge ids and handles.
//
//  GET  /api/friends?today=YYYY-MM-DD           → { profile, following, followers, requests, challenges }
//  POST /api/friends/profile   { handle, name, searchable }
//  GET  /api/friends/search?q=                  → { results: [{ handle, name, state }] }  (searchable profiles, prefix of handle or name)
//  POST /api/friends/request   { handle }       → ask to follow (pending until they accept)
//  POST /api/friends/respond   { id, accept, share, follow_back }
//  POST /api/friends/share     { id, share }    → owner changes what a follower sees
//  POST /api/friends/remove    { id }           → either side ends it (or cancels a pending request)
//  GET  /api/friends/view?id=&date=             → a followed friend's day (by what they share) + their 7-day week
//  GET  /api/friends/photo?id=&photo=           → a meal photo of a followed friend who shares photos
//  POST /api/friends/challenge { handle, kind, confirm_unfair } → invite to a 7-day challenge (each scored against their own goal);
//       goals 1000+ kcal apart answer 409 unfair_goals until confirm_unfair is sent
//  POST /api/friends/challenge-respond { id, accept }
//  POST /api/friends/challenge-end     { id }
//  POST /api/friends/challenge-kind    { id, kind:'all' } → either player moves an older challenge to «تقفيل اليوم كله»; its days are re-scored
//  POST /api/friends/device    { endpoint, nudges } → link this device's push subscription to the account (friend nudges)
//  POST /api/friends/prefs     { nudges?, captain? } → friendly nudges on/off; whether followers' Captain may read my meals
//  POST /api/friends/avatar    { data | null }  → set (data URL) or take off your own profile photo
//  GET  /api/friends/avatar?h=handle&v=         → a profile photo (image bytes); v only busts the cache
//  POST /api/friends/group          { handles:[2–7], confirm_unfair } → a group challenge (v17.8); each invitee must be connected to you
//  POST /api/friends/group-respond  { id, accept }   → join (or not); the week starts the day the first friend joins
//  POST /api/friends/group-leave    { id }           → leave it (the owner ends it for everyone)
//  Stories, recipe posts, reports and mutes: see functions/_lib/social.js
import { json } from '../../_lib/auth.js';
import {
  requireFriendUser, readJson, cleanHandle, handleError, cleanName, getProfile, publicProfile, cleanShare, parseShare,
  newId, DAY_RE, addDays, riyadhToday, readDays, readGoal, targetsFor, CHALLENGE_KINDS, dayScore, pairDay, cleanAvatar, fairness,
  groupDay, groupFairness,
} from '../../_lib/friends.js';
import { socialGet, socialPost, storiesOverview } from '../../_lib/social.js';
import { validEndpoint } from '../../_lib/webpush.js';
import { rateHit } from '../../_lib/rate.js';

const MAX_FRIENDS = 200, MAX_PENDING_OUT = 50, CHALLENGE_DAYS = 7;
const err = (code, status = 400) => json({ error: code }, status);
const todayOf = (q) => { const t = q.get('today') || ''; return DAY_RE.test(t) ? t : riyadhToday(); };

async function profilesFor(db, subs) {
  const out = new Map(); const list = [...new Set(subs)].slice(0, 500);
  for (let i = 0; i < list.length; i += 50) {
    const part = list.slice(i, i + 50);
    const { results } = await db.prepare(`SELECT p.google_sub, p.handle, p.name, a.v AS av FROM profiles p LEFT JOIN avatars a ON a.google_sub = p.google_sub WHERE p.google_sub IN (${part.map((_, k) => '?' + (k + 1)).join(',')})`).bind(...part).all();
    for (const r of results || []) out.set(r.google_sub, r);
  }
  return out;
}
const who = (p) => p ? { handle: p.handle, name: p.name || p.handle, av: p.av || 0 } : { handle: '', name: 'مستخدم', av: 0 };

// ---------------- overview ----------------
async function overview(db, me, q) {
  const today = todayOf(q);
  const profile = await getProfile(db, me);
  const { results: rows } = await db.prepare(
    `SELECT id, owner_sub, viewer_sub, status, share, created_at, updated_at FROM follows WHERE (viewer_sub = ?1 AND status IN ('active','pending')) OR (owner_sub = ?1 AND status IN ('active','pending')) ORDER BY updated_at DESC LIMIT ${MAX_FRIENDS * 2}`
  ).bind(me).all();
  const { results: chs } = await db.prepare(
    `SELECT * FROM challenges WHERE (a_sub = ?1 OR b_sub = ?1) AND status IN ('pending','active','ended') AND updated_at > ?2 ORDER BY created_at DESC LIMIT 20`
  ).bind(me, Date.now() - 21 * 864e5).all();
  const others = []; for (const r of rows || []) others.push(r.owner_sub === me ? r.viewer_sub : r.owner_sub);
  for (const c of chs || []) others.push(c.a_sub === me ? c.b_sub : c.a_sub);
  const P = await profilesFor(db, others);
  const following = [], followers = [], requests = [];
  for (const r of rows || []) {
    if (r.viewer_sub === me) {
      const share = r.status === 'active' ? parseShare(r.share) : null;
      const f = { id: r.id, ...who(P.get(r.owner_sub)), status: r.status, share, since: r.updated_at };
      if (r.status === 'active' && following.filter((x) => x.today).length < 30) {
        try { const d = await readDays(db, r.owner_sub, today, today); const t = d.days[today]; f.today = { kcal: t.kcal, target: (share.exercise ? t.target : t.baseTarget).cal, meals: t.meals }; } catch (_) {}
      }
      following.push(f);
    } else if (r.status === 'active') followers.push({ id: r.id, ...who(P.get(r.viewer_sub)), share: parseShare(r.share), since: r.updated_at });
    else requests.push({ id: r.id, ...who(P.get(r.viewer_sub)), at: r.created_at });
  }
  const challenges = [];
  for (const c of chs || []) challenges.push(await challengeView(db, me, c, P, today));
  const groups = await groupsFor(db, me, today);
  let stories = null; try { stories = await storiesOverview(db, me); } catch (e) { console.error('[friends] stories', e && e.message); }
  const pref = await db.prepare('SELECT nudges FROM friend_prefs WHERE google_sub = ?1').bind(me).first();
  const cpref = await db.prepare('SELECT meals FROM captain_prefs WHERE google_sub = ?1').bind(me).first();
  const dev = await db.prepare('SELECT 1 AS ok FROM push_accounts WHERE google_sub = ?1 LIMIT 1').bind(me).first();
  return json({ profile: publicProfile(profile), following, followers, requests, challenges, groups, stories, today, prefs: { nudges: pref ? !!pref.nudges : true, captain: cpref ? !!cpref.meals : true, device: !!dev } });
}

// ---------------- profile ----------------
async function saveProfile(db, me, b, sessionName) {
  const cur = await getProfile(db, me);
  const handle = b.handle === undefined && cur ? cur.handle : cleanHandle(b.handle);
  const e = handleError(handle); if (e) return err(e);
  const name = cleanName(b.name !== undefined ? b.name : (cur ? cur.name : sessionName)) || handle;
  const searchable = b.searchable === undefined ? (cur ? cur.searchable : 1) : (b.searchable ? 1 : 0);
  const taken = await db.prepare('SELECT google_sub FROM profiles WHERE handle = ?1').bind(handle).first();
  if (taken && taken.google_sub !== me) return err('handle_taken', 409);
  const now = Date.now();
  await db.prepare(
    'INSERT INTO profiles (google_sub, handle, name, searchable, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5) ' +
    'ON CONFLICT(google_sub) DO UPDATE SET handle = excluded.handle, name = excluded.name, searchable = excluded.searchable, updated_at = excluded.updated_at'
  ).bind(me, handle, name, searchable, now).run();
  return json({ ok: true, profile: publicProfile({ handle, name, searchable, av: cur && cur.av }) });
}

// ---------------- search ----------------
async function search(db, me, q) {
  const raw = String(q.get('q') || '').trim().replace(/^@+/, '').slice(0, 40);
  if (raw.length < 2) return json({ results: [] });
  const h = raw.toLowerCase().replace(/[%_\\]/g, (c) => '\\' + c);
  const nm = raw.replace(/[%_\\]/g, (c) => '\\' + c);
  const { results } = await db.prepare(
    `SELECT p.google_sub, p.handle, p.name, p.searchable, a.v AS av FROM profiles p LEFT JOIN avatars a ON a.google_sub = p.google_sub WHERE p.google_sub != ?1 AND (p.handle = ?2 OR (p.searchable = 1 AND (p.handle LIKE ?3 ESCAPE '\\' OR p.name LIKE ?4 ESCAPE '\\'))) ORDER BY (p.handle = ?2) DESC, length(p.handle) LIMIT 12`
  ).bind(me, raw.toLowerCase(), h + '%', '%' + nm + '%').all();
  const list = results || [];
  const states = new Map();
  if (list.length) {
    const subs = list.map((r) => r.google_sub);
    const { results: fr } = await db.prepare(`SELECT owner_sub, status FROM follows WHERE viewer_sub = ?1 AND owner_sub IN (${subs.map((_, k) => '?' + (k + 2)).join(',')})`).bind(me, ...subs).all();
    for (const r of fr || []) states.set(r.owner_sub, r.status);
  }
  return json({ results: list.map((r) => ({ handle: r.handle, name: r.name || r.handle, av: r.av || 0, state: ['active', 'pending'].includes(states.get(r.google_sub)) ? states.get(r.google_sub) : 'none' })) });
}

// ---------------- follow requests ----------------
async function request(db, me, b) {
  if (!(await getProfile(db, me))) return err('profile_required', 409);
  const handle = cleanHandle(b.handle);
  const target = handle && await db.prepare('SELECT google_sub, handle, name FROM profiles WHERE handle = ?1').bind(handle).first();
  if (!target) return err('not_found', 404);
  if (target.google_sub === me) return err('self');
  const pend = await db.prepare(`SELECT count(*) AS n FROM follows WHERE viewer_sub = ?1 AND status = 'pending'`).bind(me).first();
  const row = await db.prepare('SELECT id, status, updated_at FROM follows WHERE owner_sub = ?1 AND viewer_sub = ?2').bind(target.google_sub, me).first();
  if (row && (row.status === 'active' || row.status === 'pending')) return json({ ok: true, id: row.id, status: row.status });
  if (row && row.status === 'declined' && Date.now() - row.updated_at < 864e5) return err('declined_recently', 429);
  if (pend && pend.n >= MAX_PENDING_OUT) return err('too_many_pending', 429);
  const now = Date.now();
  if (row) { await db.prepare(`UPDATE follows SET status = 'pending', share = '{}', created_at = ?2, updated_at = ?2 WHERE id = ?1`).bind(row.id, now).run(); return json({ ok: true, id: row.id, status: 'pending' }); }
  const id = newId('fl');
  await db.prepare(`INSERT INTO follows (id, owner_sub, viewer_sub, status, share, created_at, updated_at) VALUES (?1, ?2, ?3, 'pending', '{}', ?4, ?4)`).bind(id, target.google_sub, me, now).run();
  return json({ ok: true, id, status: 'pending' });
}

async function respond(db, me, b) {
  const row = await db.prepare('SELECT * FROM follows WHERE id = ?1 AND owner_sub = ?2').bind(String(b.id || ''), me).first();
  if (!row || row.status !== 'pending') return err('not_found', 404);
  const now = Date.now();
  if (!b.accept) { await db.prepare(`UPDATE follows SET status = 'declined', updated_at = ?2 WHERE id = ?1`).bind(row.id, now).run(); return json({ ok: true, status: 'declined' }); }
  const share = cleanShare(b.share);
  await db.prepare(`UPDATE follows SET status = 'active', share = ?2, updated_at = ?3 WHERE id = ?1`).bind(row.id, JSON.stringify(share), now).run();
  let back = null;
  if (b.follow_back) {
    // Following them back is a REQUEST: it becomes active only when they accept and choose what to share.
    const ex = await db.prepare('SELECT id, status FROM follows WHERE owner_sub = ?1 AND viewer_sub = ?2').bind(row.viewer_sub, me).first();
    if (ex && (ex.status === 'active' || ex.status === 'pending')) back = ex.status;
    else if (ex) { await db.prepare(`UPDATE follows SET status = 'pending', share = '{}', created_at = ?2, updated_at = ?2 WHERE id = ?1`).bind(ex.id, now).run(); back = 'pending'; }
    else { await db.prepare(`INSERT INTO follows (id, owner_sub, viewer_sub, status, share, created_at, updated_at) VALUES (?1, ?2, ?3, 'pending', '{}', ?4, ?4)`).bind(newId('fl'), row.viewer_sub, me, now).run(); back = 'pending'; }
  }
  return json({ ok: true, status: 'active', share, follow_back: back });
}

async function setShare(db, me, b) {
  const row = await db.prepare(`SELECT id FROM follows WHERE id = ?1 AND owner_sub = ?2 AND status = 'active'`).bind(String(b.id || ''), me).first();
  if (!row) return err('not_found', 404);
  const share = cleanShare(b.share);
  await db.prepare('UPDATE follows SET share = ?2, updated_at = ?3 WHERE id = ?1').bind(row.id, JSON.stringify(share), Date.now()).run();
  return json({ ok: true, share });
}

async function remove(db, me, b) {
  const row = await db.prepare(`SELECT id FROM follows WHERE id = ?1 AND (owner_sub = ?2 OR viewer_sub = ?2) AND status IN ('active','pending')`).bind(String(b.id || ''), me).first();
  if (!row) return err('not_found', 404);
  await db.prepare(`UPDATE follows SET status = 'removed', updated_at = ?2 WHERE id = ?1`).bind(row.id, Date.now()).run();
  return json({ ok: true });
}

// ---------------- a friend's day + week ----------------
async function activeFollow(db, me, id) {
  const row = await db.prepare(`SELECT id, owner_sub, share FROM follows WHERE id = ?1 AND viewer_sub = ?2 AND status = 'active'`).bind(String(id || ''), me).first();
  return row ? { ...row, share: parseShare(row.share) } : null;
}
const str = (v, n) => String(v == null ? '' : v).slice(0, n);
function mealOut(m, share) {
  const o = { calories: Math.round(Number(m.calories) || 0), time: str(m.time, 12), at: Number(m.eatenAt) || Number(m.createdAt) || 0 };
  if (share.meals) {
    o.title = str(m.title, 120) || 'وجبة';
    if (Array.isArray(m.breakdown)) o.items = m.breakdown.slice(0, 20).map((x) => ({ name: str(x && (x.name_ar || x.name || x.item || x.food || x.name_en), 80), grams: Math.round(Number(x && (x.grams || x.weight_g || x.weight)) || 0) || undefined, unit: x && x.unit === 'ml' ? 'ml' : undefined, calories: Math.round(Number(x && (x.calories || x.kcal)) || 0) || undefined, ...(share.macros ? itemMacros(x) : {}) })).filter((x) => x.name);
  }
  if (share.macros) { o.protein = Math.round((Number(m.protein) || 0) * 10) / 10; o.carbs = Math.round((Number(m.carbs) || 0) * 10) / 10; o.fats = Math.round((Number(m.fats) || 0) * 10) / 10; }
  if (share.photos && Array.isArray(m.photoIds)) o.photos = m.photoIds.filter((p) => /^ph_[A-Za-z0-9_-]{6,80}$/.test(p)).slice(0, 4);
  return o;
}
// One item's macros (only when the friend shares macros); missing values stay out.
function itemMacros(x) {
  const r = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.round(n * 10) / 10 : undefined; };
  const o = { protein: r(x && (x.p ?? x.protein)), carbs: r(x && (x.c ?? x.carbs)), fats: r(x && (x.f ?? x.fats ?? x.fat)) };
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  return o;
}
function totalsOut(t, share) {
  const T = share.exercise ? t.target : t.baseTarget;   // hidden exercise → the plain goal, so the burn cannot be worked out
  const o = { kcal: t.kcal, meals: t.meals, target: T.cal };
  if (share.macros) { o.p = t.p; o.c = t.c; o.f = t.f; o.tp = T.p; o.tc = T.c; o.tf = T.f; }
  if (share.exercise) o.burn = t.burn;
  return o;
}
async function view(db, me, q) {
  const f = await activeFollow(db, me, q.get('id'));
  if (!f) return err('not_found', 404);
  const date = DAY_RE.test(q.get('date') || '') ? q.get('date') : todayOf(q);
  // The 7-day strip ends on «end» (so picking a day inside it keeps the strip still); the picked day must sit inside it.
  let end = DAY_RE.test(q.get('end') || '') ? q.get('end') : date;
  if (date > end || date < addDays(end, -6)) end = date;
  const from = addDays(end, -6);
  const D = await readDays(db, f.owner_sub, from, end);
  const p = await getProfile(db, f.owner_sub);
  // Asked by the viewer's Captain (for=captain): the owner can turn that off (captain_prefs.meals = 0). Then the Captain gets the
  // day's totals only, without meal names, items or photos, whatever the follow shares.
  let share = f.share, captainOff = false;
  if (q.get('for') === 'captain') {
    const cp = await db.prepare('SELECT meals FROM captain_prefs WHERE google_sub = ?1').bind(f.owner_sub).first();
    if (cp && !cp.meals) { captainOff = true; share = { ...f.share, meals: false, photos: false }; }
  }
  const meals = D.meals.filter((m) => m.date === date).map((m) => mealOut(m, share)).sort((a, b) => (a.at || 0) - (b.at || 0));
  const exercises = f.share.exercise ? D.exercises.filter((e) => e.date === date).map((e) => ({ kind: str(e.kind, 20), minutes: Math.round(Number(e.minutes) || 0), km: Number(e.km) || 0, steps: Math.round(Number(e.steps) || 0), kcal: Math.round(Number(e.kcal) || 0) })) : [];
  const week = Object.keys(D.days).sort().map((d) => ({ date: d, ...totalsOut(D.days[d], f.share) }));
  return json({ friend: { id: f.id, ...who(p) }, share, date, end, day: { ...totalsOut(D.days[date], f.share), meals, exercises }, week, ...(captainOff ? { captain_off: true } : {}) });
}

async function photo(db, me, q) {
  const f = await activeFollow(db, me, q.get('id'));
  const pid = String(q.get('photo') || '');
  if (!f || !f.share.photos || !/^ph_[A-Za-z0-9_-]{6,80}$/.test(pid)) return err('not_found', 404);
  // Only a photo of one of their (not deleted) meals.
  const used = await db.prepare(`SELECT 1 AS ok FROM meals, json_each(meals.payload, '$.photoIds') AS j WHERE meals.google_sub = ?1 AND meals.deleted = 0 AND j.value = ?2 LIMIT 1`).bind(f.owner_sub, pid).first();
  if (!used) return err('not_found', 404);
  const row = await db.prepare('SELECT data, deleted FROM photos WHERE google_sub = ?1 AND id = ?2').bind(f.owner_sub, pid).first();
  if (!row || row.deleted || !row.data) return err('not_found', 404);
  return json({ id: pid, data: row.data }, 200, { 'cache-control': 'private, max-age=86400' });
}

// ---------------- challenges ----------------
async function challengeView(db, me, c, P, today) {
  const mine = c.a_sub === me, other = mine ? c.b_sub : c.a_sub;
  const o = { id: c.id, kind: c.kind, status: c.status, start_day: c.start_day, days: c.days, incoming: c.status === 'pending' && !mine, them: who(P.get(other)) };
  if (c.status === 'active' || c.status === 'ended') {
    const end = addDays(c.start_day, c.days - 1);
    const to = end < today ? end : today;
    const score = async (sub) => {
      if (to < c.start_day) return { points: 0, days: [] };
      const D = await readDays(db, sub, c.start_day, to);
      const days = Object.keys(D.days).sort().map((d) => ({ date: d, ...dayScore(c.kind, D.days[d]) }));
      return { points: days.filter((x) => x.point).length, days };
    };
    o.me = await score(me); o.other = await score(other);
    const fair = fairness(await readGoal(db, me), await readGoal(db, other));
    o.fair = fair;
    if (c.kind === 'all') {
      // Head to head: closing everything wins the day; if nobody closed, the closer one wins it once the day is over.
      o.me.points = 0; o.other.points = 0;
      o.me.days.forEach((x, i) => {
        const y = o.other.days[i]; if (!y) return;
        const [pa, pb] = pairDay(x, y, x.date === today, fair !== 'ok');
        x.point = pa; y.point = pb; if (pa) o.me.points++; if (pb) o.other.points++;
      });
    }
    // Only pass/fail and closeness % leave the server, never what anyone ate.
    for (const side of [o.me, o.other]) side.days = side.days.map((x) => ({ date: x.date, logged: x.logged, point: x.point, cal: x.cal, protein: x.protein, closed: !!x.closed, close: c.kind === 'all' ? x.close : undefined, exact: c.kind === 'all' ? x.exact : undefined, parts: c.kind === 'all' ? (x.parts || null) : undefined }));
    o.end_day = end;
    if (c.status === 'active' && today > end) {
      o.status = 'ended';
      await db.prepare(`UPDATE challenges SET status = 'ended', updated_at = ?2 WHERE id = ?1`).bind(c.id, Date.now()).run();
    }
  } else if (c.status === 'pending') o.fair = fairness(await readGoal(db, me), await readGoal(db, other));
  return o;
}
async function connected(db, a, b) {
  return db.prepare(`SELECT 1 AS ok FROM follows WHERE status = 'active' AND ((owner_sub = ?1 AND viewer_sub = ?2) OR (owner_sub = ?2 AND viewer_sub = ?1)) LIMIT 1`).bind(a, b).first();
}
async function challenge(db, me, b, q) {
  const kind = CHALLENGE_KINDS.includes(b.kind) ? b.kind : 'all';
  const handle = cleanHandle(b.handle);
  const t = handle && await db.prepare('SELECT google_sub FROM profiles WHERE handle = ?1').bind(handle).first();
  if (!t || t.google_sub === me) return err('not_found', 404);
  if (!(await connected(db, me, t.google_sub))) return err('not_friends', 403);
  const open = await db.prepare(`SELECT id FROM challenges WHERE status IN ('pending','active') AND ((a_sub = ?1 AND b_sub = ?2) OR (a_sub = ?2 AND b_sub = ?1)) LIMIT 1`).bind(me, t.google_sub).first();
  if (open) return err('challenge_open', 409);
  const fair = fairness(await readGoal(db, me), await readGoal(db, t.google_sub));
  if (fair === 'unfair' && !b.confirm_unfair) return json({ error: 'unfair_goals', fair }, 409);
  const now = Date.now(), id = newId('ch');
  await db.prepare(`INSERT INTO challenges (id, a_sub, b_sub, kind, start_day, days, status, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'pending', ?7, ?7)`).bind(id, me, t.google_sub, kind, todayOf(q), CHALLENGE_DAYS, now).run();
  return json({ ok: true, id, status: 'pending', fair });
}
async function challengeRespond(db, me, b, q) {
  const c = await db.prepare(`SELECT id FROM challenges WHERE id = ?1 AND b_sub = ?2 AND status = 'pending'`).bind(String(b.id || ''), me).first();
  if (!c) return err('not_found', 404);
  // The week starts on the day it is accepted.
  if (b.accept) await db.prepare(`UPDATE challenges SET status = 'active', start_day = ?2, updated_at = ?3 WHERE id = ?1`).bind(c.id, todayOf(q), Date.now()).run();
  else await db.prepare(`UPDATE challenges SET status = 'declined', updated_at = ?2 WHERE id = ?1`).bind(c.id, Date.now()).run();
  return json({ ok: true, status: b.accept ? 'active' : 'declined' });
}
// Move an older challenge (calories / protein / both) to «all». Nothing is stored per day, so every day of it — past ones
// included — is scored again by the new rule the next time anyone looks: days nobody won go to whoever did better.
async function challengeKind(db, me, b) {
  const kind = b.kind === 'all' ? 'all' : '';
  if (!kind) return err('invalid_kind');
  const c = await db.prepare(`SELECT id, kind FROM challenges WHERE id = ?1 AND (a_sub = ?2 OR b_sub = ?2) AND status IN ('active','ended')`).bind(String(b.id || ''), me).first();
  if (!c) return err('not_found', 404);
  if (c.kind !== kind) await db.prepare(`UPDATE challenges SET kind = ?2, updated_at = ?3 WHERE id = ?1`).bind(c.id, kind, Date.now()).run();
  return json({ ok: true, kind });
}
async function challengeEnd(db, me, b) {
  const c = await db.prepare(`SELECT id FROM challenges WHERE id = ?1 AND (a_sub = ?2 OR b_sub = ?2) AND status IN ('pending','active')`).bind(String(b.id || ''), me).first();
  if (!c) return err('not_found', 404);
  await db.prepare(`UPDATE challenges SET status = 'cancelled', updated_at = ?2 WHERE id = ?1`).bind(c.id, Date.now()).run();
  return json({ ok: true });
}

// ---------------- group challenges (v17.8) ----------------
const GROUP_MIN = 2, GROUP_MAX = 7, GROUP_JOIN_DAYS = 3, GROUP_OPEN_MAX = 3;
async function groupsFor(db, me, today) {
  const { results } = await db.prepare(
    `SELECT g.* FROM gchallenges g JOIN gmembers m ON m.gid = g.id WHERE m.sub = ?1 AND m.status IN ('owner','joined','invited') AND g.status IN ('pending','active','ended') AND g.updated_at > ?2 ORDER BY g.created_at DESC LIMIT 10`
  ).bind(me, Date.now() - 21 * 864e5).all();
  const out = [];
  for (const g of results || []) { try { const v = await groupView(db, me, g, today); if (v) out.push(v); } catch (e) { console.error('[friends] group', e && e.message); } }
  return out;
}
async function groupView(db, me, g, today) {
  const { results: ms } = await db.prepare(`SELECT sub, status, created_at FROM gmembers WHERE gid = ?1 ORDER BY created_at`).bind(g.id).all();
  const members = (ms || []).filter((m) => ['owner', 'joined', 'invited'].includes(m.status));
  const mine = members.find((m) => m.sub === me); if (!mine) return null;
  const P = await profilesFor(db, members.map((m) => m.sub));
  const end = g.start_day ? addDays(g.start_day, g.days - 1) : '';
  let status = g.status;
  if (status === 'active' && today > end) { status = 'ended'; await db.prepare(`UPDATE gchallenges SET status = 'ended', updated_at = ?2 WHERE id = ?1`).bind(g.id, Date.now()).run(); }
  // An invite that nobody answered in time stops being joinable.
  const joinBy = g.start_day ? addDays(g.start_day, GROUP_JOIN_DAYS - 1) : '';
  const canJoin = mine.status === 'invited' && (status === 'pending' || (status === 'active' && today <= joinBy));
  const playing = members.filter((m) => m.status !== 'invited');
  const goals = await Promise.all((status === 'pending' ? members : playing).map((m) => readGoal(db, m.sub)));
  const fair = groupFairness(goals);
  const o = { id: g.id, group: true, kind: g.kind, status, start_day: g.start_day, end_day: end, days: g.days, fair, owner: who(P.get(g.owner_sub)), mine: g.owner_sub === me,
    my_status: mine.status === 'owner' ? 'joined' : mine.status, can_join: canJoin, join_by: joinBy, members: [] };
  const scored = (status === 'active' || status === 'ended') && g.start_day;
  const to = scored ? (end < today ? end : today) : '';
  const rows = [];
  for (const m of members) {
    const r = { ...who(P.get(m.sub)), me: m.sub === me, status: m.status === 'owner' ? 'joined' : m.status, points: 0, days: [] };
    if (scored && m.status !== 'invited' && to >= g.start_day) {
      const D = await readDays(db, m.sub, g.start_day, to);
      r.days = Object.keys(D.days).sort().map((d) => ({ date: d, ...dayScore('all', D.days[d]) }));
    }
    rows.push(r);
  }
  if (scored) {
    const players = rows.filter((r) => r.status === 'joined');
    const n = players.reduce((a, r) => Math.max(a, r.days.length), 0);
    for (let i = 0; i < n; i++) {
      const list = players.map((r) => r.days[i] || { logged: false });
      const date = (players.find((r) => r.days[i]) || {}).days[i].date;
      const pts = groupDay(list, date === today && status === 'active', fair !== 'ok');
      players.forEach((r, k) => { if (r.days[i]) { r.days[i].point = pts[k]; if (pts[k]) r.points++; } });
    }
  }
  // Only closeness % and points leave the server, never what anyone ate.
  o.members = rows.map((r) => ({ handle: r.handle, name: r.name, av: r.av, me: r.me, status: r.status, points: r.points,
    days: r.days.map((x) => ({ date: x.date, logged: x.logged, point: !!x.point, closed: !!x.closed, close: x.close, exact: x.exact, parts: x.parts || null })) }));
  return o;
}
async function groupCreate(db, me, b, q) {
  if (!(await getProfile(db, me))) return err('profile_required', 409);
  const handles = [...new Set((Array.isArray(b.handles) ? b.handles : []).map(cleanHandle).filter(Boolean))];
  if (handles.length < GROUP_MIN) return err('group_too_small');
  if (handles.length > GROUP_MAX) return err('group_too_big');
  const open = await db.prepare(`SELECT count(*) AS n FROM gchallenges WHERE owner_sub = ?1 AND status IN ('pending','active')`).bind(me).first();
  if (open && open.n >= GROUP_OPEN_MAX) return err('group_open_max', 429);
  const subs = [];
  for (const h of handles) {
    const t = await db.prepare('SELECT google_sub FROM profiles WHERE handle = ?1').bind(h).first();
    if (!t || t.google_sub === me) return json({ error: 'not_found', handle: h }, 404);
    if (!(await connected(db, me, t.google_sub))) return json({ error: 'not_friends', handle: h }, 403);
    subs.push(t.google_sub);
  }
  const fair = groupFairness(await Promise.all([me, ...subs].map((s) => readGoal(db, s))));
  if (fair === 'unfair' && !b.confirm_unfair) return json({ error: 'unfair_goals', fair }, 409);
  const now = Date.now(), id = newId('gc');
  await db.batch([
    db.prepare(`INSERT INTO gchallenges (id, owner_sub, kind, start_day, days, status, created_at, updated_at) VALUES (?1, ?2, 'all', '', ?3, 'pending', ?4, ?4)`).bind(id, me, CHALLENGE_DAYS, now),
    db.prepare(`INSERT INTO gmembers (gid, sub, status, created_at, updated_at) VALUES (?1, ?2, 'owner', ?3, ?3)`).bind(id, me, now),
    ...subs.map((s, i) => db.prepare(`INSERT INTO gmembers (gid, sub, status, created_at, updated_at) VALUES (?1, ?2, 'invited', ?3, ?3)`).bind(id, s, now + i + 1)),
  ]);
  return json({ ok: true, id, status: 'pending', fair, invited: subs.length });
}
async function groupRespond(db, me, b, q) {
  const id = String(b.id || '');
  const g = await db.prepare(`SELECT * FROM gchallenges WHERE id = ?1 AND status IN ('pending','active')`).bind(id).first();
  const m = g && await db.prepare(`SELECT status FROM gmembers WHERE gid = ?1 AND sub = ?2`).bind(id, me).first();
  if (!g || !m || m.status !== 'invited') return err('not_found', 404);
  const today = todayOf(q), now = Date.now();
  if (!b.accept) { await db.prepare(`UPDATE gmembers SET status = 'declined', updated_at = ?3 WHERE gid = ?1 AND sub = ?2`).bind(id, me, now).run(); return json({ ok: true, status: 'declined' }); }
  if (g.status === 'active' && today > addDays(g.start_day, GROUP_JOIN_DAYS - 1)) return err('group_join_closed', 409);
  const st = [db.prepare(`UPDATE gmembers SET status = 'joined', updated_at = ?3 WHERE gid = ?1 AND sub = ?2`).bind(id, me, now)];
  // The week starts the day the first friend joins.
  if (g.status === 'pending') st.push(db.prepare(`UPDATE gchallenges SET status = 'active', start_day = ?2, updated_at = ?3 WHERE id = ?1`).bind(id, today, now));
  else st.push(db.prepare(`UPDATE gchallenges SET updated_at = ?2 WHERE id = ?1`).bind(id, now));
  await db.batch(st);
  return json({ ok: true, status: 'joined', start_day: g.status === 'pending' ? today : g.start_day });
}
async function groupLeave(db, me, b) {
  const id = String(b.id || '');
  const g = await db.prepare(`SELECT * FROM gchallenges WHERE id = ?1 AND status IN ('pending','active')`).bind(id).first();
  const m = g && await db.prepare(`SELECT status FROM gmembers WHERE gid = ?1 AND sub = ?2`).bind(id, me).first();
  if (!g || !m || !['owner', 'joined'].includes(m.status)) return err('not_found', 404);
  const now = Date.now();
  if (m.status === 'owner') { await db.prepare(`UPDATE gchallenges SET status = 'cancelled', updated_at = ?2 WHERE id = ?1`).bind(id, now).run(); return json({ ok: true, status: 'cancelled' }); }
  await db.batch([db.prepare(`UPDATE gmembers SET status = 'left', updated_at = ?3 WHERE gid = ?1 AND sub = ?2`).bind(id, me, now), db.prepare(`UPDATE gchallenges SET updated_at = ?2 WHERE id = ?1`).bind(id, now)]);
  return json({ ok: true, status: 'left' });
}

// ---------------- device link for nudges ----------------
async function device(db, me, b) {
  const endpoint = String(b.endpoint || '');
  if (!validEndpoint(endpoint)) return err('invalid_endpoint');
  const now = Date.now();
  if (b.remove) { await db.prepare('DELETE FROM push_accounts WHERE endpoint = ?1 AND google_sub = ?2').bind(endpoint, me).run(); return json({ ok: true }); }
  await db.prepare(
    `INSERT INTO push_accounts (endpoint, google_sub, nudges, sent, updated_at) VALUES (?1, ?2, ?3, '{}', ?4) ` +
    `ON CONFLICT(endpoint) DO UPDATE SET google_sub = excluded.google_sub, nudges = excluded.nudges, updated_at = excluded.updated_at, sent = CASE WHEN push_accounts.google_sub = excluded.google_sub THEN push_accounts.sent ELSE '{}' END`
  ).bind(endpoint, me, b.nudges === false ? 0 : 1, now).run();
  return json({ ok: true, nudges: b.nudges !== false });
}

// { nudges } and/or { captain }: each is changed only when sent (older clients send { nudges } alone).
async function prefs(db, me, b) {
  const out = { ok: true };
  if (b.nudges !== undefined || b.captain === undefined) {
    const on = b.nudges !== false;
    await db.prepare(`INSERT INTO friend_prefs (google_sub, nudges, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(google_sub) DO UPDATE SET nudges = excluded.nudges, updated_at = excluded.updated_at`).bind(me, on ? 1 : 0, Date.now()).run();
    out.nudges = on;
  }
  if (b.captain !== undefined) {
    const on = b.captain !== false;
    await db.prepare(`INSERT INTO captain_prefs (google_sub, meals, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(google_sub) DO UPDATE SET meals = excluded.meals, updated_at = excluded.updated_at`).bind(me, on ? 1 : 0, Date.now()).run();
    out.captain = on;
  }
  return json(out);
}

// ---------------- profile photo ----------------
async function setAvatar(db, me, b) {
  if (!(await getProfile(db, me))) return err('profile_required', 409);
  if (b.data === null || b.data === '') { await db.prepare('DELETE FROM avatars WHERE google_sub = ?1').bind(me).run(); return json({ ok: true, av: 0 }); }
  const a = cleanAvatar(b.data); if (!a) return err('photo_invalid');
  const v = Date.now();
  await db.prepare('INSERT INTO avatars (google_sub, data, v, updated_at) VALUES (?1, ?2, ?3, ?3) ON CONFLICT(google_sub) DO UPDATE SET data = excluded.data, v = excluded.v, updated_at = excluded.updated_at')
    .bind(me, String(b.data), v).run();
  return json({ ok: true, av: v });
}
async function getAvatar(db, me, q) {
  const h = String(q.get('h') || '').toLowerCase();
  if (!/^[a-z][a-z0-9_.]{2,19}$/.test(h)) return err('not_found', 404);
  const row = await db.prepare('SELECT a.data FROM profiles p JOIN avatars a ON a.google_sub = p.google_sub WHERE p.handle = ?1').bind(h).first();
  const a = row && cleanAvatar(row.data); if (!a) return err('not_found', 404);
  const bin = Uint8Array.from(atob(a.b64), (c) => c.charCodeAt(0));
  return new Response(bin, { status: 200, headers: { 'content-type': a.type, 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' } });
}

// ---------------- router ----------------
export async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/friends\/?/, '').replace(/\/+$/, '');
  const method = request.method;
  const u = await requireFriendUser(request, env);
  if (u.error) return u.error;
  const db = env.DB, me = u.sub, q = url.searchParams;
  // Per-account limits: stop scripts that page through every @handle or spam requests (normal use never comes near these).
  const LIMITS = { search: [40, 60e3], request: [20, 60e3], challenge: [10, 60e3], avatar: [10, 60e3], profile: [20, 60e3], group: [10, 60e3], story: [15, 60e3], recipe: [15, 60e3], report: [20, 60e3], mute: [20, 60e3] };
  if (LIMITS[path] && (path === 'search' ? method === 'GET' : method === 'POST')) {
    const rl = rateHit('friends:' + path, me, LIMITS[path][0], LIMITS[path][1]);
    if (!rl.ok) return json({ error: 'rate_limited' }, 429, { 'retry-after': String(rl.retry) });
  }
  try {
    if (method === 'GET') {
      if (path === '') return await overview(db, me, q);
      if (path === 'search') return await search(db, me, q);
      if (path === 'view') return await view(db, me, q);
      if (path === 'photo') return await photo(db, me, q);
      if (path === 'avatar') return await getAvatar(db, me, q);
      const sg = await socialGet(db, me, path, q); if (sg) return sg;
      return err('not_found', 404);
    }
    if (method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { allow: 'GET, POST' });
    const big = path === 'avatar' ? 130 * 1024 : (path === 'story' || path === 'recipe') ? 420 * 1024 : undefined;
    const r = await readJson(request, big); if (r.error) return r.error;
    const b = r.body;
    switch (path) {
      case 'profile': return await saveProfile(db, me, b, u.name);
      case 'request': return await request_(db, me, b);
      case 'respond': return await respond(db, me, b);
      case 'share': return await setShare(db, me, b);
      case 'remove': return await remove(db, me, b);
      case 'challenge': return await challenge(db, me, b, q);
      case 'challenge-respond': return await challengeRespond(db, me, b, q);
      case 'challenge-end': return await challengeEnd(db, me, b);
      case 'challenge-kind': return await challengeKind(db, me, b);
      case 'device': return await device(db, me, b);
      case 'prefs': return await prefs(db, me, b);
      case 'avatar': return await setAvatar(db, me, b);
      case 'group': return await groupCreate(db, me, b, q);
      case 'group-respond': return await groupRespond(db, me, b, q);
      case 'group-leave': return await groupLeave(db, me, b);
      default: { const sp = await socialPost(db, me, path, b, q); return sp || err('not_found', 404); }
    }
  } catch (e) {
    console.error('[friends]', path, e && e.message);
    return json({ error: 'db_error' }, 500);
  }
}
const request_ = request;
export const onRequest = ({ request, env }) => handle(request, env);
