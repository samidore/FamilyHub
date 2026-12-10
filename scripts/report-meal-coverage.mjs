#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { readMealFiles } from './load-meal-data.mjs';

// Read the active manifests rather than relying on the strict production parser:
// missing standalone coverage is a reportable finding, not a reason to stop.
export function buildCoverageReport(files, parse = parseYaml) {
  const read = (path) => {
    if (typeof files[path] !== 'string') throw new Error(`Missing indexed meal file: ${path}`);
    return parse(files[path]);
  };
  const root = read('index.yaml');
  const ingredients = read(root.ingredients).categories.flatMap((category) => {
    const records = read(`ingredients/${category.file}`).ingredients;
    if (JSON.stringify(records.map((record) => record.id)) !== JSON.stringify(category.ingredient_ids)) {
      throw new Error(`Ingredient index mismatch: ${category.file}`);
    }
    return records;
  });
  const recipes = read(root.recipes).categories.flatMap(({ directory }) =>
    read(`recipe/${directory}/index.yaml`).recipes.map((id) => {
      const recipe = read(`recipe/${directory}/${id}.yaml`);
      if (recipe.id !== id) throw new Error(`Recipe index mismatch: ${id}`);
      return recipe;
    })
  );
  const groups = new Map(read(root.optional_groups).optional_groups.map((group) => [
    group.id, group.ingredients.map((entry) => entry.ingredient_id),
  ]));
  const rows = new Map(ingredients.map((ingredient) => [ingredient.id, {
    id: ingredient.id,
    name_zh: ingredient.name_zh,
    category: ingredient.starter.section,
    visible: ingredient.starter.visible,
    addon_only: (ingredient.tags ?? []).includes('addon-only'),
    standalone: [],
    required_in: [],
    optional_in: [],
  }]));
  const lookup = (id) => {
    if (!rows.has(id)) throw new Error(`Unknown Ingredient reference: ${id}`);
    return rows.get(id);
  };
  for (const recipe of recipes) {
    const requirements = recipe.ingredients ?? [];
    const required = new Set(requirements.flatMap((entry) => entry.ingredient_id ? [entry.ingredient_id] : entry.one_of));
    const reference = { id: recipe.id, name_zh: recipe.name_zh };
    for (const id of required) {
      const row = lookup(id);
      row.required_in.push(reference);
      if (requirements.length === 1 && !recipe.tags?.includes('requires-optional-ingredient')) row.standalone.push(reference);
    }
    const optional = new Set();
    for (const id of recipe.optional_groups ?? []) {
      if (!groups.has(id)) throw new Error(`Unknown optional group: ${id}`);
      for (const member of groups.get(id)) optional.add(member);
    }
    for (const id of optional) {
      const row = lookup(id);
      if (!required.has(id)) row.optional_in.push(reference);
    }
  }
  const visible = [...rows.values()].filter((row) => row.visible);
  const normal = visible.filter((row) => !row.addon_only);
  const issues = {
    no_recipe_reference: visible.filter((row) => !row.required_in.length && !row.optional_in.length),
    optional_only: visible.filter((row) => !row.required_in.length && row.optional_in.length),
    missing_standalone: normal.filter((row) => !row.standalone.length),
    one_required_recipe: normal.filter((row) => row.required_in.length === 1),
    one_standalone_recipe: normal.filter((row) => row.standalone.length === 1),
    addon_only: visible.filter((row) => row.addon_only),
  };
  return {
    content_version: String(root.content_version),
    last_updated: root.last_updated,
    summary: {
      active_ingredients: ingredients.length,
      visible_ingredients: visible.length,
      hidden_ingredients: ingredients.length - visible.length,
      active_recipes: recipes.length,
      ...Object.fromEntries(Object.entries(issues).map(([key, values]) => [key, values.length])),
    },
    issues: Object.fromEntries(Object.entries(issues).map(([key, values]) => [key, values.map(({ id, name_zh }) => ({ id, name_zh }))])),
    ingredients: visible.map((row) => ({
      ...row,
      standalone_count: row.standalone.length,
      required_recipe_count: row.required_in.length,
      optional_recipe_count: row.optional_in.length,
    })),
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    console.log(JSON.stringify(buildCoverageReport(await readMealFiles()), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
