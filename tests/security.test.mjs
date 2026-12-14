// Security limits: node tests/security.test.mjs (no network).
import { makeD1 } from './d1-shim.mjs';
const R = new URL('../functions/', import.meta.url).pathname;
const A = await import(R + '_lib/auth.js');
const go = await import(R + 'api/auth/google.js');
const fr = await import(R + 'api/friends/[[path]].js');
const cron = await import(R + 'api/push/cron.js');
let pass = 0, fail = 0; const t = (n, c, x = '') => { (c ? pass++ : fail++); console.log((c ? 'PASS' : 'FAIL') + ' ' + n + (x ? '  — ' + x : '')); };
globalThis.fetch = async () => new Response('{"keys":[]}', { status: 200 });
const env = { DB: makeD1(), SESSION_SECRET: 's'.repeat(40), GOOGLE_CLIENT_ID: 'cid', ENCRYPTION_KEY: A.bytesToB64u(crypto.getRandomValues(new Uint8Array(32))) };
let last;
for (let i = 0; i < 21; i++) last = await go.onRequestPost({ request: new Request('https://x/api/auth/google', { method: 'POST', headers: { 'cf-connecting-ip': '1.2.3.4' }, body: '{"credential":"a.b.c"}' }), env });
t('sign-in: 21st try in a minute from one address -> 429', last.status === 429);
const other = await go.onRequestPost({ request: new Request('https://x/api/auth/google', { method: 'POST', headers: { 'cf-connecting-ip': '5.6.7.8' }, body: '{"credential":"a.b.c"}' }), env });
t('sign-in: another address not affected', other.status === 401);
t('api responses carry nosniff', other.headers.get('x-content-type-options') === 'nosniff');
const ck = A.COOKIE + '=' + (await A.signSession({ sub: 'u1', name: 'n', email: 'e' }, env.SESSION_SECRET)).value;
for (let i = 0; i < 41; i++) last = await fr.onRequest({ request: new Request('https://x/api/friends/search?q=ab', { headers: { cookie: ck } }), env });
t('friends search: 41st in a minute -> 429', last.status === 429);
let c1 = await (await cron.onRequestGet({ env })).json();
let c2 = await (await cron.onRequestGet({ env })).json();
t('cron: first call runs, a second right after is skipped', c1.ok && !c1.skipped && c2.skipped === 'too_soon', JSON.stringify([c1, c2]));
// friends.js: a name with quotes cannot break out of the onclick attribute
const src = (await import('node:fs')).readFileSync(new URL('../friends.js', import.meta.url), 'utf8');
t('friends.js uses jsq() for the challenge button', /Su3rahFriends\.challenge\(\$\{jsq\(fr\.handle\)\}, \$\{jsq\(fr\.name\)\}\)/.test(src));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const jsq = (s) => esc(JSON.stringify(String(s)));
const evil = "x');alert(1)//\"";
const attr = jsq(evil).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
let got; new Function('f', 'f(' + attr + ')')((v) => { got = v; });
t('jsq round-trips a hostile name as plain text', got === evil);
// admin.html's inline script must match the hash allowed in _headers (else the page would be blocked after an edit).
{
  const fs = await import('node:fs'); const { createHash } = await import('node:crypto');
  const html = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8'), hdr = fs.readFileSync(new URL('../_headers', import.meta.url), 'utf8');
  const code = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const h = createHash('sha256').update(code, 'utf8').digest('base64');
  t('admin.html script hash is in _headers', hdr.includes("'sha256-" + h + "'"));
  t('admin.html never uses innerHTML', !/\.innerHTML\s*=/.test(html));
}
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
