// Terms screen (pure-ish): who sees it, and «أوافق وأكمل» always closes it, even when the browser refuses to store anything.
// Run: node tests/terms-gate.test.mjs — the script is read straight out of index.html (<script id="terms-core">).
import fs from 'node:fs'; import vm from 'node:vm'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
const src = html.match(/<script id="terms-core">([\s\S]*?)<\/script>/)[1];
let pass = 0, fail = 0;
const t = (name, cond) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name); };
function make({ storageThrows = false, onb = false } = {}) {
  const cls = (hidden) => { const set = new Set(hidden ? ['hidden'] : []); return { contains: (c) => set.has(c), add: (c) => set.add(c), remove: (c) => set.delete(c), toggle: (c, on) => { on ? set.add(c) : set.delete(c); } }; };
  const els = { 'terms-gate': { classList: cls(true) }, onb: { classList: cls(!onb) } };
  const store = {};
  const ls = { getItem: (k) => { if (storageThrows) throw new Error('SecurityError'); return k in store ? store[k] : null; }, setItem: (k, v) => { if (storageThrows) throw new Error('QuotaExceededError'); store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const listeners = {}; const posts = [];
  const win = { addEventListener: (n, f) => { (listeners[n] = listeners[n] || []).push(f); } };
  const sb = { window: win, localStorage: ls, document: { getElementById: (id) => els[id] || null, addEventListener() {} }, setTimeout: () => 0, Date, JSON, String, Number,
    fetch: (u, o) => { posts.push(u); return Promise.resolve({ ok: true, json: () => Promise.resolve({}) }); } };
  vm.createContext(sb); vm.runInContext(src, sb);
  const fire = (n, detail) => (listeners[n] || []).forEach((f) => f({ detail }));
  return { T: win.Su3rahTerms, gate: els['terms-gate'], fire, posts, store };
}
const V = make().T.version;
let x = make(); x.fire('su3rah-me', null);
t('guest (no account): no terms screen', x.gate.classList.contains('hidden'));
x = make(); x.fire('su3rah-me', { sub: 'a', terms: { version: '' } });
t('signed-in account that has not accepted: screen shows', !x.gate.classList.contains('hidden'));
x = make(); x.fire('su3rah-me', { sub: 'a', terms: { version: V, at: 1 } });
t('signed-in account that accepted on another phone/address: no screen', x.gate.classList.contains('hidden') && x.T.accepted());
x = make({ storageThrows: true }); x.fire('su3rah-me', { sub: 'a', terms: { version: '' } });
x.T.accept();
t('Safari refusing storage: «أوافق وأكمل» still closes the screen', x.gate.classList.contains('hidden') && x.T.accepted());
t('… and the acceptance is sent to the server', x.posts.includes('/api/me/terms'));
x = make(); x.fire('su3rah-me', { sub: 'a', terms: { version: '' } }); x.T.accept();
t('normal accept: stored on the phone and sent', x.store['su3rah_terms_v'] === V && x.posts.includes('/api/me/terms'));
x = make({ onb: true }); x.fire('su3rah-me', { sub: 'a', terms: { version: '' } });
t('during the first-run steps the screen stays out of the way (the steps ask instead)', x.gate.classList.contains('hidden'));
console.log(`SUMMARY: ${pass} passed, ${fail} failed`); if (fail) process.exit(1);
