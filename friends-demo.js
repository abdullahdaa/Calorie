(function(){const errs=(window.__demoErr||[]);const show=()=>{let d=document.getElementById('demo-err');if(!d){d=document.createElement('div');d.id='demo-err';(document.body||document.documentElement).appendChild(d);}d.textContent=errs.slice(-6).join('\n');};setTimeout(show,3000);window.addEventListener('error',(e)=>{errs.push('ERR '+(e.message||'')+' @'+(e.filename||'').split('/').pop()+':'+(e.lineno||''));show();});window.addEventListener('unhandledrejection',(e)=>{errs.push('REJ '+String(e.reason&&e.reason.message||e.reason));show();});})();
/* PREVIEW ONLY — test data for the friends screens (never on main). Simulates the /api/friends answers in memory,
 * shaped like Teach's real account: @abdullah follows علي (@alawee), علي follows back, and an older «both» challenge runs. */
(function () {
  const today = new Date().toLocaleDateString('en-CA');
  const shift = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('en-CA'); };
  const setup = /[?&]setup=1/.test(location.search);
  const photos = {};
  const S = {
    profile: setup ? null : { handle: 'abdullah', name: 'عبدالله', searchable: true, av: 0 }, prefs: { nudges: true, device: false },
    following: [{ id: 'f1', handle: 'alawee', name: 'علي', av: 1, status: 'active', share: { meals: true, macros: true, exercise: true, photos: true }, today: { kcal: 0, target: 1700, meals: 0 } },
                { id: 'f2', handle: 'sami99', name: 'سامي', av: 0, status: 'pending', share: null }],
    followers: [{ id: 'f3', handle: 'alawee', name: 'علي', av: 1, share: { meals: true, macros: true, exercise: true, photos: true } },
                { id: 'f4', handle: 'mona.k', name: 'منى', av: 0, share: { meals: false, macros: false, exercise: true, photos: false } }],
    requests: [{ id: 'r1', handle: 'hamza.a', name: 'حمزة', av: 0, at: Date.now() }],
    challenges: [],
  };
  photos.alawee = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#5E7F6B"/><circle cx="40" cy="32" r="14" fill="#E9E1D3"/><rect x="18" y="50" width="44" height="30" rx="16" fill="#E9E1D3"/></svg>');
  // The old challenge with علي: «السعرات والبروتين معاً», started 2 days ago; nobody passed (protein short).
  const D = [shift(today, -2), shift(today, -1), today];
  const oldDays = { me: [{ date: D[0], logged: true, point: false, cal: true, protein: false }, { date: D[1], logged: true, point: false, cal: true, protein: false }, { date: D[2], logged: false, point: false }],
                    other: [{ date: D[0], logged: true, point: false, cal: false, protein: false }, { date: D[1], logged: false, point: false }, { date: D[2], logged: false, point: false }] };
  // The same days scored by «all» (what the server returns after the switch; goals 2250 vs 1700 → strict).
  const allDays = { me: [{ date: D[0], logged: true, point: true, closed: false, close: 84, exact: 86, parts: { cal: 100, p: 71, c: 92, f: 74 } }, { date: D[1], logged: true, point: true, closed: false, close: 79, exact: 81, parts: { cal: 100, p: 64, c: 81, f: 70 } }, { date: D[2], logged: false, point: false, close: 0, exact: 0, parts: null }],
                    other: [{ date: D[0], logged: true, point: false, closed: false, close: 61, exact: 63, parts: { cal: 72, p: 48, c: 60, f: 66 } }, { date: D[1], logged: false, point: false, close: 0, exact: 0, parts: null }, { date: D[2], logged: false, point: false, close: 0, exact: 0, parts: null }] };
  S.challenges.push({ id: 'c1', kind: 'both', status: 'active', fair: 'strict', start_day: D[0], days: 7, end_day: shift(D[0], 6), incoming: false, them: { handle: 'alawee', name: 'علي', av: 1 },
    me: { points: 0, days: oldDays.me }, other: { points: 0, days: oldDays.other } });
  S.challenges.push({ id: 'c2', kind: 'all', status: 'pending', fair: 'unfair', incoming: true, them: { handle: 'mona.k', name: 'منى', av: 0 } });
  const pic = (c, t) => 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="${c}"/><circle cx="300" cy="360" r="150" fill="#E9E1D3" opacity=".85"/><text x="300" y="640" font-size="44" text-anchor="middle" fill="#fff" font-family="sans-serif">${t}</text></svg>`);
  const r1 = (v) => Math.round(v * 10) / 10;
  const calc = (r) => { if (!r || !r.items || !r.items.length) return null; const items = r.items.map((it) => ({ name: it.name_ar || it.name, grams: +it.grams, unit: it.unit || 'g', per100: it.per100, source: it.source, kcal: Math.round(it.per100.kcal * it.grams / 100) }));
    const T = items.reduce((a, it) => { const k = it.grams / 100; a.kcal += it.per100.kcal * k; a.p += it.per100.p * k; a.c += it.per100.c * k; a.f += it.per100.f * k; a.g += it.grams; return a; }, { kcal: 0, p: 0, c: 0, f: 0, g: 0 });
    const w = +r.cookedWeight || T.g, n = Math.max(1, Math.round(+r.servings) || 1), per = (d) => ({ kcal: Math.round(T.kcal / d), p: r1(T.p / d), c: r1(T.c / d), f: r1(T.f / d) });
    return { title: r.name, items, cookedWeight: Math.round(w), servings: n, steps: r.steps || '', total: per(1), perServing: per(n), per100: per(w / 100), servingGrams: Math.round(w / n), trusted: !!r.trusted }; };
  const light = (r) => ({ id: r.id, title: r.title, audience: r.audience, at: r.at, photo: r.photo, author: r.author, mine: !!r.mine, hidden: r.mine ? false : undefined, servings: r.servings, perServing: r.perServing, servingGrams: r.servingGrams, count: r.items.length });
  const storyGroups = (L) => { const by = {}; L.forEach((s) => { (by[s.o.handle] = by[s.o.handle] || { ...s.o, items: [] }).items.push(s); }); return Object.values(by).map((g) => ({ ...g, unseen: g.items.some((x) => !x.seen) })); };
  const T0 = Date.now();
  photos['story:s2'] = pic('#C9744A', 'فطور علي');
  S.mine = [];
  S.fstories = [{ o: { handle: 'alawee', name: 'علي', av: 1 }, id: 's1', text: 'قفّلت بروتيني اليوم 💪', bg: 'mint', photo: false, at: T0 - 3 * 36e5, expires: T0 + 21 * 36e5, audience: 'friends', seen: false },
                { o: { handle: 'alawee', name: 'علي', av: 1 }, id: 's2', text: 'فطور اليوم: فول وبيض', bg: '', photo: true, at: T0 - 50 * 60000, expires: T0 + 23 * 36e5, audience: 'public', seen: false },
                { o: { handle: 'mona.k', name: 'منى', av: 0 }, id: 's3', text: 'مشيت 8 كيلو اليوم', bg: 'sky', photo: false, at: T0 - 5 * 36e5, expires: T0 + 19 * 36e5, audience: 'friends', seen: true }];
  S.pstories = [{ o: { handle: 'chef.rana', name: 'رنا', av: 0 }, id: 's4', text: 'سلطة فتوش بـ 180 سعرة', bg: 'rose', photo: false, at: T0 - 2 * 36e5, expires: T0 + 22 * 36e5, audience: 'public', seen: false }];
  S.muted = [];
  const ING = (name, grams, kcal, p, c, f) => ({ name_ar: name, grams, per100: { kcal, p, c, f }, source: 'usda' });
  S.recipes = [
    { id: 'rp1', ...calc({ name: 'كبسة دجاج خفيفة', cookedWeight: 2200, servings: 6, steps: 'اقلي البصل بملعقة زيت، أضيفي الدجاج والبهارات.\nأضيفي الرز والماء واتركيه 25 دقيقة.', items: [ING('رز بسمتي نيء', 500, 360, 7, 79, 1), ING('صدر دجاج', 900, 120, 22.5, 0, 2.6), ING('زيت زيتون', 15, 884, 0, 0, 100), ING('بصل', 150, 40, 1.1, 9.3, 0.1)] }),
      audience: 'friends', at: T0 - 6 * 36e5, photo: true, mine: false, author: { handle: 'alawee', name: 'علي', av: 1 } },
    { id: 'rp2', ...calc({ name: 'فتوش', cookedWeight: 600, servings: 3, steps: '', items: [ING('خس', 200, 15, 1.4, 2.9, 0.2), ING('بندورة', 200, 18, 0.9, 3.9, 0.2), ING('خبز محمص', 60, 410, 11, 78, 5), ING('زيت زيتون', 20, 884, 0, 0, 100)] }),
      audience: 'public', at: T0 - 30 * 36e5, photo: false, mine: false, author: { handle: 'chef.rana', name: 'رنا', av: 0 } },
  ];
  photos['recipe:rp1'] = pic('#8A5A2B', 'كبسة');
  const gd = (pts, close, logged) => D.map((d, i) => ({ date: d, logged: logged[i], point: pts[i], closed: false, close: close[i], exact: close[i] + 1, parts: null }));
  S.groups = [
    { id: 'g1', group: true, kind: 'all', status: 'active', start_day: D[0], end_day: shift(D[0], 6), days: 7, fair: 'strict', owner: { handle: 'abdullah', name: 'عبدالله' }, mine: true, my_status: 'joined', can_join: false, join_by: shift(D[0], 2),
      members: [{ handle: 'abdullah', name: 'عبدالله', av: 0, me: true, status: 'joined', points: 1, days: gd([true, false, false], [84, 70, 40], [true, true, true]) },
                { handle: 'alawee', name: 'علي', av: 1, status: 'joined', points: 1, days: gd([false, true, false], [61, 88, 55], [true, true, true]) },
                { handle: 'mona.k', name: 'منى', av: 0, status: 'joined', points: 0, days: gd([false, false, false], [50, 0, 0], [true, false, false]) },
                { handle: 'sami99', name: 'سامي', av: 0, status: 'invited', points: 0, days: [] }] },
    { id: 'g2', group: true, kind: 'all', status: 'active', start_day: D[1], end_day: shift(D[1], 6), days: 7, fair: 'ok', owner: { handle: 'hamza.a', name: 'حمزة' }, mine: false, my_status: 'invited', can_join: true, join_by: shift(D[1], 2),
      members: [{ handle: 'hamza.a', name: 'حمزة', av: 0, status: 'joined', points: 1, days: [] }, { handle: 'alawee', name: 'علي', av: 1, status: 'joined', points: 0, days: [] }, { handle: 'abdullah', name: 'عبدالله', av: 0, me: true, status: 'invited', points: 0, days: [] }] },
  ];
  const people = [{ handle: 'alawee', name: 'علي', av: 1 }, { handle: 'ali_k', name: 'Ali K', av: 0 }, { handle: 'sami99', name: 'سامي', av: 0 }];
  const img = photos.alawee;
  const week = (end) => Array.from({ length: 7 }, (_, i) => { const d = shift(end, i - 6); const k = [1500, 1900, 0, 1650, 1720, 1000, 0][i]; return { date: d, kcal: k, meals: k ? 3 : 0, target: 1700, p: 90, c: 170, f: 60, tp: 128, tc: 170, tf: 57, burn: 0 }; });
  const wait = (v) => new Promise((r) => setTimeout(() => r(JSON.parse(JSON.stringify(v))), 250));
  const demo = async function (path, body) {
    const p = path.split('?')[0], q = new URLSearchParams(path.split('?')[1] || '');
    if (p === '') return wait({ profile: S.profile, following: S.following, followers: S.followers, requests: S.requests, challenges: S.challenges, today, prefs: S.prefs, groups: S.groups, stories: { mine: S.mine.filter((x) => !x.del), friends: storyGroups(S.fstories) } });
    if (p === '/group') { if (!body.confirm_unfair && body.handles.includes('mona.k')) return { error: 'unfair_goals' }; S.groups.unshift({ id: 'g' + Date.now(), group: true, kind: 'all', status: 'pending', start_day: '', end_day: '', days: 7, fair: 'ok', owner: { handle: 'abdullah', name: 'عبدالله' }, mine: true, my_status: 'owner', can_join: false,
      members: [{ handle: 'abdullah', name: 'عبدالله', av: 0, me: true, status: 'owner', points: 0, days: [] }].concat(body.handles.map((h) => ({ handle: h, name: (people.find((x) => x.handle === h) || S.followers.find((x) => x.handle === h) || { name: h }).name, av: 0, status: 'invited', points: 0, days: [] }))) }); return wait({ ok: true }); }
    if (p === '/group-respond') { const g = S.groups.find((x) => x.id === body.id); if (body.accept) { g.my_status = 'joined'; g.can_join = false; g.members.find((m) => m.me).status = 'joined'; } else S.groups = S.groups.filter((x) => x.id !== body.id); return wait({ ok: true }); }
    if (p === '/group-leave') { S.groups = S.groups.filter((x) => x.id !== body.id); return wait({ ok: true }); }
    if (p === '/story') { if (!body.text && !body.photo) return { error: 'story_empty' }; const id = 'sm' + Date.now(); if (body.photo) photos['story:' + id] = body.photo; S.mine.push({ id, text: body.text || '', bg: body.bg, photo: !!body.photo, at: Date.now(), expires: Date.now() + 864e5, audience: body.audience, views: 0, hidden: false }); return wait({ ok: true, id }); }
    if (p === '/story-seen') return wait({ ok: true });
    if (p === '/story-delete') { S.mine = S.mine.filter((x) => x.id !== body.id); return wait({ ok: true }); }
    if (p === '/story-viewers') return wait({ total: 3, viewers: [{ handle: 'alawee', name: 'علي', av: 1, at: Date.now() - 20 * 60000 }, { handle: 'mona.k', name: 'منى', av: 0, at: Date.now() - 95 * 60000 }], others: 1 });
    if (p === '/stories-public') return wait({ stories: storyGroups(S.pstories) });
    if (p === '/recipes') { const sc = q.get('scope'); const all = S.recipes.filter((r) => !r.del); const L = sc === 'mine' ? all.filter((r) => r.mine) : sc === 'public' ? all.filter((r) => r.audience === 'public' && !r.mine) : sc === 'person' ? all.filter((r) => r.author.handle === q.get('h')) : all.filter((r) => r.mine || r.author.handle === 'alawee'); return wait({ recipes: L.map(light), more: 0 }); }
    if (p === '/recipe' && !body) { const r = S.recipes.find((x) => x.id === q.get('id') && !x.del); return r ? wait({ recipe: r }) : { error: 'not_found' }; }
    if (p === '/recipe') { const d = calc(body.recipe); if (!d) return { error: 'recipe_invalid' }; if (body.id) { const r = S.recipes.find((x) => x.id === body.id); Object.assign(r, d, { audience: body.audience }); if (body.photo) { photos['recipe:' + r.id] = body.photo; r.photo = true; } else if (body.photo === '') r.photo = false; return wait({ ok: true, id: r.id }); }
      const id = 'rp' + Date.now(); if (body.photo) photos['recipe:' + id] = body.photo; S.recipes.unshift({ id, ...d, audience: body.audience, at: Date.now(), photo: !!body.photo, mine: true, author: { handle: 'abdullah', name: 'عبدالله', av: 0 } }); return wait({ ok: true, id }); }
    if (p === '/recipe-delete') { S.recipes.find((x) => x.id === body.id).del = true; return wait({ ok: true }); }
    if (p === '/report') return wait({ ok: true });
    if (p === '/mute') { if (body.on === false) S.muted = S.muted.filter((x) => x.handle !== body.handle); else S.muted.push({ handle: body.handle, name: body.handle, av: 0 }); return wait({ ok: true }); }
    if (p === '/mutes') return wait({ muted: S.muted });
    if (p === '/profile') { if (body.handle === 'taken') return { error: 'handle_taken' }; const cur = S.profile || {}; S.profile = { handle: body.handle || cur.handle, name: body.name || cur.name || body.handle, searchable: body.searchable === undefined ? cur.searchable !== false : !!body.searchable, av: cur.av || 0 }; return wait({ ok: true, profile: S.profile }); }
    if (p === '/avatar') { if (body.data) { photos[S.profile.handle] = body.data; S.profile.av = Date.now(); } else { delete photos[S.profile.handle]; S.profile.av = 0; } return wait({ ok: true, av: S.profile.av }); }
    if (p === '/search') { const t = q.get('q').replace(/^@/, '').toLowerCase(); return wait({ results: people.filter((x) => x.handle.startsWith(t) || x.name.toLowerCase().includes(t)).map((x) => ({ ...x, state: x.handle === 'alawee' ? 'active' : x.handle === 'sami99' ? 'pending' : 'none' })) }); }
    if (p === '/request') { S.following.push({ id: 'f' + Date.now(), handle: body.handle, name: (S.followers.find((x) => x.handle === body.handle) || {}).name || body.handle, av: 0, status: 'pending', share: null }); return wait({ ok: true, status: 'pending' }); }
    if (p === '/respond') { const r = S.requests.find((x) => x.id === body.id); S.requests = S.requests.filter((x) => x.id !== body.id); if (body.accept && r) S.followers.push({ id: r.id, handle: r.handle, name: r.name, av: 0, share: body.share }); return wait({ ok: true, status: body.accept ? 'active' : 'declined', follow_back: body.follow_back ? 'pending' : null }); }
    if (p === '/share') { const f = S.followers.find((x) => x.id === body.id); if (f) f.share = body.share; return wait({ ok: true }); }
    if (p === '/remove') { S.following = S.following.filter((x) => x.id !== body.id); S.followers = S.followers.filter((x) => x.id !== body.id); return wait({ ok: true }); }
    if (p === '/view') {
      const d = q.get('date') || today; const e = q.get('end') && d <= q.get('end') ? q.get('end') : d; const w = week(e); const di = Math.max(0, w.findIndex((x) => x.date === d));
      return wait({ friend: { id: q.get('id'), handle: 'alawee', name: 'علي', av: 1 }, share: { meals: true, macros: true, exercise: true, photos: true }, date: d, end: e, week: w,
        day: { ...w[di], meals: w[di].kcal ? [
          { title: 'فول وبيض', time: '08:10', calories: 520, protein: 30, carbs: 45, fats: 22, items: [{ name: 'فول مدمس', grams: 200 }, { name: 'بيض مسلوق', grams: 100 }], photos: ['ph_demo000001'] },
          { title: 'كبسة دجاج', time: '14:00', calories: 900, protein: 60, carbs: 100, fats: 25 }] : [],
          exercises: [] } });
    }
    if (p === '/photo') return wait({ data: img });
    if (p === '/challenge') { if (!body.confirm_unfair && body.handle === 'mona.k') return { error: 'unfair_goals', fair: 'unfair' }; return wait({ ok: true, id: 'c9', status: 'pending', fair: 'ok' }); }
    if (p === '/challenge-kind') { const c = S.challenges.find((x) => x.id === body.id); c.kind = 'all'; c.me = { points: 2, days: allDays.me }; c.other = { points: 0, days: allDays.other }; return wait({ ok: true, kind: 'all' }); }
    if (p === '/challenge-respond' || p === '/challenge-end') { S.challenges = S.challenges.filter((c) => c.id !== body.id); return wait({ ok: true }); }
    if (p === '/device') return wait({ ok: true });
    if (p === '/prefs') { if (body.nudges !== undefined) S.prefs.nudges = !!body.nudges; if (body.captain !== undefined) S.prefs.captain = !!body.captain; return wait({ ok: true, nudges: S.prefs.nudges, captain: S.prefs.captain !== false }); }
    return { error: 'not_found' };
  };
  demo.avatar = (h) => photos[h] || '/missing.png';
  demo.photo = (kind, id) => photos[kind + ':' + id] || pic(kind === 'story' ? '#C9744A' : '#5E7F6B', kind === 'story' ? 'صورة القصة' : 'صورة الوصفة');
  window.Su3rahFriendsDemo = demo;
  try { state.userName = 'عبدالله'; state.hasSavedName = true; } catch (_) {}
  setTimeout(() => { try { if (!(state.x.recipes || []).length) state.x.recipes = [{ id: 'recipe_demo1', name: 'شوربة عدس', items: [{ name_ar: 'عدس أحمر نيء', name_en: 'lentils', grams: 250, state: 'raw', per100: { kcal: 358, p: 24.6, c: 63, f: 2.2 }, source: 'usda', sourceName: 'USDA' }, { name_ar: 'بصل', grams: 100, state: 'raw', per100: { kcal: 40, p: 1.1, c: 9.3, f: 0.1 }, source: 'usda', sourceName: 'USDA' }, { name_ar: 'زيت زيتون', grams: 10, state: 'n/a', per100: { kcal: 884, p: 0, c: 0, f: 100 }, source: 'usda', sourceName: 'USDA' }], cookedWeight: 1500, per100: { kcal: 65, p: 4.2, c: 11.1, f: 1 }, trusted: true, at: Date.now() }]; } catch (_) {} }, 2000);
  const go = () => { try { if (!window.Su3rahFriends._state().me) window.Su3rahFriends._auth({ sub: 'demo' }); } catch (_) {} };
  setInterval(go, 1000);
})();
// Preview: show the friends pages above the first-run screens, and open them at once.
(function () {
  const st = document.createElement('style'); st.textContent = '#onb{display:none!important}body.onb-open{overflow:auto!important}#demo-err{position:fixed;left:4px;bottom:4px;z-index:99999;max-width:60%;font:10px monospace;color:#f88;background:#000c;white-space:pre-wrap;pointer-events:none}';
  document.head.appendChild(st);
  setTimeout(() => { try { window.Su3rahFriends.open(); } catch (_) {} }, 2500);
})();
