// سُعرة — stories and recipe posts (v17.8). No route: /api/friends/[[path]].js calls socialGet / socialPost.
// Who sees a post (its audience, chosen by the author for each post):
//   'friends' — the author and the people the author accepted as followers (an active follow with the author as owner).
//   'public'  — everyone signed in to سُعرة (the «استكشف» page), as well as the author's followers.
// A post reported by 3 different people is hidden from everyone but its author. Whoever reports a post stops seeing it at once,
// and anyone can choose not to see posts from a person (mute). Authors delete their own posts; a story ends after 24 hours,
// and an ended or deleted post's photo is cleared from the database.
// Ids of other people (google_sub) never leave the server: posts carry the author's handle, name and photo version only.
import { json } from './auth.js';
import { newId, getProfile, cleanHandle } from './friends.js';

const err = (code, status = 400) => json({ error: code }, status);
export const AUDIENCES = ['friends', 'public'];
export const STORY_HOURS = 24, STORY_MAX_DAY = 10, RECIPE_MAX_DAY = 20, REPORT_HIDE = 3;
export const STORY_BGS = ['sunset', 'mint', 'night', 'rose', 'sand', 'sky'];
export const IMAGE_MAX = 400000;
const str = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f<>]/g, '').trim().slice(0, n);
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const r1 = (v) => Math.round(num(v) * 10) / 10;

// A photo as a data URL: JPEG / PNG / WebP, at most IMAGE_MAX characters (the app sends ~1080 px JPEG, ~150 KB).
export function cleanImage(d, max = IMAGE_MAX) {
  const s = String(d || '');
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(s);
  if (!m || s.length > max || m[2].length < 100) return null;
  return { type: m[1], b64: m[2], data: s };
}
function imageResponse(data) {
  const a = cleanImage(data); if (!a) return err('not_found', 404);
  const bin = Uint8Array.from(atob(a.b64), (c) => c.charCodeAt(0));
  return new Response(bin, { status: 200, headers: { 'content-type': a.type, 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' } });
}

async function people(db, subs) {
  const out = new Map(); const list = [...new Set(subs)].slice(0, 400);
  for (let i = 0; i < list.length; i += 50) {
    const part = list.slice(i, i + 50);
    const { results } = await db.prepare(`SELECT p.google_sub, p.handle, p.name, a.v AS av FROM profiles p LEFT JOIN avatars a ON a.google_sub = p.google_sub WHERE p.google_sub IN (${part.map((_, k) => '?' + (k + 1)).join(',')})`).bind(...part).all();
    for (const r of results || []) out.set(r.google_sub, r);
  }
  return out;
}
const who = (p) => (p ? { handle: p.handle, name: p.name || p.handle, av: p.av || 0 } : { handle: '', name: 'مستخدم', av: 0 });

async function followsMe(db, owner, viewer) {
  return !!(await db.prepare(`SELECT 1 AS ok FROM follows WHERE owner_sub = ?1 AND viewer_sub = ?2 AND status = 'active'`).bind(owner, viewer).first());
}
async function reportedByMe(db, me, kind, id) {
  return !!(await db.prepare(`SELECT 1 AS ok FROM post_reports WHERE kind = ?1 AND item_id = ?2 AND reporter_sub = ?3`).bind(kind, id, me).first());
}
// May `me` see this post? (row has owner_sub, audience, hidden)
async function canSee(db, me, row, kind) {
  if (!row) return false;
  if (row.owner_sub === me) return true;
  if (row.hidden) return false;
  if (await reportedByMe(db, me, kind, row.id)) return false;
  if (row.audience === 'public') return true;
  return followsMe(db, row.owner_sub, me);
}
// The sql pieces that drop posts a person reported, posts by people they muted, and hidden posts.
const NOT_REPORTED = (kind, alias) => `NOT EXISTS (SELECT 1 FROM post_reports r WHERE r.kind = '${kind}' AND r.item_id = ${alias}.id AND r.reporter_sub = ?1)`;
const NOT_MUTED = (alias) => `NOT EXISTS (SELECT 1 FROM post_mutes mu WHERE mu.sub = ?1 AND mu.muted_sub = ${alias}.owner_sub)`;

// ---------------- stories ----------------
const storyOut = (s, extra) => ({ id: s.id, text: s.text || '', bg: s.bg || '', photo: !!(s.photo && s.photo.length), at: s.created_at, expires: s.expires_at, audience: s.audience, ...extra });
function groupByOwner(rows, P, seenSet) {
  const by = new Map();
  for (const s of rows) {
    if (!by.has(s.owner_sub)) by.set(s.owner_sub, { ...who(P.get(s.owner_sub)), items: [] });
    by.get(s.owner_sub).items.push(storyOut(s, { seen: seenSet.has(s.id) }));
  }
  const out = [...by.values()];
  for (const g of out) { g.items.sort((a, b) => a.at - b.at); g.unseen = g.items.some((x) => !x.seen); g.last = Math.max(...g.items.map((x) => x.at)); }
  out.sort((a, b) => (b.unseen - a.unseen) || (b.last - a.last));
  return out;
}
async function seenOf(db, me, ids) {
  const s = new Set(); if (!ids.length) return s;
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80);
    const { results } = await db.prepare(`SELECT story_id FROM story_views WHERE viewer_sub = ?1 AND story_id IN (${part.map((_, k) => '?' + (k + 2)).join(',')})`).bind(me, ...part).all();
    for (const r of results || []) s.add(r.story_id);
  }
  return s;
}
// For the friends page: your stories (with view counts) and the stories of the people you follow.
export async function storiesOverview(db, me) {
  const now = Date.now();
  if (Math.random() < 0.1) { try { await db.prepare(`UPDATE stories SET photo = '' WHERE expires_at < ?1 AND photo != ''`).bind(now).run(); } catch (_) {} }
  const { results: mineRows } = await db.prepare(
    `SELECT s.*, (SELECT count(*) FROM story_views v WHERE v.story_id = s.id) AS views FROM stories s WHERE s.owner_sub = ?1 AND s.deleted = 0 AND s.expires_at > ?2 ORDER BY s.created_at LIMIT 30`
  ).bind(me, now).all();
  const { results: rows } = await db.prepare(
    `SELECT s.id, s.owner_sub, s.audience, s.text, s.bg, length(s.photo) > 0 AS hasp, s.created_at, s.expires_at FROM stories s JOIN follows f ON f.owner_sub = s.owner_sub AND f.viewer_sub = ?1 AND f.status = 'active'
     WHERE s.deleted = 0 AND s.hidden = 0 AND s.expires_at > ?2 AND ${NOT_REPORTED('story', 's')} AND ${NOT_MUTED('s')} ORDER BY s.created_at DESC LIMIT 200`
  ).bind(me, now).all();
  const list = (rows || []).map((r) => ({ ...r, photo: r.hasp ? 'x' : '' }));
  const P = await people(db, list.map((r) => r.owner_sub));
  const seen = await seenOf(db, me, list.map((r) => r.id));
  return {
    mine: (mineRows || []).map((s) => storyOut(s, { views: s.views || 0, hidden: !!s.hidden })),
    friends: groupByOwner(list, P, seen),
  };
}
async function publicStories(db, me) {
  const now = Date.now();
  const { results: rows } = await db.prepare(
    `SELECT s.id, s.owner_sub, s.audience, s.text, s.bg, length(s.photo) > 0 AS hasp, s.created_at, s.expires_at FROM stories s
     WHERE s.audience = 'public' AND s.deleted = 0 AND s.hidden = 0 AND s.expires_at > ?2 AND s.owner_sub != ?1
       AND NOT EXISTS (SELECT 1 FROM follows f WHERE f.owner_sub = s.owner_sub AND f.viewer_sub = ?1 AND f.status = 'active')
       AND ${NOT_REPORTED('story', 's')} AND ${NOT_MUTED('s')} ORDER BY s.created_at DESC LIMIT 200`
  ).bind(me, now).all();
  const list = (rows || []).map((r) => ({ ...r, photo: r.hasp ? 'x' : '' }));
  const P = await people(db, list.map((r) => r.owner_sub));
  const seen = await seenOf(db, me, list.map((r) => r.id));
  return json({ stories: groupByOwner(list, P, seen).slice(0, 40) });
}
async function postStory(db, me, b) {
  if (!(await getProfile(db, me))) return err('profile_required', 409);
  const audience = AUDIENCES.includes(b.audience) ? b.audience : 'friends';
  const text = str(b.text, 300);
  const bg = STORY_BGS.includes(b.bg) ? b.bg : STORY_BGS[0];
  let photo = '';
  if (b.photo) { const a = cleanImage(b.photo); if (!a) return err('photo_invalid'); photo = a.data; }
  if (!text && !photo) return err('story_empty');
  const now = Date.now();
  const n = await db.prepare(`SELECT count(*) AS n FROM stories WHERE owner_sub = ?1 AND created_at > ?2`).bind(me, now - 864e5).first();
  if (n && n.n >= STORY_MAX_DAY) return err('too_many_posts', 429);
  const id = newId('st');
  await db.prepare(`INSERT INTO stories (id, owner_sub, audience, text, bg, photo, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`)
    .bind(id, me, audience, text, bg, photo, now, now + STORY_HOURS * 3600e3).run();
  return json({ ok: true, id, audience, expires: now + STORY_HOURS * 3600e3 });
}
async function storyRow(db, id) {
  return db.prepare(`SELECT * FROM stories WHERE id = ?1 AND deleted = 0 AND expires_at > ?2`).bind(String(id || ''), Date.now()).first();
}
async function storyPhoto(db, me, q) {
  const s = await storyRow(db, q.get('id'));
  if (!s || !s.photo || !(await canSee(db, me, s, 'story'))) return err('not_found', 404);
  return imageResponse(s.photo);
}
async function storySeen(db, me, b) {
  const s = await storyRow(db, b.id);
  if (!s || !(await canSee(db, me, s, 'story'))) return err('not_found', 404);
  if (s.owner_sub !== me) await db.prepare(`INSERT OR IGNORE INTO story_views (story_id, viewer_sub, at) VALUES (?1, ?2, ?3)`).bind(s.id, me, Date.now()).run();
  return json({ ok: true });
}
async function storyDelete(db, me, b) {
  const s = await db.prepare(`SELECT id FROM stories WHERE id = ?1 AND owner_sub = ?2 AND deleted = 0`).bind(String(b.id || ''), me).first();
  if (!s) return err('not_found', 404);
  await db.prepare(`UPDATE stories SET deleted = 1, photo = '' WHERE id = ?1`).bind(s.id).run();
  return json({ ok: true });
}
// Who saw your story: names of the people who follow you; anyone else only as a count.
async function storyViewers(db, me, q) {
  const s = await db.prepare(`SELECT id FROM stories WHERE id = ?1 AND owner_sub = ?2 AND deleted = 0`).bind(String(q.get('id') || ''), me).first();
  if (!s) return err('not_found', 404);
  const { results } = await db.prepare(
    `SELECT v.viewer_sub, v.at, EXISTS (SELECT 1 FROM follows f WHERE f.owner_sub = ?2 AND f.viewer_sub = v.viewer_sub AND f.status = 'active') AS fol FROM story_views v WHERE v.story_id = ?1 ORDER BY v.at DESC LIMIT 500`
  ).bind(s.id, me).all();
  const rows = results || [];
  const named = rows.filter((r) => r.fol);
  const P = await people(db, named.map((r) => r.viewer_sub));
  return json({ total: rows.length, viewers: named.slice(0, 100).map((r) => ({ ...who(P.get(r.viewer_sub)), at: r.at })), others: rows.length - named.length });
}

// ---------------- recipe posts ----------------
// A recipe from «وصفاتي»: ingredients with grams and values per 100 g (from سُعرة's engine), the weight after cooking, servings
// and steps. The server adds it up again, so the numbers shown to others always match the ingredients.
export function cleanRecipe(r) {
  if (!r || typeof r !== 'object') return null;
  const title = str(r.name || r.title, 60); if (!title) return null;
  const items = (Array.isArray(r.items) ? r.items : []).slice(0, 40).map((it) => {
    const p = it && it.per100 || {};
    const o = { name: str(it && (it.name_ar || it.name), 60), grams: r1(it && it.grams), unit: it && it.unit === 'ml' ? 'ml' : 'g',
      per100: { kcal: r1(Math.min(900, Math.max(0, num(p.kcal)))), p: r1(Math.min(100, Math.max(0, num(p.p)))), c: r1(Math.min(100, Math.max(0, num(p.c)))), f: r1(Math.min(100, Math.max(0, num(p.f)))) },
      source: str(it && it.source, 20) };
    return o;
  }).filter((it) => it.name && it.grams > 0 && it.grams <= 20000);
  if (!items.length) return null;
  const T = items.reduce((a, it) => { const k = it.grams / 100; a.kcal += it.per100.kcal * k; a.p += it.per100.p * k; a.c += it.per100.c * k; a.f += it.per100.f * k; a.g += it.grams; return a; }, { kcal: 0, p: 0, c: 0, f: 0, g: 0 });
  const cooked = num(r.cookedWeight) > 0 && num(r.cookedWeight) <= 50000 ? Math.round(num(r.cookedWeight)) : Math.round(T.g);
  const servings = Math.min(50, Math.max(1, Math.round(num(r.servings)) || 1));
  const per = (div) => ({ kcal: Math.round(T.kcal / div), p: r1(T.p / div), c: r1(T.c / div), f: r1(T.f / div) });
  const steps = str(r.steps, 2000);
  return { title, items: items.map((it) => ({ ...it, kcal: Math.round(it.per100.kcal * it.grams / 100) })), cookedWeight: cooked, servings, steps,
    total: per(1), perServing: per(servings), per100: cooked ? per(cooked / 100) : per(1), servingGrams: Math.round(cooked / servings), trusted: !!r.trusted };
}
const recipeLight = (row, P, me) => {
  let d = {}; try { d = JSON.parse(row.data || '{}'); } catch (_) {}
  return { id: row.id, title: row.title, audience: row.audience, at: row.created_at, photo: !!row.hasp, author: who(P.get(row.owner_sub)), mine: row.owner_sub === me,
    hidden: row.owner_sub === me ? !!row.hidden : undefined, servings: d.servings || 1, perServing: d.perServing || null, servingGrams: d.servingGrams || 0, count: (d.items || []).length };
};
async function recipesList(db, me, q) {
  const scope = String(q.get('scope') || 'feed');
  const before = Number(q.get('before')) > 0 ? Number(q.get('before')) : 9e15;
  const cols = `rp.id, rp.owner_sub, rp.audience, rp.title, rp.data, length(rp.photo) > 0 AS hasp, rp.created_at, rp.hidden`;
  let rows;
  if (scope === 'mine') {
    ({ results: rows } = await db.prepare(`SELECT ${cols} FROM recipe_posts rp WHERE rp.owner_sub = ?1 AND rp.deleted = 0 AND rp.created_at < ?2 ORDER BY rp.created_at DESC LIMIT 30`).bind(me, before).all());
  } else if (scope === 'public') {
    ({ results: rows } = await db.prepare(`SELECT ${cols} FROM recipe_posts rp WHERE rp.audience = 'public' AND rp.deleted = 0 AND rp.hidden = 0 AND rp.owner_sub != ?1 AND rp.created_at < ?2 AND ${NOT_REPORTED('recipe', 'rp')} AND ${NOT_MUTED('rp')} ORDER BY rp.created_at DESC LIMIT 30`).bind(me, before).all());
  } else if (scope === 'person') {
    const h = cleanHandle(q.get('h'));
    const t = h && await db.prepare('SELECT google_sub FROM profiles WHERE handle = ?1').bind(h).first();
    if (!t) return err('not_found', 404);
    if (t.google_sub === me) return recipesList(db, me, new URLSearchParams({ scope: 'mine', before: String(before) }));
    const fol = await followsMe(db, t.google_sub, me);
    ({ results: rows } = await db.prepare(`SELECT ${cols} FROM recipe_posts rp WHERE rp.owner_sub = ?3 AND rp.deleted = 0 AND rp.hidden = 0 AND rp.created_at < ?2 AND (rp.audience = 'public' OR ?4 = 1) AND ${NOT_REPORTED('recipe', 'rp')} ORDER BY rp.created_at DESC LIMIT 30`).bind(me, before, t.google_sub, fol ? 1 : 0).all());
  } else {
    // feed: yours and those of the people you follow
    ({ results: rows } = await db.prepare(
      `SELECT ${cols} FROM recipe_posts rp WHERE rp.deleted = 0 AND rp.created_at < ?2 AND (rp.owner_sub = ?1 OR (rp.hidden = 0 AND EXISTS (SELECT 1 FROM follows f WHERE f.owner_sub = rp.owner_sub AND f.viewer_sub = ?1 AND f.status = 'active') AND ${NOT_REPORTED('recipe', 'rp')} AND ${NOT_MUTED('rp')}))
       ORDER BY rp.created_at DESC LIMIT 30`).bind(me, before).all());
  }
  rows = rows || [];
  const P = await people(db, rows.map((r) => r.owner_sub));
  return json({ recipes: rows.map((r) => recipeLight(r, P, me)), more: rows.length === 30 ? rows[rows.length - 1].created_at : 0 });
}
async function recipeRow(db, id) { return db.prepare(`SELECT * FROM recipe_posts WHERE id = ?1 AND deleted = 0`).bind(String(id || '')).first(); }
async function recipeGet(db, me, q) {
  const r = await recipeRow(db, q.get('id'));
  if (!r || !(await canSee(db, me, r, 'recipe'))) return err('not_found', 404);
  const P = await people(db, [r.owner_sub]);
  let d = {}; try { d = JSON.parse(r.data || '{}'); } catch (_) {}
  return json({ recipe: { ...recipeLight({ ...r, hasp: r.photo && r.photo.length > 0 }, P, me), ...d, title: r.title } });
}
async function recipePhoto(db, me, q) {
  const r = await recipeRow(db, q.get('id'));
  if (!r || !r.photo || !(await canSee(db, me, r, 'recipe'))) return err('not_found', 404);
  return imageResponse(r.photo);
}
async function postRecipe(db, me, b) {
  if (!(await getProfile(db, me))) return err('profile_required', 409);
  const audience = AUDIENCES.includes(b.audience) ? b.audience : 'friends';
  const d = cleanRecipe(b.recipe); if (!d) return err('recipe_invalid');
  let photo = '';
  if (b.photo) { const a = cleanImage(b.photo); if (!a) return err('photo_invalid'); photo = a.data; }
  const now = Date.now();
  if (b.id) {
    const cur = await db.prepare(`SELECT id, photo FROM recipe_posts WHERE id = ?1 AND owner_sub = ?2 AND deleted = 0`).bind(String(b.id), me).first();
    if (!cur) return err('not_found', 404);
    const keep = b.photo === undefined ? cur.photo : photo;
    await db.prepare(`UPDATE recipe_posts SET audience = ?2, title = ?3, data = ?4, photo = ?5, updated_at = ?6 WHERE id = ?1`).bind(cur.id, audience, d.title, JSON.stringify(d), keep, now).run();
    return json({ ok: true, id: cur.id, audience, recipe: d });
  }
  const n = await db.prepare(`SELECT count(*) AS n FROM recipe_posts WHERE owner_sub = ?1 AND created_at > ?2`).bind(me, now - 864e5).first();
  if (n && n.n >= RECIPE_MAX_DAY) return err('too_many_posts', 429);
  const id = newId('rp');
  await db.prepare(`INSERT INTO recipe_posts (id, owner_sub, audience, title, data, photo, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)`)
    .bind(id, me, audience, d.title, JSON.stringify(d), photo, now).run();
  return json({ ok: true, id, audience, recipe: d });
}
async function recipeDelete(db, me, b) {
  const r = await db.prepare(`SELECT id FROM recipe_posts WHERE id = ?1 AND owner_sub = ?2 AND deleted = 0`).bind(String(b.id || ''), me).first();
  if (!r) return err('not_found', 404);
  await db.prepare(`UPDATE recipe_posts SET deleted = 1, photo = '' WHERE id = ?1`).bind(r.id).run();
  return json({ ok: true });
}

// ---------------- reports + mutes ----------------
export const REPORT_REASONS = ['spam', 'offensive', 'harmful', 'other'];
async function report(db, me, b) {
  const kind = b.kind === 'story' ? 'story' : b.kind === 'recipe' ? 'recipe' : '';
  if (!kind) return err('invalid_kind');
  const table = kind === 'story' ? 'stories' : 'recipe_posts';
  const row = await db.prepare(`SELECT * FROM ${table} WHERE id = ?1 AND deleted = 0`).bind(String(b.id || '')).first();
  if (!row || row.owner_sub === me || !(await canSee(db, me, row, kind))) return err('not_found', 404);
  const reason = REPORT_REASONS.includes(b.reason) ? b.reason : 'other';
  await db.prepare(`INSERT OR IGNORE INTO post_reports (kind, item_id, reporter_sub, reason, at) VALUES (?1, ?2, ?3, ?4, ?5)`).bind(kind, row.id, me, reason, Date.now()).run();
  const c = await db.prepare(`SELECT count(*) AS n FROM post_reports WHERE kind = ?1 AND item_id = ?2`).bind(kind, row.id).first();
  if (c && c.n >= REPORT_HIDE && !row.hidden) await db.prepare(`UPDATE ${table} SET hidden = 1 WHERE id = ?1`).bind(row.id).run();
  return json({ ok: true });
}
async function mute(db, me, b) {
  const h = cleanHandle(b.handle);
  const t = h && await db.prepare('SELECT google_sub FROM profiles WHERE handle = ?1').bind(h).first();
  if (!t || t.google_sub === me) return err('not_found', 404);
  if (b.on === false) await db.prepare(`DELETE FROM post_mutes WHERE sub = ?1 AND muted_sub = ?2`).bind(me, t.google_sub).run();
  else await db.prepare(`INSERT OR IGNORE INTO post_mutes (sub, muted_sub, at) VALUES (?1, ?2, ?3)`).bind(me, t.google_sub, Date.now()).run();
  return json({ ok: true, muted: b.on !== false });
}
async function mutes(db, me) {
  const { results } = await db.prepare(`SELECT muted_sub FROM post_mutes WHERE sub = ?1 ORDER BY at DESC LIMIT 200`).bind(me).all();
  const P = await people(db, (results || []).map((r) => r.muted_sub));
  return json({ muted: (results || []).map((r) => who(P.get(r.muted_sub))).filter((x) => x.handle) });
}

// ---------------- dispatch ----------------
export async function socialGet(db, me, path, q) {
  switch (path) {
    case 'stories': return json(await storiesOverview(db, me));
    case 'stories-public': return publicStories(db, me);
    case 'story-photo': return storyPhoto(db, me, q);
    case 'story-viewers': return storyViewers(db, me, q);
    case 'recipes': return recipesList(db, me, q);
    case 'recipe': return recipeGet(db, me, q);
    case 'recipe-photo': return recipePhoto(db, me, q);
    case 'mutes': return mutes(db, me);
    default: return null;
  }
}
export async function socialPost(db, me, path, b) {
  switch (path) {
    case 'story': return postStory(db, me, b);
    case 'story-seen': return storySeen(db, me, b);
    case 'story-delete': return storyDelete(db, me, b);
    case 'recipe': return postRecipe(db, me, b);
    case 'recipe-delete': return recipeDelete(db, me, b);
    case 'report': return report(db, me, b);
    case 'mute': return mute(db, me, b);
    default: return null;
  }
}
