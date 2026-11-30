import { test, expect, type Page } from '@playwright/test';
import { compileUiModules, loadUiModule } from './helpers/uiModules.mjs';

const now = new Date(2026, 10, 29, 21, 0, 0);
const iso = (daysAgo: number, hour = 12) => {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, hour);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:00:00`;
};
const history = (peak: number) => [[iso(6), 5, 0], [iso(4), peak / 2, 10], [iso(2), peak, 30], [iso(0, 20), peak, 44]];

// Shaped like the RTDB read of dashboard.json: null fields and empty lists are absent.
const sample = (generatedAt = '2026-11-29T20:56:51') => ({
  generated_at: generatedAt,
  accounts: [
    { account: 'claude-main', as_of: iso(0, 20),
      five_hour: { used: 10, resets_at: '2026-11-29T23:30:00', fresh: false, reserve: 0, usable: 90 },
      week: { used: 30, resets_at: '2026-12-02T09:00:00', pace: 40, ahead: -10, reserve: 5, usable: 25 } },
    { account: 'claude-sami', as_of: iso(0, 20),
      five_hour: { used: 44, resets_at: '2026-11-29T22:23:00', fresh: false, reserve: 40, usable: 16 },
      week: { used: 82, resets_at: '2026-11-30T12:00:00', pace: 14.3, ahead: 67.7, reserve: 5, usable: 13 } },
    { account: 'codex-main', as_of: iso(0, 20),
      five_hour: { used: 0, fresh: true, reserve: 0, usable: 100 },
      week: { used: 50, resets_at: '2026-12-03T00:00:00', pace: 50, ahead: 0, reserve: 5, usable: 45 } },
    { account: 'codex-sami', as_of: iso(0, 20), error: 'token expired: run codex login' },
  ],
  advice: ['claude-sami 周额度还可用 13%，11-30 12:00 重置，优先用', 'codex-sami 出错，需要重新登录'],
  history: { 'claude-main': history(30), 'claude-sami': history(82), 'codex-main': history(50), 'codex-sami': history(20) },
});

async function mountQuota(page: Page) {
  await page.clock.setFixedTime(now);
  await page.route('**/_astro/*.js', (route) => route.abort());
  await page.goto('ops/quota/');
  const bundle = await compileUiModules('src/lib/quotaUi.ts');
  await page.addScriptTag({ content: `window.loadUiModule = ${loadUiModule.toString()}` });
  await page.evaluate((compiled) => {
    const test = window as any;
    let onData: (snapshot: { val: () => unknown }) => void = () => {};
    let status = { connection: 'connected', uid: 'member', email: 'member@example.test', label: '家庭已连接' };
    let listener: (next: unknown) => void = () => {};
    const session = {
      database: {}, ready: Promise.resolve(), getStatus: () => status,
      subscribe(callback: (next: unknown) => void) { listener = callback; callback(status); },
      signInWithGoogle: async () => {}, refreshAccess: async () => {}, signOut: async () => {},
    };
    test.quota = {
      emit: (value: unknown) => onData({ val: () => value }),
      setStatus(next: typeof status) { status = next; listener(status); },
    };
    const ui = test.loadUiModule(compiled, {
      'firebase/database': { ref: (_: unknown, path: string) => path, onValue: (_: string, success: typeof onData) => { onData = success; return () => {}; } },
      'src/lib/householdSession.ts': { hasCompleteFirebaseConfig: () => true, FirebaseHouseholdSession: class { constructor() { return session; } } },
    });
    ui.mountQuotaUi({ householdId: 'household' });
  }, bundle);
}

test('quota dashboard shows advice, four cards, bars, chart and fresh footer', async ({ page }) => {
  await mountQuota(page);
  await expect(page.locator('#quota-message')).toHaveText('正在读取额度数据…');
  await page.evaluate((data) => (window as any).quota.emit(data), sample());

  await expect(page.locator('#quota-advice li')).toHaveText(['claude-sami 周额度还可用 13%，11-30 12:00 重置，优先用', 'codex-sami 出错，需要重新登录']);
  await expect(page.locator('.quota-card')).toHaveCount(4);

  const sami = page.locator('.quota-card[data-account="claude-sami"]');
  await expect(sami.locator('[data-row="five-hour"] .quota-reserve')).toHaveAttribute('style', 'left:60%');
  await expect(sami.locator('[data-row="five-hour"] .quota-fill')).toHaveAttribute('style', 'width:44%');
  await expect(sami.locator('[data-row="five-hour"] .quota-meta')).toHaveText('重置 11-29 22:23 · 还剩 1小时23分');
  await expect(sami.locator('[data-row="week"] .quota-pace')).toHaveAttribute('style', 'left:14.3%');
  await expect(sami.locator('[data-row="week"] .quota-meta')).toHaveText('重置 11-30 12:00 · 还剩 15小时0分 · 超前 67.7%');
  await expect(page.locator('.quota-card[data-account="claude-main"] [data-row="week"] .quota-meta')).toContainText('落后 10%');

  const codex = page.locator('.quota-card[data-account="codex-main"]');
  await expect(codex.locator('[data-row="five-hour"] .quota-meta')).toHaveText('窗口未开');
  await expect(codex.locator('.quota-reserve')).toHaveCount(0);

  const broken = page.locator('.quota-card[data-account="codex-sami"]');
  await expect(broken).toContainText('token expired: run codex login');
  await expect(broken.locator('.quota-bar')).toHaveCount(0);

  await expect(page.locator('.quota-line')).toHaveCount(4);
  await expect(page.locator('.quota-legend li')).toHaveCount(4);
  await expect(page.locator('#quota-footer')).toContainText('数据生成于 11-29 20:56');
  await expect(page.locator('.quota-stale')).toHaveCount(0);
  await expect(page.locator('#quota-message')).toBeHidden();
});

test('quota dashboard flags stale data and handles empty or signed-out states', async ({ page }) => {
  await mountQuota(page);
  await page.evaluate((data) => (window as any).quota.emit(data), sample('2026-11-29T18:30:00'));
  await expect(page.locator('.quota-stale')).toHaveText('数据过期');

  await page.evaluate(() => (window as any).quota.emit(null));
  await expect(page.locator('#quota-app')).toBeHidden();
  await expect(page.locator('#quota-message')).toContainText('还没有额度数据');

  await page.evaluate(() => (window as any).quota.setStatus({ connection: 'signed-out', label: '需要登录' }));
  await expect(page.locator('#quota-sign-in')).toBeVisible();
  await expect(page.locator('#quota-message')).toHaveText('需要登录');
});
