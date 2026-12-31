import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { compileUiModules, loadUiModule } from './helpers/uiModules.mjs';

test.use({ viewport: { width: 393, height: 852 }, hasTouch: true });

const paragraphs = (count: number) => '<p>这是一段编造的正文，只用来把页面撑长。</p>'.repeat(count);
const samplePhoto = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1000' height='700'/%3E";

async function sampleData() {
  const titleFont = (await readFile('node_modules/katex/dist/fonts/KaTeX_Size3-Regular.woff2')).toString('base64');
  const cards: Record<string, Record<string, unknown>> = {
    '2026-01-02-short-a': {
      id: '2026-01-02-short-a', kind: 'short', topic: '题材甲', minutes: 2, explore: true,
      title: ['编造', '的', '短帖', '甲'], hook: '短帖 <b>引子</b>', publishedAt: 400,
    },
    '2026-01-02-short-b': {
      id: '2026-01-02-short-b', kind: 'post', topic: '题材甲', minutes: 3, explore: false,
      title: ['编造', '的', '短帖', '乙'], hook: '同题材短帖', publishedAt: 300, cover: samplePhoto,
    },
    '2026-01-02-short-c': {
      id: '2026-01-02-short-c', kind: 'local', topic: '题材乙', minutes: 1, explore: false,
      title: ['编造', '的', '本地', '消息'], hook: '不同题材短帖', publishedAt: 200, expires: '2099-12-31',
    },
    '2026-01-02-expired': {
      id: '2026-01-02-expired', kind: 'local', topic: '本地', minutes: 1, explore: false,
      title: ['已经', '过期', '的', '消息'], hook: '不应显示', publishedAt: 500, expires: '2020-01-01',
    },
    '2026-01-02-puzzle-short': {
      id: '2026-01-02-puzzle-short', kind: 'puzzle', topic: '逻辑', minutes: 3, explore: false,
      title: ['编造', '的', '短题'], hook: '打开答案才算看过', publishedAt: 100,
    },
    '2026-01-02-long-a': {
      id: '2026-01-02-long-a', kind: 'long', topic: '科学', minutes: 9, explore: false,
      title: ['编造', '的', '长文', '甲'], hook: '长文引子甲', publishedAt: 350,
    },
    '2026-01-02-long-b': {
      id: '2026-01-02-long-b', kind: 'post', topic: '经济', minutes: 5, explore: false,
      title: ['编造', '的', '长帖', '乙'], hook: '五分钟也算长的', publishedAt: 250,
    },
  };
  const bodies: Record<string, Record<string, unknown>> = {
    '2026-01-02-short-a': { html: paragraphs(2) },
    '2026-01-02-short-b': { html: `<figure><img alt="样例图" src="${samplePhoto}"><figcaption>样例图注</figcaption></figure>${paragraphs(2)}` },
    '2026-01-02-short-c': { html: paragraphs(2) },
    '2026-01-02-expired': { html: paragraphs(1) },
    '2026-01-02-puzzle-short': { html: paragraphs(1), hint: '<p>样例提示</p>', answer: '<p>样例答案</p>' },
    '2026-01-02-long-a': {
      html: ['第一节', '第二节', '第三节'].map((heading) => `<h2>${heading}</h2>${paragraphs(24)}`).join(''),
      sources: [{ title: '样例来源', url: 'https://example.com/?a=1&b=2' }],
    },
    '2026-01-02-long-b': { html: paragraphs(18) },
  };
  return { titleFont, cards, bodies };
}

interface MountOptions {
  states?: Record<string, Record<string, unknown>>;
  connection?: string;
  failBodies?: string[];
}

/** Mounts the real UI over a fake RTDB supporting onValue, get (on-demand bodies), and offline-queueable update. */
async function mountFeed(page: Page, { states = {}, connection = 'connected', failBodies = [] }: MountOptions = {}) {
  await page.route('**/_astro/*.js', (route) => route.abort());
  await page.goto('feed/');
  const bundle = await compileUiModules('src/lib/feedUi.ts');
  const data = await sampleData();
  await page.addScriptTag({ content: `window.loadUiModule = ${loadUiModule.toString()}` });
  await page.evaluate(({ compiled, data, storedStates, connection, failBodies }) => {
    const root = 'households/household/feed/';
    const watchers = new Map<string, (snapshot: { val: () => unknown }) => void>();
    const failSet = new Set<string>(failBodies);
    let held: (() => void)[] = [];
    let status: Record<string, unknown> = connection === 'connected'
      ? { connection, uid: 'member', email: 'member@example.test', label: '家庭已连接', networkConnected: true }
      : { connection, label: '需要登录' };
    let listener: (next: unknown) => void = () => {};

    const fake = (window as any).feed = {
      titleFont: data.titleFont,
      cards: data.cards,
      bodies: data.bodies,
      states: structuredClone(storedStates),
      writes: [] as unknown[],
      bodyFetches: [] as string[],
      failBody(id: string, fail: boolean) { if (fail) failSet.add(id); else failSet.delete(id); },
      setStatus(next: Record<string, unknown>) { status = { ...status, ...next }; listener(status); },
      reconnect() { fake.setStatus({ networkConnected: true }); const q = held; held = []; q.forEach((run) => run()); },
    };

    const localStates: Record<string, any> = structuredClone(storedStates);
    const session = {
      database: {}, ready: Promise.resolve(), getStatus: () => status,
      subscribe(callback: typeof listener) { listener = callback; callback(status); },
      signInWithGoogle: async () => {}, refreshAccess: async () => {}, signOut: async () => {},
    };

    const ui = (window as any).loadUiModule(compiled, {
      'firebase/database': {
        ref: (_: unknown, path: string) => path.slice(root.length),
        onValue(path: string, success: (snapshot: { val: () => unknown }) => void) {
          watchers.set(path, success);
          queueMicrotask(() => {
            if (path === 'titleFont') success({ val: () => fake.titleFont });
            else if (path === 'cards') success({ val: () => fake.cards });
            else if (path === 'states/member') success({ val: () => localStates });
          });
          return () => watchers.delete(path);
        },
        get: async (path: string) => {
          const id = path.slice('bodies/'.length);
          fake.bodyFetches.push(id);
          if (failSet.has(id)) throw new Error('network error');
          return { val: () => fake.bodies[id] ?? null };
        },
        // Like the real SDK, a write reaches local listeners at once, before the server has accepted it.
        update: (path: string, patch: Record<string, unknown>) => new Promise<void>((resolve) => {
          const id = path.slice('states/member/'.length);
          const apply = (states: Record<string, any>) => {
            const next = { ...states[id], ...patch };
            for (const key of Object.keys(next)) if (next[key] === null) delete next[key];
            states[id] = next;
          };
          apply(localStates);
          watchers.get('states/member')?.({ val: () => localStates });
          const commit = () => {
            fake.writes.push([path, patch]);
            apply(fake.states);
            resolve();
          };
          if (status.networkConnected) commit(); else held.push(commit);
        }),
      },
      'src/lib/householdSession.ts': {
        hasCompleteFirebaseConfig: () => true,
        FirebaseHouseholdSession: class { constructor() { return session; } },
      },
    });
    ui.mountFeedUi({ householdId: 'household' });
  }, { compiled: bundle, data, storedStates: states, connection, failBodies });
}

const serverStates = (page: Page): Promise<Record<string, any>> => page.evaluate(() => (window as any).feed.states);
const article = (page: Page) => page.locator('#articles article');

test('signed-out visitors see only sign-in, and signing out clears content', async ({ page }) => {
  await mountFeed(page, { connection: 'signed-out' });
  await expect(page.getByRole('button', { name: '使用 Google 登录' })).toBeVisible();
  await expect(page.locator('#feed')).toBeHidden();
  await expect(page.locator('#tabs')).toBeHidden();

  await page.evaluate(() => (window as any).feed.setStatus({ connection: 'connected', uid: 'member', networkConnected: true }));
  await expect(page.locator('.card')).toHaveCount(4);
  await page.evaluate(() => (window as any).feed.setStatus({ connection: 'signed-out', uid: undefined }));
  await expect(page.locator('.card, article')).toHaveCount(0);
  await expect(page.locator('#gate')).toBeVisible();
});

test('three tabs, topic spacing, expired hidden, no outline, and on-demand body fetch', async ({ page }) => {
  await mountFeed(page);
  // Default tab is 短的 (4 unread short items; expired item is hidden)
  await expect(page.getByRole('tab', { name: /短的/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: /短的/ })).toContainText('4');
  await expect(page.getByRole('tab', { name: /长的/ })).toContainText('2');
  // No date heading or daily copy
  await expect(page.locator('#feed')).not.toContainText('今天没了');
  // Expired card is absent
  await expect(page.locator('[data-id="2026-01-02-expired"]')).toHaveCount(0);
  // Same-topic cards (short-a, short-b both 题材甲) are separated by short-c (题材乙)
  const order = await page.locator('#cards .card').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.id));
  expect(order).toEqual(['2026-01-02-short-a', '2026-01-02-short-c', '2026-01-02-short-b', '2026-01-02-puzzle-short']);
  // No bodies downloaded on initial load
  expect(await page.evaluate(() => (window as any).feed.bodyFetches)).toEqual([]);

  // Switch to 长的: long-a (9 min) and long-b (5 min post), no outline on long card
  await page.getByRole('tab', { name: /长的/ }).tap();
  await expect(page.locator('#cards .card')).toHaveCount(2);
  await expect(page.locator('.outline')).toHaveCount(0);
});

test('body download failure shows error and retries cleanly', async ({ page }) => {
  await mountFeed(page, { failBodies: ['2026-01-02-short-a'] });
  await page.locator('[data-id="2026-01-02-short-a"] .card-link').tap();
  await expect(article(page).locator('.load-error')).toContainText('正文下载失败');
  // Not marked read when body failed to load
  expect((await serverStates(page))['2026-01-02-short-a']).toBeUndefined();

  await page.evaluate(() => (window as any).feed.failBody('2026-01-02-short-a', false));
  await article(page).getByRole('button', { name: '重试' }).tap();
  await expect(article(page).locator('.body')).toContainText('这是一段编造的正文');
  await expect.poll(async () => (await serverStates(page))['2026-01-02-short-a']?.status).toBe('read');
});

test('short marks read on open, puzzle marks read on answer, removed only on return', async ({ page }) => {
  await mountFeed(page);
  // Open short-a: marked read immediately in state, stays open while reading, removed on back
  await page.locator('[data-id="2026-01-02-short-a"] .card-link').tap();
  await expect(article(page).locator('h1')).toHaveText('编造的短帖甲');
  await expect(page.locator('#progress')).toBeHidden();
  await expect.poll(async () => (await serverStates(page))['2026-01-02-short-a']?.status).toBe('read');
  await expect(article(page)).toBeVisible();
  await page.locator('#back').tap();
  await expect(page.locator('[data-id="2026-01-02-short-a"]')).toHaveCount(0);
  await expect(page.getByRole('tab', { name: /短的/ })).toContainText('3');

  // Open puzzle: opening hint does NOT mark read; opening answer DOES mark read
  await page.locator('[data-id="2026-01-02-puzzle-short"] .card-link').tap();
  await article(page).getByText('提示', { exact: true }).tap();
  await expect(article(page).getByText('样例提示')).toBeVisible();
  expect((await serverStates(page))['2026-01-02-puzzle-short']).toBeUndefined();
  await page.locator('#back').tap();
  await expect(page.locator('[data-id="2026-01-02-puzzle-short"]')).toHaveCount(1);

  await page.locator('[data-id="2026-01-02-puzzle-short"] .card-link').tap();
  await article(page).getByText('答案', { exact: true }).tap();
  await expect(article(page).getByText('样例答案')).toBeVisible();
  await expect.poll(async () => (await serverStates(page))['2026-01-02-puzzle-short']?.status).toBe('read');
  await page.locator('#back').tap();
  await expect(page.locator('[data-id="2026-01-02-puzzle-short"]')).toHaveCount(0);
});

test('next article follows the list order, skips read ones, and back returns to the list', async ({ page }) => {
  await mountFeed(page);
  const next = article(page).locator('.next');
  const order = await page.locator('#cards [data-id]').evaluateAll((cards) => cards.map((card) => (card as HTMLElement).dataset.id));
  // Start from the second card: the rest of the list comes first, then it wraps to the skipped one.
  await page.locator(`[data-id="${order[1]}"] .card-link`).tap();
  for (const id of [order[2], order[3], order[0]]) {
    await next.tap();
    await expect(page.locator(`#articles article[data-id="${id}"] .feedback`)).toBeVisible();
    expect(await page.evaluate(() => scrollY)).toBe(0);
    const answer = article(page).getByText('答案', { exact: true });
    if (await answer.count()) await answer.tap();
  }
  await expect(next).toHaveCount(0);
  await expect(article(page).locator('.next-none')).toHaveText('短的都看完了。');
  await page.locator('#back').tap();
  await expect(page.locator('#feed')).toBeVisible();
  await expect(page.locator('#cards [data-id]')).toHaveCount(0);
});

test('long article pins as 接着读 while in progress, resumes, and marks read at bottom', async ({ page }) => {
  await mountFeed(page);
  await page.getByRole('tab', { name: /长的/ }).tap();
  await page.locator('[data-id="2026-01-02-long-b"] .card-link').tap();
  await expect(article(page).locator('.body')).toContainText('这是一段编造的正文');
  await expect(page.locator('#progress')).not.toHaveAttribute('hidden', '');
  // Scroll partway down long-b (lower publishedAt than long-a)
  await page.evaluate(() => scrollTo(0, 500));
  await expect(page.locator('#progress')).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('feed:reading'))).toContain('2026-01-02-long-b');
  await page.locator('#back').tap();

  // long-b is now pinned at the top with 接着读 badge
  const ids = await page.locator('#cards .card').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.id));
  expect(ids[0]).toBe('2026-01-02-long-b');
  await expect(page.locator('[data-id="2026-01-02-long-b"] .resume')).toHaveText('接着读');

  // Reopen -> resumes at 500, then scroll to bottom -> marked read and removed on back
  await page.locator('[data-id="2026-01-02-long-b"] .card-link').tap();
  await expect(page.locator('#resume')).toBeVisible();
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(async () => (await serverStates(page))['2026-01-02-long-b']?.status).toBe('read');
  await page.locator('#back').tap();
  await expect(page.locator('[data-id="2026-01-02-long-b"]')).toHaveCount(0);
});

test('dismiss removes card with undo toast, and dismissed item can be restored from 看过', async ({ page }) => {
  await mountFeed(page);
  await page.locator('[data-dismiss="2026-01-02-short-a"]').tap();
  await expect(page.locator('[data-id="2026-01-02-short-a"]')).toHaveCount(0);
  await expect(page.locator('#toast')).toBeVisible();
  await expect.poll(async () => (await serverStates(page))['2026-01-02-short-a']?.status).toBe('dismissed');

  // Undo restores immediately
  await page.locator('#toast button').tap();
  await expect(page.locator('[data-id="2026-01-02-short-a"]')).toHaveCount(1);
  await expect.poll(async () => (await serverStates(page))['2026-01-02-short-a']?.status).toBeUndefined();

  // Dismiss again and restore from 看过 tab
  await page.locator('[data-dismiss="2026-01-02-short-a"]').tap();
  await page.getByRole('tab', { name: '看过' }).tap();
  await expect(page.locator('[data-id="2026-01-02-short-a"]')).toHaveCount(1);
  await page.locator('[data-restore="2026-01-02-short-a"]').tap();
  await expect(page.locator('[data-id="2026-01-02-short-a"]')).toHaveCount(0);
  await page.getByRole('tab', { name: /短的/ }).tap();
  await expect(page.locator('[data-id="2026-01-02-short-a"]')).toHaveCount(1);
});

test('three icon-only rating buttons (select/change/undo) and note below them, shown in 看过', async ({ page }) => {
  await mountFeed(page);
  await page.locator('[data-id="2026-01-02-short-b"] .card-link').tap();
  const bad = article(page).getByRole('button', { name: '差', exact: true });
  const good = article(page).getByRole('button', { name: '好', exact: true });
  const great = article(page).getByRole('button', { name: '很好', exact: true });
  const write = article(page).getByRole('button', { name: '写一句话' });

  // Icon-only: no visible text inside rating buttons
  for (const btn of [bad, good, great]) {
    expect((await btn.textContent())?.trim()).toBe('');
    const box = await btn.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(48);
  }
  // 写一句话 is below the rating row, not beside them
  const [greatBox, writeBox] = await Promise.all([great.boundingBox(), write.boundingBox()]);
  expect(writeBox!.y).toBeGreaterThanOrEqual(greatBox!.y + greatBox!.height);

  // Select -> change -> undo -> select again
  await bad.tap();
  await expect(bad).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await serverStates(page))['2026-01-02-short-b']?.rating).toBe('bad');
  await great.tap();
  await expect(great).toHaveAttribute('aria-pressed', 'true');
  await expect(bad).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await serverStates(page))['2026-01-02-short-b']?.rating).toBe('great');
  await great.tap();
  await expect(great).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await serverStates(page))['2026-01-02-short-b']?.rating).toBeUndefined();
  await good.tap();
  await expect.poll(async () => (await serverStates(page))['2026-01-02-short-b']?.rating).toBe('good');

  // Note
  await write.tap();
  await article(page).locator('textarea').fill('编造的一句话');
  await article(page).getByRole('button', { name: '写好了' }).tap();
  await expect.poll(async () => (await serverStates(page))['2026-01-02-short-b']?.note).toBe('编造的一句话');

  // Appears in 看过 with rating shown
  await page.locator('#back').tap();
  await page.getByRole('tab', { name: '看过' }).tap();
  await expect(page.locator('[data-id="2026-01-02-short-b"] .rating-tag')).toHaveText('好');
});

test('offline edits survive reload and sync on reconnect', async ({ page }) => {
  await mountFeed(page);
  await page.locator('[data-id="2026-01-02-short-a"] .card-link').tap();
  // The theme button stays centred even when a short article hides the contents button.
  await expect(page.locator('#bar')).toBeVisible();
  const bar = (await page.locator('#bar .row').boundingBox())!;
  const theme = (await page.locator('#bar [data-theme-toggle]').boundingBox())!;
  expect(Math.abs(theme.x + theme.width / 2 - bar.x - bar.width / 2)).toBeLessThan(2);
  await page.evaluate(() => (window as any).feed.setStatus({ networkConnected: false }));
  await article(page).getByRole('button', { name: '很好', exact: true }).tap();
  await expect(article(page).locator('.ack')).toContainText('现在没联网');

  // Reload while still having queued rating; server has no newer rating -> flushed on mount
  await page.reload();
  await mountFeed(page);
  await expect.poll(async () => (await serverStates(page))['2026-01-02-short-a']?.rating).toBe('great');

  // Reconnect while page stays open
  await page.locator('[data-id="2026-01-02-short-c"] .card-link').tap();
  await page.evaluate(() => (window as any).feed.setStatus({ networkConnected: false }));
  await article(page).getByRole('button', { name: '好', exact: true }).tap();
  await expect(article(page).locator('.ack')).toContainText('现在没联网');
  await page.evaluate(() => (window as any).feed.reconnect());
  await expect.poll(async () => (await serverStates(page))['2026-01-02-short-c']?.rating).toBe('good');
  await expect(article(page).locator('.ack')).not.toContainText('没联网');
});

test('outdated offline field does not overwrite newer server field while newer fields still merge', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('feed:state-outbox:member', JSON.stringify({
      '2026-01-02-short-c': {
        rating: { value: 'bad', at: 5 },
        note: { value: '离线补发的一句', at: 7 },
      },
    }));
  });
  await mountFeed(page, {
    states: { '2026-01-02-short-c': { status: 'read', statusAt: 10, rating: 'great', ratingAt: 10 } },
  });
  await expect.poll(async () => (await serverStates(page))['2026-01-02-short-c']).toMatchObject({
    status: 'read',
    rating: 'great',
    note: '离线补发的一句',
  });
});

test('light and dark themes work and have no horizontal overflow at 393x852', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await mountFeed(page);
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(234, 223, 196)');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('#feed [data-theme-toggle]').tap();
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(16, 23, 25)');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
