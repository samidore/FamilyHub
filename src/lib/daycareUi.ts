/** Enhances server-rendered public cards with URL filters and up to three comparisons.
 * Reads: daycare card DOM; writes: filter visibility, comparison DOM and public URL state. */
import { bindListState, restoreListState, writeListState } from './listState';
import { matchesDaycare } from './daycareFiltering.mjs';
import { comparisonLabels } from '../modules/daycare/presentation';
const cards = [...document.querySelectorAll<HTMLElement>('[data-daycare]')];
const input = (id: string) => document.querySelector<HTMLInputElement>(id)!;
const select = (id: string) => document.querySelector<HTMLSelectElement>(id)!;
const controls = {
  q: input('#daycare-search'), half: select('#daycare-half'), camera: select('#daycare-camera'),
  age: select('#daycare-age'), town: select('#daycare-town'), focus: select('#daycare-focus'),
  compare: input('#daycare-selected'),
};
const count = document.querySelector<HTMLElement>('#daycare-count')!;
const empty = document.querySelector<HTMLElement>('#daycare-empty')!;
const comparison = document.querySelector<HTMLElement>('#daycare-comparison')!;
const content = document.querySelector<HTMLElement>('#daycare-comparison-content')!;
const status = document.querySelector<HTMLElement>('#daycare-selection-status')!;
const clearComparison = document.querySelector<HTMLButtonElement>('#daycare-clear-comparison')!;
const openComparison = document.querySelector<HTMLAnchorElement>('#daycare-open-comparison')!;
const selected = () => [...new Set(controls.compare.value.split(','))]
  .filter((id) => cards.some((card) => card.dataset.id === id)).slice(0, 3);
function renderFilters() {
  const filters = Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.value]));
  let visible = 0;
  for (const card of cards) {
    const d = card.dataset;
    card.hidden = !matchesDaycare({
      search: d.search!, town: d.town!, half: d.half!, camera: d.camera!, focus: d.focus!,
      minAge: d.minAge === '' ? null : Number(d.minAge), maxAge: d.maxAge === '' ? null : Number(d.maxAge),
    }, filters);
    if (!card.hidden) visible++;
  }
  count.textContent = `显示 ${visible} / ${cards.length} 家 · 名称顺序`;
  empty.hidden = visible > 0;
}
function createComparisonRow(key: string, label: string, ids: string[]) {
  const row = document.createElement('section');
  row.className = 'daycare-comparison-row';
  const title = document.createElement('h3');
  title.textContent = label;
  row.append(title);
  const cells = document.createElement('div');
  cells.className = 'daycare-comparison-cells';
  cells.style.setProperty('--compare-count', String(ids.length));
  for (const id of ids) {
    const card = cards.find((item) => item.dataset.id === id)!;
    const cell = document.createElement('div');
    cell.className = 'daycare-comparison-cell';
    const name = document.createElement('strong');
    name.textContent = card.dataset.name!;
    cell.append(name);
    const field = card.querySelector<HTMLElement>(`[data-comparison-field="${key}"]`)!;
    const copy = field.cloneNode(true) as HTMLElement;
    copy.removeAttribute('data-comparison-field');
    cell.append(copy);
    cells.append(cell);
  }
  row.append(cells);
  return row;
}
function renderComparison(message?: string) {
  const ids = selected();
  controls.compare.value = ids.join(',');
  for (const card of cards) {
    const button = card.querySelector<HTMLButtonElement>('[data-compare-toggle]')!;
    const active = ids.includes(card.dataset.id!);
    button.hidden = false;
    button.setAttribute('aria-pressed', String(active));
    button.setAttribute('aria-label', `${active ? '从对比移除' : '将'} ${card.dataset.name}${active ? '' : ' 加入对比'}`);
    button.textContent = active ? '已加入对比 · 移除' : '加入对比';
  }
  comparison.hidden = ids.length === 0;
  clearComparison.hidden = ids.length === 0;
  openComparison.hidden = ids.length === 0;
  status.textContent = message ?? (ids.length
    ? `已选 ${ids.length} / 3 家：${ids.map((id) => cards.find((card) => card.dataset.id === id)!.dataset.name).join('、')}`
    : '选择最多 3 家，逐项对比。');
  openComparison.textContent = `查看 ${ids.length} 家对比 ↓`;
  content.replaceChildren(...(ids.length ? Object.entries(comparisonLabels).map(([key, label]) =>
    createComparisonRow(key, label, ids)) : []));
}
function clearFilters() {
  for (const [key, control] of Object.entries(controls)) if (key !== 'compare') control.value = '';
  writeListState(controls);
  renderFilters();
}
restoreListState(controls);
renderComparison();
renderFilters();
document.querySelector<HTMLElement>('#daycare-compare-toolbar')!.hidden = false;
if ([controls.half, controls.camera, controls.age, controls.town, controls.focus].some((control) => control.value))
  document.querySelector<HTMLDetailsElement>('.filter-disclosure')!.open = true;
bindListState(controls, renderFilters);
for (const id of ['#daycare-clear', '#daycare-empty-clear'])
  document.querySelector(id)!.addEventListener('click', clearFilters);
for (const card of cards) card.querySelector('[data-compare-toggle]')!.addEventListener('click', () => {
  const ids = selected();
  const id = card.dataset.id!;
  if (!ids.includes(id) && ids.length === 3) {
    renderComparison('已选满 3 家。请先移除一家，再加入新的学校。');
    return;
  }
  controls.compare.value = (ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]).join(',');
  renderComparison();
  writeListState(controls);
});
clearComparison.addEventListener('click', () => {
  controls.compare.value = '';
  renderComparison();
  writeListState(controls);
});
