import { test, expect, type Page } from '@playwright/test';
import { compileUiModules, loadUiModule } from './helpers/uiModules.mjs';

test.use({ deviceScaleFactor: 2 });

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
      week: { used: 30, resets_at: '2026-12-02T09:00:00', pace: 40, ahead: -10, reserve: 0, usable: 70, full_from: '2026-12-01T21:00:00' } },
    { account: 'claude-sami', as_of: iso(0, 20),
      five_hour: { used: 44, resets_at: '2026-11-29T22:23:00', fresh: false, reserve: 40, usable: 16 },
      week: { used: 82, resets_at: '2026-11-30T12:00:00', pace: 14.3, ahead: 67.7, reserve: 5, usable: 13, full_from: '2026-11-29T12:00:00', lifted_from: '2026-11-30T00:00:00' } },
    { account: 'codex-main', as_of: iso(0, 20),
      five_hour: { used: 0, fresh: true, reserve: 0, usable: 100 },
      week: { used: 50, resets_at: '2026-12-03T00:00:00', pace: 50, ahead: 0, reserve: 0, usable: 50 } },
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

test('quota dashboard shows advice, two window cards, chart and update time', async ({ page }) => {
  await mountQuota(page);
  await expect(page.locator('#quota-message')).toHaveText('正在读取额度数据…');
  await page.evaluate((data) => (window as any).quota.emit(data), sample());

  await expect(page.locator('#quota-advice li')).toHaveText(['claude-sami 周额度还可用 13%，11-30 12:00 重置，优先用', 'codex-sami 出错，需要重新登录']);
  await expect(page.locator('.quota-card h2')).toHaveText(['5 小时', '本周']);

  const order = ['claude-main', 'codex-main', 'codex-sami', 'claude-sami'];
  const fiveHour = page.locator('.quota-card[data-card="five-hour"]');
  const week = page.locator('.quota-card[data-card="week"]');
  for (const card of [fiveHour, week]) {
    await expect(card.locator('.quota-row')).toHaveCount(4);
    await expect(card.locator('.quota-name')).toHaveText(order);
    // Three groups: claude-main | codex pair | claude-sami, each after the first divided by a rule.
    await expect(card.locator('.quota-group')).toHaveCount(3);
    await expect(card.locator('.quota-group:nth-of-type(1) .quota-row')).toHaveCount(1);
    await expect(card.locator('.quota-group:nth-of-type(2) .quota-row')).toHaveCount(2);
    await expect(card.locator('.quota-group:nth-of-type(3) .quota-row')).toHaveCount(1);
    expect(await card.locator('.quota-group').nth(0).evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('0px');
    expect(await card.locator('.quota-group').nth(1).evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('1px');
    expect(await card.locator('.quota-group').nth(2).evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('1px');
  }
  // Reserve accounts read as used% / (100 − reserve)%; others as a plain percentage.
  const samiFive = fiveHour.locator('[data-account="claude-sami"]');
  await expect(samiFive.locator('.quota-used')).toHaveText('已用 44% / 60%');
  await expect(samiFive.locator('.quota-meta')).toHaveText('22:23 重置 · 还有 1 小时 23 分钟');
  const mainFive = fiveHour.locator('[data-account="claude-main"]');
  await expect(mainFive.locator('.quota-used')).toHaveText('已用 10%');
  await expect(mainFive.locator('.quota-meta')).toHaveText('23:30 重置 · 还有 2 小时 30 分钟');
  const samiWeek = week.locator('[data-account="claude-sami"]');
  await expect(samiWeek.locator('.quota-used')).toHaveText('已用 82% / 95%');
  await expect(samiWeek.locator('.quota-meta')).toHaveText('11-30 12:00 重置 · 还有 15 小时 0 分钟 · 满跑也用不完 · 放开最晚 11-30 00:00');
  // Sami's amber mark: with the reserves lifted, full use from 12 hours before the reset still spends the week.
  await expect(samiWeek.locator('.quota-mark[data-mark="lifted"]')).toHaveAttribute('style', 'left:92.9%');
  await expect(week.locator('[data-account="claude-main"] .quota-meta')).toHaveText('12-02 09:00 重置 · 还有 2 天 12 小时 · 最晚 12-01 21:00 起满跑');
  // The white mark sits at full_from on the time bar: 12 hours before the reset of a 168-hour week.
  await expect(week.locator('[data-account="claude-main"] [data-bar="time"] .quota-mark[data-mark="full"]')).toHaveAttribute('style', 'left:92.9%');
  await expect(week.locator('[data-account="codex-main"] .quota-mark')).toHaveCount(0);
  await expect(page.locator('#quota-cards')).not.toContainText(/留量|超前|落后|持平/);

  // The 5-hour card has no progress bars; the weekly row has two (usage against its budget, time elapsed since resets_at − 7 days).
  await expect(fiveHour.locator('.quota-bar, .quota-track')).toHaveCount(0);
  const fills = (row: typeof samiWeek) => row.locator('.quota-bar').evaluateAll((bars) =>
    bars.map((bar) => `${(bar as HTMLElement).dataset.bar}:${(bar.querySelector('i') as HTMLElement).style.width}`));
  expect(await fills(samiWeek)).toEqual(['used:86.3%', 'time:91.1%']);
  await expect(week.locator('[data-bar="time"]')).toHaveCount(3);

  const freshFive = fiveHour.locator('[data-account="codex-main"]');
  await expect(freshFive.locator('.quota-meta')).toHaveText('窗口未开');

  for (const card of [fiveHour, week]) {
    const broken = card.locator('[data-account="codex-sami"]');
    await expect(broken).toContainText('token expired: run codex login');
    await expect(broken).not.toContainText('已用');
    await expect(broken.locator('.quota-meta, .quota-bar')).toHaveCount(0);
  }

  await expect(page.locator('.quota-line')).toHaveCount(4);
  await expect(page.locator('.quota-legend li')).toHaveText(['claude-main 30%', 'codex-main 50%', 'codex-sami 20%', 'claude-sami 82%']);
  await expect(page.locator('#quota-updated')).toHaveText('更新于 20:56');
  await expect(page.locator('.quota-stale')).toHaveCount(0);
  await expect(page.locator('#quota-message')).toBeHidden();
  // The page is dark regardless of the system scheme (the test runs with colorScheme: 'light').
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(14, 16, 20)');

  // The quota view is selected first; the task tab shows an empty state when there are no tasks.
  await expect(page.locator('#quota-view-tasks')).toBeHidden();
  await expect(page.locator('#quota-tab-count')).toBeHidden();
  await page.locator('#quota-tab-tasks').click();
  await expect(page.locator('#quota-view-quota')).toBeHidden();
  await expect(page.locator('#quota-tab-tasks')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#quota-tasks')).toHaveText('暂无任务');
});

test('quota dashboard shows windows past resets_at as not started / reset', async ({ page }) => {
  await mountQuota(page);
  const data = sample();
  data.accounts[0]!.five_hour!.resets_at = '2026-11-29T20:10:00';
  data.accounts[1]!.week!.resets_at = '2026-11-29T20:30:00';
  await page.evaluate((value) => (window as any).quota.emit(value), data);

  const mainFive = page.locator('.quota-card[data-card="five-hour"] [data-account="claude-main"]');
  await expect(mainFive.locator('.quota-meta')).toHaveText('窗口未开');
  await expect(mainFive).not.toContainText('10%');
  const samiWeek = page.locator('.quota-card[data-card="week"] [data-account="claude-sami"]');
  await expect(samiWeek.locator('.quota-used')).toHaveText('已重置');
  await expect(samiWeek.locator('.quota-bar')).toHaveCount(0);
  await expect(samiWeek.locator('.quota-meta')).toHaveText('等下次数据更新');
});

test('quota dashboard shows reading ages and agent tasks with a live clock', async ({ page }) => {
  await mountQuota(page);
  const data: Record<string, any> = sample();
  data.accounts[2].as_of = '2026-11-29T20:57:00';
  data.tasks = [
    { file: 'agent-dashboard.md', name: '看板任务', executor: 'codex', model: 'sol', effort: 'medium', account: 'main', status: 'running', started_at: '2026-11-29T20:47:30.000628' },
    { file: 'photo-naming.md', name: '照片命名', executor: 'claude', model: 'opus', effort: 'high', account: 'sami', five_hour_used: 12.5, status: 'completed', started_at: '2026-11-29T19:00:00', ended_at: '2026-11-29T20:15:20.5' },
    // Data published before the new fields existed: only the file name, account and times.
    { file: 'write-dispatch.md', account: 'main', status: 'failed', started_at: '2026-11-28T10:00:00', ended_at: '2026-11-28T10:00:12' },
  ];
  await page.evaluate((value) => (window as any).quota.emit(value), data);

  // Each account's reading age sits once, on its 5-hour row.
  const fiveHour = page.locator('.quota-card[data-card="five-hour"]');
  await expect(fiveHour.locator('[data-account="claude-main"] .quota-age')).toHaveText('读数 1 小时前');
  await expect(fiveHour.locator('[data-account="codex-main"] .quota-age')).toHaveText('读数 3 分钟前');
  await expect(page.locator('.quota-card[data-card="week"] .quota-age')).toHaveCount(0);

  // The task tab counts running tasks; its view shows them above finished ones.
  await expect(page.locator('#quota-tab-count')).toHaveText('1');
  await page.locator('#quota-tab-tasks').click();
  const running = page.locator('.task-list[data-group="running"] .task');
  const finished = page.locator('.task-list[data-group="finished"] .task');
  await expect(page.locator('.task-group-title')).toHaveText(['进行中1', '已结束2']);
  await expect(running.locator('.task-name')).toHaveText(['看板任务']);
  await expect(running).toHaveAttribute('data-executor', 'codex');
  await expect(running.locator('.tag')).toHaveText(['Codex', 'Sol', 'medium', 'main']);
  await expect(running.locator('.task-state')).toHaveText('20:47 开始');
  await expect(running.locator('.task-time')).toHaveText('12 分钟');
  await expect(running.locator('.task-burn')).toHaveCount(0);

  await expect(finished.locator('.task-name')).toHaveText(['照片命名', 'write-dispatch.md']);
  await expect(finished.nth(0).locator('.tag')).toHaveText(['Claude', 'Opus', 'high', 'sami']);
  await expect(finished.nth(0).locator('.task-burn')).toHaveText('5h 额度 12.5%');
  await expect(finished.nth(1).locator('.tag')).toHaveText(['main']);
  await expect(finished.locator('.task-time')).toHaveText(['1 小时 15 分钟', '12 秒']);
  await expect(finished.locator('.task-state')).toHaveText(['完成 · 20:15', '失败 · 11-28 10:00']);

  // The running time advances between the 30-second redraws.
  await page.clock.setFixedTime(new Date(now.getTime() + 35_000));
  await expect(running.locator('.task-time')).toHaveText('13 分钟');
});

test('quota dashboard displays queued tasks in position order without running clocks or count', async ({ page }) => {
  await mountQuota(page);
  const queued = {
    status: 'queued', queued_at: '2026-11-29T20:58:00-05:00', executor: 'codex', model: 'sol', effort: 'high',
  };
  const tasks = [
    { ...queued, position: 10, name: '复核', tier: 'impl', priority: '劣后', waiting_for: '排队' },
    { file: 'running.md', status: 'running', started_at: '2026-11-29T20:57:00' },
    { ...queued, position: 2, file: 'publish.md', tier: 'impl', priority: '普通', waiting_for: '等 dispatch-chain-2（同分支）' },
    { file: 'done.md', status: 'completed', started_at: '2026-11-29T19:00:00', ended_at: '2026-11-29T20:00:00' },
    { ...queued, position: 1, name: '看板 <更新>', tier: 'sol-high, claude-sonnet-high', priority: '优先', waiting_for: '额度：codex-sami 约 14:05 恢复' },
  ];
  await page.evaluate((data) => (window as any).quota.emit(data), { ...sample(), tasks });
  await expect(page.locator('#quota-tab-count')).toHaveText('1');
  await page.locator('#quota-tab-tasks').click();
  await expect(page.locator('.task-group-title')).toHaveText(['进行中1', '等待中3', '已结束1']);
  const cards = page.locator('.task-list[data-group="queued"] .task');
  await expect(cards.locator('.task-name')).toHaveText(['#1 看板 <更新> · 优先', '#2 publish.md', '#10 复核 · 劣后']);
  await expect(cards.locator('.task-state')).toHaveText(['额度：codex-sami 约 14:05 恢复', '等 dispatch-chain-2（同分支）', '排队']);
  await expect(cards.first().locator('.tag')).toHaveText(['sol-high, claude-sonnet-high', 'Codex', 'Sol', 'high']);
  await expect(cards.locator('.task-time, [data-started], .task-burn')).toHaveCount(0);
});

test('quota dashboard displays the agy account and task with distinct colors', async ({ page }) => {
  await mountQuota(page);
  const data = sample();
  const agyAccount = { ...data.accounts[0], account: 'agy-main' };
  await page.evaluate((data) => (window as any).quota.emit(data), {
    ...data,
    accounts: [agyAccount, ...data.accounts],
    history: { ...data.history, 'agy-main': history(38) },
    tasks: ['agy', 'claude', 'codex'].map((executor) => ({
      name: executor, executor, account: 'main', model: 'gemini-4-neon-medium',
      status: 'running', started_at: iso(0, 20),
    })),
  });

  for (const card of await page.locator('.quota-card').all()) {
    await expect(card.locator('.quota-group').last().locator('.quota-name')).toHaveText(['agy-main']);
  }
  const lines = page.locator('.quota-line');
  await expect(lines).toHaveCount(5);
  const strokes = await lines.evaluateAll((lines) => lines.map((line) => line.getAttribute('stroke')));
  expect(new Set(strokes).size).toBe(5);
  await expect(page.locator('.quota-legend li').last()).toHaveText('agy-main 38%');

  await page.locator('#quota-tab-tasks').click();
  const tag = page.locator('[data-executor="agy"] .tag-exec');
  await expect(tag).toHaveText('agy');
  const colors = await page.locator('.tag-exec').evaluateAll((tags) => tags.map((tag) => getComputedStyle(tag).backgroundColor));
  expect(new Set(colors).size).toBe(3);
});

test('quota dashboard flags stale data and handles empty or signed-out states', async ({ page }) => {
  await page.clock.install({ time: now });
  await mountQuota(page);
  await page.evaluate((data) => (window as any).quota.emit(data), sample('2026-11-29T20:01:00'));
  const updated = page.locator('#quota-updated');
  await expect(updated).toHaveText('更新于 20:01');
  await expect(page.locator('.quota-stale')).toHaveCount(0);

  await page.clock.setFixedTime(new Date(now.getTime() + 2 * 60_000));
  await page.clock.fastForward(30_000);
  await expect(updated).toHaveText('更新于 20:01 · 数据过期');
  await expect(updated).toHaveCSS('color', 'rgb(255, 122, 107)');

  await page.evaluate(() => (window as any).quota.emit(null));
  await expect(updated).toBeHidden();
  await expect(page.locator('#quota-message')).toContainText('还没有额度数据');

  await page.evaluate(() => (window as any).quota.setStatus({ connection: 'signed-out', label: '需要登录' }));
  await expect(page.locator('#quota-sign-in')).toBeVisible();
  await expect(page.locator('#quota-message')).toHaveText('需要登录');
});
