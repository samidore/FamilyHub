import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { compileUiModules, loadUiModule } from './helpers/uiModules.mjs';

test.use({ viewport: { width: 393, height: 852 }, hasTouch: true });

const paragraphs = (count: number) => '<p>这是一段编造的正文，只用来把页面撑长。</p>'.repeat(count);
const sample = async (date = '2026-01-02') => ({
  date,
  titleFont: (await readFile('node_modules/katex/dist/fonts/KaTeX_Size3-Regular.woff2')).toString('base64'),
  items: [
    { slug: 'sample-short', kind: 'short', topic: '样例', minutes: 1, explore: true, title: ['编造', '的', '短帖', '，', '只有', '一句'], hook: '短帖 <b>引子</b>', html: paragraphs(2) },
    { slug: 'sample-long', kind: 'long', topic: '样例', minutes: 9, explore: false, title: ['编造', '的', '长文'], hook: '长文引子',
      html: ['第一节', '第二节', '第三节'].map((title) => `<h2>${title}</h2>${paragraphs(30)}`).join(''),
      sources: [{ title: '样例来源', url: 'https://example.com/?a=1&b=2' }] },
    { slug: 'sample-puzzle', kind: 'puzzle', topic: '样例', minutes: 3, explore: false, title: ['编造', '的', '题'], hook: '题的引子',
      html: paragraphs(1), hint: '<p>样例提示</p>', answer: '<p>样例答案</p>' },
  ],
});

/** Mounts the real UI over a fake database whose writes can be left hanging, as they are without a network. */
async function mountFeed(page: Page, { server = {}, connection = 'connected' }: { server?: Record<string, unknown>; connection?: string } = {}) {
  await page.route('**/_astro/*.js', (route) => route.abort());
  await page.goto('feed/');
  const bundle = await compileUiModules('src/lib/feedUi.ts');
  await page.addScriptTag({ content: `window.loadUiModule = ${loadUiModule.toString()}` });
  await page.evaluate(({ compiled, stored, connection }) => {
    const root = 'households/household/feed/';
    const watchers = new Map<string, (snapshot: { val: () => unknown }) => void>();
    let held: (() => void)[] = [];
    let status: Record<string, unknown> = connection === 'connected'
      ? { connection, uid: 'member', email: 'member@example.test', label: '家庭已连接', networkConnected: true }
      : { connection, label: '需要登录' };
    let listener: (next: unknown) => void = () => {};
    const values = (path: string) => Object.fromEntries(Object.entries(fake.server)
      .filter(([key]) => key.startsWith(`${path}/`)).map(([key, value]) => [key.slice(path.length + 1), value]));
    const fake = (window as any).feed = {
      server: stored, writes: [] as unknown[],
      publish: (batch: unknown) => watchers.get('batch')!({ val: () => batch }),
      setStatus(next: Record<string, unknown>) { status = { ...status, ...next }; listener(status); },
      reconnect() { fake.setStatus({ networkConnected: true }); held.forEach((run) => run()); held = []; },
    };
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
          if (path !== 'batch') queueMicrotask(() => success({ val: () => values(path) }));
          return () => watchers.delete(path);
        },
        set: (path: string, value: unknown) => new Promise<void>((resolve) => {
          const commit = () => {
            fake.writes.push([path, value]);
            if (value) fake.server[path] = value; else delete fake.server[path];
            const day = path.slice(0, path.lastIndexOf('/'));
            watchers.get(day)?.({ val: () => values(day) });
            resolve();
          };
          if (status.networkConnected) commit(); else held.push(commit);
        }),
      },
      'src/lib/householdSession.ts': { hasCompleteFirebaseConfig: () => true, FirebaseHouseholdSession: class { constructor() { return session; } } },
    });
    ui.mountFeedUi({ householdId: 'household' });
  }, { compiled: bundle, stored: server, connection });
}
const publish = async (page: Page, date?: string) => page.evaluate((batch) => (window as any).feed.publish(batch), await sample(date));
const server = (page: Page): Promise<Record<string, any>> => page.evaluate(() => (window as any).feed.server);
const article = (page: Page) => page.locator('article:not([hidden])');
const key = (slug: string, date = '2026-01-02') => `feedback/member/${date}/${slug}`;

test('signed-out visitors see only the sign-in entry, and signing out removes the content', async ({ page }) => {
  await mountFeed(page, { connection: 'signed-out' });
  await expect(page.getByRole('button', { name: '使用 Google 登录' })).toBeVisible();
  await expect(page.locator('#feed, #bar')).toHaveCount(2);
  await expect(page.locator('#feed')).toBeHidden();
  await expect(page.locator('#bar')).toBeHidden();

  await page.evaluate(() => (window as any).feed.setStatus({ connection: 'connected', uid: 'member', networkConnected: true }));
  await publish(page);
  await expect(page.locator('.card')).toHaveCount(3);
  await page.evaluate(() => (window as any).feed.setStatus({ connection: 'signed-out', uid: undefined }));
  await expect(page.locator('.card, article')).toHaveCount(0);
  await expect(page.locator('#gate')).toBeVisible();
});

test('the feed shows the batch, and each kind of item opens its reading page', async ({ page }) => {
  await mountFeed(page);
  await publish(page);
  await expect(page.locator('.day')).toContainText('1 月 2 日');
  await expect(page.locator('.day')).toContainText('今天 3 条');
  await expect(page.locator('.end')).toContainText('今天没了');
  await expect(page.locator('.card.short .hook')).toHaveText('短帖 <b>引子</b>');
  await expect(page.locator('.card.long .outline li')).toHaveText(['第一节', '第二节', '第三节']);

  await page.locator('.card.puzzle').tap();
  await expect(article(page).locator('h1')).toHaveText('编造的题');
  await expect(article(page).locator('details[open]')).toHaveCount(0);
  await article(page).getByText('提示', { exact: true }).tap();
  await expect(article(page).getByText('样例提示')).toBeVisible();
  await expect(article(page).getByText('样例答案')).toBeHidden();
  await page.locator('#back').tap();
  await expect(page.locator('.card.puzzle .state')).toHaveText('看过');
});

test('a post shows its first photo on the card and fits photos to the reading page', async ({ page }) => {
  await mountFeed(page);
  const batch = await sample();
  const photo = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1000' height='700'/%3E";
  await page.evaluate((next) => (window as any).feed.publish(next), {
    ...batch,
    items: [{ slug: 'sample-post', kind: 'post', topic: '样例', minutes: 1, explore: false, title: ['编造', '的', '帖子'], hook: '帖子引子',
      html: `<figure><img alt="样例图" src="${photo}"><figcaption>样例图注</figcaption></figure>` }, ...batch.items],
  });
  await expect(page.locator('.cover')).toHaveCount(1);
  await expect(page.locator('.card.post .meta b')).toHaveText('帖子');
  const [card, cover] = await Promise.all(['.card.post', '.cover'].map((selector) => page.locator(selector).boundingBox()));
  expect(cover!.width).toBeCloseTo(card!.width, 0);
  await page.locator('.card.post').tap();
  await expect(article(page).getByAltText('样例图')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('back returns to the same place and a long article resumes', async ({ page }) => {
  await mountFeed(page);
  await publish(page);
  await page.locator('.card.long').scrollIntoViewIfNeeded();
  await page.evaluate(() => scrollTo(0, 180));
  const before = await page.evaluate(() => scrollY);
  expect(before).toBeGreaterThan(0);
  await page.locator('.card.long').tap();
  await page.locator('#toc-open').tap();
  await page.locator('#toc button').nth(1).tap();
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(300);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('feed:reading'))).toContain('"section":1');
  const middle = await page.evaluate(() => scrollY);
  await page.goBack();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(before);
  await expect(page.locator('.outline .here')).toHaveText('第二节');
  await page.locator('.card.long').tap();
  await expect(page.locator('#resume')).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBe(middle);
  await page.getByRole('button', { name: '从头看' }).tap();
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test('feedback saves, changes and undoes, and shows what another device stored', async ({ page }) => {
  await mountFeed(page, { server: { [key('sample-puzzle')]: { pick: '早知道了', at: 5 } } });
  await publish(page);
  await expect(page.locator('.card.puzzle .state')).toHaveText('早知道了');
  await page.locator('.card.short').tap();
  const pick = (name: string) => article(page).getByRole('button', { name, exact: true });
  await pick('想看深的').tap();
  await expect.poll(async () => (await server(page))[key('sample-short')]?.pick).toBe('想看深的');
  await pick('没意思').tap();
  await expect(article(page).locator('[aria-pressed=true]')).toHaveText('没意思');
  await pick('写一句话').tap();
  await article(page).locator('textarea').fill('编造的一句话');
  await pick('写好了').tap();
  await expect.poll(async () => (await server(page))[key('sample-short')]).toMatchObject({ pick: '没意思', note: '编造的一句话' });
  await expect(article(page).locator('.ack')).toContainText('你写的：编造的一句话');
  await pick('没意思').tap();
  await pick('改这句话').tap();
  await pick('删掉').tap();
  await expect.poll(async () => key('sample-short') in await server(page)).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem('feed:outbox:member'))).toBe('{}');
});

test('feedback given offline survives a reload and is sent afterwards', async ({ page }) => {
  await mountFeed(page);
  await publish(page);
  await page.locator('.card.short').tap();
  await page.evaluate(() => (window as any).feed.setStatus({ networkConnected: false }));
  await article(page).getByRole('button', { name: '想看深的' }).tap();
  await expect(article(page).locator('.ack')).toContainText('现在没联网，连上后自动存。');
  expect(await server(page)).toEqual({});

  await page.reload();
  await mountFeed(page);
  await publish(page);
  await expect.poll(async () => (await server(page))[key('sample-short')]?.pick).toBe('想看深的');

  // Connection comes back while the page is still open.
  await page.locator('.card.short').tap();
  await page.evaluate(() => (window as any).feed.setStatus({ networkConnected: false }));
  await article(page).getByRole('button', { name: '早知道了' }).tap();
  await page.evaluate(() => (window as any).feed.reconnect());
  await expect.poll(async () => (await server(page))[key('sample-short')].pick).toBe('早知道了');
  await expect(article(page).locator('.ack')).not.toContainText('没联网');
});

test('an outdated offline edit does not replace a later one from another device', async ({ page }) => {
  await page.addInitScript((path) => localStorage.setItem('feed:outbox:member', JSON.stringify({ [path]: { pick: '没意思', at: 5 } })), '2026-01-02/sample-short');
  await mountFeed(page, { server: { [key('sample-short')]: { pick: '想看深的', at: 9 } } });
  await publish(page);
  await expect(page.locator('.card.short .state')).toHaveText('想看深的');
  expect(await page.evaluate(() => (window as any).feed.writes)).toEqual([]);
});

test('a batch published while reading waits until the reader returns to the feed', async ({ page }) => {
  await mountFeed(page);
  await publish(page);
  await page.locator('.card.short').tap();
  await publish(page, '2026-01-03');
  await expect(article(page)).toHaveCount(1);
  await page.locator('#back').tap();
  await expect(page.locator('#feed-date')).toHaveText('1 月 3 日');
  await page.locator('.card.short').tap();
  await article(page).getByRole('button', { name: '想看深的' }).tap();
  await expect.poll(async () => Object.keys(await server(page))).toEqual([key('sample-short', '2026-01-03')]);
});

test('colors follow the system setting', async ({ page }) => {
  await page.goto('feed/');
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.emulateMedia({ colorScheme: 'light' });
  expect(await background()).toBe('rgb(234, 223, 196)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(background).toBe('rgb(16, 23, 25)');
});

test('the chosen theme overrides the system and survives a reload', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await mountFeed(page);
  await publish(page);
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  expect(await theme()).toBe('dark');
  await page.locator('#feed [data-theme-toggle]').tap();
  expect(await theme()).toBe('light');
  await page.reload();
  expect(await theme()).toBe('light');

  await mountFeed(page);
  await publish(page);
  await page.locator('.card.long').tap();
  await page.locator('#bar [data-theme-toggle]').tap();
  expect(await theme()).toBe('dark');
});
