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
  const people = [{ handle: 'alawee', name: 'علي', av: 1 }, { handle: 'ali_k', name: 'Ali K', av: 0 }, { handle: 'sami99', name: 'سامي', av: 0 }];
  const img = photos.alawee;
  const week = (end) => Array.from({ length: 7 }, (_, i) => { const d = shift(end, i - 6); const k = [1500, 1900, 0, 1650, 1720, 1000, 0][i]; return { date: d, kcal: k, meals: k ? 3 : 0, target: 1700, p: 90, c: 170, f: 60, tp: 128, tc: 170, tf: 57, burn: 0 }; });
  const wait = (v) => new Promise((r) => setTimeout(() => r(JSON.parse(JSON.stringify(v))), 250));
  const demo = async function (path, body) {
    const p = path.split('?')[0], q = new URLSearchParams(path.split('?')[1] || '');
    if (p === '') return wait({ profile: S.profile, following: S.following, followers: S.followers, requests: S.requests, challenges: S.challenges, today, prefs: S.prefs });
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
    if (p === '/prefs') { S.prefs.nudges = !!body.nudges; return wait({ ok: true, nudges: S.prefs.nudges }); }
    return { error: 'not_found' };
  };
  demo.avatar = (h) => photos[h] || '/missing.png';
  window.Su3rahFriendsDemo = demo;
  try { state.userName = 'عبدالله'; state.hasSavedName = true; } catch (_) {}
  const go = () => { try { if (!window.Su3rahFriends._state().me) window.Su3rahFriends._auth({ sub: 'demo' }); } catch (_) {} };
  setInterval(go, 1000);
})();
// Preview: show the friends pages above the first-run screens, and open them at once.
(function () {
  const st = document.createElement('style'); st.textContent = '#onb{display:none!important}body.onb-open{overflow:auto!important}#demo-err{position:fixed;left:4px;bottom:4px;z-index:99999;max-width:60%;font:10px monospace;color:#f88;background:#000c;white-space:pre-wrap;pointer-events:none}';
  document.head.appendChild(st);
  setTimeout(() => { try { window.Su3rahFriends.open(); } catch (_) {} }, 2500);
})();
