/* سُعرة — cloud sync merge (pure, no I/O). Loaded by index.html (window.Su3rahSyncMerge) and by node tests (require).
 *
 * A sync record: { id: string, updated_at: number (ms), deleted: 0|1, payload: object }
 *
 * merge(local, remote) → { records, pushToRemote, applyLocal, conflicts }
 *   - matched by id; the newer updated_at wins
 *   - equal updated_at + different content: local is kept AND the remote version is kept as a copy with a new,
 *     deterministic id (id + '~c' + hash), so nothing is lost and re-running the merge never creates a second copy
 *   - only remote → added locally;  only local → pushed
 *   - a soft delete (deleted = 1) propagates as a flag; the payload is never dropped
 * The function never mutates its inputs and never returns fewer records than the local side had.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Su3rahSyncMerge = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function stableStringify(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
    if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
    const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
  }
  // FNV-1a 32-bit, hex. Deterministic content hash (not a security primitive).
  function hash(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  const contentKey = (r) => (r.deleted ? 'D' : 'L') + stableStringify(r.payload);
  const isEmptyPayload = (p) => !p || typeof p !== 'object' || Object.keys(p).filter((k) => k !== 'id').length === 0;

  function norm(r) {
    if (!r || r.id == null) return null;
    return { id: String(r.id), updated_at: Number(r.updated_at) || 0, deleted: r.deleted ? 1 : 0, payload: r.payload && typeof r.payload === 'object' ? r.payload : {} };
  }
  // The winner keeps its own payload unless it is an empty soft-delete marker, then the loser's data is kept.
  function withData(winner, loser) {
    if (winner.deleted && isEmptyPayload(winner.payload) && loser && !isEmptyPayload(loser.payload)) return { ...winner, payload: loser.payload };
    return winner;
  }
  // Strip earlier conflict suffixes first, so repeated conflicts never grow the id (the server caps ids at 200 chars).
  function conflictId(id, remote) { return String(id).split('~c')[0] + '~c' + hash(contentKey(remote)); }

  function merge(local, remote) {
    const L = new Map(), R = new Map();
    for (const r of local || []) { const n = norm(r); if (n) L.set(n.id, n); }
    for (const r of remote || []) { const n = norm(r); if (n) R.set(n.id, n); }
    const out = new Map(), pushToRemote = [], applyLocal = [], conflicts = [];

    for (const [id, l] of L) {
      const r = R.get(id);
      if (!r) { out.set(id, l); pushToRemote.push(l); continue; }
      if (r.updated_at > l.updated_at) { const w = withData(r, l); out.set(id, w); applyLocal.push(w); }
      else if (l.updated_at > r.updated_at) { const w = withData(l, r); out.set(id, w); pushToRemote.push(w); }
      else if (contentKey(l) === contentKey(r)) out.set(id, l);
      else {
        out.set(id, l);
        conflicts.push({ id, local: l, remote: r });
        const cid = conflictId(id, r);
        if (!L.has(cid) && !R.has(cid)) {
          const copy = { id: cid, updated_at: r.updated_at, deleted: r.deleted, payload: { ...r.payload, id: cid, _conflictOf: id } };
          out.set(cid, copy); applyLocal.push(copy); pushToRemote.push(copy);
        }
      }
    }
    for (const [id, r] of R) {
      if (L.has(id) || out.has(id)) continue;
      out.set(id, r); applyLocal.push(r);
    }
    return { records: [...out.values()], pushToRemote, applyLocal, conflicts };
  }

  return { merge, hash, stableStringify, contentKey, conflictId };
});
