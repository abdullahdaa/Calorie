// Cloud sync helpers (no route: this file exports no onRequest* handler).
// google_sub ALWAYS comes from the verified session cookie; any user id in a request body is ignored.
import { json, readSession } from './auth.js';

export const TYPES = ['meals', 'chats', 'weights', 'settings', 'products', 'recipes', 'exercises'];
export const MAX_BATCH = 100;
export const MAX_RECORD_BYTES = 512 * 1024;
export const PAGE = 200;
const RECORD_TABLES = new Set(['meals', 'chats', 'weights', 'products', 'recipes', 'exercises']);
// Records keep only photo ids: inline image bytes (data URLs) in these fields are dropped server-side.
const PHOTO_FIELDS = ['image', 'images', 'thumb', 'photo'];
const isDataUrl = (v) => typeof v === 'string' && v.startsWith('data:');
const enc = new TextEncoder();
// Defensive: settings must never carry secrets. Top-level fields with these names are dropped server-side.
const SECRET_FIELD = /api.?key|token|secret|password|credential|cookie|session/i;

// Tables added after the first migrations are also created at runtime (additive, IF NOT EXISTS), once per isolate,
// so a pull never fails on a table that a manual migration has not created yet. Same shape as products / recipes.
const RUNTIME_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS exercises (id TEXT NOT NULL, google_sub TEXT NOT NULL, payload TEXT NOT NULL, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (google_sub, id))`,
  `CREATE INDEX IF NOT EXISTS idx_exercises_sub_updated ON exercises (google_sub, updated_at)`,
];
let schemaReady = false;
export async function ensureSyncSchema(db) {
  if (schemaReady) return;
  await db.batch(RUNTIME_SCHEMA.map((q) => db.prepare(q)));
  schemaReady = true;
}

export async function requireUser(request, env) {
  const u = await readSession(request, env.SESSION_SECRET);
  if (!u) return { error: json({ error: 'unauthorized' }, 401) };
  if (!env.DB) return { error: json({ error: 'db_not_configured' }, 500) };
  return { sub: u.sub };
}

// Returns { records } or { error: Response }.
export function validateBatch(text) {
  let body;
  try { body = JSON.parse(text); } catch (_) { return { error: json({ error: 'invalid_json' }, 400) }; }
  const list = body && Array.isArray(body.records) ? body.records : null;
  if (!list) return { error: json({ error: 'records_required' }, 400) };
  if (list.length > MAX_BATCH) return { error: json({ error: 'batch_too_large', max: MAX_BATCH }, 400) };
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    if (!r || typeof r !== 'object') return { error: json({ error: 'invalid_record', index: i }, 400) };
    if (!TYPES.includes(r.type)) return { error: json({ error: 'invalid_type', index: i }, 400) };
    const id = r.type === 'settings' ? 'settings' : r.id;
    if (typeof id !== 'string' || !id || id.length > 200) return { error: json({ error: 'invalid_id', index: i }, 400) };
    const ts = Number(r.updated_at);
    if (!Number.isSafeInteger(ts) || ts <= 0) return { error: json({ error: 'invalid_updated_at', index: i }, 400) };
    if (!r.payload || typeof r.payload !== 'object' || Array.isArray(r.payload)) return { error: json({ error: 'invalid_payload', index: i }, 400) };
    let payload = r.payload;
    if (r.type === 'settings') payload = Object.fromEntries(Object.entries(payload).filter(([k]) => !SECRET_FIELD.test(k)));
    if (r.type === 'meals' || r.type === 'products' || r.type === 'recipes') {
      payload = { ...payload };
      for (const f of PHOTO_FIELDS) {
        if (isDataUrl(payload[f])) delete payload[f];
        else if (Array.isArray(payload[f]) && payload[f].some(isDataUrl)) delete payload[f];
      }
    }
    const ptext = JSON.stringify(payload);
    if (enc.encode(ptext).length > MAX_RECORD_BYTES) return { error: json({ error: 'record_too_large', index: i, max_bytes: MAX_RECORD_BYTES }, 413) };
    out.push({ type: r.type, id, updated_at: ts, deleted: r.deleted ? 1 : 0, payload: ptext });
  }
  return { records: out };
}

// Upsert only when the incoming updated_at is strictly newer. A soft delete with an empty payload keeps the stored data.
export function upsertStatement(db, sub, r) {
  if (r.type === 'settings') {
    return db.prepare(
      'INSERT INTO settings (google_sub, payload, updated_at) VALUES (?1, ?2, ?3) ' +
      'ON CONFLICT(google_sub) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at ' +
      'WHERE excluded.updated_at > settings.updated_at'
    ).bind(sub, r.payload, r.updated_at);
  }
  if (!RECORD_TABLES.has(r.type)) throw new Error('bad_type');
  const T = r.type; // whitelisted table name
  return db.prepare(
    `INSERT INTO ${T} (id, google_sub, payload, updated_at, deleted) VALUES (?1, ?2, ?3, ?4, ?5) ` +
    `ON CONFLICT(google_sub, id) DO UPDATE SET ` +
    `payload = CASE WHEN excluded.deleted = 1 AND excluded.payload IN ('{}', '{"id":' || json_quote(excluded.id) || '}') THEN ${T}.payload ELSE excluded.payload END, ` +
    `updated_at = excluded.updated_at, deleted = excluded.deleted ` +
    `WHERE excluded.updated_at > ${T}.updated_at`
  ).bind(r.id, sub, r.payload, r.updated_at, r.deleted);
}

// Keyset-paged pull over the six tables, ordered by (updated_at, type, id). Only rows of `sub`.
// One SELECT per table (D1 rejects a compound SELECT with this many UNION terms), sent together in one D1 batch;
// the page is the first PAGE + 1 rows of the merged, sorted results — each table contributes at most PAGE + 1.
const PULL_TABLES = ['chats', 'exercises', 'meals', 'products', 'recipes', 'settings', 'weights'];
export function pullStatements(db, sub, since, cursor) {
  let ts = since, ty = '~', id = '';          // '~' sorts after every type name → strictly "after since"
  if (cursor) { ts = cursor.ts; ty = cursor.type; id = cursor.id; }
  const cond = (tyExpr, idExpr) => `(updated_at > ?2 OR (updated_at = ?2 AND (${tyExpr} > ?3 OR (${tyExpr} = ?3 AND ${idExpr} > ?4))))`;
  return PULL_TABLES.map((T) => {
    const sql = T === 'settings'
      ? `SELECT 'settings' AS type, 'settings' AS id, payload, updated_at, 0 AS deleted FROM settings WHERE google_sub = ?1 AND ${cond("'settings'", "'settings'")}`
      : `SELECT '${T}' AS type, id, payload, updated_at, deleted FROM ${T} WHERE google_sub = ?1 AND ${cond(`'${T}'`, 'id')} ORDER BY updated_at, id LIMIT ${PAGE + 1}`;
    return db.prepare(sql).bind(sub, ts, ty, id);
  });
}
export function mergePulled(results) {
  const rows = [];
  for (const r of results || []) rows.push(...((r && r.results) || []));
  // Same order as SQLite's BINARY collation (UTF-8 bytes), which the cursor condition `id > ?4` uses.
  const cmp = (a, b) => { const x = enc.encode(a), y = enc.encode(b); for (let i = 0; i < x.length && i < y.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return x.length - y.length; };
  rows.sort((a, b) => (Number(a.updated_at) - Number(b.updated_at)) || cmp(a.type, b.type) || cmp(String(a.id), String(b.id)));
  return rows.slice(0, PAGE + 1);
}

export function encodeCursor(r) { return r.updated_at + ':' + r.type + ':' + r.id; }
export function decodeCursor(s) {
  if (!s) return null;
  const m = /^(\d{1,16}):(meals|chats|weights|settings|products|recipes|exercises):(.{1,200})$/s.exec(String(s));
  return m ? { ts: Number(m[1]), type: m[2], id: m[3] } : undefined;
}
