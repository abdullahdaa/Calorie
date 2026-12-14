/* سُعرة — الستوريات والوصفات المنشورة (v17.8). Loaded after friends.js; uses its kit (Su3rahFriends._kit) and the app's globals
 * (state, showToast, Ask, compressImageFile, openConfirm, openRecipeEditor, recipeCompute, saveX, uid, renderSettingsExtras, renderRecipePickList).
 * - Every post has an audience its author picks: «أصدقائي» (the default: people whose follow request you accepted) or «الكل»
 *   (anyone signed in to سُعرة, on the «استكشف» page).
 * - A story is a photo or a text on a colour, with an optional caption; it ends after 24 hours.
 * - A recipe comes from «وصفاتي»: its numbers are سُعرة's own (ingredients with grams), and the server adds them up again.
 * - You can delete your own posts, report someone else's (3 reports hide a post from everyone; you stop seeing it at once),
 *   and stop seeing a person's posts. Nothing here is kept on the device.
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const K = () => (window.Su3rahFriends && window.Su3rahFriends._kit) || null;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // A string argument inside onclick="…": JSON-quote it, then escape for the attribute (esc alone can be undone by the browser).
  const jsq = (s) => esc(JSON.stringify(String(s == null ? '' : s)));
  const n0 = (v) => Math.round(Number(v) || 0);
  const r1 = (v) => Math.round((Number(v) || 0) * 10) / 10;
  const AUD = { friends: 'أصدقائي', public: 'الكل' };
  const AUD_HINT = { friends: 'يراها من قبلت طلب متابعتهم فقط.', public: 'يراها أي مستخدم لسُعرة في «استكشف»، ومتابعوك أيضاً.' };
  const BGS = {
    sunset: 'linear-gradient(160deg,#ff9a5a,#e0457b)', mint: 'linear-gradient(160deg,#3ecf9a,#1b7f8a)', night: 'linear-gradient(160deg,#34467c,#0f1630)',
    rose: 'linear-gradient(160deg,#f4a7bb,#a84a74)', sand: 'linear-gradient(160deg,#e8c99b,#a8703c)', sky: 'linear-gradient(160deg,#7cc3ff,#3a64cf)',
  };
  const REASONS = [['spam', 'دعاية أو محتوى مزعج'], ['offensive', 'مسيء أو غير لائق'], ['harmful', 'نصيحة صحية خطيرة'], ['other', 'سبب آخر']];
  const photoUrl = (kind, id) => (window.Su3rahFriendsDemo && window.Su3rahFriendsDemo.photo) ? window.Su3rahFriendsDemo.photo(kind, id) : '/api/friends/' + kind + '-photo?id=' + encodeURIComponent(id);   // preview-only test data hook
  const ago = (t) => {
    const m = Math.max(0, Math.round((Date.now() - t) / 60000));
    if (m < 1) return 'الآن'; if (m < 60) return 'قبل ' + m + ' د';
    const h = Math.round(m / 60); if (h < 24) return 'قبل ' + h + ' س';
    const d = Math.round(h / 24); return d === 1 ? 'أمس' : 'قبل ' + d + ' أيام';
  };
  const audChip = (a, mine) => `<span class="soc-aud" title="${esc(mine ? AUD_HINT[a] || '' : a === 'public' ? 'منشورة للكل' : 'يراها أصدقاء الناشر فقط')}"><svg class="ico"><use href="#i-${a === 'public' ? 'globe' : 'user'}"/></svg>${a === 'public' ? 'للكل' : mine ? 'لأصدقائي' : 'للأصدقاء'}</span>`;
  const formOpen = () => { const f = $('modal-friend-form'); return !!(f && !f.classList.contains('hidden')); };
  const askOpen = () => { const a = $('modal-ask'); return !!(a && !a.classList.contains('hidden')); };
  const yesno = async (o) => { try { return await Ask.yesno(o); } catch (_) { return confirm((o.title || '') + '\n' + (o.hint || '')); } };

  // Lift one of the app's own sheets above the friends pages while it is open, then put it back.
  function raise(id, z, onClose) {
    const el = $(id); if (!el) return;
    el.style.zIndex = String(z);
    const mo = new MutationObserver(() => { if (el.classList.contains('hidden')) { mo.disconnect(); el.style.zIndex = ''; if (onClose) try { onClose(); } catch (_) {} } });
    mo.observe(el, { attributes: true, attributeFilter: ['class'] });
  }
  async function shrinkPhoto(file) {
    for (const [d, q] of [[1080, 0.8], [900, 0.72], [720, 0.66], [600, 0.6]]) {
      const url = await compressImageFile(file, d, q);
      if (url.length <= 390000) return url;
    }
    throw new Error('big');
  }

  // ---------------- styles + pages ----------------
  function ui() {
    const k = K(); if (!k) return false;
    k.injectUi();
    if ($('modal-soc-story')) return true;
    const css = document.createElement('style');
    css.textContent = `
      .soc-row { display: flex; gap: .85rem; overflow-x: auto; padding: .1rem .1rem .55rem; margin: -.1rem 0 .55rem; scrollbar-width: none; }
      .soc-row::-webkit-scrollbar { display: none; }
      .soc-it { position: relative; flex-shrink: 0; width: 66px; text-align: center; }
      .soc-it > button.face { width: 62px; height: 62px; border-radius: 99px; padding: 3px; display: block; margin: 0 auto; background: rgb(var(--tint-rgb) / .12); }
      .soc-it > button.face.new { background: var(--ring-gradient); } .soc-it > button.face.seen { background: rgb(var(--tint-rgb) / .2); }
      .soc-it .fr-av { width: 56px; height: 56px; font-size: 20px; border: 2px solid var(--bg); background: linear-gradient(rgb(var(--primary-rgb) / .14), rgb(var(--primary-rgb) / .14)), var(--bg); }
      .soc-it small { display: block; font-size: 10.5px; color: var(--text-muted); margin-top: .25rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .soc-it .plus { position: absolute; top: 40px; left: 2px; width: 22px; height: 22px; border-radius: 99px; background: rgb(var(--primary-rgb)); color: #fff; display: flex; align-items: center; justify-content: center; border: 2px solid var(--bg); }
      .soc-it .plus .ico { width: 12px; height: 12px; }
      .soc-it .globe { width: 56px; height: 56px; border-radius: 99px; display: flex; align-items: center; justify-content: center; color: var(--primary-ink); background: rgb(var(--primary-rgb) / .12); border: 2px solid var(--bg); }
      .soc-aud { display: inline-flex; align-items: center; gap: .2rem; font-size: 10.5px; font-weight: 800; color: var(--text-muted); white-space: nowrap; }
      .soc-aud .ico { width: 12px; height: 12px; }
      .soc-rc { display: flex; gap: .7rem; align-items: center; padding: .55rem; border-radius: 16px; background: var(--surface-2); border: 1px solid var(--border); margin-bottom: .5rem; cursor: pointer; }
      .soc-rc:active { transform: scale(.99); }
      .soc-th { position: relative; width: 64px; height: 64px; border-radius: 13px; flex-shrink: 0; overflow: hidden; display: flex; align-items: center; justify-content: center; color: var(--primary-ink); background: rgb(var(--primary-rgb) / .1); }
      .soc-th img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
      .soc-macro { font-size: 11px; color: var(--text-muted); direction: rtl; }
      .soc-macro b { color: var(--text); }
      .soc-seg { display: grid; grid-template-columns: 1fr 1fr; gap: .25rem; padding: .25rem; border-radius: 14px; background: var(--surface-2); border: 1px solid var(--border); }
      .soc-seg button { padding: .55rem; border-radius: 11px; font-size: 13px; font-weight: 800; color: var(--text-muted); display: flex; align-items: center; justify-content: center; gap: .35rem; }
      .soc-seg button.on { background: var(--surface-1); color: var(--text); box-shadow: 0 0 0 1px var(--border); }
      .soc-seg .ico { width: 15px; height: 15px; }
      .soc-prev { position: relative; width: 100%; max-width: 230px; aspect-ratio: 9 / 14; margin: 0 auto .75rem; border-radius: 18px; overflow: hidden; display: flex; align-items: center; justify-content: center; text-align: center; color: #fff; }
      .soc-prev img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
      .soc-prev p { position: relative; font-weight: 800; font-size: 17px; line-height: 1.6; padding: 1rem; white-space: pre-wrap; word-break: break-word; text-shadow: 0 1px 6px rgb(0 0 0 / .35); }
      .soc-prev.ph p { position: absolute; bottom: .6rem; left: .6rem; right: .6rem; font-size: 13px; padding: .5rem .65rem; border-radius: 12px; background: rgb(0 0 0 / .45); }
      .soc-sw { display: flex; gap: .5rem; justify-content: center; margin-bottom: .75rem; }
      .soc-sw button { width: 30px; height: 30px; border-radius: 99px; border: 2px solid transparent; }
      .soc-sw button.on { border-color: var(--text); box-shadow: 0 0 0 2px var(--bg) inset; }
      .soc-pick { max-height: 34vh; overflow-y: auto; margin-bottom: .6rem; }
      .soc-story.fr-page { transform: none; opacity: 0; transition: opacity .2s ease; background: #000; color: #fff; overflow: hidden; }
      .soc-story.fr-page.in { opacity: 1; }
      .soc-st { position: absolute; inset: 0; display: flex; flex-direction: column; max-width: 560px; margin: 0 auto; }
      .soc-bars { display: flex; gap: 3px; padding: calc(env(safe-area-inset-top, 0px) + .55rem) .7rem .45rem; }
      .soc-bars i { flex: 1; height: 3px; border-radius: 3px; background: rgb(255 255 255 / .3); overflow: hidden; display: block; }
      .soc-bars i > b { display: block; height: 100%; width: 0; background: #fff; }
      .soc-st-head { display: flex; align-items: center; gap: .55rem; padding: 0 .7rem .5rem; position: relative; z-index: 2; }
      .soc-st-head .fr-av { width: 34px; height: 34px; font-size: 13px; }
      .soc-st-head .nm { font-weight: 800; font-size: 14px; } .soc-st-head small { font-size: 11px; opacity: .8; }
      .soc-st-head button { width: 38px; height: 38px; border-radius: 99px; display: flex; align-items: center; justify-content: center; color: #fff; background: rgb(255 255 255 / .12); }
      .soc-st-body { position: relative; flex: 1; margin: 0 .35rem; border-radius: 18px; overflow: hidden; display: flex; align-items: center; justify-content: center; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
      .soc-st-body img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
      .soc-st-body p { position: relative; font-weight: 800; font-size: 24px; line-height: 1.6; padding: 1.5rem; text-align: center; white-space: pre-wrap; word-break: break-word; text-shadow: 0 1px 8px rgb(0 0 0 / .35); }
      .soc-st-body.ph p { position: absolute; bottom: 1rem; left: 1rem; right: 1rem; font-size: 15px; padding: .65rem .8rem; border-radius: 14px; background: rgb(0 0 0 / .5); }
      .soc-st-foot { display: flex; gap: .5rem; justify-content: center; padding: .65rem .7rem calc(env(safe-area-inset-bottom, 0px) + .75rem); }
      .soc-st-foot button { font-size: 12.5px; font-weight: 800; padding: .55rem .9rem; border-radius: 99px; color: #fff; background: rgb(255 255 255 / .14); display: flex; align-items: center; gap: .35rem; }
      .soc-st-foot .ico { width: 15px; height: 15px; }
      .soc-hero-img { width: 100%; aspect-ratio: 4 / 3; border-radius: 18px; overflow: hidden; background: rgb(var(--primary-rgb) / .08); margin-bottom: .8rem; }
      .soc-hero-img img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .soc-ing { display: flex; justify-content: space-between; gap: .6rem; font-size: 13px; padding: .5rem .15rem; border-bottom: 1px solid var(--border); color: var(--text); }
      .soc-ing:last-child { border-bottom: 0; } .soc-ing span:last-child { color: var(--text-muted); white-space: nowrap; }
      .soc-steps { font-size: 13.5px; line-height: 1.9; color: var(--text); white-space: pre-wrap; word-break: break-word; }
    `;
    document.head.appendChild(css);
    const page = (id, z, title, body) => `<section id="${id}" class="fr-page hidden" style="z-index:${z}" role="dialog" aria-modal="true" aria-labelledby="${id}-title">
      <header class="fr-pg-head"><div><button type="button" class="ui-set-back" onclick="Su3rahFriends.back()" aria-label="رجوع">›</button><h2 id="${id}-title" class="ui-set-title">${title}</h2><span id="${id}-act"></span></div></header>
      <div class="fr-pg-body" id="${body}"></div></section>`;
    const wrap = document.createElement('div');
    wrap.innerHTML = page('modal-soc-explore', 61, 'استكشف', 'soc-ex-body') + page('modal-soc-recipes', 61, 'الوصفات', 'soc-rl-body') + page('modal-soc-recipe', 63, 'وصفة', 'soc-r-body') +
      `<section id="modal-soc-story" class="fr-page soc-story hidden" style="z-index:66" role="dialog" aria-modal="true" aria-labelledby="modal-soc-story-title"><h2 id="modal-soc-story-title" class="sr-only">قصة</h2><div class="soc-st" id="soc-st"></div></section>`;
    while (wrap.firstChild) document.body.appendChild(wrap.firstChild);
    return true;
  }

  // ---------------- the friends page: a row of stories and a few recipes ----------------
  let feed = null, feedAt = 0, feedBusy = null;
  function stories() { const d = K() && K().data(); return (d && d.stories) || { mine: [], friends: [] }; }
  function paint() {
    const k = K(); if (!k || !ui()) return;
    const box = $('fr-stories');
    if (box) {
      const S = stories(), P = k.meP() || {};
      const mine = `<div class="soc-it"><button type="button" class="face ${S.mine.length ? 'seen' : ''}" style="${S.mine.length ? 'background:var(--ring-gradient)' : ''}" onclick="Su3rahSocial.${S.mine.length ? 'openMine()' : 'compose()'}" aria-label="${S.mine.length ? 'قصتك' : 'أضف قصة'}">${k.av(P)}</button>
        <button type="button" class="plus" onclick="Su3rahSocial.compose()" aria-label="أضف قصة"><svg class="ico"><use href="#i-plus"/></svg></button><small>قصتك</small></div>`;
      const fr = S.friends.map((g, i) => `<div class="soc-it"><button type="button" class="face ${g.unseen ? 'new' : 'seen'}" onclick="Su3rahSocial.openFriends(${i})" aria-label="قصة ${esc(g.name)}">${k.av(g)}</button><small>${esc(g.name)}</small></div>`).join('');
      const ex = `<div class="soc-it"><button type="button" class="face seen" onclick="Su3rahSocial.explore()" aria-label="استكشف"><span class="globe"><svg class="ico"><use href="#i-globe"/></svg></span></button><small>استكشف</small></div>`;
      box.innerHTML = `<div class="soc-row" role="list">${mine}${fr}${ex}</div>`;
    }
    paintFeed();
    if (!feedBusy && Date.now() - feedAt > 60000) loadFeed().then(paintFeed);
  }
  async function loadFeed() {
    if (feedBusy) return feedBusy;
    feedBusy = K().api('/recipes?scope=feed').then((j) => { if (!j.error) { feed = j.recipes || []; feedAt = Date.now(); } return j; }).finally(() => { feedBusy = null; });
    return feedBusy;
  }
  const macroLine = (s) => s ? `<span class="soc-macro"><b dir="ltr">${n0(s.kcal)}</b> سعرة · بروتين <b dir="ltr">${n0(s.p)}</b> · كارب <b dir="ltr">${n0(s.c)}</b> · دهون <b dir="ltr">${n0(s.f)}</b></span>` : '';
  function recipeCard(r, showAuthor) {
    return `<div class="soc-rc" role="button" tabindex="0" onclick="Su3rahSocial.recipe(${jsq(r.id)})" onkeydown="if(event.key==='Enter')this.click()">
      <span class="soc-th"><svg class="ico"><use href="#i-chef"/></svg>${r.photo ? `<img src="${photoUrl('recipe', r.id)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</span>
      <div class="fr-main"><div class="fr-name">${esc(r.title)}</div>
        <div class="fr-small">${showAuthor !== false ? (r.mine ? 'أنت' : esc(r.author.name)) + ' · ' : ''}${ago(r.at)} · ${audChip(r.audience, r.mine)}${r.hidden ? ' · <span style="color:var(--danger)">مخفية بعد بلاغات</span>' : ''}</div>
        <div>${macroLine(r.perServing)} <span class="fr-small">للحصة</span></div></div></div>`;
  }
  function paintFeed() {
    const box = $('fr-recipes'); if (!box) return;
    const list = feed || [];
    const btn = `<button type="button" class="btn-ghost w-full rounded-2xl py-2.5 font-bold text-sm flex items-center justify-center gap-2 mb-2" onclick="Su3rahSocial.publishRecipe()"><svg class="ico"><use href="#i-chef"/></svg>انشر وصفة من وصفاتي</button>`;
    const cards = list.slice(0, 3).map((r) => recipeCard(r)).join('');
    box.innerHTML = `<div class="fr-sec"><h4><svg class="ico"><use href="#i-chef"/></svg>الوصفات</h4>${btn}${cards || (feed ? `<p class="fr-empty">لا وصفات منشورة بعد. انشر وصفة من «وصفاتي» لأصدقائك أو للكل، وتظهر هنا وصفات من تتابعهم.</p>` : '')}
      ${feed ? `<button type="button" class="fr-link" onclick="Su3rahSocial.recipes()">كل الوصفات ‹</button>` : ''}</div>`;
  }

  // ---------------- story viewer ----------------
  let V = null;
  const firstUnseen = (g) => { const i = g.items.findIndex((x) => !x.seen); return i < 0 ? 0 : i; };
  function openViewer(groups, gi, opts) {
    if (!ui() || !groups.length || !groups[gi]) return;
    stopViewer();
    V = { groups, gi, ii: opts && opts.mine ? 0 : firstUnseen(groups[gi]), mine: !!(opts && opts.mine), pub: !!(opts && opts.pub), t: 0, last: 0, held: false, ready: false, raf: 0 };
    K().pageOpen('modal-soc-story');
    showItem();
  }
  function openMine() { const S = stories(); if (!S.mine.length) return compose(); const P = K().meP() || {}; openViewer([{ ...P, items: S.mine }], 0, { mine: true }); }
  function openFriends(i) { openViewer(stories().friends, i); }
  function stopViewer() { if (V && V.raf) cancelAnimationFrame(V.raf); V = null; }
  function cur() { if (!V) return null; const g = V.groups[V.gi]; return g ? { g, s: g.items[V.ii] } : null; }
  function showItem() {
    const c = cur(); if (!c) return closeViewer();
    const k = K(), { g, s } = c;
    V.t = 0; V.ready = !s.photo; V.dur = s.photo ? 6000 : Math.min(9000, 5000 + String(s.text || '').length * 30);
    const bars = g.items.map((x, i) => `<i><b style="width:${i < V.ii ? 100 : 0}%"></b></i>`).join('');
    const own = V.mine;
    const foot = own
      ? `<button type="button" onclick="Su3rahSocial.viewers()"><svg class="ico"><use href="#i-eye"/></svg>${s.views ? 'شاهدها ' + n0(s.views) : 'لم يشاهدها أحد بعد'}</button>
         <button type="button" onclick="Su3rahSocial.compose()"><svg class="ico"><use href="#i-plus"/></svg>قصة جديدة</button>
         <button type="button" onclick="Su3rahSocial.delStory()" aria-label="احذف القصة"><svg class="ico"><use href="#i-trash"/></svg>احذف</button>`
      : `<button type="button" onclick="Su3rahSocial.postMenu('story')"><svg class="ico"><use href="#i-more"/></svg>خيارات</button>`;
    $('soc-st').innerHTML = `<div class="soc-bars" id="soc-bars">${bars}</div>
      <div class="soc-st-head">${k.av(g)}<div class="fr-main"><div class="nm">${own ? 'قصتك' : esc(g.name)}</div><small>${ago(s.at)} · ${s.audience === 'public' ? 'للكل' : 'للأصدقاء'}${own && s.hidden ? ' · مخفية بعد بلاغات' : ''}</small></div>
        <button type="button" onclick="Su3rahFriends.back()" aria-label="إغلاق"><svg class="ico"><use href="#i-x"/></svg></button></div>
      <div class="soc-st-body ${s.photo ? 'ph' : ''}" id="soc-st-body" style="background:${s.photo ? '#111' : BGS[s.bg] || BGS.sunset}">
        ${s.photo ? `<img id="soc-st-img" src="${photoUrl('story', s.id)}" alt="${esc(s.text || 'صورة القصة')}" draggable="false">` : ''}${s.text ? `<p>${esc(s.text)}</p>` : ''}</div>
      <div class="soc-st-foot">${foot}</div>`;
    const img = $('soc-st-img');
    if (img) { const go = () => { if (V) V.ready = true; }; if (img.complete) go(); else { img.onload = go; img.onerror = go; } setTimeout(go, 8000); }
    const body = $('soc-st-body');
    body.onpointerdown = (e) => { if (!V) return; V.held = true; V.down = performance.now(); V.x = e.clientX; };
    body.onpointerup = (e) => {
      if (!V) return; V.held = false;
      if (performance.now() - V.down > 350) return;
      const r = body.getBoundingClientRect();
      if (e.clientX < r.left + r.width * 0.5) next(); else prev();   // right to left: the left side moves forward
    };
    body.onpointercancel = () => { if (V) V.held = false; };
    body.oncontextmenu = (e) => e.preventDefault();
    if (!own && !s.seen) {
      s.seen = true; g.unseen = g.items.some((x) => !x.seen);
      k.api('/story-seen', { id: s.id });
    }
    V.last = performance.now();
    if (!V.raf) V.raf = requestAnimationFrame(tick);
  }
  function tick(now) {
    if (!V) return;
    if (!K().onStack('modal-soc-story')) { stopViewer(); paint(); return; }
    const dt = Math.min(100, now - V.last); V.last = now;
    if (V.ready && !V.held && !formOpen() && !askOpen() && document.visibilityState === 'visible') V.t += dt;
    const bar = document.querySelector('#soc-bars i:nth-child(' + (V.ii + 1) + ') > b'); if (bar) bar.style.width = Math.min(100, V.t / V.dur * 100) + '%';
    if (V.t >= V.dur) { next(); if (!V) return; }
    V.raf = requestAnimationFrame(tick);
  }
  function next() {
    if (!V) return; const g = V.groups[V.gi];
    if (V.ii + 1 < g.items.length) { V.ii++; return showItem(); }
    if (V.gi + 1 < V.groups.length) { V.gi++; V.ii = firstUnseen(V.groups[V.gi]); return showItem(); }
    closeViewer();
  }
  function prev() {
    if (!V) return;
    if (V.ii > 0) { V.ii--; return showItem(); }
    if (V.gi > 0) { V.gi--; V.ii = V.groups[V.gi].items.length - 1; return showItem(); }
    V.t = 0; showItem();
  }
  function closeViewer() { if (K().onStack('modal-soc-story')) K().back(); stopViewer(); paint(); }
  // Take a story (or a whole person) out of the viewer after a delete, a report or a mute.
  function dropFromViewer(test) {
    if (!V) return;
    const keepG = V.groups[V.gi];
    V.groups.forEach((g) => { g.items = g.items.filter((x) => !test(x, g)); });
    if (keepG && keepG.items.length) {
      V.groups = V.groups.filter((g) => g.items.length);
      V.gi = V.groups.indexOf(keepG); V.ii = Math.min(V.ii, keepG.items.length - 1);
      return showItem();
    }
    // The person being watched is gone: carry on with the next person, or close at the end.
    const rest = V.groups.slice(V.gi + 1).filter((g) => g.items.length);
    if (!rest.length) return closeViewer();
    V.groups = V.groups.filter((g) => g.items.length);
    V.gi = V.groups.indexOf(rest[0]); V.ii = firstUnseen(rest[0]);
    showItem();
  }
  async function viewers() {
    const c = cur(); if (!c || !V.mine) return;
    const k = K(); const j = await k.api('/story-viewers?id=' + encodeURIComponent(c.s.id));
    if (j.error) { k.notice(k.errText(j.error)); return; }
    k.setForm({ kind: 'custom', submit: () => k.closeForm() });
    $('frf-body').innerHTML = `<h3 class="font-bold text-lg text-ink mb-1">من شاهد قصتك</h3>
      <p class="text-xs text-muted mb-3">${j.total ? 'شاهدها ' + n0(j.total) + '.' : 'لم يشاهدها أحد بعد.'} تظهر أسماء متابعيك فقط${c.s.audience === 'public' ? '، ومن غيرهم عددهم فقط' : ''}.</p>
      ${(j.viewers || []).map((p) => `<div class="fr-row">${k.av(p)}<div class="fr-main"><div class="fr-name">${esc(p.name)}</div><div class="fr-sub">@${esc(p.handle)}</div></div><span class="fr-small">${ago(p.at)}</span></div>`).join('')}
      ${j.others ? `<p class="fr-small mt-2">و${n0(j.others)} من غير متابعيك.</p>` : ''}
      <button type="submit" class="btn-ghost w-full rounded-2xl py-3 font-bold mt-3">تم</button>`;
    k.openForm();
  }
  async function delStory() {
    const c = cur(); if (!c || !V.mine) return;
    const k = K();
    if (!(await yesno({ title: 'حذف هذه القصة؟', hint: 'تختفي عند الجميع الآن، وتُحذف صورتها.', ok: 'احذفها', cancel: 'تراجع' }))) return;
    const j = await k.api('/story-delete', { id: c.s.id });
    if (j.error) { k.notice(k.errText(j.error)); return; }
    const S = stories(); S.mine = S.mine.filter((x) => x.id !== c.s.id);
    k.toast('حُذفت القصة', { icon: 'trash' });
    dropFromViewer((x) => x.id === c.s.id);
  }

  // ---------------- report / stop seeing ----------------
  let menuFor = null;
  function postMenu(kind, id) {
    const k = K(); let item, author;
    if (kind === 'story') { const c = cur(); if (!c) return; item = c.s; author = c.g; }
    else { if (!R || R.id !== id) return; item = R; author = R.author; }
    menuFor = { kind, id: item.id, author };
    k.setForm({ kind: 'custom', submit: sendReport });
    $('frf-body').innerHTML = `<h3 class="font-bold text-lg text-ink mb-1">${kind === 'story' ? 'قصة' : 'وصفة'} ${esc(author.name)}</h3>
      <p class="text-xs text-muted mb-3">إن كان فيها ما لا يليق، أبلغ عنها: تختفي عندك الآن، وإذا أبلغ عنها 3 أشخاص تختفي عند الجميع.</p>
      ${REASONS.map(([v, t], i) => `<label class="fr-check" style="align-items:center"><input type="radio" name="soc-reason" value="${v}" ${i === 0 ? 'checked' : ''} /><span><b>${t}</b></span></label>`).join('')}
      <button type="submit" class="btn-primary w-full rounded-2xl py-3 font-bold mt-2 flex items-center justify-center gap-2"><svg class="ico"><use href="#i-alert"/></svg>أبلغ عنها</button>
      <button type="button" class="btn-ghost w-full rounded-2xl py-3 font-bold mt-2 flex items-center justify-center gap-2" onclick="Su3rahSocial.mute()"><svg class="ico"><use href="#i-mute"/></svg>لا أريد رؤية منشورات ${esc(author.name)}</button>
      <button type="button" class="fr-link" onclick="Su3rahFriends.close('modal-friend-form')">إلغاء</button>`;
    k.openForm();
  }
  async function sendReport() {
    const k = K(), m = menuFor; if (!m) return;
    const el = document.querySelector('#frf-body input[name=soc-reason]:checked');
    const btn = document.querySelector('#frf-body button[type=submit]'); if (btn) btn.disabled = true;
    const j = await k.api('/report', { kind: m.kind, id: m.id, reason: el ? el.value : 'other' });
    if (btn) btn.disabled = false;
    if (j.error) { k.notice(k.errText(j.error)); return; }
    k.closeForm(); menuFor = null;
    k.toast('وصلنا بلاغك، ولن ترى هذا المنشور بعد الآن.', { icon: 'check' });
    forget((x) => x.id === m.id);
    if (m.kind === 'recipe' && k.onStack('modal-soc-recipe')) k.back();
  }
  async function mute(handle, on) {
    const k = K(); const h = handle || (menuFor && menuFor.author && menuFor.author.handle); if (!h) return;
    const name = (menuFor && menuFor.author && menuFor.author.name) || '@' + h;
    if (on === false) {
      const j = await k.api('/mute', { handle: h, on: false });
      if (j.error) { k.notice(k.errText(j.error)); return; }
      k.toast('ستظهر منشورات @' + h + ' من جديد', { icon: 'check' }); feedAt = 0; pub = null; mutesPage(); return;
    }
    if (!(await yesno({ title: 'إخفاء منشورات ' + name + '؟', hint: 'لن ترى قصصاً ولا وصفات من ' + name + ' في سُعرة. لا يصل أي إشعار بذلك، ومتابعتكما لا تتغير. تستطيع التراجع من «استكشف».', ok: 'أخفِها', cancel: 'تراجع' }))) return;
    const j = await k.api('/mute', { handle: h, on: true });
    if (j.error) { k.notice(k.errText(j.error)); return; }
    k.closeForm(); menuFor = null;
    k.toast('لن ترى منشورات ' + name + ' بعد الآن', { icon: 'check' });
    forget((x, g) => (g && g.handle === h) || (x.author && x.author.handle === h));
    if (k.onStack('modal-soc-recipe') && R && R.author && R.author.handle === h) k.back();
  }
  // Drop posts from everything this page holds (the viewer, the friends row, the feeds).
  function forget(test) {
    const S = stories();
    S.friends.forEach((g) => { g.items = g.items.filter((x) => !test(x, g)); }); S.friends = S.friends.filter((g) => g.items.length);
    if (pub) { (pub.stories || []).forEach((g) => { g.items = g.items.filter((x) => !test(x, g)); }); pub.stories = (pub.stories || []).filter((g) => g.items.length); pub.recipes = (pub.recipes || []).filter((x) => !test(x)); }
    if (feed) feed = feed.filter((x) => !test(x));
    for (const t of Object.keys(lists)) if (lists[t]) lists[t].items = lists[t].items.filter((x) => !test(x));
    if (V) dropFromViewer(test);
    paint(); if (K().onStack('modal-soc-explore')) paintExplore(); if (K().onStack('modal-soc-recipes')) paintList();
  }

  // ---------------- new story ----------------
  let SD = null;
  function needProfile() {
    const k = K();
    if (!k.me()) { k.notice('سجّل دخولك بحساب Google أولاً من الإعدادات.'); return true; }
    if (!k.meP()) { k.notice('اختر اسم حسابك في صفحة الأصدقاء أولاً.'); return true; }
    return false;
  }
  function compose() {
    const k = K(); if (!k || !ui() || needProfile()) return;
    SD = { text: '', bg: 'sunset', photo: '', audience: 'friends' };
    k.setForm({ kind: 'custom', submit: sendStory });
    paintCompose(); k.openForm();
    setTimeout(() => { const t = $('soc-text'); if (t && !matchMedia('(pointer: coarse)').matches) t.focus(); }, 200);
  }
  const segHtml = (fn, val) => `<div class="soc-seg" role="radiogroup" aria-label="من يرى المنشور">${['friends', 'public'].map((a) => `<button type="button" role="radio" aria-checked="${val === a}" class="${val === a ? 'on' : ''}" onclick="Su3rahSocial.${fn}('${a}')"><svg class="ico"><use href="#i-${a === 'public' ? 'globe' : 'user'}"/></svg>${AUD[a]}</button>`).join('')}</div>
    <p class="fr-small mt-1 mb-3 text-center">${esc(AUD_HINT[val])}</p>`;
  function paintCompose() {
    const d = SD; if (!d) return;
    $('frf-body').innerHTML = `<h3 class="font-bold text-lg text-ink mb-1">قصة جديدة</h3>
      <p class="text-xs text-muted mb-3">صورة أو كلام على لون، وتختفي بعد 24 ساعة.</p>
      <div class="soc-prev ${d.photo ? 'ph' : ''}" id="soc-prev" style="background:${d.photo ? '#111' : BGS[d.bg]}">${d.photo ? `<img src="${d.photo}" alt="">` : ''}<p id="soc-prev-t">${esc(d.text) || (d.photo ? '' : 'اكتب شيئاً…')}</p></div>
      ${d.photo ? '' : `<div class="soc-sw">${Object.keys(BGS).map((b) => `<button type="button" class="${d.bg === b ? 'on' : ''}" style="background:${BGS[b]}" aria-label="لون" onclick="Su3rahSocial.bg('${b}')"></button>`).join('')}</div>`}
      <div class="flex gap-2 mb-3"><label class="btn-ghost flex-1 rounded-xl py-2.5 font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"><svg class="ico"><use href="#i-camera"/></svg>${d.photo ? 'غيّر الصورة' : 'أضف صورة'}<input type="file" accept="image/*" class="hidden" onchange="Su3rahSocial.storyPhoto(this)"></label>
        ${d.photo ? `<button type="button" class="btn-ghost rounded-xl px-4 font-bold text-sm" onclick="Su3rahSocial.storyPhoto(null)">إزالة</button>` : ''}</div>
      <label class="label" for="soc-text">${d.photo ? 'تعليق (اختياري)' : 'النص'}</label>
      <textarea id="soc-text" class="field w-full mb-3" rows="2" maxlength="300" dir="auto" placeholder="${d.photo ? 'مثال: فطوري اليوم' : 'مثال: قفّلت بروتيني اليوم'}" oninput="Su3rahSocial.text(this.value)">${esc(d.text)}</textarea>
      <p class="label">من يرى القصة</p>${segHtml('storyAud', d.audience)}
      <button type="submit" class="btn-primary w-full rounded-2xl py-3 font-bold">انشر القصة</button>`;
  }
  function setText(v) { if (!SD) return; SD.text = String(v || '').slice(0, 300); const p = $('soc-prev-t'); if (p) p.textContent = SD.text || (SD.photo ? '' : 'اكتب شيئاً…'); }
  function setBg(b) { if (SD && BGS[b]) { SD.text = ($('soc-text') || {}).value || SD.text; SD.bg = b; paintCompose(); } }
  function storyAud(a) { if (SD) { SD.text = ($('soc-text') || {}).value || SD.text; SD.audience = a === 'public' ? 'public' : 'friends'; paintCompose(); } }
  async function storyPhotoPick(input) {
    if (!SD) return;
    SD.text = ($('soc-text') || {}).value || SD.text;
    if (!input) { SD.photo = ''; paintCompose(); return; }
    const f = input.files && input.files[0]; input.value = ''; if (!f) return;
    try { SD.photo = await shrinkPhoto(f); } catch (_) { K().notice(K().errText('photo_invalid')); return; }
    paintCompose();
  }
  async function sendStory() {
    const k = K(), d = SD; if (!d) return;
    d.text = (($('soc-text') || {}).value || '').trim().slice(0, 300);
    if (!d.text && !d.photo) { k.notice(k.errText('story_empty')); return; }
    const btn = document.querySelector('#frf-body button[type=submit]'); if (btn) { btn.disabled = true; btn.textContent = 'جارٍ النشر…'; }
    const j = await k.api('/story', { text: d.text, bg: d.bg, photo: d.photo || undefined, audience: d.audience });
    if (btn) { btn.disabled = false; btn.textContent = 'انشر القصة'; }
    if (j.error) { k.notice(k.errText(j.error)); return; }
    SD = null; k.closeForm();
    k.toast(d.audience === 'public' ? 'نُشرت قصتك للكل، وتختفي بعد 24 ساعة' : 'نُشرت قصتك لأصدقائك، وتختفي بعد 24 ساعة', { icon: 'check' });
    if (V && V.mine) closeViewer();
    await k.load(true); k.repaint(); paint();
  }

  // ---------------- explore: public stories and recipes ----------------
  let pub = null, pubBusy = false;
  async function explore() {
    const k = K(); if (!k || !ui()) return;
    k.pageOpen('modal-soc-explore', 'استكشف');
    paintExplore();
    if (pubBusy) return; pubBusy = true;
    const [s, r] = await Promise.all([k.api('/stories-public'), k.api('/recipes?scope=public')]);
    pubBusy = false;
    if (s.error && r.error) { $('soc-ex-body').innerHTML = `<p class="fr-empty mt-3">${esc(k.errText(s.error))}</p>`; return; }
    pub = { stories: s.stories || [], recipes: r.recipes || [], more: r.more || 0 };
    if (k.onStack('modal-soc-explore')) paintExplore();
  }
  function paintExplore() {
    const k = K(), box = $('soc-ex-body'); if (!box) return;
    if (!pub) { box.innerHTML = `<p class="fr-small mt-6 text-center">جارٍ التحميل…</p>`; return; }
    const row = pub.stories.map((g, i) => `<div class="soc-it"><button type="button" class="face ${g.unseen ? 'new' : 'seen'}" onclick="Su3rahSocial.openPublic(${i})" aria-label="قصة ${esc(g.name)}">${k.av(g)}</button><small>${esc(g.name)}</small></div>`).join('');
    box.innerHTML = `<p class="fr-small mb-3">هنا ما نشره مستخدمو سُعرة «للكل». تنشر أنت للكل باختيار «الكل» عند النشر.</p>
      <div class="fr-sec" style="margin-top:.5rem"><h4><svg class="ico"><use href="#i-globe"/></svg>ستوريات للكل</h4>${row ? `<div class="soc-row">${row}</div>` : `<p class="fr-empty">لا ستوريات عامة الآن.</p>`}</div>
      <div class="fr-sec"><h4><svg class="ico"><use href="#i-chef"/></svg>وصفات للكل</h4>${pub.recipes.map((r) => recipeCard(r)).join('') || `<p class="fr-empty">لا وصفات عامة بعد.</p>`}
        ${pub.more ? `<button type="button" class="fr-link" onclick="Su3rahSocial.morePublic()">المزيد ‹</button>` : ''}</div>
      <button type="button" class="fr-link mt-3" onclick="Su3rahSocial.mutes()">من أخفيت منشوراتهم</button>`;
  }
  async function morePublic() {
    if (!pub || !pub.more) return;
    const j = await K().api('/recipes?scope=public&before=' + pub.more); if (j.error) return;
    pub.recipes = pub.recipes.concat(j.recipes || []); pub.more = j.more || 0; paintExplore();
  }
  function openPublic(i) { if (pub) openViewer(pub.stories, i, { pub: true }); }
  async function mutesPage() {
    const k = K(); const j = await k.api('/mutes');
    if (j.error) { k.notice(k.errText(j.error)); return; }
    k.setForm({ kind: 'custom', submit: () => k.closeForm() });
    $('frf-body').innerHTML = `<h3 class="font-bold text-lg text-ink mb-1">من أخفيت منشوراتهم</h3><p class="text-xs text-muted mb-3">لا ترى ستورياتهم ولا وصفاتهم. لا يعرفون بذلك.</p>
      ${(j.muted || []).map((p) => `<div class="fr-row">${k.av(p)}<div class="fr-main"><div class="fr-name">${esc(p.name)}</div><div class="fr-sub">@${esc(p.handle)}</div></div><button type="button" class="btn-ghost fr-btn" onclick="Su3rahSocial.unmute(${jsq(p.handle)})">أظهرها</button></div>`).join('') || `<p class="fr-empty">لم تخفِ منشورات أحد.</p>`}
      <button type="submit" class="btn-ghost w-full rounded-2xl py-3 font-bold mt-3">تم</button>`;
    k.openForm();
  }

  // ---------------- recipes: lists, one recipe, publishing ----------------
  const lists = { feed: null, public: null, mine: null };
  let listTab = 'feed';
  async function recipesPage(tab) {
    const k = K(); if (!k || !ui()) return;
    listTab = ['feed', 'public', 'mine'].includes(tab) ? tab : listTab;
    k.pageOpen('modal-soc-recipes', 'الوصفات');
    $('modal-soc-recipes-act').innerHTML = `<button type="button" class="icon-btn !w-10 !h-10" aria-label="انشر وصفة" onclick="Su3rahSocial.publishRecipe()"><svg class="ico"><use href="#i-plus"/></svg></button>`;
    paintList(); loadList(listTab);
  }
  async function loadList(tab, more) {
    const k = K(); const L = lists[tab];
    const j = await k.api('/recipes?scope=' + tab + (more && L && L.more ? '&before=' + L.more : ''));
    if (j.error) { if (!L) lists[tab] = { items: [], more: 0, error: j.error }; }
    else lists[tab] = { items: (more && L ? L.items : []).concat(j.recipes || []), more: j.more || 0 };
    if (tab === listTab && k.onStack('modal-soc-recipes')) paintList();
  }
  function setListTab(t) { listTab = t; paintList(); if (!lists[t]) loadList(t); }
  function paintList() {
    const k = K(), box = $('soc-rl-body'); if (!box) return;
    const L = lists[listTab];
    const tabs = `<div class="fr-tabs" style="grid-template-columns:1fr 1fr 1fr" role="tablist">${[['feed', 'أصدقائي'], ['public', 'الكل'], ['mine', 'وصفاتي المنشورة']].map(([t, n]) => `<button type="button" role="tab" aria-selected="${t === listTab}" class="${t === listTab ? 'on' : ''}" onclick="Su3rahSocial.listTab('${t}')">${n}</button>`).join('')}</div>`;
    const empty = { feed: 'لا وصفات من أصدقائك بعد.', public: 'لا وصفات عامة بعد.', mine: 'لم تنشر وصفة بعد.' }[listTab];
    box.innerHTML = tabs + (!L ? `<p class="fr-small mt-6 text-center">جارٍ التحميل…</p>` : L.error && !L.items.length ? `<p class="fr-empty">${esc(k.errText(L.error))}</p>`
      : (L.items.map((r) => recipeCard(r, listTab !== 'mine')).join('') || `<p class="fr-empty">${empty}</p>`) + (L.more ? `<button type="button" class="fr-link" onclick="Su3rahSocial.moreList()">المزيد ‹</button>` : ''));
  }

  let R = null;
  async function openRecipe(id) {
    const k = K(); if (!k || !ui()) return;
    k.pageOpen('modal-soc-recipe', 'وصفة');
    $('modal-soc-recipe-act').innerHTML = '';
    if (!R || R.id !== id) $('soc-r-body').innerHTML = `<p class="fr-small mt-6 text-center">جارٍ التحميل…</p>`;
    const j = await k.api('/recipe?id=' + encodeURIComponent(id));
    if (!k.onStack('modal-soc-recipe')) return;
    if (j.error) { $('soc-r-body').innerHTML = `<p class="fr-empty mt-6">${j.error === 'not_found' ? 'هذه الوصفة لم تعد متاحة.' : esc(k.errText(j.error))}</p>`; return; }
    R = j.recipe; paintRecipe();
  }
  function per100Of(r) { const w = Number(r.cookedWeight) || 0; const t = r.total || {}; return w ? { kcal: r1(t.kcal * 100 / w), p: r1(t.p * 100 / w), c: r1(t.c * 100 / w), f: r1(t.f * 100 / w) } : (r.per100 || { kcal: 0, p: 0, c: 0, f: 0 }); }
  function paintRecipe() {
    const k = K(), r = R; if (!r) return;
    $('modal-soc-recipe-title').textContent = r.title;
    $('modal-soc-recipe-act').innerHTML = r.mine
      ? `<button type="button" class="icon-btn !w-10 !h-10" aria-label="عدّل الوصفة" onclick="Su3rahSocial.editRecipe()"><svg class="ico"><use href="#i-pencil"/></svg></button>`
      : `<button type="button" class="icon-btn !w-10 !h-10" aria-label="خيارات" onclick="Su3rahSocial.postMenu('recipe', ${jsq(r.id)})"><svg class="ico"><use href="#i-more"/></svg></button>`;
    const s = r.perServing || {}, t = r.total || {};
    const saved = ((typeof state !== 'undefined' && state.x && state.x.recipes) || []).some((x) => x.sharedFrom === r.id);
    $('soc-r-body').innerHTML = `${r.photo ? `<div class="soc-hero-img"><img src="${photoUrl('recipe', r.id)}" alt="${esc(r.title)}" onerror="this.parentNode.remove()"></div>` : ''}
      <h3 class="font-bold text-xl text-ink">${esc(r.title)}</h3>
      <div class="flex items-center gap-2 mt-2">${k.av(r.author)}<div class="fr-main"><div class="fr-name" style="font-size:13px">${r.mine ? 'أنت' : esc(r.author.name)}</div><div class="fr-small">${r.author.handle ? '<span dir="ltr">@' + esc(r.author.handle) + '</span> · ' : ''}${ago(r.at)} · ${audChip(r.audience, r.mine)}</div></div></div>
      ${r.mine && r.hidden ? `<p class="fr-warn">أُخفيت هذه الوصفة عن الآخرين بعد بلاغات منهم. يمكنك حذفها.</p>` : ''}
      <div class="tile rounded-2xl p-4 mt-3">
        <div class="flex items-end justify-between gap-2"><div><p class="fr-small mb-1">الحصة الواحدة (<span dir="ltr">${n0(r.servingGrams)}</span> جم تقريباً)</p><span class="fr-big">${n0(s.kcal)}</span> <span class="fr-small">سعرة</span></div>
          <span class="fr-small text-left">${n0(r.servings)} ${r.servings === 1 ? 'حصة' : r.servings === 2 ? 'حصتان' : r.servings <= 10 ? 'حصص' : 'حصة'}<br>الوصفة كاملة <b class="text-ink" dir="ltr">${n0(t.kcal)}</b> سعرة</span></div>
        <div class="fr-macros"><div class="fr-macro">بروتين<b>${r1(s.p)}</b></div><div class="fr-macro">كربوهيدرات<b>${r1(s.c)}</b></div><div class="fr-macro">دهون<b>${r1(s.f)}</b></div></div>
        <p class="fr-small mt-2">الأرقام من محرك سُعرة: محسوبة من المكونات بجراماتها، ووزن الوصفة بعد الطبخ <span dir="ltr">${n0(r.cookedWeight)}</span> جم.</p>
      </div>
      <div class="flex gap-2 mt-3">
        <button type="button" class="btn-primary flex-1 rounded-2xl py-3 font-bold flex items-center justify-center gap-2" onclick="Su3rahSocial.logServing()"><svg class="ico"><use href="#i-plus"/></svg>سجّل حصة</button>
        ${r.mine ? '' : `<button type="button" class="btn-ghost flex-1 rounded-2xl py-3 font-bold flex items-center justify-center gap-2" ${saved ? 'disabled style="opacity:.6"' : ''} onclick="Su3rahSocial.saveRecipe()"><svg class="ico"><use href="#i-bookmark"/></svg>${saved ? 'في وصفاتي' : 'احفظها في وصفاتي'}</button>`}
      </div>
      <div class="fr-sec"><h4><svg class="ico"><use href="#i-list"/></svg>المكونات</h4><div class="tile rounded-2xl px-3 py-1">${(r.items || []).map((it) => `<div class="soc-ing"><span>${esc(it.name)}</span><span><span dir="ltr">${n0(it.grams)}</span> ${it.unit === 'ml' ? 'مل' : 'جم'} · <span dir="ltr">${n0(it.kcal)}</span> سعرة</span></div>`).join('')}</div></div>
      ${r.steps ? `<div class="fr-sec"><h4><svg class="ico"><use href="#i-chef"/></svg>الطريقة</h4><div class="tile rounded-2xl p-4 soc-steps">${esc(r.steps)}</div></div>` : ''}
      ${r.mine ? `<button type="button" class="w-full mt-5 text-xs font-bold py-2" style="color:var(--danger)" onclick="Su3rahSocial.delRecipe()">احذف الوصفة المنشورة</button>` : ''}`;
  }
  function logServing() {
    const r = R; if (!r) return;
    const per100 = per100Of(r);
    raise('modal-confirm', 67);
    try {
      openConfirm({ title: r.title, origin: 'recipe', items: [{ name_ar: r.title, name_en: '', grams: n0(r.servingGrams) || 100, state: 'n/a', per100, source: 'recipe', trusted: !!r.trusted,
        sourceName: `وصفة ${r.mine ? 'نشرتها' : r.author.name} (${n0(r.cookedWeight)} جم مطبوخ، ${n0(r.servings)} ${r.servings === 1 ? 'حصة' : 'حصص'})` }] });
    } catch (e) { K().notice('تعذّر فتح التسجيل الآن.'); }
  }
  function saveToMine() {
    const k = K(), r = R; if (!r || r.mine) return;
    try {
      const list = state.x.recipes || (state.x.recipes = []);
      if (list.some((x) => x.sharedFrom === r.id)) { k.toast('هذه الوصفة في وصفاتي من قبل', { icon: 'chef' }); return; }
      const items = (r.items || []).map((it) => ({ name_ar: it.name, name_en: '', grams: it.grams, state: 'n/a', per100: it.per100, source: 'recipe', trusted: !!r.trusted, sourceName: `من وصفة ${r.author.name}` }));
      list.unshift({ id: uid('recipe'), name: r.title, items, cookedWeight: n0(r.cookedWeight), per100: per100Of(r), trusted: !!r.trusted, at: Date.now(), updatedAt: Date.now(), sharedFrom: r.id });
      saveX('recipes');
      try { renderSettingsExtras(); renderRecipePickList(); } catch (_) {}
      k.toast(`حُفظت «${r.title}» في وصفاتي`, { icon: 'chef' });
      paintRecipe();
    } catch (e) { k.notice('تعذّر الحفظ الآن.'); }
  }
  async function delRecipe() {
    const k = K(), r = R; if (!r || !r.mine) return;
    if (!(await yesno({ title: 'حذف الوصفة المنشورة؟', hint: 'تختفي عند الجميع. وصفتك في «وصفاتي» تبقى كما هي.', ok: 'احذفها', cancel: 'تراجع' }))) return;
    const j = await k.api('/recipe-delete', { id: r.id });
    if (j.error) { k.notice(k.errText(j.error)); return; }
    k.toast('حُذفت الوصفة المنشورة', { icon: 'trash' });
    const id = r.id; R = null; forget((x) => x.id === id);
    if (k.onStack('modal-soc-recipe')) k.back();
  }

  // Publish (or edit) a recipe. From «وصفاتي»: pick one, how many servings it makes, steps, a photo and who sees it.
  let PD = null;
  // Recipes saved from someone else's post stay out: those are theirs to publish.
  function myRecipes() { try { return ((state.x && state.x.recipes) || []).filter((x) => !x.sharedFrom); } catch (_) { return []; } }
  function publishRecipe(pickId) {
    const k = K(); if (!k || !ui() || needProfile()) return;
    const list = myRecipes();
    const pick = list.find((x) => x.id === pickId) || list[0] || null;
    PD = { edit: null, pick: pick && pick.id, title: pick ? pick.name : '', servings: pick ? guessServings(pick) : 1, steps: '', photo: '', keepPhoto: false, audience: 'friends' };
    k.setForm({ kind: 'custom', submit: sendRecipe });
    paintPublish(); k.openForm();
  }
  function editRecipe() {
    const k = K(), r = R; if (!r || !r.mine) return;
    PD = { edit: r, pick: null, title: r.title, servings: r.servings || 1, steps: r.steps || '', photo: '', keepPhoto: !!r.photo, audience: r.audience };
    k.setForm({ kind: 'custom', submit: sendRecipe });
    paintPublish(); k.openForm();
  }
  const guessServings = (rec) => Math.max(1, Math.min(20, Math.round((Number(rec.cookedWeight) || 0) / 350) || 1));
  function draftRecipe() {
    const d = PD; if (!d) return null;
    if (d.edit) return { name: d.title, items: d.edit.items.map((it) => ({ name_ar: it.name, grams: it.grams, unit: it.unit, per100: it.per100, source: it.source })), cookedWeight: d.edit.cookedWeight, servings: d.servings, steps: d.steps, trusted: d.edit.trusted };
    const rec = myRecipes().find((x) => x.id === d.pick); if (!rec) return null;
    return { name: d.title || rec.name, items: (rec.items || []).map((it) => ({ name_ar: it.name_ar, grams: it.grams, unit: it.unit, per100: it.per100, source: it.source })), cookedWeight: rec.cookedWeight, servings: d.servings, steps: d.steps, trusted: !!rec.trusted };
  }
  // The same sums the server does, so the preview matches what friends will see.
  function preview() {
    const r = draftRecipe(); if (!r) return '';
    const T = r.items.reduce((a, it) => { const g = Number(it.grams) || 0, p = it.per100 || {}; a.kcal += (p.kcal || 0) * g / 100; a.p += (p.p || 0) * g / 100; a.c += (p.c || 0) * g / 100; a.f += (p.f || 0) * g / 100; a.g += g; return a; }, { kcal: 0, p: 0, c: 0, f: 0, g: 0 });
    const n = Math.max(1, Math.min(50, Math.round(r.servings) || 1)), w = Number(r.cookedWeight) || T.g;
    return `الحصة ≈ <b class="text-ink" dir="ltr">${n0(w / n)}</b> جم: <b class="text-ink" dir="ltr">${n0(T.kcal / n)}</b> سعرة · بروتين <b class="text-ink" dir="ltr">${r1(T.p / n)}</b> · كارب <b class="text-ink" dir="ltr">${r1(T.c / n)}</b> · دهون <b class="text-ink" dir="ltr">${r1(T.f / n)}</b>`;
  }
  function readPublish() {
    if (!PD) return;
    const t = $('soc-rt'), s = $('soc-rs'), st = $('soc-rst');
    if (t) PD.title = t.value; if (s) PD.servings = Math.max(1, Math.min(50, Math.round(Number(String(s.value).replace(/[٠-٩]/g, (c) => '٠١٢٣٤٥٦٧٨٩'.indexOf(c))) || 1))); if (st) PD.steps = st.value;
  }
  function paintPublish() {
    const d = PD; if (!d) return;
    const list = myRecipes();
    const pickHtml = d.edit ? '' : list.length
      ? `<p class="label">من وصفاتي</p><div class="soc-pick">${list.map((x) => `<label class="fr-check" style="align-items:center"><input type="radio" name="soc-pick" ${x.id === d.pick ? 'checked' : ''} onchange="Su3rahSocial.pick(${jsq(x.id)})" /><span class="fr-main"><b>${esc(x.name)}</b><small><span dir="ltr">${n0(x.per100 && x.per100.kcal)}</span> سعرة لكل 100 جم · ${(x.items || []).length} مكونات</small></span></label>`).join('')}</div>
         <button type="button" class="fr-link" style="margin-top:-.2rem" onclick="Su3rahSocial.newRecipe()">+ أنشئ وصفة جديدة في وصفاتي</button>`
      : `<p class="fr-empty mb-3">الوصفة تُنشر من «وصفاتي» لتكون أرقامها محسوبة من المكونات. أنشئ وصفتك الأولى: اكتب مكوناتها بالجرامات، ثم ارجع هنا.</p>
         <button type="button" class="btn-primary w-full rounded-2xl py-3 font-bold mb-2" onclick="Su3rahSocial.newRecipe()">أنشئ وصفة</button>`;
    const ready = d.edit || (list.length && d.pick);
    const ph = d.photo || (d.keepPhoto && d.edit ? photoUrl('recipe', d.edit.id) : '');
    $('frf-body').innerHTML = `<h3 class="font-bold text-lg text-ink mb-1">${d.edit ? 'عدّل الوصفة المنشورة' : 'انشر وصفة'}</h3>
      <p class="text-xs text-muted mb-3">السعرات والماكروز تُحسب من المكونات بجراماتها بمحرك سُعرة، ويحسبها الخادم مرة ثانية.</p>
      ${pickHtml}
      ${ready ? `<label class="label" for="soc-rt">اسم الوصفة</label><input id="soc-rt" class="field w-full mb-3 font-bold" maxlength="60" value="${esc(d.title)}" oninput="Su3rahSocial.pubInput()" />
        <label class="label" for="soc-rs">كم حصة تكفي؟</label><input id="soc-rs" class="field w-full mb-1 font-mono" inputmode="numeric" value="${n0(d.servings)}" oninput="Su3rahSocial.pubInput()" />
        <p class="fr-small mb-3" id="soc-rp">${preview()}</p>
        <label class="label" for="soc-rst">الطريقة (اختياري)</label><textarea id="soc-rst" class="field w-full mb-3" rows="3" maxlength="2000" dir="auto" placeholder="الخطوات باختصار">${esc(d.steps)}</textarea>
        <div class="flex gap-2 mb-3 items-center">${ph ? `<span class="soc-th"><img src="${esc(ph)}" alt=""></span>` : ''}<label class="btn-ghost flex-1 rounded-xl py-2.5 font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"><svg class="ico"><use href="#i-camera"/></svg>${ph ? 'غيّر الصورة' : 'صورة للوصفة (اختياري)'}<input type="file" accept="image/*" class="hidden" onchange="Su3rahSocial.recipePhoto(this)"></label>
          ${ph ? `<button type="button" class="btn-ghost rounded-xl px-4 py-2.5 font-bold text-sm" onclick="Su3rahSocial.recipePhoto(null)">إزالة</button>` : ''}</div>
        <p class="label">من يرى الوصفة</p>${segHtml('recipeAud', d.audience)}
        <button type="submit" class="btn-primary w-full rounded-2xl py-3 font-bold">${d.edit ? 'احفظ التعديل' : 'انشر الوصفة'}</button>` : ''}`;
  }
  function pubInput() { readPublish(); const p = $('soc-rp'); if (p) p.innerHTML = preview(); }
  function pickRecipe(id) { readPublish(); const rec = myRecipes().find((x) => x.id === id); if (!rec || !PD) return; PD.pick = id; PD.title = rec.name; PD.servings = guessServings(rec); paintPublish(); }
  function recipeAud(a) { readPublish(); if (PD) { PD.audience = a === 'public' ? 'public' : 'friends'; paintPublish(); } }
  async function recipePhotoPick(input) {
    if (!PD) return; readPublish();
    if (!input) { PD.photo = ''; PD.keepPhoto = false; PD.removePhoto = true; paintPublish(); return; }
    const f = input.files && input.files[0]; input.value = ''; if (!f) return;
    try { PD.photo = await shrinkPhoto(f); PD.removePhoto = false; } catch (_) { K().notice(K().errText('photo_invalid')); return; }
    paintPublish();
  }
  // «أنشئ وصفة»: the app's own recipe editor, lifted above these pages; when it closes, the new recipe is picked.
  function newRecipe() {
    const k = K(); readPublish();
    const before = new Set(myRecipes().map((x) => x.id));
    k.closeForm();
    raise('modal-recipe', 65, () => {
      const fresh = myRecipes().find((x) => !before.has(x.id));
      if (fresh) publishRecipe(fresh.id);
    });
    try { openRecipeEditor(); } catch (e) { k.notice('تعذّر فتح محرر الوصفات.'); }
  }
  async function sendRecipe() {
    const k = K(), d = PD; if (!d) return;
    readPublish();
    const recipe = draftRecipe();
    if (!recipe || !recipe.items.length) { k.notice(k.errText('recipe_invalid')); return; }
    if (!String(d.title || '').trim()) { k.notice('اكتب اسم الوصفة.'); return; }
    const body = { recipe, audience: d.audience };
    if (d.edit) { body.id = d.edit.id; if (d.photo) body.photo = d.photo; else if (d.removePhoto) body.photo = ''; }
    else if (d.photo) body.photo = d.photo;
    const btn = document.querySelector('#frf-body button[type=submit]'); if (btn) { btn.disabled = true; btn.textContent = 'جارٍ النشر…'; }
    const j = await k.api('/recipe', body);
    if (btn) { btn.disabled = false; btn.textContent = d.edit ? 'احفظ التعديل' : 'انشر الوصفة'; }
    if (j.error) { k.notice(k.errText(j.error)); return; }
    PD = null; k.closeForm();
    k.toast(d.edit ? 'حُفظ التعديل' : d.audience === 'public' ? 'نُشرت وصفتك للكل' : 'نُشرت وصفتك لأصدقائك', { icon: 'chef' });
    feedAt = 0; lists.feed = null; lists.mine = null; if (d.audience === 'public' || (d.edit && d.edit.audience === 'public')) { lists.public = null; pub = null; }
    await loadFeed(); paint();
    if (k.onStack('modal-soc-recipes')) loadList(listTab);
    openRecipe(j.id);
  }

  // A person's recipes on their profile page (what they shared with you or with everyone).
  async function personRecipes(handle, boxId) {
    const k = K(); if (!k || !ui()) return;
    const j = await k.api('/recipes?scope=person&h=' + encodeURIComponent(handle));
    const box = $(boxId); if (!box || j.error || !(j.recipes || []).length) return;
    box.innerHTML = `<div class="fr-sec"><h4><svg class="ico"><use href="#i-chef"/></svg>وصفاته</h4>${j.recipes.slice(0, 6).map((r) => recipeCard(r, false)).join('')}</div>`;
  }

  // For كابتن سُعرة: the posts it may talk about (your own and those shared with you), without photos.
  async function summary() {
    const k = K(); if (!k || !k.me()) return { error: 'unauthorized' };
    await k.load(false); await loadFeed();
    const S = stories();
    return {
      my_stories: S.mine.map((s) => ({ text: s.text, photo: s.photo, audience: s.audience, views: s.views, ends_in_hours: Math.max(0, Math.round((s.expires - Date.now()) / 36e5)) })),
      friends_with_new_stories: S.friends.filter((g) => g.unseen).map((g) => g.name),
      recipes: (feed || []).slice(0, 10).map((r) => ({ title: r.title, by: r.mine ? 'أنت' : r.author.name, audience: r.audience, per_serving: r.perServing, serving_grams: r.servingGrams })),
    };
  }

  window.Su3rahSocial = {
    paint, compose, openMine, openFriends, openPublic, explore, morePublic, mutes: mutesPage, unmute: (h) => mute(h, false), mute: () => mute(),
    viewers, delStory, postMenu, text: setText, bg: setBg, storyAud, storyPhoto: storyPhotoPick,
    recipes: recipesPage, listTab: setListTab, moreList: () => loadList(listTab, true), recipe: openRecipe, logServing, saveRecipe: saveToMine, delRecipe, editRecipe,
    publishRecipe, pick: pickRecipe, pubInput, recipeAud, recipePhoto: recipePhotoPick, newRecipe, personRecipes, summary, cachedFeed: () => feed,
  };
})();
