import { expect, test, type Page } from '@playwright/test';

async function inventoryItem(page: Page, id: string) {
  const row = page.locator(`[data-inventory-item="${id}"]`);
  const group = row.locator('xpath=ancestor::details');
  if (await group.count() && await group.getAttribute('open') === null) await group.locator('summary').click();
  return row;
}

async function addInventory(page: Page, id: string, units = 1) {
  await page.locator('[data-inventory-tab="all"]').click();
  const item = await inventoryItem(page, id);
  const add = item.locator('[data-stock-add]').first();
  if (await add.count()) {
    for (let i = 0; i < units; i += 1) await add.click();
    return;
  }
  await item.locator('[data-stock-toggle]').first().click();
}

test('selected tofu dish hides other tofu-only candidates at 1 unit, restores on remove, and demotes at 2 units', async ({ page }) => {
  await page.goto('meal-builder/');
  await addInventory(page, 'soft-tofu', 1);
  await addInventory(page, 'eggs', 1);
  await addInventory(page, 'chicken-thighs', 1);
  await page.locator('#meal-start-current').click();
  await expect(page.locator('#meal-builder-view')).toBeVisible();

  await page.locator('[data-meal-target-fold] > summary').click();
  await page.locator('#meal-protein').selectOption('2');
  await page.locator('#meal-child').uncheck();
  await page.locator('#meal-staple').uncheck();

  const firstTofu = page.locator('[data-meal-recipe="homestyle-tofu-family"]');
  const secondTofu = page.locator('[data-meal-recipe="tofu-scrambled-eggs"]');
  await expect(firstTofu).toBeVisible();
  await expect(secondTofu).toBeVisible();

  await firstTofu.locator('[data-select-recipe]').click();
  await firstTofu.locator('[data-confirm-recipe-draft]').click();
  await expect(page.locator('[data-selected-recipe="homestyle-tofu-family"]')).toBeVisible();
  await expect(secondTofu).toBeHidden();

  await page.locator('[data-remove-recipe="homestyle-tofu-family"]').click();
  await expect(secondTofu).toBeVisible();

  await page.locator('#meal-back-inventory').click();
  await addInventory(page, 'soft-tofu', 1);
  await page.locator('#meal-start-current').click();
  await expect(page.locator('#meal-builder-view')).toBeVisible();

  await firstTofu.locator('[data-select-recipe]').click();
  await firstTofu.locator('[data-confirm-recipe-draft]').click();
  await expect(secondTofu).toBeVisible();

  const order = await page.locator('#meal-recipe-grid > [data-meal-recipe]:not([hidden])').evaluateAll((cards) =>
    cards.map((card) => (card as HTMLElement).dataset.mealRecipe ?? ''),
  );
  const chickenIndex = order.indexOf('oyster-sauce-braised-chicken');
  const secondTofuIndex = order.indexOf('tofu-scrambled-eggs');
  expect(chickenIndex).toBeGreaterThanOrEqual(0);
  expect(secondTofuIndex).toBeGreaterThan(chickenIndex);
});
