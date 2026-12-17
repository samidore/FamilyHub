/** End-to-end unit tests for the Cloudflare push Worker covering auth, membership, 3 notifications, dedup, DST, and cleanup. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createPushWorkerHarness, HOUSEHOLD } from './helpers/pushWorkerHarness.mjs';

test('Worker rejects missing/invalid tokens (401) and non-members (403), and enforces CORS', async () => {
  const h = await createPushWorkerHarness();

  const preflight = await h.worker.fetch(new Request('https://familyhub-push.example.workers.dev/notify', {
    method: 'OPTIONS',
    headers: { Origin: 'https://samidore.github.io' },
  }), h.env);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), 'https://samidore.github.io');

  const badOrigin = await h.worker.fetch(new Request('https://familyhub-push.example.workers.dev/notify', {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example' },
  }), h.env);
  assert.equal(badOrigin.headers.get('Access-Control-Allow-Origin'), null);

  assert.equal((await h.postNotify('', { event: 'meal' })).status, 401);
  assert.equal((await h.postNotify('not-a-jwt', { event: 'meal' })).status, 401);

  const expired = await h.tokenFor('alice', 'alice@gmail.com', { exp: 1 });
  assert.equal((await h.postNotify(expired, { event: 'meal' })).status, 401);

  const outsider = await h.tokenFor('stranger', 'stranger@gmail.com');
  assert.equal((await h.postNotify(outsider, { event: 'meal' })).status, 403);

  const mismatchedEmail = await h.tokenFor('alice', 'wrong@gmail.com');
  assert.equal((await h.postNotify(mismatchedEmail, { event: 'meal' })).status, 403);
  assert.equal(h.pushed.length, 0);
});

test('Meal notification reads RTDB, omits actor, ignores spoofed body, and deduplicates', async () => {
  const h = await createPushWorkerHarness({
    state: { currentMeal: { mealId: 'meal-1', selectedRecipeIds: ['dish-a', 'dish-b'] } },
  });
  const aliceToken = await h.tokenFor('alice', 'alice@gmail.com');

  const first = await h.postNotify(aliceToken, { event: 'meal', title: 'spoofed', body: 'spoofed' });
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { ok: true, sent: true });
  assert.equal(h.pushed.length, 1);
  assert.equal(h.pushed[0].owner, 'bob');
  assert.deepEqual(h.pushed[0].payload, {
    title: 'FamilyHub · 点菜更新',
    body: '家庭菜单已更新：当前选了 2 道菜。',
    url: 'https://samidore.github.io/FamilyHub/today/',
    tag: 'familyhub-meal-meal-1',
  });

  // Duplicate trigger without selection change is suppressed.
  const duplicate = await h.postNotify(aliceToken, { event: 'meal' });
  assert.deepEqual(await duplicate.json(), { ok: true, sent: false });
  assert.equal(h.pushed.length, 1);

  // Removing one recipe triggers a new push.
  h.rtdb.root.households[HOUSEHOLD].state.currentMeal.selectedRecipeIds = ['dish-a'];
  const changed = await h.postNotify(aliceToken, { event: 'meal' });
  assert.deepEqual(await changed.json(), { ok: true, sent: true });
  assert.equal(h.pushed.length, 2);
  assert.equal(h.pushed[1].payload.body, '家庭菜单已更新：当前选了 1 道菜。');

  // Clearing selection sends nothing and resets ledger so re-selecting notifies again.
  h.rtdb.root.households[HOUSEHOLD].state.currentMeal.selectedRecipeIds = [];
  assert.deepEqual(await (await h.postNotify(aliceToken, { event: 'meal' })).json(), { ok: true, sent: false });
  h.rtdb.root.households[HOUSEHOLD].state.currentMeal.selectedRecipeIds = ['dish-a'];
  assert.deepEqual(await (await h.postNotify(aliceToken, { event: 'meal' })).json(), { ok: true, sent: true });
  assert.equal(h.pushed.length, 3);
});

test('Notebook urgent and post-19:00 due-tomorrow notifications decide from RTDB and deduplicate', async () => {
  // 2026-07-15 14:00 America/New_York (EDT, before 19:00); tomorrow is 2026-07-16.
  const h = await createPushWorkerHarness({
    notebook: {
      items: {
        t1: { id: 't1', title: '交水电费', priority: 'urgent', status: 'active' },
        t2: { id: 't2', title: '明天带雨伞', priority: 'normal', status: 'active', dueDate: '2026-07-16' },
      },
    },
  }, { now: new Date('2026-07-15T18:00:00Z') });
  const aliceToken = await h.tokenFor('alice', 'alice@gmail.com');

  // Before 19:00: only urgent t1 alerts; due-tomorrow t2 waits for evening digest.
  const r1 = await h.postNotify(aliceToken, { event: 'notebook' });
  assert.deepEqual(await r1.json(), { ok: true, sent: true });
  assert.equal(h.pushed.length, 1);
  assert.equal(h.pushed[0].owner, 'bob');
  assert.deepEqual(h.pushed[0].payload, {
    title: 'FamilyHub · 新提醒',
    body: '需要留意：交水电费',
    url: 'https://samidore.github.io/FamilyHub/today/',
    tag: 'familyhub-urgent',
  });

  // Repeating call or editing title does not re-send.
  h.rtdb.root.households[HOUSEHOLD].notebook.items.t1.title = '交水电费（更新）';
  assert.deepEqual(await (await h.postNotify(aliceToken, { event: 'notebook' })).json(), { ok: true, sent: false });
  assert.equal(h.pushed.length, 1);

  // After 19:00 EDT (20:00 EDT = 2026-07-16T00:00:00Z): t2 was already recorded before 19:00 so it doesn't alert,
  // while newly added lateDue t3 and newly urgent t4 alert together.
  h.setNow(new Date('2026-07-16T00:00:00Z'));
  const eveningToken = await h.tokenFor('alice', 'alice@gmail.com');
  h.rtdb.root.households[HOUSEHOLD].notebook.items.t3 = { id: 't3', title: '明早取快递', priority: 'normal', status: 'active', dueDate: '2026-07-16' };
  h.rtdb.root.households[HOUSEHOLD].notebook.items.t4 = { id: 't4', title: '立刻回电话', priority: 'urgent', status: 'active' };
  const r2 = await h.postNotify(eveningToken, { event: 'notebook' });
  assert.deepEqual(await r2.json(), { ok: true, sent: true });
  assert.equal(h.pushed.length, 2);
  assert.equal(h.pushed[1].payload.body, '有 2 项新紧急或明日到期任务。');

  // Downgrading t1 to normal updates ledger silently; re-marking urgent notifies again.
  h.rtdb.root.households[HOUSEHOLD].notebook.items.t1.priority = 'normal';
  assert.deepEqual(await (await h.postNotify(eveningToken, { event: 'notebook' })).json(), { ok: true, sent: false });
  h.rtdb.root.households[HOUSEHOLD].notebook.items.t1.priority = 'urgent';
  assert.deepEqual(await (await h.postNotify(eveningToken, { event: 'notebook' })).json(), { ok: true, sent: true });
  assert.equal(h.pushed.length, 3);
});

test('Evening reminder handles EDT/EST DST, notifies all members, deduplicates, and avoids lateDue double-alert', async () => {
  // Summer EDT: 2026-07-15 19:00 EDT = 2026-07-15T23:00:00Z; tomorrow = 2026-07-16.
  const summer = await createPushWorkerHarness({
    notebook: {
      items: {
        due1: { id: 'due1', title: '倒垃圾', priority: 'normal', status: 'active', dueDate: '2026-07-16' },
        done1: { id: 'done1', title: '已完成', priority: 'normal', status: 'completed', dueDate: '2026-07-16' },
      },
    },
  });

  // 00:00 UTC in summer is 20:00 EDT -> skipped.
  const wrongSummer = await summer.worker.scheduled({ scheduledTime: Date.parse('2026-07-16T00:00:00Z') }, summer.env);
  assert.deepEqual(wrongSummer, { sent: false, skipped: 'wrong-hour' });
  assert.equal(summer.pushed.length, 0);

  // 23:00 UTC in summer is 19:00 EDT -> sends to BOTH alice and bob.
  const rightSummer = await summer.worker.scheduled({ scheduledTime: Date.parse('2026-07-15T23:00:00Z') }, summer.env);
  assert.deepEqual(rightSummer, { sent: true });
  assert.equal(summer.pushed.length, 2);
  assert.deepEqual(summer.pushed.map((p) => p.owner).sort(), ['alice', 'bob']);
  assert.deepEqual(summer.pushed[0].payload, {
    title: 'FamilyHub · 明天要做',
    body: '明天：倒垃圾',
    url: 'https://samidore.github.io/FamilyHub/today/',
    tag: 'familyhub-due-2026-07-16',
  });

  // Duplicate cron tick for same due date is suppressed.
  assert.deepEqual(await summer.worker.scheduled({ scheduledTime: Date.parse('2026-07-15T23:05:00Z') }, summer.env), { sent: false });
  assert.equal(summer.pushed.length, 2);

  // Post-19:00 notebook notify does NOT re-alert due1 because evening reminder recorded it.
  summer.setNow(new Date('2026-07-15T23:30:00Z'));
  const aliceToken = await summer.tokenFor('alice', 'alice@gmail.com');
  assert.deepEqual(await (await summer.postNotify(aliceToken, { event: 'notebook' })).json(), { ok: true, sent: false });

  // Winter EST: 2026-12-17 19:00 EST = 2026-12-18T00:00:00Z; tomorrow = 2026-12-18.
  const winter = await createPushWorkerHarness({
    notebook: {
      items: {
        w1: { id: 'w1', title: '取药', priority: 'normal', status: 'active', dueDate: '2026-12-18' },
        w2: { id: 'w2', title: '买牛奶', priority: 'normal', status: 'active', dueDate: '2026-12-18' },
      },
    },
  });
  // 23:00 UTC in winter is 18:00 EST -> skipped.
  assert.deepEqual(await winter.worker.scheduled({ scheduledTime: Date.parse('2026-12-17T23:00:00Z') }, winter.env), { sent: false, skipped: 'wrong-hour' });
  // 00:00 UTC in winter is 19:00 EST -> sends summary for 2 items.
  assert.deepEqual(await winter.worker.scheduled({ scheduledTime: Date.parse('2026-12-18T00:00:00Z') }, winter.env), { sent: true });
  assert.equal(winter.pushed.length, 2);
  assert.equal(winter.pushed[0].payload.body, '明天有 2 项到期事项。');
  assert.equal(winter.pushed[0].payload.tag, 'familyhub-due-2026-12-18');
});

test('Expired subscriptions (404/410) are deleted while transient 500 errors keep the subscription', async () => {
  const gone = await createPushWorkerHarness({
    state: { currentMeal: { mealId: 'm-gone', selectedRecipeIds: ['dish-a'] } },
  }, { pushStatus: () => 410 });
  await gone.postNotify(await gone.tokenFor('alice', 'alice@gmail.com'), { event: 'meal' });
  assert.equal(gone.rtdb.root.households[HOUSEHOLD].notificationDevices.bob.dev2, undefined);
  assert.ok(gone.rtdb.root.households[HOUSEHOLD].notificationDevices.alice.dev1);

  const notFound = await createPushWorkerHarness({
    state: { currentMeal: { mealId: 'm-404', selectedRecipeIds: ['dish-a'] } },
  }, { pushStatus: () => 404 });
  await notFound.postNotify(await notFound.tokenFor('alice', 'alice@gmail.com'), { event: 'meal' });
  assert.equal(notFound.rtdb.root.households[HOUSEHOLD].notificationDevices.bob.dev2, undefined);

  const transient = await createPushWorkerHarness({
    state: { currentMeal: { mealId: 'm-500', selectedRecipeIds: ['dish-a'] } },
  }, { pushStatus: () => 500 });
  await transient.postNotify(await transient.tokenFor('alice', 'alice@gmail.com'), { event: 'meal' });
  assert.ok(transient.rtdb.root.households[HOUSEHOLD].notificationDevices.bob.dev2);
  assert.equal(transient.logs.length, 1);
  assert.doesNotMatch(JSON.stringify(transient.logs), /fcm\.googleapis\.com|bob-dev/);
});
