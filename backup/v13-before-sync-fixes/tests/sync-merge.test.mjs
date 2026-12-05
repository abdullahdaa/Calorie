// Pure merge tests: node tests/sync-merge.test.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { merge, conflictId } = require('../sync-merge.js');
let pass = 0, fail = 0; const t = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? '  — ' + x : '')); };
const rec = (id, ts, p, del = 0) => ({ id, updated_at: ts, deleted: del, payload: { id, ...p } });
const byId = (rs) => Object.fromEntries(rs.map((r) => [r.id, r]));
const freeze = (o) => JSON.stringify(o);

// 1 newer wins (both directions)
let L = [rec('a', 100, { cal: 1 }), rec('b', 300, { cal: 2 })], R = [rec('a', 200, { cal: 9 }), rec('b', 250, { cal: 8 })];
let snapL = freeze(L), snapR = freeze(R), m = merge(L, R), o = byId(m.records);
t('newer remote wins (a)', o.a.payload.cal === 9 && m.applyLocal.some((r) => r.id === 'a'));
t('newer local wins (b) and is pushed', o.b.payload.cal === 2 && m.pushToRemote.some((r) => r.id === 'b'));
t('inputs not mutated', freeze(L) === snapL && freeze(R) === snapR);

// 2 equal timestamp, different payload → keep both
L = [rec('x', 500, { title: 'local' })]; R = [rec('x', 500, { title: 'remote' })];
m = merge(L, R); o = byId(m.records); const cid = conflictId('x', byId(R).x);
t('equal ts conflict: local kept under original id', o.x.payload.title === 'local');
t('equal ts conflict: remote kept as copy with new id', o[cid] && o[cid].payload.title === 'remote' && o[cid].payload._conflictOf === 'x', cid);
t('equal ts conflict: reported + copy pushed + applied', m.conflicts.length === 1 && m.pushToRemote.some((r) => r.id === cid) && m.applyLocal.some((r) => r.id === cid));
const m2 = merge(m.records, [...R, o[cid]]);
t('conflict re-merge is idempotent (no second copy)', m2.records.length === 2 && m2.conflicts.length === 1 && m2.applyLocal.length === 0, 'records=' + m2.records.length);
t('equal ts, same payload → no change', merge([rec('s', 5, { v: 1 })], [rec('s', 5, { v: 1 })]).applyLocal.length === 0);

// 3 soft delete propagates without removing data
L = [rec('d', 100, { title: 'كبسة', cal: 700 })]; R = [{ id: 'd', updated_at: 200, deleted: 1, payload: {} }];
m = merge(L, R); o = byId(m.records);
t('remote soft delete → local flagged deleted', o.d.deleted === 1 && m.applyLocal[0].deleted === 1);
t('soft delete keeps the data (payload retained)', o.d.payload.title === 'كبسة' && o.d.payload.cal === 700);
m = merge([{ id: 'd', updated_at: 300, deleted: 1, payload: {} }], [rec('d', 100, { title: 'كبسة' })]);
t('local soft delete pushed with data kept', m.pushToRemote[0].deleted === 1 && m.pushToRemote[0].payload.title === 'كبسة');
t('record count never shrinks on delete', m.records.length === 1);

// 4 empty sides
t('both empty', merge([], []).records.length === 0);
t('null inputs tolerated', merge(null, undefined).records.length === 0);
m = merge([], [rec('r1', 1, {}), rec('r2', 2, {})]); t('only remote → all added locally', m.applyLocal.length === 2 && m.pushToRemote.length === 0);
m = merge([rec('l1', 1, {}), rec('l2', 2, {})], []); t('only local → all pushed, all kept', m.pushToRemote.length === 2 && m.records.length === 2 && m.applyLocal.length === 0);

// 5 1000-record merge
const N = 1000; L = []; R = [];
for (let i = 0; i < N; i++) { L.push(rec('m' + i, 1000 + (i % 3 === 0 ? 10 : 0), { i, side: 'L' })); if (i % 2 === 0) R.push(rec('m' + i, 1000 + (i % 3 === 1 ? 10 : 0), { i, side: i % 3 === 2 && i % 4 !== 0 ? 'L' : 'R' })); }
for (let i = 0; i < 200; i++) R.push(rec('r' + i, 2000, { i }));
const t0 = performance.now(); m = merge(L, R); const ms = (performance.now() - t0).toFixed(1);
const ids = new Set(m.records.map((r) => r.id));
const allLocalKept = L.every((r) => ids.has(r.id));
const allRemoteKept = R.every((r) => ids.has(r.id));
t('1000-record merge: every local id kept', allLocalKept);
t('1000-record merge: every remote id present', allRemoteKept);
t('1000-record merge: counts', m.records.length >= 1200, `records=${m.records.length} push=${m.pushToRemote.length} apply=${m.applyLocal.length} conflicts=${m.conflicts.length} in ${ms}ms`);
t('1000-record merge: no duplicate ids', ids.size === m.records.length);
console.log(`\nSUMMARY: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
