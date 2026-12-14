// سُعرة — friends (v17.3). No route: this file exports no onRequest* handler.
// Privacy model:
//  - Every user is found by a unique @handle they choose. They may hide it from search (searchable = 0); a request by the exact
//    handle still reaches them, and nothing is shown before they accept.
//  - A follow is ONE direction: owner (whose food is shown) → viewer (who sees it). It is active only after the OWNER accepts,
//    and the owner chooses what is shared (share JSON). Either side can end it at any time (status 'removed', never hard-deleted).
//  - Ids of other people (google_sub) and their e-mail never leave the server. Clients only see follow ids, handles and names.
//  - Tables live in the existing D1 database (binding DB) and are created here at runtime (additive, IF NOT EXISTS).
import { json, readSession } from './auth.js';

export const FRIEND_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS profiles (google_sub TEXT PRIMARY KEY, handle TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', searchable INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_handle ON profiles (handle)`,
  `CREATE TABLE IF NOT EXISTS follows (id TEXT PRIMARY KEY, owner_sub TEXT NOT NULL, viewer_sub TEXT NOT NULL, status TEXT NOT NULL, share TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_follows_pair ON follows (owner_sub, viewer_sub)`,
  `CREATE INDEX IF NOT EXISTS idx_follows_viewer ON follows (viewer_sub, status)`,
  `CREATE INDEX IF NOT EXISTS idx_follows_owner ON follows (owner_sub, status)`,
  // Weekly challenges between two people: each is scored ONLY against their own goal, and only daily pass/fail is shared.
  `CREATE TABLE IF NOT EXISTS challenges (id TEXT PRIMARY KEY, a_sub TEXT NOT NULL, b_sub TEXT NOT NULL, kind TEXT NOT NULL, start_day TEXT NOT NULL, days INTEGER NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_challenges_a ON challenges (a_sub, status)`,
  `CREATE INDEX IF NOT EXISTS idx_challenges_b ON challenges (b_sub, status)`,
  // Which signed-in account a push subscription belongs to (for opt-in friend nudges). One row per device endpoint.
  `CREATE TABLE IF NOT EXISTS push_accounts (endpoint TEXT PRIMARY KEY, google_sub TEXT NOT NULL, nudges INTEGER NOT NULL DEFAULT 1, sent TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_push_accounts_sub ON push_accounts (google_sub)`,
  // Per-account choice for friend nudges (no row = on), and which nudge was sent to whom on which day (at most once).
  `CREATE TABLE IF NOT EXISTS friend_prefs (google_sub TEXT PRIMARY KEY, nudges INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL)`,
  // Whether the Captain of the people who follow me may read my meal names and items (v17.9). No row = allowed.
  `CREATE TABLE IF NOT EXISTS captain_prefs (google_sub TEXT PRIMARY KEY, meals INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL)`,
  // Profile photo (v17.7): one small image per account, chosen by its owner. Shown to signed-in users next to the @handle.
  `CREATE TABLE IF NOT EXISTS avatars (google_sub TEXT PRIMARY KEY, data TEXT NOT NULL, v INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  // Group challenges (v17.8): one owner invites 2–7 friends; everyone is scored against their own goal, like the two-person kind.
  `CREATE TABLE IF NOT EXISTS gchallenges (id TEXT PRIMARY KEY, owner_sub TEXT NOT NULL, kind TEXT NOT NULL, start_day TEXT NOT NULL DEFAULT '', days INTEGER NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS gmembers (gid TEXT NOT NULL, sub TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (gid, sub))`,
  `CREATE INDEX IF NOT EXISTS idx_gmembers_sub ON gmembers (sub, status)`,
  // Stories (24 h) and recipe posts (v17.8). audience: 'friends' (people the author accepted as followers) or 'public' (everyone signed in).
  `CREATE TABLE IF NOT EXISTS stories (id TEXT PRIMARY KEY, owner_sub TEXT NOT NULL, audience TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', bg TEXT NOT NULL DEFAULT '', photo TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS idx_stories_owner ON stories (owner_sub, expires_at)`,
  `CREATE INDEX IF NOT EXISTS idx_stories_public ON stories (audience, expires_at)`,
  `CREATE TABLE IF NOT EXISTS story_views (story_id TEXT NOT NULL, viewer_sub TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (story_id, viewer_sub))`,
  `CREATE TABLE IF NOT EXISTS recipe_posts (id TEXT PRIMARY KEY, owner_sub TEXT NOT NULL, audience TEXT NOT NULL, title TEXT NOT NULL, data TEXT NOT NULL, photo TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS idx_recipe_posts_owner ON recipe_posts (owner_sub, deleted, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_recipe_posts_public ON recipe_posts (audience, deleted, created_at)`,
  // Reports on posts (one per person per post) and people someone chose not to see posts from.
  `CREATE TABLE IF NOT EXISTS post_reports (kind TEXT NOT NULL, item_id TEXT NOT NULL, reporter_sub TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, PRIMARY KEY (kind, item_id, reporter_sub))`,
  `CREATE TABLE IF NOT EXISTS post_mutes (sub TEXT NOT NULL, muted_sub TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (sub, muted_sub))`,
  `CREATE TABLE IF NOT EXISTS nudge_log (google_sub TEXT NOT NULL, day TEXT NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (google_sub, day, key))`,
];
let ready = false;
export async function ensureFriendSchema(db) {
  if (ready) return;
  await db.batch(FRIEND_SCHEMA.map((q) => db.prepare(q)));
  ready = true;
}

export async function requireFriendUser(request, env) {
  const u = await readSession(request, env.SESSION_SECRET);
  if (!u) return { error: json({ error: 'unauthorized' }, 401) };
  if (!env.DB) return { error: json({ error: 'db_not_configured' }, 500) };
  try { await ensureFriendSchema(env.DB); } catch (e) { console.error('[friends] schema', e && e.message); return { error: json({ error: 'db_error' }, 500) }; }
  return { sub: u.sub, name: u.name || '' };
}

export async function readJson(request, max = 16 * 1024) {
  const text = await request.text();
  if (text.length > max) return { error: json({ error: 'too_large' }, 413) };
  try { const b = JSON.parse(text || '{}'); return b && typeof b === 'object' && !Array.isArray(b) ? { body: b } : { error: json({ error: 'invalid_json' }, 400) }; }
  catch (_) { return { error: json({ error: 'invalid_json' }, 400) }; }
}

// ---- handles ----
export const HANDLE_RE = /^[a-z][a-z0-9_.]{2,19}$/;
const RESERVED = new Set(['admin', 'support', 'su3rah', 'soarah', 'suarah', 'official', 'help', 'api', 'root', 'system', 'claude', 'null', 'undefined']);
export function cleanHandle(h) { return String(h || '').trim().replace(/^@+/, '').toLowerCase(); }
export function handleError(h) {
  if (!HANDLE_RE.test(h)) return 'handle_invalid';
  if (/[_.]{2}/.test(h) || /[_.]$/.test(h)) return 'handle_invalid';
  if (RESERVED.has(h)) return 'handle_reserved';
  return '';
}
export function cleanName(n) { return String(n || '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40); }

export async function getProfile(db, sub) {
  return db.prepare('SELECT p.google_sub, p.handle, p.name, p.searchable, a.v AS av FROM profiles p LEFT JOIN avatars a ON a.google_sub = p.google_sub WHERE p.google_sub = ?1').bind(sub).first();
}
export const publicProfile = (p) => p ? { handle: p.handle, name: p.name || p.handle, searchable: !!p.searchable, av: p.av || 0 } : null;
// A profile photo as a data URL: JPEG / PNG / WebP, at most AVATAR_MAX characters (the app sends ~256 px, ~20 KB).
export const AVATAR_MAX = 120000;
export function cleanAvatar(d) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(d || ''));
  if (!m || d.length > AVATAR_MAX || m[2].length < 100) return null;
  // The first bytes must match the declared type (JPEG FF D8 FF, PNG 89 50 4E 47, WebP RIFF....WEBP).
  let head;
  try { head = Uint8Array.from(atob(m[2].slice(0, 24)), (c) => c.charCodeAt(0)); } catch (_) { return null; }
  const at = (i, ...v) => v.every((x, k) => head[i + k] === x);
  const ok = m[1] === 'image/jpeg' ? at(0, 0xff, 0xd8, 0xff) : m[1] === 'image/png' ? at(0, 0x89, 0x50, 0x4e, 0x47) : (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50));
  if (!ok) return null;
  return { type: m[1], b64: m[2] };
}

// ---- sharing ----
// meals: meal names, times and items · macros: protein / carbs / fat · exercise · photos. Daily calories and goal are always shown.
export const SHARE_KEYS = ['meals', 'macros', 'exercise', 'photos'];
export function cleanShare(s) {
  const o = {}; const src = s && typeof s === 'object' ? s : {};
  for (const k of SHARE_KEYS) o[k] = src[k] === undefined ? (k !== 'photos') : !!src[k];
  return o;
}
export function parseShare(text) { try { return cleanShare(JSON.parse(text || '{}')); } catch (_) { return cleanShare({}); } }

export const newId = (p) => p + '_' + Date.now().toString(36) + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export function addDays(day, n) {
  const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
export function riyadhToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// ---- a person's days (their own data, read only by the server) ----
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const r1 = (v) => Math.round(num(v) * 10) / 10;

export async function readGoal(db, sub) {
  const row = await db.prepare('SELECT payload FROM settings WHERE google_sub = ?1').bind(sub).first();
  let g = {}; try { g = (JSON.parse(row && row.payload || '{}') || {}).goal || {}; } catch (_) {}
  const cal = Math.round(num(g.targetCalories)) || 2000;
  const pr = num(g.proteinRatio) || 30, cr = num(g.carbsRatio) || 40, fr = num(g.fatsRatio) || 30;
  return { cal, pr, cr, fr };
}
export function targetsFor(goal, bonus = 0) {
  const tc = goal.cal + Math.round(bonus || 0);
  return { cal: tc, base: goal.cal, bonus: Math.round(bonus || 0), p: Math.round(tc * goal.pr / 100 / 4), c: Math.round(tc * goal.cr / 100 / 4), f: Math.round(tc * goal.fr / 100 / 9) };
}

// Rows of `table` for sub whose payload.date is within [from, to] (inclusive), not deleted.
async function rowsInRange(db, table, sub, from, to) {
  const { results } = await db.prepare(
    `SELECT id, payload FROM ${table} WHERE google_sub = ?1 AND deleted = 0 AND json_extract(payload, '$.date') BETWEEN ?2 AND ?3 LIMIT 2000`
  ).bind(sub, from, to).all();
  const out = [];
  for (const r of results || []) { try { const p = JSON.parse(r.payload); if (p && DAY_RE.test(p.date)) out.push(p); } catch (_) {} }
  return out;
}
const EX_TABLE_OK = async (db) => {
  try { await db.prepare(`CREATE TABLE IF NOT EXISTS exercises (id TEXT NOT NULL, google_sub TEXT NOT NULL, payload TEXT NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (google_sub, id))`).run(); } catch (_) {}
};

// Per-day totals + targets for [from, to]. Returns { goal, days: { 'YYYY-MM-DD': { kcal, p, c, f, meals, burn, target } }, meals, exercises }.
export async function readDays(db, sub, from, to) {
  await EX_TABLE_OK(db);
  const [goal, meals, exercises] = await Promise.all([readGoal(db, sub), rowsInRange(db, 'meals', sub, from, to), rowsInRange(db, 'exercises', sub, from, to)]);
  const days = {};
  for (let d = from; d <= to; d = addDays(d, 1)) days[d] = { kcal: 0, p: 0, c: 0, f: 0, meals: 0, burn: 0 };
  for (const m of meals) { const t = days[m.date]; if (!t) continue; t.kcal += num(m.calories); t.p += num(m.protein); t.c += num(m.carbs); t.f += num(m.fats); t.meals++; }
  for (const e of exercises) { const t = days[e.date]; if (!t) continue; t.burn += Math.max(0, num(e.kcal)); }
  for (const [d, t] of Object.entries(days)) {
    t.kcal = Math.round(t.kcal); t.p = r1(t.p); t.c = r1(t.c); t.f = r1(t.f); t.burn = Math.round(t.burn);
    t.target = targetsFor(goal, t.burn); t.baseTarget = targetsFor(goal, 0);
    days[d] = t;
  }
  return { goal, days, meals, exercises };
}

// Daily challenge score, each person against THEIR OWN target only.
// 'all' (v17.6, the default): «تقفيل كل شي» — calories, protein, carbs and fat all closed. Each day gets a closeness 0–100;
// whoever closes everything wins the day, and if nobody does, the closer one wins it (see pairDay).
export const CHALLENGE_KINDS = ['all', 'calories', 'protein', 'both'];
// How close one value is to its target band [lo, hi] (as parts of the target): 100 inside, falling off below and above.
function near(x, T, lo, hi) {
  if (!(T > 0)) return 100;
  if (x >= T * lo && x <= T * hi) return 100;
  if (x < T * lo) return Math.max(0, 100 * x / (T * lo));
  return Math.max(0, 100 * (1 - (x - T * hi) / (T * 0.5)));
}
export const CLOSE_BANDS = { cal: [0.9, 1.05], p: [0.95, 1.5], c: [0.85, 1.15], f: [0.85, 1.15] };
export function closeness(t) {
  if (!t || !t.meals) return { score: 0, closed: false, parts: null, pct: null };
  const T = t.target, B = CLOSE_BANDS;
  const parts = { cal: near(t.kcal, T.cal, ...B.cal), p: near(t.p, T.p, ...B.p), c: near(t.c, T.c, ...B.c), f: near(t.f, T.f, ...B.f) };
  const vals = Object.values(parts);
  const score = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
  return { score, closed: vals.every((v) => v >= 100), parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v >= 100])),
    pct: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Math.round(v)])) };
}
// Precise closeness (v17.7): how far each value is from that person's OWN exact target, as a share of it (protein may run up to
// 1.5× its target without loss). 100 = spot on. Used to settle a day when the two goals are far apart, and to break ties.
export function precision(t) {
  if (!t || !t.meals) return 0;
  const T = t.target;
  const off = (x, g, top = 1) => { if (!(g > 0)) return 0; if (x >= g && x <= g * top) return 0; return Math.min(1, (x < g ? g - x : x - g * top) / g); };
  const offs = [off(t.kcal, T.cal), off(t.p, T.p, 1.5), off(t.c, T.c), off(t.f, T.f)];
  return Math.round(100 * (1 - offs.reduce((a, b) => a + b, 0) / offs.length));
}
// Fairness between two goals (base calories, without exercise). Under 500 kcal apart: the usual rules. 500 or more: «strict»,
// each day is settled by precise closeness. 1000 or more: also «unfair» (shown when starting the challenge and on its card).
export const FAIR_GAP = { strict: 500, unfair: 1000 };
export function fairness(goalA, goalB) {
  const gap = Math.abs((goalA && goalA.cal || 0) - (goalB && goalB.cal || 0));
  return gap >= FAIR_GAP.unfair ? 'unfair' : gap >= FAIR_GAP.strict ? 'strict' : 'ok';
}
export function dayScore(kind, t) {
  if (!t || !t.meals) return { logged: false, cal: false, protein: false, point: false, close: 0, exact: 0, closed: false, parts: null };
  const T = t.target;
  const cal = t.kcal >= T.cal * 0.85 && t.kcal <= T.cal * 1.05;   // stayed near the goal: not under-eating, not more than 5% over
  const protein = T.p > 0 && t.p >= T.p * 0.95;
  const cl = closeness(t);
  // For 'all', `point` here means «closed everything»; the head-to-head point of a day comes from pairDay.
  const point = kind === 'all' ? cl.closed : kind === 'calories' ? cal : kind === 'protein' ? protein : (cal && protein);
  return { logged: true, cal, protein, point, close: cl.score, exact: precision(t), closed: cl.closed, parts: cl.pct };
}
// Head-to-head day for 'all': a person who closed everything gets the point (both can). If nobody closed, the closer one
// gets it (a tie gets none). A day that is still running (isToday) only counts closed days; «closer» waits for the day to end.
// strict (goals 500+ kcal apart): if both closed, the more precise one takes the day (within 2 points they both do); if nobody
// closed, precise closeness decides. Otherwise the plain closeness decides and precise closeness only breaks a tie.
export function pairDay(a, b, isToday, strict) {
  const ea = a.exact || 0, eb = b.exact || 0;
  if (a.closed && b.closed && strict && Math.abs(ea - eb) > 2) return ea > eb ? [true, false] : [false, true];
  if (a.closed || b.closed) return [!!a.closed, !!b.closed];
  if (isToday) return [false, false];
  if (!a.logged && !b.logged) return [false, false];
  const x = strict ? ea : a.close, y = strict ? eb : b.close;
  if (x !== y) return x > y ? [true, false] : [false, true];
  if (!strict && ea !== eb) return ea > eb ? [true, false] : [false, true];
  return [false, false];
}

// Group day (v17.8), the same rule as pairDay for any number of people. Returns one boolean per person.
// Whoever closed everything gets the point (strict: only the most precise closers, within 2 points of the best).
// If nobody closed and the day is over, the single best one gets it (closeness, or precise closeness when strict;
// a tie on that is broken by precise closeness when not strict; a tie that remains gets no point).
export function groupDay(list, isToday, strict) {
  const out = list.map(() => false);
  const closers = list.map((x, i) => (x && x.closed ? i : -1)).filter((i) => i >= 0);
  if (closers.length) {
    if (strict) {
      const best = Math.max(...closers.map((i) => list[i].exact || 0));
      for (const i of closers) out[i] = (list[i].exact || 0) >= best - 2;
    } else for (const i of closers) out[i] = true;
    return out;
  }
  if (isToday) return out;
  if (!list.some((x) => x && x.logged)) return out;
  // Everyone takes part, someone who logged nothing with 0 (so a logged day at 0% ties with them, as in pairDay).
  const all = list.map((_, i) => i);
  const key = (i) => (list[i] && list[i].logged ? (strict ? list[i].exact || 0 : list[i].close || 0) : 0);
  const top = Math.max(...all.map(key));
  let tied = all.filter((i) => key(i) === top);
  if (tied.length > 1 && !strict) {
    const ex = (i) => (list[i] && list[i].logged ? list[i].exact || 0 : 0);
    const bestE = Math.max(...tied.map(ex));
    tied = tied.filter((i) => ex(i) === bestE);
  }
  if (tied.length === 1) out[tied[0]] = true;
  return out;
}
// Fairness across a group: the gap between the highest and lowest base goal.
export function groupFairness(goals) {
  const cals = goals.map((g) => (g && g.cal) || 0);
  if (cals.length < 2) return 'ok';
  return fairness({ cal: Math.max(...cals) }, { cal: Math.min(...cals) });
}
