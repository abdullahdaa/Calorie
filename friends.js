/* سُعرة — الأصدقاء (v17.3). Loaded after the app script; uses its globals (state, showModal, hideModal, showToast, Ask).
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

  // ---------------- styles + sheets ----------------
  function injectUi() {
    if ($('modal-friends')) return;
    const css = document.createElement('style');
    css.textContent = `
      #hdr-friends { position: relative; }
      .fr-full { height: 100%; max-height: 100%; border-radius: 0; padding: calc(env(safe-area-inset-top, 0px) + 1.25rem) 1.25rem calc(env(safe-area-inset-bottom, 0px) + 1.5rem); }
      @media (min-width: 640px) { .fr-full { height: auto; max-height: 94vh; padding: 1.5rem; } }
      .fr-x { position: absolute; left: 1.25rem; top: calc(env(safe-area-inset-top, 0px) + 1.25rem); }
      @media (min-width: 640px) { .fr-x { top: 1.25rem; } }
      .fr-verdict { font-size: 12px; line-height: 1.6; color: var(--text); text-align: center; margin: .5rem .25rem 0; }
      .fr-vs { display: flex; justify-content: center; gap: .75rem; font-size: 11px; color: var(--text-muted); margin-top: .35rem; } .fr-vs b { color: var(--text); direction: ltr; display: inline-block; }
      #hdr-friends .fr-dot { position: absolute; top: 5px; left: 5px; width: 9px; height: 9px; border-radius: 99px; background: var(--danger); box-shadow: 0 0 0 2px var(--bg); }
      .fr-sec { margin-top: 1.1rem; }
      .fr-sec > h4 { font-size: 12px; font-weight: 800; color: var(--text-muted); margin: 0 .25rem .5rem; display: flex; align-items: center; gap: .4rem; }
      .fr-row { display: flex; align-items: center; gap: .75rem; padding: .7rem .8rem; border-radius: 16px; background: var(--surface-2); border: 1px solid var(--border); margin-bottom: .5rem; }
      .fr-row.tap { cursor: pointer; } .fr-row.tap:active { transform: scale(.99); }
      .fr-av { width: 40px; height: 40px; border-radius: 99px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; font-weight: 800; color: var(--primary-ink); background: rgb(var(--primary-rgb) / .14); border: 1px solid rgb(var(--primary-rgb) / .35); }
      .fr-main { min-width: 0; flex: 1; }
      .fr-name { font-weight: 800; color: var(--text); font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .fr-sub { font-size: 11px; color: var(--text-muted); direction: ltr; text-align: right; }
      .fr-small { font-size: 11px; color: var(--text-muted); }
      .fr-btn { font-size: 12px; font-weight: 800; padding: .45rem .8rem; border-radius: 12px; white-space: nowrap; }
      .fr-bar { height: 6px; border-radius: 99px; background: rgb(var(--tint-rgb) / .08); overflow: hidden; margin-top: .35rem; }
      .fr-bar > i { display: block; height: 100%; border-radius: 99px; background: var(--ring-gradient); }
      .fr-bar > i.over { background: var(--danger); }
      .fr-empty { font-size: 12px; color: var(--text-muted); padding: .6rem .8rem; border: 1px dashed var(--border-strong); border-radius: 14px; }
      .fr-search { position: relative; } .fr-search svg { position: absolute; top: 50%; right: .85rem; transform: translateY(-50%); color: var(--text-muted); pointer-events: none; }
      .fr-search input { padding-right: 2.5rem; }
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
      .fr-check b { display: block; font-size: 13px; color: var(--text); } .fr-check small { font-size: 11px; color: var(--text-muted); }
      .fr-score { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: .5rem; text-align: center; margin: .5rem 0; }
      .fr-score .pts { font-size: 1.6rem; font-weight: 800; color: var(--text); direction: ltr; }
      .fr-dots { display: flex; justify-content: center; gap: 4px; margin-top: .3rem; } .fr-dots i { width: 9px; height: 9px; border-radius: 99px; background: rgb(var(--tint-rgb) / .12); } .fr-dots i.on { background: var(--success); } .fr-dots i.miss { background: rgb(var(--danger-rgb) / .55); }
    `;
    document.head.appendChild(css);
    const sheet = (id, z, inner, label, full) => full
      // Full screen on phones (v17.6): the whole page, with room for the notch; a tall centred card on wide screens.
      ? `<div id="${id}" class="hidden fixed inset-0 items-stretch sm:items-center justify-center sm:p-4 modal-backdrop" style="z-index:${z}" role="dialog" aria-modal="true" aria-label="${label}" onclick="if(event.target===this) Su3rahFriends.close('${id}')">
      <div class="glass-modal fr-full w-full sm:max-w-lg sm:rounded-3xl relative overflow-y-auto">${inner}</div></div>`
      : `<div id="${id}" class="hidden fixed inset-0 items-end sm:items-center justify-center sm:p-4 modal-backdrop" style="z-index:${z}" role="dialog" aria-modal="true" aria-label="${label}" onclick="if(event.target===this) Su3rahFriends.close('${id}')">
      <div class="glass-modal sheet w-full max-w-md rounded-3xl p-5 sm:p-6 relative max-h-[94vh] overflow-y-auto">${inner}</div></div>`;
    const close = (id, full) => `<button type="button" onclick="Su3rahFriends.close('${id}')" class="icon-btn ${full ? 'fr-x' : 'absolute top-5 left-5'} !w-9 !h-9" aria-label="إغلاق"><svg class="ico"><use href="#i-x"/></svg></button>`;
    const wrap = document.createElement('div');
    wrap.innerHTML =
      sheet('modal-friends', 58, close('modal-friends', true) + `<h3 class="font-bold text-lg text-ink mb-1">الأصدقاء</h3><div id="fr-body"></div>`, 'الأصدقاء', true) +
      sheet('modal-friend-day', 61, close('modal-friend-day', true) + `<div id="frd-body"></div>`, 'يوم صديقك', true) +
      sheet('modal-friend-form', 64, close('modal-friend-form') + `<form id="frf-form" onsubmit="event.preventDefault(); Su3rahFriends.submitForm()"><div id="frf-body"></div></form>`, 'إعدادات الصديق');
    while (wrap.firstChild) document.body.appendChild(wrap.firstChild);
  }
  // The app's own sheets recompute «modal-open» (it hides the bottom bar); keep it while a friends sheet is open.
  const MINE = ['modal-friends', 'modal-friend-day', 'modal-friend-form'];
  const mineOpen = () => MINE.some((x) => $(x) && !$(x).classList.contains('hidden'));
  try { const orig = window.syncModalOpen; if (typeof orig === 'function') window.syncModalOpen = function () { orig.apply(this, arguments); if (mineOpen()) document.body.classList.add('modal-open'); }; } catch (_) {}
  function open(id) { injectUi(); try { showModal(id); } catch (_) { const m = $(id); m.classList.remove('hidden'); m.classList.add('flex'); } document.body.classList.add('modal-open'); }
  function close(id) {
    const m = $(id); if (!m) return;
    try { hideModal(id); } catch (_) { m.classList.add('hidden'); m.classList.remove('flex'); }
    if (mineOpen()) document.body.classList.add('modal-open'); else { try { syncModalOpen(); } catch (_) { document.body.classList.remove('modal-open'); } }
  }

  const initial = (n) => (Array.from(String(n || '؟').trim())[0] || '؟').toUpperCase();
  const av = (p) => `<span class="fr-av" aria-hidden="true">${esc(initial(p.name || p.handle))}</span>`;
  const handleLine = (h) => h ? `<div class="fr-sub">@${esc(h)}</div>` : '';
  const n0 = (v) => Math.round(Number(v) || 0);
  const pct = (a, b) => b > 0 ? Math.min(100, Math.round(a / b * 100)) : 0;

  // ---------------- main sheet ----------------
  function paintBadge() {
    const b = $('hdr-friends'); if (!b) return;
    b.classList.toggle('hidden', !me);
    const n = data ? (data.requests || []).length + (data.challenges || []).filter((c) => c.incoming).length : 0;
    const dot = b.querySelector('.fr-dot'); if (dot) dot.classList.toggle('hidden', !n);
    b.setAttribute('aria-label', n ? 'الأصدقاء، ' + n + ' بانتظارك' : 'الأصدقاء');
  }
  async function load(force) {
    if (!me) return null;
    if (loading) return loading;
    if (!force && data && Date.now() - lastLoad < 20000) return data;
    loading = (async () => {
      const j = await api('');
      if (!j.error) { data = j; lastLoad = Date.now(); try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: lastLoad, sub: me.sub, data: j })); } catch (_) {} }
      paintBadge();
      return j;
    })();
    try { return await loading; } finally { loading = null; }
  }

  async function openFriends(q) {
    if (!me) {
      notice('الأصدقاء يعملون مع حساب جوجل، حتى تصل طلبات المتابعة إلى صديقك ويرى ما تشاركه.\nسجّل الدخول ثم افتح الأصدقاء من الأيقونة نفسها.');
      try { window.openSignIn(); } catch (_) {}
      return;
    }
    injectUi(); open('modal-friends');
    if (!data) $('fr-body').innerHTML = `<p class="fr-small mt-3">جارٍ التحميل…</p>`;
    else render();
    const j = await load(true);
    if (j && j.error && !data) { $('fr-body').innerHTML = `<p class="fr-empty mt-3">${esc(errText(j.error))}</p><button type="button" class="btn-ghost w-full rounded-2xl py-3 font-bold mt-3" onclick="Su3rahFriends.open()">حاول مرة أخرى</button>`; return; }
    render(q);
  }

  function render(q) {
    const body = $('fr-body'); if (!body || !data) return;
    const P = data.profile;
    if (!P) { body.innerHTML = setupHtml(); setTimeout(() => { const i = $('fr-handle'); if (i) i.focus(); }, 60); return; }
    const sec = (title, icon, html) => html ? `<div class="fr-sec"><h4><svg class="ico"><use href="#i-${icon}"/></svg>${title}</h4>${html}</div>` : '';
    const reqs = (data.requests || []).map((r) => `<div class="fr-row">${av(r)}<div class="fr-main"><div class="fr-name">${esc(r.name)}</div>${handleLine(r.handle)}<div class="fr-small">يريد متابعة يومك</div></div>
      <button type="button" class="btn-primary fr-btn" onclick="Su3rahFriends.accept('${esc(r.id)}')">قبول</button><button type="button" class="btn-ghost fr-btn" onclick="Su3rahFriends.decline('${esc(r.id)}')">رفض</button></div>`).join('');
    const chs = (data.challenges || []).filter((c) => c.status !== 'declined' && c.status !== 'cancelled').map(challengeHtml).join('');
    const fol = (data.following || []).map((f) => f.status === 'pending'
      ? `<div class="fr-row">${av(f)}<div class="fr-main"><div class="fr-name">${esc(f.name)}</div>${handleLine(f.handle)}<div class="fr-small">بانتظار موافقته</div></div><button type="button" class="btn-ghost fr-btn" onclick="Su3rahFriends.remove('${esc(f.id)}', 'cancel')">إلغاء الطلب</button></div>`
      : `<div class="fr-row tap" role="button" tabindex="0" onclick="Su3rahFriends.view('${esc(f.id)}')">${av(f)}<div class="fr-main"><div class="fr-name">${esc(f.name)}</div>${handleLine(f.handle)}
          ${f.today ? `<div class="fr-small">اليوم: <b class="text-ink" dir="ltr">${n0(f.today.kcal)}</b> من <span dir="ltr">${n0(f.today.target)}</span> سعرة · ${f.today.meals ? (f.today.meals === 1 ? 'وجبة واحدة' : f.today.meals === 2 ? 'وجبتان' : f.today.meals + (f.today.meals <= 10 ? ' وجبات' : ' وجبة')) : 'لم يسجّل بعد'}</div><div class="fr-bar"><i class="${f.today.kcal > f.today.target * 1.05 ? 'over' : ''}" style="width:${pct(f.today.kcal, f.today.target)}%"></i></div>` : ''}
        </div><svg class="ico text-muted"><use href="#i-chev-l"/></svg></div>`).join('');
    const fws = (data.followers || []).map((f) => `<div class="fr-row">${av(f)}<div class="fr-main"><div class="fr-name">${esc(f.name)}</div>${handleLine(f.handle)}<div class="fr-small">يرى: ${esc(shareSummary(f.share))}</div></div>
      <button type="button" class="btn-ghost fr-btn" onclick="Su3rahFriends.editShare('${esc(f.id)}')">ماذا يرى</button></div>`).join('');
    body.innerHTML = `
      <div class="flex items-center flex-wrap gap-x-3 gap-y-1 mb-3 pl-12"><p class="fr-small">حسابك: <b class="text-ink" dir="ltr">@${esc(P.handle)}</b>${P.searchable ? '' : ' · مخفي من البحث'}</p>
        <button type="button" class="text-[11px] text-primary font-bold underline underline-offset-4" onclick="Su3rahFriends.editProfile()">تعديل</button></div>
      <div class="fr-search"><svg class="ico"><use href="#i-search"/></svg><input id="fr-q" class="field w-full" type="search" dir="auto" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="ابحث باسم حساب صديقك" oninput="Su3rahFriends.search(this.value)" enterkeyhint="search" /></div>
      <div id="fr-results"></div>
      ${sec('طلبات المتابعة', 'bell', reqs)}
      ${sec('التحديات', 'trophy', chs)}
      ${sec('أتابعهم', 'eye', fol || `<p class="fr-empty">ابحث عن صديقك باسم حسابه واطلب متابعته. يرى طلبك، ويختار ما يشاركه معك.</p>`)}
      ${sec('يرون يومي', 'user', fws)}
      ${(data.following || []).some((f) => f.status === 'active') ? nudgeHtml() : ''}
      <button type="button" class="btn-ghost w-full rounded-2xl py-3 font-bold mt-4 flex items-center justify-center gap-2" onclick="Su3rahFriends.invite()"><svg class="ico"><use href="#i-share"/></svg>أرسل اسم حسابي لصديق</button>
      <p class="fr-small mt-3 text-center">لا يرى أحد شيئاً من يومك إلا بعد أن تقبل طلبه، وتستطيع إيقاف المشاركة متى شئت.</p>`;
    if (q) { const i = $('fr-q'); i.value = q; search(q, true); }
    if (chs) verdicts();
  }
  function nudgeHtml() {
    const p = data.prefs || { nudges: true, device: false };
    const hint = p.nudges && !p.device
      ? 'لتصلك، فعّل التذكيرات في الإعدادات على هذا الجهاز.'
      : 'تصلك إذا أكمل صديق هدف البروتين أو أخذ نقطة التحدي وأنت لم تكمل بعد. مرتين في اليوم على الأكثر، بين الظهر والتاسعة والنصف مساءً.';
    return `<label class="fr-check mt-4"><input type="checkbox" ${p.nudges ? 'checked' : ''} onchange="Su3rahFriends.setNudges(this.checked)" /><span><b>تنبيهات ودّية من أصدقائي</b><small>${hint}</small></span></label>`;
  }
  async function setNudges(on) {
    const j = await api('/prefs', { nudges: !!on });
    if (j.error) { notice(errText(j.error)); await load(true); render(); return; }
    if (data) data.prefs = { ...(data.prefs || {}), nudges: !!on };
    if (on) { try { localStorage.removeItem(DEVICE_KEY); } catch (_) {} await linkDevice(); await load(true); render(); }
    else render();
    toast(on ? 'ستصلك تنبيهات الأصدقاء' : 'أوقفت تنبيهات الأصدقاء', { icon: on ? 'bell' : 'check' });
  }
  function shareSummary(s) {
    if (!s) return '';
    const parts = ['السعرات'];
    if (s.meals) parts.push('الوجبات'); if (s.macros) parts.push('الماكروز'); if (s.exercise) parts.push('الرياضة'); if (s.photos) parts.push('الصور');
    return parts.join('، ');
  }

  function setupHtml(edit) {
    const P = (data && data.profile) || {};
    let sug = '';
    if (!edit) { let n0 = ''; try { n0 = state.hasSavedName ? state.userName : ''; } catch (_) {} const n = String(n0 || '').toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_.]/g, ''); if (/^[a-z]/.test(n) && n.length >= 3) sug = n.slice(0, 20); }
    let nm = P.name || ''; if (!nm) { try { nm = state.hasSavedName ? state.userName : ''; } catch (_) {} }
    return `<p class="text-xs text-muted mb-3">${edit ? 'غيّر اسم حسابك أو اسمك الظاهر.' : 'اختر اسم حساب فريداً يبحث به أصدقاؤك عنك.'}</p>
      <form onsubmit="event.preventDefault(); Su3rahFriends.saveProfile(${edit ? 'true' : 'false'})">
        <label class="label" for="fr-handle">اسم الحساب</label>
        <div class="relative mb-1"><input id="fr-handle" class="field w-full" dir="ltr" style="padding-left:2rem" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="21" placeholder="abood79" value="${esc(P.handle || sug)}" /><span class="absolute left-3 top-1/2 -translate-y-1/2 text-muted text-sm">@</span></div>
        <p class="fr-small mb-3">حروف إنجليزية وأرقام، ويجوز _ و . — من 3 إلى 20.</p>
        <label class="label" for="fr-name">اسمك كما يراه أصدقاؤك</label>
        <input id="fr-name" class="field w-full mb-3" dir="auto" maxlength="40" autocomplete="off" value="${esc(nm)}" placeholder="اسمك" />
        <label class="fr-check"><input id="fr-searchable" type="checkbox" ${P.searchable === false ? '' : 'checked'} /><span><b>يظهر حسابي في البحث</b><small>إن أوقفته، يصل إليك من يعرف اسم حسابك كاملاً فقط، ولا يرى شيئاً قبل موافقتك.</small></span></label>
        <p id="fr-setup-err" class="text-xs font-bold mb-2" style="color:var(--danger)"></p>
        <button type="submit" class="btn-primary w-full rounded-2xl py-3 font-bold">${edit ? 'حفظ' : 'متابعة'}</button>
      </form>`;
  }
  async function saveProfile(edit) {
    const handle = $('fr-handle').value.trim().replace(/^@+/, '').toLowerCase();
    const errEl = $('fr-setup-err'); errEl.textContent = '';
    if (!/^[a-z][a-z0-9_.]{2,19}$/.test(handle)) { errEl.textContent = ERR.handle_invalid; return; }
    const j = await api('/profile', { handle, name: $('fr-name').value, searchable: $('fr-searchable').checked });
    if (j.error) { errEl.textContent = errText(j.error); return; }
    data = { ...(data || {}), profile: j.profile };
    if (edit) { close('modal-friend-form'); toast('حُفظ حسابك @' + j.profile.handle, { icon: 'check' }); }
    await load(true); render();
  }
  function editProfile() {
    injectUi(); $('frf-body').innerHTML = `<h3 class="font-bold text-lg text-ink mb-1">حسابك في الأصدقاء</h3>` + setupHtml(true).replace(/<form[^>]*>|<\/form>/g, '');
    form = { kind: 'profile' }; open('modal-friend-form');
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
    await load(true); const q = $('fr-q') ? $('fr-q').value : ''; render(); if (q) { $('fr-q').value = q; search(q, true); }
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
    open('modal-friend-form');
  }
  function editShare(id) {
    const f = (data.followers || []).find((x) => x.id === id); if (!f) return;
    injectUi(); form = { kind: 'share', id };
    $('frf-body').innerHTML = shareHtml(f.share, 'ماذا يرى ' + esc(f.name) + '؟', '@' + esc(f.handle), false);
    open('modal-friend-form');
  }
  function readShare() { const s = {}; document.querySelectorAll('#frf-body [data-share]').forEach((c) => { s[c.dataset.share] = c.checked; }); return s; }
  async function submitForm() {
    if (!form) return;
    if (form.kind === 'profile') return saveProfile(true);
    if (form.kind === 'challenge') return sendChallenge();
    const btn = document.querySelector('#frf-body button[type=submit]'); if (btn) btn.disabled = true;
    const j = form.kind === 'accept'
      ? await api('/respond', { id: form.id, accept: true, share: readShare(), follow_back: !!($('frf-back') && $('frf-back').checked) })
      : await api('/share', { id: form.id, share: readShare() });
    if (btn) btn.disabled = false;
    if (j.error) { notice(errText(j.error)); return; }
    close('modal-friend-form');
    toast(form.kind === 'accept' ? (j.follow_back === 'pending' ? 'قبلت، وأرسلت له طلب متابعة' : 'قبلت الطلب') : 'حُفظ ما يراه', { icon: 'check' });
    await load(true); render();
  }
  async function decline(id) {
    const j = await api('/respond', { id, accept: false });
    if (j.error) { notice(errText(j.error)); return; }
    toast('رفضت الطلب'); await load(true); render();
  }
  async function remove(id, why) {
    const msg = why === 'stop' ? 'لن يرى شيئاً من يومك بعد الآن. يستطيع أن يطلب المتابعة مرة أخرى، وتقرر أنت.' : why === 'unfollow' ? 'لن ترى يومه بعد الآن، وتحتاج موافقته إن أردت المتابعة مرة أخرى.' : 'يُلغى طلبك ولا يصله شيء بعد الآن.';
    let ok = true; try { ok = await Ask.yesno({ title: why === 'stop' ? 'إيقاف المشاركة؟' : why === 'unfollow' ? 'إلغاء المتابعة؟' : 'إلغاء الطلب؟', hint: msg, ok: why === 'stop' ? 'أوقف' : 'نعم', cancel: 'تراجع' }); } catch (_) {}
    if (!ok) return;
    const j = await api('/remove', { id });
    if (j.error) { notice(errText(j.error)); return; }
    close('modal-friend-form'); if (why === 'unfollow') close('modal-friend-day');
    toast(why === 'stop' ? 'أوقفت المشاركة' : why === 'unfollow' ? 'ألغيت المتابعة' : 'ألغيت الطلب');
    await load(true); render();
  }
  async function invite() {
    const P = data && data.profile; if (!P) return;
    const url = location.origin + '/?u=' + encodeURIComponent(P.handle);
    const text = 'تابعني في سُعرة: اسم حسابي @' + P.handle + '\nافتح سُعرة ← الأصدقاء ← ابحث عن اسمي، أو افتح الرابط:';
    try { if (navigator.share) { await navigator.share({ title: 'سُعرة', text, url }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(text + '\n' + url); toast('نسخت الرسالة، ألصقها لصديقك', { icon: 'copy' }); } catch (_) { notice(text + '\n' + url); }
  }

  // ---------------- a friend's day + week ----------------
  const DAY_NAMES = ['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
  const dayName = (d) => DAY_NAMES[new Date(d + 'T12:00:00').getDay()];
  const shift = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('en-CA'); };
  async function openView(id, date, end) {
    injectUi(); open('modal-friend-day');
    const f = (data && data.following || []).find((x) => x.id === id) || {};
    if (!view || view.id !== id) $('frd-body').innerHTML = `<div class="flex items-center gap-3 mb-2">${av(f)}<div><h3 class="font-bold text-lg text-ink">${esc(f.name || '')}</h3>${handleLine(f.handle)}</div></div><p class="fr-small mt-4">جارٍ التحميل…</p>`;
    const d = date || today();
    const j = await api('/view?id=' + encodeURIComponent(id) + '&date=' + d + (end ? '&end=' + end : ''));
    if (j.error) { $('frd-body').innerHTML = `<p class="fr-empty mt-8">${esc(j.error === 'not_found' ? 'لم يعد يشارك يومه معك.' : errText(j.error))}</p>`; if (j.error === 'not_found') load(true).then(render); return; }
    view = { id, ...j }; paintView();
  }
  function paintView() {
    const v = view, s = v.share, D = v.day, isToday = v.date === today(), end = v.end || v.date, endToday = end >= today();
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
    const myChallenge = (data && data.challenges || []).find((c) => c.them && c.them.handle === v.friend.handle && (c.status === 'active' || c.status === 'pending'));
    $('frd-body').innerHTML = `
      <div class="flex items-center gap-3 mb-1">${av(v.friend)}<div class="min-w-0"><h3 class="font-bold text-lg text-ink truncate">${esc(v.friend.name)}</h3>${handleLine(v.friend.handle)}</div></div>
      <div class="flex items-center justify-between mt-3">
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
      </div>
      <div class="fr-sec"><h4><svg class="ico"><use href="#i-utensils"/></svg>الوجبات</h4>${meals || `<p class="fr-empty">لا وجبات مسجّلة في هذا اليوم.</p>`}${s.meals ? '' : `<p class="fr-small mt-1">يشارك السعرات فقط، دون أسماء الوجبات.</p>`}</div>
      ${ex ? `<div class="fr-sec"><h4><svg class="ico"><use href="#i-dumbbell"/></svg>الرياضة</h4>${ex}</div>` : ''}
      ${myChallenge ? '' : `<button type="button" class="btn-ghost w-full rounded-2xl py-3 font-bold mt-4 flex items-center justify-center gap-2" onclick="Su3rahFriends.challenge('${esc(v.friend.handle)}', '${esc(v.friend.name)}')"><svg class="ico"><use href="#i-trophy"/></svg>تحدَّه لأسبوع</button>`}
      <button type="button" class="w-full mt-3 text-xs font-bold py-2 text-muted" onclick="Su3rahFriends.remove('${esc(v.id)}', 'unfollow')">إلغاء المتابعة</button>`;
    document.querySelectorAll('#frd-body [data-photo]').forEach((el) => loadPhoto(v.id, el));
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
  function challengeHtml(c) {
    const kind = KIND_NAMES[c.kind] || '';
    if (c.status === 'pending') return c.incoming
      ? `<div class="fr-row">${av(c.them)}<div class="fr-main"><div class="fr-name">${esc(c.them.name)} يتحداك</div><div class="fr-small">أسبوع: ${kind}، كلٌّ على هدفه</div></div>
          <button type="button" class="btn-primary fr-btn" onclick="Su3rahFriends.challengeAnswer('${esc(c.id)}', true)">قبول</button><button type="button" class="btn-ghost fr-btn" onclick="Su3rahFriends.challengeAnswer('${esc(c.id)}', false)">لاحقاً</button></div>`
      : `<div class="fr-row">${av(c.them)}<div class="fr-main"><div class="fr-name">تحدٍّ مع ${esc(c.them.name)}</div><div class="fr-small">بانتظار قبوله · ${kind}</div></div><button type="button" class="btn-ghost fr-btn" onclick="Su3rahFriends.challengeEnd('${esc(c.id)}')">إلغاء</button></div>`;
    const dots = (x) => { const out = []; for (let i = 0; i < c.days; i++) { const d = x && x.days[i]; out.push(`<i class="${d ? (d.point ? 'on' : d.logged ? 'miss' : '') : ''}"></i>`); } return `<div class="fr-dots">${out.join('')}</div>`; };
    const a = c.me ? c.me.points : 0, b = c.other ? c.other.points : 0;
    const isAll = c.kind === 'all';
    const todayOf = (x) => x && x.days && x.days.length ? x.days[x.days.length - 1] : null;
    const tm = todayOf(c.me), to = todayOf(c.other);
    const live = isAll && c.status === 'active' && tm && to && tm.date === (data && data.today)
      ? `<div class="fr-vs"><span>اليوم: أنت <b>${n0(tm.close)}%</b>${tm.closed ? ' قفّلت' : ''}</span><span>${esc(c.them.name)} <b>${n0(to.close)}%</b>${to.closed ? ' قفّل' : ''}</span></div>` : '';
    const rule = isAll ? 'من يقفّل يومه كله يكسب اليوم، وإن ما قفّل أحد يكسبه الأقرب عند نهايته.' : 'كل يوم تحقق فيه هدفك أنت = نقطة.';
    const head = c.status === 'ended' ? (a > b ? 'فزت بالتحدي' : a < b ? 'فاز ' + esc(c.them.name) : 'تعادل') : 'تحدٍّ مع ' + esc(c.them.name);
    return `<div class="tile rounded-2xl p-4 mb-2"><div class="flex justify-between items-center"><b class="text-sm text-ink">${head}</b><span class="fr-small">${kind}</span></div>
      <div class="fr-score"><div><div class="pts">${a}</div><div class="fr-small">أنت</div>${dots(c.me)}</div><span class="fr-small">مقابل</span><div><div class="pts">${b}</div><div class="fr-small">${esc(c.them.name)}</div>${dots(c.other)}</div></div>
      ${live}${live ? `<p class="fr-verdict" data-cv="${esc(c.id)}">${esc(verdictFallback(c, tm, to))}</p>` : ''}
      <p class="fr-small text-center mt-1">${rule} ${c.status === 'ended' ? 'انتهى في <span dir="ltr">' + esc(String(c.end_day || '').slice(5).replace('-', '/')) + '</span>' : 'ينتهي <span dir="ltr">' + esc(String(c.end_day || '').slice(5).replace('-', '/')) + '</span>'}</p>
      ${c.status === 'active' ? `<button type="button" class="w-full mt-2 text-[11px] font-bold text-muted" onclick="Su3rahFriends.challengeEnd('${esc(c.id)}')">إنهاء التحدي</button>` : ''}</div>`;
  }
  // Today's verdict on an «all» challenge. The points come only from the score (same for both people); Gemini only words
  // who is doing better and why, from closeness % per goal (no food amounts). Falls back to the plain sentence below.
  const GOAL_NAMES = { cal: 'السعرات', p: 'البروتين', c: 'الكربوهيدرات', f: 'الدهون' };
  const joinAr = (a) => a.length < 2 ? (a[0] || '') : a.slice(0, -1).join('، ') + ' و' + a[a.length - 1];
  function verdictFallback(c, tm, to) {
    const name = c.them.name || 'صديقك';
    if (tm.closed && to.closed) return 'قفّلتم أنتم الاثنين اليوم، ولكل واحد نقطة.';
    if (tm.closed) return 'قفّلت يومك كله، ونقطة اليوم لك.';
    if (to.closed) return name + ' قفّل يومه كله، ونقطة اليوم له.';
    const a = tm.parts, b = to.parts;
    if (!a && !b) return 'ما سجّل أحد شيئاً بعد اليوم.';
    if (!a) return name + ' بدأ يومه وأنت ما سجّلت بعد.';
    if (!b) return 'بدأت يومك و' + name + ' ما سجّل بعد.';
    const mine = [], theirs = [];
    for (const k of Object.keys(GOAL_NAMES)) { if (a[k] > b[k] + 4) mine.push(GOAL_NAMES[k]); else if (b[k] > a[k] + 4) theirs.push(GOAL_NAMES[k]); }
    const lead = tm.close === to.close ? 'متعادلان حتى الآن' : tm.close > to.close ? 'أنت الأقرب حتى الآن' : name + ' الأقرب حتى الآن';
    const why = [mine.length ? 'أنت أقرب في ' + joinAr(mine) : '', theirs.length ? name + ' أقرب في ' + joinAr(theirs) : ''].filter(Boolean).join('، و');
    return lead + (why ? '. ' + why : '') + '.';
  }
  const VKEY = 'su3rah_friends_verdicts';
  let verdictBusy = false;
  async function verdicts() {
    if (verdictBusy || typeof geminiGenerate !== 'function') return;
    let key = ''; try { key = state.apiKey; } catch (_) {}
    if (!key) return;
    let store = {}; try { store = JSON.parse(localStorage.getItem(VKEY) || '{}') || {}; } catch (_) {}
    const els = Array.from(document.querySelectorAll('.fr-verdict[data-cv]'));
    for (const el of els) {
      const c = (data.challenges || []).find((x) => x.id === el.dataset.cv); if (!c) continue;
      const tm = c.me.days[c.me.days.length - 1], to = c.other.days[c.other.days.length - 1];
      if (!tm || !to || !tm.parts || !to.parts) continue;
      const sig = [data.today, tm.close, to.close, JSON.stringify(tm.parts), JSON.stringify(to.parts), tm.closed, to.closed].join('|');
      const hit = store[c.id];
      if (hit && hit.sig === sig) { el.textContent = hit.text; continue; }
      verdictBusy = true;
      try {
        const g = (x) => Object.keys(GOAL_NAMES).map((k) => `${GOAL_NAMES[k]} ${x.parts[k]}%`).join('، ');
        const r = await geminiGenerate({ maxTokens: 400, timeout: 25000,
          messages: [{ role: 'system', content: 'أنت حكم ودّي في تحدٍّ غذائي بين صديقين، كلٌّ على أهدافه هو. الأرقام نسبة قرب كل شخص من هدفه اليوم في كل بند (100% = ضمن الهدف). يوم مليء بالدهون مثلاً يأخذ نسبة منخفضة في الدهون والبروتين حتى لو قفّل السعرات. اكتب جملة أو جملتين بالعربية (30 كلمة على الأكثر): من الأفضل يومه حتى الآن ولماذا، وما البند الذي يحتاجه كل واحد ليقفّل. لا تذكر أرقام سعرات أو غرامات. خاطب المستخدم بـ«أنت» وسمِّ صديقه باسمه. بلا مقدمة ولا رموز.' },
            { role: 'user', content: `أنا: الإجمالي ${tm.close}%${tm.closed ? ' (قفّلت كل شيء)' : ''}. ${g(tm)}.\n${c.them.name}: الإجمالي ${to.close}%${to.closed ? ' (قفّل كل شيء)' : ''}. ${g(to)}.\nالحكم الحسابي: ${verdictFallback(c, tm, to)}` }] });
        const text = String(r && r.text || '').replace(/[*#_`>]/g, '').trim().split('\n').filter(Boolean).slice(0, 2).join(' ');
        if (text) { store[c.id] = { sig, text }; try { localStorage.setItem(VKEY, JSON.stringify(store)); } catch (_) {} if (el.isConnected) el.textContent = text; }
      } catch (_) { /* keep the plain sentence */ } finally { verdictBusy = false; }
    }
  }

  function challengeForm(handle, name) {
    injectUi(); form = { kind: 'challenge', handle };
    $('frf-body').innerHTML = `<h3 class="font-bold text-lg text-ink mb-1">تحدَّ ${esc(name)} لأسبوع</h3>
      <p class="text-xs text-muted mb-3">التحدي: تقفيل اليوم كله، يعني السعرات والبروتين والكارب والدهون كلها قريبة من هدفك. كل واحد يُحسب على هدفه هو، فلا يهم من يأكل أكثر.</p>
      <div class="fr-check" style="cursor:default"><svg class="ico text-primary"><use href="#i-trophy"/></svg><span><b>كيف تُكسب النقطة؟</b><small>من يقفّل يومه كله يكسب نقطة اليوم، وإن قفّلتما الاثنان فلكل واحد نقطة. وإن ما قفّل أحد، يكسبها الأقرب لتقفيل كل شي عند نهاية اليوم. الأكثر نقاطاً بعد 7 أيام يفوز.</small></span></div>
      <p class="fr-small mb-1">لا يرى أحدكما من الآخر في التحدي إلا كم قرّب من هدفه (نسبة مئوية)، لا ما أكل.</p>
      <div class="flex gap-2 mt-4"><button type="submit" class="btn-primary flex-1 rounded-2xl py-3 font-bold">أرسل التحدي</button><button type="button" onclick="Su3rahFriends.close('modal-friend-form')" class="btn-ghost flex-1 rounded-2xl py-3 font-bold">إلغاء</button></div>`;
    open('modal-friend-form');
  }
  async function sendChallenge() {
    const k = (document.querySelector('#frf-body input[name=fr-kind]:checked') || {}).value || 'all';
    const j = await api('/challenge', { handle: form.handle, kind: k });
    if (j.error) { notice(errText(j.error)); return; }
    close('modal-friend-form'); toast('أرسلت التحدي. يبدأ الأسبوع يوم يقبله.', { icon: 'trophy' });
    await load(true); render(); if (view) paintView();
  }
  async function challengeAnswer(id, yes) {
    const j = await api('/challenge-respond', { id, accept: !!yes });
    if (j.error) { notice(errText(j.error)); return; }
    toast(yes ? 'بدأ التحدي من اليوم' : 'تركت التحدي', { icon: yes ? 'trophy' : 'check' });
    await load(true); render();
  }
  async function challengeEnd(id) {
    let ok = true; try { ok = await Ask.yesno({ title: 'إنهاء التحدي؟', hint: 'يتوقف عدّ النقاط لكما.', ok: 'أنهِه', cancel: 'تراجع' }); } catch (_) {}
    if (!ok) return;
    const j = await api('/challenge-end', { id });
    if (j.error) { notice(errText(j.error)); return; }
    await load(true); render();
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
    if (!me) { data = null; paintBadge(); return; }
    if (was !== me.sub) {
      data = null;
      try { const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); if (c && c.sub === me.sub) data = c.data; } catch (_) {}
    }
    paintBadge();
    load(true).then(() => { if (pendingQ || openOnLoad) { const q = pendingQ; pendingQ = null; openOnLoad = false; openFriends(q || undefined); } });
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
    open: (q) => openFriends(q), close, setNudges, search, request, accept, decline, remove, editShare, submitForm, saveProfile, editProfile, invite,
    view: (id, date, end) => openView(id, date, end), challenge: challengeForm, challengeAnswer, challengeEnd,
    // Plain calls for other parts of the app (e.g. كابتن سُعرة cards). No UI; each resolves to the server's answer or { error }.
    signedIn: () => !!me,
    hasProfile: async () => { const d = await load(false); return !!(d && d.profile); },
    lookup: async (q) => { if (!me) return { error: 'unauthorized' }; q = String(q || '').trim(); if (q.replace(/^@+/, '').length < 2) return { results: [] }; return api('/search?q=' + encodeURIComponent(q)); },
    sendRequest: async (handle) => { if (!me) return { error: 'unauthorized' }; const j = await api('/request', { handle: String(handle || '').replace(/^@+/, '').toLowerCase() }); if (!j.error) await load(true); return j; },
    errorText: (code) => errText(code),
    _state: () => ({ me, data, view }), _auth: onAuth,
  };
})();
