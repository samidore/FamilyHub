/** Verifies client-side push notification filtering and fire-and-forget Worker requests. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { mealSelectionChanged, notebookNotificationRelevant, notifyPushWorker } from '../src/lib/pushNotify.ts';
import { normalizeHouseholdState } from '../src/lib/household.ts';
import { defaultNotebookState } from '../src/lib/notebookDomain.ts';

test('mealSelectionChanged fires only when mealId or selectedRecipeIds changes', () => {
  const base = normalizeHouseholdState({
    currentMeal: { mealId: 'm1', selectedRecipeIds: ['r1'], note: '' },
  });
  const noteOnly = normalizeHouseholdState({
    currentMeal: { mealId: 'm1', selectedRecipeIds: ['r1'], note: '少放盐' },
  });
  const addedRecipe = normalizeHouseholdState({
    currentMeal: { mealId: 'm1', selectedRecipeIds: ['r1', 'r2'], note: '' },
  });
  const emptyMeal = normalizeHouseholdState({
    currentMeal: { mealId: 'm1', selectedRecipeIds: [] },
  });
  const emptyMeal2 = normalizeHouseholdState({
    currentMeal: { mealId: 'm2', selectedRecipeIds: [] },
  });

  assert.equal(mealSelectionChanged(base, noteOnly), false);
  assert.equal(mealSelectionChanged(base, addedRecipe), true);
  assert.equal(mealSelectionChanged(base, emptyMeal), true);
  assert.equal(mealSelectionChanged(emptyMeal, emptyMeal2), false);
});

test('notebookNotificationRelevant fires only for urgent or dated item state changes', () => {
  const base = defaultNotebookState();
  const normalAdded = {
    ...base,
    items: { a: { id: 'a', title: '买纸巾', details: '', priority: 'normal', status: 'active', createdAt: 1, updatedAt: 1 } },
  };
  const urgentAdded = {
    ...base,
    items: { a: { id: 'a', title: '交税', details: '', priority: 'urgent', status: 'active', createdAt: 1, updatedAt: 1 } },
  };
  const urgentTitleEdited = {
    ...base,
    items: { a: { id: 'a', title: '交税（周五前）', details: '备注', priority: 'urgent', status: 'active', createdAt: 1, updatedAt: 2 } },
  };
  const urgentCompleted = {
    ...base,
    items: { a: { id: 'a', title: '交税', details: '', priority: 'urgent', status: 'completed', createdAt: 1, updatedAt: 3, completedAt: 3 } },
  };
  const dueAdded = {
    ...base,
    items: { b: { id: 'b', title: '倒垃圾', details: '', priority: 'normal', status: 'active', dueDate: '2026-12-18', createdAt: 1, updatedAt: 1 } },
  };

  assert.equal(notebookNotificationRelevant(base, normalAdded), false);
  assert.equal(notebookNotificationRelevant(base, urgentAdded), true);
  assert.equal(notebookNotificationRelevant(urgentAdded, urgentTitleEdited), false);
  assert.equal(notebookNotificationRelevant(urgentAdded, urgentCompleted), true);
  assert.equal(notebookNotificationRelevant(base, dueAdded), true);
});

test('notifyPushWorker sends Bearer ID token to https /notify and ignores errors or unconfigured URLs', async () => {
  const calls = [];
  const session = { auth: { currentUser: { getIdToken: async () => 'id-token-123' } } };
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ ok: true, sent: true }), { status: 200 });
  };

  assert.equal(await notifyPushWorker(session, undefined, 'meal', fakeFetch), false);
  assert.equal(await notifyPushWorker(session, 'http://insecure.example', 'meal', fakeFetch), false);
  assert.equal(calls.length, 0);

  assert.equal(await notifyPushWorker(session, 'https://familyhub-push.example.workers.dev', 'meal', fakeFetch), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://familyhub-push.example.workers.dev/notify');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer id-token-123');
  assert.equal(calls[0].init.body, JSON.stringify({ event: 'meal' }));

  const failingFetch = async () => { throw new Error('offline'); };
  assert.equal(await notifyPushWorker(session, 'https://familyhub-push.example.workers.dev', 'notebook', failingFetch), false);
});
