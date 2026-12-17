/** RFC 8291 (aes128gcm) payload encryption and RFC 8292 VAPID Web Push delivery via WebCrypto. */

import { base64UrlDecode, base64UrlEncode, concatBytes, encodeJsonBase64Url, utf8Bytes } from './encoding.mjs';

const WEBPUSH_INFO_PREFIX = utf8Bytes('WebPush: info\0');
const CEK_INFO = utf8Bytes('Content-Encoding: aes128gcm\0');
const NONCE_INFO = utf8Bytes('Content-Encoding: nonce\0');
const DEFAULT_RECORD_SIZE = 4096;

export function trustedEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && !url.username && !url.password && (
      host === 'web.push.apple.com'
      || host.endsWith('.push.apple.com')
      || host === 'fcm.googleapis.com'
      || host === 'android.googleapis.com'
      || host === 'updates.push.services.mozilla.com'
      || host.endsWith('.notify.windows.com')
    );
  } catch {
    return false;
  }
}

async function hkdfBytes(ikm, salt, info, lengthBytes) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    lengthBytes * 8,
  );
  return new Uint8Array(bits);
}

export async function encryptWebPushPayload({ plaintext, userPublicKey, authSecret, localKeyPair, salt }) {
  const plaintextBytes = plaintext instanceof Uint8Array ? plaintext : utf8Bytes(plaintext);
  const uaPublicBytes = userPublicKey instanceof Uint8Array ? userPublicKey : base64UrlDecode(userPublicKey);
  const authBytes = authSecret instanceof Uint8Array ? authSecret : base64UrlDecode(authSecret);
  if (uaPublicBytes.length !== 65 || uaPublicBytes[0] !== 0x04) throw new Error('Invalid p256dh key');
  if (authBytes.length !== 16) throw new Error('Invalid auth secret');

  const asKeyPair = localKeyPair ?? await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const asPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey));
  const uaPublicKey = await crypto.subtle.importKey('raw', uaPublicBytes, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPublicKey }, asKeyPair.privateKey, 256));

  const keyInfo = concatBytes(WEBPUSH_INFO_PREFIX, uaPublicBytes, asPublicBytes);
  const ikm = await hkdfBytes(ecdhSecret, authBytes, keyInfo, 32);
  const contentSalt = salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdfBytes(ikm, contentSalt, CEK_INFO, 16);
  const nonce = await hkdfBytes(ikm, contentSalt, NONCE_INFO, 12);

  const padded = concatBytes(plaintextBytes, new Uint8Array([0x02]));
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, padded));

  const recordSize = Math.max(DEFAULT_RECORD_SIZE, ciphertext.length + 1);
  const header = new Uint8Array(21 + asPublicBytes.length);
  header.set(contentSalt, 0);
  new DataView(header.buffer).setUint32(16, recordSize, false);
  header[20] = asPublicBytes.length;
  header.set(asPublicBytes, 21);
  return concatBytes(header, ciphertext);
}

export async function buildVapidAuthorization({ endpoint, subject, publicKey, privateKey, nowSec = Math.floor(Date.now() / 1000) }) {
  const pubBytes = base64UrlDecode(publicKey.trim());
  const privBytes = base64UrlDecode(privateKey.trim());
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) throw new Error('Invalid VAPID public key');
  if (privBytes.length !== 32) throw new Error('Invalid VAPID private key');

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x: base64UrlEncode(pubBytes.slice(1, 33)),
      y: base64UrlEncode(pubBytes.slice(33, 65)),
      d: base64UrlEncode(privBytes),
    },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const header = encodeJsonBase64Url({ typ: 'JWT', alg: 'ES256' });
  const claims = encodeJsonBase64Url({
    aud: new URL(endpoint).origin,
    exp: nowSec + 12 * 3600,
    sub: subject,
  });
  const signingInput = `${header}.${claims}`;
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signingKey, utf8Bytes(signingInput));
  const jwt = `${signingInput}.${base64UrlEncode(signature)}`;
  return `vapid t=${jwt}, k=${publicKey.trim()}`;
}

export async function sendWebPush({
  endpoint,
  p256dh,
  auth,
  payload,
  vapidPublicKey,
  vapidPrivateKey,
  subject,
  ttl = 7200,
  fetchImpl = fetch,
}) {
  const body = await encryptWebPushPayload({
    plaintext: JSON.stringify(payload),
    userPublicKey: p256dh,
    authSecret: auth,
  });
  const authorization = await buildVapidAuthorization({
    endpoint,
    subject,
    publicKey: vapidPublicKey,
    privateKey: vapidPrivateKey,
  });
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      Authorization: authorization,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(ttl),
    },
    body,
  });
  return { ok: response.ok, status: response.status };
}
