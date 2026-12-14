// Developer area API. Every route here (except status/enter) needs ALL of:
//   1. a valid سُعرة (Google) session, 2. that account's sub in the `admins` table, 3. the 1-hour admin cookie from
//   POST enter (logged + push alert). Anything else gets a plain 404.
// Rules for looking at a person's data: a reason is required and logged; deleted records are never returned; photos and
// keys are never returned. Review is part of the terms (version 2026-12-14.2), so there is no per-user opt-out.
import { json } from '../../_lib/auth.js';
import { TERMS_VERSION, adminContext, enterAdmin, logAdmin, clientIp, clearAdminCookie, ensureAdminSchema } from '../../_lib/admin.js';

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
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const n0 = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
// Only the plan numbers the developer view needs (no keys, no other settings).
function pickGoal(s) {
  const g = s && s.goal && typeof s.goal === 'object' ? s.goal : null;
  if (!g) return null;
  const cal = n0(g.targetCalories) || 2000;
  const pr = n0(g.proteinRatio) || 35, cr = n0(g.carbsRatio) || 40, fr = n0(g.fatsRatio) || 25;
  return { calories: Math.round(cal), protein: Math.round(cal * pr / 400), carbs: Math.round(cal * cr / 400), fats: Math.round(cal * fr / 900),
    label: String(g.label || ''), mode: String(g.mode || ''), months: n0(g.months) || null };
}
function slimMeal(m) {
  const items = Array.isArray(m.breakdown) ? m.breakdown : Array.isArray(m.items) ? m.items : [];
  return { id: m.id, time: String(m.time || ''), title: String(m.title || ''), notes: String(m.notes || '').slice(0, 400),
    calories: Math.round(n0(m.calories)), protein: Math.round(n0(m.protein)), carbs: Math.round(n0(m.carbs)), fats: Math.round(n0(m.fats)),
    source: String(m.sourceKind || m.source || ''), photo: m.image === '[صورة]' || m.thumb === '[صورة]' || m.photo === '[صورة]' || m.photoId === '[صورة]',
    items: items.slice(0, 30).map((it) => ({ name: String((it && (it.name_ar || it.name || it.title)) || '').slice(0, 80), grams: n0(it && (it.grams ?? it.amount)) || null, kcal: Math.round(n0(it && (it.kcal ?? it.calories))) })).filter((it) => it.name) };
}
const EX_NAMES = { walk: 'مشي', run: 'ركض', swim: 'سباحة', gym: 'حديد ومقاومة', bike: 'دراجة', football: 'كرة قدم', hiit: 'تمارين منزلية', other: 'رياضة أخرى' };
const EX_LEVELS = { light: 'خفيف', moderate: 'متوسط', vigorous: 'قوي' };
function slimEx(e) {
  return { name: EX_NAMES[e.kind] || 'رياضة', level: EX_LEVELS[e.intensity] || '', minutes: n0(e.minutes) || 0, km: n0(e.km) || 0, steps: n0(e.steps) || 0, kcal: Math.round(n0(e.kcal)) };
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
    terms_accepted: await count(db, 'SELECT COUNT(*) FROM accounts WHERE terms_at > 0'),
    terms_current: await count(db, 'SELECT COUNT(*) FROM accounts WHERE terms_version = ?1', TERMS_VERSION),
    reports,
    note_accounts: 'تُحسب الحسابات من أول فتح للتطبيق بعد 14 ديسمبر 2026، فالعدد يكبر تدريجياً مع فتح الناس للتطبيق.',
  };
}

async function users(db, q, offset) {
  const like = '%' + String(q || '').replace(/[%_]/g, '').slice(0, 60) + '%';
  const rows = await all(db,
    `SELECT a.google_sub AS sub, a.name, a.email, a.created_at, a.last_seen, a.terms_at, p.handle,
       (SELECT COUNT(*) FROM meals m WHERE m.google_sub = a.google_sub AND m.deleted = 0) AS meals
     FROM accounts a LEFT JOIN profiles p ON p.google_sub = a.google_sub
     WHERE a.name LIKE ?1 OR a.email LIKE ?1 OR IFNULL(p.handle, '') LIKE ?1
     ORDER BY a.last_seen DESC LIMIT 50 OFFSET ?2`, like, Math.max(0, Number(offset) || 0));
  // profiles is made by the friends code on first use; before that the list still works without @handles.
  const list = rows.length || !(await count(db, 'SELECT COUNT(*) FROM accounts')) ? rows : await all(db,
    `SELECT a.google_sub AS sub, a.name, a.email, a.created_at, a.last_seen, a.terms_at, NULL AS handle,
       (SELECT COUNT(*) FROM meals m WHERE m.google_sub = a.google_sub AND m.deleted = 0) AS meals
     FROM accounts a WHERE a.name LIKE ?1 OR a.email LIKE ?1 ORDER BY a.last_seen DESC LIMIT 50 OFFSET ?2`, like, Math.max(0, Number(offset) || 0));
  return list;
}

async function person(db, sub) {
  const a = await db.prepare('SELECT google_sub AS sub, name, email, created_at, last_seen, terms_version, terms_at FROM accounts WHERE google_sub = ?1').bind(sub).first();
  if (!a) return null;
  const counts = {
    meals: await count(db, 'SELECT COUNT(*) FROM meals WHERE google_sub = ?1 AND deleted = 0', sub),
    chats: await count(db, 'SELECT COUNT(*) FROM chats WHERE google_sub = ?1 AND deleted = 0', sub),
    weights: await count(db, 'SELECT COUNT(*) FROM weights WHERE google_sub = ?1 AND deleted = 0', sub),
    exercises: await count(db, 'SELECT COUNT(*) FROM exercises WHERE google_sub = ?1 AND deleted = 0', sub),
  };
  return { account: a, counts };
}

export async function onRequest({ request, env, params }) {
  const path = (Array.isArray(params.path) ? params.path : [params.path || '']).filter(Boolean).join('/');
  const method = request.method;
  const ctx = await adminContext(request, env);
  if (ctx.error) return ctx.error;
  const db = env.DB;
  const ip = clientIp(request);

  if (path === 'status' && method === 'GET') return json({ admin: true, unlocked: ctx.unlocked, email: ctx.user.email });
  if (path === 'enter' && method === 'POST') return json({ ok: true }, 200, { 'set-cookie': await enterAdmin(env, ctx, ip) });
  if (path === 'logout' && method === 'POST') {
    await logAdmin(db, ctx.sub, 'sign_out', '', '', ip);
    return json({ ok: true }, 200, { 'set-cookie': clearAdminCookie() });
  }

  if (!ctx.unlocked) return json({ error: 'enter_required' }, 401);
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

  // App-style user view (17.13.0): overview header + 3 pages (Captain chats, a day's meals, history). Same rules as
  // below: a reason on every request, each request logged with what was opened, read-only, no deleted rows, no photos.
  const VIEWS = { overview: 'view_user', day: 'view_day', history: 'view_history', chatlist: 'view_chats', chat: 'view_chat' };
  if (VIEWS[path] && method === 'GET') {
    const sub = url.searchParams.get('sub') || '';
    const reason = String(url.searchParams.get('reason') || '').trim().slice(0, 200);
    if (!SUB_RE.test(sub)) return json({ error: 'bad_sub' }, 400);
    if (reason.length < 3) return json({ error: 'reason_required' }, 400);
    const date = String(url.searchParams.get('date') || '');
    if (path === 'day' && !DATE_RE.test(date)) return json({ error: 'bad_date' }, 400);
    const chatId = String(url.searchParams.get('id') || '').slice(0, 120);
    if (path === 'chat' && !chatId) return json({ error: 'bad_id' }, 400);
    const p = await person(db, sub);
    if (!p) return json({ error: 'no_account' }, 404);
    const st = await db.prepare('SELECT payload FROM settings WHERE google_sub = ?1').bind(sub).first();
    const goal = pickGoal(parse(st && st.payload));
    if (path === 'overview') {
      await logAdmin(db, ctx.sub, VIEWS[path], sub, reason, ip);
      const prof = (await all(db, 'SELECT handle FROM profiles WHERE google_sub = ?1', sub))[0];
      const last = (await all(db, "SELECT MAX(json_extract(payload, '$.date')) AS d FROM meals WHERE google_sub = ?1 AND deleted = 0", sub))[0];
      const days = await count(db, "SELECT COUNT(DISTINCT json_extract(payload, '$.date')) FROM meals WHERE google_sub = ?1 AND deleted = 0", sub);
      return json({ ...p, handle: (prof && prof.handle) || '', goal, last_meal_date: (last && last.d) || '', days });
    }
    if (path === 'day') {
      await logAdmin(db, ctx.sub, VIEWS[path], sub, reason + ' · ' + date, ip);
      const meals = (await all(db, "SELECT payload FROM meals WHERE google_sub = ?1 AND deleted = 0 AND json_extract(payload, '$.date') = ?2", sub, date))
        .map((r) => slimMeal(noPhotos(parse(r.payload)))).sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
      const exercises = (await all(db, "SELECT payload FROM exercises WHERE google_sub = ?1 AND deleted = 0 AND json_extract(payload, '$.date') = ?2", sub, date)).map((r) => slimEx(parse(r.payload)));
      return json({ date, goal, meals, exercises });
    }
    if (path === 'history') {
      await logAdmin(db, ctx.sub, VIEWS[path], sub, reason, ip);
      const days = (await all(db, `SELECT json_extract(payload, '$.date') AS date, COUNT(*) AS meals,
          ROUND(SUM(COALESCE(json_extract(payload, '$.calories'), 0))) AS calories, ROUND(SUM(COALESCE(json_extract(payload, '$.protein'), 0))) AS protein,
          ROUND(SUM(COALESCE(json_extract(payload, '$.carbs'), 0))) AS carbs, ROUND(SUM(COALESCE(json_extract(payload, '$.fats'), 0))) AS fats
        FROM meals WHERE google_sub = ?1 AND deleted = 0 GROUP BY date ORDER BY date DESC LIMIT 120`, sub)).filter((d) => DATE_RE.test(String(d.date || '')));
      const burned = await all(db, `SELECT json_extract(payload, '$.date') AS date, ROUND(SUM(COALESCE(json_extract(payload, '$.kcal'), 0))) AS kcal
        FROM exercises WHERE google_sub = ?1 AND deleted = 0 GROUP BY date`, sub);
      const bmap = Object.fromEntries(burned.map((b) => [b.date, Number(b.kcal) || 0]));
      days.forEach((d) => { d.burned = bmap[d.date] || 0; });
      const weights = (await all(db, 'SELECT payload FROM weights WHERE google_sub = ?1 AND deleted = 0 ORDER BY updated_at DESC LIMIT 60', sub))
        .map((r) => { const w = parse(r.payload); return { date: String(w.date || ''), kg: Number(w.kg ?? w.weight ?? w.value) || null }; }).filter((w) => w.kg);
      return json({ goal, days, weights });
    }
    if (path === 'chatlist') {
      await logAdmin(db, ctx.sub, VIEWS[path], sub, reason, ip);
      const rows = await all(db, 'SELECT id, payload, updated_at FROM chats WHERE google_sub = ?1 AND deleted = 0 ORDER BY updated_at DESC LIMIT 100', sub);
      return json({ chats: rows.map((r) => { const c = parse(r.payload); const ms = Array.isArray(c.messages) ? c.messages : [];
        const first = ms.find((m) => m && m.role === 'user');
        return { id: r.id, updated_at: r.updated_at, title: String(c.title || '').slice(0, 120), date: String(c.date || ''), count: ms.length,
          preview: first ? String(first.text || '').replace(/\s+/g, ' ').slice(0, 140) : '' }; }) });
    }
    if (path === 'chat') {
      const row = await db.prepare('SELECT id, payload, updated_at FROM chats WHERE google_sub = ?1 AND id = ?2 AND deleted = 0').bind(sub, chatId).first();
      if (!row) return json({ error: 'no_chat' }, 404);
      const c = noPhotos(parse(row.payload));
      await logAdmin(db, ctx.sub, VIEWS[path], sub, reason + ' · ' + String(c.title || '').slice(0, 60), ip);
      return json({ id: row.id, updated_at: row.updated_at, title: String(c.title || ''), date: String(c.date || ''),
        messages: (Array.isArray(c.messages) ? c.messages : []).map((m) => ({ role: m && m.role === 'user' ? 'user' : 'model', text: String((m && m.text) || '').slice(0, 8000), photo: !!(m && (m.image || m.images || m.photo || m.photoId)) })) });
    }
  }

  if ((path === 'user' || path === 'chats') && method === 'GET') {
    const sub = url.searchParams.get('sub') || '';
    const reason = String(url.searchParams.get('reason') || '').trim().slice(0, 200);
    if (!SUB_RE.test(sub)) return json({ error: 'bad_sub' }, 400);
    if (reason.length < 3) return json({ error: 'reason_required' }, 400);
    const p = await person(db, sub);
    if (!p) return json({ error: 'no_account' }, 404);
    await logAdmin(db, ctx.sub, path === 'chats' ? 'view_chats' : 'view_user', sub, reason, ip);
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
