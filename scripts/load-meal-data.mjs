/** Loads the Meal Builder catalog from the repository.
 * Reads: src/data/meal-builder (YAML) */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMealFiles } from '../src/data/mealParser.mjs';

const root = fileURLToPath(new URL('../src/data/meal-builder/', import.meta.url));

export async function readMealFiles() {
  const names = await readdir(root, { recursive: true });
  const yamlPaths = names.filter((name) => name.endsWith('.yaml'));
  return Object.fromEntries(await Promise.all(yamlPaths.map(async (name) => [name.replaceAll('\\', '/'), await readFile(path.join(root, name), 'utf8')])));
}

/** @returns {Promise<import('../src/data/mealTypes').MealData>} */
export async function loadMealData() {
  return parseMealFiles(await readMealFiles());
}
