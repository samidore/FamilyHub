import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import './proofdesk-rules.emulator.mjs';

const rules = await readFile('database.rules.json', 'utf8');
const env = await initializeTestEnvironment({ projectId: 'family-hub-rules', database: { host: '127.0.0.1', port: 9000, rules } });
const google = (uid, email) => env.authenticatedContext(uid, { email, email_verified: true, firebase: { sign_in_provider: 'google.com' } }).database();
const password = (uid, email) => env.authenticatedContext(uid, { email, email_verified: true, firebase: { sign_in_provider: 'password' } }).database();
const household = 'households/test-household';
const meal = { mealId: 'meal-1', status: 'selecting', proteinTarget: 1, vegetableTarget: 2, stapleRequired: true, childMode: true, timePreference: 'any', availableIngredientIds: ['pork'], selectedRecipeIds: [], recipeIngredientBindings: {}, selectedAddons: [] };

test.after(async () => env.cleanup());

test('Google users self-enroll only while open and retain access after closure', async () => {
  await env.withSecurityRulesDisabled(async (context) => { await context.database().ref().set(null); await context.database().ref(`${household}/settings/enrollmentOpen`).set(true); });
  const alice = google('alice', 'alice@gmail.com');
  await assertSucceeds(alice.ref(`${household}/members/alice`).set({ email: 'alice@gmail.com' }));
  await assertFails(alice.ref(`${household}/members/alice`).update({ email: 'other@gmail.com' }));
  await assertFails(alice.ref(`${household}/members/bob`).set({ email: 'alice@gmail.com' }));
  await assertSucceeds(alice.ref(`${household}/state/inventory/pork`).set(1));
  await env.withSecurityRulesDisabled(async (context) => context.database().ref(`${household}/settings/enrollmentOpen`).set(false));
  await assertSucceeds(alice.ref(`${household}/state/currentMeal`).set(meal));
});

test('closed enrollment isolates requests and denies non-members', async () => {
  await env.withSecurityRulesDisabled(async (context) => { await context.database().ref().set(null); await context.database().ref(`${household}/settings/enrollmentOpen`).set(false); });
  const bob = google('bob', 'bob@gmail.com');
  const charlie = google('charlie', 'charlie@gmail.com');
  await assertSucceeds(bob.ref(`${household}/accessRequests/bob`).set({ email: 'bob@gmail.com' }));
  await assertFails(bob.ref(`${household}/accessRequests/charlie`).set({ email: 'bob@gmail.com' }));
  await assertFails(bob.ref(`${household}/accessRequests/charlie`).get());
  await assertFails(bob.ref(`${household}/members/bob`).set({ email: 'bob@gmail.com' }));
  await assertFails(bob.ref(`${household}/state`).get());
  await assertFails(charlie.ref(`${household}/accessRequests/charlie`).set({ email: 'bob@gmail.com' }));
});

test('non-Google and mismatched token email cannot access household state', async () => {
  await env.withSecurityRulesDisabled(async (context) => { await context.database().ref().set(null); await context.database().ref(`${household}/members/dana`).set({ email: 'dana@gmail.com' }); });
  await assertFails(password('dana', 'dana@gmail.com').ref(`${household}/state`).get());
  await assertFails(google('dana', 'wrong@gmail.com').ref(`${household}/state`).get());
  await assertSucceeds(google('dana', 'dana@gmail.com').ref(`${household}/state`).get());
});

test('inventory rules validate aggregate and dated FIFO storage shapes', async () => {
  await env.withSecurityRulesDisabled(async (context) => { await context.database().ref().set(null); await context.database().ref(`${household}/members/alice`).set({ email: 'alice@gmail.com' }); });
  const alice = google('alice', 'alice@gmail.com');
  await assertSucceeds(alice.ref(`${household}/state/inventory/pork`).set(1.5));
  await assertSucceeds(alice.ref(`${household}/state/inventory/zongzi`).set(true));
  await assertFails(alice.ref(`${household}/state/inventory/pork`).set(0.25));
  await assertFails(alice.ref(`${household}/state/inventory/pork`).set(false));
  await assertSucceeds(alice.ref(`${household}/state/inventoryBatches/pork/2026-08-17`).set(1.5));
  await assertFails(alice.ref(`${household}/state/inventoryBatches/pork/2026-08-17`).set(0.25));
  await assertFails(alice.ref(`${household}/state/inventoryBatches/pork/not-a-date`).set(1));
});

test('current meal accepts only integer planning targets', async () => {
  await env.withSecurityRulesDisabled(async (context) => { await context.database().ref().set(null); await context.database().ref(`${household}/members/alice`).set({ email: 'alice@gmail.com' }); });
  const alice = google('alice', 'alice@gmail.com');
  for (const target of [1, 2, 3]) await assertSucceeds(alice.ref(`${household}/state/currentMeal`).set({ ...meal, proteinTarget: target, vegetableTarget: target }));
  await assertFails(alice.ref(`${household}/state/currentMeal`).set({ ...meal, proteinTarget: 1.5 }));
  await assertFails(alice.ref(`${household}/state/currentMeal`).set({ ...meal, vegetableTarget: 2.5 }));
  await assertFails(alice.ref(`${household}/state/currentMeal`).set({ ...meal, status: 'finished' }));
  await assertSucceeds(alice.ref(`${household}/state/currentMeal/note`).set('整顿少盐'));
  await assertFails(alice.ref(`${household}/state/currentMeal/note`).set(123));
  await assertFails(alice.ref(`${household}/state/currentMeal/note`).set('x'.repeat(1001)));
});

test('recent meal history accepts four strict entries and rejects overflow or malformed data', async () => {
  await env.withSecurityRulesDisabled(async (context) => { await context.database().ref().set(null); await context.database().ref(`${household}/members/alice`).set({ email: 'alice@gmail.com' }); });
  const alice = google('alice', 'alice@gmail.com');
  const recent = Array.from({ length: 4 }, (_, index) => ({ mealId: `meal-${index}`, completedAt: index + 1, recipeIds: [`recipe-${index}`] }));
  await assertSucceeds(alice.ref(`${household}/state/recentMeals`).set(recent));
  await assertFails(alice.ref(`${household}/state/recentMeals`).set([...recent, { mealId: 'meal-4', completedAt: 5, recipeIds: ['recipe-4'] }]));
  await assertFails(alice.ref(`${household}/state/recentMeals/0`).set({ mealId: 'bad', completedAt: 1, recipeIds: [], extra: true }));
});

test('shared step, freshness snapshot, exclusions, and checkout drafts accept only supported values', async () => {
  await env.withSecurityRulesDisabled(async (context) => { await context.database().ref().set(null); await context.database().ref(`${household}/members/alice`).set({ email: 'alice@gmail.com' }); });
  const alice = google('alice', 'alice@gmail.com');
  await assertSucceeds(alice.ref(`${household}/state`).set({ activeStep: 'recipes', currentMeal: meal }));
  await assertFails(alice.ref(`${household}/state/activeStep`).set('finished'));
  await assertSucceeds(alice.ref(`${household}/state/currentMeal/excludedIngredientIds`).set(['pork']));
  await assertFails(alice.ref(`${household}/state/currentMeal/excludedIngredientIds`).set([42]));
  await assertSucceeds(alice.ref(`${household}/state/currentMeal/checkoutDraft`).set({ pork: 0, eggs: false }));
  await assertFails(alice.ref(`${household}/state/currentMeal/checkoutDraft`).set({ pork: 0.25 }));
  const recipeDraft = { bindings: ['pork'], optionalAddons: [{ addonType: 'one-pot-mix', ingredientId: 'tofu' }], consumption: { pork: 1, tofu: 0.5 } };
  await assertSucceeds(alice.ref(`${household}/state/currentMeal/checkoutRecipeDrafts/r1`).set(recipeDraft));
  await assertSucceeds(alice.ref(`${household}/state/currentMeal/checkoutRecipeDrafts/r1`).set({ bindings: ['pork'], consumption: { pork: 1 } }));
  await assertFails(alice.ref(`${household}/state/currentMeal/checkoutRecipeDrafts/r1`).set({ ...recipeDraft, bindings: [] }));
  await assertFails(alice.ref(`${household}/state/currentMeal/checkoutRecipeDrafts/r1`).set({ ...recipeDraft, optionalAddons: [{ addonType: 'one-pot-mix', ingredientId: 'tofu', extra: true }] }));
  await assertFails(alice.ref(`${household}/state/currentMeal/checkoutRecipeDrafts/r1`).set({ ...recipeDraft, consumption: { pork: 0.25 } }));
  await assertSucceeds(alice.ref(`${household}/state/currentMeal/ingredientFreshnessDates`).set({ pork: '2026-08-17' }));
  await assertFails(alice.ref(`${household}/state/currentMeal/ingredientFreshnessDates`).set({ pork: '08/17/2026' }));
  await assertSucceeds(alice.ref(`${household}/state/currentMeal/availableIngredientQuantities`).set({ pork: 1.5 }));
  await assertFails(alice.ref(`${household}/state/currentMeal/availableIngredientQuantities`).set({ pork: 0 }));
  await assertFails(alice.ref(`${household}/state/currentMeal/availableIngredientQuantities`).set({ pork: 0.25 }));
  await assertFails(alice.ref(`${household}/state/currentMeal/availableIngredientQuantities`).set({ pork: true }));
});


test('discarded stock transaction accepts inventory removal and its undo record', async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    await context.database().ref().set(null);
    await context.database().ref(`${household}/members/alice`).set({ email: 'alice@gmail.com' });
    await context.database().ref(`${household}/state`).set({
      inventory: { tofu: 1 },
      inventoryBatches: { tofu: { '2026-09-11': 1 } },
    });
  });
  const alice = google('alice', 'alice@gmail.com');
  await assertSucceeds(alice.ref(`${household}/state`).update({
    'inventory/tofu': null,
    'inventoryBatches/tofu/2026-09-11': null,
    'discardedStock/discard-1': {
      ingredientId: 'tofu', storage: 'inventory', quantity: 1, batchKey: '2026-09-11', discardedAt: 1000, undoUntil: 301000,
    },
  }));
});

test('opsQuota is readable by current household members only and blocks all client writes', async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    await context.database().ref().set(null);
    await context.database().ref(`${household}/members/alice`).set({ email: 'alice@gmail.com' });
    await context.database().ref(`${household}/opsQuota`).set({ generated_at: '2026-11-29T20:56:51', accounts: [], advice: ['x'] });
  });
  const path = `${household}/opsQuota`;
  const alice = google('alice', 'alice@gmail.com');
  await assertSucceeds(alice.ref(path).get());
  await assertFails(alice.ref(path).set({ generated_at: 'changed' }));
  await assertFails(alice.ref(`${path}/advice`).set(['injected']));
  await assertFails(google('bob', 'bob@gmail.com').ref(path).get());
  await assertFails(password('alice', 'alice@gmail.com').ref(path).get());
  await assertFails(env.unauthenticatedContext().database().ref(path).get());
});

test('library is readable by current household members only and blocks all client writes', async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    await context.database().ref().set(null);
    await context.database().ref(`${household}/members/alice`).set({ email: 'alice@gmail.com' });
    await context.database().ref(`${household}/library`).set({ books: '[]', updatedAt: '2026-12-29T00:00:00Z' });
  });
  const path = `${household}/library`;
  const alice = google('alice', 'alice@gmail.com');
  await assertSucceeds(alice.ref(path).get());
  await assertFails(alice.ref(path).set({ books: '[]', updatedAt: 'changed' }));
  await assertFails(alice.ref(`${path}/books`).set('["injected"]'));
  await assertFails(google('bob', 'bob@gmail.com').ref(path).get());
  await assertFails(password('alice', 'alice@gmail.com').ref(path).get());
  await assertFails(env.unauthenticatedContext().database().ref(path).get());
});

test('read books are writable by household members only and hold validated fields', async () => {
  const path = `${household}/libraryRead`;
  const book = { title: 'Harbor Ledger', author: 'Clara Venn', series: 'Harbor, #1', goodreads: '123', cover: 'https://example.com/a.jpg', rating: 4.5, date: '2026-12-29', review: '好看', rec: 'harbor-ledger' };
  await env.withSecurityRulesDisabled(async (context) => {
    await context.database().ref().set(null);
    await context.database().ref(`${household}/members/alice`).set({ email: 'alice@gmail.com' });
    await context.database().ref(`${path}/seed`).set(book);
  });
  const alice = google('alice', 'alice@gmail.com').ref(path);
  await assertSucceeds(alice.get());
  await assertSucceeds(alice.child('harbor-ledger').set(book));
  await assertSucceeds(alice.child('goodreads-123').set({ title: 'Untouched', author: 'Nora Reed' }));
  for (const rating of [1, 3.75, 4.25, 5]) await assertSucceeds(alice.child('harbor-ledger').update({ rating }));
  await assertSucceeds(alice.child('harbor-ledger').update({ rating: null, date: null, review: '改过的评价' }));

  for (const bad of [
    { rating: 0.5 }, { rating: 5.5 }, { rating: '5' }, { date: '2026/12/29' }, { date: '2026-13-01' }, { cover: 'http://example.com/a.jpg' },
    { cover: 'javascript:alert(1)' }, { goodreads: 123 }, { goodreads: 'abc' }, { rec: 'Harbor Ledger' }, { review: 5 }, { review: 'x'.repeat(50001) },
    { title: '' }, { title: null }, { author: null }, { series: 1 }, { extra: true },
  ]) await assertFails(alice.child('harbor-ledger').update(bad));
  await assertFails(alice.child('gone').update({ rating: 4 }));
  await assertFails(alice.child('Bad_Id').set(book));
  await assertFails(alice.set(null));
  await assertSucceeds(alice.child('harbor-ledger').remove());

  for (const outsider of [google('bob', 'bob@gmail.com'), password('alice', 'alice@gmail.com'), env.unauthenticatedContext().database()]) {
    await assertFails(outsider.ref(path).get());
    await assertFails(outsider.ref(`${path}/seed`).set(book));
    await assertFails(outsider.ref(`${path}/seed`).remove());
  }
});

test('private novel KB requires current household membership and blocks all client writes', async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    await context.database().ref().set(null);
    await context.database().ref(`${household}/members/alice`).set({ email: 'alice@gmail.com' });
    await context.database().ref(`${household}/novelArchive/catalog/maritime-story`).set({ title: 'Maritime Story', pageCount: 1 });
    await context.database().ref(`${household}/novelArchive/books/maritime-story/pages/ZW50cnk`).set('<h1>Private</h1>');
  });
  const path = `${household}/novelArchive`;
  const alice = google('alice', 'alice@gmail.com');
  await assertSucceeds(alice.ref(`${path}/catalog`).get());
  await assertSucceeds(alice.ref(`${path}/books/maritime-story/pages/ZW50cnk`).get());
  await assertFails(alice.ref(`${path}/books/maritime-story/pages/ZW50cnk`).set('changed'));
  await assertFails(alice.ref(`${path}/catalog/new-book`).set({ title: 'Injected' }));
  await assertFails(google('bob', 'bob@gmail.com').ref(path).get());
  await assertFails(password('alice', 'alice@gmail.com').ref(path).get());
  await assertFails(google('alice', 'wrong@gmail.com').ref(path).get());
  await assertFails(env.unauthenticatedContext().database().ref(path).get());
});
