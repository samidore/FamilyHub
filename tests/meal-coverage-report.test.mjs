import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCoverageReport } from '../scripts/report-meal-coverage.mjs';
import { readMealFiles, loadMealData } from '../scripts/load-meal-data.mjs';

function makeFixture() {
  const ingredient = (id, tags = [], visible = true) => ({ id, name_zh: id, starter: { section: 'test', visible }, tags });
  const ingredients = [ingredient('a'), ingredient('b'), ingredient('c'), ingredient('d', ['addon-only']), ingredient('e'), ingredient('f', [], false), ingredient('g'), ingredient('h')];
  const recipes = [
    { id: 'single', name_zh: 'single', ingredients: [{ one_of: ['a', 'b'] }], optional_groups: ['extras'], finish_options: [{ id: 'different-finish' }] },
    { id: 'combined', name_zh: 'combined', ingredients: [{ ingredient_id: 'a' }, { ingredient_id: 'g' }], optional_groups: ['extras', 'extras-again'], recommended_staple_ingredient_ids: ['h'] },
  ];
  return Object.fromEntries(Object.entries({
    'index.yaml': { content_version: 'test', last_updated: '2026-12-02', ingredients: 'ingredients/index.yaml', recipes: 'recipe/index.yaml', optional_groups: 'optional-groups.yaml' },
    'ingredients/index.yaml': { categories: [{ file: 'test.yaml', ingredient_ids: ingredients.map(({ id }) => id) }] },
    'ingredients/test.yaml': { ingredients },
    'recipe/index.yaml': { categories: [{ directory: 'test' }] },
    'recipe/test/index.yaml': { recipes: recipes.map(({ id }) => id) },
    ...Object.fromEntries(recipes.map((recipe) => [`recipe/test/${recipe.id}.yaml`, recipe])),
    'optional-groups.yaml': { optional_groups: [{ id: 'extras', ingredients: [{ ingredient_id: 'a' }, { ingredient_id: 'c' }, { ingredient_id: 'd' }] }, { id: 'extras-again', ingredients: [{ ingredient_id: 'c' }] }] },
    'archive/old.yaml': { id: 'old', ingredients: [{ ingredient_id: 'e' }] },
  }).map(([path, value]) => [path, JSON.stringify(value)]));
}

test('coverage report distinguishes missing, optional, combination and standalone recipes', () => {
  const report = buildCoverageReport(makeFixture());
  const row = (id) => report.ingredients.find((item) => item.id === id);
  assert.equal(report.summary.active_ingredients, 8);
  assert.equal(report.summary.visible_ingredients, 7);
  assert.equal(report.summary.hidden_ingredients, 1);
  assert.equal(report.summary.active_recipes, 2);
  assert.deepEqual(report.issues.no_recipe_reference.map(({ id }) => id), ['e', 'h']);
  assert.deepEqual(report.issues.optional_only.map(({ id }) => id), ['c', 'd']);
  assert.deepEqual(report.issues.missing_standalone.map(({ id }) => id), ['c', 'e', 'g', 'h']);
  assert.deepEqual(report.issues.one_required_recipe.map(({ id }) => id), ['b', 'g']);
  assert.deepEqual(report.issues.one_standalone_recipe.map(({ id }) => id), ['a', 'b']);
  assert.deepEqual(report.issues.addon_only.map(({ id }) => id), ['d']);
  assert.equal(row('a').required_recipe_count, 2);
  assert.equal(row('a').standalone_count, 1);
  assert.equal(row('a').optional_recipe_count, 0);
  assert.equal(row('c').optional_recipe_count, 2);
  assert.equal(row('g').standalone_count, 0);
  assert.equal(row('f'), undefined);
});

test('coverage report agrees with canonical active data and standalone invariant', async () => {
  const report = buildCoverageReport(await readMealFiles());
  const data = await loadMealData();
  assert.equal(report.summary.active_ingredients, data.ingredients.length);
  assert.equal(report.summary.visible_ingredients, data.ingredients.filter((item) => item.visible).length);
  assert.equal(report.summary.active_recipes, data.recipes.length);
  assert.equal(report.summary.missing_standalone, 0);
  for (const row of report.ingredients) {
    const required = data.recipes.filter((recipe) => recipe.requirements.some((requirement) => requirement.anyOf.includes(row.id)));
    assert.deepEqual(row.required_in.map((recipe) => recipe.id), required.map((recipe) => recipe.id));
    assert.deepEqual(row.standalone.map((recipe) => recipe.id), required.filter((recipe) => recipe.requirements.length === 1 && !recipe.tags.includes('requires-optional-ingredient')).map((recipe) => recipe.id));
  }
});
