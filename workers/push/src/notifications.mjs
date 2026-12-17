/** Evaluates FamilyHub meal, urgent notebook, and 19:00 ET evening reminder notifications.
 * Reads: households/{id}/members, notificationDevices, state/currentMeal, notebook/items, notificationDispatch (RTDB)
 * Writes: households/{id}/notificationDispatch, expired notificationDevices removals (RTDB) */

import { sha256Hex } from './encoding.mjs';
import { sendWebPush, trustedEndpoint } from './webPush.mjs';

const TIME_ZONE = 'America/New_York';
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const object = (value) => (isObject(value) ? value : {});
const active = (item) => isObject(item) && item.status === 'active';

function baseUrl(siteUrl) {
  const trimmed = String(siteUrl).trim();
  return new URL(trimmed.endsWith('/') ? trimmed : `${trimmed}/`);
}

function urlFor(siteUrl, path) {
  return new URL(path, baseUrl(siteUrl)).href;
}

export function dateParts(timeZone, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (kind) => Number(parts.find((part) => part.type === kind)?.value);
  return { year: get('year'), month: get('month'), day: get('day') };
}

export function tomorrowInNewYork(now = new Date()) {
  const { year, month, day } = dateParts(TIME_ZONE, now);
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return [next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()]
    .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0'))
    .join('-');
}

export function hourInNewYork(now = new Date()) {
  return Number(new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    hour: '2-digit',
    hourCycle: 'h23',
  }).format(now));
}

export async function sendToHousehold({ rtdb, hid, message, omitUid = '', vapid, siteUrl, fetchImpl = fetch, logger = console }) {
  const [rawMembers, rawDevices] = await Promise.all([
    rtdb.get(`households/${hid}/members`),
    rtdb.get(`households/${hid}/notificationDevices`),
  ]);
  const members = object(rawMembers);
  const devices = object(rawDevices);
  const subject = baseUrl(siteUrl).origin;
  const sends = [];

  for (const [uid, ownedDevices] of Object.entries(devices)) {
    if (uid === omitUid || !isObject(members[uid]) || !members[uid].email) continue;
    for (const [deviceId, device] of Object.entries(object(ownedDevices))) {
      if (!isObject(device) || !trustedEndpoint(device.endpoint) || typeof device.p256dh !== 'string' || typeof device.auth !== 'string') {
        continue;
      }
      sends.push((async () => {
        try {
          const result = await sendWebPush({
            endpoint: device.endpoint,
            p256dh: device.p256dh,
            auth: device.auth,
            payload: message,
            vapidPublicKey: vapid.publicKey,
            vapidPrivateKey: vapid.privateKey,
            subject,
            ttl: 7200,
            fetchImpl,
          });
          // Only permanent expired subscriptions are removed; never log private endpoints.
          if (result.status === 404 || result.status === 410) {
            await rtdb.remove(`households/${hid}/notificationDevices/${uid}/${deviceId}`);
          } else if (!result.ok) {
            logger.error('FamilyHub push request failed', { status: result.status || 'unknown' });
          }
        } catch {
          logger.error('FamilyHub push request failed', { status: 'network-error' });
        }
      })());
    }
  }
  await Promise.all(sends);
}

export async function handleMealNotification({ rtdb, hid, actorUid, vapid, siteUrl, fetchImpl = fetch, now = new Date(), logger = console }) {
  const dispatchPath = `households/${hid}/notificationDispatch/meal/latest`;
  const [currentMeal, dispatch] = await Promise.all([
    rtdb.get(`households/${hid}/state/currentMeal`),
    rtdb.getWithEtag(dispatchPath),
  ]);
  const prevKey = typeof dispatch.value?.key === 'string' ? dispatch.value.key : '';
  if (!isObject(currentMeal) || !Array.isArray(currentMeal.selectedRecipeIds) || !currentMeal.selectedRecipeIds.length) {
    if (prevKey) await rtdb.putIfMatch(dispatchPath, { key: '', updatedAt: now.getTime() }, dispatch.etag);
    return { sent: false };
  }
  const key = await sha256Hex(JSON.stringify({
    mealId: typeof currentMeal.mealId === 'string' ? currentMeal.mealId : '',
    selectedRecipeIds: currentMeal.selectedRecipeIds,
  }));
  if (prevKey === key) return { sent: false };
  const claimed = await rtdb.putIfMatch(dispatchPath, { key, updatedAt: now.getTime() }, dispatch.etag);
  if (!claimed) return { sent: false };

  const count = currentMeal.selectedRecipeIds.length;
  await sendToHousehold({
    rtdb,
    hid,
    message: {
      title: 'FamilyHub · 点菜更新',
      body: `家庭菜单已更新：当前选了 ${count} 道菜。`,
      url: urlFor(siteUrl, 'today/'),
      tag: `familyhub-meal-${currentMeal.mealId}`,
    },
    omitUid: actorUid,
    vapid,
    siteUrl,
    fetchImpl,
    logger,
  });
  return { sent: true };
}

function buildUrgentLedgerItems(items, tomorrow) {
  const next = {};
  for (const [id, item] of Object.entries(items)) {
    if (!active(item)) continue;
    const isUrgent = item.priority === 'urgent';
    const isDueTomorrow = item.dueDate === tomorrow;
    if (!isUrgent && !isDueTomorrow) continue;
    next[id] = {
      ...(isUrgent ? { urgent: true } : {}),
      ...(isDueTomorrow ? { dueDate: tomorrow } : {}),
    };
  }
  return next;
}

export async function handleNotebookNotification({ rtdb, hid, actorUid, vapid, siteUrl, fetchImpl = fetch, now = new Date(), logger = console }) {
  const dispatchPath = `households/${hid}/notificationDispatch/urgent/state`;
  const [rawItems, dispatch] = await Promise.all([
    rtdb.get(`households/${hid}/notebook/items`),
    rtdb.getWithEtag(dispatchPath),
  ]);
  const items = object(rawItems);
  const prevItems = object(dispatch.value?.items);
  const tomorrow = tomorrowInNewYork(now);
  const afterEveningReminder = hourInNewYork(now) >= 19;
  const nextItems = buildUrgentLedgerItems(items, tomorrow);

  const entered = Object.entries(items).filter(([id, item]) => {
    if (!active(item)) return false;
    const newlyUrgent = item.priority === 'urgent' && !prevItems[id]?.urgent;
    // Due-tomorrow tasks entered before 7 PM are handled by the evening digest.
    const lateDue = afterEveningReminder && item.dueDate === tomorrow && prevItems[id]?.dueDate !== tomorrow;
    return newlyUrgent || lateDue;
  });

  if (JSON.stringify(prevItems) === JSON.stringify(nextItems) && !entered.length) return { sent: false };
  const claimed = await rtdb.putIfMatch(dispatchPath, { items: nextItems, updatedAt: now.getTime() }, dispatch.etag);
  if (!claimed || !entered.length) return { sent: false };

  await sendToHousehold({
    rtdb,
    hid,
    message: {
      title: 'FamilyHub · 新提醒',
      body: entered.length === 1
        ? `需要留意：${String(entered[0][1].title).slice(0, 75)}`
        : `有 ${entered.length} 项新紧急或明日到期任务。`,
      url: urlFor(siteUrl, 'today/'),
      tag: 'familyhub-urgent',
    },
    omitUid: actorUid,
    vapid,
    siteUrl,
    fetchImpl,
    logger,
  });
  return { sent: true };
}

async function recordEveningDueItemsInUrgentLedger(rtdb, hid, dueEntries, due, now) {
  const dispatchPath = `households/${hid}/notificationDispatch/urgent/state`;
  const dispatch = await rtdb.getWithEtag(dispatchPath);
  const nextItems = { ...object(dispatch.value?.items) };
  for (const [id] of dueEntries) {
    nextItems[id] = { ...object(nextItems[id]), dueDate: due };
  }
  await rtdb.putIfMatch(dispatchPath, { items: nextItems, updatedAt: now.getTime() }, dispatch.etag);
}

export async function handleEveningReminder({ rtdb, hid, vapid, siteUrl, fetchImpl = fetch, now = new Date(), logger = console }) {
  if (hourInNewYork(now) !== 19) return { sent: false, skipped: 'wrong-hour' };
  const due = tomorrowInNewYork(now);
  const items = object(await rtdb.get(`households/${hid}/notebook/items`));
  const dueEntries = Object.entries(items).filter(([, item]) => active(item) && item.dueDate === due);
  if (!dueEntries.length) return { sent: false };

  const claimPath = `households/${hid}/notificationDispatch/evening/${await sha256Hex(due)}`;
  const existing = await rtdb.getWithEtag(claimPath);
  if (existing.value) return { sent: false };
  const claimed = await rtdb.putIfMatch(claimPath, now.getTime(), existing.etag);
  if (!claimed) return { sent: false };

  await recordEveningDueItemsInUrgentLedger(rtdb, hid, dueEntries, due, now);
  const dueItems = dueEntries.map(([, item]) => item);
  await sendToHousehold({
    rtdb,
    hid,
    message: {
      title: 'FamilyHub · 明天要做',
      body: dueItems.length === 1
        ? `明天：${String(dueItems[0].title).slice(0, 75)}`
        : `明天有 ${dueItems.length} 项到期事项。`,
      url: urlFor(siteUrl, 'today/'),
      tag: `familyhub-due-${due}`,
    },
    omitUid: '',
    vapid,
    siteUrl,
    fetchImpl,
    logger,
  });
  return { sent: true };
}
