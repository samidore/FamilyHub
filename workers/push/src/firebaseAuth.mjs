/** Verifies Firebase ID tokens via Google JWKs and mints OAuth2 access tokens for RTDB REST. */

import { base64UrlDecode, base64UrlEncode, decodeJsonBase64Url, encodeJsonBase64Url, pemToDer, utf8Bytes } from './encoding.mjs';

export const FIREBASE_JWK_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const RTDB_SCOPES = 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email';
const CLOCK_SKEW_SECONDS = 60;

function parseMaxAgeMs(cacheControl) {
  const match = String(cacheControl ?? '').match(/max-age=(\d+)/i);
  return match ? Number(match[1]) * 1000 : 300_000;
}

export function createFirebaseTokenVerifier({ fetchImpl = fetch, jwkUrl = FIREBASE_JWK_URL } = {}) {
  let cached = { keys: new Map(), expiresAt: 0, fetchedAt: 0 };

  async function loadKeys(nowMs, force = false) {
    if (!force && cached.expiresAt > nowMs && cached.keys.size > 0) return cached.keys;
    const response = await fetchImpl(jwkUrl);
    if (!response.ok) throw new Error(`Failed to fetch Firebase JWKs (${response.status})`);
    const body = await response.json();
    const keys = new Map();
    for (const jwk of Array.isArray(body?.keys) ? body.keys : []) {
      if (typeof jwk?.kid !== 'string' || jwk.kty !== 'RSA') continue;
      const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
      keys.set(jwk.kid, key);
    }
    const maxAgeMs = parseMaxAgeMs(response.headers?.get?.('cache-control'));
    cached = { keys, fetchedAt: nowMs, expiresAt: nowMs + maxAgeMs };
    return keys;
  }

  return async function verifyIdToken(token, projectId, now = new Date()) {
    if (typeof token !== 'string' || !projectId) throw new Error('Missing token or projectId');
    const parts = token.split('.');
    if (parts.length !== 3) throw new Error('Malformed JWT');
    const [headerSeg, payloadSeg, sigSeg] = parts;
    const header = decodeJsonBase64Url(headerSeg);
    const payload = decodeJsonBase64Url(payloadSeg);
    if (header?.alg !== 'RS256' || typeof header?.kid !== 'string' || !header.kid) {
      throw new Error('Unsupported JWT header');
    }
    const nowMs = now.getTime();
    const nowSec = Math.floor(nowMs / 1000);
    if (payload?.aud !== projectId) throw new Error('Invalid token audience');
    if (payload?.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Invalid token issuer');
    if (typeof payload?.sub !== 'string' || !payload.sub || payload.sub.length > 128) throw new Error('Invalid token subject');
    if (!Number.isInteger(payload?.exp) || payload.exp <= nowSec) throw new Error('Expired token');
    if (!Number.isInteger(payload?.iat) || payload.iat > nowSec + CLOCK_SKEW_SECONDS) throw new Error('Invalid iat');
    if (!Number.isInteger(payload?.auth_time) || payload.auth_time > nowSec + CLOCK_SKEW_SECONDS) throw new Error('Invalid auth_time');
    if (payload?.firebase?.sign_in_provider !== 'google.com' || payload?.email_verified !== true) {
      throw new Error('Verified Google account required');
    }
    if (typeof payload?.email !== 'string' || !payload.email) throw new Error('Missing verified email');

    let keys = await loadKeys(nowMs, false);
    let key = keys.get(header.kid);
    if (!key && nowMs - cached.fetchedAt > 60_000) {
      keys = await loadKeys(nowMs, true);
      key = keys.get(header.kid);
    }
    if (!key) throw new Error('Unknown signing key');
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      base64UrlDecode(sigSeg),
      utf8Bytes(`${headerSeg}.${payloadSeg}`),
    );
    if (!valid) throw new Error('Invalid token signature');
    return { uid: payload.sub, email: payload.email };
  };
}

export function parseServiceAccount(raw) {
  const account = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const projectId = account?.project_id ?? account?.projectId;
  const clientEmail = account?.client_email ?? account?.clientEmail;
  const privateKey = account?.private_key ?? account?.privateKey;
  const tokenUri = account?.token_uri ?? account?.tokenUri ?? DEFAULT_TOKEN_URI;
  if (!projectId || !clientEmail || !privateKey) {
    throw new Error('Invalid Firebase service account configuration');
  }
  return {
    projectId: String(projectId).trim(),
    clientEmail: String(clientEmail).trim(),
    privateKey: String(privateKey),
    tokenUri: String(tokenUri).trim(),
  };
}

export function createServiceAccountTokenProvider(rawAccount, { fetchImpl = fetch, nowProvider = () => new Date() } = {}) {
  const account = parseServiceAccount(rawAccount);
  let signingKeyPromise = null;
  let cachedToken = { value: '', expiresAt: 0 };

  function getSigningKey() {
    signingKeyPromise ??= crypto.subtle.importKey(
      'pkcs8',
      pemToDer(account.privateKey),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    return signingKeyPromise;
  }

  return async function getAccessToken() {
    const nowMs = nowProvider().getTime();
    if (cachedToken.value && cachedToken.expiresAt - 60_000 > nowMs) return cachedToken.value;
    const nowSec = Math.floor(nowMs / 1000);
    const header = encodeJsonBase64Url({ alg: 'RS256', typ: 'JWT' });
    const claims = encodeJsonBase64Url({
      iss: account.clientEmail,
      sub: account.clientEmail,
      aud: account.tokenUri,
      scope: RTDB_SCOPES,
      iat: nowSec,
      exp: nowSec + 3600,
    });
    const signingInput = `${header}.${claims}`;
    const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', await getSigningKey(), utf8Bytes(signingInput));
    const assertion = `${signingInput}.${base64UrlEncode(signature)}`;
    const response = await fetchImpl(account.tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(assertion)}`,
    });
    if (!response.ok) throw new Error(`OAuth token exchange failed (${response.status})`);
    const data = await response.json();
    if (typeof data?.access_token !== 'string' || !data.access_token) throw new Error('Missing OAuth access token');
    const expiresInMs = Number(data.expires_in || 3600) * 1000;
    cachedToken = { value: data.access_token, expiresAt: nowMs + expiresInMs };
    return cachedToken.value;
  };
}
