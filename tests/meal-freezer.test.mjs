import assert from 'node:assert/strict';
import test from 'node:test';
import { loadMealData } from '../scripts/load-meal-data.mjs';
import { adjustFrozenAggregate, adjustInventoryBatch, adjustReadyAggregate, cancelThaw, completeThaw, discardStock, normalizeDiscardedStock, normalizeHouseholdState, reconcileDueThawing, startThaw, undoDiscard, STOCK_UNDO_WINDOW_MS, THAW_DURATION_MS } from '../src/lib/household.ts';

const ingredients = [{ id: 'chicken-thighs', inventoryTracking: 'counted', inventoryFreshness: 'fifo', freezerBehavior: 'thaw-required' }, { id: 'frozen-patties', inventoryTracking: 'counted', freezerBehavior: 'direct' }, { id: 'steamed-buns', inventoryTracking: 'presence-only', freezerBehavior: 'direct' }];
const readyIngredients = [{ id: 'tomato', inventoryTracking: 'counted' }];

test('ordinary counted ready stock uses aggregate +/- and protects queued reservations', () => {
  const state = normalizeHouseholdState({ inventory: { tomato: 1 }, pendingCheckoutMeals: [{ mealId: 'queued', selectedRecipeIds: ['recipe'], recipeIngredientBindings: { recipe: ['tomato'] } }] }, readyIngredients);
  assert.equal(adjustReadyAggregate(state, 'tomato', -0.5, readyIngredients).inventory.tomato, 1);
  assert.equal(adjustReadyAggregate(state, 'tomato', 0.5, readyIngredients).inventory.tomato, 1.5);
});

test('cold non-FIFO freezer-capable meat and seafood stock adjusts without touching frozen stock', async () => {
  const { ingredients: allIngredients } = await loadMealData();
  const affected = allIngredients.filter(({ id }) => ['chinese-sausage', 'pork-meatballs', 'salmon', 'shell-on-shrimp', 'squid'].includes(id));
  assert.equal(affected.length, 5);
  for (const item of affected) {
    assert.equal(item.inventoryTracking, 'counted');
    assert.equal(item.freezerBehavior, 'thaw-required');
    assert.equal(item.inventoryFreshness, undefined);
    const state = normalizeHouseholdState({ inventory: { [item.id]: 1 }, freezerInventory: { [item.id]: 2 } }, allIngredients);

    const reduced = adjustReadyAggregate(state, item.id, -0.5, allIngredients);
    assert.equal(reduced.inventory[item.id], 0.5);
    assert.equal(reduced.freezerInventory[item.id], 2);
    assert.equal(reduced.inventoryBatches[item.id], undefined);

    const removed = adjustReadyAggregate(reduced, item.id, -0.5, allIngredients);
    assert.equal(removed.inventory[item.id], undefined);
    assert.equal(removed.freezerInventory[item.id], 2);

    const restored = adjustReadyAggregate(removed, item.id, 0.5, allIngredients);
    assert.equal(restored.inventory[item.id], 0.5);
    assert.equal(restored.freezerInventory[item.id], 2);

    const reserved = normalizeHouseholdState({
      inventory: { [item.id]: 1 },
      freezerInventory: { [item.id]: 2 },
      pendingCheckoutMeals: [{ mealId: 'queued', selectedRecipeIds: ['recipe'], recipeIngredientBindings: { recipe: [item.id] } }],
    }, allIngredients);
    assert.equal(adjustReadyAggregate(reserved, item.id, -0.5, allIngredients).inventory[item.id], 1);
    assert.equal(adjustReadyAggregate(reserved, item.id, 0.5, allIngredients).inventory[item.id], 1.5);
    assert.equal(adjustReadyAggregate(reserved, item.id, 0.5, allIngredients).freezerInventory[item.id], 2);

    const thawed = startThaw(state, item.id, allIngredients, 1000, 'job', 1);
    assert.equal(thawed.freezerInventory[item.id], 1);
    assert.equal(thawed.inventory[item.id], 1);
    assert.equal(thawed.thawingItems.job.quantity, 1);
    const completed = completeThaw(thawed, 'job', 2000, allIngredients);
    assert.equal(completed.inventory[item.id], 2);
    assert.equal(completed.freezerInventory[item.id], 1);
    assert.equal(completed.inventoryBatches[item.id], undefined);
    assert.equal(completed.thawingItems.job, undefined);
  }
});

test('direct freezer counted stock is not adjusted through the cold aggregate', () => {
  const state = normalizeHouseholdState({ inventory: { 'frozen-patties': 1 } }, ingredients);
  assert.equal(adjustReadyAggregate(state, 'frozen-patties', -0.5, ingredients).inventory['frozen-patties'], 1);
});

test('refrigerated batch +/- changes only the selected date and aggregate', () => {
  const state = normalizeHouseholdState({ inventory: { 'chicken-thighs': 2 }, inventoryBatches: { 'chicken-thighs': { '2026-08-20': 1, '2026-08-21': 1 } } }, ingredients);
  const minus = adjustInventoryBatch(state, 'chicken-thighs', '2026-08-21', -0.5, ingredients);
  assert.deepEqual(minus.inventoryBatches['chicken-thighs'], { '2026-08-20': 1, '2026-08-21': 0.5 }); assert.equal(minus.inventory['chicken-thighs'], 1.5);
  const plus = adjustInventoryBatch(minus, 'chicken-thighs', '2026-08-20', 0.5, ingredients);
  assert.deepEqual(plus.inventoryBatches['chicken-thighs'], { '2026-08-20': 1.5, '2026-08-21': 0.5 });
});

test('frozen +/- is aggregate-only for direct and thaw-required stock', () => {
  const state = normalizeHouseholdState({ inventory: { 'frozen-patties': 1 }, freezerInventory: { 'chicken-thighs': 1 } }, ingredients);
  const direct = adjustFrozenAggregate(state, 'frozen-patties', -0.5, ingredients);
  const thaw = adjustFrozenAggregate(direct, 'chicken-thighs', 0.5, ingredients);
  assert.equal(direct.inventory['frozen-patties'], 0.5); assert.equal(thaw.freezerInventory['chicken-thighs'], 1.5); assert.equal(thaw.freezerBatches, undefined);
});

test('freezer reserve starts a half-unit thaw atomically and completes once', () => {
  const initial = normalizeHouseholdState({ freezerInventory: { 'chicken-thighs': 0.5 }, inventory: {} }, ingredients);
  const started = startThaw(initial, 'chicken-thighs', ingredients, 1000, 'job-1', 0.5);
  assert.equal(started.freezerInventory['chicken-thighs'], undefined);
  assert.deepEqual(started.thawingItems['job-1'], { ingredientId: 'chicken-thighs', quantity: 0.5, startedAt: 1000, readyAt: 1000 + THAW_DURATION_MS });
  const completed = completeThaw(started, 'job-1', 2000, ingredients);
  assert.equal(completed.inventory['chicken-thighs'], 0.5);
  assert.equal(completed.thawingItems['job-1'], undefined);
  assert.deepEqual(completeThaw(completed, 'job-1', 3000, ingredients), completed);
});

test('due thaw reconciliation is idempotent and uses readyAt for FIFO date', () => {
  const startedAt = Date.UTC(2026, 7, 20, 12); const readyAt = startedAt + THAW_DURATION_MS;
  const state = normalizeHouseholdState({ thawingItems: { job: { ingredientId: 'chicken-thighs', quantity: 1, startedAt, readyAt } } }, ingredients);
  const promoted = reconcileDueThawing(state, Date.UTC(2026, 7, 25), ingredients);
  assert.equal(promoted.inventory['chicken-thighs'], 1);
  assert.deepEqual(promoted.inventoryBatches['chicken-thighs'], { '2026-08-21': 1 });
  assert.deepEqual(reconcileDueThawing(promoted, Date.UTC(2026, 7, 25), ingredients), promoted);
});

test('direct freezer ingredients use ordinary inventory and never freezer reserve', () => {
  const state = normalizeHouseholdState({ inventory: { 'steamed-buns': true }, freezerInventory: { 'steamed-buns': true } }, ingredients);
  assert.equal(state.inventory['steamed-buns'], true);
  assert.equal(state.freezerInventory['steamed-buns'], undefined);
});

test('manual thaw completion transfers one unit at a time with FIFO dates', () => {
  const started = normalizeHouseholdState({ thawingItems: { job: { ingredientId: 'chicken-thighs', quantity: 2, startedAt: 1000, readyAt: 1000 + THAW_DURATION_MS } } }, ingredients);
  const first = completeThaw(started, 'job', Date.UTC(2026, 7, 20, 12), ingredients, 1);
  assert.equal(first.inventory['chicken-thighs'], 1);
  assert.equal(first.thawingItems.job.quantity, 1);
  assert.deepEqual(first.inventoryBatches['chicken-thighs'], { '2026-08-20': 1 });
  const second = completeThaw(first, 'job', Date.UTC(2026, 7, 21, 12), ingredients, 1);
  assert.equal(second.thawingItems.job, undefined);
  assert.equal(second.inventory['chicken-thighs'], 2);
  assert.deepEqual(second.inventoryBatches['chicken-thighs'], { '2026-08-20': 1, '2026-08-21': 1 });
});

test('manual half-unit thaw completion removes the job', () => {
  const started = normalizeHouseholdState({ thawingItems: { job: { ingredientId: 'chicken-thighs', quantity: 0.5, startedAt: 1000, readyAt: 1000 + THAW_DURATION_MS } } }, ingredients);
  const completed = completeThaw(started, 'job', 2000, ingredients, 1);
  assert.equal(completed.inventory['chicken-thighs'], 0.5);
  assert.equal(completed.thawingItems.job, undefined);
});

test('discard normalization keeps the canonical mutually-exclusive shape', () => {
  const now = 1000;
  const valid = { good: { ingredientId: 'frozen-patties', storage: 'freezer', quantity: 0.5, discardedAt: now, undoUntil: now + STOCK_UNDO_WINDOW_MS } };
  assert.deepEqual(normalizeDiscardedStock(valid), valid);
  for (const invalid of [
    { ...valid.good, presence: true },
    { ...valid.good, undoUntil: now + 1 },
    { ...valid.good, extra: true },
    { ...valid.good, discardedAt: 0 },
  ]) assert.deepEqual(normalizeDiscardedStock({ invalid }), {});
});

test('24-hour thaw timer migrates existing 36-hour jobs without losing stock', () => {
  assert.equal(THAW_DURATION_MS, 24 * 60 * 60 * 1000);
  const startedAt = Date.UTC(2026, 11, 9, 12);
  const state = normalizeHouseholdState({ thawingItems: { legacy: { ingredientId: 'chicken-thighs', quantity: 0.5, startedAt, readyAt: startedAt + 36 * 60 * 60 * 1000 } } }, ingredients);
  assert.deepEqual(state.thawingItems.legacy, { ingredientId: 'chicken-thighs', quantity: 0.5, startedAt, readyAt: startedAt + THAW_DURATION_MS });
  assert.deepEqual(reconcileDueThawing(state, startedAt + THAW_DURATION_MS - 1, ingredients), state);
  const due = reconcileDueThawing(state, startedAt + THAW_DURATION_MS, ingredients);
  assert.equal(due.thawingItems.legacy, undefined);
  assert.equal(due.inventory['chicken-thighs'], 0.5);
  assert.equal(cancelThaw(state, 'legacy').freezerInventory['chicken-thighs'], 0.5);
});
