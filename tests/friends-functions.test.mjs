// v17.3 friends: node tests/friends-functions.test.mjs   (D1 emulated with node:sqlite)
// Two accounts end to end: handles, search, request → accept with share choices, a friend's day + week, photos,
// share changes, stopping, challenges scored each against their own goal, device link.
import { makeD1 } from './d1-shim.mjs';
const R = new URL('../functions/', import.meta.url).pathname;
const A = await import(R + '_lib/auth.js');
const sync = await import(R + 'api/sync/push.js');
const photo = await import(R + 'api/sync/photo.js');
const F = await import(R + 'api/friends/[[path]].js');
const SECRET = 'z'.repeat(40);
const DB = makeD1(); const env = { SESSION_SECRET: SECRET, DB };
let pass = 0, fail = 0; const t = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  — ' + x : '')); };
const cookieFor = async (sub, name) => 'su3rah_session=' + (await A.signSession({ sub, name, email: sub + '@x' }, SECRET)).value;
const ca = await cookieFor('sub-A', 'عبدالرحمن'), cb = await cookieFor('sub-B', 'Khaled'), cc = await cookieFor('sub-C', 'Hidden');
const req = (url, method, body, cookie) => new Request('http://x' + url, { method, headers: { ...(cookie ? { cookie } : {}), 'content-type': 'application/json' }, body: body == null ? undefined : JSON.stringify(body) });
const call = async (path, method, body, c) => { const r = await F.onRequest({ request: req('/api/friends' + path, method, body, c), env }); let j = null; try { j = await r.json(); } catch (_) {} return { s: r.status, j }; };
const GET = (p, c) => call(p, 'GET', null, c), POST = (p, b, c) => call(p, 'POST', b, c);
const TODAY = '2026-12-12', Y = '2026-12-11';

let r = await GET('', null); t('signed out → 401', r.s === 401);
r = await GET('?today=' + TODAY, ca); t('overview with no profile', r.s === 200 && r.j.profile === null && r.j.following.length === 0, JSON.stringify(r.j));
r = await POST('/request', { handle: 'khaled' }, ca); t('request before choosing a handle → profile_required', r.s === 409 && r.j.error === 'profile_required');

r = await POST('/profile', { handle: '@Abood_79', name: 'عبدالرحمن' }, ca); t('A sets @abood_79 (lower-cased, @ dropped)', r.s === 200 && r.j.profile.handle === 'abood_79', JSON.stringify(r.j));
r = await POST('/profile', { handle: 'abood_79' }, cb); t('B cannot take the same handle', r.s === 409 && r.j.error === 'handle_taken');
r = await POST('/profile', { handle: '9abc' }, cb); t('handle must start with a letter', r.s === 400 && r.j.error === 'handle_invalid');
r = await POST('/profile', { handle: 'admin' }, cb); t('reserved handle refused', r.j.error === 'handle_reserved');
r = await POST('/profile', { handle: 'khaled.s' }, cb); t('B sets @khaled.s (name from Google by default)', r.s === 200 && r.j.profile.name === 'Khaled');
r = await POST('/profile', { handle: 'hidden_one', searchable: false }, cc); t('C hides from search', r.s === 200 && r.j.profile.searchable === false);

r = await GET('/search?q=kha', ca); t('search by handle prefix finds B', r.j.results.length === 1 && r.j.results[0].handle === 'khaled.s' && r.j.results[0].state === 'none', JSON.stringify(r.j));
r = await GET('/search?q=Khal', ca); t('search by name finds B', r.j.results.some((x) => x.handle === 'khaled.s'));
r = await GET('/search?q=hidden', ca); t('hidden user not found by partial search', r.j.results.length === 0);
r = await GET('/search?q=@hidden_one', ca); t('hidden user found only by the exact handle', r.j.results.length === 1);
r = await GET('/search?q=abood', ca); t('you do not find yourself', r.j.results.length === 0);
t('search results never carry the Google id or e-mail', !JSON.stringify(r.j).includes('sub-') && !JSON.stringify(r.j).includes('@x'));

// B logs food (through the real sync endpoint)
const P = (records, c) => sync.onRequestPost({ request: req('/api/sync/push', 'POST', { records }, c), env });
const img = 'data:image/webp;base64,' + 'U'.repeat(400);
await P([
  { type: 'settings', id: 'settings', updated_at: 1, payload: { goal: { targetCalories: 2200, proteinRatio: 30, carbsRatio: 40, fatsRatio: 30 }, userName: 'خالد' } },
  { type: 'meals', id: 'm1', updated_at: 2, payload: { id: 'm1', date: TODAY, time: '08:10', createdAt: 1, title: 'فول وبيض', calories: 520, protein: 30, carbs: 45, fats: 22, photoIds: ['ph_breakfast01'], notes: 'خاص', breakdown: [{ name: 'فول', grams: 200, calories: 220, p: 15, c: 30, f: 4 }] } },
  { type: 'meals', id: 'm2', updated_at: 3, payload: { id: 'm2', date: TODAY, time: '14:00', createdAt: 2, title: 'كبسة دجاج', calories: 900, protein: 60, carbs: 100, fats: 25 } },
  { type: 'meals', id: 'm3', updated_at: 4, payload: { id: 'm3', date: Y, title: 'شاورما', calories: 700, protein: 35, carbs: 60, fats: 30 } },
  { type: 'meals', id: 'm4', updated_at: 5, deleted: 1, payload: { id: 'm4', date: TODAY, title: 'محذوفة', calories: 5000 } },
  { type: 'exercises', id: 'e1', updated_at: 6, payload: { id: 'e1', date: TODAY, kind: 'walk', minutes: 40, kcal: 180 } },
], cb);
await photo.onRequestPost({ request: req('/api/sync/photo', 'POST', { id: 'ph_breakfast01', data: img, updated_at: 7 }, cb), env });
await photo.onRequestPost({ request: req('/api/sync/photo', 'POST', { id: 'ph_product0001', data: img, updated_at: 8 }, cb), env });

r = await POST('/request', { handle: 'khaled.s' }, ca); t('A asks to follow B → pending', r.s === 200 && r.j.status === 'pending'); const fid = r.j.id;
r = await POST('/request', { handle: 'khaled.s' }, ca); t('asking twice keeps one request', r.j.id === fid && r.j.status === 'pending');
r = await GET('/view?id=' + fid + '&date=' + TODAY, ca); t('A sees nothing while pending', r.s === 404);
r = await GET('/search?q=khaled', ca); t('search shows the pending state', r.j.results[0].state === 'pending');
r = await GET('?today=' + TODAY, cb); t('B sees A\'s request with A\'s name and handle', r.j.requests.length === 1 && r.j.requests[0].handle === 'abood_79' && r.j.requests[0].name === 'عبدالرحمن', JSON.stringify(r.j.requests));
r = await POST('/respond', { id: fid, accept: true }, ca); t('A cannot accept a request made to B', r.s === 404);
r = await POST('/respond', { id: fid, accept: true, share: { meals: true, macros: false, exercise: true, photos: false }, follow_back: true }, cb);
t('B accepts: meals + exercise, no macros, no photos; follow-back sent as a request', r.s === 200 && r.j.status === 'active' && r.j.follow_back === 'pending', JSON.stringify(r.j));

r = await GET('/view?id=' + fid + '&date=' + TODAY + '&today=' + TODAY, ca);
const v = r.j;
t('A sees B\'s day: 2 meals (deleted one hidden), 1420 kcal', r.s === 200 && v.day.meals.length === 2 && v.day.kcal === 1420, JSON.stringify(v && v.day));
t('meal names, times and items shown', v.day.meals[0].title === 'فول وبيض' && v.day.meals[0].time === '08:10' && v.day.meals[0].items[0].name === 'فول');
t('no macros when not shared', v.day.meals[0].protein === undefined && v.day.p === undefined);
t('no photos when not shared', v.day.meals[0].photos === undefined);
t('notes are never shared', !JSON.stringify(v).includes('خاص'));
t('exercise shared: walk 180 kcal, target 2200 + 180', v.day.exercises.length === 1 && v.day.burn === 180 && v.day.target === 2380, JSON.stringify(v.day));
t('week = 7 days, yesterday 700 kcal', v.week.length === 7 && v.week[5].date === Y && v.week[5].kcal === 700 && v.week[6].kcal === 1420);
r = await GET('/view?id=' + fid + '&date=' + Y + '&end=' + TODAY, ca);
t('picking yesterday inside the strip keeps the same 7 days', r.s === 200 && r.j.date === Y && r.j.end === TODAY && r.j.week[6].date === TODAY && r.j.day.kcal === 700, JSON.stringify(r.j && { d: r.j.date, e: r.j.end }));
r = await GET('/view?id=' + fid + '&date=' + TODAY + '&end=' + Y, ca);
t('a day after the strip moves the strip', r.j.end === TODAY);
t('friend header = B\'s handle and name', v.friend.handle === 'khaled.s' && v.friend.name === 'Khaled');
r = await GET('/photo?id=' + fid + '&photo=ph_breakfast01', ca); t('photo refused when photos not shared', r.s === 404);

r = await POST('/share', { id: fid, share: { meals: false, macros: true, exercise: false, photos: true } }, ca); t('only the owner can change sharing', r.s === 404);
r = await POST('/share', { id: fid, share: { meals: false, macros: true, exercise: false, photos: true } }, cb); t('B changes sharing', r.s === 200);
r = await GET('/view?id=' + fid + '&date=' + TODAY, ca);
t('summary only: no meal names', r.j.day.meals.every((m) => m.title === undefined && m.items === undefined) && r.j.day.kcal === 1420);
t('macros now shown with targets (from 2200 kcal)', r.j.day.p === 90 && r.j.day.tp === 165, JSON.stringify(r.j.day));
t('exercise hidden → base target, no burn', r.j.day.target === 2200 && r.j.day.burn === undefined && r.j.day.exercises.length === 0);
t('photo ids listed', JSON.stringify(r.j.day.meals[0].photos) === '["ph_breakfast01"]');
r = await GET('/photo?id=' + fid + '&photo=ph_breakfast01', ca); t('A can open B\'s meal photo', r.s === 200 && r.j.data === img);
r = await GET('/photo?id=' + fid + '&photo=ph_product0001', ca); t('a photo not used by a meal is refused', r.s === 404);
r = await GET('/photo?id=' + fid + '&photo=ph_breakfast01', cc); t('a stranger cannot open it', r.s === 404);

// v17.9: the Captain's read (for=captain) — full meal list with item amounts and macros, and the owner's switch to stop it
r = await POST('/share', { id: fid, share: { meals: true, macros: true, exercise: false, photos: true } }, cb);
r = await GET('/view?id=' + fid + '&date=' + TODAY + '&for=captain', ca);
t('captain read: meal names and items with amount, kcal and macros', r.j.day.meals[0].title === 'فول وبيض' && r.j.day.meals[0].items[0].grams === 200 && r.j.day.meals[0].items[0].calories === 220 && r.j.day.meals[0].items[0].protein === 15 && r.j.day.meals[0].items[0].fats === 4 && !r.j.captain_off, JSON.stringify(r.j.day.meals[0]));
r = await GET('?today=' + TODAY, cb); t('captain reading is on by default', r.j.prefs.captain === true && r.j.prefs.nudges === true);
r = await POST('/prefs', { captain: false }, cb); t('B turns captain reading off', r.s === 200 && r.j.captain === false && r.j.nudges === undefined);
r = await GET('?today=' + TODAY, cb); t('turning captain off leaves nudges on', r.j.prefs.captain === false && r.j.prefs.nudges === true);
r = await GET('/view?id=' + fid + '&date=' + TODAY + '&for=captain', ca);
t('captain read after off: totals only, no names, items or photos', r.j.captain_off === true && r.j.day.kcal === 1420 && r.j.day.meals.every((m) => m.title === undefined && m.items === undefined && m.photos === undefined) && r.j.share.meals === false, JSON.stringify(r.j.day.meals));
r = await GET('/view?id=' + fid + '&date=' + TODAY, ca); t('the friend page itself still shows what B shares', r.j.day.meals[0].title === 'فول وبيض' && !r.j.captain_off);
r = await POST('/prefs', { nudges: false }, cb); r = await GET('?today=' + TODAY, cb); t('nudges change alone keeps captain off', r.j.prefs.nudges === false && r.j.prefs.captain === false);
r = await POST('/prefs', { nudges: true, captain: true }, cb); t('both back on', r.j.nudges === true && r.j.captain === true);
r = await POST('/share', { id: fid, share: { meals: false, macros: true, exercise: false, photos: true } }, cb);
r = await GET('/view?id=' + fid, cc); t('a stranger cannot view B', r.s === 404);

r = await GET('?today=' + TODAY, ca);
t('A overview: following B active with today 1420 / 2200', r.j.following.length === 1 && r.j.following[0].today.kcal === 1420 && r.j.following[0].today.target === 2200, JSON.stringify(r.j.following));
t('A overview: B\'s follow-back request waiting', r.j.requests.length === 1 && r.j.requests[0].handle === 'khaled.s');
r = await GET('?today=' + TODAY, cb); t('B overview: A among followers with the share B chose', r.j.followers.length === 1 && r.j.followers[0].share.macros === true && r.j.followers[0].share.meals === false);
const back = (await GET('?today=' + TODAY, ca)).j.requests[0].id;
r = await POST('/respond', { id: back, accept: false }, ca); t('A declines B\'s follow-back', r.j.status === 'declined');
r = await POST('/request', { handle: 'abood_79' }, cb); t('B cannot ask again within a day', r.s === 429);

// challenges
r = await POST('/challenge', { handle: 'hidden_one', kind: 'protein' }, ca); t('challenge needs a friendship', r.s === 403);
r = await POST('/challenge', { handle: 'khaled.s', kind: 'both' }, ca); t('A invites B to a week challenge', r.s === 200); const chId = r.j.id;
r = await POST('/challenge', { handle: 'abood_79', kind: 'calories' }, cb); t('only one open challenge per pair', r.s === 409);
r = await POST('/challenge-respond', { id: chId, accept: true }, ca); t('the inviter cannot accept', r.s === 404);
r = await call('/challenge-respond?today=' + TODAY, 'POST', { id: chId, accept: true }, cb); t('B accepts → starts today', r.j.status === 'active');
await P([
  { type: 'settings', id: 'settings', updated_at: 9, payload: { goal: { targetCalories: 1800, proteinRatio: 35, carbsRatio: 35, fatsRatio: 30 } } },
  { type: 'meals', id: 'a1', updated_at: 10, payload: { id: 'a1', date: TODAY, title: 'دجاج', calories: 1700, protein: 160, carbs: 120, fats: 50 } },
], ca);
r = await GET('?today=' + TODAY, ca);
const ch = r.j.challenges[0];
t('A: in calories (1700 of 1800) and protein (160 ≥ 158) → 1 point', ch.me.points === 1 && ch.me.days[0].cal && ch.me.days[0].protein, JSON.stringify(ch.me));
t('B: 1420 is under 85% of 2380 → no point', ch.other.points === 0 && ch.other.days[0].logged && !ch.other.days[0].cal, JSON.stringify(ch.other));
t('challenge view never carries B\'s calories', !('kcal' in ch.other.days[0]));
r = await GET('?today=2026-12-20', cb); t('after 7 days the challenge ends', r.j.challenges[0].status === 'ended' && r.j.challenges[0].end_day === '2026-12-18');

// stop sharing
r = await POST('/remove', { id: fid }, cc); t('a stranger cannot end it', r.s === 404);
r = await POST('/remove', { id: fid }, cb); t('B stops sharing', r.s === 200);
r = await GET('/view?id=' + fid, ca); t('A can no longer see B', r.s === 404);
r = await POST('/request', { handle: 'khaled.s' }, ca); t('A may ask again (B decides again)', r.j.status === 'pending' && r.j.id === fid);
r = await POST('/remove', { id: fid }, ca); t('A cancels the request', r.s === 200);

r = await POST('/device', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', nudges: true }, ca); t('device link saved', r.s === 200);
r = await POST('/device', { endpoint: 'http://evil/x' }, ca); t('bad endpoint refused', r.s === 400);
t('rows stay in D1 (soft states only)', DB.raw.prepare("select count(*) n from follows").get().n === 2);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
