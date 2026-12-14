/* سُعرة — cloud sync client (Cloudflare D1 through /api/sync/*). Loaded after the app script; uses its globals
 * (state, StorageEngine, DataGuard, persistMeals, persistChats, saveX, mergeById, stripMealImages, recordStamp ...).
 *
 * SAFETY RULES (enforced here):
 *  - Only adds or merges. No existing storage key / IndexedDB store is deleted or renamed. New keys only:
 *      su3rah_cloud_sync_v1      sync bookkeeping per Google account (hashes, timestamps, first-upload progress)
 *      su3rah_cloud_deleted_v1   full copies of soft-deleted records (deleted here or on another device)
 *      su3rah_cloud_replaced_v1  the previous local version of any record a newer cloud version replaced
 *  - A record is hidden locally only AFTER its full copy is saved in su3rah_cloud_deleted_v1.
 *      su3rah_photo_alias_v1     content hash of a downloaded photo → its cloud photo id (so it is never re-uploaded)
 *      su3rah_gemini_key_sync_v1 { updatedAt } of the local Gemini key (time only, never the key)
 *      su3rah_gemini_key_prev_v1 the previous local Gemini key, kept if a newer key from the account replaced it
 *  - Sync payloads never carry API keys, tokens or the session: meals / chats / weights / products / recipes and
 *    settings = { goal, userName, replyLength } only. The Gemini key travels ONLY through the authenticated
 *    /api/me/secrets (encrypted at rest on the server), never inside /api/sync/*.
 *  - Photos: records carry only photo ids (meals.photoIds, products.thumbId). Bytes go one by one to /api/sync/photo
 *    (compressed: WebP, longest side 1024, < 150 KB) and are downloaded lazily, only when a photo is shown.
 *  - Sign-in: pull + merge automatically ("جارٍ استعادة بياناتك…" → "تمت الاستعادة"). Every request has a timeout.
 *  - Signed out → nothing runs, everything stays local.
 */
(function () {
  'use strict';
  const M = window.Su3rahSyncMerge;
  const META_KEY = 'su3rah_cloud_sync_v1', ARCHIVE_KEY = 'su3rah_cloud_deleted_v1', REPLACED_KEY = 'su3rah_cloud_replaced_v1';
  const ALIAS_KEY = 'su3rah_photo_alias_v1', SECRET_META_KEY = 'su3rah_gemini_key_sync_v1', SECRET_PREV_KEY = 'su3rah_gemini_key_prev_v1';
  const KEY_WEIGHT = 'su3rah_weight_log', KEY_PRODUCTS = 'su3rah_my_products', KEY_RECIPES = 'su3rah_recipes', KEY_EXERCISES = 'su3rah_exercise_log';
  const BATCH = 100, DEBOUNCE_MS = 3000, MAX_BYTES = 512 * 1024, OVERLAP_MS = 24 * 3600e3;
  const TIMEOUT_MS = 10000, PUSH_TIMEOUT_MS = 30000, MAX_PHOTO_REQ = 300 * 1024, PHOTO_TARGET = 150 * 1024;
  const TYPES = ['meals', 'chats', 'weights', 'settings', 'products', 'recipes', 'exercises'];
  const LISTS = ['products', 'recipes', 'exercises'];                       // state.x lists synced record by record
  const TIMEOUT_MSG = 'انتهت مهلة الاتصال، حاول مرة ثانية';
  const TAG = '[su3rah-sync]';
  const $ = (id) => document.getElementById(id);
  const enc = new TextEncoder();

  let user = null, all = null, archive = null, replacedStore = null;
  let running = null, again = false, timer = null, applying = false, askedThisSession = false, applyingSecret = false;
  let restoring = null, secretTimer = null;
  const cache = { meals: new Map(), chats: new Map(), products: new Map(), recipes: new Map(), exercises: new Map() };
  const S = { lastReport: null, status: '', lastRestore: null, photoLog: [], lastPhotos: null, lastSecrets: null };

  // ---------- automatic sync: every 30 s while signed in, online and the app is visible ----------
  // It only calls the existing syncNow() (push changed records, pull the others, newest wins, the replaced version is kept
  // in su3rah_cloud_replaced_v1). Hidden tab / offline / signed out → stopped. Failures back off: 30 s → 60 → 120 → 240 → 300 s.
  // One new setting key: su3rah_autosync_v1 ('1' on, default · '0' off). Nothing else is stored.
  const AUTO_KEY = 'su3rah_autosync_v1', AUTO_MS = 30000, AUTO_MAX_MS = 300000;
  const AUTO = { timer: null, fails: 0, n: 0, lastRun: 0, paint: null };
  const autoOn = () => { try { return localStorage.getItem(AUTO_KEY) !== '0'; } catch (_) { return true; } };
  const autoDelay = () => Math.min(AUTO_MAX_MS, AUTO_MS * Math.pow(2, AUTO.fails));
  function autoStop() { clearTimeout(AUTO.timer); AUTO.timer = null; }
  function autoStart(soon) {
    autoStop();
    if (!user || !autoOn() || document.hidden || navigator.onLine === false) return;
    const stale = Date.now() - AUTO.lastRun > AUTO_MS;
    AUTO.timer = setTimeout(autoTick, soon && stale && !AUTO.fails ? 1500 : autoDelay());
  }
  // do not disturb: an open sheet / editor, a reply being written, a live call
  const autoBusy = () => document.body.classList.contains('modal-open') || (typeof state !== 'undefined' && (state.isChatThinking || (window.GeminiLive && window.GeminiLive.on)));
  async function autoTick() {
    AUTO.timer = null;
    if (!user || !autoOn() || document.hidden || navigator.onLine === false) return;
    if (running || restoring || autoBusy() || !all || !(meta().first && meta().first.done)) { autoStart(); return; }
    AUTO.n++; AUTO.lastRun = Date.now();
    let r = null;
    try { r = await syncNow(AUTO.n % 20 === 0 ? { quiet: true, full: true } : { quiet: true, light: true }); } catch (_) { r = { error: 'exception' }; }
    if (r && r.error) AUTO.fails = Math.min(AUTO.fails + 1, 4); else if (r && !r.skipped) AUTO.fails = 0;
    paintAuto(); autoStart();
  }
  function lastSyncAt() { try { return all && user ? (meta().lastAt || 0) : 0; } catch (_) { return 0; } }
  function ago(t) {
    if (!t) return 'لم تتم بعد';
    const d = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (d < 10) return 'الآن'; if (d < 60) return 'قبل ' + d + ' ثانية';
    if (d < 3600) return 'قبل ' + Math.round(d / 60) + ' دقيقة';
    return new Date(t).toLocaleString('ar', { hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' });
  }
  function paintAuto() {
    const card = $('autosync-card'); if (card) card.classList.toggle('hidden', !user);
    const tg = $('autosync-toggle'); if (tg) tg.checked = autoOn();
    const l = $('autosync-last'); if (l) l.textContent = ago(lastSyncAt());
    const st = $('autosync-state'); if (st) st.textContent = !autoOn() ? 'متوقف' : AUTO.fails ? 'سيعيد المحاولة تلقائياً' : 'كل 30 ثانية أثناء فتح التطبيق';
  }
  function setAuto(on) {
    try { localStorage.setItem(AUTO_KEY, on ? '1' : '0'); } catch (_) {}
    AUTO.fails = 0; if (on) autoStart(true); else autoStop();
    paintAuto();
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) autoStop(); else { paintAuto(); autoStart(true); } });
  window.addEventListener('offline', autoStop);
  window.addEventListener('online', () => { AUTO.fails = 0; autoStart(true); });
  setInterval(() => { if (!document.hidden) paintAuto(); }, 10000);

  // ---------- status ----------
  function setStatus(text, kind) {
    S.status = text || ''; S.kind = kind || '';
    const el = $('sync-status');
    if (el) { el.textContent = S.status; el.dataset.kind = kind || ''; el.classList.toggle('text-ok', kind === 'ok'); el.classList.toggle('text-warn', kind === 'err'); }
    const av = $('hdr-avatar'); if (av && user) av.title = S.status;
  }
  class SyncError extends Error { constructor(msg, code) { super(msg); this.code = code; } }
  function httpError(status, body) {
    const code = body && body.error;
    if (status === 401) return new SyncError('انتهت جلسة الدخول — سجّل الدخول من جديد للمزامنة.', 'unauthorized');
    if (code === 'db_not_configured') return new SyncError('قاعدة البيانات السحابية غير مربوطة على الخادم (DB).', code);
    if (status === 413) return new SyncError('سجل أكبر من الحد المسموح (512 كيلوبايت) — لم يُرفع.', 'too_large');
    if (code === 'encryption_not_configured') return new SyncError('تشفير المفاتيح غير مهيّأ على الخادم (ENCRYPTION_KEY).', code);
    if (status === 400) { const e = new SyncError('رفض الخادم البيانات (' + (code || 'bad_request') + ').', code); e.status = 400; e.index = body && Number.isInteger(body.index) ? body.index : -1; return e; }
    if (status === 404 || status === 405) return new SyncError('مسار المزامنة غير منشور على الخادم.', 'not_deployed');
    return new SyncError('تعذّرت المزامنة (HTTP ' + status + ').', 'http_' + status);
  }

  // ---------- storage (new keys only; written with the original StorageEngine.set) ----------
  const rawSet = StorageEngine.set.bind(StorageEngine);
  // This file starts before the app's storage has opened. Reading too early returned «nothing saved», so every launch looked like a first
  // launch: the saved sync record was overwritten, the restore + first upload ran again and the backup file was downloaded again.
  async function storageReady() {
    for (let i = 0; i < 200; i++) { if (typeof state !== 'undefined' && state.booted) return true; await new Promise((r) => setTimeout(r, 150)); }
    return false;
  }
  async function loadStores() {
    if (!all) { const v = await StorageEngine.get(META_KEY, null); all = v && typeof v === 'object' && v.bySub ? v : { v: 1, bySub: {} }; }
    if (!archive) { const v = await StorageEngine.get(ARCHIVE_KEY, null); archive = v && typeof v === 'object' ? v : {}; }
    if (!replacedStore) { const v = await StorageEngine.get(REPLACED_KEY, null); replacedStore = v && typeof v === 'object' ? v : {}; }
    TYPES.forEach((t) => { archive[t] = archive[t] || {}; replacedStore[t] = replacedStore[t] || {}; });
  }
  const meta = () => { const s = user.sub; return all.bySub[s] || (all.bySub[s] = { rec: {}, since: 0, first: null }); };
  const saveMeta = () => rawSet(META_KEY, all, { mirror: false }).then((r) => { if (!r.idb) StorageEngine.lsSet(META_KEY, all); return r; });
  const saveArchive = () => rawSet(ARCHIVE_KEY, archive, { mirror: false }).then((r) => { if (!r.idb) StorageEngine.lsSet(ARCHIVE_KEY, archive); return r; });
  const saveReplaced = () => rawSet(REPLACED_KEY, replacedStore, { mirror: false }).then((r) => { if (!r.idb) StorageEngine.lsSet(REPLACED_KEY, replacedStore); return r; });

  // ---------- local → sync records ----------
  function stripChat(c) {
    return { ...c, messages: (c.messages || []).map((m) => {
      if (!m || (!m.images && !(m.cards || []).some((x) => x && x.thumbs))) return m;
      const o = { ...m, images: undefined, _imgStripped: !!m.images };
      if (o.cards) o.cards = o.cards.map((x) => ({ ...x, thumbs: undefined }));
      return o;
    }) };
  }
  const clean = (o) => JSON.parse(JSON.stringify(o));          // drop undefined, plain JSON

  // ---------- photo ids (content-addressed; a downloaded copy maps back to its original id through `alias`) ----------
  let alias = {};
  const idMemo = new Map();
  const isData = (v) => typeof v === 'string' && /^data:image\//.test(v);
  const validPhotoId = (v) => typeof v === 'string' && /^ph_[A-Za-z0-9_-]{6,80}$/.test(v);
  function fnv(str, seed) { let h = seed >>> 0; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return ('0000000' + h.toString(16)).slice(-8); }
  const contentHash = (s) => fnv(s, 0x811c9dc5) + fnv(s, 0x9e3779b9) + s.length.toString(36);
  function photoIdOf(data) {
    let h = idMemo.get(data);
    if (!h) { h = contentHash(data); idMemo.set(data, h); }
    return alias[h] || 'ph_' + h;
  }
  const rawImgs = (m) => (Array.isArray(m.images) && m.images.length ? m.images : (m.image ? [m.image] : [])).filter(isData);
  function mealPhotoIds(m) { const imgs = rawImgs(m); if (imgs.length) return imgs.map(photoIdOf); return Array.isArray(m.photoIds) ? m.photoIds.filter(validPhotoId) : []; }
  function thumbIdOf(p) { if (isData(p.thumb)) return photoIdOf(p.thumb); return validPhotoId(p.thumbId) ? p.thumbId : null; }
  const dataBytes = (s) => { const b = String(s || '').split(',')[1] || ''; return Math.floor(b.length * 3 / 4) - (b.endsWith('==') ? 2 : b.endsWith('=') ? 1 : 0); };

  const payloadOf = {
    // A meal keeps only its photo ids — never image bytes.
    meals: (m) => { const ids = mealPhotoIds(m); return clean({ ...m, image: undefined, images: undefined, _imgStripped: undefined, photoIds: ids.length ? ids : undefined }); },
    chats: (c) => clean(stripChat(c)),
    weights: (w) => clean(w),
    products: (p) => { const id = thumbIdOf(p); return clean({ ...p, thumb: undefined, thumbId: id || undefined }); },
    recipes: (r) => { const id = thumbIdOf(r); return clean({ ...r, thumb: undefined, image: undefined, thumbId: id || undefined }); },
    exercises: (e) => clean(e),
  };
  const settingsPayload = () => clean({ goal: state.goalConfig, userName: state.hasSavedName ? state.userName : undefined, replyLength: typeof replyLength === 'function' ? replyLength() : undefined });
  const key = (type, id) => type + ':' + id;
  const hashOf = (p) => M.hash(M.stableStringify(p));

  function mk(m, type, id, payload, base) {
    const k = key(type, id), h = hashOf(payload), r = m.rec[k];
    let t;
    if (!r) t = base || 1;
    else if (r.h !== h || r.d) t = Math.max(Date.now(), base || 0, r.t + 1);
    else t = r.t;
    m.rec[k] = { ...(r || {}), h, t, d: 0 };
    return { type, id, updated_at: t, deleted: 0, payload };
  }
  function mkDeleted(m, type, id) {
    const k = key(type, id), r = m.rec[k];
    const t = r && r.d ? r.t : Math.max(Date.now(), r ? r.t + 1 : 0);
    const full = archive[type][id] || (cache[type] && cache[type].get(id));
    const payload = full ? payloadOf[type](full) : { id };
    m.rec[k] = { ...(r || {}), h: (r && r.h) || '', t, d: 1 };
    return { type, id, updated_at: t, deleted: 1, payload };
  }
  function localRecords(m) {
    const out = [];
    const mealIds = new Set();
    for (const x of state.meals || []) { if (!x || x.id == null) continue; const id = String(x.id); mealIds.add(id); out.push(mk(m, 'meals', id, payloadOf.meals(x), recordStamp(x))); }
    // Tombstone ids may carry old conflict suffixes ("id~c…~c…"); send the base id once, and never an id over the server's 200-char cap.
    const baseIds = (ids) => [...new Set([...ids].map((s) => String(s).split('~c')[0]).filter((s) => s && s.length <= 200))];
    for (const id of baseIds(DataGuard.tomb.meals)) if (!mealIds.has(id)) out.push(mkDeleted(m, 'meals', id));
    const chatIds = new Set();
    for (const c of state.chatSessions || []) {
      if (!c || c.id == null || !(c.messages || []).some((x) => x && x.role === 'user')) continue;   // an untouched welcome chat is not user data
      const id = String(c.id); chatIds.add(id); out.push(mk(m, 'chats', id, payloadOf.chats(c), num(c.updatedAt) || tsFromId(c.id)));
    }
    for (const id of baseIds(DataGuard.tomb.chats)) if (!chatIds.has(id)) out.push(mkDeleted(m, 'chats', id));
    for (const w of (state.x && state.x.weight) || []) { if (w && w.id != null) out.push(mk(m, 'weights', String(w.id), payloadOf.weights(w), num(w.updatedAt || w.at))); }
    for (const id of Object.keys(archive.weights)) if (!(state.x.weight || []).some((w) => String(w.id) === id)) out.push(mkDeleted(m, 'weights', id));
    for (const type of LISTS) {
      if (typeof ExtraStore !== 'undefined' && !ExtraStore.verified[type]) continue;   // never infer deletions from a list we could not read
      const ids = new Set();
      for (const x of (state.x && state.x[type]) || []) { if (!x || x.id == null) continue; const id = String(x.id); ids.add(id); out.push(mk(m, type, id, payloadOf[type](x), num(x.updatedAt || x.at))); }
      const pre = type + ':';
      for (const k of Object.keys(m.rec)) {
        if (!k.startsWith(pre)) continue;
        const id = k.slice(pre.length), r = m.rec[k];
        if (!ids.has(id) && (r.d || r.p) && id.length <= 200) out.push(mkDeleted(m, type, id));   // removed here after it was synced → soft delete
      }
    }
    if (state.hasSavedGoal) out.push(mk(m, 'settings', 'settings', settingsPayload(), 0));
    return out;
  }
  const zero = () => ({ meals: 0, chats: 0, weights: 0, products: 0, recipes: 0, exercises: 0 });
  const countsOf = (recs) => recs.reduce((a, r) => { if (!r.deleted && r.type !== 'settings') a[r.type]++; return a; }, zero());

  // ---------- network ----------
  async function api(path, opts, ms) {
    let r;
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms || TIMEOUT_MS);
    try { r = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...opts, signal: ctrl.signal }); }
    catch (e) {
      if (ctrl.signal.aborted) throw new SyncError(TIMEOUT_MSG, 'timeout');
      throw new SyncError('تعذّر الاتصال بالخادم — ستُعاد المحاولة تلقائياً.', 'network');
    } finally { clearTimeout(t); }
    let body = null; try { body = await r.json(); } catch (_) {}
    if (!r.ok || !body) {
      const e = httpError(r.ok ? 404 : r.status, body);
      if (e.code === 'unauthorized') { user = null; autoStop(); try { window.dispatchEvent(new CustomEvent('su3rah-session-expired')); } catch (_) {} }
      throw e;
    }
    return body;
  }
  const wire = (r) => ({ type: r.type, id: r.id, updated_at: r.updated_at, deleted: r.deleted, payload: r.payload });
  // Pushes in batches of 100. After each batch the marker is saved (`onBatch`), so a refresh resumes instead of re-sending.
  async function pushAll(recs, m, onBatch) {
    const res = { applied: 0, skipped: 0, tooBig: [] , sent: 0, rejected: [] };
    const ok = [];
    // One record the server can never accept (empty / non-string / over-200-char id) must not block the whole account: it is left out and reported.
    const idOk = (r) => typeof r.id === 'string' && r.id.length > 0 && r.id.length <= 200;
    for (const r of recs) {
      if (!idOk(r)) { res.rejected.push(r.type + ' (id length ' + String(r.id).length + ')'); continue; }
      if (enc.encode(JSON.stringify(r.payload)).length > MAX_BYTES - 64) res.tooBig.push(r.type + ':' + r.id); else ok.push(r);
    }
    for (let i = 0; i < ok.length; i += BATCH) {
      let chunk = ok.slice(i, i + BATCH), j;
      // If the server still refuses one record of the batch (400 + its index), drop just that record and resend the rest.
      for (let tries = 0; ; tries++) {
        try { j = await api('/api/sync/push', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ records: chunk.map(wire) }) }, PUSH_TIMEOUT_MS); break; }
        catch (e) {
          if (!(e && e.status === 400 && e.index >= 0 && e.index < chunk.length && tries < 25)) throw e;
          const bad = chunk[e.index]; res.rejected.push(bad.type + ' (' + e.code + ', id length ' + String(bad.id).length + ')');
          chunk = chunk.filter((_, n) => n !== e.index); if (!chunk.length) { j = { applied: 0, skipped: 0 }; break; }
        }
      }
      res.applied += j.applied || 0; res.skipped += j.skipped || 0; res.sent += chunk.length;
      chunk.forEach((r) => { const k = key(r.type, r.id); m.rec[k] = { ...(m.rec[k] || {}), p: r.updated_at }; });
      if (onBatch) onBatch(i / BATCH + 1, Math.ceil(ok.length / BATCH));
      await saveMeta();
    }
    if (res.tooBig.length) console.warn(TAG + ' not uploaded (over 512 KB):', res.tooBig.join(', '));
    if (res.rejected.length) console.warn(TAG + ' not uploaded (refused by the server):', res.rejected.join('; '));
    return res;
  }
  async function pullAll(since) {
    const out = []; let cursor = null, pages = 0;
    do {
      const j = await api('/api/sync/pull?since=' + Math.max(0, Math.floor(since)) + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), { method: 'GET' });
      out.push(...(j.records || [])); cursor = j.has_more ? j.next_cursor : null;
    } while (cursor && ++pages < 500);
    return out;
  }

  // ---------- apply remote records locally (add / merge only; a soft delete archives first, then hides) ----------
  function restoreMealImages(p, cur) {
    if (p._imgStripped && cur && (cur.image || (cur.images || []).length)) return { ...p, image: cur.image, images: cur.images, _imgStripped: cur._imgStripped };
    // Same photo ids as the local copy → keep the local bytes (nothing to download).
    if (Array.isArray(p.photoIds) && cur && rawImgs(cur).length && mealPhotoIds(cur).join() === p.photoIds.join()) return { ...p, image: cur.image, images: cur.images };
    if (Array.isArray(p.photoIds)) return { ...p, image: null, images: [] };
    return p;
  }
  function restoreThumb(p, cur) {
    if (p.thumbId && cur && isData(cur.thumb) && thumbIdOf(cur) === p.thumbId) return { ...p, thumb: cur.thumb };
    return p;
  }
  function restoreChatImages(p, cur) {
    if (!cur) return p;
    return { ...p, messages: (p.messages || []).map((m, i) => {
      const lm = (cur.messages || [])[i];
      if (!m || !lm || lm.text !== m.text || lm.role !== m.role) return m;
      if (!('_imgStripped' in m) && !(m.cards || []).length) return m;
      const o = { ...m };
      if (m._imgStripped && lm.images) { o.images = lm.images; delete o._imgStripped; }
      else if (m._imgStripped === false) delete o._imgStripped;
      if (o.cards && lm.cards) o.cards = o.cards.map((c, j) => (lm.cards[j] && lm.cards[j].thumbs && !c.thumbs ? { ...c, thumbs: lm.cards[j].thumbs } : c));
      return o;
    }) };
  }

  // Bookkeeping for an applied record: hash of the LOCAL copy as it now stands, so it is not pushed back.
  function setRec(m, type, id, r, localObj) {
    const k = key(type, id), prev = m.rec[k] || {};
    m.rec[k] = { ...prev, h: localObj ? hashOf(payloadOf[type](localObj)) : (prev.h || ''), t: r.updated_at, p: r.updated_at, d: r.deleted ? 1 : 0 };
  }

  // mode 'merge': newer wins (the replaced local version is archived first).  mode 'add': only records missing locally.
  async function applyRemote(list, m, mode) {
    const counts = { added: zero(), replaced: zero(), deleted: zero(), settings: 0 };
    if (!list.length) return counts;
    const by = { meals: [], chats: [], weights: [], settings: [], products: [], recipes: [], exercises: [] };
    list.forEach((r) => by[r.type] && by[r.type].push(r));
    applying = true;
    try {
      for (const [type, arrName] of [['meals', 'meals'], ['chats', 'chatSessions']]) {
        if (!by[type].length) continue;
        const arr = state[arrName]; const idx = new Map(arr.map((x, i) => [String(x.id), i]));
        const hide = new Set(), unTomb = [], tomb = [];
        for (const r of by[type]) {
          const id = String(r.id), i = idx.get(id), cur = i != null ? arr[i] : null, tombed = DataGuard.tomb[type].has(id);
          if (r.deleted) {
            if (!archive[type][id]) archive[type][id] = cur || r.payload;
            if (cur && mode === 'merge') { hide.add(id); counts.deleted[type]++; }
            if (!tombed && (!cur || hide.has(id))) tomb.push(id);   // never tombstone a record that stays visible
          } else if (cur) {
            if (mode !== 'merge') continue;
            replacedStore[type][id] = cur;
            arr[i] = type === 'meals' ? restoreMealImages({ ...r.payload }, cur) : restoreChatImages({ ...r.payload }, cur);
            counts.replaced[type]++;
          } else {
            if (tombed && mode !== 'merge') continue;              // restore never resurrects what was deleted on this device
            if (tombed) unTomb.push(id);
            arr.push({ ...r.payload }); idx.set(id, arr.length - 1); counts.added[type]++;
          }
          const now = idx.get(id) != null ? arr[idx.get(id)] : null;
          if (mode === 'merge' || !cur) setRec(m, type, id, r, r.deleted ? null : now);
        }
        // full copies are saved BEFORE anything is hidden
        await saveArchive(); await saveReplaced();
        if (unTomb.length) await DataGuard.removeTomb(type, unTomb);
        if (tomb.length) await DataGuard.addTomb(type, tomb);
        if (type === 'meals') {
          state.meals = mergeById(arr.filter((x) => !hide.has(String(x.id))), [], 'meals').list
            .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (recordStamp(b) - recordStamp(a)));
          await persistMeals();
        } else {
          state.chatSessions = arr.filter((x) => !hide.has(String(x.id)));
          if (!state.chatSessions.length) startNewChatSession(false);
          if (!state.chatSessions.some((c) => c.id === state.activeChatId)) state.activeChatId = state.chatSessions[0].id;
          await persistChats();
        }
      }
      if (by.weights.length) {
        const list = (state.x.weight = state.x.weight || []); const hide = new Set();
        for (const r of by.weights) {
          const id = String(r.id), i = list.findIndex((w) => String(w.id) === id), cur = i >= 0 ? list[i] : null;
          if (cur && mode !== 'merge') continue;                    // restore: never touch a weight that exists here
          if (r.deleted) { if (!archive.weights[id]) archive.weights[id] = cur || r.payload; if (cur) { hide.add(id); counts.deleted.weights++; } }
          else if (cur) { replacedStore.weights[id] = cur; list[i] = { ...r.payload }; counts.replaced.weights++; }
          else { list.push({ ...r.payload }); counts.added.weights++; }
          const now = list.find((w) => String(w.id) === id);
          setRec(m, 'weights', id, r, r.deleted ? null : now);
        }
        await saveArchive(); await saveReplaced();
        if (hide.size) state.x.weight = list.filter((w) => !hide.has(String(w.id)));
        await saveX('weight');
      }
      for (const type of LISTS) {
        if (!by[type].length) continue;
        const list = (state.x[type] = state.x[type] || []); const hide = new Set();
        for (const r of by[type]) {
          const id = String(r.id), i = list.findIndex((x) => x && String(x.id) === id), cur = i >= 0 ? list[i] : null;
          if (cur && mode !== 'merge') continue;                    // restore: never touch a record that exists here
          if (r.deleted) { if (!archive[type][id]) archive[type][id] = cur || r.payload; if (cur) { hide.add(id); counts.deleted[type]++; } }
          else if (cur) { replacedStore[type][id] = cur; list[i] = restoreThumb({ ...r.payload }, cur); counts.replaced[type]++; }
          else { list.push({ ...r.payload }); counts.added[type]++; }
          const now = list.find((x) => x && String(x.id) === id);
          setRec(m, type, id, r, r.deleted || hide.has(id) ? null : now);
        }
        await saveArchive(); await saveReplaced();
        if (hide.size) state.x[type] = list.filter((x) => !hide.has(String(x.id)));
        cache[type] = new Map((state.x[type] || []).map((x) => [String(x.id), x]));
        await saveX(type);
      }
      for (const r of by.settings) {
        // Local settings are never overwritten: cloud settings only fill a device that has none yet.
        const sk = key('settings', 'settings'), prev = m.rec[sk] || {};
        // A device with no settings takes the cloud's. A device that has synced before takes the cloud's only when another device changed them
        // after this device's last change (name, goal, goal name). A local edit not yet uploaded is always newer → kept and pushed.
        const fillEmpty = !state.hasSavedGoal, newerRemote = !!prev.p && r.updated_at > (prev.t || 0);
        if ((fillEmpty || newerRemote) && r.payload && r.payload.goal && typeof r.payload.goal === 'object') {
          state.goalConfig = { ...state.goalConfig, ...r.payload.goal }; state.hasSavedGoal = true; await StorageEngine.set(KEY_GOAL, state.goalConfig); counts.settings++;
          if (r.payload.userName && (newerRemote || !state.hasSavedName)) { state.userName = String(r.payload.userName); state.hasSavedName = true; await StorageEngine.set('su3rah_username', state.userName); }
        }
        if (counts.settings) m.rec[sk] = { ...prev, h: hashOf(settingsPayload()), t: r.updated_at, p: r.updated_at, d: 0 };
        else if (state.hasSavedGoal) m.rec[sk] = { ...prev, h: hashOf(settingsPayload()), t: Math.max(prev.t || 0, r.updated_at + 1) };   // local kept → pushed as newest
      }
    } finally { applying = false; refreshCache(); }
    // Record what the local copy now hashes to, so applied records are not pushed back.
    localRecords(m);
    const n = Object.values(counts.added).reduce((a, b) => a + b, 0) + Object.values(counts.replaced).reduce((a, b) => a + b, 0) + Object.values(counts.deleted).reduce((a, b) => a + b, 0) + counts.settings;
    if (n) { try { renderApp(); if (typeof renderActiveChat === 'function') renderActiveChat(); if (typeof renderProductsList === 'function') renderProductsList(); } catch (_) {} }
    return counts;
  }

  // ---------- merge a pulled set against the matching local records ----------
  async function mergeAndApply(locals, remote, m) {
    const remoteKeys = new Set(remote.map((r) => key(r.type, r.id)));
    const apply = [], push = [], conflicts = [];
    for (const type of TYPES) {
      const L = locals.filter((r) => r.type === type && remoteKeys.has(key(type, r.id)));
      const R = remote.filter((r) => r.type === type);
      if (!R.length) continue;
      const res = M.merge(L, R);
      res.applyLocal.forEach((r) => apply.push({ ...r, type }));
      res.pushToRemote.forEach((r) => push.push({ ...r, type }));
      conflicts.push(...res.conflicts.map((c) => type + ':' + c.id));
    }
    const counts = await applyRemote(apply, m, 'merge');
    if (push.length) await pushAll(push, m);
    if (conflicts.length) console.info(TAG + ' equal-timestamp conflicts kept as copies:', conflicts.join(', '));
    return { counts, pushed: push.length, conflicts: conflicts.length };
  }

  // ---------- local deletions: keep a full copy before the app drops the record ----------
  function refreshCache() {
    cache.meals = new Map((state.meals || []).map((x) => [String(x.id), x]));
    cache.chats = new Map((state.chatSessions || []).map((x) => [String(x.id), x]));
    for (const t of LISTS) cache[t] = new Map(((state.x && state.x[t]) || []).filter((x) => x && x.id != null).map((x) => [String(x.id), x]));
  }
  // products / recipes have no tombstones: keep a full copy of anything removed from the list before it is written.
  async function noteExtra(type, list) {
    if (!archive) await loadStores();
    const now = new Set((list || []).map((x) => String(x && x.id)));
    let changed = false;
    for (const [id, rec] of cache[type]) if (!now.has(id) && !archive[type][id]) { archive[type][id] = rec; changed = true; }
    cache[type] = new Map((list || []).filter((x) => x && x.id != null).map((x) => [String(x.id), x]));
    if (changed) await saveArchive();
  }
  async function noteList(type, list) {
    if (!archive) await loadStores();
    const now = new Set((list || []).map((x) => String(x && x.id)));
    let changed = false;
    for (const [id, rec] of cache[type]) if (!now.has(id) && DataGuard.tomb[type].has(id) && !archive[type][id]) { archive[type][id] = rec; changed = true; }
    cache[type] = new Map((list || []).map((x) => [String(x.id), x]));
    if (changed) await saveArchive();
  }
  const WATCH = new Set([KEY_MEALS, KEY_CHAT_SESSIONS, KEY_WEIGHT, KEY_GOAL, 'su3rah_username', KEY_TOMBSTONES, KEY_PRODUCTS, KEY_RECIPES, KEY_EXERCISES]);
  StorageEngine.set = async function (k, value, opts) {
    if (!applying && (k === KEY_MEALS || k === KEY_CHAT_SESSIONS)) { try { await noteList(k === KEY_MEALS ? 'meals' : 'chats', value); } catch (_) {} }
    if (!applying && (k === KEY_PRODUCTS || k === KEY_RECIPES || k === KEY_EXERCISES)) { try { await noteExtra(k === KEY_PRODUCTS ? 'products' : k === KEY_RECIPES ? 'recipes' : 'exercises', value); } catch (_) {} }
    let prevKey = null;
    if (k === KEY_API_KEY && !applyingSecret) { try { prevKey = String((await StorageEngine.get(KEY_API_KEY, '')) || ''); } catch (_) { prevKey = ''; } }
    const r = await rawSet(k, value, opts);
    if (!applying && WATCH.has(k)) schedule();
    if (prevKey !== null && prevKey !== String(value || '')) {   // the Gemini key really changed on this device (settings, onboarding, import)
      try { await rawSet(SECRET_META_KEY, { updatedAt: Date.now() }); } catch (_) {}
      scheduleSecretPush();
    }
    return r;
  };

  // ---------- backup ----------
  function exportBackup(tag) {
    const payload = buildBackupPayload(false);                 // never includes API keys
    payload.data.cloudArchive = { deleted: archive || {}, replaced: replacedStore || {} };
    const blob = new Blob([JSON.stringify(payload, null, 1)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `su3rah-backup-${getTodayDateString()}${tag ? '-' + tag : ''}.json`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
    return payload;
  }

  // ---------- first-time upload ----------
  async function firstUpload(m, opts) {
    const resuming = !!(m.first && m.first.started);
    if (!resuming) {
      // Automatic: no confirmation prompt. Only what is not in the cloud yet is counted.
      const pre = localRecords(m).filter((r) => { const x = m.rec[key(r.type, r.id)]; return !x || x.p !== r.updated_at; }); const c = countsOf(pre);
      // Full local backup on the device first — once per account on this device (not on every launch or retry).
      let bkDone = false; const bkKey = 'su3rah_cloud_backup_done_' + (user && user.sub);
      try { bkDone = !!localStorage.getItem(bkKey); } catch (_) {}
      if (!bkDone) { exportBackup('before-cloud'); try { localStorage.setItem(bkKey, String(Date.now())); } catch (_) {} }
      m.first = { started: Date.now(), before: c, batchesDone: 0 };
      await saveMeta();
    }
    const started = Date.now();
    const locals = localRecords(m);
    const before = countsOf(locals);
    const todo = locals.filter((r) => { const x = m.rec[key(r.type, r.id)]; return !x || x.p !== r.updated_at; });
    setStatus(resuming ? 'جارٍ استئناف الرفع…' : 'جارٍ الرفع…');
    const pr = await pushAll(todo, m, (i, n) => { m.first.batchesDone = (m.first.batchesDone || 0) + 1; m.first.lastBatch = i + '/' + n; setStatus(`جارٍ الرفع… دفعة ${i} من ${n}`); });
    // Verify: pull everything and check that every local record is in the cloud.
    const remote = await pullAll(0);
    const rk = new Set(remote.map((r) => key(r.type, r.id)));
    const cloud = zero();
    locals.forEach((r) => { if (!r.deleted && r.type !== 'settings' && rk.has(key(r.type, r.id))) cloud[r.type]++; });
    const report = { before, cloud, remoteTotal: countsOf(remote), sent: pr.sent, applied: pr.applied, skipped: pr.skipped, tooBig: pr.tooBig };
    S.lastReport = report; m.first.check = report;
    const missing = Object.keys(before).reduce((a, t) => a + Math.max(0, before[t] - cloud[t]), 0);
    if (Object.keys(before).some((t) => cloud[t] !== before[t]) && missing > (pr.rejected || []).length + (pr.tooBig || []).length) {   // records the server refused (bad id) are reported in the console, not a failure
      await saveMeta();
      setStatus(`لم يكتمل الرفع — عدم تطابق: على جهازك ${before.meals} وجبة و${before.chats} محادثة و${before.weights} وزن، ووُجد في السحابة ${cloud.meals} و${cloud.chats} و${cloud.weights}.${pr.tooBig.length ? ' (' + pr.tooBig.length + ' سجل أكبر من 512KB)' : ''}`, 'err');
      return { mismatch: report };
    }
    m.first.done = Date.now(); m.since = started; await saveMeta();
    const merged = await mergeAndApply(locals, remote, m);    // records only in the cloud (another device) are added here
    await saveMeta();
    report.photos = await pushPhotos(m);
    report.merged = merged; report.addedFromCloud = merged.counts.added;
    setStatus(`تمت المزامنة — رُفعت ${before.meals} وجبة و${before.chats} محادثة و${before.weights} وزن.`, 'ok');
    return { done: report };
  }

  // ---------- syncNow ----------
  const ready = () => typeof state !== 'undefined' && state.booted && DataGuard.verified.meals && DataGuard.verified.chats;
  async function syncNow(opts = {}) {
    if (!user) return { skipped: 'signed_out' };
    if (!ready()) { schedule(1500); return { skipped: 'not_ready' }; }
    if (running) { again = true; return running; }
    running = (async () => {
      try {
        await storageReady();
        await loadStores();
        const m = meta();
        if (!m.first || !m.first.done) return await firstUpload(m, opts);
        if (!opts.quiet) setStatus('جارٍ المزامنة…');
        const started = Date.now();
        const locals = localRecords(m);
        const changed = locals.filter((r) => { const x = m.rec[key(r.type, r.id)]; return !x || x.p !== r.updated_at; });
        const pr = await pushAll(changed, m);
        // Full read on app open, on «مزامنة الآن» and every 20th automatic tick: a record another device pushed late (logged, then the app was
        // closed before its 3 s push) keeps its old time and a time window missed it. light = automatic tick: re-read only the last 10 min.
        const since = opts.full || opts.interactive || pr.skipped > 0 ? 0 : Math.max(0, (m.since || 0) - (opts.light ? 10 * 60e3 : OVERLAP_MS));
        const remote = await pullAll(since);
        const res = await mergeAndApply(localRecords(m), remote, m);
        const photos = await pushPhotos(m);
        m.since = started; m.lastAt = Date.now(); await saveMeta();
        S.lastReport = { pushed: pr.sent, pulled: remote.length, ...res, photos };
        if (!opts.quiet || S.kind === 'err') setStatus('تمت المزامنة', 'ok');
        AUTO.fails = 0; paintAuto();
        return S.lastReport;
      } catch (e) {
        console.error(TAG + ' ' + (e && e.code || 'error') + ': ' + (e && e.message));
        setStatus(e instanceof SyncError ? e.message : 'تعذّرت المزامنة: ' + (e && e.message), 'err');
        if (e && (e.code === 'network' || e.code === 'timeout')) schedule(30000);
        return { error: e && (e.code || e.message) };
      } finally {
        running = null;
        if (again) { again = false; schedule(); }
      }
    })();
    return running;
  }
  function schedule(ms, opts) {
    if (!user) return;
    clearTimeout(timer);
    timer = setTimeout(() => { syncNow(opts || { quiet: S.status === 'تمت الاستعادة' }); }, ms == null ? DEBOUNCE_MS : ms);
  }

  // ---------- recovery: pull everything, add only what is missing (never overwrites local data) ----------
  async function restoreFromCloud() {
    if (!user) { setStatus('سجّل الدخول أولاً لاستعادة بياناتك من السحابة.', 'err'); return { skipped: 'signed_out' }; }
    if (!ready()) { setStatus('انتظر اكتمال تحميل بياناتك ثم أعد المحاولة.', 'err'); return { skipped: 'not_ready' }; }
    if (running) await running;
    setStatus('جارٍ الاستعادة من السحابة…');
    try {
      await storageReady();
      await loadStores(); const m = meta();
      const remote = await pullAll(0);
      const res = await applyRemote(remote, m, 'add');
      await saveMeta();
      const a = res.added;
      setStatus(`تمت الاستعادة: أُضيف ${a.meals} وجبة و${a.chats} محادثة و${a.weights} وزن (لم يُستبدل أي شيء على جهازك).`, 'ok');
      return res;
    } catch (e) { setStatus(e instanceof SyncError ? e.message : 'تعذّرت الاستعادة.', 'err'); return { error: e && (e.code || e.message) }; }
  }

  // ---------- photos: upload (one per request, compressed) ----------
  // Every photo referenced by a live meal / product. id → local bytes (null when it was never downloaded here).
  function livePhotos() {
    const live = new Map();
    for (const x of state.meals || []) {
      if (!x) continue;
      const imgs = rawImgs(x);
      if (imgs.length) imgs.forEach((d) => live.set(photoIdOf(d), d));
      else (Array.isArray(x.photoIds) ? x.photoIds : []).filter(validPhotoId).forEach((id) => { if (!live.has(id)) live.set(id, null); });
    }
    for (const t of LISTS) for (const x of (state.x && state.x[t]) || []) {
      if (!x) continue;
      if (isData(x.thumb)) live.set(photoIdOf(x.thumb), x.thumb);
      else if (validPhotoId(x.thumbId) && !live.has(x.thumbId)) live.set(x.thumbId, null);
    }
    return live;
  }
  async function compressForUpload(data) {
    if (/^data:image\/webp/.test(data) && dataBytes(data) <= PHOTO_TARGET) return data;   // already captured with the new settings
    if (typeof window.compressPhotoSrc !== 'function') return data;
    try { return await window.compressPhotoSrc(data); } catch (_) { return data; }
  }
  async function pushPhotos(m) {
    m.photos = m.photos || {};
    const live = livePhotos();
    const res = { live: live.size, sent: 0, deleted: 0, tooBig: [], bytesBefore: 0, bytesAfter: 0 };
    let n = 0;
    for (const [id, data] of live) {
      if (!data || m.photos[id] === 1) continue;
      const up = await compressForUpload(data);
      const body = JSON.stringify({ id, data: up, updated_at: Date.now(), deleted: 0 });
      if (enc.encode(body).length > MAX_PHOTO_REQ) { res.tooBig.push(id); continue; }
      await api('/api/sync/photo', { method: 'POST', headers: { 'content-type': 'application/json' }, body }, PUSH_TIMEOUT_MS);
      m.photos[id] = 1; res.sent++; res.bytesBefore += dataBytes(data); res.bytesAfter += dataBytes(up);
      S.photoLog.push({ id, before: dataBytes(data), after: dataBytes(up) });
      if (++n % 5 === 0) await saveMeta();
    }
    // A photo no record references any more (its meal / product was deleted or its photo replaced) → soft delete (bytes kept).
    for (const id of Object.keys(m.photos)) {
      if (m.photos[id] !== 1 || live.has(id)) continue;
      await api('/api/sync/photo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, updated_at: Date.now(), deleted: 1 }) });
      m.photos[id] = 'd'; res.deleted++;
    }
    if (res.tooBig.length) console.warn(TAG + ' photos not uploaded (over 300 KB after compression):', res.tooBig.join(', '));
    await saveMeta();
    S.lastPhotos = res;
    return res;
  }

  // ---------- photos: lazy download (only when a photo is shown) ----------
  const mem = new Map(), inflight = new Map(), failedAt = new Map();
  let aliasTimer = null, attachTimer = null; const attachQ = new Set();
  function saveAliasSoon() { clearTimeout(aliasTimer); aliasTimer = setTimeout(() => { rawSet(ALIAS_KEY, alias, { mirror: false }).catch(() => {}); }, 800); }
  function fetchPhoto(id) {
    if (mem.has(id)) return Promise.resolve(mem.get(id));
    if (inflight.has(id)) return inflight.get(id);
    if (!user || Date.now() - (failedAt.get(id) || 0) < 60e3) return Promise.resolve(null);
    const p = api('/api/sync/photo?id=' + encodeURIComponent(id), { method: 'GET' })
      .then((j) => {
        if (!j || !isData(j.data)) { failedAt.set(id, Date.now()); return null; }
        mem.set(id, j.data);
        const h = contentHash(j.data); idMemo.set(j.data, h);
        if (('ph_' + h) !== id) { alias[h] = id; saveAliasSoon(); }
        if (all && user) { const m = meta(); m.photos = m.photos || {}; m.photos[id] = 1; }   // already in the cloud: never re-uploaded
        return j.data;
      })
      .catch(() => { failedAt.set(id, Date.now()); return null; })
      .finally(() => inflight.delete(id));
    inflight.set(id, p);
    return p;
  }
  // Downloaded bytes are attached to the record so the photo stays on this device (its payload — ids only — is unchanged).
  function attachSoon(kind, recId) {
    attachQ.add(kind + '\u0000' + recId);
    clearTimeout(attachTimer);
    attachTimer = setTimeout(async () => {
      const q = [...attachQ]; attachQ.clear();
      let meals = false; const lists = new Set();
      for (const k of q) {
        const [kind2, id] = k.split('\u0000');
        if (kind2 === 'meals') {
          const x = (state.meals || []).find((r) => String(r.id) === id);
          if (!x || rawImgs(x).length || !Array.isArray(x.photoIds)) continue;
          const imgs = x.photoIds.map((i) => mem.get(i)); if (imgs.some((d) => !d)) continue;
          x.images = imgs; x.image = imgs[0]; meals = true;
        } else {
          const x = ((state.x && state.x[kind2]) || []).find((r) => r && String(r.id) === id);
          if (!x || isData(x.thumb) || !mem.get(x.thumbId)) continue;
          x.thumb = mem.get(x.thumbId); lists.add(kind2);
        }
      }
      try {
        if (meals) { await persistMeals(); renderApp(); }
        for (const t of lists) { await saveX(t); if (t === 'products' && typeof renderProductsList === 'function') renderProductsList(); }
      } catch (_) {}
    }, 250);
  }
  // Called while rendering: returns the bytes it already has, starts the download of the rest.
  function lazy(kind, rec, onScreen) {
    if (!rec) return [];
    const ids = kind === 'meals' ? (Array.isArray(rec.photoIds) ? rec.photoIds : []).filter(validPhotoId) : (validPhotoId(rec.thumbId) ? [rec.thumbId] : []);
    if (!ids.length) return [];
    const have = ids.map((id) => mem.get(id)).filter(Boolean);
    if (have.length === ids.length) { attachSoon(kind, String(rec.id)); return have; }
    if (onScreen === false) return have;                        // rendered into a hidden view: download later, when it is shown
    ids.forEach((id) => { if (!mem.has(id)) fetchPhoto(id).then((d) => { if (d && ids.every((i) => mem.has(i))) attachSoon(kind, String(rec.id)); }); });
    return have;
  }
  async function cloudPhotoCount() {
    let cursor = null, n = 0, deleted = 0, pages = 0;
    do { const j = await api('/api/sync/photos?since=0' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), { method: 'GET' }); (j.photos || []).forEach((p) => (p.deleted ? deleted++ : n++)); cursor = j.has_more ? j.next_cursor : null; } while (cursor && ++pages < 200);
    return { live: n, deleted };
  }
  window.Su3rahPhotos = { lazy, idOf: photoIdOf, live: () => livePhotos().size, cloudCount: cloudPhotoCount, _mem: mem };

  // ---------- Gemini key (encrypted on the server; only through the authenticated /api/me/secrets) ----------
  function scheduleSecretPush() { if (!user) return; clearTimeout(secretTimer); secretTimer = setTimeout(() => { syncSecrets().catch(() => {}); }, 1500); }
  async function syncSecrets() {
    if (!user) return { skipped: 'signed_out' };
    const t0 = performance.now();
    const local = String(state.apiKey || '').trim();
    const lm = (await StorageEngine.get(SECRET_META_KEY, null)) || {};
    let j;
    try { j = await api('/api/me/secrets', { method: 'GET' }); }
    catch (e) { S.lastSecrets = { error: e.code || e.message }; console.warn(TAG + ' secrets: ' + (e.code || 'error')); return S.lastSecrets; }
    const remote = typeof j.gemini_key === 'string' ? j.gemini_key : '';
    let action = 'none';
    if (remote && remote !== local && (!local || Number(j.updated_at || 0) > Number(lm.updatedAt || 0))) {
      applyingSecret = true;
      try {
        if (local) await rawSet(SECRET_PREV_KEY, local);   // the previous key stays on this device
        state.apiKey = remote;
        await StorageEngine.set(KEY_API_KEY, remote);                         // local copy kept, same key as before
        await rawSet(SECRET_META_KEY, { updatedAt: Number(j.updated_at) || Date.now() });
      } finally { applyingSecret = false; }
      try { if (typeof KeyStatus !== 'undefined') KeyStatus.gemini = null; renderApp(); } catch (_) {}
      action = 'pulled';
    } else if (local && local !== remote) {
      const ts = Number(lm.updatedAt) || Date.now();
      try { await api('/api/me/secrets', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ gemini_key: local, updated_at: ts }) }); action = 'pushed'; }
      catch (e) { S.lastSecrets = { error: e.code || e.message }; return S.lastSecrets; }
    }
    S.lastSecrets = { action, ms: Math.round(performance.now() - t0) };
    return S.lastSecrets;
  }

  // ---------- automatic restore on sign-in: pull + merge, no button needed ----------
  async function waitReady(ms) { const end = Date.now() + ms; while (!ready() && Date.now() < end) await new Promise((r) => setTimeout(r, 200)); return ready(); }
  function autoRestore() {
    if (restoring) return restoring;
    restoring = (async () => {
      const t0 = performance.now(), times = {};
      setStatus('جارٍ استعادة بياناتك…');
      try {
        if (!(await waitReady(20000))) throw new SyncError('انتظر اكتمال تحميل بياناتك ثم أعد المحاولة.', 'not_ready');
        if (running) { try { await running; } catch (_) {} }
        await storageReady();
        await loadStores(); const m = meta();
        try { alias = (await StorageEngine.get(ALIAS_KEY, null)) || alias; } catch (_) {}
        let t = performance.now();
        await syncSecrets(); times.secrets = Math.round(performance.now() - t);
        t = performance.now(); const remote = await pullAll(0); times.pull = Math.round(performance.now() - t);
        // Onboarding reads this: an account that already has a plan in the cloud is not asked its height / goal again.
        S.cloudPlan = remote.some((r) => r && r.type === 'settings' && !r.deleted && r.payload && r.payload.goal && typeof r.payload.goal === 'object');
        t = performance.now();
        let counts;
        if (m.first && m.first.done) counts = (await mergeAndApply(localRecords(m), remote, m)).counts;
        else counts = await applyRemote(remote, m, 'add');           // first time on this device: only adds, never overwrites
        times.merge = Math.round(performance.now() - t);
        m.restoredAt = Date.now(); await saveMeta();
        S.lastRestore = { pulled: remote.length, added: counts.added, replaced: counts.replaced, ms: Math.round(performance.now() - t0), times };
        setStatus('تمت الاستعادة', 'ok');
        console.info('[su3rah-auth] restore: ' + JSON.stringify(times) + ' total=' + S.lastRestore.ms + 'ms');
        return S.lastRestore;
      } catch (e) {
        const code = e && e.code;
        if (code === 'timeout') console.error('[su3rah-auth] restore: timeout after ' + TIMEOUT_MS + 'ms');
        else console.error(TAG + ' restore ' + (code || 'error') + ': ' + (e && e.message));
        setStatus(code === 'timeout' ? TIMEOUT_MSG : (e instanceof SyncError ? e.message : 'تعذّرت الاستعادة.'), 'err');
        return { error: code || (e && e.message) };
      } finally {
        restoring = null;
        if (user) schedule(400, { quiet: true });                  // then the normal sync (first upload asks once, as before)
        autoStart(); paintAuto();
      }
    })();
    return restoring;
  }

  // ---------- auth wiring ----------
  function paintBox() { const b = $('sync-box'); if (b) b.classList.toggle('hidden', !user); paintAuto(); }
  function onAuth(e) {
    const d = (e && e.detail) || {};
    const u = d.user;
    const prev = user && user.sub;
    user = u && u.sub ? { sub: String(u.sub) } : null;
    paintBox();
    if (!user) { clearTimeout(timer); clearTimeout(secretTimer); autoStop(); setStatus(''); return; }
    if (prev !== user.sub) {                                     // sign-in or app open
      all = null;
      if (d.fresh) { autoRestore(); return; }                    // a new sign-in: restore starts now (the sign-in panel waits on it)
      (async () => {
        await storageReady();
        await loadStores();
        try { alias = (await StorageEngine.get(ALIAS_KEY, null)) || {}; } catch (_) {}
        const m = meta();
        if (!m.restoredAt) autoRestore();                          // signed in before this version: never restored on this device
        else { setStatus('بانتظار المزامنة…'); schedule(300, { quiet: true, full: true }); syncSecrets().catch(() => {}); }
        autoStart(); paintAuto();
      })();
    }
  }
  window.addEventListener('su3rah-auth', onAuth);
  // The sign-in script runs first and may already have announced the user (this file loads later, over the network): catch up.
  { const st = window.__su3rahAuthState; if (st && st.user && !user) onAuth({ detail: { user: st.user, fresh: false } }); }
  window.addEventListener('online', () => schedule(1000));
  const boot = setInterval(() => { if (typeof state !== 'undefined' && state.booted) { clearInterval(boot); refreshCache(); } }, 300);

  window.Su3rahSync = { setAuto, autoOn, lastSyncAt, _auto: AUTO, syncNow, restoreFromCloud, autoRestore, whenRestored: () => restoring, syncSecrets, pushPhotos: () => (all && user ? pushPhotos(meta()) : null), exportBackup: () => exportBackup(''), _state: S, _meta: () => all && user ? meta() : null };
})();
