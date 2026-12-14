/* سُعرة — الأصدقاء (v17.3, pages + profiles v17.7). Loaded after the app script; uses its globals (state, showModal, hideModal, showToast, Ask).
 * - Each person picks a unique @handle; friends are found by it (or by name, unless they hide from search).
 * - Following is a REQUEST: the friend sees it, accepts, and chooses what to share (meals, macros, exercise, photos).
 *   Daily calories and goal are always part of a share. Either side can stop at any time.
 * - Weekly challenges: each person is scored against their own goal only; only daily pass / fail is shared.
 * - Nothing here is stored on the device except a small cache of the last list (su3rah_friends_cache_v1) and the time the
 *   device was last linked for nudges (su3rah_friends_device_v1).
 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // A JS string argument inside an onclick="…" attribute: esc() alone is not enough there, because the browser turns
  // &#39; back into ' before the code runs, so a name like  x');alert(1)//  could break out. JSON-quote it, then escape for the attribute.
  const jsq = (s) => esc(JSON.stringify(String(s == null ? '' : s)));
  const toast = (m, o) => { try { showToast(m, o || {}); } catch (_) {} };
  const notice = (m) => { try { Ask.notice(m); } catch (_) { toast(m); } };
  const CACHE_KEY = 'su3rah_friends_cache_v1', DEVICE_KEY = 'su3rah_friends_device_v1';
  const TIMEOUT = 12000;
  const SHARE_LABELS = { meals: ['الوجبات وأسماؤها وأوقاتها', 'ما أكلته بالتفصيل'], macros: ['البروتين والكربوهيدرات والدهون', 'مع أهداف الماكروز'], exercise: ['الرياضة', 'ونتيجتها على هدف اليوم'], photos: ['صور الوجبات', ''] };
  const KIND_NAMES = { all: 'تقفيل اليوم كله', calories: 'البقاء قرب هدف السعرات', protein: 'إكمال هدف البروتين', both: 'السعرات والبروتين معاً' };
  const EX_NAMES = { walk: 'مشي', run: 'ركض', swim: 'سباحة', gym: 'حديد ومقاومة', bike: 'دراجة', football: 'كرة قدم', hiit: 'تمارين منزلية', other: 'رياضة أخرى' };
  const ERR = {
    handle_taken: 'اسم الحساب هذا مأخوذ، جرّب غيره.',
    handle_invalid: 'اسم الحساب من 3 إلى 20 حرفاً إنجليزياً أو رقماً، يبدأ بحرف، ويجوز فيه _ و .',
    handle_reserved: 'هذا الاسم محجوز، اختر غيره.',
    not_found: 'لم أجد حساباً بهذا الاسم.',
    declined_recently: 'رُفض طلبك قبل قليل. يمكنك الطلب مرة أخرى بعد يوم.',
    too_many_pending: 'عندك طلبات كثيرة بانتظار الرد. انتظر حتى يرد بعضها.',
    profile_required: 'اختر اسم حسابك أولاً.',
    not_friends: 'التحدي يكون مع صديق تتابعه أو يتابعك.',
    challenge_open: 'بينكما تحدٍّ قائم الآن.',
    self: 'هذا حسابك أنت.',
    unfair_goals: 'الفرق بين هدفيكما كبير، والتحدي غير عادل.',
    photo_invalid: 'تعذّر قبول هذه الصورة. جرّب صورة أخرى.',
    group_too_small: 'اختر صديقين على الأقل للتحدي الجماعي.',
    group_too_big: 'التحدي الجماعي حتى 7 أصدقاء معك.',
    group_open_max: 'عندك 3 تحديات جماعية قائمة. أنهِ واحداً أولاً.',
    group_join_closed: 'فات وقت الانضمام: يمكن الانضمام في أول 3 أيام من التحدي.',
    story_empty: 'اكتب شيئاً أو أضف صورة.',
    recipe_invalid: 'الوصفة تحتاج اسماً ومكونات بجراماتها.',
    too_many_posts: 'نشرت كثيراً اليوم. جرّب غداً.',
    invalid_kind: 'تعذّر إكمال الطلب.',
    timeout: 'انتهت مهلة الاتصال، حاول مرة ثانية.',
    offline: 'لا يوجد اتصال بالإنترنت.',
  };
  const errText = (e) => ERR[e] || 'تعذّر إكمال الطلب الآن. حاول بعد قليل.';

  let me = null;           // { sub } from the auth state
  let data = null;         // last overview
  let lastLoad = 0, loading = null, view = null;
  const photoCache = new Map();

  const today = () => { try { return state.todayDate || new Date().toLocaleDateString('en-CA'); } catch (_) { return new Date().toLocaleDateString('en-CA'); } };
  async function api(path, body) {
    if (window.Su3rahFriendsDemo) return window.Su3rahFriendsDemo(path, body);   // preview-only test data (never set in the live app)
    if (navigator.onLine === false) return { error: 'offline' };
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), TIMEOUT);
    const sep = path.includes('?') ? '&' : '?';
    try {
      const r = await fetch('/api/friends' + path + sep + 'today=' + today(), {
        method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', signal: ctrl.signal,
        headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined,
      });
      let j = null; try { j = await r.json(); } catch (_) {}
      if (r.status === 401) { try { window.dispatchEvent(new Event('su3rah-session-expired')); } catch (_) {} return { error: 'unauthorized', status: 401 }; }
      if (!r.ok) return { error: (j && j.error) || 'http_' + r.status, status: r.status };
      return j || {};
    } catch (e) { return { error: ctrl.signal.aborted ? 'timeout' : 'network' }; }
    finally { clearTimeout(t); }
  }

  // ---------------- styles + pages ----------------
  // v17.7: the friends screens are real pages inside سُعرة (their own header with «›» back, sliding in like any app page,
  // and the phone's back button returns). Only the small forms (settings, what a follower sees, a new challenge) are sheets.
  const PAGES = { 'modal-friends': 'الأصدقاء', 'modal-friend-lists': 'المتابعة', 'modal-friend-day': '' };
  function injectUi() {
    if ($('modal-friends')) return;
    const css = document.createElement('style');
    css.textContent = `
      #hdr-friends { position: relative; }
      .fr-page { position: fixed; inset: 0; background: var(--bg); overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; transform: translateX(-100%); transition: transform .3s cubic-bezier(.22,.8,.24,1); }
      .fr-page.in { transform: none; }
      @media (prefers-reduced-motion: reduce) { .fr-page { transition: none; } }
      .fr-pg-head { position: sticky; top: 0; z-index: 3; background: rgb(var(--bg-rgb) / .92); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); padding: calc(env(safe-area-inset-top, 0px) + .6rem) 1.25rem .6rem; border-bottom: 1px solid var(--border); }
      .fr-pg-head > div { max-width: 560px; margin: 0 auto; display: flex; align-items: center; gap: 12px; }
      .fr-pg-head .ui-set-title { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .fr-pg-body { max-width: 560px; margin: 0 auto; padding: 1rem 1.25rem calc(env(safe-area-inset-bottom, 0px) + 2.5rem); }
      .fr-verdict { font-size: 12px; line-height: 1.7; color: var(--text); text-align: center; margin: .5rem .25rem 0; }
      .fr-vs { display: flex; justify-content: center; gap: .75rem; font-size: 11px; color: var(--text-muted); margin-top: .35rem; } .fr-vs b { color: var(--text); direction: ltr; display: inline-block; }
      .fr-warn { font-size: 11px; line-height: 1.6; color: var(--warning); text-align: center; margin-top: .5rem; padding: .45rem .6rem; border-radius: 12px; background: rgb(var(--tint-rgb) / .04); border: 1px solid var(--border); }
      #hdr-friends .fr-dot { position: absolute; top: 5px; left: 5px; width: 9px; height: 9px; border-radius: 99px; background: var(--danger); box-shadow: 0 0 0 2px var(--bg); }
      .fr-sec { margin-top: 1.35rem; }
      .fr-sec > h4 { font-size: 13px; font-weight: 800; color: var(--text-muted); margin: 0 .25rem .55rem; display: flex; align-items: center; gap: .4rem; }
      .fr-row { display: flex; align-items: center; gap: .75rem; padding: .7rem .8rem; border-radius: 16px; background: var(--surface-2); border: 1px solid var(--border); margin-bottom: .5rem; }
      .fr-row.tap { cursor: pointer; } .fr-row.tap:active { transform: scale(.99); }
      .fr-av { position: relative; overflow: hidden; width: 40px; height: 40px; border-radius: 99px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; font-weight: 800; color: var(--primary-ink); background: rgb(var(--primary-rgb) / .14); border: 1px solid rgb(var(--primary-rgb) / .35); }
      .fr-av img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
      .fr-av.lg { width: 60px; height: 60px; font-size: 22px; } .fr-av.xl { width: 92px; height: 92px; font-size: 34px; margin: 0 auto; }
      .fr-main { min-width: 0; flex: 1; }
      .fr-name { font-weight: 800; color: var(--text); font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .fr-sub { font-size: 11px; color: var(--text-muted); direction: ltr; text-align: right; }
      .fr-small { font-size: 11px; color: var(--text-muted); }
      .fr-btn { font-size: 12px; font-weight: 800; padding: .45rem .8rem; border-radius: 12px; white-space: nowrap; }
      .fr-bar { height: 6px; border-radius: 99px; background: rgb(var(--tint-rgb) / .08); overflow: hidden; margin-top: .35rem; }
      .fr-bar > i { display: block; height: 100%; border-radius: 99px; background: var(--ring-gradient); }
      .fr-bar > i.over { background: var(--danger); }
      .fr-empty { font-size: 12px; color: var(--text-muted); padding: .7rem .8rem; border: 1px dashed var(--border-strong); border-radius: 14px; line-height: 1.7; }
      .fr-search { position: relative; } .fr-search svg { position: absolute; top: 50%; right: .85rem; transform: translateY(-50%); color: var(--text-muted); pointer-events: none; }
      .fr-search input { padding-right: 2.5rem; }
      .fr-me { display: flex; align-items: center; gap: 1rem; padding: 1rem; border-radius: 20px; background: var(--surface-2); border: 1px solid var(--border); margin-bottom: .9rem; }
      .fr-avbtn { position: relative; flex-shrink: 0; border-radius: 99px; }
      .fr-cam { position: absolute; bottom: -2px; left: -2px; width: 24px; height: 24px; border-radius: 99px; display: flex; align-items: center; justify-content: center; background: var(--surface-1); border: 1px solid var(--border-strong); color: var(--text); }
      .fr-cam .ico { width: 13px; height: 13px; }
      .fr-counts { display: flex; flex-wrap: wrap; gap: .4rem; margin-top: .55rem; }
      .fr-counts button { font-size: 12px; color: var(--text-muted); padding: .35rem .75rem; border-radius: 99px; background: rgb(var(--tint-rgb) / .05); border: 1px solid var(--border); }
      .fr-counts b { color: var(--text); font-weight: 800; margin-left: .25rem; }
      .fr-chip { display: inline-flex; align-items: center; gap: .25rem; font-size: 11px; font-weight: 800; padding: .2rem .55rem; border-radius: 99px; background: rgb(var(--primary-rgb) / .12); color: var(--primary-ink); white-space: nowrap; }
      .fr-chip .ico { width: 12px; height: 12px; }
      .fr-tabs { display: grid; grid-template-columns: 1fr 1fr; gap: .25rem; padding: .25rem; border-radius: 14px; background: var(--surface-2); border: 1px solid var(--border); margin-bottom: 1rem; }
      .fr-tabs button { padding: .6rem; border-radius: 11px; font-size: 13px; font-weight: 800; color: var(--text-muted); }
      .fr-tabs button.on { background: var(--surface-1); color: var(--text); box-shadow: 0 1px 0 rgb(var(--tint-rgb) / .06), 0 0 0 1px var(--border); }
      .fr-hero { text-align: center; padding: .4rem 0 .2rem; }
      .fr-hero h3 { font-size: 20px; font-weight: 800; color: var(--text); margin-top: .6rem; }
      .fr-link { display: block; width: 100%; text-align: center; font-size: 12px; font-weight: 800; color: var(--text-muted); padding: .6rem; margin-top: .25rem; }
      .fr-week { display: grid; grid-template-columns: repeat(7, 1fr); gap: .35rem; margin: .75rem 0 .25rem; }
      .fr-wd { display: flex; flex-direction: column; align-items: center; gap: .25rem; padding: .4rem 0 .35rem; border-radius: 12px; border: 1px solid transparent; cursor: pointer; background: none; color: var(--text); }
      .fr-wd.sel { border-color: rgb(var(--primary-rgb) / .6); background: rgb(var(--primary-rgb) / .08); }
      .fr-wd .col { width: 14px; height: 54px; border-radius: 8px; background: rgb(var(--tint-rgb) / .07); display: flex; align-items: flex-end; overflow: hidden; }
      .fr-wd .col i { display: block; width: 100%; background: var(--ring-gradient); border-radius: 8px; }
      .fr-wd .col i.over { background: var(--danger); }
      .fr-wd b { font-size: 10px; font-weight: 700; color: var(--text-muted); } .fr-wd small { font-size: 9px; color: var(--text-faint); direction: ltr; }
      .fr-big { font-size: 2rem; font-weight: 800; color: var(--text); line-height: 1; direction: ltr; display: inline-block; }
      .fr-macros { display: grid; grid-template-columns: repeat(3, 1fr); gap: .4rem; margin-top: .6rem; }
      .fr-macro { padding: .5rem; border-radius: 12px; background: rgb(var(--tint-rgb) / .04); border: 1px solid var(--border); font-size: 11px; color: var(--text-muted); text-align: center; }
      .fr-macro b { display: block; font-size: 14px; color: var(--text); direction: ltr; }
      .fr-meal { padding: .7rem .8rem; border-radius: 14px; background: var(--surface-2); border: 1px solid var(--border); margin-bottom: .45rem; }
      .fr-meal .top { display: flex; justify-content: space-between; gap: .5rem; font-weight: 800; font-size: 13px; color: var(--text); }
      .fr-meal .kcal { white-space: nowrap; color: var(--primary-ink); direction: rtl; }
      .fr-meal .items { font-size: 11px; color: var(--text-muted); margin-top: .25rem; line-height: 1.7; }
      .fr-photos { display: flex; gap: .4rem; margin-top: .5rem; } .fr-photos img, .fr-photos span { width: 72px; height: 72px; border-radius: 12px; object-fit: cover; background: rgb(var(--tint-rgb) / .06); display: block; }
      .fr-check { display: flex; align-items: flex-start; gap: .65rem; padding: .65rem .75rem; border-radius: 14px; background: var(--surface-2); border: 1px solid var(--border); margin-bottom: .45rem; cursor: pointer; }
      .fr-check input { width: 18px; height: 18px; margin-top: 2px; accent-color: rgb(var(--primary-rgb)); flex-shrink: 0; }
      .fr-check b { display: block; font-size: 13px; color: var(--text); } .fr-check small { font-size: 11px; color: var(--text-muted); line-height: 1.6; }
      .fr-score { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: .5rem; text-align: center; margin: .5rem 0; }
      .fr-score .pts { font-size: 1.6rem; font-weight: 800; color: var(--text); direction: ltr; }
      .fr-dots { display: flex; justify-content: center; gap: 4px; margin-top: .3rem; direction: rtl; }
      .fr-dots i { width: 9px; height: 9px; border-radius: 99px; background: rgb(var(--tint-rgb) / .12); display: block; } .fr-dots i.on { background: var(--success); } .fr-dots i.miss { background: rgb(var(--danger-rgb) / .55); }
      .fr-dots.tap { gap: 0; } .fr-dots button { width: 17px; height: 24px; padding: 0; display: flex; align-items: center; justify-content: center; background: none; border-radius: 6px; }
      .fr-faces { display: flex; flex-shrink: 0; } .fr-faces .fr-av { width: 30px; height: 30px; font-size: 12px; border: 2px solid var(--bg); } .fr-faces .fr-av + .fr-av { margin-right: -10px; }
      .fr-grow { display: flex; align-items: center; gap: .55rem; padding: .45rem .5rem; border-radius: 12px; }
      .fr-grow.me { background: rgb(var(--primary-rgb) / .07); }
      .fr-grow .fr-av { width: 32px; height: 32px; font-size: 13px; }
      .fr-grow .pts { font-size: 1.15rem; font-weight: 800; color: var(--text); text-align: center; }
      .fr-rank { width: 16px; text-align: center; font-size: 12px; color: var(--text-muted); }
      .fr-grow .fr-dots { margin-top: .2rem; } .fr-grow .fr-dots i.sel { box-shadow: 0 0 0 1.5px var(--bg), 0 0 0 3px rgb(var(--primary-rgb) / .7); }
      .fr-gdays { display: flex; gap: .3rem; overflow-x: auto; margin-top: .6rem; padding-bottom: 2px; scrollbar-width: none; }
      .fr-gdays button { flex-shrink: 0; font-size: 11px; font-weight: 800; padding: .3rem .6rem; border-radius: 99px; color: var(--text-muted); background: rgb(var(--tint-rgb) / .05); border: 1px solid var(--border); }
      .fr-gdays button.on { color: var(--primary-ink); background: rgb(var(--primary-rgb) / .12); border-color: rgb(var(--primary-rgb) / .45); }
      .fr-dots button.sel i { box-shadow: 0 0 0 2px var(--bg), 0 0 0 4px rgb(var(--primary-rgb) / .8); }
    `;
    document.head.appendChild(css);
    const page = (id, z) => `<section id="${id}" class="fr-page hidden" style="z-index:${z}" role="dialog" aria-modal="true" aria-labelledby="${id}-title">
      <header class="fr-pg-head"><div><button type="button" class="ui-set-back" onclick="Su3rahFriends.back()" aria-label="رجوع">›</button><h2 id="${id}-title" class="ui-set-title">${PAGES[id]}</h2><span id="${id}-act"></span></div></header>
      <div class="fr-pg-body" id="${id === 'modal-friends' ? 'fr-body' : id === 'modal-friend-day' ? 'frd-body' : 'frl-body'}"></div></section>`;
    const wrap = document.createElement('div');
    wrap.innerHTML = page('modal-friends', 58) + page('modal-friend-lists', 60) + page('modal-friend-day', 62) +
      `<div id="modal-friend-form" class="hidden fixed inset-0 items-end sm:items-center justify-center sm:p-4 modal-backdrop" style="z-index:68" role="dialog" aria-modal="true" aria-label="إعدادات الأصدقاء" onclick="if(event.target===this) Su3rahFriends.close('modal-friend-form')">
      <div class="glass-modal sheet w-full max-w-md rounded-3xl p-5 sm:p-6 relative max-h-[94vh] overflow-y-auto"><button type="button" onclick="Su3rahFriends.close('modal-friend-form')" class="icon-btn absolute top-5 left-5 !w-9 !h-9" aria-label="إغلاق"><svg class="ico"><use href="#i-x"/></svg></button>
      <form id="frf-form" onsubmit="event.preventDefault(); Su3rahFriends.submitForm()"><div id="frf-body"></div></form></div></div>`;
    while (wrap.firstChild) document.body.appendChild(wrap.firstChild);
  }

  // ---------------- page stack (with the phone's back button) ----------------
  const stack = [];
  let skipPop = 0;
  const formOpen = () => { const f = $('modal-friend-form'); return !!(f && !f.classList.contains('hidden')); };
  const mineOpen = () => stack.length > 0 || formOpen();
  // The app's own sheets recompute «modal-open» (it hides the bottom bar); keep it while a friends page or sheet is open.
  try { const orig = window.syncModalOpen; if (typeof orig === 'function') window.syncModalOpen = function () { orig.apply(this, arguments); if (mineOpen()) document.body.classList.add('modal-open'); }; } catch (_) {}
  function settle() { if (mineOpen()) document.body.classList.add('modal-open'); else { try { syncModalOpen(); } catch (_) { document.body.classList.remove('modal-open'); } } }
  function pageOpen(id, title) {
    injectUi();
    if (title != null) $(id + '-title').textContent = title;
    if (stack.includes(id)) { if (stack[stack.length - 1] !== id) popPages(stack.length - 1 - stack.indexOf(id)); return; }
    const pg = $(id);
    pg.classList.remove('hidden'); void pg.offsetWidth; pg.classList.add('in'); pg.scrollTop = 0;
    stack.push(id);
    try { history.pushState({ frPage: id }, ''); } catch (_) {}
    document.body.classList.add('modal-open');
    const b = pg.querySelector('.ui-set-back'); if (b) setTimeout(() => { try { b.focus({ preventScroll: true }); } catch (_) {} }, 320);
  }
  function hideTop() {
    const id = stack.pop(); if (!id) return;
    const pg = $(id); pg.classList.remove('in');
    setTimeout(() => { if (!stack.includes(id)) pg.classList.add('hidden'); }, 320);
    if (id === 'modal-friend-day') view = null;
  }
  // Close the top n pages. Each open page added one history entry, so go back by the same number.
  function popPages(n) {
    n = Math.min(n, stack.length); if (n <= 0) return;
    for (let i = 0; i < n; i++) hideTop();
    if (history.state && history.state.frPage) { skipPop++; try { history.go(-n); } catch (_) { skipPop--; } }
    settle();
  }
  window.addEventListener('popstate', () => { if (skipPop > 0) { skipPop--; return; } if (stack.length) { hideTop(); settle(); } });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !mineOpen()) return;
    if (formOpen()) closeForm(); else popPages(1);
  });
  function back() { popPages(1); }
  function closeForm() { const m = $('modal-friend-form'); if (!m) return; try { hideModal('modal-friend-form'); } catch (_) { m.classList.add('hidden'); m.classList.remove('flex'); } settle(); }
  function openForm() { injectUi(); { const m = $('modal-friend-form'), h = document.querySelector('#frf-body h3'); if (m) m.setAttribute('aria-label', (h && h.textContent.trim()) || 'الأصدقاء'); } try { showModal('modal-friend-form'); } catch (_) { const m = $('modal-friend-form'); m.classList.remove('hidden'); m.classList.add('flex'); } document.body.classList.add('modal-open'); }
  // Older callers close by id: the form sheet, or a page (and the pages above it).
  function close(id) {
    if (id === 'modal-friend-form') return closeForm();
    const i = stack.indexOf(id); if (i >= 0) popPages(stack.length - i);
  }
  function setAct(id, html) { const a = $(id + '-act'); if (a) a.innerHTML = html || ''; }
  function repaint() {
    if (stack.includes('modal-friends')) render();
    if (stack.includes('modal-friend-lists')) paintLists();
    if (view && stack.includes('modal-friend-day')) paintView();
    paintMe();
  }

  // ---------------- people: photo or initial ----------------
  const initial = (n) => (Array.from(String(n || '؟').trim())[0] || '؟').toUpperCase();
  const avUrl = (h, v) => (window.Su3rahFriendsDemo && window.Su3rahFriendsDemo.avatar) ? window.Su3rahFriendsDemo.avatar(h) : '/api/friends/avatar?h=' + encodeURIComponent(h) + '&v=' + encodeURIComponent(v);   // preview-only test data hook
  const av = (p, size) => `<span class="fr-av ${size || ''}" aria-hidden="true">${esc(initial(p.name || p.handle))}${p.av && p.handle ? `<img src="${avUrl(p.handle, p.av)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</span>`;
  const handleLine = (h) => h ? `<div class="fr-sub">@${esc(h)}</div>` : '';
  const n0 = (v) => Math.round(Number(v) || 0);
  const pct = (a, b) => b > 0 ? Math.min(100, Math.round(a / b * 100)) : 0;
  // Your name is the one in الإعدادات ← الحساب (v17.7); friends see it as you saved it there.
  const cleanNm = (n) => String(n || '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
  function myName() { try { return state.hasSavedName ? cleanNm(state.userName) : ''; } catch (_) { return ''; } }
  const meP = () => { const P = data && data.profile; return P ? { ...P, name: myName() || P.name } : null; };
  const challengeWith = (handle) => (data && data.challenges || []).find((c) => c.them && c.them.handle === handle && (c.status === 'active' || c.status === 'pending'))
    || (data && data.challenges || []).find((c) => c.them && c.them.handle === handle && c.status === 'ended');

  // ---------------- the header photo and the account card ----------------
  function paintMe() {
    const P = meP();
    const url = P && P.av ? avUrl(P.handle, P.av) : '';
    const put = (box, keep) => {
      if (!box) return;
      const old = box.querySelector('img.fr-me-img');
      if (!url) { if (old) old.remove(); return; }
      if (old && old.dataset.src === url) return;
      if (old) old.remove();
      const img = new Image(); img.className = 'fr-me-img'; img.alt = ''; img.dataset.src = url; img.onerror = () => img.remove(); img.src = url;
      box.appendChild(img);
    };
    const hdr = $('hdr-avatar'); if (hdr) put(hdr);
    const ph = $('me-photo');
    if (ph) {
      const inn = $('me-photo-in'); if (inn) inn.textContent = initial(myName() || (P && P.name) || '؟');
      put(ph);
      ph.setAttribute('aria-label', P && P.av ? 'غيّر صورتك الشخصية' : 'أضف صورتك الشخصية');
    }
    const hint = $('me-photo-hint');
    if (hint) hint.innerHTML = !me ? 'سجّل الدخول بجوجل لتضع صورة يراها أصدقاؤك وتظهر أعلى الشاشة.'
      : !P ? 'اختر اسم حسابك في الأصدقاء أولاً (أيقونة الشخص أعلى الشاشة)، ثم ضع صورتك.'
      : P.av ? 'اضغط الصورة لتغييرها. <button type="button" class="underline underline-offset-4 font-bold" style="color:var(--danger)" onclick="Su3rahFriends.removePhoto()">احذف الصورة</button>'
      : 'اضغط الدائرة لتضع صورة يراها أصدقاؤك وتظهر أعلى الشاشة.';
    const hh = $('me-handle');
    if (hh) { hh.classList.toggle('hidden', !P); hh.innerHTML = P ? `اسم حسابك في الأصدقاء: <b class="text-ink" dir="ltr">@${esc(P.handle)}</b>` : ''; }
  }

  // ---------------- main page ----------------
  function paintBadge() {
    const b = $('hdr-friends'); if (b) {
      b.classList.toggle('hidden', !me);
      const n = data ? (data.requests || []).length + (data.challenges || []).filter((c) => c.incoming).length + (data.groups || []).filter((g) => g.can_join).length : 0;
      const dot = b.querySelector('.fr-dot'); if (dot) dot.classList.toggle('hidden', !n);
      b.setAttribute('aria-label', n ? 'الأصدقاء، ' + n + ' بانتظارك' : 'الأصدقاء');
    }
    paintMe();
  }
  async function load(force) {
    if (!me) return null;
    if (loading) return loading;
    if (!force && data && Date.now() - lastLoad < 20000) return data;
    loading = (async () => {
      const j = await api('');
      if (!j.error) { data = j; lastLoad = Date.now(); saveCache(); }
      paintBadge();
      return j;
    })();
    try { return await loading; } finally { loading = null; }
  }
  function saveCache() { try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: lastLoad, sub: me.sub, data })); } catch (_) {} }

  async function openFriends(q) {
    if (!me) {
      notice('الأصدقاء يعملون مع حساب جوجل، حتى تصل طلبات المتابعة إلى صديقك ويرى ما تشاركه.\nسجّل الدخول ثم افتح الأصدقاء من الأيقونة نفسها.');
      try { window.openSignIn(); } catch (_) {}
      return;
    }
    pageOpen('modal-friends');
    if (!data) $('fr-body').innerHTML = `<p class="fr-small mt-3">جارٍ التحميل…</p>`;
    else render();
    const j = await load(true);
    if (j && j.error && !data) { $('fr-body').innerHTML = `<p class="fr-empty mt-3">${esc(errText(j.error))}</p><button type="button" class="btn-ghost w-full rounded-2xl py-3 font-bold mt-3" onclick="Su3rahFriends.open()">حاول مرة أخرى</button>`; return; }
    render(q);
    syncName();
  }

  const sec = (title, icon, html, extra) => html ? `<div class="fr-sec"><h4><svg class="ico"><use href="#i-${icon}"/></svg>${title}${extra || ''}</h4>${html}</div>` : '';
  const mealsWord = (n) => n === 1 ? 'وجبة واحدة' : n === 2 ? 'وجبتان' : n + (n <= 10 ? ' وجبات' : ' وجبة');
  function friendRow(f) {
    const c = challengeWith(f.handle);
    const chip = c && c.status === 'active' ? `<span class="fr-chip"><svg class="ico"><use href="#i-trophy"/></svg><span dir="ltr">${n0(c.me && c.me.points)}–${n0(c.other && c.other.points)}</span></span>` : '';
    return `<div class="fr-row tap" role="button" tabindex="0" onclick="Su3rahFriends.view('${esc(f.id)}')" onkeydown="if(event.key==='Enter')this.click()">${av(f)}
      <div class="fr-main"><div class="flex items-center gap-2"><div class="fr-name">${esc(f.name)}</div>${chip}</div>${handleLine(f.handle)}
        ${f.today ? `<div class="fr-small">اليوم: <b class="text-ink" dir="ltr">${n0(f.today.kcal)}</b> من <span dir="ltr">${n0(f.today.target)}</span> سعرة · ${f.today.meals ? mealsWord(f.today.meals) : 'لم يسجّل بعد'}</div><div class="fr-bar"><i class="${f.today.kcal > f.today.target * 1.05 ? 'over' : ''}" style="width:${pct(f.today.kcal, f.today.target)}%"></i></div>` : ''}
      </div><svg class="ico text-muted"><use href="#i-chev-l"/></svg></div>`;
  }
  function render(q) {
    const body = $('fr-body'); if (!body || !data) return;
    const P = meP();
    if (!P) { setAct('modal-friends', ''); body.innerHTML = setupHtml(); setTimeout(() => { const i = $('fr-handle'); if (i) i.focus(); }, 340); return; }
    setAct('modal-friends', `<button type="button" class="icon-btn !w-10 !h-10" aria-label="إعدادات الأصدقاء" onclick="Su3rahFriends.editProfile()"><svg class="ico"><use href="#i-gear"/></svg></button>`);
    const keepQ = q != null ? q : ($('fr-q') ? $('fr-q').value : ''), keepRes = $('fr-results') ? $('fr-results').innerHTML : '';
    const following = data.following || [], followers = data.followers || [];
    const active = following.filter((f) => f.status === 'active'), pendingOut = following.filter((f) => f.status === 'pending');
    const reqs = (data.requests || []).map((r) => `<div class="fr-row">${av(r)}<div class="fr-main"><div class="fr-name">${esc(r.name)}</div>${handleLine(r.handle)}<div class="fr-small">يريد متابعة يومك</div></div>
      <button type="button" class="btn-primary fr-btn" onclick="Su3rahFriends.accept('${esc(r.id)}')">قبول</button><button type="button" class="btn-ghost fr-btn" onclick="Su3rahFriends.decline('${esc(r.id)}')">رفض</button></div>`).join('');
    const grs = (data.groups || []).filter((g) => g.my_status !== 'invited' || g.can_join)
      .sort((a, b) => (b.can_join ? 1 : 0) - (a.can_join ? 1 : 0)).map(groupHtml).join('');
    const chs = grs + (data.challenges || []).filter((c) => c.status !== 'declined' && c.status !== 'cancelled')
      .sort((a, b) => (b.incoming ? 1 : 0) - (a.incoming ? 1 : 0)).map(challengeHtml).join('');
    const nConn = connections().length;
    const groupBtn = nConn >= 2 ? `<button type="button" class="btn-ghost w-full rounded-2xl py-2.5 font-bold text-sm flex items-center justify-center gap-2 mb-2" onclick="Su3rahFriends.groupForm()"><svg class="ico"><use href="#i-trophy"/></svg>تحدٍّ جماعي مع أكثر من صديق</button>` : '';
    const friends = active.map(friendRow).join('');
    body.innerHTML = `
      <div class="fr-me">
        <button type="button" class="fr-avbtn" onclick="Su3rahFriends.editPhoto()" aria-label="${P.av ? 'غيّر صورتك' : 'أضف صورتك'}">${av(P, 'lg')}<span class="fr-cam"><svg class="ico"><use href="#i-camera"/></svg></span></button>
        <div class="fr-main"><div class="fr-name" style="font-size:16px">${esc(P.name)}</div><div class="fr-sub">@${esc(P.handle)}</div>${P.searchable ? '' : '<div class="fr-small">مخفي من البحث</div>'}
          <div class="fr-counts"><button type="button" onclick="Su3rahFriends.lists('followers')"><b>${followers.length}</b>يتابعونني</button><button type="button" onclick="Su3rahFriends.lists('following')"><b>${active.length}</b>أتابعهم</button></div></div>
      </div>
      <div id="fr-stories"></div>
      <div class="fr-search"><svg class="ico"><use href="#i-search"/></svg><input id="fr-q" class="field w-full" type="search" dir="auto" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="ابحث باسم حساب صديقك" oninput="Su3rahFriends.search(this.value)" enterkeyhint="search" /></div>
      <div id="fr-results"></div>
      ${sec('طلبات المتابعة', 'bell', reqs)}
      ${sec('أصدقائي', 'user', friends || `<p class="fr-empty">ما تتابع أحداً بعد. ابحث عن صديقك باسم حسابه فوق واطلب متابعته، أو أرسل له اسم حسابك من الزر تحت.</p>`)}
      ${sec('التحديات', 'trophy', groupBtn + chs)}
      <div id="fr-recipes"></div>
      ${pendingOut.length ? `<button type="button" class="fr-link" onclick="Su3rahFriends.lists('following')">${pendingOut.length === 1 ? 'طلب متابعة واحد' : pendingOut.length + ' طلبات متابعة'} بانتظار الموافقة ‹</button>` : ''}
      <button type="button" class="btn-ghost w-full rounded-2xl py-3 font-bold mt-4 flex items-center justify-center gap-2" onclick="Su3rahFriends.invite()"><svg class="ico"><use href="#i-share"/></svg>أرسل اسم حسابي لصديق</button>
      <p class="fr-small mt-3 text-center">لا يرى أحد شيئاً من يومك إلا بعد أن تقبل طلبه، وتستطيع إيقاف المشاركة متى شئت.</p>`;
    if (keepQ) { const i = $('fr-q'); i.value = keepQ; if (q != null || !keepRes) search(keepQ, true); else $('fr-results').innerHTML = keepRes; }
    if (chs) verdicts();
    try { if (window.Su3rahSocial) window.Su3rahSocial.paint(); } catch (e) { console.error('[social]', e); }
  }

  // ---------------- followers / following lists ----------------
  let listTab = 'followers';
  function lists(tab) { listTab = tab === 'following' ? 'following' : 'followers'; pageOpen('modal-friend-lists', 'المتابعة'); paintLists(); }
  function setListTab(tab) { listTab = tab === 'following' ? 'following' : 'followers'; paintLists(); }
  function paintLists() {
    const body = $('frl-body'); if (!body || !data) return;
    const following = data.following || [], followers = data.followers || [];
    const byHandle = new Map(following.map((f) => [f.handle, f]));
    const active = following.filter((f) => f.status === 'active');
    const tabs = `<div class="fr-tabs" role="tablist">
      <button type="button" role="tab" aria-selected="${listTab === 'followers'}" class="${listTab === 'followers' ? 'on' : ''}" onclick="Su3rahFriends.listTab('followers')">يتابعونني <span dir="ltr">${followers.length}</span></button>
      <button type="button" role="tab" aria-selected="${listTab === 'following'}" class="${listTab === 'following' ? 'on' : ''}" onclick="Su3rahFriends.listTab('following')">أتابعهم <span dir="ltr">${active.length}</span></button></div>`;
    let html = '';
    if (listTab === 'followers') {
      html = followers.map((f) => {
        const mine = byHandle.get(f.handle);
        const back = !mine ? `<button type="button" class="btn-primary fr-btn" onclick="Su3rahFriends.request(${jsq(f.handle)}, this)">تابِعه</button>`
          : mine.status === 'pending' ? `<span class="fr-small font-bold">طلبتَ متابعته</span>` : '';
        return `<div class="fr-row">${av(f)}<div class="fr-main"><div class="fr-name">${esc(f.name)}</div>${handleLine(f.handle)}<div class="fr-small">يرى: ${esc(shareSummary(f.share))}</div></div>
          <div class="flex flex-col gap-1.5 items-stretch">${back}<button type="button" class="btn-ghost fr-btn" onclick="Su3rahFriends.editShare('${esc(f.id)}')">ماذا يرى</button></div></div>`;
      }).join('') || `<p class="fr-empty">لا أحد يتابعك بعد. حين يطلب صديق متابعتك يظهر طلبه في صفحة الأصدقاء، وتختار أنت ما يراه.</p>`;
    } else {
      html = following.map((f) => f.status === 'pending'
        ? `<div class="fr-row">${av(f)}<div class="fr-main"><div class="fr-name">${esc(f.name)}</div>${handleLine(f.handle)}<div class="fr-small">بانتظار موافقته</div></div><button type="button" class="btn-ghost fr-btn" onclick="Su3rahFriends.remove('${esc(f.id)}', 'cancel')">إلغاء الطلب</button></div>`
        : friendRow(f)).join('') || `<p class="fr-empty">ما تتابع أحداً بعد. ارجع وابحث عن صديقك باسم حسابه.</p>`;
    }
    body.innerHTML = tabs + html;
  }
  function shareSummary(s) {
    if (!s) return '';
    const parts = ['السعرات'];
    if (s.meals) parts.push('الوجبات'); if (s.macros) parts.push('الماكروز'); if (s.exercise) parts.push('الرياضة'); if (s.photos) parts.push('الصور');
    return parts.join('، ');
  }

  // ---------------- your friends profile: setup + settings ----------------
  function setupHtml() {
    const nm = myName();
    const n = nm.toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_.]/g, '');
    const sug = /^[a-z]/.test(n) && n.length >= 3 ? n.slice(0, 20) : '';
    return `<div class="fr-hero"><span class="fr-av xl" aria-hidden="true">${esc(initial(nm || '؟'))}</span></div>
      <p class="text-sm text-ink font-bold text-center mt-3">اختر اسم حساب يبحث به أصدقاؤك عنك</p>
      <p class="fr-small text-center mb-4">${nm ? 'ويرون اسمك «' + esc(nm) + '» كما هو في الإعدادات ← الحساب.' : 'واسمك الظاهر يأتي من الإعدادات ← الحساب.'}</p>
      <form onsubmit="event.preventDefault(); Su3rahFriends.saveProfile(false)">
        <label class="label" for="fr-handle">اسم الحساب</label>
        <div class="relative mb-1"><input id="fr-handle" class="field w-full" dir="ltr" style="padding-left:2rem" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="21" placeholder="abood79" value="${esc(sug)}" /><span class="absolute left-3 top-1/2 -translate-y-1/2 text-muted text-sm">@</span></div>
        <p class="fr-small mb-3">حروف إنجليزية وأرقام، ويجوز _ و . — من 3 إلى 20.</p>
        <label class="fr-check"><input id="fr-searchable" type="checkbox" checked /><span><b>يظهر حسابي في البحث</b><small>إن أوقفته، يصل إليك من يعرف اسم حسابك كاملاً فقط، ولا يرى شيئاً قبل موافقتك.</small></span></label>
        <p id="fr-setup-err" class="text-xs font-bold mb-2" style="color:var(--danger)"></p>
        <button type="submit" class="btn-primary w-full rounded-2xl py-3 font-bold">متابعة</button>
      </form>`;
  }
  async function saveProfile(edit) {
    const handle = $('fr-handle').value.trim().replace(/^@+/, '').toLowerCase();
    const errEl = $('fr-setup-err'); errEl.textContent = '';
    if (!/^[a-z][a-z0-9_.]{2,19}$/.test(handle)) { errEl.textContent = ERR.handle_invalid; return; }
    const body = { handle, searchable: $('fr-searchable').checked }; const nm = myName(); if (nm) body.name = nm;
    const j = await api('/profile', body);
    if (j.error) { errEl.textContent = errText(j.error); return; }
    data = { ...(data || {}), profile: j.profile };
    if (edit) { closeForm(); toast('حُفظ حسابك @' + j.profile.handle, { icon: 'check' }); }
    await load(true); repaint();
  }
  function editProfile() {
    const P = meP(); if (!P) return;
    injectUi(); form = { kind: 'profile' };
    const p = data.prefs || { nudges: true, device: false };
    $('frf-body').innerHTML = `<h3 class="font-bold text-lg text-ink mb-4">إعدادات الأصدقاء</h3>
      <div class="flex items-center gap-3 mb-3">${av(P, 'lg')}<div class="fr-main"><div class="fr-name">${esc(P.name)}</div><div class="fr-small">الاسم والصورة من الإعدادات ← الحساب، ويراهما أصدقاؤك.</div></div></div>
      <div class="flex gap-2 mb-4"><button type="button" class="btn-ghost fr-btn flex-1" onclick="Su3rahFriends.editPhoto()">${P.av ? 'غيّر الصورة' : 'أضف صورة'}</button>
        ${P.av ? `<button type="button" class="btn-ghost fr-btn flex-1" style="color:var(--danger)" onclick="Su3rahFriends.removePhoto()">احذف الصورة</button>` : ''}
        <button type="button" class="btn-ghost fr-btn flex-1" onclick="Su3rahFriends.openAccount()">غيّر الاسم</button></div>
      <label class="label" for="fr-handle">اسم الحساب</label>
      <div class="relative mb-1"><input id="fr-handle" class="field w-full" dir="ltr" style="padding-left:2rem" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="21" value="${esc(P.handle)}" /><span class="absolute left-3 top-1/2 -translate-y-1/2 text-muted text-sm">@</span></div>
      <p class="fr-small mb-3">حروف إنجليزية وأرقام، ويجوز _ و . — من 3 إلى 20.</p>
      <label class="fr-check"><input id="fr-searchable" type="checkbox" ${P.searchable === false ? '' : 'checked'} /><span><b>يظهر حسابي في البحث</b><small>إن أوقفته، يصل إليك من يعرف اسم حسابك كاملاً فقط.</small></span></label>
      <label class="fr-check"><input type="checkbox" ${p.nudges ? 'checked' : ''} onchange="Su3rahFriends.setNudges(this.checked)" /><span><b>تنبيهات ودّية من أصدقائي</b><small>${p.nudges && !p.device ? 'لتصلك، فعّل التذكيرات في الإعدادات على هذا الجهاز.' : 'تصلك إذا أكمل صديق هدف البروتين أو أخذ نقطة التحدي وأنت لم تكمل بعد. مرتين في اليوم على الأكثر، بين الظهر والتاسعة والنصف مساءً.'}</small></span></label>
      <label class="fr-check"><input type="checkbox" ${p.captain === false ? '' : 'checked'} onchange="Su3rahFriends.setCaptain(this.checked)" /><span><b>كابتن سُعرة عند أصدقائي يقرأ وجباتي</b><small>${p.captain === false ? 'متوقف: إذا سأل صديقك كابتنه عن أكلك، يعرف سعرات يومك فقط بلا أسماء الوجبات.' : 'إذا سأل صديقك كابتن سُعرة «شو أكل اليوم؟» يعرض له وجباتك بمكوناتها وكمياتها، في حدود ما تشاركه معه فقط.'}</small></span></label>
      <p id="fr-setup-err" class="text-xs font-bold mb-2" style="color:var(--danger)"></p>
      <div class="flex gap-2 mt-3"><button type="submit" class="btn-primary flex-1 rounded-2xl py-3 font-bold">حفظ</button><button type="button" onclick="Su3rahFriends.close('modal-friend-form')" class="btn-ghost flex-1 rounded-2xl py-3 font-bold">إلغاء</button></div>`;
    openForm();
  }
  async function setNudges(on) {
    const j = await api('/prefs', { nudges: !!on });
    if (j.error) { notice(errText(j.error)); await load(true); return; }
    if (data) data.prefs = { ...(data.prefs || {}), nudges: !!on };
    if (on) { try { localStorage.removeItem(DEVICE_KEY); } catch (_) {} await linkDevice(); await load(true); }
    toast(on ? 'ستصلك تنبيهات الأصدقاء' : 'أوقفت تنبيهات الأصدقاء', { icon: on ? 'bell' : 'check' });
  }
  // Open the friends page, then its settings sheet once the profile has loaded (used by the Captain's «افتح»).
  async function openSettings() {
    if (!me) return openFriends();
    await openFriends();
    for (let i = 0; i < 40 && !meP(); i++) await new Promise((r) => setTimeout(r, 150));
    if (meP()) editProfile();
  }
  // Whether the Captain of people who follow me may read my meal names and items (server: captain_prefs).
  async function setCaptain(on) {
    const j = await api('/prefs', { captain: !!on });
    if (j.error) { notice(errText(j.error)); await load(true); return; }
    if (data) data.prefs = { ...(data.prefs || {}), captain: !!on };
    if (form && form.kind === 'profile') { const box = document.querySelector('#frf-body input[onchange*="setCaptain"]'); const sm = box && box.parentElement.querySelector('small'); if (sm) sm.textContent = on ? 'إذا سأل صديقك كابتن سُعرة «شو أكل اليوم؟» يعرض له وجباتك بمكوناتها وكمياتها، في حدود ما تشاركه معه فقط.' : 'متوقف: إذا سأل صديقك كابتنه عن أكلك، يعرف سعرات يومك فقط بلا أسماء الوجبات.'; }
    toast(on ? 'كابتن أصدقائك يستطيع قراءة وجباتك' : 'أوقفت قراءة كابتن أصدقائك لوجباتك', { icon: 'check' });
  }
  // «غيّر الاسم»: close the friends screens and open الإعدادات ← الحساب, where the name lives.
  function openAccount() {
    closeForm();
    const n = stack.length; if (n) popPages(n);
    setTimeout(() => {
      try { coachOpenSettings('set-account'); } catch (_) { try { switchTab('settings'); } catch (__) {} }
      setTimeout(() => { const i = $('set-name-input'); if (i) try { i.focus({ preventScroll: false }); } catch (_) {} }, 250);
    }, n ? 380 : 0);
  }
  // Keep the name friends see equal to the app's own name.
  async function syncName() {
    const P = data && data.profile, n = myName();
    if (me && P && n && n !== P.name) {
      const j = await api('/profile', { name: n });
      if (!j.error && j.profile && data) { data.profile = j.profile; saveCache(); }
    }
    repaint();
  }

  // ---------------- profile photo ----------------
  function editPhoto() {
    if (!me) { notice('الصورة الشخصية تحتاج تسجيل الدخول بجوجل، حتى يراها أصدقاؤك.'); try { window.openSignIn(); } catch (_) {} return; }
    if (!(data && data.profile)) { notice('اختر اسم حسابك في الأصدقاء أولاً، ثم ضع صورتك.'); openFriends(); return; }
    // The file picker opens only straight from the tap, so nothing is awaited before click().
    let inp = $('fr-photo-input');
    if (!inp) { inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*'; inp.id = 'fr-photo-input'; inp.style.display = 'none'; document.body.appendChild(inp); }
    inp.value = '';
    inp.onchange = () => { const f = inp.files && inp.files[0]; if (f) uploadPhoto(f); };
    inp.click();
  }
  async function squareJpeg(file, size) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
      const w = img.naturalWidth, h = img.naturalHeight, s = Math.min(w, h); if (!s) throw new Error('empty');
      const cv = document.createElement('canvas'); cv.width = cv.height = size;
      const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size, size);
      ctx.drawImage(img, (w - s) / 2, (h - s) / 2, s, s, 0, 0, size, size);
      let d = cv.toDataURL('image/jpeg', 0.82); if (d.length > 110000) d = cv.toDataURL('image/jpeg', 0.65);
      return d;
    } finally { URL.revokeObjectURL(url); }
  }
  async function uploadPhoto(file) {
    if (file.type && !/^image\//.test(file.type)) { notice('اختر صورة.'); return; }
    toast('جارٍ حفظ صورتك…', { icon: 'upload' });
    let d; try { d = await squareJpeg(file, 256); } catch (_) { notice('تعذّر فتح هذه الصورة. جرّب صورة أخرى.'); return; }
    const j = await api('/avatar', { data: d });
    if (j.error) { notice(j.error === 'photo_invalid' || j.error === 'http_413' ? 'تعذّر قبول هذه الصورة. جرّب صورة أخرى.' : errText(j.error)); return; }
    data.profile = { ...data.profile, av: j.av }; saveCache();
    if (formOpen() && form && form.kind === 'profile') editProfile();
    repaint(); toast('حُفظت صورتك، ويراها أصدقاؤك', { icon: 'check' });
  }
  async function removePhoto() {
    if (!(data && data.profile && data.profile.av)) return;
    let ok = true; try { ok = await Ask.yesno({ title: 'حذف صورتك؟', hint: 'يظهر أول حرف من اسمك مكانها.', ok: 'احذفها', cancel: 'تراجع' }); } catch (_) {}
    if (!ok) return;
    const j = await api('/avatar', { data: null });
    if (j.error) { notice(errText(j.error)); return; }
    data.profile = { ...data.profile, av: 0 }; saveCache();
    if (formOpen() && form && form.kind === 'profile') editProfile();
    repaint(); toast('حذفت صورتك', { icon: 'check' });
  }

  // ---------------- search + requests ----------------
  let sTimer = null, sSeq = 0;
  function search(q, now) {
    clearTimeout(sTimer);
    const box = $('fr-results'); if (!box) return;
    q = String(q || '').trim();
    if (q.replace(/^@+/, '').length < 2) { box.innerHTML = ''; return; }
    sTimer = setTimeout(async () => {
      const seq = ++sSeq;
      box.innerHTML = `<p class="fr-small mt-2 px-1">جارٍ البحث…</p>`;
      const j = await api('/search?q=' + encodeURIComponent(q));
      if (seq !== sSeq) return;
      if (j.error) { box.innerHTML = `<p class="fr-empty mt-2">${esc(errText(j.error))}</p>`; return; }
      if (!j.results.length) { box.innerHTML = `<p class="fr-empty mt-2">لا أحد بهذا الاسم. تأكد من اسم الحساب كما يظهر عند صديقك.</p>`; return; }
      box.innerHTML = '<div class="mt-2">' + j.results.map((r) => `<div class="fr-row">${av(r)}<div class="fr-main"><div class="fr-name">${esc(r.name)}</div>${handleLine(r.handle)}</div>
        ${r.state === 'active' ? `<span class="fr-small font-bold">تتابعه</span>` : r.state === 'pending' ? `<span class="fr-small font-bold">بانتظار موافقته</span>` : `<button type="button" class="btn-primary fr-btn" onclick="Su3rahFriends.request('${esc(r.handle)}', this)">اطلب المتابعة</button>`}</div>`).join('') + '</div>';
    }, now ? 0 : 350);
  }
  async function request(handle, btn) {
    if (btn) { btn.disabled = true; btn.textContent = 'جارٍ الإرسال…'; }
    const j = await api('/request', { handle });
    if (j.error) { if (btn) { btn.disabled = false; btn.textContent = 'اطلب المتابعة'; } notice(errText(j.error)); return; }
    if (btn) btn.outerHTML = `<span class="fr-small font-bold">${j.status === 'active' ? 'تتابعه' : 'بانتظار موافقته'}</span>`;
    toast(j.status === 'active' ? 'أنت تتابعه بالفعل' : 'أرسلت الطلب إلى @' + handle + '. حين يقبل يظهر يومه عندك.', { icon: 'check' });
    await load(true); repaint();
  }

  // ---------------- share form (accept / edit) ----------------
  let form = null;
  function shareHtml(share, title, sub, withBack) {
    const s = share || { meals: true, macros: true, exercise: true, photos: false };
    return `<h3 class="font-bold text-lg text-ink mb-1">${title}</h3><p class="text-xs text-muted mb-3">${sub}</p>
      <div class="fr-check" style="cursor:default;opacity:.85"><input type="checkbox" checked disabled /><span><b>السعرات وهدف اليوم</b><small>تظهر دائماً لمن تقبله.</small></span></div>
      ${Object.keys(SHARE_LABELS).map((k) => `<label class="fr-check"><input type="checkbox" data-share="${k}" ${s[k] ? 'checked' : ''} /><span><b>${SHARE_LABELS[k][0]}</b>${SHARE_LABELS[k][1] ? `<small>${SHARE_LABELS[k][1]}</small>` : ''}</span></label>`).join('')}
      ${withBack ? `<label class="fr-check mt-3"><input type="checkbox" id="frf-back" checked /><span><b>واطلب متابعته أنت أيضاً</b><small>يصله طلبك، ويختار هو ما يشاركه.</small></span></label>` : ''}
      <div class="flex gap-2 mt-4"><button type="submit" class="btn-primary flex-1 rounded-2xl py-3 font-bold">${withBack ? 'قبول' : 'حفظ'}</button>
      <button type="button" onclick="Su3rahFriends.close('modal-friend-form')" class="btn-ghost flex-1 rounded-2xl py-3 font-bold">إلغاء</button></div>
      ${withBack ? '' : `<button type="button" class="w-full mt-3 text-xs font-bold py-2" style="color:var(--danger)" onclick="Su3rahFriends.remove('${esc(form && form.id)}', 'stop')">أوقف المشاركة معه</button>`}`;
  }
  function accept(id) {
    const r = (data.requests || []).find((x) => x.id === id); if (!r) return;
    injectUi(); form = { kind: 'accept', id, handle: r.handle };
    $('frf-body').innerHTML = shareHtml(null, 'ماذا يرى ' + esc(r.name) + '؟', 'اختر ما يظهر له من يومك. تستطيع تغييره أو إيقافه لاحقاً.', true);
    openForm();
  }
  function editShare(id) {
    const f = (data.followers || []).find((x) => x.id === id); if (!f) return;
    injectUi(); form = { kind: 'share', id };
    $('frf-body').innerHTML = shareHtml(f.share, 'ماذا يرى ' + esc(f.name) + '؟', '@' + esc(f.handle), false);
    openForm();
  }
  function readShare() { const s = {}; document.querySelectorAll('#frf-body [data-share]').forEach((c) => { s[c.dataset.share] = c.checked; }); return s; }
  async function submitForm() {
    if (!form) return;
    if (form.kind === 'profile') return saveProfile(true);
    if (form.kind === 'challenge') return sendChallenge();
    if (form.kind === 'group') return sendGroup();
    if (form.kind === 'custom' && typeof form.submit === 'function') return form.submit();
    const btn = document.querySelector('#frf-body button[type=submit]'); if (btn) btn.disabled = true;
    const j = form.kind === 'accept'
      ? await api('/respond', { id: form.id, accept: true, share: readShare(), follow_back: !!($('frf-back') && $('frf-back').checked) })
      : await api('/share', { id: form.id, share: readShare() });
    if (btn) btn.disabled = false;
    if (j.error) { notice(errText(j.error)); return; }
    closeForm();
    toast(form.kind === 'accept' ? (j.follow_back === 'pending' ? 'قبلت، وأرسلت له طلب متابعة' : 'قبلت الطلب') : 'حُفظ ما يراه', { icon: 'check' });
    await load(true); repaint();
  }
  async function decline(id) {
    const j = await api('/respond', { id, accept: false });
    if (j.error) { notice(errText(j.error)); return; }
    toast('رفضت الطلب'); await load(true); repaint();
  }
  async function remove(id, why) {
    const msg = why === 'stop' ? 'لن يرى شيئاً من يومك بعد الآن. يستطيع أن يطلب المتابعة مرة أخرى، وتقرر أنت.' : why === 'unfollow' ? 'لن ترى يومه بعد الآن، وتحتاج موافقته إن أردت المتابعة مرة أخرى.' : 'يُلغى طلبك ولا يصله شيء بعد الآن.';
    let ok = true; try { ok = await Ask.yesno({ title: why === 'stop' ? 'إيقاف المشاركة؟' : why === 'unfollow' ? 'إلغاء المتابعة؟' : 'إلغاء الطلب؟', hint: msg, ok: why === 'stop' ? 'أوقف' : 'نعم', cancel: 'تراجع' }); } catch (_) {}
    if (!ok) return;
    const j = await api('/remove', { id });
    if (j.error) { notice(errText(j.error)); return; }
    closeForm(); if (why === 'unfollow') close('modal-friend-day');
    toast(why === 'stop' ? 'أوقفت المشاركة' : why === 'unfollow' ? 'ألغيت المتابعة' : 'ألغيت الطلب');
    await load(true); repaint();
  }
  async function invite() {
    const P = data && data.profile; if (!P) return;
    const url = location.origin + '/?u=' + encodeURIComponent(P.handle);
    const text = 'تابعني في سُعرة: اسم حسابي @' + P.handle + '\nافتح سُعرة ← الأصدقاء ← ابحث عن اسمي، أو افتح الرابط:';
    try { if (navigator.share) { await navigator.share({ title: 'سُعرة', text, url }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text + '\n' + url); toast('نسخت الرسالة، ألصقها لصديقك', { icon: 'copy' }); } catch (_) { notice(text + '\n' + url); }
  }

  // ---------------- a friend's profile: their day and week ----------------
  const DAY_NAMES = ['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
  const dayName = (d) => DAY_NAMES[new Date(d + 'T12:00:00').getDay()];
  const shift = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('en-CA'); };
  function heroHtml(p) {
    const follower = (data && data.followers || []).find((x) => x.handle === p.handle);
    return `<div class="fr-hero">${av(p, 'xl')}<h3>${esc(p.name || '')}</h3>${p.handle ? `<div class="fr-small" dir="ltr">@${esc(p.handle)}</div>` : ''}
      <div class="flex justify-center gap-2 mt-2">${follower ? '<span class="fr-chip">يتابعك</span>' : ''}<span class="fr-chip">تتابعه</span></div></div>`;
  }
  async function openView(id, date, end) {
    const f = (data && data.following || []).find((x) => x.id === id) || {};
    const fresh = !view || view.id !== id;
    pageOpen('modal-friend-day', f.name || 'صديقك');
    if (fresh) { view = null; $('frd-body').innerHTML = heroHtml(f) + `<p class="fr-small mt-6 text-center">جارٍ التحميل…</p>`; }
    const d = date || today();
    const j = await api('/view?id=' + encodeURIComponent(id) + '&date=' + d + (end ? '&end=' + end : ''));
    if (!stack.includes('modal-friend-day')) return;
    if (j.error) { $('frd-body').innerHTML = `<p class="fr-empty mt-8">${esc(j.error === 'not_found' ? 'لم يعد يشارك يومه معك.' : errText(j.error))}</p>`; if (j.error === 'not_found') load(true).then(repaint); return; }
    view = { id, ...j }; paintView();
  }
  function paintView() {
    const v = view; if (!v) return;
    const s = v.share, D = v.day, isToday = v.date === today(), end = v.end || v.date, endToday = end >= today();
    const fr = { ...v.friend, av: v.friend.av || ((data && data.following || []).find((x) => x.id === v.id) || {}).av || 0 };
    $('modal-friend-day-title').textContent = fr.name || 'صديقك';
    const maxDay = v.week.reduce((m, w) => Math.max(m, w.kcal, w.target), 1);
    const week = v.week.map((w) => {
      const h = Math.round(Math.min(1, w.kcal / maxDay) * 100);
      return `<button type="button" class="fr-wd ${w.date === v.date ? 'sel' : ''}" onclick="Su3rahFriends.view('${esc(v.id)}', '${w.date}', '${end}')" aria-label="${dayName(w.date)}: ${n0(w.kcal)} سعرة">
        <b>${dayName(w.date)}</b><span class="col"><i class="${w.kcal > w.target * 1.05 ? 'over' : ''}" style="height:${h}%"></i></span><small>${w.kcal ? n0(w.kcal) : '–'}</small></button>`;
    }).join('');
    const logged = v.week.filter((w) => w.meals);
    const avg = logged.length ? Math.round(logged.reduce((a, w) => a + w.kcal, 0) / logged.length) : 0;
    const near = logged.filter((w) => w.kcal >= w.target * 0.85 && w.kcal <= w.target * 1.05).length;
    const macro = (n, a, b, c) => `<div class="fr-macro">${n}<b>${n0(a)}<span class="fr-small"> / ${n0(b)}</span></b><div class="fr-bar"><i style="width:${pct(a, b)}%;background:var(--${c})"></i></div></div>`;
    const meals = (D.meals || []).map((m, i) => `<div class="fr-meal"><div class="top"><span>${s.meals ? esc(m.title) : 'وجبة ' + (i + 1)}${m.time ? ` <span class="fr-small font-normal" dir="ltr">${esc(m.time)}</span>` : ''}</span><span class="kcal"><span dir="ltr">${n0(m.calories)}</span> سعرة</span></div>
      ${m.items && m.items.length ? `<div class="items">${m.items.map((x) => esc(x.name) + (x.grams ? ` <span dir="ltr">${n0(x.grams)}</span> جم` : '')).join(' · ')}</div>` : ''}
      ${s.macros ? `<div class="items">بروتين <span dir="ltr">${m.protein}</span> · كربوهيدرات <span dir="ltr">${m.carbs}</span> · دهون <span dir="ltr">${m.fats}</span> جم</div>` : ''}
      ${m.photos && m.photos.length ? `<div class="fr-photos">${m.photos.map((p) => `<span data-photo="${esc(p)}"></span>`).join('')}</div>` : ''}</div>`).join('');
    const ex = (D.exercises || []).map((e) => `<div class="fr-row"><svg class="ico text-primary"><use href="#i-dumbbell"/></svg><div class="fr-main"><div class="fr-name" style="font-size:13px">${esc(EX_NAMES[e.kind] || 'رياضة')}${e.minutes ? ` · <span dir="ltr">${e.minutes}</span> دقيقة` : ''}${e.km ? ` · <span dir="ltr">${e.km}</span> كم` : ''}</div></div><span class="fr-small font-bold"><span dir="ltr">${n0(e.kcal)}</span> سعرة</span></div>`).join('');
    const c = challengeWith(fr.handle);
    const follower = (data && data.followers || []).find((x) => x.handle === fr.handle);
    $('frd-body').innerHTML = heroHtml(fr) + `
      ${c ? sec('التحدي بينكما', 'trophy', challengeHtml(c)) : `<button type="button" class="btn-primary w-full rounded-2xl py-3 font-bold mt-4 flex items-center justify-center gap-2" onclick="Su3rahFriends.challenge(${jsq(fr.handle)}, ${jsq(fr.name)})"><svg class="ico"><use href="#i-trophy"/></svg>تحدَّه لأسبوع</button>`}
      <div class="fr-sec"><h4><svg class="ico"><use href="#i-calendar"/></svg>${isToday ? 'يومه' : 'يوم ' + dayName(v.date)}</h4>
      <div class="flex items-center justify-between">
        <button type="button" class="icon-btn !w-9 !h-9" aria-label="الأسبوع السابق" onclick="Su3rahFriends.view('${esc(v.id)}', '${shift(end, -7)}')"><svg class="ico"><use href="#i-chev-r"/></svg></button>
        <span class="fr-small font-bold">${endToday ? 'آخر 7 أيام' : '7 أيام حتى ' + dayName(end) + ' <span dir="ltr">' + end.slice(5).replace('-', '/') + '</span>'}</span>
        <button type="button" class="icon-btn !w-9 !h-9" aria-label="الأسبوع التالي" ${endToday ? 'disabled style="opacity:.35"' : ''} onclick="Su3rahFriends.view('${esc(v.id)}', '${shift(end, 7) > today() ? today() : shift(end, 7)}')"><svg class="ico"><use href="#i-chev-l"/></svg></button>
      </div>
      <div class="fr-week">${week}</div>
      <p class="fr-small text-center mb-3">${logged.length ? `سجّل <b class="text-ink">${logged.length}</b> من 7 أيام · المتوسط <b class="text-ink" dir="ltr">${avg}</b> سعرة · قريب من هدفه في <b class="text-ink">${near}</b> ${near === 1 ? 'يوم' : 'أيام'}` : 'لم يسجّل شيئاً في هذه الأيام.'}</p>
      <div class="tile rounded-2xl p-4">
        <div class="flex items-end justify-between gap-2"><div><p class="fr-small mb-1">${isToday ? 'اليوم' : dayName(v.date)}</p><span class="fr-big">${n0(D.kcal)}</span> <span class="fr-small">من <span dir="ltr">${n0(D.target)}</span> سعرة</span></div>
          ${s.exercise && D.burn ? `<span class="fr-small">رياضة <b class="text-ink" dir="ltr">+${n0(D.burn)}</b></span>` : ''}</div>
        <div class="fr-bar"><i class="${D.kcal > D.target * 1.05 ? 'over' : ''}" style="width:${pct(D.kcal, D.target)}%"></i></div>
        ${s.macros ? `<div class="fr-macros">${macro('بروتين', D.p, D.tp, 'protein')}${macro('كربوهيدرات', D.c, D.tc, 'carbs')}${macro('دهون', D.f, D.tf, 'fats')}</div>` : ''}
      </div></div>
      <div class="fr-sec"><h4><svg class="ico"><use href="#i-utensils"/></svg>الوجبات</h4>${meals || `<p class="fr-empty">لا وجبات مسجّلة في هذا اليوم.</p>`}${s.meals ? '' : `<p class="fr-small mt-1">يشارك السعرات فقط، دون أسماء الوجبات.</p>`}</div>
      ${ex ? `<div class="fr-sec"><h4><svg class="ico"><use href="#i-dumbbell"/></svg>الرياضة</h4>${ex}</div>` : ''}
      ${follower ? `<div class="fr-sec"><div class="fr-row tap" role="button" tabindex="0" onclick="Su3rahFriends.editShare('${esc(follower.id)}')"><svg class="ico text-muted"><use href="#i-eye"/></svg><div class="fr-main"><div class="fr-name" style="font-size:13px">ماذا يرى من يومي</div><div class="fr-small">${esc(shareSummary(follower.share))}</div></div><svg class="ico text-muted"><use href="#i-chev-l"/></svg></div></div>` : ''}
      <div id="frd-recipes"></div>
      <button type="button" class="w-full mt-4 text-xs font-bold py-2 text-muted" onclick="Su3rahFriends.remove('${esc(v.id)}', 'unfollow')">إلغاء المتابعة</button>`;
    try { if (window.Su3rahSocial && fr.handle) window.Su3rahSocial.personRecipes(fr.handle, 'frd-recipes'); } catch (_) {}
    document.querySelectorAll('#frd-body [data-photo]').forEach((el) => loadPhoto(v.id, el));
    if (c) verdicts();
  }
  async function loadPhoto(id, el) {
    const pid = el.dataset.photo;
    let src = photoCache.get(pid);
    if (!src) { const j = await api('/photo?id=' + encodeURIComponent(id) + '&photo=' + encodeURIComponent(pid)); if (j.error || !j.data) return; src = j.data; photoCache.set(pid, src); }
    if (!el.isConnected) return;
    const img = document.createElement('img'); img.src = src; img.alt = 'صورة الوجبة'; img.loading = 'lazy';
    img.onclick = () => { try { Lightbox.imgs = [src]; Lightbox.i = 0; paintLightbox(); const m = $('modal-lightbox'); m.classList.remove('hidden'); m.classList.add('flex'); } catch (_) {} };
    el.replaceWith(img);
  }

  // ---------------- challenges ----------------
  const FAIR_NOTE = {
    strict: 'هدفاكما مختلفان بـ500 سعرة أو أكثر، فالحساب أدق: يكسب اليوم الأقرب لهدفه هو بالنسبة، حتى لو قفّلتما الاثنان.',
    unfair: 'التحدي غير عادل: الفرق بين هدفيكما ألف سعرة أو أكثر. نحسب كل واحد بنسبة من هدفه بدقة، لكن الفرق كبير.',
  };
  const selDay = {};
  function dayIndex(c) {
    const n = c.me && c.me.days ? c.me.days.length : 0; if (!n) return -1;
    const i = selDay[c.id]; return i != null && i >= 0 && i < n ? i : n - 1;
  }
  function pickDay(id, i) { selDay[id] = i; repaint(); }
  function challengeHtml(c) {
    const kind = KIND_NAMES[c.kind] || '';
    const fairWarn = c.fair === 'unfair' ? `<p class="fr-warn">${FAIR_NOTE.unfair}</p>` : '';
    if (c.status === 'pending') return c.incoming
      ? `<div class="tile rounded-2xl p-4 mb-2"><div class="flex items-center gap-3">${av(c.them)}<div class="fr-main"><div class="fr-name">${esc(c.them.name)} يتحداك</div><div class="fr-small">أسبوع: ${kind}، كلٌّ على هدفه</div></div></div>${fairWarn}
          <div class="flex gap-2 mt-3"><button type="button" class="btn-primary flex-1 rounded-xl py-2.5 font-bold text-sm" onclick="Su3rahFriends.challengeAnswer('${esc(c.id)}', true)">قبول</button><button type="button" class="btn-ghost flex-1 rounded-xl py-2.5 font-bold text-sm" onclick="Su3rahFriends.challengeAnswer('${esc(c.id)}', false)">لاحقاً</button></div></div>`
      : `<div class="fr-row">${av(c.them)}<div class="fr-main"><div class="fr-name">تحدٍّ مع ${esc(c.them.name)}</div><div class="fr-small">بانتظار قبوله · ${kind}</div></div><button type="button" class="btn-ghost fr-btn" onclick="Su3rahFriends.challengeEnd('${esc(c.id)}')">إلغاء</button></div>`;
    const isAll = c.kind === 'all';
    const sel = dayIndex(c);
    const dots = (x) => {
      const out = [];
      for (let i = 0; i < c.days; i++) {
        const d = x && x.days[i]; const cls = d ? (d.point ? 'on' : d.logged ? 'miss' : '') : '';
        out.push(isAll && d ? `<button type="button" class="${i === sel ? 'sel' : ''}" aria-label="يوم ${dayName(d.date)}" onclick="event.stopPropagation(); Su3rahFriends.pickDay('${esc(c.id)}', ${i})"><i class="${cls}"></i></button>` : `<i class="${cls}"></i>`);
      }
      return `<div class="fr-dots ${isAll ? 'tap' : ''}">${out.join('')}</div>`;
    };
    const a = c.me ? c.me.points : 0, b = c.other ? c.other.points : 0;
    const x = sel >= 0 ? c.me.days[sel] : null, y = sel >= 0 && c.other ? c.other.days[sel] : null;
    const strict = c.fair === 'strict' || c.fair === 'unfair';
    const isTodaySel = x && x.date === (data && data.today) && c.status === 'active';
    const label = x ? (isTodaySel ? 'اليوم' : 'يوم ' + dayName(x.date)) : '';
    const val = (d) => n0(strict ? d.exact : d.close);
    const vs = isAll && x && y && (x.logged || y.logged)
      ? `<div class="fr-vs"><span>${label}${strict ? ' (بدقة)' : ''}: أنت <b>${val(x)}%</b></span><span>${esc(c.them.name)} <b>${val(y)}%</b></span></div>` : '';
    const line = isAll && x && y ? `<p class="fr-verdict" data-cv="${esc(c.id)}" data-ci="${sel}">${esc(verdictFor(c, sel))}</p>` : '';
    const rule = isAll ? 'من يقفّل يومه كله يكسب اليوم، وإن ما قفّل أحد يكسبه الأقرب لهدفه عند نهايته. اضغط نقطة أي يوم لترى حكمه.' : 'كل يوم تحقق فيه هدفك أنت = نقطة.';
    const head = c.status === 'ended' ? (a > b ? 'فزت بالتحدي' : a < b ? 'فاز ' + esc(c.them.name) : 'تعادل') : 'تحدٍّ مع ' + esc(c.them.name);
    const convert = !isAll && (c.status === 'active' || c.status === 'ended')
      ? `<button type="button" class="btn-ghost w-full rounded-xl py-2.5 font-bold text-xs mt-3" onclick="Su3rahFriends.convertChallenge('${esc(c.id)}')">حوّله إلى «تقفيل اليوم كله» وراجع أيامه</button>` : '';
    return `<div class="tile rounded-2xl p-4 mb-2"><div class="flex justify-between items-center gap-2"><b class="text-sm text-ink">${head}</b><span class="fr-small text-left">${kind}</span></div>
      <div class="fr-score"><div><div class="pts">${a}</div><div class="fr-small">أنت</div>${dots(c.me)}</div><span class="fr-small">مقابل</span><div><div class="pts">${b}</div><div class="fr-small">${esc(c.them.name)}</div>${dots(c.other)}</div></div>
      ${vs}${line}
      ${isAll && c.fair === 'strict' ? `<p class="fr-small text-center mt-2">${FAIR_NOTE.strict}</p>` : ''}${fairWarn}
      <p class="fr-small text-center mt-2">${rule} ${c.status === 'ended' ? 'انتهى في <span dir="ltr">' + esc(String(c.end_day || '').slice(5).replace('-', '/')) + '</span>' : 'ينتهي <span dir="ltr">' + esc(String(c.end_day || '').slice(5).replace('-', '/')) + '</span>'}</p>
      ${convert}
      ${c.status === 'active' ? `<button type="button" class="w-full mt-2 text-[11px] font-bold text-muted" onclick="Su3rahFriends.challengeEnd('${esc(c.id)}')">إنهاء التحدي</button>` : ''}</div>`;
  }
  // The day's verdict on an «all» challenge. Points come only from the score (the same for both people); Gemini only words
  // who did better and why, from closeness % per goal (no food amounts). Without a key, this plain sentence stays.
  const GOAL_NAMES = { cal: 'السعرات', p: 'البروتين', c: 'الكربوهيدرات', f: 'الدهون' };
  const joinAr = (a) => a.length < 2 ? (a[0] || '') : a.slice(0, -1).join('، ') + ' و' + a[a.length - 1];
  function whyParts(x, y, name) {
    const a = x.parts, b = y.parts; if (!a || !b) return '';
    const mine = [], theirs = [];
    for (const k of Object.keys(GOAL_NAMES)) { if (a[k] > b[k] + 4) mine.push(GOAL_NAMES[k]); else if (b[k] > a[k] + 4) theirs.push(GOAL_NAMES[k]); }
    return [mine.length ? 'أنت أقرب في ' + joinAr(mine) : '', theirs.length ? name + ' أقرب في ' + joinAr(theirs) : ''].filter(Boolean).join('، و');
  }
  function verdictFor(c, i) {
    const x = c.me.days[i], y = c.other.days[i], name = c.them.name || 'صديقك';
    const strict = c.fair === 'strict' || c.fair === 'unfair';
    const live = x.date === (data && data.today) && c.status === 'active';
    const why = whyParts(x, y, name), tail = why ? '. ' + why + '.' : '.';
    if (!x.logged && !y.logged) return live ? 'ما سجّل أحد شيئاً بعد اليوم.' : 'ما سجّل أحد في هذا اليوم.';
    if (x.point && y.point) return x.closed && y.closed ? 'قفّلتما الاثنان، ولكل واحد نقطة.' : 'تعادل، ولكل واحد نقطة.';
    if (x.point) return x.closed ? (y.closed ? 'قفّلتما الاثنان، ونقطة اليوم لك لأنك أدق في الوصول لهدفك' + tail : 'قفّلت يومك كله، ونقطة اليوم لك' + tail) : 'ما قفّل أحد، ونقطة اليوم لك لأنك الأقرب لهدفك' + tail;
    if (y.point) return y.closed ? (x.closed ? 'قفّلتما الاثنان، ونقطة اليوم لـ' + name + ' لأنه أدق في الوصول لهدفه' + tail : name + ' قفّل يومه كله، ونقطة اليوم له' + tail) : 'ما قفّل أحد، ونقطة اليوم لـ' + name + ' لأنه الأقرب لهدفه' + tail;
    if (live) {
      if (!x.logged) return name + ' بدأ يومه وأنت ما سجّلت بعد.';
      if (!y.logged) return 'بدأت يومك و' + name + ' ما سجّل بعد.';
      const ax = strict ? x.exact : x.close, ay = strict ? y.exact : y.close;
      return (ax === ay ? 'متعادلان حتى الآن' : ax > ay ? 'أنت الأقرب حتى الآن' : name + ' الأقرب حتى الآن') + tail + ' تُحسب النقطة عند نهاية اليوم إن ما قفّل أحد.';
    }
    return 'تعادلتما في القرب، فلا نقطة لأحد في هذا اليوم.';
  }
  const VKEY = 'su3rah_friends_verdicts';
  let verdictBusy = false;
  async function verdicts() {
    if (verdictBusy || typeof geminiGenerate !== 'function') return;
    let key = ''; try { key = state.apiKey; } catch (_) {}
    if (!key) return;
    let store = {}; try { store = JSON.parse(localStorage.getItem(VKEY) || '{}') || {}; } catch (_) {}
    const done = new Set();
    for (const el of Array.from(document.querySelectorAll('.fr-verdict[data-cv]'))) {
      const c = (data && data.challenges || []).find((z) => z.id === el.dataset.cv); if (!c || c.kind !== 'all') continue;
      const i = Number(el.dataset.ci), x = c.me.days[i], y = c.other.days[i];
      if (!x || !y || (!x.parts && !y.parts)) continue;
      const plain = verdictFor(c, i);
      const sig = [x.date, x.close, y.close, x.exact, y.exact, JSON.stringify(x.parts), JSON.stringify(y.parts), x.point, y.point, c.fair, plain].join('|');
      const k = c.id + ':' + x.date, hit = store[k];
      if (hit && hit.sig === sig) { el.textContent = hit.text; continue; }
      if (done.has(k)) continue; done.add(k);
      verdictBusy = true;
      try {
        const g = (d) => d.parts ? Object.keys(GOAL_NAMES).map((q) => `${GOAL_NAMES[q]} ${d.parts[q]}%`).join('، ') : 'لم يسجّل شيئاً';
        const live = x.date === data.today && c.status === 'active';
        const fairTxt = c.fair === 'unfair' ? ' هدفاهما مختلفان كثيراً (ألف سعرة أو أكثر)، فالحساب بدقة نسبة كل واحد من هدفه.' : c.fair === 'strict' ? ' هدفاهما مختلفان (500 سعرة أو أكثر)، فالحساب بدقة نسبة كل واحد من هدفه.' : '';
        const r = await geminiGenerate({ maxTokens: 400, timeout: 25000,
          messages: [{ role: 'system', content: 'أنت حكم ودّي في تحدٍّ غذائي بين صديقين، كلٌّ على أهدافه هو. الأرقام نسبة قرب كل شخص من هدفه في كل بند (100% = ضمن الهدف)، و«الدقة» قربه من هدفه بالضبط. يوم مليء بالدهون مثلاً يأخذ نسبة منخفضة في الدهون والبروتين حتى لو قفّل السعرات. اكتب جملة أو جملتين بالعربية (30 كلمة على الأكثر) تشرح الحكم الحسابي المعطى كما هو: من كان أفضل ولماذا، وإن كان اليوم ما زال جارياً فما البند الذي يحتاجه كل واحد ليقفّل. لا تغيّر الفائز، ولا تذكر أرقام سعرات أو غرامات. خاطب المستخدم بـ«أنت» وسمِّ صديقه باسمه. بلا مقدمة ولا رموز.' + fairTxt },
            { role: 'user', content: `${live ? 'اليوم (ما زال جارياً)' : 'يوم ' + dayName(x.date) + ' (انتهى)'}.\nأنا: القرب ${x.close}%، الدقة ${x.exact}%${x.closed ? ' (قفّلت كل شيء)' : ''}. ${g(x)}.\n${c.them.name}: القرب ${y.close}%، الدقة ${y.exact}%${y.closed ? ' (قفّل كل شيء)' : ''}. ${g(y)}.\nالحكم الحسابي: ${plain}` }] });
        const text = String(r && r.text || '').replace(/[*#_`>]/g, '').trim().split('\n').filter(Boolean).slice(0, 2).join(' ');
        if (text) {
          store[k] = { sig, text };
          const keys = Object.keys(store); if (keys.length > 60) keys.slice(0, keys.length - 60).forEach((z) => delete store[z]);
          try { localStorage.setItem(VKEY, JSON.stringify(store)); } catch (_) {}
          document.querySelectorAll(`.fr-verdict[data-cv="${c.id}"][data-ci="${i}"]`).forEach((e2) => { e2.textContent = text; });
        }
      } catch (_) { /* keep the plain sentence */ } finally { verdictBusy = false; }
    }
  }
  // An older challenge (calories / protein / both) moves to «all»: every day of it is scored again by the new rule, so days
  // nobody won go to whoever did better. Both players see the new score.
  async function convertChallenge(id) {
    const c = (data.challenges || []).find((x) => x.id === id); if (!c) return;
    let ok = true; try { ok = await Ask.yesno({ title: 'نحوّله إلى «تقفيل اليوم كله»؟', hint: 'أراجع كل أيام التحدي بالحساب الجديد: من قفّل يومه كله يكسب اليوم، وإن ما قفّل أحد يكسبه الأقرب لهدفه. الأيام التي ما فاز فيها أحد تذهب للأفضل.\nيرى ' + (c.them.name || 'صديقك') + ' النتيجة الجديدة أيضاً.', ok: 'حوّله', cancel: 'تراجع' }); } catch (_) {}
    if (!ok) return;
    const j = await api('/challenge-kind', { id, kind: 'all' });
    if (j.error) { notice(errText(j.error)); return; }
    delete selDay[id];
    await load(true); repaint();
    const n = (data.challenges || []).find((x) => x.id === id);
    if (n && n.me) toast('راجعت أيام التحدي: أنت ' + n0(n.me.points) + '، ' + (n.them.name || 'صديقك') + ' ' + n0(n.other.points), { icon: 'trophy' });
  }

  function challengeForm(handle, name) {
    injectUi(); form = { kind: 'challenge', handle, name };
    $('frf-body').innerHTML = `<h3 class="font-bold text-lg text-ink mb-1">تحدَّ ${esc(name)} لأسبوع</h3>
      <p class="text-xs text-muted mb-3">التحدي: تقفيل اليوم كله، يعني السعرات والبروتين والكارب والدهون كلها قريبة من هدفك. كل واحد يُحسب على هدفه هو، فلا يهم من يأكل أكثر.</p>
      <div class="fr-check" style="cursor:default"><svg class="ico text-primary"><use href="#i-trophy"/></svg><span><b>كيف تُكسب النقطة؟</b><small>من يقفّل يومه كله يكسب نقطة اليوم، وإن قفّلتما الاثنان فلكل واحد نقطة. وإن ما قفّل أحد، يكسبها الأقرب لتقفيل كل شي عند نهاية اليوم. الأكثر نقاطاً بعد 7 أيام يفوز.</small></span></div>
      <div class="fr-check" style="cursor:default"><svg class="ico text-primary"><use href="#i-scale"/></svg><span><b>إن اختلف هدفاكما كثيراً</b><small>فرق 500 سعرة أو أكثر: نحسب بدقة أكبر، فيكسب الأدق في الوصول لهدفه حتى لو قفّلتما الاثنان. فرق ألف أو أكثر: ننبّهك أن التحدي غير عادل قبل إرساله.</small></span></div>
      <p class="fr-small mb-1">لا يرى أحدكما من الآخر في التحدي إلا كم قرّب من هدفه (نسبة مئوية)، لا ما أكل.</p>
      <div class="flex gap-2 mt-4"><button type="submit" class="btn-primary flex-1 rounded-2xl py-3 font-bold">أرسل التحدي</button><button type="button" onclick="Su3rahFriends.close('modal-friend-form')" class="btn-ghost flex-1 rounded-2xl py-3 font-bold">إلغاء</button></div>`;
    openForm();
  }
  async function sendChallenge() {
    const btn = document.querySelector('#frf-body button[type=submit]'); if (btn) btn.disabled = true;
    let j = await api('/challenge', { handle: form.handle, kind: 'all' });
    if (j.error === 'unfair_goals') {
      let ok = false; try { ok = await Ask.yesno({ title: 'التحدي غير عادل', hint: 'الفرق بين هدفك وهدف ' + (form.name || 'صديقك') + ' ألف سعرة أو أكثر. نحسب كل واحد بنسبة من هدفه بدقة، لكن الفرق كبير، وسيرى صديقك هذا التنبيه أيضاً.\nترسله على كل حال؟', ok: 'أرسله', cancel: 'تراجع' }); } catch (_) {}
      if (!ok) { if (btn) btn.disabled = false; return; }
      j = await api('/challenge', { handle: form.handle, kind: 'all', confirm_unfair: true });
    }
    if (btn) btn.disabled = false;
    if (j.error) { notice(errText(j.error)); return; }
    closeForm();
    toast(j.fair === 'strict' ? 'أرسلت التحدي. هدفاكما مختلفان، فالحساب سيكون أدق.' : 'أرسلت التحدي. يبدأ الأسبوع يوم يقبله.', { icon: 'trophy' });
    await load(true); repaint();
  }
  async function challengeAnswer(id, yes) {
    const j = await api('/challenge-respond', { id, accept: !!yes });
    if (j.error) { notice(errText(j.error)); return; }
    toast(yes ? 'بدأ التحدي من اليوم' : 'تركت التحدي', { icon: yes ? 'trophy' : 'check' });
    await load(true); repaint();
  }
  async function challengeEnd(id) {
    let ok = true; try { ok = await Ask.yesno({ title: 'إنهاء التحدي؟', hint: 'يتوقف عدّ النقاط لكما.', ok: 'أنهِه', cancel: 'تراجع' }); } catch (_) {}
    if (!ok) return;
    const j = await api('/challenge-end', { id });
    if (j.error) { notice(errText(j.error)); return; }
    await load(true); repaint();
  }

  // ---------------- group challenges (v17.8) ----------------
  // Friends you are connected to either way (you follow them, or they follow you): the people you can invite.
  function connections() {
    const m = new Map();
    for (const f of (data && data.following) || []) if (f.status === 'active' && f.handle) m.set(f.handle, { handle: f.handle, name: f.name, av: f.av });
    for (const f of (data && data.followers) || []) if (f.handle && !m.has(f.handle)) m.set(f.handle, { handle: f.handle, name: f.name, av: f.av });
    return [...m.values()];
  }
  const selG = {};
  function gIndex(g) {
    const p = g.members.find((m) => m.status === 'joined' && m.days.length); const n = p ? p.days.length : 0; if (!n) return -1;
    const i = selG[g.id]; return i != null && i >= 0 && i < n ? i : n - 1;
  }
  function pickGDay(id, i) { selG[id] = i; repaint(); }
  const who2 = (m) => (m.me ? 'أنت' : m.name || 'صديقك');
  const gDate = (d) => dayName(d) + ' <span dir="ltr">' + String(d || '').slice(5).replace('-', '/') + '</span>';
  function groupVerdict(g, i) {
    const players = g.members.filter((m) => m.status === 'joined' && m.days[i]);
    if (!players.length) return '';
    const date = players[0].days[i].date, live = date === (data && data.today) && g.status === 'active';
    const strict = g.fair === 'strict' || g.fair === 'unfair';
    const val = (m) => n0(strict ? m.days[i].exact : m.days[i].close);
    if (!players.some((m) => m.days[i].logged)) return live ? 'ما سجّل أحد شيئاً بعد اليوم.' : 'ما سجّل أحد في هذا اليوم.';
    const win = players.filter((m) => m.days[i].point), closers = players.filter((m) => m.days[i].closed);
    if (win.length && closers.length) {
      const list = joinAr(win.map(who2));
      if (strict && closers.length > win.length) return 'قفّل ' + joinAr(closers.map(who2)) + '، ونقطة اليوم ' + (win.length === 1 && win[0].me ? 'لك لأنك الأدق في الوصول لهدفك.' : 'لـ' + list + (win.length > 1 ? ' لأنهم الأدق في الوصول لأهدافهم.' : ' لأنه الأدق في الوصول لهدفه.'));
      return win.length === 1 ? (win[0].me ? 'قفّلت يومك كله، ونقطة اليوم لك.' : list + ' قفّل يومه كله، ونقطة اليوم له.') : 'قفّل يومه كله: ' + list + '، ولكل واحد نقطة.';
    }
    if (win.length) return 'ما قفّل أحد، ونقطة اليوم ' + (win[0].me ? 'لك لأنك الأقرب لهدفك' : 'لـ' + win[0].name + ' لأنه الأقرب لهدفه') + ' (' + val(win[0]) + '%).';
    if (live) { const best = players.slice().sort((a, b) => val(b) - val(a))[0]; return 'ما قفّل أحد حتى الآن، والأقرب ' + (best.me ? 'أنت' : best.name) + ' (' + val(best) + '%). تُحسب النقطة عند نهاية اليوم إن ما قفّل أحد.'; }
    return 'تعادل في القرب، فلا نقطة لأحد في هذا اليوم.';
  }
  function groupHtml(g) {
    const fairWarn = g.fair === 'unfair' ? `<p class="fr-warn">${FAIR_NOTE.unfair.replace('بين هدفيكما', 'بين أهدافكم')}</p>` : '';
    const others = g.members.filter((m) => !m.me);
    const faces = `<span class="fr-faces">${g.members.slice(0, 5).map((m) => av(m)).join('')}</span>`;
    const end = (d) => '<span dir="ltr">' + esc(String(d || '').slice(5).replace('-', '/')) + '</span>';
    if (g.my_status === 'invited') return `<div class="tile rounded-2xl p-4 mb-2"><div class="flex items-center gap-3">${faces}<div class="fr-main"><div class="fr-name">${esc(g.owner.name)} يدعوك لتحدٍّ جماعي</div><div class="fr-small">مع ${esc(joinAr(others.map((m) => m.name)))}</div></div></div>
      <p class="fr-small mt-2">أسبوع «تقفيل اليوم كله»، وكل واحد يُحسب على هدفه هو. يرى المشاركون نسبة قربك من هدفك ونقاطك فقط، لا ما أكلت.</p>
      <p class="fr-small mt-1">${g.status === 'pending' ? 'يبدأ يوم ينضم أول واحد.' : 'بدأ ' + gDate(g.start_day) + '، ويمكن الانضمام حتى ' + end(g.join_by) + '.'}</p>${fairWarn}
      <div class="flex gap-2 mt-3"><button type="button" class="btn-primary flex-1 rounded-xl py-2.5 font-bold text-sm" onclick="Su3rahFriends.groupAnswer('${esc(g.id)}', true)">انضم</button><button type="button" class="btn-ghost flex-1 rounded-xl py-2.5 font-bold text-sm" onclick="Su3rahFriends.groupAnswer('${esc(g.id)}', false)">لاحقاً</button></div></div>`;
    const waiting = g.members.filter((m) => m.status === 'invited');
    if (g.status === 'pending') return `<div class="fr-row">${faces}<div class="fr-main"><div class="fr-name">تحدٍّ جماعي</div><div class="fr-small">بانتظار انضمام ${esc(joinAr(waiting.map((m) => m.name)))}. يبدأ يوم ينضم أول واحد.</div></div>${g.mine ? `<button type="button" class="btn-ghost fr-btn" onclick="Su3rahFriends.groupLeave('${esc(g.id)}')">إلغاء</button>` : ''}</div>`;
    const sel = gIndex(g);
    const players = g.members.filter((m) => m.status === 'joined').sort((a, b) => b.points - a.points || (a.me ? -1 : 1));
    const strict = g.fair === 'strict' || g.fair === 'unfair';
    const top = players.length ? players[0].points : 0;
    const dates = (players.find((m) => m.days.length) || { days: [] }).days.map((x) => x.date);
    const chips = dates.length > 1 ? `<div class="fr-gdays">${dates.map((d, i) => `<button type="button" class="${i === sel ? 'on' : ''}" onclick="Su3rahFriends.pickGDay('${esc(g.id)}', ${i})">${dayName(d)}</button>`).join('')}</div>` : '';
    const rows = players.map((m, k) => {
      const dd = m.days[sel];
      const dots = Array.from({ length: g.days }, (_, i) => { const x = m.days[i]; return `<i class="${x ? (x.point ? 'on' : x.logged ? 'miss' : '') : ''}${i === sel ? ' sel' : ''}"></i>`; }).join('');
      return `<div class="fr-grow ${m.me ? 'me' : ''}"><b class="fr-rank">${k + 1}</b>${av(m)}<div class="fr-main"><div class="fr-name" style="font-size:13px">${esc(m.me ? 'أنت' : m.name)}${g.status === 'ended' && m.points === top && top > 0 ? ' <svg class="ico text-primary" style="width:14px;height:14px"><use href="#i-trophy"/></svg>' : ''}</div>
        <div class="fr-dots" style="justify-content:flex-start">${dots}</div></div><div class="text-left"><div class="pts" dir="ltr">${m.points}</div>${dd && dd.logged ? `<div class="fr-small" dir="ltr">${n0(strict ? dd.exact : dd.close)}%</div>` : ''}</div></div>`;
    }).join('');
    const winners = players.filter((m) => m.points === top && top > 0);
    const head = g.status === 'ended' ? (winners.length === 1 ? (winners[0].me ? 'فزت بالتحدي الجماعي' : 'فاز ' + esc(winners[0].name)) : winners.length ? 'تعادل في الصدارة' : 'انتهى التحدي الجماعي') : 'تحدٍّ جماعي · ' + players.length + ' مشاركين';
    const line = sel >= 0 ? `<p class="fr-verdict">${esc(groupVerdict(g, sel))}</p>` : '';
    const mine = g.members.find((m) => m.me) || {};
    return `<div class="tile rounded-2xl p-4 mb-2"><div class="flex justify-between items-center gap-2"><b class="text-sm text-ink">${head}</b><span class="fr-small text-left">تقفيل اليوم كله</span></div>
      ${chips}<div class="mt-2">${rows}</div>${line}
      ${waiting.length && g.status === 'active' ? `<p class="fr-small text-center mt-2">لم ينضم بعد: ${esc(joinAr(waiting.map((m) => m.name)))}</p>` : ''}
      ${strict ? `<p class="fr-small text-center mt-2">${g.fair === 'strict' ? 'أهدافكم مختلفة بـ500 سعرة أو أكثر، فالحساب أدق: يكسب الأدق في الوصول لهدفه هو، حتى لو قفّل أكثر من واحد.' : ''}</p>` : ''}${fairWarn}
      <p class="fr-small text-center mt-2">من يقفّل يومه كله يكسب نقطة اليوم، وإن ما قفّل أحد يكسبها الأقرب لهدفه عند نهاية اليوم. ${g.status === 'ended' ? 'انتهى في ' + end(g.end_day) : 'ينتهي ' + end(g.end_day)}</p>
      ${g.status === 'active' && mine.status === 'joined' ? `<button type="button" class="w-full mt-2 text-[11px] font-bold text-muted" onclick="Su3rahFriends.groupLeave('${esc(g.id)}')">${g.mine ? 'إنهاء التحدي للجميع' : 'الخروج من التحدي'}</button>` : ''}</div>`;
  }
  function groupForm(preset) {
    const list = connections();
    if (list.length < 2) { notice('التحدي الجماعي يحتاج صديقين على الأقل تتابعهم أو يتابعونك.'); return; }
    injectUi(); form = { kind: 'group' };
    const pre = new Set([].concat(preset || []));
    $('frf-body').innerHTML = `<h3 class="font-bold text-lg text-ink mb-1">تحدٍّ جماعي لأسبوع</h3>
      <p class="text-xs text-muted mb-3">اختر من 2 إلى 7 أصدقاء. «تقفيل اليوم كله»، وكل واحد يُحسب على هدفه هو. يبدأ الأسبوع يوم ينضم أول واحد، ومن يتأخر ينضم في أول 3 أيام.</p>
      ${list.map((p) => `<label class="fr-check" style="align-items:center"><input type="checkbox" data-gh="${esc(p.handle)}" ${pre.has(p.handle) ? 'checked' : ''} onchange="Su3rahFriends.groupCount()" />${av(p)}<span class="fr-main"><b>${esc(p.name)}</b><small dir="ltr">@${esc(p.handle)}</small></span></label>`).join('')}
      <p id="frg-count" class="fr-small mt-2"></p>
      <div class="fr-check" style="cursor:default"><svg class="ico text-primary"><use href="#i-scale"/></svg><span><b>إن اختلفت أهدافكم كثيراً</b><small>فرق 500 سعرة أو أكثر بين أعلى هدف وأقله: الحساب أدق. ألف أو أكثر: ننبّهك قبل الإرسال أن التحدي غير عادل.</small></span></div>
      <div class="flex gap-2 mt-4"><button type="submit" class="btn-primary flex-1 rounded-2xl py-3 font-bold">أرسل الدعوات</button><button type="button" onclick="Su3rahFriends.close('modal-friend-form')" class="btn-ghost flex-1 rounded-2xl py-3 font-bold">إلغاء</button></div>`;
    groupCount(); openForm();
  }
  function groupPicked() { return Array.from(document.querySelectorAll('#frf-body [data-gh]')).filter((c) => c.checked).map((c) => c.dataset.gh); }
  function groupCount() {
    const n = groupPicked().length, el = $('frg-count'); if (!el) return;
    el.textContent = n < 2 ? 'اختر صديقين على الأقل.' : n > 7 ? 'حتى 7 أصدقاء فقط.' : 'اخترت ' + n + (n <= 10 ? ' أصدقاء' : ' صديقاً') + '، فتكونون ' + (n + 1) + ' في التحدي.';
    el.style.color = n < 2 || n > 7 ? 'var(--danger)' : '';
  }
  async function sendGroup() {
    const handles = groupPicked();
    if (handles.length < 2 || handles.length > 7) { groupCount(); return; }
    const btn = document.querySelector('#frf-body button[type=submit]'); if (btn) btn.disabled = true;
    let j = await api('/group', { handles });
    if (j.error === 'unfair_goals') {
      let ok = false; try { ok = await Ask.yesno({ title: 'التحدي غير عادل', hint: 'الفرق بين أعلى هدف وأقله بينكم ألف سعرة أو أكثر. نحسب كل واحد بنسبة من هدفه بدقة، لكن الفرق كبير، وسيرى أصدقاؤك هذا التنبيه أيضاً.\nترسله على كل حال؟', ok: 'أرسله', cancel: 'تراجع' }); } catch (_) {}
      if (!ok) { if (btn) btn.disabled = false; return; }
      j = await api('/group', { handles, confirm_unfair: true });
    }
    if (btn) btn.disabled = false;
    if (j.error) { const who = j.handle ? ' (@' + j.handle + ')' : ''; notice(errText(j.error) + who); return; }
    closeForm();
    toast('أرسلت الدعوات. يبدأ الأسبوع يوم ينضم أول واحد.', { icon: 'trophy' });
    await load(true); repaint();
  }
  async function groupAnswer(id, yes) {
    const j = await api('/group-respond', { id, accept: !!yes });
    if (j.error) { notice(errText(j.error)); await load(true); repaint(); return; }
    toast(yes ? 'انضممت إلى التحدي الجماعي' : 'تركت الدعوة', { icon: yes ? 'trophy' : 'check' });
    await load(true); repaint();
  }
  async function groupLeave(id) {
    const g = (data && data.groups || []).find((x) => x.id === id); if (!g) return;
    let ok = true; try { ok = await Ask.yesno(g.mine ? { title: 'إنهاء التحدي للجميع؟', hint: 'يتوقف عدّ النقاط لكل المشاركين.', ok: 'أنهِه', cancel: 'تراجع' } : { title: 'الخروج من التحدي؟', hint: 'تخرج أنت فقط، ويكمل الباقون.', ok: 'اخرج', cancel: 'تراجع' }); } catch (_) {}
    if (!ok) return;
    const j = await api('/group-leave', { id });
    if (j.error) { notice(errText(j.error)); return; }
    await load(true); repaint();
  }

  // ---------------- a friend's day for كابتن سُعرة (v17.8) ----------------
  // Finds someone you follow by @handle or name and reads their day through the same view (only what they share).
  function findFollowing(q) {
    const s = String(q || '').trim().replace(/^@+/, '').toLowerCase(); if (!s) return [];
    const act = ((data && data.following) || []).filter((f) => f.status === 'active');
    const exact = act.filter((f) => f.handle === s || String(f.name || '').toLowerCase() === s);
    return exact.length ? exact : act.filter((f) => f.handle.includes(s) || String(f.name || '').toLowerCase().includes(s));
  }
  async function friendDay(q, date) {
    if (!me) return { error: 'unauthorized' };
    await load(false);
    const hits = findFollowing(q);
    if (!hits.length) return { error: 'not_following' };
    if (hits.length > 1) return { error: 'ambiguous', options: hits.slice(0, 5).map((f) => ({ handle: f.handle, name: f.name })) };
    const f = hits[0];
    const t = today(), d = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? date : date === 'yesterday' ? shift(t, -1) : t;
    if (d > t) return { error: 'future' };
    const j = await api('/view?id=' + encodeURIComponent(f.id) + '&date=' + d + '&for=captain');
    if (j.error) return { error: j.error === 'not_found' ? 'not_shared' : j.error };
    const sh = j.share || {}, D = j.day || {};
    const r1 = (v) => Math.round((Number(v) || 0) * 10) / 10;
    const out = { friend: { handle: f.handle, name: f.name }, date: j.date, shares: { meals: !!sh.meals, macros: !!sh.macros, exercise: !!sh.exercise },
      day: { kcal: n0(D.kcal), target: n0(D.target), meals_count: (D.meals || []).length } };
    if (sh.macros) Object.assign(out.day, { protein_g: r1(D.p), carbs_g: r1(D.c), fat_g: r1(D.f), protein_target_g: n0(D.tp), carbs_target_g: n0(D.tc), fat_target_g: n0(D.tf) });
    if (sh.exercise) { if (D.burn) out.day.exercise_kcal = n0(D.burn); if ((D.exercises || []).length) out.day.exercises = D.exercises.map((e) => ({ kind: e.kind, minutes: e.minutes || undefined, km: e.km || undefined, steps: e.steps || undefined, kcal: e.kcal })); }
    // The full meal list (name, time, each item with its amount and calories, and macros when shared) only when the friend
    // shares meals and hasn't turned Captain reading off; otherwise calories per meal and nothing else.
    out.day.meals = (D.meals || []).map((m, i) => sh.meals
      ? { title: m.title, time: m.time || '', kcal: n0(m.calories), ...(sh.macros ? { protein_g: r1(m.protein), carbs_g: r1(m.carbs), fat_g: r1(m.fats) } : {}),
          items: (m.items || []).map((x) => ({ name: x.name, ...(x.grams ? { amount: n0(x.grams), unit: x.unit === 'ml' ? 'مل' : 'جم' } : {}), ...(x.calories ? { kcal: n0(x.calories) } : {}),
            ...(sh.macros && x.protein != null ? { protein_g: x.protein } : {}), ...(sh.macros && x.carbs != null ? { carbs_g: x.carbs } : {}), ...(sh.macros && x.fats != null ? { fat_g: x.fats } : {}) })) }
      : { title: 'وجبة ' + (i + 1), time: m.time || '', kcal: n0(m.calories) });
    if (j.captain_off) out.note = 'captain_off';
    else if (!sh.meals) out.note = 'meals_not_shared';
    return out;
  }

  // ---------------- nudges: link this device to the account (used by the server's friend nudges) ----------------
  async function linkDevice() {
    try {
      if (!me || !('serviceWorker' in navigator)) return;
      const last = JSON.parse(localStorage.getItem(DEVICE_KEY) || '{}');
      if (last.sub === me.sub && Date.now() - (last.at || 0) < 864e5) return;
      const reg = await navigator.serviceWorker.getRegistration(); if (!reg || !reg.pushManager) return;
      const sub = await reg.pushManager.getSubscription(); if (!sub) return;
      const j = await api('/device', { endpoint: sub.endpoint, nudges: true });
      if (!j.error) localStorage.setItem(DEVICE_KEY, JSON.stringify({ sub: me.sub, at: Date.now() }));
    } catch (_) {}
  }

  // ---------------- wiring ----------------
  function onAuth(u) {
    const was = me && me.sub;
    me = u && u.sub ? { sub: u.sub } : null;
    if (!me) { data = null; paintBadge(); if (stack.length) popPages(stack.length); return; }
    if (was !== me.sub) {
      data = null;
      try { const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); if (c && c.sub === me.sub) data = c.data; } catch (_) {}
    }
    paintBadge();
    load(true).then(() => { syncName(); if (pendingQ || openOnLoad) { const q = pendingQ; pendingQ = null; openOnLoad = false; openFriends(q || undefined); } });
    setTimeout(linkDevice, 4000);
  }
  let pendingQ = null, openOnLoad = false;
  try {
    const sp = new URLSearchParams(location.search);
    if (sp.get('friends') === '1') {
      openOnLoad = true;
      const url = new URL(location.href); url.searchParams.delete('friends'); history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    }
  } catch (_) {}
  try {
    const u = new URLSearchParams(location.search).get('u');
    if (u && /^@?[A-Za-z][A-Za-z0-9_.]{2,19}$/.test(u)) {
      pendingQ = '@' + u.replace(/^@+/, '').toLowerCase();
      const url = new URL(location.href); url.searchParams.delete('u'); history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    }
  } catch (_) {}
  window.addEventListener('su3rah-auth', (e) => onAuth(e.detail && e.detail.user));
  if (window.__su3rahAuthState) onAuth(window.__su3rahAuthState.user);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && me) load(false); });
  // Signed out + a shared link: ask to sign in first, then open the search with the name.
  setTimeout(() => { if (pendingQ && !me) { notice('صديقك أرسل لك اسم حسابه ' + pendingQ + ' في سُعرة.\nسجّل الدخول بجوجل، ثم أبحث لك عنه.'); try { window.openSignIn(); } catch (_) {} } }, 2500);

  window.Su3rahFriends = {
    open: (q) => openFriends(q), close, back, lists, listTab: setListTab, setNudges, setCaptain, openSettings, search, request, accept, decline, remove, editShare, submitForm, saveProfile, editProfile, invite,
    view: (id, date, end) => openView(id, date, end), challenge: challengeForm, challengeAnswer, challengeEnd, convertChallenge, pickDay,
    editPhoto, removePhoto, syncName, paintMe, openAccount,
    groupForm, groupCount, groupAnswer, groupLeave, pickGDay,
    // v17.8: a friend's day for كابتن سُعرة (only what that friend shares). q = @handle or name; date = YYYY-MM-DD, 'today' or 'yesterday'.
    friendDay: (q, date) => friendDay(q, date),
    // Plain calls for other parts of the app (e.g. كابتن سُعرة cards). No UI; each resolves to the server's answer or { error }.
    signedIn: () => !!me,
    hasProfile: async () => { const d = await load(false); return !!(d && d.profile); },
    lookup: async (q) => { if (!me) return { error: 'unauthorized' }; q = String(q || '').trim(); if (q.replace(/^@+/, '').length < 2) return { results: [] }; return api('/search?q=' + encodeURIComponent(q)); },
    sendRequest: async (handle) => { if (!me) return { error: 'unauthorized' }; const j = await api('/request', { handle: String(handle || '').replace(/^@+/, '').toLowerCase() }); if (!j.error) await load(true); return j; },
    errorText: (code) => errText(code),
    _state: () => ({ me, data, view }), _auth: onAuth,
    // Shared pieces for social.js (stories + recipes). Not for other callers.
    _kit: { api, esc, av, toast, notice, errText, pageOpen, back, close, popPages, openForm, closeForm, injectUi, load: (f) => load(f), repaint, data: () => data, me: () => me,
      today, dayName, n0, joinAr, meP, onStack: (id) => stack.includes(id), setForm: (f) => { form = f; }, getForm: () => form, avUrl, initial },
  };
})();
