/** Applies the shared, transport-independent household and notebook transaction steps. */
import { normalizeHouseholdState, reconcileInventoryBatchState, type HouseholdState } from './household.ts';
import { migrateLegacyChickenThighIngredientIds } from './mealIngredientIdMigration.ts';
import type { MealIngredient } from './mealEngine.ts';
import { attributeNewNotebookItems } from './notebookAttribution.ts';
import { cloneNotebookState, normalizeNotebookState, type NotebookState } from './notebookDomain.ts';

type Ingredients = MealIngredient[] | Record<string, MealIngredient>;

export function normalizePersistedState(value: unknown, ingredients?: Ingredients): HouseholdState {
  return normalizeHouseholdState(migrateLegacyChickenThighIngredientIds(value), ingredients);
}

export function householdTransactionStep(value: unknown, mutator: (current: HouseholdState) => HouseholdState, ingredients?: Ingredients): HouseholdState {
  const current = normalizePersistedState(value, ingredients);
  const proposed = mutator(JSON.parse(JSON.stringify(current)) as HouseholdState);
  return normalizeHouseholdState(reconcileInventoryBatchState(current, proposed, ingredients), ingredients);
}

export function notebookTransactionStep(value: unknown, mutator: (current: NotebookState) => NotebookState, displayName: () => string | null): NotebookState {
  const current = normalizeNotebookState(value);
  const next = mutator(cloneNotebookState(current));
  return normalizeNotebookState(attributeNewNotebookItems(current, next, displayName()));
}
