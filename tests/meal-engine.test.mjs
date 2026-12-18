import assert from 'node:assert/strict';
import test from 'node:test';
import { loadMealData, readMealFiles } from '../scripts/load-meal-data.mjs';
import { parseMealFiles } from '../src/data/mealParser.mjs';
import { aggregateMeal, bindRecipeIngredients, defaultMealState, isFeasible, isMealComplete, optionalGroupsForRecipe, optionalIngredientChildCoverage, rankCandidates, recentRecipePenalty, resolveRecipeChildCoverage, timeFit, unmetCompletionRequirements } from '../src/lib/mealEngine.ts';

const recipe = (id, contribution, childCoverage = { protein: false, vegetable: false }, requirements = []) => ({ id, order: Number(id.replace(/\D/g, '')) || 0, fitScore: 4, contribution, childCoverage, requirements, mealWindowMinutes: '30–45', elapsedMinutes: '30–45', advanceStartRequired: false });

test('required and one-of ingredients determine feasibility', () => {
  const item = recipe('r1', { protein: 1, vegetable: 0, staple: 0 }, undefined, [{ anyOf: ['pork'] }, { anyOf: ['mushroom-a', 'mushroom-b'] }]);
  assert.equal(isFeasible(item, new Set(['pork', 'mushroom-b'])), true);
  assert.equal(isFeasible(item, new Set(['pork'])), false);
});

test('mixed contributions aggregate and complete a meal', () => {
  const mixed = recipe('r1', { protein: .5, vegetable: 1, staple: 0 }, { protein: true, vegetable: true });
  const staple = recipe('r2', { protein: .5, vegetable: 1, staple: 1 }, { protein: false, vegetable: false });
  const state = defaultMealState(); state.selectedRecipeIds = ['r1', 'r2'];
  const totals = aggregateMeal([mixed, staple]);
  assert.deepEqual(totals, { protein: 1, vegetable: 2, staple: 1, childProtein: true, childVegetable: true });
  assert.equal(isMealComplete(state, totals), true);
});

test('completion gaps are reported in stable order', () => {
  const state = defaultMealState();
  assert.deepEqual(unmetCompletionRequirements(state, { protein: 0, vegetable: 2, staple: 0, childProtein: false, childVegetable: false }), ['Protein', 'Staple', '孩子蛋白', '孩子蔬菜']);
  state.childMode = false;
  assert.deepEqual(unmetCompletionRequirements(state, { protein: 1, vegetable: 2, staple: 1, childProtein: false, childVegetable: false }), []);
});

test('selected rice and noodles servings close the staple gap in candidate ranking', () => {
  const selected = { ...recipe('r1', { protein: 1, vegetable: 1, staple: 0 }), servingOptions: ['rice', 'noodles'] };
  const staple = recipe('r2', { protein: 0, vegetable: 0, staple: 1 });
  const state = { ...defaultMealState(), childMode: false, vegetableTarget: 1, selectedRecipeIds: [selected.id] };
  assert.deepEqual(rankCandidates([selected, staple], state).map((item) => item.id), [staple.id]);
  for (const serving of selected.servingOptions) {
    state.recipeServingSelections = { [selected.id]: serving };
    assert.deepEqual(rankCandidates([selected, staple], state), []);
  }
});

test('child gap ranks efficient mixed filler before half protein and full fallback', () => {
  const steak = recipe('r1', { protein: 1, vegetable: 0, staple: 0 });
  const mixed = recipe('r2', { protein: .5, vegetable: 1, staple: 0 }, { protein: true, vegetable: true });
  const half = recipe('r3', { protein: .5, vegetable: 0, staple: 0 }, { protein: true, vegetable: false });
  const full = recipe('r4', { protein: 1, vegetable: 0, staple: 0 }, { protein: true, vegetable: false });
  const adult = recipe('r5', { protein: 1, vegetable: 0, staple: 0 });
  const state = defaultMealState(); state.stapleRequired = false; state.availableIngredientIds = ['all']; state.selectedRecipeIds = ['r1'];
  const ranked = rankCandidates([steak, mixed, half, full, adult], state).map((item) => item.id);
  assert.deepEqual(ranked, ['r2', 'r3', 'r4']);
  state.childMode = false;
  assert.deepEqual(rankCandidates([steak, mixed, half, full, adult], state).map((item) => item.id), ['r2']);
});

test('time preference ranks without hiding and flags borderline ranges', () => {
  const item = recipe('r1', { protein: 1, vegetable: 0, staple: 0 });
  assert.deepEqual(timeFit(item, '30'), { rank: 1, label: '时间偏紧' });
  item.advanceStartRequired = true;
  assert.deepEqual(timeFit(item, '60'), { rank: 2, label: '需提前开始' });
});

test('recent Recipes rank after unseen choices with the newest meal last', () => {
  const newest = recipe('r1', { protein: 1, vegetable: 0, staple: 0 });
  const oldest = recipe('r2', { protein: 1, vegetable: 0, staple: 0 });
  const unseen = recipe('r3', { protein: 1, vegetable: 0, staple: 0 });
  const state = { ...defaultMealState(), availableIngredientIds: ['all'], proteinTarget: 3, stapleRequired: false, childMode: false };
  const history = [['r1'], ['other'], ['other-2'], ['r2']];
  assert.equal(recentRecipePenalty('r1', history), 4);
  assert.equal(recentRecipePenalty('r2', history), 1);
  assert.deepEqual(rankCandidates([newest, oldest, unseen], state, [], {}, history).map((item) => item.id), ['r3', 'r2', 'r1']);
});

test('selected optional ingredients add planning contribution but only safe child-eaten combinations add child coverage', () => {
  const groups = [{ id: 'extras', labelZh: '加料', ingredients: [{ ingredientId: 'pork', contribution: { protein: .5, vegetable: 0, staple: 0 }, checkoutUnits: 1 }] }];
  const ingredients = [{ id: 'pork', inventoryTracking: 'counted', tags: ['child-eaten'] }];
  const unsafe = { ...recipe('r1', { protein: 0, vegetable: 1, staple: 0 }), optionalGroupIds: ['extras'] };
  const safe = { ...recipe('r2', { protein: 0, vegetable: 1, staple: 0 }), optionalGroupIds: ['extras'], tags: ['child-all-ingredients-eaten'] };
  const selectedAddons = [{ mainRecipeId: 'r1', addonType: 'extras', ingredientId: 'pork' }];
  assert.deepEqual(aggregateMeal([unsafe], { selectedAddons, optionalGroups: groups, ingredients }), { protein: .5, vegetable: 1, staple: 0, childProtein: false, childVegetable: false });
  assert.deepEqual(optionalIngredientChildCoverage(unsafe, groups[0].ingredients[0], ingredients), { protein: false, vegetable: false });
  assert.deepEqual(optionalIngredientChildCoverage(safe, groups[0].ingredients[0], ingredients), { protein: true, vegetable: false });
  assert.deepEqual(aggregateMeal([safe], { selectedAddons: [{ ...selectedAddons[0], mainRecipeId: 'r2' }], optionalGroups: groups, ingredients }), { protein: .5, vegetable: 1, staple: 0, childProtein: true, childVegetable: false });
});

test('optional potential keeps a candidate visible without counting it as already selected', () => {
  const groups = [{ id: 'tomato-mode', labelZh: '改头换面', ingredients: [{ ingredientId: 'tomato', contribution: { protein: 0, vegetable: 1, staple: 0 }, checkoutUnits: 1 }] }];
  const beef = { ...recipe('r1', { protein: 1, vegetable: 0, staple: 0 }, { protein: false, vegetable: false }, [{ anyOf: ['beef'], role: 'main-protein' }]), optionalGroupIds: ['tomato-mode'] };
  const state = { ...defaultMealState(), proteinTarget: 1, vegetableTarget: 1, stapleRequired: false, childMode: false, availableIngredientIds: ['beef', 'tomato'] };
  assert.deepEqual(rankCandidates([beef], state, [{ id: 'beef', inventoryTracking: 'counted' }, { id: 'tomato', inventoryTracking: 'counted' }], {}, [], '2026-08-27', groups).map((item) => item.id), ['r1']);
  assert.deepEqual(aggregateMeal([beef], { availableIngredientIds: state.availableIngredientIds, optionalGroups: groups }).vegetable, 0);
});

test('available unselected optional freshness participates in ranking but unavailable optional freshness does not', () => {
  const groups = [{ id: 'tomato-mode', labelZh: '改头换面', ingredients: [{ ingredientId: 'tomato', contribution: { protein: 0, vegetable: 1, staple: 0 }, checkoutUnits: 1 }] }];
  const optionalStale = { ...recipe('r1', { protein: 1, vegetable: 0, staple: 0 }, { protein: false, vegetable: false }, [{ anyOf: ['beef'], role: 'main-protein' }]), optionalGroupIds: ['tomato-mode'], fitScore: 1 };
  const strongerFresh = { ...recipe('r2', { protein: 1, vegetable: 0, staple: 0 }, { protein: false, vegetable: false }, [{ anyOf: ['chicken'], role: 'main-protein' }]), fitScore: 5 };
  const ingredients = [
    { id: 'beef', inventoryTracking: 'counted' },
    { id: 'chicken', inventoryTracking: 'counted' },
    { id: 'tomato', inventoryTracking: 'counted', inventoryFreshness: 'fifo', freshnessPriorityDays: 5 },
  ];
  const state = { ...defaultMealState(), proteinTarget: 2, vegetableTarget: 1, stapleRequired: false, childMode: false, availableIngredientIds: ['beef', 'chicken', 'tomato'], ingredientFreshnessDates: { tomato: '2026-08-20' } };
  assert.deepEqual(rankCandidates([strongerFresh, optionalStale], state, ingredients, {}, [], '2026-08-27', groups).map((item) => item.id), ['r1', 'r2']);
  const withoutTomato = { ...state, availableIngredientIds: ['beef', 'chicken'] };
  assert.deepEqual(rankCandidates([strongerFresh, optionalStale], withoutTomato, ingredients, {}, [], '2026-08-27', groups).map((item) => item.id), ['r2', 'r1']);
});

test('expiring feasible candidates sort before otherwise stronger candidates, oldest first', () => {
  const staleOld = { ...recipe('r1', { protein: 1, vegetable: 0, staple: 0 }, { protein: false, vegetable: false }, [{ anyOf: ['old'], role: 'main-protein' }]), fitScore: 1 };
  const staleNewer = { ...recipe('r2', { protein: 1, vegetable: 0, staple: 0 }, { protein: false, vegetable: false }, [{ anyOf: ['newer'], role: 'main-protein' }]), fitScore: 2 };
  const fresh = { ...recipe('r3', { protein: 1, vegetable: 0, staple: 0 }, { protein: false, vegetable: false }, [{ anyOf: ['fresh'], role: 'main-protein' }]), fitScore: 5 };
  const ingredients = [
    { id: 'old', inventoryTracking: 'counted', inventoryFreshness: 'fifo', freshnessPriorityDays: 3 },
    { id: 'newer', inventoryTracking: 'counted', inventoryFreshness: 'fifo', freshnessPriorityDays: 3 },
    { id: 'fresh', inventoryTracking: 'counted', inventoryFreshness: 'fifo', freshnessPriorityDays: 3 },
  ];
  const state = { ...defaultMealState(), proteinTarget: 3, stapleRequired: false, childMode: false, availableIngredientIds: ['old', 'newer', 'fresh'], ingredientFreshnessDates: { old: '2026-08-18', newer: '2026-08-21', fresh: '2026-08-26' } };
  assert.deepEqual(rankCandidates([fresh, staleNewer, staleOld], state, ingredients, {}, [], '2026-08-27').map((item) => item.id), ['r1', 'r2', 'r3']);
});

test('pinned 清炒时蔬 remains available after the vegetable target is met and prefers older stock', async () => {
  const data = await loadMealData();
  const stirFry = data.recipes.find((item) => item.id === 'simple-stir-fried-leafy-greens');
  assert.ok(stirFry?.requirements.some((requirement) => requirement.role === 'vegetable' && requirement.anyOf.includes('broccoli')));

  const selectedVegetable = recipe('planned-vegetable', { protein: 0, vegetable: 1, staple: 0 }, { protein: false, vegetable: true }, [{ anyOf: ['cucumber'], role: 'vegetable' }]);
  const base = {
    ...defaultMealState(),
    proteinTarget: 1,
    vegetableTarget: 1,
    stapleRequired: false,
    childMode: false,
    selectedRecipeIds: [selectedVegetable.id],
    recipeIngredientBindings: { [selectedVegetable.id]: ['cucumber'] },
    availableIngredientIds: ['cucumber', 'chinese-greens', 'broccoli'],
    ingredientFreshnessDates: { broccoli: '2026-10-19', 'chinese-greens': '2026-10-26' },
  };
  const today = '2026-10-26';
  const binding = {};
  assert.deepEqual(rankCandidates([selectedVegetable, stirFry], base, data.ingredients, binding, [], today).map((item) => item.id), [stirFry.id]);
  assert.deepEqual(binding[stirFry.id], ['broccoli']);

  // Pinned recipes stay visible even without the freshness exception.
  assert.deepEqual(rankCandidates([selectedVegetable, stirFry], { ...base, ingredientFreshnessDates: { ...base.ingredientFreshnessDates, broccoli: '2026-10-21' } }, data.ingredients, {}, [], today).map((item) => item.id), [stirFry.id]);
  assert.deepEqual(rankCandidates([selectedVegetable, stirFry], { ...base, availableIngredientIds: ['cucumber', 'chinese-greens'] }, data.ingredients, {}, [], today).map((item) => item.id), [stirFry.id]);
  assert.deepEqual(rankCandidates([selectedVegetable, stirFry], base, data.ingredients, { [stirFry.id]: ['chinese-greens'] }, [], today).map((item) => item.id), [stirFry.id]);
  assert.deepEqual(rankCandidates([selectedVegetable, stirFry], { ...base, availableIngredientIds: ['cucumber'] }, data.ingredients, {}, [], today), []);
});

test('expiring meat does not revive a protein-only candidate after Protein is filled', () => {
  const selected = recipe('planned-main', { protein: 1, vegetable: 1, staple: 0 });
  const extraMeat = recipe('extra-meat', { protein: 1, vegetable: 0, staple: 0 }, undefined, [{ anyOf: ['meat'], role: 'main-protein' }]);
  const state = {
    ...defaultMealState(), proteinTarget: 1, vegetableTarget: 1, stapleRequired: false, childMode: false,
    selectedRecipeIds: [selected.id], availableIngredientIds: ['meat'], ingredientFreshnessDates: { meat: '2026-10-19' },
  };
  const ingredients = [{ id: 'meat', inventoryTracking: 'counted', inventoryFreshness: 'fifo', freshnessPriorityDays: 3 }];
  assert.deepEqual(rankCandidates([selected, extraMeat], state, ingredients, {}, [], '2026-10-26'), []);
});

test('candidates reusing a selected bound ingredient move behind candidates using a different ingredient', () => {
  const selectedTofu = recipe('r1', { protein: 1, vegetable: 0, staple: 0 }, { protein: false, vegetable: false }, [{ anyOf: ['tofu'], role: 'main-protein' }]);
  const moreTofu = { ...recipe('r2', { protein: 1, vegetable: 0, staple: 0 }, { protein: false, vegetable: false }, [{ anyOf: ['tofu'], role: 'main-protein' }]), fitScore: 5 };
  const chicken = { ...recipe('r3', { protein: 1, vegetable: 0, staple: 0 }, { protein: false, vegetable: false }, [{ anyOf: ['chicken'], role: 'main-protein' }]), fitScore: 1 };
  const ingredients = [
    { id: 'tofu', inventoryTracking: 'counted', inventoryFreshness: 'fifo', freshnessPriorityDays: 3 },
    { id: 'chicken', inventoryTracking: 'counted' },
  ];
  const state = { ...defaultMealState(), proteinTarget: 3, stapleRequired: false, childMode: false, availableIngredientIds: ['tofu', 'chicken'], selectedRecipeIds: ['r1'], recipeIngredientBindings: { r1: ['tofu'] }, ingredientFreshnessDates: { tofu: '2026-08-18' } };
  assert.deepEqual(rankCandidates([selectedTofu, moreTofu, chicken], state, ingredients, {}, [], '2026-08-27').map((item) => item.id), ['r3', 'r2']);
});

test('structured data keeps key Ingredient, Recipe, and unified optional-group relationships', async () => {
  const kb = await loadMealData();
  assert.equal(kb.ingredients.find((item) => item.id === 'zongzi')?.inventoryTracking, 'presence-only');
  assert.equal(kb.ingredients.find((item) => item.id === 'zongzi')?.freezerBehavior, 'direct');
  const steamedZongzi = kb.recipes.find((item) => item.id === 'steamed-zongzi');
  assert.equal(steamedZongzi?.requirements[0]?.anyOf[0], 'zongzi');
  assert.equal(steamedZongzi?.tags.includes('instant-pot'), true);
  assert.equal(steamedZongzi?.steps.some((step) => step.includes('15分钟')), true);
  assert.equal(kb.ingredients.find((item) => item.id === 'bean-sprouts')?.visible, true);
  const beanSprouts = kb.recipes.find((item) => item.id === 'simple-stir-fried-leafy-greens');
  assert.equal(beanSprouts?.requirements[0]?.anyOf.includes('bean-sprouts'), true);
  assert.deepEqual(beanSprouts?.contribution, { protein: 0, vegetable: 1, staple: 0 });
  const wholeBrisketRecipeIds = new Set(kb.recipes.filter((item) => item.requirements.some((requirement) => requirement.anyOf.includes('whole-beef-brisket'))).map((item) => item.id));
  assert.equal(wholeBrisketRecipeIds.has('chinese-red-braised-beef'), true, 'chinese-red-braised-beef must support whole-beef-brisket');

  assert.deepEqual(kb.optionalGroups.map((group) => group.id), [
    'add-some-richness',
    'change-it-up',
    'add-carrot',
    'add-daikon',
    'add-onion',
    'add-cucumber',
    'add-bell-pepper',
    'add-fresh-shiitake',
    'one-pot-mix',
    'soup-addons',
    'flexible-proteins',
    'flexible-nonproteins',
  ]);
  const hainanese = kb.recipes.find((item) => item.id === 'hainanese-chicken-rice');
  assert.deepEqual(hainanese?.requirements.map((req) => req.anyOf), [['whole-chicken'], ['rice']]);
  assert.deepEqual(hainanese?.contribution, { protein: 1, vegetable: 0, staple: 1 });
  assert.deepEqual(optionalGroupsForRecipe(hainanese, kb.optionalGroups).map((group) => group.labelZh), ['加黄瓜']);
  assert.equal(kb.optionalGroups.find((group) => group.id === 'add-some-richness')?.ingredients.some((entry) => entry.ingredientId === 'ground-pork' && entry.contribution.protein === .5), true);
  assert.equal(kb.optionalGroups.find((group) => group.id === 'change-it-up')?.ingredients.some((entry) => entry.ingredientId === 'tomato' && entry.contribution.vegetable === 1), true);
  const onePotIngredientIds = new Set(kb.optionalGroups.find((group) => group.id === 'one-pot-mix')?.ingredients.map((entry) => entry.ingredientId) ?? []);
  assert.equal(onePotIngredientIds.has('fresh-mixed-mushrooms'), true);
  for (const id of ['oyster-mushrooms', 'shimeji-mushrooms', 'maitake']) assert.equal(onePotIngredientIds.has(id), false);
  assert.equal(kb.recipes.find((item) => item.id === 'instant-pot-red-braised-duck-legs')?.optionalGroupIds?.includes('one-pot-mix'), true);
  for (const id of ['simple-stir-fried-leafy-greens', 'basic-egg-drop-soup', 'homestyle-tofu-family', 'shepherds-purse-soft-tofu-soup']) {
    assert.equal(kb.recipes.find((item) => item.id === id)?.optionalGroupIds?.includes('add-some-richness'), true, `${id} should support add-some-richness`);
  }
  assert.equal(kb.recipes.some((item) => item.optionalGroupIds?.includes('change-it-up')), true);
  assert.equal(kb.ingredients.find((item) => item.id === 'choy-sum')?.nameZh, '油菜苗');
  assert.equal(kb.recipes.some((item) => item.id === 'mushroom-soft-tofu-soup'), false);
  assert.equal(kb.ingredients.some((item) => item.tags?.includes('easy-braise-addon')), false);
  assert.equal(kb.recipes.some((item) => item.tags?.includes('iron-pan-braise')), false);
  assert.equal(kb.ingredients.find((item) => item.id === 'ground-pork')?.tags?.includes('child-eaten'), true);
  assert.equal(kb.ingredients.find((item) => item.id === 'pork-feet')?.tags?.includes('child-eaten'), false);
  assert.equal(kb.recipes.find((item) => item.id === 'ground-pork-chinese-greens-stir-fry')?.optionalGroupIds?.includes('one-pot-mix'), false);
  assert.equal(kb.recipes.find((item) => item.id === 'homestyle-tofu-family')?.optionalGroupIds?.includes('one-pot-mix'), true);
  assert.equal(kb.recipes.find((item) => item.id === 'oyster-sauce-braised-chicken')?.optionalGroupIds?.includes('one-pot-mix'), true);

  const porkGreens = kb.recipes.find((item) => item.id === 'ground-pork-chinese-greens-stir-fry');
  assert.deepEqual(porkGreens.contribution, { protein: 1, vegetable: 1, staple: 0 });
  assert.equal(porkGreens.requirements.some((item) => item.role === 'integral-staple'), false);
  const everyIngredient = new Set(kb.ingredients.map((item) => item.id));
  for (const item of kb.recipes) {
    for (const [index, requirement] of item.requirements.entries()) {
      for (const alternative of requirement.anyOf) {
        if (requirement.anyOf.length < 2) continue;
        const binding = bindRecipeIngredients(item, everyIngredient);
        binding[index] = alternative;
        assert.equal(isFeasible(item, everyIngredient, binding), true, `${item.id} one_of alternative ${alternative} is not feasible`);
      }
    }
  }
});

test('meal extras stay feasible after ordinary candidates and do not fill planning slots', () => {
  const ordinary = { ...recipe('r1', { protein: 1, vegetable: 1, staple: 0 }, { protein: true, vegetable: true }, [{ anyOf: ['main'] }]), tags: [] };
  const extra = { ...recipe('r2', { protein: 0, vegetable: 0, staple: 0 }, { protein: false, vegetable: false }, [{ anyOf: ['dumplings'] }]), tags: ['meal-extra'] };
  const ingredients = [{ id: 'main', inventoryTracking: 'counted' }, { id: 'dumplings', inventoryTracking: 'presence-only' }];
  const complete = { ...defaultMealState(), proteinTarget: 1, vegetableTarget: 1, stapleRequired: false, childMode: false, availableIngredientIds: ['main', 'dumplings'] };
  assert.deepEqual(rankCandidates([extra, ordinary], complete, ingredients).map((item) => item.id), ['r1', 'r2']);
  assert.deepEqual(aggregateMeal([extra], { availableIngredientIds: ['dumplings'], ingredients }), { protein: 0, vegetable: 0, staple: 0, childProtein: false, childVegetable: false });
  assert.deepEqual(rankCandidates([extra], { ...complete, availableIngredientIds: ['main'] }, ingredients), []);
  assert.deepEqual(rankCandidates([extra], { ...complete, proteinTarget: 2, vegetableTarget: 2 }, ingredients).map((item) => item.id), ['r2']);
});

test('Meal Builder manifests reject unindexed files and broken references', async () => {
  const files = await readMealFiles();
  assert.throws(() => parseMealFiles({ ...files, 'recipe/chicken/unindexed.yaml': files['recipe/chicken/oyster-sauce-braised-chicken.yaml'] }), /unindexed active file/);
  const broken = { ...files, 'recipe/chicken/oyster-sauce-braised-chicken.yaml': files['recipe/chicken/oyster-sauce-braised-chicken.yaml'].replaceAll('- chicken-drumsticks', '- missing-ingredient') };
  assert.throws(() => parseMealFiles(broken), /references missing ingredient/);
});

test('active Meal Builder source excludes retired add-on schemas and capability tags', async () => {
  const files = await readMealFiles();
  const active = Object.entries(files).filter(([path]) => !path.startsWith('archive/')).map(([, text]) => text).join('\n');
  for (const retired of ['finish-with-leafy-vegetable', 'finish-wilt-compatible', 'meal_addons:', 'optional_supporting_protein_ingredient_ids:', 'easy-braise-addon', 'iron-pan-braise']) assert.equal(active.includes(retired), false, `${retired} must not remain active`);
});

test('one-of bindings auto-select one available ingredient', () => {
  const item = recipe('r1', { protein: 0, vegetable: 1, staple: 0 }, { protein: false, vegetable: 'ingredient-dependent' }, [{ anyOf: ['leaf-a', 'leaf-b'], role: 'vegetable' }]);
  assert.deepEqual(bindRecipeIngredients(item, new Set(['leaf-b'])), ['leaf-b']);
  assert.equal(isFeasible(item, new Set(['leaf-b']), ['leaf-b']), true);
});

test('lost Meal Builder identities remain directly reachable after consolidation', async () => {
  const kb = await loadMealData();
  const byId = (id) => kb.recipes.find((item) => item.id === id);
  const requirementIds = (id) => byId(id).requirements.flatMap((requirement) => requirement.anyOf);
  const hasAll = (id, expected) => {
    const ids = new Set(requirementIds(id));
    for (const ingredientId of expected) assert.equal(ids.has(ingredientId), true, `${id} must require ${ingredientId}`);
  };

  hasAll('beijing-sauce-pork-strips', ['whole-pork-tenderloin']);
  assert.equal(requirementIds('beijing-sauce-pork-strips').includes('button-cremini-mushrooms'), false);
  assert.deepEqual(byId('beijing-sauce-pork-strips').finishOptions.map((finish) => finish.id), ['beijing-sauce', 'ginger']);
  hasAll('pressed-tofu-pork-strips', ['whole-pork-tenderloin', 'pressed-tofu']);
  hasAll('yellow-chives-pressed-tofu-pork-strips', ['whole-pork-tenderloin', 'pressed-tofu', 'yellow-chives']);
  hasAll('guo-ta-pork-tenderloin', ['whole-pork-tenderloin', 'eggs']);
  const guoTaEggLines = byId('guo-ta-pork-tenderloin').cookIngredientLines.filter((item) => item.includes('鸡蛋'));
  assert.deepEqual(guoTaEggLines, ['鸡蛋：2个，用于蛋衣']);
  assert.equal(guoTaEggLines.some((item) => item.includes('腌肉')), false);
  hasAll('jiang-ding-ground-pork-pressed-tofu', ['ground-pork', 'pressed-tofu']);
  hasAll('vietnamese-thit-kho-eggs', ['pork-shoulder-chunks', 'eggs']);
  hasAll('squid-chinese-greens-stir-fry', ['squid', 'chinese-greens']);
  hasAll('ginger-scallion-squid', ['squid']);
  hasAll('squid-bell-pepper-onion-stir-fry', ['squid', 'bell-pepper', 'onion']);

  const soupAddons = kb.optionalGroups.find((group) => group.id === 'soup-addons');
  assert.equal(soupAddons.ingredients.some((entry) => entry.ingredientId === 'potato' && entry.contribution.staple === 1), true);
  assert.equal(requirementIds('chicken-broccoli-stir-fry').includes('garlic-chives'), true);
  assert.deepEqual(byId('tomato-scrambled-eggs').servingOptions, []);
  assert.equal(byId('ground-pork-chinese-greens-stir-fry').finishOptions.some((finish) => finish.id === 'jiang-ding'), false);
  assert.equal(byId('tomato-scrambled-eggs').steps.some((step) => step.includes('面条')), false);
  assert.equal(byId('tomato-egg-noodles').requirements.some((item) => item.role === 'integral-staple' && item.anyOf.includes('noodles')), true);
  assert.equal(byId('tomato-egg-noodles').steps.some((step) => step.includes('浇在面上')), true);
  assert.equal(byId('red-braised-beef-noodle-soup').requirements.some((item) => item.role === 'integral-staple' && item.anyOf.includes('noodles')), true);
  assert.equal(byId('red-braised-beef-noodle-soup').steps.some((step) => step.includes('卤汁兑')), true);
  assert.equal(byId('gyudon').requirements.some((item) => item.role === 'integral-staple' && item.anyOf.includes('rice')), true);
  assert.deepEqual(byId('gyudon').servingOptions, []);
  assert.deepEqual(byId('gyudon').finishOptions, []);
  assert.equal(byId('sukiyaki-don').requirements.some((item) => item.role === 'integral-staple' && item.anyOf.includes('rice')), true);
  assert.equal(byId('sukiyaki-don').cookIngredientLines.some((item) => item.includes('寿喜烧汁')), true);
  assert.equal(byId('niku-udon').requirements.some((item) => item.role === 'integral-staple' && item.anyOf.includes('noodles')), true);
  assert.equal(byId('niku-udon').cookIngredientLines.some((item) => item.includes('乌冬汤')), true);
  assert.equal(byId('niku-udon').cookIngredientLines.some((item) => item.includes('牛肉甜咸汁')), true);
  assert.equal(byId('niku-udon').steps.some((step) => step.includes('分在面上')), true);
  assert.equal(kb.recipes.some((item) => item.finishOptions.some((finish) => ['gyudon', 'sukiyaki-don', 'niku-udon'].includes(finish.id))), false);
  assert.deepEqual(byId('mushroom-pork-slices-stir-fry').finishOptions.map((finish) => finish.id), ['light-sauce']);
  assert.equal(byId('squid-chinese-greens-stir-fry').primaryRole, 'mixed');
  assert.deepEqual(byId('squid-chinese-greens-stir-fry').contribution, { protein: 1, vegetable: 1, staple: 0 });
  assert.equal(byId('squid-chinese-greens-stir-fry').finishOptions.length, 0);
});

test('ingredient-dependent child coverage follows the bound Ingredient and keeps unknown false', () => {
  const item = recipe('dependent', { protein: 0, vegetable: 1, staple: 0 }, { protein: false, vegetable: 'ingredient-dependent' }, [{ anyOf: ['known', 'unknown'], role: 'vegetable' }]);
  const ingredients = [{ id: 'known', childCoverage: { vegetable: true } }, { id: 'unknown', childCoverage: { vegetable: 'unknown' } }];
  assert.deepEqual(resolveRecipeChildCoverage(item, ['known'], ingredients), { protein: false, vegetable: true });
  assert.deepEqual(resolveRecipeChildCoverage(item, ['unknown'], ingredients), { protein: false, vegetable: false });
  assert.deepEqual(resolveRecipeChildCoverage(item, ['missing'], ingredients), { protein: false, vegetable: false });
});

test('three flexible candidates stay pinned in fixed index order when feasible', async () => {
  const data = await loadMealData();
  const ids = ['protein-vegetable-stir-fry', 'flexible-one-pot-stew', 'simple-stir-fried-leafy-greens'];
  const state = { ...defaultMealState(), availableIngredientIds: ['hot-pot-beef-slices', 'pork-meatballs', 'broccoli', 'fresh-shiitake', 'rice'] };
  const rank = (next) => rankCandidates(data.recipes, next, data.ingredients, {}, [], '2026-12-10', data.optionalGroups).map((item) => item.id);
  assert.deepEqual(rank(state).slice(0, 3), ids);
  assert.deepEqual(rank({ ...state, availableIngredientIds: ['broccoli', 'fresh-shiitake'] }).slice(0, 2), ids.slice(1));
  assert.deepEqual(rank({ ...state, availableIngredientIds: ['hot-pot-beef-slices'] }).slice(0, 1), [ids[1]]);
  assert.equal(rank({ ...state, availableIngredientIds: [] }).some((id) => ids.includes(id)), false);
  const stir = data.recipes.find((item) => item.id === ids[0]);
  const stew = data.recipes.find((item) => item.id === ids[1]);
  const proteinGroup = data.optionalGroups.find((item) => item.id === 'flexible-proteins');
  const nonproteinGroup = data.optionalGroups.find((item) => item.id === 'flexible-nonproteins');
  assert.equal(stir.requirements.length, 1);
  assert.ok(stir.requirements[0].anyOf.includes('hot-pot-beef-slices'));
  assert.deepEqual(stir.optionalGroupIds, [nonproteinGroup.id]);
  assert.equal(stew.requirements.length, 0);
  assert.deepEqual(stew.optionalGroupIds, [proteinGroup.id, nonproteinGroup.id]);
  assert.ok(nonproteinGroup.ingredients.some((entry) => entry.ingredientId === 'fresh-shiitake'));
  assert.ok(nonproteinGroup.ingredients.every((entry) => !stir.requirements[0].anyOf.includes(entry.ingredientId)));
  const selectedAddons = ['broccoli', 'fresh-shiitake'].map((ingredientId) => ({ mainRecipeId: stir.id, addonType: nonproteinGroup.id, ingredientId }));
  assert.deepEqual(aggregateMeal([stir], { selectedAddons, optionalGroups: data.optionalGroups, ingredients: data.ingredients }), { protein: 1, vegetable: 2, staple: 0, childProtein: false, childVegetable: false });
});

test('selected hard/one_of counted bindings deduct 1 unit from candidate availability and release on unselect', () => {
  const tofuA = recipe('r1', { protein: 1, vegetable: 0, staple: 0 }, { protein: false, vegetable: false }, [{ anyOf: ['tofu'], role: 'main-protein' }]);
  const tofuB = { ...recipe('r2', { protein: 1, vegetable: 0, staple: 0 }, { protein: false, vegetable: false }, [{ anyOf: ['tofu'], role: 'main-protein' }]), fitScore: 5 };
  const chicken = { ...recipe('r3', { protein: 1, vegetable: 0, staple: 0 }, { protein: false, vegetable: false }, [{ anyOf: ['chicken'], role: 'main-protein' }]), fitScore: 1 };
  const ingredients = [
    { id: 'tofu', inventoryTracking: 'counted' },
    { id: 'chicken', inventoryTracking: 'counted' },
  ];
  const base = {
    ...defaultMealState(),
    proteinTarget: 3,
    stapleRequired: false,
    childMode: false,
    availableIngredientIds: ['tofu', 'chicken'],
    availableIngredientQuantities: { tofu: 1, chicken: 1 },
  };
  const selectedOne = { ...base, selectedRecipeIds: ['r1'], recipeIngredientBindings: { r1: ['tofu'] } };
  assert.deepEqual(rankCandidates([tofuA, tofuB, chicken], selectedOne, ingredients).map((item) => item.id), ['r3']);

  // Unselecting immediately releases tofu occupancy.
  assert.deepEqual(rankCandidates([tofuA, tofuB, chicken], base, ingredients).map((item) => item.id), ['r2', 'r1', 'r3']);

  // With 2 units snapshotted, the second tofu dish remains available but still demotes behind non-reusing dishes.
  const twoUnits = { ...selectedOne, availableIngredientQuantities: { tofu: 2, chicken: 1 } };
  assert.deepEqual(rankCandidates([tofuA, tofuB, chicken], twoUnits, ingredients).map((item) => item.id), ['r3', 'r2']);
});

test('occupied counted ingredient causes one_of candidates to rebind to another remaining option', () => {
  const tofuOnly = recipe('r1', { protein: 1, vegetable: 0, staple: 0 }, { protein: false, vegetable: false }, [{ anyOf: ['tofu'], role: 'main-protein' }]);
  const oneOf = recipe('r2', { protein: 1, vegetable: 0, staple: 0 }, { protein: false, vegetable: false }, [{ anyOf: ['tofu', 'chicken'], role: 'main-protein' }]);
  const ingredients = [
    { id: 'tofu', inventoryTracking: 'counted' },
    { id: 'chicken', inventoryTracking: 'counted' },
  ];
  const state = {
    ...defaultMealState(),
    proteinTarget: 2,
    stapleRequired: false,
    childMode: false,
    availableIngredientIds: ['tofu', 'chicken'],
    availableIngredientQuantities: { tofu: 1, chicken: 1 },
    selectedRecipeIds: ['r1'],
    recipeIngredientBindings: { r1: ['tofu'] },
  };
  const draftBindings = { r2: ['tofu'] };
  const ranked = rankCandidates([tofuOnly, oneOf], state, ingredients, draftBindings);
  assert.deepEqual(ranked.map((item) => item.id), ['r2']);
  assert.deepEqual(draftBindings.r2, ['chicken']);
});

test('presence-only bindings and selected optional add-ons do not deduct candidate availability', () => {
  const pantryA = recipe('r1', { protein: 1, vegetable: 0, staple: 0 }, { protein: false, vegetable: false }, [{ anyOf: ['eggs'], role: 'main-protein' }]);
  const pantryB = recipe('r2', { protein: 1, vegetable: 0, staple: 0 }, { protein: false, vegetable: false }, [{ anyOf: ['eggs'], role: 'main-protein' }]);
  const tofuDish = recipe('r3', { protein: 1, vegetable: 0, staple: 0 }, { protein: false, vegetable: false }, [{ anyOf: ['tofu'], role: 'main-protein' }]);
  const groups = [{ id: 'mix', labelZh: '加料', ingredients: [{ ingredientId: 'tofu', contribution: { protein: 0.5, vegetable: 0, staple: 0 }, checkoutUnits: 1 }] }];
  const ingredients = [
    { id: 'eggs', inventoryTracking: 'presence-only' },
    { id: 'tofu', inventoryTracking: 'counted' },
  ];
  const state = {
    ...defaultMealState(),
    proteinTarget: 3,
    stapleRequired: false,
    childMode: false,
    availableIngredientIds: ['eggs', 'tofu'],
    availableIngredientQuantities: { tofu: 1 },
    selectedRecipeIds: ['r1'],
    recipeIngredientBindings: { r1: ['eggs'] },
    selectedAddons: [{ mainRecipeId: 'r1', addonType: 'mix', ingredientId: 'tofu' }],
  };
  assert.deepEqual(
    rankCandidates([{ ...pantryA, optionalGroupIds: ['mix'] }, pantryB, tofuDish], state, ingredients, {}, [], '2026-12-10', groups).map((item) => item.id),
    ['r3', 'r2'],
  );
});
