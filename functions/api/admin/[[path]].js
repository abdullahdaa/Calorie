// Developer area API. Every route here (except status/enroll/verify) needs ALL of:
//   1. a valid سُعرة session, 2. that account's sub in the `admins` table, 3. the 1-hour admin cookie that only a
//   correct authenticator code gives. Anything else gets a plain 404.
// Rules for looking at a person's data: a reason is required and logged; deleted records are never returned; photos and
// keys are never returned; if the person turned off «مراجعة بياناتي» only counts are shown.
import { json } from '../../_lib/auth.js';
import { adminContext, startEnroll, verifyCode, logAdmin, clientIp, clearAdminCookie, ensureAdminSchema } from '../../_lib/admin.js';

const SUB_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DAY = 86400e3;

async function count(db, sql, ...args) {
  try { const r = await db.prepare(sql).bind(...args).first(); return r ? Number(Object.values(r)[0]) || 0 : 0; } catch (_) { return null; }
}
async function all(db, sql, ...args) {
  try { const r = await db.prepare(sql).bind(...args).all(); return (r && r.results) || []; } catch (_) { return []; }
}
const parse = (t) => { try { return JSON.parse(t || '{}'); } catch (_) { return {}; } };
const PHOTO = /^(image|images|thumb|photo|photos|photoId|photoIds|img)$/i;
function noPhotos(o) {
  if (Array.isArray(o)) return o.map(noPhotos);
  if (!o || typeof o !== 'object') return typeof o === 'string' && o.startsWith('data:') ? '[صورة]' : o;
  const out = {};
  for (const [k, v] of Object.entries(o)) out[k] = PHOTO.test(k) ? '[صورة]' : noPhotos(v);
  return out;
}
const SETTING_KEYS = /goal|target|weight|height|age|sex|gender|plan|activity|diet|lang|name|ramadan|calor|protein|carb|fat/i;

async function stats(db) {
  const now = Date.now();
  const tables = (await all(db, "SELECT name FROM sqlite_master WHERE type='table'")).map((r) => r.name);
  const reportTables = tables.filter((n) => /report/i.test(n));
  let reports = null;
  for (const t of reportTables) { const n = await count(db, `SELECT COUNT(*) FROM "${t.replace(/"/g, '')}"`); reports = (reports || 0) + (n || 0); }
  return {
    accounts: await count(db, 'SELECT COUNT(*) FROM accounts'),
    synced_users: await count(db, 'SELECT COUNT(DISTINCT google_sub) FROM meals'),
    active_1d: await count(db, 'SELECT COUNT(*) FROM accounts WHERE last_seen > ?1', now - DAY),
    active_7d: await count(db, 'SELECT COUNT(*) FROM accounts WHERE last_seen > ?1', now - 7 * DAY),
    active_30d: await count(db, 'SELECT COUNT(*) FROM accounts WHERE last_seen > ?1', now - 30 * DAY),
    new_7d: await count(db, 'SELECT COUNT(*) FROM accounts WHERE created_at > ?1', now - 7 * DAY),
    meals_total: await count(db, 'SELECT COUNT(*) FROM meals WHERE deleted = 0'),
    meals_7d: await count(db, 'SELECT COUNT(*) FROM meals WHERE deleted = 0 AND updated_at > ?1', now - 7 * DAY),
    chats_total: await count(db, 'SELECT COUNT(*) FROM chats WHERE deleted = 0'),
    exercises_7d: await count(db, 'SELECT COUNT(*) FROM exercises WHERE deleted = 0 AND updated_at > ?1', now - 7 * DAY),
    profiles: await count(db, 'SELECT COUNT(*) FROM profiles'),
    follows: await count(db, "SELECT COUNT(*) FROM follows WHERE status = 'active'"),
    challenges: await count(db, 'SELECT COUNT(*) FROM challenges'),
    push_devices: await count(db, 'SELECT COUNT(*) FROM push_subs'),
    review_off: await count(db, 'SELECT COUNT(*) FROM accounts WHERE review_ok = 0'),
    terms_accepted: await count(db, 'SELECT COUNT(*) FROM accounts WHERE terms_at > 0'),
    reports,
    note_accounts: 'تُحسب الحسابات من أول فتح للتطبيق بعد 14 ديسمبر 2026، فالعدد يكبر تدريجياً مع فتح الناس للتطبيق.',
  };
}

async function users(db, q, offset) {
  const like = '%' + String(q || '').replace(/[%_]/g, '').slice(0, 60) + '%';
  const rows = await all(db,
    `SELECT a.google_sub AS sub, a.name, a.email, a.created_at, a.last_seen, a.review_ok, a.terms_at, p.handle,
       (SELECT COUNT(*) FROM meals m WHERE m.google_sub = a.google_sub AND m.deleted = 0) AS meals
     FROM accounts a LEFT JOIN profiles p ON p.google_sub = a.google_sub
     WHERE a.name LIKE ?1 OR a.email LIKE ?1 OR IFNULL(p.handle, '') LIKE ?1
     ORDER BY a.last_seen DESC LIMIT 50 OFFSET ?2`, like, Math.max(0, Number(offset) || 0));
  // profiles is made by the friends code on first use; before that the list still works without @handles.
  const list = rows.length || !(await count(db, 'SELECT COUNT(*) FROM accounts')) ? rows : await all(db,
    `SELECT a.google_sub AS sub, a.name, a.email, a.created_at, a.last_seen, a.review_ok, a.terms_at, NULL AS handle,
       (SELECT COUNT(*) FROM meals m WHERE m.google_sub = a.google_sub AND m.deleted = 0) AS meals
     FROM accounts a WHERE a.name LIKE ?1 OR a.email LIKE ?1 ORDER BY a.last_seen DESC LIMIT 50 OFFSET ?2`, like, Math.max(0, Number(offset) || 0));
  return list.map((r) => ({ ...r, review_ok: !!r.review_ok }));
}

async function person(db, sub) {
  const a = await db.prepare('SELECT google_sub AS sub, name, email, created_at, last_seen, review_ok, terms_version, terms_at FROM accounts WHERE google_sub = ?1').bind(sub).first();
  if (!a) return null;
  const counts = {
    meals: await count(db, 'SELECT COUNT(*) FROM meals WHERE google_sub = ?1 AND deleted = 0', sub),
    chats: await count(db, 'SELECT COUNT(*) FROM chats WHERE google_sub = ?1 AND deleted = 0', sub),
    weights: await count(db, 'SELECT COUNT(*) FROM weights WHERE google_sub = ?1 AND deleted = 0', sub),
    exercises: await count(db, 'SELECT COUNT(*) FROM exercises WHERE google_sub = ?1 AND deleted = 0', sub),
  };
  return { account: { ...a, review_ok: !!a.review_ok }, counts };
}

export async function onRequest({ request, env, params }) {
  const path = (Array.isArray(params.path) ? params.path : [params.path || '']).filter(Boolean).join('/');
  const method = request.method;
  const ctx = await adminContext(request, env);
  if (ctx.error) return ctx.error;
  const db = env.DB;
  const ip = clientIp(request);

  if (path === 'status' && method === 'GET') return json({ admin: true, enrolled: !!ctx.row.totp_ok, unlocked: ctx.unlocked, email: ctx.user.email });
  if (path === 'enroll' && method === 'POST') {
    const r = await startEnroll(env, ctx);
    if (r.error) return r.error;
    await logAdmin(db, ctx.sub, 'enroll_started', '', '', ip);
    return json(r);
  }
  if (path === 'verify' && method === 'POST') {
    let code = '';
    try { code = (await request.json()).code; } catch (_) {}
    const r = await verifyCode(env, ctx, code, ip);
    if (r.error) return r.error;
    return json({ ok: true }, 200, { 'set-cookie': r.cookie });
  }
  if (path === 'logout' && method === 'POST') {
    await logAdmin(db, ctx.sub, 'sign_out', '', '', ip);
    return json({ ok: true }, 200, { 'set-cookie': clearAdminCookie() });
  }

  if (!ctx.unlocked) return json({ error: 'code_required' }, 401);
  await ensureAdminSchema(db);
  const url = new URL(request.url);

  if (path === 'stats' && method === 'GET') return json(await stats(db));
  if (path === 'users' && method === 'GET') {
    const q = url.searchParams.get('q') || '';
    await logAdmin(db, ctx.sub, 'list_users', '', q ? 'بحث: ' + q : '', ip);
    return json({ users: await users(db, q, url.searchParams.get('offset')) });
  }
  if (path === 'log' && method === 'GET') {
    const rows = await all(db, `SELECT l.id, l.action, l.target_sub, l.detail, l.at, a.name AS target_name, a.email AS target_email
      FROM admin_log l LEFT JOIN accounts a ON a.google_sub = l.target_sub ORDER BY l.id DESC LIMIT 200`);
    return json({ log: rows });
  }

  if ((path === 'user' || path === 'chats') && method === 'GET') {
    const sub = url.searchParams.get('sub') || '';
    const reason = String(url.searchParams.get('reason') || '').trim().slice(0, 200);
    if (!SUB_RE.test(sub)) return json({ error: 'bad_sub' }, 400);
    if (reason.length < 3) return json({ error: 'reason_required' }, 400);
    const p = await person(db, sub);
    if (!p) return json({ error: 'no_account' }, 404);
    const blocked = !p.account.review_ok;
    await logAdmin(db, ctx.sub, blocked ? (path === 'chats' ? 'view_chats_refused' : 'view_user_counts_only') : (path === 'chats' ? 'view_chats' : 'view_user'), sub, reason, ip);
    if (blocked) return json({ ...p, blocked: true, message: 'هذا المستخدم أوقف مراجعة بياناته، فتظهر الأعداد فقط.' });
    if (path === 'chats') {
      const rows = await all(db, 'SELECT id, payload, updated_at FROM chats WHERE google_sub = ?1 AND deleted = 0 ORDER BY updated_at DESC LIMIT 20', sub);
      return json({ ...p, chats: rows.map((r) => { const c = noPhotos(parse(r.payload)); return { id: r.id, updated_at: r.updated_at, title: c.title || '', date: c.date || '', messages: (Array.isArray(c.messages) ? c.messages : []).map((m) => ({ role: m.role, text: String(m.text || '').slice(0, 4000) })) }; }) });
    }
    const meals = (await all(db, 'SELECT payload, updated_at FROM meals WHERE google_sub = ?1 AND deleted = 0 ORDER BY updated_at DESC LIMIT 40', sub)).map((r) => noPhotos(parse(r.payload)));
    const weights = (await all(db, 'SELECT payload, updated_at FROM weights WHERE google_sub = ?1 AND deleted = 0 ORDER BY updated_at DESC LIMIT 30', sub)).map((r) => parse(r.payload));
    const exercises = (await all(db, 'SELECT payload, updated_at FROM exercises WHERE google_sub = ?1 AND deleted = 0 ORDER BY updated_at DESC LIMIT 30', sub)).map((r) => parse(r.payload));
    const st = await db.prepare('SELECT payload FROM settings WHERE google_sub = ?1').bind(sub).first();
    const settings = Object.fromEntries(Object.entries(parse(st && st.payload)).filter(([k, v]) => SETTING_KEYS.test(k) && (v === null || typeof v !== 'object' || Array.isArray(v) === false)).map(([k, v]) => [k, noPhotos(v)]));
    return json({ ...p, meals, weights, exercises, settings });
  }
  return json({ error: 'not_found' }, 404);
}
