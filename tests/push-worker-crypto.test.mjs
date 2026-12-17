/** Verifies WebCrypto RFC 8291 encryption, RFC 8292 VAPID JWT signing, Firebase JWT checks, and endpoint allowlist. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { base64UrlDecode, base64UrlEncode, utf8Bytes } from '../workers/push/src/encoding.mjs';
import { createFirebaseTokenVerifier } from '../workers/push/src/firebaseAuth.mjs';
import { buildVapidAuthorization, encryptWebPushPayload, trustedEndpoint } from '../workers/push/src/webPush.mjs';
import { createSignedIdToken, decryptAes128Gcm, generateVapidKeys } from './helpers/pushTestCrypto.mjs';

test('RFC 8291 aes128gcm payload encrypts and decrypts cleanly with WebCrypto', async () => {
  const uaKeyPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const uaPub = base64UrlEncode(new Uint8Array(await crypto.subtle.exportKey('raw', uaKeyPair.publicKey)));
  const authSecret = crypto.getRandomValues(new Uint8Array(16));
  const payload = JSON.stringify({ title: 'FamilyHub · 点菜更新', body: '家庭菜单已更新：当前选了 2 道菜。' });

  const encrypted = await encryptWebPushPayload({
    plaintext: payload,
    userPublicKey: uaPub,
    authSecret: base64UrlEncode(authSecret),
  });
  const decrypted = await decryptAes128Gcm(encrypted, uaKeyPair, authSecret);
  assert.equal(decrypted, payload);
});

test('RFC 8292 VAPID Authorization header signs a valid ES256 JWT for the push origin', async () => {
  const vapid = await generateVapidKeys();
  const header = await buildVapidAuthorization({
    endpoint: 'https://web.push.apple.com/QBS123456',
    subject: 'https://samidore.github.io',
    publicKey: vapid.publicKey,
    privateKey: vapid.privateKey,
    nowSec: 1_800_000_000,
  });
  const match = header.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.ok(match);
  assert.equal(match[2], vapid.publicKey);
  const [hSeg, pSeg, sSeg] = match[1].split('.');
  const claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(pSeg)));
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.equal(claims.sub, 'https://samidore.github.io');
  assert.equal(claims.exp, 1_800_000_000 + 12 * 3600);
  const verified = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    vapid.verifyKey,
    base64UrlDecode(sSeg),
    utf8Bytes(`${hSeg}.${pSeg}`),
  );
  assert.equal(verified, true);
});

test('Firebase ID token verifier enforces RS256 signature, claims, expiry, and Google email verification', async () => {
  const rsa = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const jwk = { ...(await crypto.subtle.exportKey('jwk', rsa.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const verifier = createFirebaseTokenVerifier({
    fetchImpl: async () => new Response(JSON.stringify({ keys: [jwk] }), {
      status: 200,
      headers: { 'cache-control': 'public, max-age=3600' },
    }),
  });
  const now = new Date('2026-12-17T20:00:00Z');
  const nowSec = Math.floor(now.getTime() / 1000);
  const baseClaims = {
    aud: 'familyhub-test',
    iss: 'https://securetoken.google.com/familyhub-test',
    sub: 'alice',
    email: 'alice@gmail.com',
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
    iat: nowSec - 60,
    auth_time: nowSec - 60,
    exp: nowSec + 3600,
  };

  const valid = await createSignedIdToken(rsa, 'k1', baseClaims);
  assert.deepEqual(await verifier(valid, 'familyhub-test', now), { uid: 'alice', email: 'alice@gmail.com' });

  const tampered = `${valid.slice(0, -4)}AAAA`;
  await assert.rejects(verifier(tampered, 'familyhub-test', now), /signature|Invalid/);

  const expired = await createSignedIdToken(rsa, 'k1', { ...baseClaims, exp: nowSec - 1 });
  await assert.rejects(verifier(expired, 'familyhub-test', now), /Expired/);

  const wrongAud = await createSignedIdToken(rsa, 'k1', { ...baseClaims, aud: 'other-project' });
  await assert.rejects(verifier(wrongAud, 'familyhub-test', now), /audience/);

  const unverified = await createSignedIdToken(rsa, 'k1', { ...baseClaims, email_verified: false });
  await assert.rejects(verifier(unverified, 'familyhub-test', now), /Google/);

  const passwordProvider = await createSignedIdToken(rsa, 'k1', { ...baseClaims, firebase: { sign_in_provider: 'password' } });
  await assert.rejects(verifier(passwordProvider, 'familyhub-test', now), /Google/);
});

test('trustedEndpoint accepts standard push services and rejects unsafe URLs', () => {
  assert.equal(trustedEndpoint('https://web.push.apple.com/abc'), true);
  assert.equal(trustedEndpoint('https://us-east.push.apple.com/abc'), true);
  assert.equal(trustedEndpoint('https://fcm.googleapis.com/fcm/send/abc'), true);
  assert.equal(trustedEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc'), true);
  assert.equal(trustedEndpoint('https://wns2-bl2p.notify.windows.com/w/abc'), true);
  assert.equal(trustedEndpoint('http://web.push.apple.com/abc'), false);
  assert.equal(trustedEndpoint('https://user:pass@web.push.apple.com/abc'), false);
  assert.equal(trustedEndpoint('https://evil.example.com/push'), false);
});
