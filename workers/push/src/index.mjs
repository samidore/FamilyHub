/** Cloudflare Worker entrypoint for FamilyHub Web Push HTTP notifications and 19:00 ET cron reminders. */

import { createFirebaseTokenVerifier, createServiceAccountTokenProvider, parseServiceAccount } from './firebaseAuth.mjs';
import { handleEveningReminder, handleMealNotification, handleNotebookNotification } from './notifications.mjs';
import { createRtdbClient } from './rtdb.mjs';

const DEFAULT_HOUSEHOLD_ID = 'family-household';
const DEFAULT_SITE_URL = 'https://samidore.github.io/FamilyHub/';

function resolveConfig(env) {
  const siteUrl = String(env?.FAMILYHUB_SITE_URL || DEFAULT_SITE_URL).trim();
  const householdId = String(env?.FAMILYHUB_HOUSEHOLD_ID || DEFAULT_HOUSEHOLD_ID).trim();
  const databaseUrl = String(env?.FIREBASE_DATABASE_URL || '').trim();
  const vapidPublicKey = String(env?.WEB_PUSH_PUBLIC_KEY || '').trim();
  const vapidPrivateKey = String(env?.WEB_PUSH_PRIVATE_KEY || '').trim();
  const serviceAccount = parseServiceAccount(env?.FIREBASE_SERVICE_ACCOUNT);
  if (!databaseUrl || !vapidPublicKey || !vapidPrivateKey) {
    throw new Error('Missing required Worker push configuration');
  }
  return {
    siteUrl,
    allowedOrigin: new URL(siteUrl).origin,
    householdId,
    databaseUrl,
    serviceAccount,
    vapid: { publicKey: vapidPublicKey, privateKey: vapidPrivateKey },
  };
}

function corsHeaders(request, allowedOrigin) {
  const headers = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
  };
  if (request.headers.get('Origin') === allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
  }
  return headers;
}

function jsonResponse(body, status, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

function extractBearerToken(request) {
  const header = request.headers.get('Authorization') || '';
  const match = header.match(/^Bearer\s+([^\s]+)$/i);
  return match ? match[1] : '';
}

export function createWorker({ fetchImpl = fetch, nowProvider = () => new Date(), verifyIdToken, logger = console } = {}) {
  const verifier = verifyIdToken ?? createFirebaseTokenVerifier({ fetchImpl });
  const tokenProviders = new Map();

  function getRtdb(config) {
    const cacheKey = `${config.serviceAccount.projectId}:${config.serviceAccount.clientEmail}`;
    let getAccessToken = tokenProviders.get(cacheKey);
    if (!getAccessToken) {
      getAccessToken = createServiceAccountTokenProvider(config.serviceAccount, { fetchImpl, nowProvider });
      tokenProviders.set(cacheKey, getAccessToken);
    }
    return createRtdbClient({ databaseUrl: config.databaseUrl, getAccessToken, fetchImpl });
  }

  return {
    async fetch(request, env) {
      let config;
      try {
        config = resolveConfig(env);
      } catch {
        return jsonResponse({ error: 'server_misconfigured' }, 500);
      }
      const cors = corsHeaders(request, config.allowedOrigin);
      const url = new URL(request.url);
      if (url.pathname !== '/notify') return jsonResponse({ error: 'not_found' }, 404, cors);
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
      if (request.method !== 'POST') return jsonResponse({ error: 'method_not_allowed' }, 405, cors);

      const token = extractBearerToken(request);
      if (!token) return jsonResponse({ error: 'unauthorized' }, 401, cors);

      let identity;
      try {
        identity = await verifier(token, config.serviceAccount.projectId, nowProvider());
      } catch {
        return jsonResponse({ error: 'unauthorized' }, 401, cors);
      }

      const rtdb = getRtdb(config);
      let member;
      try {
        member = await rtdb.get(`households/${config.householdId}/members/${identity.uid}`);
      } catch {
        logger.error('FamilyHub member lookup failed');
        return jsonResponse({ error: 'upstream_error' }, 502, cors);
      }
      if (!member || typeof member !== 'object' || member.email !== identity.email) {
        return jsonResponse({ error: 'forbidden' }, 403, cors);
      }

      let payload;
      try {
        payload = await request.json();
      } catch {
        return jsonResponse({ error: 'invalid_json' }, 400, cors);
      }
      const event = payload?.event;
      if (event !== 'meal' && event !== 'notebook') {
        return jsonResponse({ error: 'invalid_event' }, 400, cors);
      }

      const common = {
        rtdb,
        hid: config.householdId,
        actorUid: identity.uid,
        vapid: config.vapid,
        siteUrl: config.siteUrl,
        fetchImpl,
        now: nowProvider(),
        logger,
      };
      try {
        const result = event === 'meal'
          ? await handleMealNotification(common)
          : await handleNotebookNotification(common);
        return jsonResponse({ ok: true, sent: Boolean(result.sent) }, 200, cors);
      } catch {
        logger.error('FamilyHub notification dispatch failed');
        return jsonResponse({ error: 'upstream_error' }, 502, cors);
      }
    },

    async scheduled(controller, env) {
      const config = resolveConfig(env);
      const rtdb = getRtdb(config);
      const now = controller?.scheduledTime ? new Date(controller.scheduledTime) : nowProvider();
      return handleEveningReminder({
        rtdb,
        hid: config.householdId,
        vapid: config.vapid,
        siteUrl: config.siteUrl,
        fetchImpl,
        now,
        logger,
      });
    },
  };
}

export default createWorker();
