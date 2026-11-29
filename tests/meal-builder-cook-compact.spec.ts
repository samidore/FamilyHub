import { expect, test, type Page } from '@playwright/test';

const assets = 'C:/Users/Chi/Documents/CodexProjects/CodexTasks/orchestrator/handoffs/fh-meal-compact-assets';
const note = '整顿少盐，孩子份先盛出来。炒菜最后做，趁热上桌。';

async function stock(page: Page, ids: string[]) {
  for (const id of ids) {
    const row = page.locator(`[data-inventory-item="${id}"]`);
    const group = row.locator('xpath=ancestor::details');
    if (await group.count() && await group.getAttribute('open') === null) await group.locator('summary').click();
    await row.locator('[data-stock-add], [data-stock-toggle]').first().click();
  }
}

async function pick(page: Page, id: string, optionalIds: string[] = []) {
  const card = page.locator(`[data-meal-recipe="${id}"]`);
  await card.locator('[data-select-recipe]').click();
  const draft = card.locator('[data-recipe-plan-draft]');
  await expect(draft).toBeVisible();
  for (const optional of optionalIds) await draft.locator(`[data-recipe-draft-optional-ingredient="${optional}"]`).click();
  await draft.locator('[data-confirm-recipe-draft]').click();
  await expect(page.locator(`[data-selected-recipe="${id}"]`)).toBeVisible();
}

async function openCookView(page: Page) {
  await page.goto('meal-builder/');
  await page.locator('[data-inventory-tab="all"]').click();
  await stock(page, ['hot-pot-lamb-slices', 'rice', 'broccoli']);
  await page.locator('#meal-start-current').click();
  const targets = page.locator('[data-meal-target-fold]');
  if (await targets.getAttribute('open') === null) await targets.locator(':scope > summary').click();
  await page.locator('#meal-vegetable').selectOption('1');
  if (await page.locator('#meal-child').isChecked()) await page.locator('#meal-child').uncheck();
  await pick(page, 'cumin-lamb');
  await pick(page, 'white-rice');
  await pick(page, 'simple-stir-fried-leafy-greens');
  await page.locator('#meal-note').fill(note);
  await page.locator('#meal-note').blur();
  await expect(page.locator('#meal-note-status')).toHaveText('已同步');
  await page.locator('#meal-next').click();
  await expect(page.locator('[data-queue-cook-plan]')).toHaveCount(3);
  await expect(page.locator('#meal-cook-note')).toContainText('整顿少盐');
}

async function stackBox(page: Page) {
  return page.evaluate(() => {
    const top = document.querySelector('#meal-cook-note')!.getBoundingClientRect();
    const cards = [...document.querySelectorAll('[data-cook-recipe]:not([hidden])')].map((card) => card.getBoundingClientRect());
    const bottom = Math.max(...cards.map((card) => card.bottom));
    return { top: top.top + scrollY, bottom: bottom + scrollY, height: bottom - top.top, cards: cards.length };
  });
}

test('three dishes and the note fit one iPhone viewport in the cook view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await openCookView(page);
  await page.locator('#meal-cook-note').scrollIntoViewIfNeeded();
  await page.evaluate(() => scrollTo(0, document.querySelector('#meal-cook-note')!.getBoundingClientRect().top + scrollY - 8));
  const box = await stackBox(page);
  const fits = await page.evaluate(() => [...document.querySelectorAll('#meal-cook-note, [data-cook-recipe]:not([hidden])')]
    .every((element) => { const rect = element.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; }));
  await page.screenshot({ path: `${assets}/after-iphone.png` });
  expect(box.cards).toBe(3);
  expect(fits).toBe(true);
  const fontSizes = await page.locator('[data-queue-cook-plan] *').evaluateAll((nodes) => nodes.map((node) => parseFloat(getComputedStyle(node).fontSize)));
  expect(Math.min(...fontSizes)).toBeGreaterThanOrEqual(15);
});

test('desktop width keeps the cook plan readable', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openCookView(page);
  await page.screenshot({ path: `${assets}/after-desktop.png`, fullPage: true });
  await expect(page.locator('[data-queue-cook-plan]').first()).toBeVisible();
});
