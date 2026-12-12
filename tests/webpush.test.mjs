// RFC 8291 Appendix A vector + plan helpers.
import assert from 'node:assert/strict';
import { encryptPayload, cleanPlan, dueItems, localNow, validEndpoint } from '../functions/_lib/webpush.js';
import { b64uToBytes, bytesToB64u } from '../functions/_lib/auth.js';

const asPub = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
const asPriv = 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';
const pubBytes = b64uToBytes(asPub);
const jwk = { kty: 'EC', crv: 'P-256', d: asPriv, x: bytesToB64u(pubBytes.slice(1, 33)), y: bytesToB64u(pubBytes.slice(33)), ext: true };
const privateKey = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
const publicKey = await crypto.subtle.importKey('raw', pubBytes, { name: 'ECDH', namedCurve: 'P-256' }, true, []);
const out = await encryptPayload('When I grow up, I want to be a watermelon',
  'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg',
  { salt: b64uToBytes('DGv6ra1nlYgDCS1FRnbzlw'), asKeyPair: { privateKey, publicKey } });
assert.equal(bytesToB64u(out), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');

// 20:30 UTC = 23:30 Riyadh
const now = new Date('2026-12-12T20:30:00Z');
assert.deepEqual(localNow('Asia/Riyadh', now), { day: '2026-12-12', min: 23 * 60 + 30 });
const plan = cleanPlan([
  { key: 'night', day: '2026-12-12', at: '23:00', title: 't', body: 'b', action: 'add' },
  { key: 'night', day: '2026-12-13', at: '23:00', title: 't', body: 'b' },
  { key: 'bad key!', day: '2026-12-12', at: '23:00' },
  { key: 'early', day: '2026-12-12', at: '18:00' },
]);
assert.equal(plan.length, 3);
assert.deepEqual(dueItems(plan, {}, 'Asia/Riyadh', now).map((i) => i.key), ['night']);
assert.deepEqual(dueItems(plan, { '2026-12-12:night': 1 }, 'Asia/Riyadh', now), []);
assert.ok(validEndpoint('https://fcm.googleapis.com/fcm/send/abc'));
assert.ok(validEndpoint('https://web.push.apple.com/QW'));
assert.ok(!validEndpoint('https://evil.example/fcm'));
assert.ok(!validEndpoint('http://fcm.googleapis.com/x'));
console.log('webpush tests ok');
