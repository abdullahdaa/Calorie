/* PREVIEW ONLY — test data for the friends screens (never on main). Simulates the /api/friends answers in memory. */
(function () {
  const today = new Date().toLocaleDateString('en-CA');
  const shift = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('en-CA'); };
  const S = {
    profile: null, prefs: { nudges: true, device: false },
    following: [{ id: 'f1', handle: 'khaled.s', name: 'خالد', status: 'active', share: { meals: true, macros: true, exercise: true, photos: true }, today: { kcal: 1420, target: 2380, meals: 2 } },
                { id: 'f2', handle: 'sami99', name: 'سامي', status: 'pending', share: null }],
    followers: [{ id: 'f3', handle: 'khaled.s', name: 'خالد', share: { meals: true, macros: false, exercise: true, photos: false } }],
    requests: [{ id: 'r1', handle: 'mona.k', name: 'منى', at: Date.now() }],
    challenges: [{ id: 'c1', kind: 'all', status: 'active', start_day: shift(today, -3), days: 7, end_day: shift(today, 3), incoming: false, them: { handle: 'khaled.s', name: 'خالد' },
      me: { points: 2, days: [{ point: true, logged: true }, { point: false, logged: true }, { point: true, logged: true }, { date: today, point: false, logged: true, close: 82, parts: { cal: 100, p: 88, c: 100, f: 40 } }] },
      other: { points: 1, days: [{ point: false, logged: true }, { point: true, logged: true }, { point: false, logged: true }, { date: today, point: false, logged: true, close: 74, parts: { cal: 100, p: 52, c: 70, f: 74 } }] } },
      { id: 'c2', kind: 'protein', status: 'pending', incoming: true, them: { handle: 'mona.k', name: 'منى' } }],
  };
  const people = [{ handle: 'khaled.s', name: 'خالد' }, { handle: 'khalid_r', name: 'Khalid R' }, { handle: 'sami99', name: 'سامي' }];
  const img = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#D4945F"/><circle cx="40" cy="40" r="22" fill="#FBE9D3"/></svg>');
  const week = (end) => Array.from({ length: 7 }, (_, i) => { const d = shift(end, i - 6); const k = [1800, 2600, 0, 2100, 1950, 2300, 1420][i]; return { date: d, kcal: k, meals: k ? 3 : 0, target: 2200, p: 120, c: 200, f: 60, tp: 165, tc: 220, tf: 73, burn: i === 6 ? 180 : 0 }; });
  const wait = (v) => new Promise((r) => setTimeout(() => r(JSON.parse(JSON.stringify(v))), 250));
  window.Su3rahFriendsDemo = async function (path, body) {
    const p = path.split('?')[0], q = new URLSearchParams(path.split('?')[1] || '');
    if (p === '') return wait({ profile: S.profile, following: S.following, followers: S.followers, requests: S.requests, challenges: S.challenges, today, prefs: S.prefs });
    if (p === '/profile') { if (body.handle === 'taken') return { error: 'handle_taken' }; S.profile = { handle: body.handle, name: body.name || body.handle, searchable: !!body.searchable }; return wait({ ok: true, profile: S.profile }); }
    if (p === '/search') { const t = q.get('q').replace(/^@/, '').toLowerCase(); return wait({ results: people.filter((x) => x.handle.startsWith(t) || x.name.toLowerCase().includes(t)).map((x) => ({ ...x, state: x.handle === 'khaled.s' ? 'active' : x.handle === 'sami99' ? 'pending' : 'none' })) }); }
    if (p === '/request') { S.following.push({ id: 'f' + Date.now(), handle: body.handle, name: body.handle, status: 'pending', share: null }); return wait({ ok: true, status: 'pending' }); }
    if (p === '/respond') { const r = S.requests.find((x) => x.id === body.id); S.requests = S.requests.filter((x) => x.id !== body.id); if (body.accept && r) S.followers.push({ id: r.id, handle: r.handle, name: r.name, share: body.share }); return wait({ ok: true, status: body.accept ? 'active' : 'declined', follow_back: body.follow_back ? 'pending' : null }); }
    if (p === '/share') { const f = S.followers.find((x) => x.id === body.id); if (f) f.share = body.share; return wait({ ok: true }); }
    if (p === '/remove') { S.following = S.following.filter((x) => x.id !== body.id); S.followers = S.followers.filter((x) => x.id !== body.id); return wait({ ok: true }); }
    if (p === '/view') {
      const d = q.get('date') || today; const e = q.get('end') && d <= q.get('end') ? q.get('end') : d; const w = week(e); const di = Math.max(0, w.findIndex((x) => x.date === d));
      return wait({ friend: { id: q.get('id'), handle: 'khaled.s', name: 'خالد' }, share: { meals: true, macros: true, exercise: true, photos: true }, date: d, end: e, week: w,
        day: { ...w[di], meals: [
          { title: 'فول وبيض', time: '08:10', calories: 520, protein: 30, carbs: 45, fats: 22, items: [{ name: 'فول مدمس', grams: 200 }, { name: 'بيض مسلوق', grams: 100 }], photos: ['ph_demo000001'] },
          { title: 'كبسة دجاج', time: '14:00', calories: 900, protein: 60, carbs: 100, fats: 25 }],
          exercises: [{ kind: 'walk', minutes: 40, km: 3.2, kcal: 180 }] } });
    }
    if (p === '/photo') return wait({ data: img });
    if (p === '/challenge') return wait({ ok: true, id: 'c9', status: 'pending' });
    if (p === '/challenge-respond' || p === '/challenge-end') { S.challenges = S.challenges.filter((c) => c.id !== body.id); return wait({ ok: true }); }
    if (p === '/device') return wait({ ok: true });
    if (p === '/prefs') { S.prefs.nudges = !!body.nudges; return wait({ ok: true, nudges: S.prefs.nudges }); }
    return { error: 'not_found' };
  };
  const go = () => { try { if (!window.Su3rahFriends._state().me) window.Su3rahFriends._auth({ sub: 'demo' }); } catch (_) {} };
  setInterval(go, 1000);
})();
// Preview: show the friends sheets above the first-run screens, and open them at once.
(function () {
  const st = document.createElement('style'); st.textContent = '#modal-friends{z-index:9000!important}#modal-friend-day{z-index:9001!important}#modal-friend-form{z-index:9002!important}#modal-ask{z-index:9003!important}#modal-lightbox{z-index:9004!important}#toast-notice{z-index:9005!important}';
  document.head.appendChild(st);
  setTimeout(() => { try { window.Su3rahFriends.open(); } catch (_) {} }, 2500);
})();
