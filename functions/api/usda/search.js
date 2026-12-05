// GET /api/usda/search?query=…&dataType=Foundation,SR%20Legacy&pageSize=5
// USDA FoodData Central through the server key env USDA_API_KEY — for every user, signed in or not.
// The browser never holds a USDA key. Rate guard: 60 requests / minute / IP (per isolate).
import { json } from '../../_lib/auth.js';

const USDA = 'https://api.nal.usda.gov/fdc/v1/foods/search';
export const RATE_LIMIT = 60, RATE_WINDOW_MS = 60e3;
const hits = new Map();   // ip → { start, n }

export function rateGuard(ip, now = Date.now()) {
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.start >= RATE_WINDOW_MS) hits.delete(k);
  let h = hits.get(ip);
  if (!h || now - h.start >= RATE_WINDOW_MS) { h = { start: now, n: 0 }; hits.set(ip, h); }
  h.n++;
  return { ok: h.n <= RATE_LIMIT, remaining: Math.max(0, RATE_LIMIT - h.n), reset: Math.ceil((h.start + RATE_WINDOW_MS - now) / 1000) };
}
export function _resetRate() { hits.clear(); }

// Only the nutrients the app reads (energy, protein, carbs, fat), by id and by legacy number.
const KEEP_IDS = new Set([1008, 2047, 2048, 1062, 1003, 1004, 1005]);
const KEEP_NUMS = new Set(['208', '957', '958', '203', '204', '205']);
function slim(f) {
  const out = { fdcId: f.fdcId, description: f.description, dataType: f.dataType, foodNutrients: [] };
  for (const n of f.foodNutrients || []) {
    const id = Number(n.nutrientId || (n.nutrient && n.nutrient.id));
    const no = String(n.nutrientNumber || (n.nutrient && n.nutrient.number) || '');
    if (KEEP_IDS.has(id) || KEEP_NUMS.has(no)) out.foodNutrients.push({ nutrientId: id, nutrientNumber: no, unitName: n.unitName || (n.nutrient && n.nutrient.unitName), value: n.value !== undefined ? n.value : n.amount });
  }
  return out;
}

export async function onRequestGet({ request, env }) {
  const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'unknown';
  const rg = rateGuard(ip);
  const rh = { 'x-ratelimit-limit': String(RATE_LIMIT), 'x-ratelimit-remaining': String(rg.remaining) };
  if (!rg.ok) return json({ error: 'rate_limited' }, 429, { ...rh, 'retry-after': String(rg.reset) });
  if (!env.USDA_API_KEY) return json({ error: 'usda_not_configured' }, 503, rh);
  const q = new URL(request.url).searchParams;
  const query = String(q.get('query') || '').trim().slice(0, 80);
  if (!query) return json({ error: 'query_required' }, 400, rh);
  const dataType = /^[A-Za-z ,]{1,60}$/.test(q.get('dataType') || '') ? q.get('dataType') : 'Foundation,SR Legacy';
  const pageSize = Math.min(25, Math.max(1, Number(q.get('pageSize')) || 5));
  const url = `${USDA}?api_key=${encodeURIComponent(env.USDA_API_KEY)}&query=${encodeURIComponent(query)}&dataType=${encodeURIComponent(dataType)}&pageSize=${pageSize}`;
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 15000);
  let r;
  try { r = await fetch(url, { signal: ac.signal, headers: { accept: 'application/json' } }); }
  catch (_) { return json({ error: 'usda_unreachable' }, 502, rh); }
  finally { clearTimeout(timer); }
  if (r.status === 429) return json({ error: 'usda_rate_limited' }, 429, rh);
  if (r.status === 401 || r.status === 403) { console.error('[usda] upstream rejected the server key (HTTP ' + r.status + ')'); return json({ error: 'usda_key_rejected' }, 502, rh); }
  let j = null; try { j = await r.json(); } catch (_) {}
  if (!r.ok || !j) return json({ error: 'usda_http', status: r.status }, 502, rh);
  return json({ foods: (j.foods || []).map(slim) }, 200, { ...rh, 'cache-control': 'public, max-age=86400' });
}
export const onRequest = () => json({ error: 'method_not_allowed' }, 405, { allow: 'GET' });
