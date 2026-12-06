/** Verifies the FamilyHub CLI against synthetic data in the RTDB emulator. */
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getDatabase } from 'firebase-admin/database';
import { createCurrentMealFromInventory, normalizeHouseholdState } from '../src/lib/household.ts';
import { applyInventoryImport, parseInventoryImport } from '../src/lib/inventoryImport.ts';
import { defaultNotebookState } from '../src/lib/notebookDomain.ts';
import { addNotebookCalendarDays } from '../src/lib/notebookRecurrence.ts';
import { loadMealData } from '../scripts/load-meal-data.mjs';

const exec = promisify(execFile);
const cli = path.resolve('scripts/familyhub.mjs');
const actorEmail = 'tester@example.com';
const displayName = '合成测试成员';
const mealQuietMs = 700;

async function setup(t) {
  const cwd = await mkdtemp(path.resolve('.familyhub-cli-test-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const project = process.env.GCLOUD_PROJECT ?? 'family-hub-rules';
  const databaseURL = `https://${project}.firebaseio.com`;
  const householdId = 'cli-test';
  await mkdir(path.join(cwd, 'FamilyHub'));
  await writeFile(path.join(cwd, 'FamilyHub', 'config.json'), JSON.stringify({ databaseURL, householdId, actorEmail }));
  const app = initializeApp({ databaseURL });
  const home = getDatabase(app).ref(`households/${householdId}`);
  t.after(async () => {
    try { await home.remove(); }
    finally { await deleteApp(app); }
  });
  const stock = home.child('state');
  const notebook = home.child('notebook');
  const sampleNotebook = defaultNotebookState();
  sampleNotebook.boards.todo = { id: 'todo', title: 'Todo', kind: 'task', visible: true, collapsed: false, order: 0, createdAt: 1, updatedAt: 1 };
  await home.set({ members: { sample: { email: actorEmail, displayName } }, notebook: sampleNotebook });
  const env = { ...process.env, LOCALAPPDATA: cwd, FAMILYHUB_MEAL_QUIET_MS: String(mealQuietMs) };
  const run = async (...args) => {
    const { stdout, stderr } = await exec(process.execPath, [cli, ...args], { cwd, env, timeout: 15000 });
    assert.equal(stderr, '');
    return JSON.parse(stdout);
  };
  const put = (file, value) => writeFile(path.join(cwd, file), JSON.stringify(value));
  return { cwd, env, stock, notebook, run, put };
}

async function checkStock({ stock, run, put }, { ingredients }) {
  const fifo = ingredients.find((ingredient) => ingredient.visible && ingredient.inventoryFreshness === 'fifo');
  const today = '2026-08-31';
  const before = normalizeHouseholdState({ inventory: { [fifo.id]: 1 }, inventoryBatches: { [fifo.id]: { [today]: 1 } } }, ingredients);
  await stock.set(before);
  const beforeRaw = (await stock.once('value')).val();
  const payload = {
    schema: 'meal-builder-inventory-import', version: 1, stocked_on: today,
    items: [{ ingredient_id: fifo.id, quantity: 2, storage: 'inventory' }], unmatched: ['识别不到的食材'],
  };
  await put('stock.json', payload);
  const preview = await run('stock-import', 'stock.json', '--dry-run');
  assert.deepEqual(preview.items, [{ name: fifo.nameZh, quantity: 2, storage: 'inventory' }]);
  assert.deepEqual(preview.unmatched.map(({ label }) => label), payload.unmatched);
  assert.deepEqual((await stock.once('value')).val(), beforeRaw);
  const { draft } = parseInventoryImport(JSON.stringify(payload), ingredients);
  const expected = applyInventoryImport(before, draft, ingredients);
  assert.equal((await run('stock-import', 'stock.json')).imported, 1);
  const read = async () => normalizeHouseholdState((await stock.once('value')).val(), ingredients);
  assert.deepEqual(await read(), expected);
  await assert.rejects(run('stock-import', 'stock.json'), { code: 1, stdout: '', stderr: /此文件已入库/ });
  assert.deepEqual(await read(), expected);
  await run('stock-import', 'stock.json', '--again');
  assert.deepEqual(await read(), applyInventoryImport(expected, draft, ingredients));
}

async function checkNotebook({ notebook, run, put }) {
  const read = async () => (await notebook.once('value')).val();
  const before = await read();
  const intervalDays = 3;
  await put('new.json', { patchVersion: 1, items: [{
    title: '合成循环事项', details: '', priority: 'urgent', boardIds: ['todo'], dueDate: '2026-08-31',
    recurrence: { kind: 'afterCompletion', intervalDays },
  }, { title: '合成单次事项', details: '', priority: 'normal', boardIds: ['todo'] }] });
  assert.equal((await run('notebook-patch', 'new.json', '--dry-run')).itemCount, 2);
  assert.deepEqual(await read(), before);
  const { itemIds: [itemId, oneOffId] } = await run('notebook-patch', 'new.json');
  const created = await read();
  assert.equal(created.items[itemId].authorName, displayName);

  await put('update.json', { patchVersion: 1, itemUpdates: [{ itemId, details: '新元数据' }] });
  assert.equal((await run('notebook-patch', 'update.json', '--dry-run')).updateCount, 1);
  assert.deepEqual(await read(), created);
  await run('notebook-patch', 'update.json');
  const updated = await read();
  assert.equal(updated.items[itemId].details, '新元数据');
  assert.equal(updated.items[itemId].authorName, displayName);

  assert.equal((await run('notebook-done', itemId, '--dry-run')).status, 'active');
  assert.deepEqual(await read(), updated);
  const done = await run('notebook-done', itemId);
  const next = await read();
  const [event] = Object.values(next.completionEvents);
  const completed = new Date(event.completedAt);
  const date = `${completed.getFullYear()}-${String(completed.getMonth() + 1).padStart(2, '0')}-${String(completed.getDate()).padStart(2, '0')}`;
  assert.equal(event.completedByName, displayName);
  assert.equal(next.items[itemId].dueDate, addNotebookCalendarDays(date, intervalDays));
  assert.equal(done.nextDueDate, next.items[itemId].dueDate);

  assert.equal((await run('notebook-done', oneOffId)).status, 'completed');
  assert.equal((await read()).items[oneOffId].completedByName, displayName);
}

async function seedSummaryBoards(ref) {
  const notebook = defaultNotebookState();
  const now = Date.now();
  const date = new Date(now);
  const createdAt = new Date(date.getFullYear(), date.getMonth(), date.getDate() - 7, 12).getTime();
  const board = (id, order, options = {}) => ({
    id, title: id, order, kind: 'task', visible: true, collapsed: false, createdAt, updatedAt: createdAt, ...options,
  });
  notebook.boards = {
    second: board('second', 4, { showQueueAge: false, collapsed: true }),
    hidden: board('hidden', 1, { visible: false }),
    empty: board('empty', 5),
    media: board('media', 3, { kind: 'media' }),
    first: board('first', 0, { showQueueAge: true }),
  };
  notebook.settings.recurringBoardOrder = 2;
  notebook.settings.viewFilter = 'completed';
  const item = (id, options = {}) => ({
    id, title: id, details: 'fixture', priority: 'normal', status: 'active', createdAt, updatedAt: createdAt, ...options,
  });
  const today = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const recurrence = { kind: 'afterCompletion', intervalDays: 3 };
  notebook.items = {
    urgent: item('urgent', { priority: 'urgent', dueDate: addNotebookCalendarDays(today, 30), dueTime: '09:00' }),
    high: item('high', { priority: 'high' }),
    shared: item('shared'),
    earlier: item('earlier'),
    low: item('low', { priority: 'low' }),
    completed: item('completed', { status: 'completed', completedAt: now }),
    hiddenOnly: item('hiddenOnly'),
    mediaOnly: item('mediaOnly'),
    later: item('later', { recurrence, dueDate: addNotebookCalendarDays(today, 3) }),
    sooner: item('sooner', { recurrence, dueDate: addNotebookCalendarDays(today, 2) }),
    overdue: item('overdue', { recurrence, dueDate: addNotebookCalendarDays(today, -1) }),
    undated: item('undated', { recurrence: { unit: 'day', interval: 3 } }),
  };
  notebook.memberships = {
    first: { shared: { order: 5 }, earlier: { order: 4 }, high: { order: 7 }, low: { order: 0 }, urgent: { order: 8 }, completed: { order: 2 }, sooner: { order: 3 } },
    second: { shared: { order: 0 } },
    hidden: { hiddenOnly: { order: 0 } },
    media: { mediaOnly: { order: 0 } },
  };
  await ref.set(notebook);
  return today;
}

async function checkWatch(t, { cwd, env, stock, notebook, run }, { ingredients, recipes }) {
  const meal = createCurrentMealFromInventory({}, { mealId: 'sample-meal' }, ingredients);
  const state = normalizeHouseholdState({ currentMeal: { ...meal, selectedRecipeIds: [recipes[0].id] } }, ingredients);
  await stock.set(state);
  const today = await seedSummaryBoards(notebook);
  const before = (await stock.once('value')).val();
  const summary = await run('today');
  assert.deepEqual(Object.keys(summary).sort(), ['activeCount', 'boards', 'checkoutDue', 'expiring', 'generatedAt', 'highStock', 'meal', 'queuedMeals', 'thawing', 'upcoming', 'urgent']);
  assert.deepEqual(Object.keys(summary.urgent[0]).sort(), ['dueDate', 'dueTime', 'id', 'priority', 'title']);
  assert.deepEqual(summary.boards.map(({ title, kind, total, items }) => [title, kind, total, items.map(({ id }) => id)]), [
    ['first', 'task', 5, ['urgent', 'high', 'earlier', 'shared', 'low']],
    ['反复干', 'recurring', 4, ['overdue', 'sooner', 'later', 'undated']],
    ['second', 'task', 1, ['shared']],
    ['empty', 'task', 0, []],
  ]);
  const [first, recurring, second] = summary.boards;
  assert.deepEqual(first.items[0], { ...summary.urgent.find(({ id }) => id === 'urgent'), ageDays: 7 });
  assert.ok(first.items.every(({ ageDays }) => ageDays === 7));
  assert.ok([...recurring.items, ...second.items].every((item) => !('ageDays' in item)));
  assert.deepEqual(recurring.items.map(({ remainingDays }) => remainingDays), [-1, 2, 3, undefined]);
  assert.deepEqual(second.items[0], { id: 'shared', title: 'shared', priority: 'normal', dueDate: null, dueTime: null });
  assert.equal(summary.activeCount, 9);
  assert.deepEqual((await stock.once('value')).val(), before);

  const child = spawn(process.execPath, [cli, 'watch'], { cwd, env });
  const lines = createInterface({ input: child.stdout });
  const events = new EventEmitter();
  const output = [];
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  const closed = once(child, 'close');
  t.after(async () => {
    child.kill();
    await closed;
    assert.equal(stderr, '');
  });
  lines.on('line', (line) => {
    const value = JSON.parse(line);
    output.push(value);
    events.emit(value.type, value);
  });
  const [initial] = await once(events, 'summary', { signal: AbortSignal.timeout(12000) });
  assert.deepEqual(initial.meal, summary.meal);
  assert.deepEqual(initial.boards, summary.boards);
  assert.equal(initial.activeCount, summary.activeCount);
  await sleep(mealQuietMs + 100);
  assert.deepEqual(output.map(({ type }) => type), ['summary']);

  const mealEvent = once(events, 'meal', { signal: AbortSignal.timeout(5000) });
  const updated = once(events, 'summary', { signal: AbortSignal.timeout(5000) });
  for (const count of [2, 3, 4]) {
    await stock.child('currentMeal/selectedRecipeIds').set(recipes.slice(0, count).map(({ id }) => id));
  }
  await notebook.child(`items/${initial.urgent[0].id}/title`).set('监听到的新标题');
  await notebook.child('items/sooner/dueDate').set(today);
  const [event] = await mealEvent;
  assert.equal(event.key, `meal:sample-meal:${event.signature.slice(0, 8)}`);
  assert.match(event.body, /共 4 道/);
  const [change] = await updated;
  assert.equal(change.meal.dishes.length, 4);
  assert.equal(change.urgent[0].title, '监听到的新标题');
  assert.equal(change.boards[1].items[1].remainingDays, 0);
  assert.equal(change.activeCount, summary.activeCount);
  assert.deepEqual(output.map(({ type }) => type), ['summary', 'meal', 'summary']);
}

test('FamilyHub CLI with RTDB emulator', { skip: !process.env.FIREBASE_DATABASE_EMULATOR_HOST, timeout: 90000 }, async (t) => {
  const fixture = await setup(t);
  const catalog = await loadMealData();
  await t.test('stock dry-run, FIFO parity, duplicate refusal and --again', () => checkStock(fixture, catalog));
  await t.test('notebook dry-runs, patch authorship, metadata and completion', () => checkNotebook(fixture));
  await t.test('today and debounced watch over both nodes', (child) => checkWatch(child, fixture, catalog));
});
