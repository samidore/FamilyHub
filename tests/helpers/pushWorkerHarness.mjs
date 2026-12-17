/** In-memory RTDB REST mock and Worker test harness with real WebCrypto tokens and push decryption. */
import assert from 'node:assert/strict';
import { base64UrlEncode } from '../../workers/push/src/encoding.mjs';
import { createWorker } from '../../workers/push/src/index.mjs';
import { createSignedIdToken, decryptAes128Gcm, generateVapidKeys } from './pushTestCrypto.mjs';

export const DB_URL = 'https://familyhub-test-default-rtdb.firebaseio.com';
export const SITE_URL = 'https://samidore.github.io/FamilyHub/';
export const HOUSEHOLD = 'family-household';

const clone = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)));
const etagFor = (value) => (value === undefined || value === null ? 'null_etag' : `etag-${JSON.stringify(value)}`);

function createFakeRtdb(initialData = {}) {
  const root = clone(initialData) ?? {};
  const resolve = (segments) => segments.reduce((cur, seg) => (cur && typeof cur === 'object' && seg in cur ? cur[seg] : undefined), root);
  function write(segments, value) {
    let cur = root;
    for (let i = 0; i < segments.length - 1; i += 1) {
      if (!cur[segments[i]] || typeof cur[segments[i]] !== 'object') cur[segments[i]] = {};
      cur = cur[segments[i]];
    }
    const last = segments.at(-1);
    if (value === null || value === undefined) delete cur[last];
    else cur[last] = clone(value);
  }
  return {
    root,
    handle(url, init = {}) {
      const segments = new URL(url).pathname.replace(/\.json$/, '').split('/').filter(Boolean).map(decodeURIComponent);
      const method = (init.method || 'GET').toUpperCase();
      const headers = new Headers(init.headers);
      assert.equal(headers.get('authorization'), 'Bearer fake-oauth-token');
      if (method === 'GET') {
        const current = resolve(segments);
        const resHeaders = new Headers({ 'Content-Type': 'application/json' });
        if (headers.get('x-firebase-etag') === 'true') resHeaders.set('ETag', etagFor(current));
        return new Response(JSON.stringify(current ?? null), { status: 200, headers: resHeaders });
      }
      if (method === 'PUT') {
        const current = resolve(segments);
        const expected = headers.get('if-match');
        if (expected && expected !== etagFor(current)) {
          return new Response(JSON.stringify({ error: 'Precondition Failed' }), { status: 412 });
        }
        const body = JSON.parse(init.body);
        write(segments, body);
        return new Response(JSON.stringify(body), { status: 200, headers: { ETag: etagFor(body) } });
      }
      if (method === 'DELETE') {
        write(segments, null);
        return new Response('null', { status: 200 });
      }
      throw new Error(`Unsupported RTDB method ${method}`);
    },
  };
}

async function createDevice(endpoint) {
  const keyPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const p256dh = base64UrlEncode(new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey)));
  const authBytes = crypto.getRandomValues(new Uint8Array(16));
  return { keyPair, authBytes, record: { endpoint, p256dh, auth: base64UrlEncode(authBytes), updatedAt: 1000 } };
}

async function createServiceAccountPem() {
  const rsa = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', rsa.privateKey));
  let binary = '';
  for (let i = 0; i < pkcs8.length; i += 1) binary += String.fromCharCode(pkcs8[i]);
  return `-----BEGIN PRIVATE KEY-----\n${btoa(binary)}\n-----END PRIVATE KEY-----`;
}

export async function createPushWorkerHarness(initialHousehold = {}, { now = new Date('2026-07-15T18:00:00Z'), pushStatus = () => 201 } = {}) {
  let currentNow = now;
  const authRsa = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const authJwk = { ...(await crypto.subtle.exportKey('jwk', authRsa.publicKey)), kid: 'kid-1', alg: 'RS256', use: 'sig' };
  const [vapid, saPem, aliceDevice, bobDevice] = await Promise.all([
    generateVapidKeys(),
    createServiceAccountPem(),
    createDevice('https://web.push.apple.com/alice-dev'),
    createDevice('https://fcm.googleapis.com/fcm/send/bob-dev'),
  ]);
  const devicesByEndpoint = new Map([
    [aliceDevice.record.endpoint, { owner: 'alice', ...aliceDevice }],
    [bobDevice.record.endpoint, { owner: 'bob', ...bobDevice }],
  ]);
  const rtdb = createFakeRtdb({
    households: {
      [HOUSEHOLD]: {
        members: { alice: { email: 'alice@gmail.com', displayName: 'Alice' }, bob: { email: 'bob@gmail.com', displayName: 'Bob' } },
        notificationDevices: { alice: { dev1: aliceDevice.record }, bob: { dev2: bobDevice.record } },
        ...initialHousehold,
      },
    },
  });

  const pushed = [];
  const logs = [];
  const fetchImpl = async (url, init = {}) => {
    const href = String(url);
    if (href.includes('service_accounts/v1/jwk/')) {
      return new Response(JSON.stringify({ keys: [authJwk] }), { status: 200, headers: { 'cache-control': 'public, max-age=3600' } });
    }
    if (href === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({ access_token: 'fake-oauth-token', expires_in: 3600 }), { status: 200 });
    }
    if (href.startsWith(DB_URL)) return rtdb.handle(href, init);
    const device = devicesByEndpoint.get(href);
    assert.ok(device, `Unexpected outbound fetch URL: ${href}`);
    const headers = new Headers(init.headers);
    assert.equal(headers.get('content-encoding'), 'aes128gcm');
    assert.match(headers.get('authorization') ?? '', /^vapid t=[^,]+, k=/);
    const decrypted = JSON.parse(await decryptAes128Gcm(new Uint8Array(init.body), device.keyPair, device.authBytes));
    const status = pushStatus(href, decrypted);
    pushed.push({ endpoint: href, owner: device.owner, payload: decrypted, status });
    return new Response('', { status });
  };

  const worker = createWorker({ fetchImpl, nowProvider: () => currentNow, logger: { error: (...args) => logs.push(args) } });
  const env = {
    FAMILYHUB_HOUSEHOLD_ID: HOUSEHOLD,
    FAMILYHUB_SITE_URL: SITE_URL,
    FIREBASE_DATABASE_URL: DB_URL,
    WEB_PUSH_PUBLIC_KEY: vapid.publicKey,
    WEB_PUSH_PRIVATE_KEY: vapid.privateKey,
    FIREBASE_SERVICE_ACCOUNT: JSON.stringify({
      project_id: 'familyhub-test',
      client_email: 'worker@familyhub-test.iam.gserviceaccount.com',
      private_key: saPem,
      token_uri: 'https://oauth2.googleapis.com/token',
    }),
  };

  const tokenFor = (uid, email, overrides = {}) => {
    const nowSec = Math.floor(currentNow.getTime() / 1000);
    return createSignedIdToken(authRsa, 'kid-1', {
      aud: 'familyhub-test',
      iss: 'https://securetoken.google.com/familyhub-test',
      sub: uid,
      email,
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' },
      iat: nowSec - 10,
      auth_time: nowSec - 10,
      exp: nowSec + 3600,
      ...overrides,
    });
  };

  const postNotify = (token, body, origin = 'https://samidore.github.io') => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (origin) headers.Origin = origin;
    return worker.fetch(new Request('https://familyhub-push.example.workers.dev/notify', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    }), env);
  };

  return { worker, env, rtdb, pushed, logs, tokenFor, postNotify, setNow: (next) => { currentNow = next; } };
}
