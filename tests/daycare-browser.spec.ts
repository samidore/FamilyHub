import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { Daycare } from '../src/data/daycareTypes';

const records = JSON.parse(readFileSync(new URL('../src/data/daycare.json', import.meta.url), 'utf8')) as Daycare[];
const alphabetic = [...records].sort((a, b) => a.name.localeCompare(b.name, 'en'));
const cards = (page: Page) => page.locator('[data-daycare]');
const visible = (page: Page) => page.locator('[data-daycare]:not([hidden])');
const card = (page: Page, id: string) => page.locator(`[data-daycare][data-id="${id}"]`);
const ids = (items: Daycare[]) => items.map((item) => item.id);
const visibleIds = (page: Page) => visible(page).evaluateAll((items) => items.map((item) => item.getAttribute('data-id')));
const comparisonIds = alphabetic.slice(0, 3).map((item) => item.id);

async function openFilters(page: Page) {
  const disclosure = page.locator('.filter-disclosure');
  if (await disclosure.getAttribute('open') === null) await disclosure.locator('summary').click();
}

function comparisonRow(page: Page, label: string) {
  return page.locator('.daycare-comparison-row').filter({ has: page.getByRole('heading', { name: label, exact: true }) });
}

test('Daycare shows the canonical alphabetical list without an overall rating', async ({ page }) => {
  await page.goto('daycare/');
  await expect(visible(page)).toHaveCount(records.length);
  await expect(cards(page).locator('h2')).toHaveText(alphabetic.map((item) => item.name));
  await expect(page.locator('#daycare-count')).toContainText(`显示 ${records.length} / ${records.length} 家 · 名称顺序`);
  await expect(page.locator('.daycare-evidence-summary')).toContainText('不设总分');
  await expect(page.locator('#daycare-list [data-score], #daycare-list [data-rating], #daycare-list [data-rank]')).toHaveCount(0);
  expect(await page.locator('#daycare-list').innerText()).not.toMatch(/[★☆]|(?:总分|综合评分)\s*[:：]?\s*\d/);
  await expect(page.locator('#daycare-comparison')).toBeHidden();
});

test('24-month published half-day results respect real program age limits', async ({ page }) => {
  const eligible = alphabetic.filter((item) => item.halfDay.status === 'published'
    && item.halfDay.minAgeMonths !== null && item.halfDay.minAgeMonths <= 24
    && (item.halfDay.maxAgeMonths === null || item.halfDay.maxAgeMonths >= 24));
  expect(eligible.length).toBeGreaterThan(0);
  await page.goto('daycare/?age=24&half=published');
  await expect(page.locator('#daycare-age')).toHaveValue('24');
  await expect(page.locator('#daycare-half')).toHaveValue('published');
  await expect(visible(page)).toHaveCount(eligible.length);
  expect(await visibleIds(page)).toEqual(ids(eligible));
  for (const item of alphabetic.filter((entry) => (entry.halfDay.minAgeMonths ?? 0) >= 30)) {
    await expect(card(page, item.id)).toBeHidden();
  }
});

test('published half-day plus parent-live reports the evidence intersection, including an honest empty state', async ({ page }) => {
  const eligible = alphabetic.filter((item) => item.halfDay.status === 'published' && item.camera.status === 'parent-live');
  await page.goto('daycare/?half=published&camera=parent-live');
  await expect(visible(page)).toHaveCount(eligible.length);
  expect(await visibleIds(page)).toEqual(ids(eligible));
  await expect(page.locator('#daycare-count')).toContainText(`显示 ${eligible.length} / ${records.length} 家`);
  if (eligible.length === 0) {
    await expect(page.locator('#daycare-empty')).toBeVisible();
    await expect(page.locator('#daycare-empty')).toContainText('没有公开证据不等于学校不提供');
    await page.locator('#daycare-empty-clear').click();
    await expect(visible(page)).toHaveCount(records.length);
  } else {
    await expect(page.locator('#daycare-empty')).toBeHidden();
  }
});

test('search and evidence filters survive reload and can recover to the full list', async ({ page }) => {
  const target = alphabetic.find((item) => item.halfDay.status === 'published'
    && item.halfDay.minAgeMonths !== null && item.halfDay.minAgeMonths <= 24
    && (item.halfDay.maxAgeMonths === null || item.halfDay.maxAgeMonths >= 24))!;
  await page.goto('daycare/');
  await openFilters(page);
  await page.locator('#daycare-search').fill(target.name);
  await page.locator('#daycare-half').selectOption('published');
  await page.locator('#daycare-age').selectOption('24');
  await page.locator('#daycare-town').selectOption(target.town);
  await page.locator('#daycare-camera').selectOption(target.camera.status);
  await page.locator('#daycare-focus').selectOption(target.focus);
  await expect(visible(page)).toHaveCount(1);
  await page.reload();
  await expect(page.locator('#daycare-search')).toHaveValue(target.name);
  await expect(page.locator('#daycare-half')).toHaveValue('published');
  await expect(page.locator('#daycare-age')).toHaveValue('24');
  await expect(page.locator('#daycare-town')).toHaveValue(target.town);
  await expect(page.locator('#daycare-camera')).toHaveValue(target.camera.status);
  await expect(page.locator('#daycare-focus')).toHaveValue(target.focus);
  await expect(visible(page)).toHaveCount(1);
  await expect(visible(page)).toHaveAttribute('data-id', target.id);
  await page.locator('#daycare-clear').click();
  await expect(visible(page)).toHaveCount(records.length);
  expect(new URL(page.url()).search).toBe('');
  await page.locator('#daycare-search').fill('no-matching-daycare-evidence');
  await expect(page.locator('#daycare-empty')).toBeVisible();
  await page.locator('#daycare-search').evaluate((input: HTMLInputElement) => {
    input.value = '';
    input.dispatchEvent(new Event('search', { bubbles: true }));
  });
  await expect(visible(page)).toHaveCount(records.length);
});

test('three-school comparison retains field evidence and refuses a fourth selection', async ({ page }) => {
  expect(alphabetic.length).toBeGreaterThan(3);
  await page.goto('daycare/');
  for (const id of comparisonIds) await card(page, id).locator('[data-compare-toggle]').click();
  await expect(page.locator('#daycare-selected')).toHaveValue(comparisonIds.join(','));
  await expect(page.locator('#daycare-comparison')).toBeVisible();
  const halfRow = comparisonRow(page, '半日安排与年龄');
  await expect(halfRow.locator('.daycare-comparison-cell')).toHaveCount(3);
  for (const [index, item] of alphabetic.slice(0, 3).entries()) {
    const cell = halfRow.locator('.daycare-comparison-cell').nth(index);
    await expect(cell.locator('strong').first()).toHaveText(item.name);
    await expect(cell).toContainText(item.halfDay.summary ?? '尚未取得可用于比较的具体资料');
    if (item.halfDay.schedule) await expect(cell).toContainText(item.halfDay.schedule);
    for (const sourceId of item.halfDay.sources) {
      const source = item.sources.find((entry) => entry.id === sourceId)!;
      const link = cell.locator('.daycare-source-links a').filter({ hasText: source.label });
      await expect(link).toHaveAttribute('href', source.url);
    }
  }
  await expect(comparisonRow(page, '家长摄像头权限').locator('.daycare-comparison-cell')).toHaveCount(3);
  await expect(comparisonRow(page, '执照与官方记录').locator('.daycare-comparison-cell')).toHaveCount(3);
  await expect(comparisonRow(page, '饮食与菜单').locator('.daycare-comparison-cell')).toHaveCount(3);
  await card(page, alphabetic[3].id).locator('[data-compare-toggle]').click();
  await expect(page.locator('#daycare-selection-status')).toContainText('已选满 3 家');
  await expect(page.locator('#daycare-selected')).toHaveValue(comparisonIds.join(','));
  await expect(card(page, alphabetic[3].id).locator('[data-compare-toggle]')).toHaveAttribute('aria-pressed', 'false');
  expect(new URL(page.url()).searchParams.get('compare')).toBe(comparisonIds.join(','));
});

test('comparison query reload, removal and filter clearing preserve deliberate selections', async ({ page }) => {
  const params = new URLSearchParams({ compare: comparisonIds.join(',') });
  await page.goto(`daycare/?${params}`);
  await expect(page.locator('#daycare-selected')).toHaveValue(comparisonIds.join(','));
  await page.reload();
  for (const id of comparisonIds) {
    await expect(card(page, id).locator('[data-compare-toggle]')).toHaveAttribute('aria-pressed', 'true');
  }
  await card(page, comparisonIds[0]).locator('[data-compare-toggle]').click();
  const remaining = comparisonIds.slice(1);
  await expect(page.locator('#daycare-selected')).toHaveValue(remaining.join(','));
  await expect(comparisonRow(page, '半日安排与年龄').locator('.daycare-comparison-cell')).toHaveCount(2);
  await expect(card(page, comparisonIds[0]).locator('[data-compare-toggle]')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#daycare-search').fill('no-matching-daycare-evidence');
  await expect(page.locator('#daycare-empty')).toBeVisible();
  await expect(page.locator('#daycare-comparison')).toBeVisible();
  await page.locator('#daycare-empty-clear').click();
  await expect(visible(page)).toHaveCount(records.length);
  await expect(page.locator('#daycare-selected')).toHaveValue(remaining.join(','));
  expect(new URL(page.url()).searchParams.get('compare')).toBe(remaining.join(','));
  await page.locator('#daycare-clear-comparison').click();
  await expect(page.locator('#daycare-comparison')).toBeHidden();
  await expect(page.locator('#daycare-selected')).toHaveValue('');
  expect(new URL(page.url()).searchParams.has('compare')).toBe(false);
});

test('full three-school evidence comparison fits a narrow mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`daycare/?${new URLSearchParams({ compare: comparisonIds.join(',') })}`);
  await expect(page.locator('#daycare-comparison')).toBeVisible();
  const widths = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
  expect(widths.document).toBeLessThanOrEqual(widths.viewport + 1);
  for (const cell of await page.locator('.daycare-comparison-cell').all()) {
    const box = await cell.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x + box!.width).toBeLessThanOrEqual(widths.viewport + 1);
  }
});

test.describe('Daycare without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('all public records and source links remain readable', async ({ page }) => {
    await page.goto('daycare/?half=published');
    await expect(visible(page)).toHaveCount(records.length);
    await expect(page.locator('noscript .note-box')).toBeVisible();
    await expect(page.locator('noscript .note-box')).toContainText('全部资料已显示');
    await expect(page.locator('#daycare-compare-toolbar')).toBeHidden();
    await expect(page.locator('[data-compare-toggle]:visible')).toHaveCount(0);
    const first = cards(page).first();
    await first.locator('.record-details').first().locator('summary').click();
    await expect(first.locator('[data-comparison-field="food"]')).toBeVisible();
    expect(await first.locator('.daycare-source-links a').count()).toBeGreaterThan(0);
  });
});
