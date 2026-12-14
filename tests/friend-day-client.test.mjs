// v17.9: كابتن سُعرة reading a friend's day, end to end: friends.js (the real client code, in a small fake page) → the real
// friends API on D1 (node:sqlite). node tests/friend-day-client.test.mjs
import { makeD1 } from './d1-shim.mjs';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const R = new URL('../functions/', import.meta.url).pathname;
const A = await import(R + '_lib/auth.js');
const sync = await import(R + 'api/sync/push.js');
const F = await import(R + 'api/friends/[[path]].js');
const SECRET = 'z'.repeat(40);
const DB = makeD1(); const env = { SESSION_SECRET: SECRET, DB };
let pass = 0, fail = 0; const t = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  — ' + x : '')); };
const cookieFor = async (sub, name) => 'su3rah_session=' + (await A.signSession({ sub, name, email: sub + '@x' }, SECRET)).value;
const ca = await cookieFor('sub-A', 'Abood'), cb = await cookieFor('sub-B', 'Khaled');
const req = (url, method, body, cookie) => new Request('http://x' + url, { method, headers: { ...(cookie ? { cookie } : {}), 'content-type': 'application/json' }, body: body == null ? undefined : JSON.stringify(body) });
const call = async (path, method, body, c) => { const r = await F.onRequest({ request: req('/api/friends' + path, method, body, c), env }); let j = null; try { j = await r.json(); } catch (_) {} return j; };
const D = '2026-12-12';

await call('/profile', 'POST', { handle: 'abood_79' }, ca);
await call('/profile', 'POST', { handle: 'khaled.s' }, cb);
await sync.onRequestPost({ request: req('/api/sync/push', 'POST', { records: [
  { type: 'settings', id: 'settings', updated_at: 1, payload: { goal: { targetCalories: 2200, proteinRatio: 30, carbsRatio: 40, fatsRatio: 30 } } },
  { type: 'meals', id: 'm1', updated_at: 2, payload: { id: 'm1', date: D, time: '08:10', createdAt: 1, title: 'فول وبيض', calories: 520, protein: 30, carbs: 45, fats: 22, notes: 'خاص',
    breakdown: [{ name_ar: 'فول مدمس', grams: 200, kcal: 220, p: 15, c: 30, f: 4 }, { name_ar: 'بيض مسلوق', grams: 100, kcal: 155, p: 13, c: 1, f: 11 }] } },
  { type: 'meals', id: 'm2', updated_at: 3, payload: { id: 'm2', date: D, time: '14:00', createdAt: 2, title: 'كبسة دجاج', calories: 900, protein: 60, carbs: 100, fats: 25 } },
] }, cb), env });
let j = await call('/request', 'POST', { handle: 'khaled.s' }, ca); const fid = j.id;
await call('/respond', 'POST', { id: fid, accept: true, share: { meals: true, macros: true, exercise: false, photos: false } }, cb);

// A fake page that runs the real friends.js signed in as A; its API calls go straight to the handler with A's cookie.
const store = new Map();
const noop = () => {};
const win = {
  addEventListener: noop, removeEventListener: noop, setTimeout, clearTimeout, console, URLSearchParams, URL, JSON, Date, Math, Promise, Array, Object, String, Number,
  location: { search: '', href: 'http://x/', pathname: '/', hash: '' }, history: { replaceState: noop, pushState: noop, go: noop, state: null },
  navigator: { onLine: true }, localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
  document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener: noop, body: { classList: { add: noop, remove: noop, contains: () => false } }, hidden: false, visibilityState: 'visible', head: { appendChild: noop }, createElement: () => ({ setAttribute: noop, appendChild: noop, style: {} }) },
  Su3rahFriendsDemo: async (path, body) => { const sep = path.includes('?') ? '&' : '?'; return (await call(path + sep + 'today=' + D, body ? 'POST' : 'GET', body || null, ca)) || { error: 'x' }; },
};
win.window = win; win.globalThis = win;
vm.createContext(win);
vm.runInContext(readFileSync(new URL('../friends.js', import.meta.url), 'utf8'), win);
const S = win.Su3rahFriends;
S._auth({ sub: 'sub-A' });
await new Promise((r) => setTimeout(r, 50));

let out = await S.friendDay('@khaled.s', D);
t('finds the friend by @handle and reads the day', out.friend && out.friend.handle === 'khaled.s' && out.day.kcal === 1420 && out.day.meals.length === 2, JSON.stringify(out));
const m = out.day.meals[0] || {};
t('each meal: name, time, kcal and macros', m.title === 'فول وبيض' && m.time === '08:10' && m.kcal === 520 && m.protein_g === 30 && m.fat_g === 22, JSON.stringify(m));
t('each item: name, amount + unit, kcal and macros', JSON.stringify(m.items) === JSON.stringify([{ name: 'فول مدمس', amount: 200, unit: 'جم', kcal: 220, protein_g: 15, carbs_g: 30, fat_g: 4 }, { name: 'بيض مسلوق', amount: 100, unit: 'جم', kcal: 155, protein_g: 13, carbs_g: 1, fat_g: 11 }]), JSON.stringify(m.items));
t('day totals vs target', out.day.target === 2200 && out.day.protein_g === 90 && out.day.protein_target_g === 165, JSON.stringify(out.day));
t('notes never reach the Captain', !JSON.stringify(out).includes('خاص'));
out = await S.friendDay('Khaled', D); t('finds the friend by name too', out.day && out.day.meals.length === 2);
out = await S.friendDay('@nobody', D); t('someone not followed → not_following', out.error === 'not_following');

await call('/share', 'POST', { id: fid, share: { meals: false, macros: false, exercise: false, photos: false } }, cb);
await S._kit.load(true);
out = await S.friendDay('@khaled.s', D);
t('meals not shared → calories per meal only, note meals_not_shared', out.note === 'meals_not_shared' && out.day.meals.every((x) => !x.items && /^وجبة \d$/.test(x.title)) && out.day.protein_g === undefined, JSON.stringify(out.day));

await call('/share', 'POST', { id: fid, share: { meals: true, macros: true, exercise: false, photos: false } }, cb);
await call('/prefs', 'POST', { captain: false }, cb);
out = await S.friendDay('@khaled.s', D);
t('friend turned Captain reading off → note captain_off, no meal names', out.note === 'captain_off' && out.day.meals.every((x) => !x.items) && !JSON.stringify(out).includes('فول'), JSON.stringify(out));
await call('/prefs', 'POST', { captain: true }, cb);
out = await S.friendDay('@khaled.s', D); t('turned back on → full list again', !out.note && out.day.meals[0].items.length === 2);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
