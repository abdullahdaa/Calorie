// Google sign-in functions check: node tests/auth-functions.test.mjs (local RSA key, JWKS fetch stubbed; no network, no secrets).
import { webcrypto } from 'node:crypto';
const R=new URL('../functions/', import.meta.url).pathname;
const A = await import(R+'_lib/auth.js');
const cfg = await import(R+'api/config.js');
const me = await import(R+'api/me.js');
const lo = await import(R+'api/logout.js');
const go = await import(R+'api/auth/google.js');
const CID='test-client.apps.googleusercontent.com', SECRET='x'.repeat(40);
const kp = await webcrypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const jwk = {...await webcrypto.subtle.exportKey('jwk',kp.publicKey), kid:'k1', alg:'RS256', use:'sig'};
globalThis.fetch = async (u)=>{ if(String(u).includes('googleapis.com/oauth2/v3/certs')) return new Response(JSON.stringify({keys:[jwk]}),{status:200}); throw new Error('unexpected fetch '+u); };
const enc=new TextEncoder(), b=(o)=>A.bytesToB64u(enc.encode(JSON.stringify(o)));
async function mint(claims, alg='RS256'){ const h=b({alg,kid:'k1',typ:'JWT'}), p=b(claims); const sig=await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5',kp.privateKey,enc.encode(h+'.'+p)); return h+'.'+p+'.'+A.bytesToB64u(sig); }
const now=Math.floor(Date.now()/1000);
const good={aud:CID,iss:'https://accounts.google.com',exp:now+600,sub:'123',name:'عبدالله',email:'a@example.com'};
let pass=0, fail=0; const t=(n,c,x='')=>{ (c?pass++:fail++); console.log((c?'PASS':'FAIL')+' '+n+(x?'  — '+x:'')); };
const env={GOOGLE_CLIENT_ID:CID,SESSION_SECRET:SECRET};
const post=(tok,e=env)=>go.onRequestPost({request:new Request('http://x/api/auth/google',{method:'POST',body:JSON.stringify({credential:tok})}),env:e});

let r=await cfg.onRequestGet({env}); t('GET /api/config returns client id', r.status===200 && (await r.json()).googleClientId===CID);
r=await cfg.onRequestGet({env:{}}); t('GET /api/config empty when unset', (await r.json()).googleClientId==='');
r=await me.onRequestGet({request:new Request('http://x/api/me'),env}); t('GET /api/me no cookie -> 401', r.status===401);
r=await post(await mint(good)); const sc=r.headers.get('set-cookie')||''; t('POST valid token -> 200', r.status===200);
t('cookie flags HttpOnly; Secure; SameSite=Lax', /su3rah_session=/.test(sc)&&/HttpOnly/.test(sc)&&/Secure/.test(sc)&&/SameSite=Lax/.test(sc), sc.split(';').slice(1).join(';').trim());
const cookie=sc.split(';')[0];
r=await me.onRequestGet({request:new Request('http://x/api/me',{headers:{cookie}}),env}); const u=await r.json(); t('GET /api/me with cookie -> user', r.status===200&&u.sub==='123'&&u.name==='عبدالله');
r=await me.onRequestGet({request:new Request('http://x/api/me',{headers:{cookie:cookie.slice(0,-3)+'AAA'}}),env}); t('tampered cookie -> 401', r.status===401);
r=await me.onRequestGet({request:new Request('http://x/api/me',{headers:{cookie}}),env:{...env,SESSION_SECRET:'y'.repeat(40)}}); t('cookie signed with other secret -> 401', r.status===401);
r=await post(await mint({...good,aud:'other'})); t('wrong aud -> 401', r.status===401);
r=await post(await mint({...good,iss:'https://evil.com'})); t('wrong iss -> 401', r.status===401);
r=await post(await mint({...good,exp:now-10})); t('expired -> 401', r.status===401);
r=await post(await mint(good,'HS256')); t('alg != RS256 -> 401', r.status===401);
const tok=await mint(good); r=await post(tok.slice(0,-4)+'AAAA'); t('bad signature -> 401', r.status===401);
r=await post(tok,{}); t('missing env -> 500 server_not_configured', r.status===500 && (await r.json()).error==='server_not_configured');
r=await lo.onRequestPost(); t('POST /api/logout clears cookie', r.status===200 && /su3rah_session=;.*Max-Age=0/.test(r.headers.get('set-cookie')));
r=await go.onRequest(); t('wrong method -> 405', r.status===405);
console.log(`\nSUMMARY: ${pass} passed, ${fail} failed`); process.exit(fail?1:0);
