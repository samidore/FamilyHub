/** Shared WebCrypto test helpers for decrypting RFC 8291 push payloads and signing test tokens. */
import assert from 'node:assert/strict';
import { base64UrlEncode, concatBytes, encodeJsonBase64Url, utf8Bytes } from '../../workers/push/src/encoding.mjs';

async function hkdf(ikm, salt, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

export async function decryptAes128Gcm(body, uaKeyPair, authSecretBytes) {
  const salt = body.slice(0, 16);
  const recordSize = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(16, false);
  const keyLen = body[20];
  assert.equal(keyLen, 65);
  const asPublicBytes = body.slice(21, 21 + keyLen);
  const ciphertext = body.slice(21 + keyLen);
  assert.ok(recordSize > ciphertext.length);

  const uaPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', uaKeyPair.publicKey));
  const asPubKey = await crypto.subtle.importKey('raw', asPublicBytes, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asPubKey }, uaKeyPair.privateKey, 256));
  const ikm = await hkdf(shared, authSecretBytes, concatBytes(utf8Bytes('WebPush: info\0'), uaPublicBytes, asPublicBytes), 32);
  const cek = await hkdf(ikm, salt, utf8Bytes('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(ikm, salt, utf8Bytes('Content-Encoding: nonce\0'), 12);
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  const padded = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, ciphertext));
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end -= 1;
  assert.equal(padded[end], 0x02);
  return new TextDecoder().decode(padded.slice(0, end));
}

export async function generateVapidKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return {
    publicKey: base64UrlEncode(publicBytes),
    privateKey: jwk.d,
    verifyKey: pair.publicKey,
  };
}

export async function createSignedIdToken(rsaPair, kid, claims) {
  const header = encodeJsonBase64Url({ alg: 'RS256', typ: 'JWT', kid });
  const payload = encodeJsonBase64Url(claims);
  const signingInput = `${header}.${payload}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', rsaPair.privateKey, utf8Bytes(signingInput));
  return `${signingInput}.${base64UrlEncode(sig)}`;
}
