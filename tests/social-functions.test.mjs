// v17.8 group challenges, stories, recipe posts, reports and mutes: node tests/social-functions.test.mjs   (D1 emulated with node:sqlite)
import { makeD1 } from './d1-shim.mjs';
const R = new URL('../functions/', import.meta.url).pathname;
const A = await import(R + '_lib/auth.js');
const L = await import(R + '_lib/friends.js');
const S = await import(R + '_lib/social.js');
const sync = await import(R + 'api/sync/push.js');
const F = await import(R + 'api/friends/[[path]].js');
const SECRET = 'z'.repeat(40);
const env = { SESSION_SECRET: SECRET, DB: makeD1() };
let pass = 0, fail = 0; const t = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  — ' + x : '')); };
const cookieFor = async (sub, name) => 'su3rah_session=' + (await A.signSession({ sub, name, email: sub + '@x' }, SECRET)).value;
const req = (url, method, body, cookie) => new Request('http://x' + url, { method, headers: { ...(cookie ? { cookie } : {}), 'content-type': 'application/json' }, body: body == null ? undefined : JSON.stringify(body) });
const raw = (path, method, body, c) => F.onRequest({ request: req('/api/friends' + path, method, body, c), env });
const call = async (path, method, body, c) => { const r = await raw(path, method, body, c); let j = null; try { j = await r.clone().json(); } catch (_) {} return { s: r.status, j, r }; };
const GET = (p, c) => call(p, 'GET', null, c), POST = (p, b, c) => call(p, 'POST', b, c);
const PUSH = (records, c) => sync.onRequestPost({ request: req('/api/sync/push', 'POST', { records }, c), env });
const goal = (cal, u = 1) => ({ type: 'settings', id: 'settings', updated_at: u, payload: { goal: { targetCalories: cal, proteinRatio: 30, carbsRatio: 40, fatsRatio: 30 } } });
const meal = (id, date, kcal, p, c, f) => ({ type: 'meals', id, updated_at: 2, payload: { id, date, title: 'وجبة ' + id, calories: kcal, protein: p, carbs: c, fats: f, breakdown: [{ name_ar: 'رز', grams: 200, unit: 'g', kcal: 260, p: 5, c: 56, f: 1 }] } });
const IMG = 'data:image/jpeg;base64,' + 'A'.repeat(400);
const noSubs = (j, n) => { const s = JSON.stringify(j); t(n + ': no account ids or e-mail', !/sub-[A-Z]|@x"/.test(s)); };

// ---------- unit: groupDay ----------
const d = (o) => ({ logged: true, closed: false, close: 0, exact: 0, ...o });
let g = L.groupDay([d({ closed: true, exact: 90 }), d({ closed: true, exact: 80 }), d({ close: 95 })], false, false);
t('group: everyone who closed gets the point', g[0] && g[1] && !g[2]);
g = L.groupDay([d({ closed: true, exact: 90 }), d({ closed: true, exact: 89 }), d({ closed: true, exact: 80 })], false, true);
t('group strict: the most precise closers (within 2) only', g[0] && g[1] && !g[2]);
g = L.groupDay([d({ close: 70, exact: 60 }), d({ close: 85, exact: 50 }), { logged: false }], false, false);
t('group, nobody closed: the closest one', !g[0] && g[1] && !g[2]);
g = L.groupDay([d({ close: 70, exact: 60 }), d({ close: 85, exact: 50 })], true, false);
t('group, today and nobody closed: no point yet', !g[0] && !g[1]);
g = L.groupDay([d({ close: 80, exact: 60 }), d({ close: 80, exact: 70 }), d({ close: 50 })], false, false);
t('group tie on closeness → precise closeness breaks it', !g[0] && g[1] && !g[2]);
g = L.groupDay([d({ close: 80, exact: 60 }), d({ close: 80, exact: 60 })], false, false);
t('group full tie → nobody', !g[0] && !g[1]);
t('groupFairness: widest gap', L.groupFairness([{ cal: 2000 }, { cal: 1800 }, { cal: 1450 }]) === 'strict' && L.groupFairness([{ cal: 2250 }, { cal: 1000 }, { cal: 1800 }]) === 'unfair' && L.groupFairness([{ cal: 2000 }, { cal: 1900 }]) === 'ok');

// ---------- unit: cleanRecipe ----------
const rec = S.cleanRecipe({ name: 'كبة <b>لبنية</b>', cookedWeight: 1000, servings: 4, steps: 'اسلق ثم اخلط', items: [
  { name_ar: 'برغل', grams: 200, per100: { kcal: 342, p: 12.3, c: 75.9, f: 1.3 }, source: 'usda' },
  { name_ar: 'لحم', grams: 300, per100: { kcal: 250, p: 26, c: 0, f: 15 }, source: 'usda' },
  { name_ar: 'لبن', grams: 500, per100: { kcal: 61, p: 3.5, c: 4.7, f: 3.3 } }, { name_ar: '', grams: 5 }, { name_ar: 'x', grams: -3 }] });
t('recipe: totals added up on the server', rec && rec.total.kcal === Math.round(684 + 750 + 305), JSON.stringify(rec && rec.total));
t('recipe: per serving = total / 4', rec.perServing.kcal === Math.round(rec.total.kcal / 4) && rec.servingGrams === 250);
t('recipe: per 100 g of cooked weight', rec.per100.kcal === Math.round(rec.total.kcal / 10));
t('recipe: bad rows dropped, html stripped', rec.items.length === 3 && !/[<>]/.test(rec.title));
t('recipe: no name → refused', S.cleanRecipe({ items: rec.items }) === null);
t('recipe: absurd values clamped', S.cleanRecipe({ name: 'x', items: [{ name_ar: 'y', grams: 100, per100: { kcal: 99999, p: 500 } }] }).total.kcal === 900);

// ---------- people ----------
const ck = {}; const subs = { A: 'Abood', B: 'Ali', C: 'Omar', D: 'Mona', E: 'Stranger' };
for (const [k, n] of Object.entries(subs)) { ck[k] = await cookieFor('sub-' + k, n); await POST('/profile', { handle: n.toLowerCase() }, ck[k]); }
const follow = async (viewer, ownerHandle, owner) => { const r = await POST('/request', { handle: ownerHandle }, ck[viewer]); await POST('/respond', { id: r.j.id, accept: true }, ck[owner]); };
await follow('B', 'abood', 'A'); await follow('C', 'abood', 'A'); await follow('A', 'mona', 'D');   // B, C follow A; A follows D
await PUSH([goal(2200)], ck.A); await PUSH([goal(2000)], ck.B); await PUSH([goal(1900)], ck.C); await PUSH([goal(1000)], ck.D); await PUSH([goal(2000)], ck.E);

// ---------- group challenges ----------
const D1 = '2026-12-14', D2 = '2026-12-15', D3 = '2026-12-16', D4 = '2026-12-17';
let r = await call('/group?today=' + D1, 'POST', { handles: ['ali'] }, ck.A);
t('group needs at least 2 friends', r.s === 400 && r.j.error === 'group_too_small');
r = await call('/group?today=' + D1, 'POST', { handles: ['ali', 'stranger'] }, ck.A);
t('every invitee must be connected to you', r.s === 403 && r.j.error === 'not_friends' && r.j.handle === 'stranger');
r = await call('/group?today=' + D1, 'POST', { handles: ['ali', 'omar', 'mona'] }, ck.A);
t('a 1000+ kcal gap asks first', r.s === 409 && r.j.error === 'unfair_goals');
r = await call('/group?today=' + D1, 'POST', { handles: ['ali', 'omar', 'ali', '@Omar'] }, ck.A);
t('group sent (duplicates merged)', r.s === 200 && r.j.invited === 2 && r.j.fair === 'ok', JSON.stringify(r.j));
const gid = r.j.id;
r = await GET('?today=' + D1, ck.B);
let gv = r.j.groups && r.j.groups[0];
t('invitee sees the invite with everyone in it', gv && gv.id === gid && gv.my_status === 'invited' && gv.can_join && gv.members.length === 3 && gv.owner.handle === 'abood', JSON.stringify(gv));
noSubs(r.j, 'overview with a group');
r = await call('/group-respond?today=' + D2, 'POST', { id: gid, accept: true }, ck.B);
t('first join starts the week that day', r.s === 200 && r.j.start_day === D2);
const TA = L.targetsFor({ cal: 2200, pr: 30, cr: 40, fr: 30 }), TB = L.targetsFor({ cal: 2000, pr: 30, cr: 40, fr: 30 }), TC = L.targetsFor({ cal: 1900, pr: 30, cr: 40, fr: 30 });
// day 1 (D2): A closes everything; B close but not closed. Day 2 (D3): nobody closes, C nearest (C joins on D4, still within 3 days)
await PUSH([meal('a1', D2, TA.cal, TA.p, TA.c, TA.f), meal('a2', D3, TA.cal * 0.6, TA.p * 0.5, TA.c * 0.6, TA.f * 0.6)], ck.A);
await PUSH([meal('b1', D2, TB.cal * 0.95, TB.p * 0.7, TB.c, TB.f), meal('b2', D3, TB.cal * 0.8, TB.p * 0.7, TB.c * 0.8, TB.f * 0.8)], ck.B);
await PUSH([meal('c2', D3, TC.cal * 0.9, TC.p * 0.85, TC.c * 0.9, TC.f * 0.9)], ck.C);
r = await call('/group-respond?today=' + D4, 'POST', { id: gid, accept: true }, ck.C);
t('a friend can still join on day 3', r.s === 200 && r.j.status === 'joined');
r = await GET('?today=' + D4, ck.A);
gv = r.j.groups.find((x) => x.id === gid);
const byH = Object.fromEntries(gv.members.map((m) => [m.handle, m]));
t('day 1: the one who closed gets the point', byH.abood.days[0].point && !byH.ali.days[0].point && !byH.omar.days[0].point, JSON.stringify(gv.members.map((m) => m.days.map((x) => [x.closed, x.close, x.point]))));
t('day 2: nobody closed → the closest one (joined late, own days still count)', byH.omar.days[1].point && !byH.abood.days[1].point && !byH.ali.days[1].point);
t('day 3 (today): no point while nobody closed', !byH.abood.days[2].point && !byH.omar.days[2].point);
t('points add up', byH.abood.points === 1 && byH.omar.points === 1 && byH.ali.points === 0);
t('only closeness, never meals', !JSON.stringify(gv).includes('وجبة') && !JSON.stringify(gv).includes('calories'));
r = await call('/group-respond?today=2026-12-18', 'POST', { id: gid, accept: true }, ck.C);
t('answering twice → not found', r.s === 404);
r = await call('/group-leave', 'POST', { id: gid }, ck.B);
t('a member can leave', r.s === 200 && r.j.status === 'left');
r = await GET('?today=' + D4, ck.B);
t('who left no longer sees it', !(r.j.groups || []).some((x) => x.id === gid));
r = await GET('?today=2026-12-25', ck.A);
gv = r.j.groups.find((x) => x.id === gid);
t('after 7 days it ends', gv && gv.status === 'ended');
// a late join after day 3
r = await call('/group?today=' + D1, 'POST', { handles: ['ali', 'omar'] }, ck.A); const gid2 = r.j.id;
await call('/group-respond?today=' + D1, 'POST', { id: gid2, accept: true }, ck.B);
r = await call('/group-respond?today=' + D4, 'POST', { id: gid2, accept: true }, ck.C);
t('joining after day 3 is closed', r.s === 409 && r.j.error === 'group_join_closed');
r = await call('/group-leave', 'POST', { id: gid2 }, ck.A);
t('the owner ends it for everyone', r.s === 200 && r.j.status === 'cancelled');
r = await GET('?today=' + D1, ck.B); t('…and it is gone for them', !(r.j.groups || []).some((x) => x.id === gid2));

// ---------- stories ----------
r = await POST('/story', { text: '' }, ck.A); t('empty story refused', r.s === 400 && r.j.error === 'story_empty');
r = await POST('/story', { photo: 'data:text/html;base64,' + 'A'.repeat(300) }, ck.A); t('non-image refused', r.s === 400 && r.j.error === 'photo_invalid');
r = await POST('/story', { text: 'فطوري اليوم <script>', bg: 'mint' }, ck.A); const s1 = r.j.id;
t('friends story posted (friends is the default audience)', r.s === 200 && r.j.audience === 'friends');
r = await POST('/story', { text: 'للجميع', photo: IMG, audience: 'public' }, ck.A); const s2 = r.j.id;
t('public story with a photo posted', r.s === 200 && r.j.audience === 'public');
r = await GET('/stories', ck.B);
const fa = r.j.friends.find((x) => x.handle === 'abood');
t('a follower sees both stories, unseen', fa && fa.items.length === 2 && fa.unseen && !fa.items[0].text.includes('<'), JSON.stringify(r.j));
r = await GET('/stories', ck.E);
t('a stranger sees none in friends', !r.j.friends.length);
r = await GET('/stories-public', ck.E);
const pe = r.j.stories.find((x) => x.handle === 'abood');
t('a stranger sees only the public one in «استكشف»', pe && pe.items.length === 1 && pe.items[0].id === s2);
r = await GET('/stories-public', ck.B);
t('people you follow are not repeated in «استكشف»', !r.j.stories.some((x) => x.handle === 'abood'));
r = await call('/story-photo?id=' + s2, 'GET', null, ck.E);
t('public photo served as an image', r.s === 200 && r.r.headers.get('content-type') === 'image/jpeg');
r = await call('/story-photo?id=' + s1, 'GET', null, ck.E); t('no photo / not allowed → 404', r.s === 404);
r = await POST('/story-seen', { id: s1 }, ck.E); t('a stranger cannot mark a friends story seen', r.s === 404);
await POST('/story-seen', { id: s1 }, ck.B); await POST('/story-seen', { id: s2 }, ck.E);
r = await GET('/stories', ck.B); t('seen is remembered', r.j.friends[0].items.find((x) => x.id === s1).seen);
r = await GET('/story-viewers?id=' + s2, ck.A);
t('viewers: a stranger only as a count', r.s === 200 && r.j.total === 1 && r.j.others === 1 && !r.j.viewers.length);
r = await GET('/story-viewers?id=' + s1, ck.A);
t('viewers: followers by name', r.j.viewers.length === 1 && r.j.viewers[0].handle === 'ali');
r = await GET('/story-viewers?id=' + s1, ck.B); t('only the author sees the viewers', r.s === 404);
r = await GET('?today=' + D1, ck.A);
t('overview carries your stories with view counts', r.j.stories && r.j.stories.mine.length === 2 && r.j.stories.mine.find((x) => x.id === s1).views === 1);
r = await POST('/story-delete', { id: s1 }, ck.B); t('only the author deletes', r.s === 404);
r = await POST('/story-delete', { id: s1 }, ck.A); t('author deletes', r.s === 200);
t('deleted story gone for followers', !((await GET('/stories', ck.B)).j.friends[0] || { items: [] }).items.some((x) => x.id === s1));
// expiry: move it back in time
await env.DB.prepare('UPDATE stories SET expires_at = ?2 WHERE id = ?1').bind(s2, Date.now() - 1000).run();
r = await GET('/stories-public', ck.E); t('after 24 h the story is gone', !r.j.stories.length);
r = await call('/story-photo?id=' + s2, 'GET', null, ck.A); t('…and its photo is not served', r.s === 404);
for (let i = 0; i < 10; i++) await POST('/story', { text: 'x' + i }, ck.C);
r = await POST('/story', { text: 'too many' }, ck.C); t('at most 10 stories a day', r.s === 429 && r.j.error === 'too_many_posts');

// ---------- recipes ----------
const kibbeh = { name: 'كبة لبنية', cookedWeight: 1000, servings: 4, steps: 'اسلق الكبة في اللبن', items: rec.items.map((x) => ({ name_ar: x.name, grams: x.grams, per100: x.per100, source: x.source })) };
r = await POST('/recipe', { recipe: { name: 'x', items: [] } }, ck.A); t('recipe without ingredients refused', r.s === 400 && r.j.error === 'recipe_invalid');
r = await POST('/recipe', { recipe: kibbeh, photo: IMG }, ck.A); const rp1 = r.j.id;
t('recipe posted to friends', r.s === 200 && r.j.audience === 'friends' && r.j.recipe.perServing.kcal === rec.perServing.kcal);
r = await POST('/recipe', { recipe: { ...kibbeh, name: 'فتة حمص', servings: 2 }, audience: 'public' }, ck.D); const rp2 = r.j.id;
r = await GET('/recipes', ck.B);
t('feed: a follower sees the friends recipe', r.j.recipes.some((x) => x.id === rp1 && x.author.handle === 'abood' && x.photo && x.perServing));
t('feed: not the public one of someone they do not follow', !r.j.recipes.some((x) => x.id === rp2));
noSubs(r.j, 'recipes feed');
r = await GET('/recipes?scope=public', ck.B); t('«استكشف» shows public recipes', r.j.recipes.some((x) => x.id === rp2) && !r.j.recipes.some((x) => x.id === rp1));
r = await GET('/recipes', ck.A); t('feed: yours and the public one of someone you follow', r.j.recipes.some((x) => x.id === rp1 && x.mine) && r.j.recipes.some((x) => x.id === rp2));
r = await GET('/recipe?id=' + rp1, ck.B);
t('full recipe: ingredients, steps, servings', r.s === 200 && r.j.recipe.items.length === 3 && r.j.recipe.steps.includes('اللبن') && r.j.recipe.servings === 4);
r = await GET('/recipe?id=' + rp1, ck.E); t('a stranger cannot open a friends recipe', r.s === 404);
r = await call('/recipe-photo?id=' + rp1, 'GET', null, ck.B); t('recipe photo for a follower', r.s === 200);
r = await GET('/recipes?scope=person&h=abood', ck.E); t('a person\'s page shows a stranger only public recipes', r.s === 200 && !r.j.recipes.length);
r = await GET('/recipes?scope=person&h=abood', ck.C); t('…and a follower all of them', r.j.recipes.length === 1);
r = await POST('/recipe', { id: rp1, recipe: { ...kibbeh, servings: 5 }, audience: 'public' }, ck.A);
t('author edits: servings + audience', r.s === 200 && r.j.recipe.servings === 5 && r.j.audience === 'public');
r = await GET('/recipe?id=' + rp1, ck.E); t('now public → a stranger can open it', r.s === 200 && r.j.recipe.photo);
r = await POST('/recipe', { id: rp1, recipe: kibbeh }, ck.B); t('someone else cannot edit it', r.s === 404);

// ---------- reports + mutes ----------
r = await POST('/report', { kind: 'recipe', id: rp1, reason: 'spam' }, ck.A); t('you cannot report your own post', r.s === 404);
r = await POST('/report', { kind: 'recipe', id: rp1, reason: 'spam' }, ck.E); t('report accepted', r.s === 200);
r = await GET('/recipes?scope=public', ck.E); t('the reporter stops seeing it at once', !r.j.recipes.some((x) => x.id === rp1));
r = await GET('/recipes?scope=public', ck.D); t('others still see it', r.j.recipes.some((x) => x.id === rp1));
await POST('/report', { kind: 'recipe', id: rp1 }, ck.B); await POST('/report', { kind: 'recipe', id: rp1 }, ck.B);
r = await GET('/recipes?scope=public', ck.D); t('2 reports (one person twice counts once) → still up', r.j.recipes.some((x) => x.id === rp1));
await POST('/report', { kind: 'recipe', id: rp1 }, ck.D);
r = await GET('/recipes?scope=public', ck.C); t('3 different people → hidden from everyone', !r.j.recipes.some((x) => x.id === rp1));
r = await GET('/recipe?id=' + rp1, ck.C); t('…even a follower', r.s === 404);
r = await GET('/recipes?scope=mine', ck.A); t('the author still sees it, marked hidden', r.j.recipes.some((x) => x.id === rp1 && x.hidden));
r = await POST('/mute', { handle: 'mona' }, ck.E); t('mute', r.s === 200 && r.j.muted);
r = await GET('/recipes?scope=public', ck.E); t('muted person\'s posts are gone', !r.j.recipes.some((x) => x.id === rp2));
r = await GET('/mutes', ck.E); t('list of muted people', r.j.muted.length === 1 && r.j.muted[0].handle === 'mona');
await POST('/mute', { handle: 'mona', on: false }, ck.E);
r = await GET('/recipes?scope=public', ck.E); t('unmute brings them back', r.j.recipes.some((x) => x.id === rp2));
r = await POST('/recipe-delete', { id: rp2 }, ck.A); t('only the author deletes a recipe', r.s === 404);
r = await POST('/recipe-delete', { id: rp2 }, ck.D); t('author deletes a recipe', r.s === 200);
const row = await env.DB.prepare('SELECT deleted, photo FROM recipe_posts WHERE id = ?1').bind(rp2).first();
t('deleted recipe: kept as deleted, photo cleared', row.deleted === 1 && row.photo === '');
r = await call('/stories', 'GET', null, ''); t('signed out → 401', r.s === 401);

// ---------- a friend's meals (view) now shows ingredient names ----------
await PUSH([meal('d1', D1, 500, 20, 60, 10)], ck.D);
r = await GET('/?today=' + D1, ck.A);
const fid = r.j.following.find((f) => f.handle === 'mona').id;
r = await GET('/view?id=' + fid + '&date=' + D1, ck.A);
t('friend view: ingredient names from name_ar', r.j.day.meals[0].items && r.j.day.meals[0].items[0].name === 'رز', JSON.stringify(r.j.day.meals[0]));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
