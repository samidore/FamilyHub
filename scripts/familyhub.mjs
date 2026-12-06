#!/usr/bin/env node
/** Reads and updates the private FamilyHub RTDB from a local command line.
 * Reads: %LOCALAPPDATA%/FamilyHub/config.json and input files (JSON)
 * Writes: households/{id}/state and notebook (RTDB), %LOCALAPPDATA%/FamilyHub/applied.jsonl (JSONL) */
import { createHash, randomUUID } from 'node:crypto';
import { open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { cert, deleteApp, initializeApp } from 'firebase-admin/app';
import { getDatabase } from 'firebase-admin/database';
import { householdTransactionStep, normalizePersistedState, notebookTransactionStep } from '../src/lib/householdTransaction.ts';
import { applyInventoryImport, parseInventoryImport } from '../src/lib/inventoryImport.ts';
import {
  completeRecurringNotebookItem, notebookItemsForSection, notebookRecurringActiveItems,
  notebookRecurringRemainingDays, orderedNotebookBoardLayout, setNotebookItemStatus,
} from '../src/lib/notebookActions.ts';
import { NOTEBOOK_PRIORITIES, normalizeMemberDisplayName, normalizeNotebookState } from '../src/lib/notebookDomain.ts';
import { notebookLocalDateKey } from '../src/lib/notebookDueSoon.ts';
import { applyNotebookItemUpdatePatch, createNotebookItemUpdatePreview, validateNotebookItemUpdatePatch } from '../src/lib/notebookItemUpdatePatch.ts';
import { applyNotebookPatch, createNotebookPatchPreview, prepareNotebookPatchItemIds, validateNotebookPatch } from '../src/lib/notebookPatch.ts';
import { notebookBoardShowsQueueAge, notebookQueueAgeDays } from '../src/lib/notebookQueueAge.ts';
import { buildTodaySummary } from '../src/lib/todayDomain.ts';
import { loadMealData } from './load-meal-data.mjs';

const SUMMARY_QUIET_MS = 1000;
const MEAL_QUIET_MS = 3 * 60 * 1000;
const emit = (value) => console.log(JSON.stringify(value));
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

function parseCommand([command, ...args]) {
  const usage = '用法：familyhub today | watch | stock-import <file> [--dry-run] [--again] | notebook-patch <file> [--dry-run] | notebook-done <itemId> [--dry-run]';
  if ((command === 'today' || command === 'watch') && !args.length) return { command };
  const [target, ...flags] = args;
  const allowed = command === 'stock-import' ? ['--dry-run', '--again'] : ['--dry-run'];
  if (!['stock-import', 'notebook-patch', 'notebook-done'].includes(command) ||
      !target || target.startsWith('--') || flags.some((flag) => !allowed.includes(flag)) ||
      new Set(flags).size !== flags.length) throw new Error(usage);
  return { command, target, dryRun: flags.includes('--dry-run'), again: flags.includes('--again') };
}

async function readJson(file, error) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch { throw new Error(error); }
}

async function readConfig() {
  if (!process.env.LOCALAPPDATA) throw new Error('未设置 LOCALAPPDATA。');
  const directory = path.join(process.env.LOCALAPPDATA, 'FamilyHub');
  const config = await readJson(path.join(directory, 'config.json'), '无法读取 FamilyHub 本机配置 config.json。');
  const { databaseURL, householdId, actorEmail, credentials } = config ?? {};
  if (typeof databaseURL !== 'string' || URL.parse(databaseURL)?.protocol !== 'https:' ||
      typeof householdId !== 'string' || !householdId.trim() || /[.#$\[\]/\u0000-\u001f\u007f]/.test(householdId) ||
      typeof actorEmail !== 'string' || !actorEmail.trim()) throw new Error('FamilyHub 本机配置无效。');
  const options = { databaseURL };
  if (!process.env.FIREBASE_DATABASE_EMULATOR_HOST) {
    if (typeof credentials !== 'string' || !credentials.trim()) throw new Error('未配置 FamilyHub 服务账号文件。');
    const account = await readJson(path.resolve(directory, credentials), '无法读取 FamilyHub 服务账号文件。');
    try { options.credential = cert(account); }
    catch { throw new Error('FamilyHub 服务账号文件无效。'); }
  }
  return { directory, options, householdId, actorEmail };
}

async function readValue(ref) {
  try { return (await ref.once('value')).val(); }
  catch { throw new Error('无法读取 FamilyHub 数据。'); }
}

async function transact(ref, step) {
  // RTDB can call the update function with null until this client has loaded the node.
  let unsubscribe, stepError, result;
  try {
    await new Promise((resolve, reject) => {
      const listener = ref.on('value', resolve, reject);
      unsubscribe = () => ref.off('value', listener);
    });
    result = await ref.transaction((value) => {
      try { return step(value); }
      catch (error) { stepError = error; return undefined; }
    }, undefined, false);
  } catch {
    throw new Error('无法提交 FamilyHub 事务。');
  } finally {
    unsubscribe?.();
  }
  if (result.committed) return;
  if (stepError) throw stepError;
  throw new Error('FamilyHub 事务未提交。');
}

const summaryTask = ({ id, title, dueDate, dueTime, priority }) => ({
  id, title, dueDate: dueDate ?? null, dueTime: dueTime ?? null, priority,
});

function summarizeNotebookBoards(notebook, now) {
  const today = notebookLocalDateKey(now);
  const boardSummary = (id, title, kind, items) => ({ id, title, kind, total: items.length, items });
  const boards = [];
  for (const entry of orderedNotebookBoardLayout(notebook, true)) {
    if (entry.kind === 'recurring') {
      const items = notebookRecurringActiveItems(notebook, today).map((item) => {
        const remainingDays = notebookRecurringRemainingDays(item, today);
        return { ...summaryTask(item), remainingDays: remainingDays ?? undefined };
      });
      boards.push(boardSummary(entry.id, '反复干', 'recurring', items));
      continue;
    }
    const { board } = entry;
    if (board.kind === 'media') continue;
    const showQueueAge = notebookBoardShowsQueueAge(board);
    const items = NOTEBOOK_PRIORITIES.flatMap((priority) => notebookItemsForSection(notebook, board.id, priority, 'active'))
      .map((item) => ({ ...summaryTask(item), ageDays: showQueueAge ? notebookQueueAgeDays(notebook, item, now) ?? undefined : undefined }));
    boards.push(boardSummary(board.id, board.title, 'task', items));
  }
  const activeCount = new Set(boards.flatMap(({ items }) => items.map(({ id }) => id))).size;
  return { activeCount, boards };
}

function summarize(state, notebook, catalog) {
  const generatedAt = Date.now();
  const summary = buildTodaySummary(state, notebook, catalog, generatedAt);
  return {
    generatedAt,
    ...summary,
    checkoutDue: summary.queuedMeals > 0 || summary.meal?.status === 'cooking',
    urgent: summary.urgent.map(summaryTask),
    upcoming: summary.upcoming.map(summaryTask),
    ...summarizeNotebookBoards(notebook, generatedAt),
  };
}

function watch(stateRef, notebookRef, catalog, mealQuietMs = MEAL_QUIET_MS) {
  return new Promise((resolve, reject) => {
    let state, notebook, summaryTimer, mealTimer, observedSignature, lastEmittedSignature;
    let ready = false;
    const summary = () => emit({ type: 'summary', ...summarize(state, notebook, catalog) });
    const scheduleMeal = () => {
      clearTimeout(mealTimer);
      const signature = observedSignature;
      if (!ready || !signature || signature === lastEmittedSignature) return;
      mealTimer = setTimeout(() => {
        const { dishes } = buildTodaySummary(state, notebook, catalog).meal;
        if (!dishes.length) return;
        lastEmittedSignature = signature;
        emit({
          type: 'meal', signature, title: '今晚菜单',
          key: `meal:${state.currentMeal.mealId}:${signature.slice(0, 8)}`,
          body: `${dishes.join(' · ')}（共 ${dishes.length} 道）`,
        });
      }, mealQuietMs);
    };
    const scheduleSummary = () => {
      if (!state || !notebook) return;
      if (!ready) {
        ready = true;
        summary();
        scheduleMeal();
        return;
      }
      clearTimeout(summaryTimer);
      summaryTimer = setTimeout(summary, SUMMARY_QUIET_MS);
    };
    const onState = (snapshot) => {
      const initial = !state;
      state = normalizePersistedState(snapshot.val(), catalog.ingredients);
      const meal = state.currentMeal;
      const signature = meal?.selectedRecipeIds.length
        ? sha256(JSON.stringify([meal.mealId, meal.selectedRecipeIds]))
        : null;
      if (initial) lastEmittedSignature = signature;
      if (signature !== observedSignature) {
        observedSignature = signature;
        scheduleMeal();
      }
      scheduleSummary();
    };
    const onNotebook = (snapshot) => {
      notebook = normalizeNotebookState(snapshot.val());
      scheduleSummary();
    };
    const stop = () => {
      clearTimeout(summaryTimer);
      clearTimeout(mealTimer);
      stateRef.off('value', onState);
      notebookRef.off('value', onNotebook);
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      resolve();
    };
    const onError = () => { reject(new Error('FamilyHub 实时订阅中断。')); stop(); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    stateRef.on('value', onState, onError);
    notebookRef.on('value', onNotebook, onError);
  });
}

async function inputFile(file) {
  try { return await readFile(file); }
  catch { throw new Error('无法读取输入文件。'); }
}

async function stockImport(stateRef, directory, ingredients, { target, dryRun, again }) {
  const bytes = await inputFile(target);
  const parsed = parseInventoryImport(bytes.toString('utf8'), ingredients);
  if (!parsed.ok) throw new Error(parsed.error);
  const { stockedOn, items, unmatched } = parsed.draft;
  if (dryRun) {
    const names = new Map(ingredients.map(({ id, nameZh }) => [id, nameZh]));
    return { stockedOn, items: items.map(({ ingredientId, quantity, storage }) => ({
      name: names.get(ingredientId), quantity, storage,
    })), unmatched };
  }
  if (!items.length) return { imported: 0, unmatched };
  const hash = sha256(bytes);
  const ledger = await open(path.join(directory, 'applied.jsonl'), 'a+').catch(() => {
    throw new Error('无法打开本机入库记录。');
  });
  try {
    const history = await ledger.readFile('utf8');
    const entry = JSON.stringify({ sha256: hash });
    if (!again && history.split(/\r?\n/).includes(entry)) throw new Error('此文件已入库。需要重复入库时使用 --again。');
    const now = Date.now();
    await transact(stateRef, (value) => householdTransactionStep(value, (state) =>
      applyInventoryImport(state, parsed.draft, ingredients, notebookLocalDateKey(now), now), ingredients));
    await ledger.appendFile(`${entry}\n`).catch(() => {
      throw new Error('库存已入库，但本机入库记录写入失败。');
    });
  } finally {
    await ledger.close();
  }
  return { imported: items.length, unmatched };
}

async function notebookDisplayName(membersRef, actorEmail) {
  const members = await readValue(membersRef);
  const match = Object.values(members ?? {}).filter((member) => member?.email === actorEmail);
  const name = normalizeMemberDisplayName(match.length === 1 ? match[0].displayName : null);
  if (!name) throw new Error('actorEmail 必须对应一个已设置显示名的家庭成员。');
  return name;
}

async function notebookPatch(notebookRef, displayName, { target, dryRun }) {
  const value = await readJson(target, '无法读取记事本补丁 JSON。');
  const state = normalizeNotebookState(await readValue(notebookRef));
  const now = Date.now();
  if (value && Object.hasOwn(value, 'itemUpdates')) {
    const parsed = validateNotebookItemUpdatePatch(value, state);
    if (!parsed.ok) throw new Error(parsed.error);
    const { patch } = parsed;
    const preview = { ...createNotebookItemUpdatePreview(patch, state), itemUpdates: patch.itemUpdates };
    if (!dryRun) await transact(notebookRef, (raw) => notebookTransactionStep(raw,
      (current) => applyNotebookItemUpdatePatch(current, patch, now), () => displayName));
    return preview;
  }
  const parsed = validateNotebookPatch(value, state);
  if (!parsed.ok) throw new Error(parsed.error);
  const { patch } = parsed;
  const preview = { ...createNotebookPatchPreview(patch, state), items: patch.items };
  if (dryRun) return preview;
  const itemIds = prepareNotebookPatchItemIds(patch, () => `item-${randomUUID()}`);
  await transact(notebookRef, (raw) => notebookTransactionStep(raw,
    (current) => applyNotebookPatch(current, patch, itemIds, now), () => displayName));
  return { ...preview, itemIds: Object.values(itemIds) };
}

async function notebookDone(notebookRef, displayName, { target: itemId, dryRun }) {
  const now = Date.now();
  const eventId = `completion-${randomUUID()}`;
  let result;
  const complete = (state) => {
    const item = Object.hasOwn(state.items, itemId) ? state.items[itemId] : undefined;
    if (!item || item.status !== 'active') throw new Error('找不到待完成的记事本事项。');
    const next = item.recurrence
      ? completeRecurringNotebookItem(state, itemId, eventId, now, notebookLocalDateKey(now))
      : setNotebookItemStatus(state, itemId, 'completed', now);
    if (next === state) throw new Error('此记事本事项无法完成。');
    result = { itemId, title: item.title, status: next.items[itemId].status,
      ...(item.recurrence ? { nextDueDate: next.items[itemId].dueDate } : {}) };
    return next;
  };
  if (dryRun) complete(normalizeNotebookState(await readValue(notebookRef)));
  else await transact(notebookRef, (raw) => notebookTransactionStep(raw, complete, () => displayName));
  return result;
}

async function run(args) {
  const config = await readConfig();
  const app = initializeApp(config.options);
  try {
    const household = getDatabase(app).ref(`households/${config.householdId}`);
    const state = household.child('state');
    const notebook = household.child('notebook');
    if (args.command === 'notebook-patch' || args.command === 'notebook-done') {
      const name = args.dryRun ? null : await notebookDisplayName(household.child('members'), config.actorEmail);
      return await (args.command === 'notebook-patch' ? notebookPatch : notebookDone)(notebook, name, args);
    }
    const catalog = await loadMealData();
    if (args.command === 'stock-import') return await stockImport(state, config.directory, catalog.ingredients, args);
    if (args.command === 'watch') {
      const delay = process.env.FIREBASE_DATABASE_EMULATOR_HOST && process.env.FAMILYHUB_MEAL_QUIET_MS;
      return await watch(state, notebook, catalog, delay ? Number(delay) : undefined);
    }
    const [stateValue, notebookValue] = await Promise.all([readValue(state), readValue(notebook)]);
    return summarize(normalizePersistedState(stateValue, catalog.ingredients), normalizeNotebookState(notebookValue), catalog);
  } finally {
    await deleteApp(app);
  }
}

try {
  const result = await run(parseCommand(process.argv.slice(2)));
  if (result !== undefined) emit(result);
} catch (error) {
  console.error(`FamilyHub 失败：${String(error.message ?? error).replace(/[\r\n]+/g, ' ')}`);
  process.exitCode = 1;
}
