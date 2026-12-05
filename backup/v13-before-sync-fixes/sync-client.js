/* سُعرة — cloud sync client (Cloudflare D1 through /api/sync/*). Loaded after the app script; uses its globals
 * (state, StorageEngine, DataGuard, persistMeals, persistChats, saveX, mergeById, stripMealImages, recordStamp ...).
 *
 * SAFETY RULES (enforced here):
 *  - Only adds or merges. No existing storage key / IndexedDB store is deleted or renamed. New keys only:
 *      su3rah_cloud_sync_v1      sync bookkeeping per Google account (hashes, timestamps, first-upload progress)
 *      su3rah_cloud_deleted_v1   full copies of soft-deleted records (deleted here or on another device)
 *      su3rah_cloud_replaced_v1  the previous local version of any record a newer cloud version replaced
 *  - A record is hidden locally only AFTER its full copy is saved in su3rah_cloud_deleted_v1.
 *  - Never uploads API keys, tokens or the session: payloads are meals / chats / weights and
 *    settings = { goal, userName, replyLength } only. Photos are not uploaded (size); they stay on the device.
 *  - Signed out → nothing runs, everything stays local.
 */
(function () {
  'use strict';
  const M = window.Su3rahSyncMerge;
  const META_KEY = 'su3rah_cloud_sync_v1', ARCHIVE_KEY = 'su3rah_cloud_deleted_v1', REPLACED_KEY = 'su3rah_cloud_replaced_v1';
  const KEY_WEIGHT = 'su3rah_weight_log';
  const BATCH = 100, DEBOUNCE_MS = 3000, MAX_BYTES = 512 * 1024, OVERLAP_MS = 24 * 3600e3;
  const TYPES = ['meals', 'chats', 'weights', 'settings'];
  const TAG = '[su3rah-sync]';
  const $ = (id) => document.getElementById(id);
  const enc = new TextEncoder();

  let user = null, all = null, archive = null, replacedStore = null;
  let running = null, again = false, timer = null, applying = false, askedThisSession = false;
  const cache = { meals: new Map(), chats: new Map() };
  const S = { lastReport: null, status: '' };

  // ---------- status ----------
  function setStatus(text, kind) {
    S.status = text || '';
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
    if (status === 400) return new SyncError('رفض الخادم البيانات (' + (code || 'bad_request') + ').', code);
    if (status === 404 || status === 405) return new SyncError('مسار المزامنة غير منشور على الخادم.', 'not_deployed');
    return new SyncError('تعذّرت المزامنة (HTTP ' + status + ').', 'http_' + status);
  }

  // ---------- storage (new keys only; written with the original StorageEngine.set) ----------
  const rawSet = StorageEngine.set.bind(StorageEngine);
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
  const payloadOf = {
    meals: (m) => clean(stripMealImages(m)),
    chats: (c) => clean(stripChat(c)),
    weights: (w) => clean(w),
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
    for (const id of DataGuard.tomb.meals) if (!mealIds.has(id)) out.push(mkDeleted(m, 'meals', id));
    const chatIds = new Set();
    for (const c of state.chatSessions || []) {
      if (!c || c.id == null || !(c.messages || []).some((x) => x && x.role === 'user')) continue;   // an untouched welcome chat is not user data
      const id = String(c.id); chatIds.add(id); out.push(mk(m, 'chats', id, payloadOf.chats(c), num(c.updatedAt) || tsFromId(c.id)));
    }
    for (const id of DataGuard.tomb.chats) if (!chatIds.has(id)) out.push(mkDeleted(m, 'chats', id));
    for (const w of (state.x && state.x.weight) || []) { if (w && w.id != null) out.push(mk(m, 'weights', String(w.id), payloadOf.weights(w), num(w.updatedAt || w.at))); }
    for (const id of Object.keys(archive.weights)) if (!(state.x.weight || []).some((w) => String(w.id) === id)) out.push(mkDeleted(m, 'weights', id));
    if (state.hasSavedGoal) out.push(mk(m, 'settings', 'settings', settingsPayload(), 0));
    return out;
  }
  const countsOf = (recs) => recs.reduce((a, r) => { if (!r.deleted && r.type !== 'settings') a[r.type]++; return a; }, { meals: 0, chats: 0, weights: 0 });

  // ---------- network ----------
  async function api(path, opts) {
    let r;
    try { r = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...opts }); }
    catch (e) { throw new SyncError('تعذّر الاتصال بالخادم — ستُعاد المحاولة تلقائياً.', 'network'); }
    let body = null; try { body = await r.json(); } catch (_) {}
    if (!r.ok || !body) { const e = httpError(r.ok ? 404 : r.status, body); if (e.code === 'unauthorized') { user = null; } throw e; }
    return body;
  }
  const wire = (r) => ({ type: r.type, id: r.id, updated_at: r.updated_at, deleted: r.deleted, payload: r.payload });
  // Pushes in batches of 100. After each batch the marker is saved (`onBatch`), so a refresh resumes instead of re-sending.
  async function pushAll(recs, m, onBatch) {
    const res = { applied: 0, skipped: 0, tooBig: [] , sent: 0 };
    const ok = [];
    for (const r of recs) { if (enc.encode(JSON.stringify(r.payload)).length > MAX_BYTES - 64) res.tooBig.push(r.type + ':' + r.id); else ok.push(r); }
    for (let i = 0; i < ok.length; i += BATCH) {
      const chunk = ok.slice(i, i + BATCH);
      const j = await api('/api/sync/push', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ records: chunk.map(wire) }) });
      res.applied += j.applied || 0; res.skipped += j.skipped || 0; res.sent += chunk.length;
      chunk.forEach((r) => { const k = key(r.type, r.id); m.rec[k] = { ...(m.rec[k] || {}), p: r.updated_at }; });
      if (onBatch) onBatch(i / BATCH + 1, Math.ceil(ok.length / BATCH));
      await saveMeta();
    }
    if (res.tooBig.length) console.warn(TAG + ' not uploaded (over 512 KB):', res.tooBig.join(', '));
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
    const counts = { added: { meals: 0, chats: 0, weights: 0 }, replaced: { meals: 0, chats: 0, weights: 0 }, deleted: { meals: 0, chats: 0, weights: 0 }, settings: 0 };
    if (!list.length) return counts;
    const by = { meals: [], chats: [], weights: [], settings: [] };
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
      for (const r of by.settings) {
        // Local settings are never overwritten: cloud settings only fill a device that has none yet.
        if (!state.hasSavedGoal && r.payload && r.payload.goal && typeof r.payload.goal === 'object') {
          state.goalConfig = { ...state.goalConfig, ...r.payload.goal }; state.hasSavedGoal = true; await StorageEngine.set(KEY_GOAL, state.goalConfig); counts.settings++;
          if (!state.hasSavedName && r.payload.userName) { state.userName = String(r.payload.userName); state.hasSavedName = true; await StorageEngine.set('su3rah_username', state.userName); }
        }
        const sk = key('settings', 'settings'), prev = m.rec[sk] || {};
        if (counts.settings) m.rec[sk] = { ...prev, h: hashOf(settingsPayload()), t: r.updated_at, p: r.updated_at, d: 0 };
        else if (state.hasSavedGoal) m.rec[sk] = { ...prev, h: hashOf(settingsPayload()), t: Math.max(prev.t || 0, r.updated_at + 1) };   // local kept → pushed as newest
      }
    } finally { applying = false; refreshCache(); }
    // Record what the local copy now hashes to, so applied records are not pushed back.
    localRecords(m);
    const n = Object.values(counts.added).reduce((a, b) => a + b, 0) + Object.values(counts.replaced).reduce((a, b) => a + b, 0) + Object.values(counts.deleted).reduce((a, b) => a + b, 0) + counts.settings;
    if (n) { try { renderApp(); if (typeof renderActiveChat === 'function') renderActiveChat(); } catch (_) {} }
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
  }
  async function noteList(type, list) {
    if (!archive) await loadStores();
    const now = new Set((list || []).map((x) => String(x && x.id)));
    let changed = false;
    for (const [id, rec] of cache[type]) if (!now.has(id) && DataGuard.tomb[type].has(id) && !archive[type][id]) { archive[type][id] = rec; changed = true; }
    cache[type] = new Map((list || []).map((x) => [String(x.id), x]));
    if (changed) await saveArchive();
  }
  const WATCH = new Set([KEY_MEALS, KEY_CHAT_SESSIONS, KEY_WEIGHT, KEY_GOAL, 'su3rah_username', KEY_TOMBSTONES]);
  StorageEngine.set = async function (k, value, opts) {
    if (!applying && (k === KEY_MEALS || k === KEY_CHAT_SESSIONS)) { try { await noteList(k === KEY_MEALS ? 'meals' : 'chats', value); } catch (_) {} }
    const r = await rawSet(k, value, opts);
    if (!applying && WATCH.has(k)) schedule();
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
      if (askedThisSession && !opts.interactive) { setStatus('لم تُرفع بياناتك بعد — اضغط «مزامنة الآن» للبدء.', 'err'); return { pending: true }; }
      askedThisSession = true;
      const pre = localRecords(m); const c = countsOf(pre);
      exportBackup('before-cloud');                              // full local backup on the device first
      const yes = window.confirm(`سيتم رفع ${c.meals} وجبة و${c.chats} محادثة و${c.weights} وزن إلى حسابك. متابعة؟`);
      if (!yes) { setStatus('لم يُرفع شيء — بياناتك محفوظة على هذا الجهاز فقط.', ''); return { cancelled: true }; }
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
    const cloud = { meals: 0, chats: 0, weights: 0 };
    locals.forEach((r) => { if (!r.deleted && r.type !== 'settings' && rk.has(key(r.type, r.id))) cloud[r.type]++; });
    const report = { before, cloud, remoteTotal: countsOf(remote), sent: pr.sent, applied: pr.applied, skipped: pr.skipped, tooBig: pr.tooBig };
    S.lastReport = report; m.first.check = report;
    if (cloud.meals !== before.meals || cloud.chats !== before.chats || cloud.weights !== before.weights) {
      await saveMeta();
      setStatus(`لم يكتمل الرفع — عدم تطابق: على جهازك ${before.meals} وجبة و${before.chats} محادثة و${before.weights} وزن، ووُجد في السحابة ${cloud.meals} و${cloud.chats} و${cloud.weights}.${pr.tooBig.length ? ' (' + pr.tooBig.length + ' سجل أكبر من 512KB)' : ''}`, 'err');
      return { mismatch: report };
    }
    m.first.done = Date.now(); m.since = started; await saveMeta();
    const merged = await mergeAndApply(locals, remote, m);    // records only in the cloud (another device) are added here
    await saveMeta();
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
        await loadStores();
        const m = meta();
        if (!m.first || !m.first.done) return await firstUpload(m, opts);
        setStatus('جارٍ المزامنة…');
        const started = Date.now();
        const locals = localRecords(m);
        const changed = locals.filter((r) => { const x = m.rec[key(r.type, r.id)]; return !x || x.p !== r.updated_at; });
        const pr = await pushAll(changed, m);
        const since = opts.full || pr.skipped > 0 ? 0 : Math.max(0, (m.since || 0) - OVERLAP_MS);
        const remote = await pullAll(since);
        const res = await mergeAndApply(localRecords(m), remote, m);
        m.since = started; m.lastAt = Date.now(); await saveMeta();
        S.lastReport = { pushed: pr.sent, pulled: remote.length, ...res };
        setStatus('تمت المزامنة', 'ok');
        return S.lastReport;
      } catch (e) {
        console.error(TAG + ' ' + (e && e.code || 'error') + ': ' + (e && e.message));
        setStatus(e instanceof SyncError ? e.message : 'تعذّرت المزامنة: ' + (e && e.message), 'err');
        if (e && e.code === 'network') schedule(30000);
        return { error: e && (e.code || e.message) };
      } finally {
        running = null;
        if (again) { again = false; schedule(); }
      }
    })();
    return running;
  }
  function schedule(ms) {
    if (!user) return;
    clearTimeout(timer);
    timer = setTimeout(() => { syncNow(); }, ms == null ? DEBOUNCE_MS : ms);
  }

  // ---------- recovery: pull everything, add only what is missing (never overwrites local data) ----------
  async function restoreFromCloud() {
    if (!user) { setStatus('سجّل الدخول أولاً لاستعادة بياناتك من السحابة.', 'err'); return { skipped: 'signed_out' }; }
    if (!ready()) { setStatus('انتظر اكتمال تحميل بياناتك ثم أعد المحاولة.', 'err'); return { skipped: 'not_ready' }; }
    if (running) await running;
    setStatus('جارٍ الاستعادة من السحابة…');
    try {
      await loadStores(); const m = meta();
      const remote = await pullAll(0);
      const res = await applyRemote(remote, m, 'add');
      await saveMeta();
      const a = res.added;
      setStatus(`تمت الاستعادة: أُضيف ${a.meals} وجبة و${a.chats} محادثة و${a.weights} وزن (لم يُستبدل أي شيء على جهازك).`, 'ok');
      return res;
    } catch (e) { setStatus(e instanceof SyncError ? e.message : 'تعذّرت الاستعادة.', 'err'); return { error: e && (e.code || e.message) }; }
  }

  // ---------- auth wiring ----------
  function paintBox() { const b = $('sync-box'); if (b) b.classList.toggle('hidden', !user); }
  window.addEventListener('su3rah-auth', (e) => {
    const u = e && e.detail && e.detail.user;
    const prev = user && user.sub;
    user = u && u.sub ? { sub: String(u.sub) } : null;
    paintBox();
    if (!user) { clearTimeout(timer); setStatus(''); return; }
    if (prev !== user.sub) { all = null; setStatus('بانتظار المزامنة…'); schedule(300); }   // sign-in or app open
  });
  window.addEventListener('online', () => schedule(1000));
  const boot = setInterval(() => { if (typeof state !== 'undefined' && state.booted) { clearInterval(boot); refreshCache(); } }, 300);

  window.Su3rahSync = { syncNow, restoreFromCloud, exportBackup: () => exportBackup(''), _state: S, _meta: () => all && user ? meta() : null };
})();
