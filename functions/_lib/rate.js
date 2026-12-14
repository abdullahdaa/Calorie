// Small in-memory rate guard (per Cloudflare isolate). It does not replace a global limit, but it stops one device from
// hammering an endpoint in a loop: each key gets `limit` hits per `windowMs`.
const buckets = new Map();
export function rateHit(name, key, limit, windowMs, now = Date.now()) {
  if (buckets.size > 20000) for (const [k, v] of buckets) if (now - v.start >= v.win) buckets.delete(k);
  const id = name + '|' + key;
  let b = buckets.get(id);
  if (!b || now - b.start >= windowMs) { b = { start: now, n: 0, win: windowMs }; buckets.set(id, b); }
  b.n++;
  return { ok: b.n <= limit, retry: Math.max(1, Math.ceil((b.start + windowMs - now) / 1000)) };
}
export const ipOf = (request) => String(request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'unknown').slice(0, 64);
export function _resetRates() { buckets.clear(); }
