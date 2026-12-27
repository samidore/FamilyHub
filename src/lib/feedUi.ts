/** Mounts the private feed page: household sign-in, the latest batch, and this member's feedback.
 * Reads: households/<householdId>/feed/batch (RTDB) */
import { onValue, ref } from 'firebase/database';
import { createFeedbackSync, type FeedbackSync } from './feedFeedback.ts';
import { bindFeedback } from './feedFeedbackUi.ts';
import { createReader } from './feedReader.ts';
import type { FeedBatch } from './feedSchema.ts';
import { articlesHtml, batchHeading, cardsHtml } from './feedView.ts';
import { FirebaseHouseholdSession, hasCompleteFirebaseConfig, type FirebaseConfig, type HouseholdSessionStatus } from './householdSession.ts';

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Renders batches; one that arrives while an article is open waits until the reader is back on the feed. */
function createFeed(isOnline: () => boolean) {
  let sync: FeedbackSync | undefined;
  let waiting: FeedBatch | undefined;
  let font: FontFace | undefined;
  let paints: (() => void)[] = [];

  const paintCards = () => {
    for (const card of document.querySelectorAll<HTMLElement>('#cards .card')) {
      const feedback = sync?.get(card.dataset.slug!);
      reader.paintCard(card, feedback?.pick ?? (feedback?.note ? '写了一句' : ''));
    }
  };
  const paint = () => { paintCards(); paints.forEach((run) => run()); };
  const reader = createReader({ onFeed: () => { if (waiting) void render(waiting); else paintCards(); } });

  async function render(batch: FeedBatch) {
    waiting = undefined;
    const nextFont = new FontFace('Marker', `url(data:font/woff2;base64,${batch.titleFont})`);
    // Titles change height with the font, so it has to be in before a scroll position is restored.
    await nextFont.load();
    if (!sync) return;
    if (font) document.fonts.delete(font);
    document.fonts.add(font = nextFont);
    get('feed-date').textContent = batchHeading(batch.date);
    for (const count of document.querySelectorAll('[data-feed-count]')) count.textContent = String(batch.items.length);
    get('cards').innerHTML = cardsHtml(batch);
    get('articles').innerHTML = articlesHtml(batch);
    const active = sync;
    active.watch(batch.date);
    paints = [...document.querySelectorAll<HTMLElement>('#articles article')].map((article) => bindFeedback(article, active, isOnline));
    get('gate').hidden = true;
    reader.show(batch.date);
  }

  return {
    paint,
    start(next: FeedbackSync) { sync = next; },
    async receive(batch: FeedBatch) { if (reader.isReading()) waiting = batch; else await render(batch); },
    clear() {
      sync?.dispose();
      sync = waiting = undefined;
      paints = [];
      reader.hide();
      get('cards').replaceChildren();
      get('articles').replaceChildren();
      get('gate').hidden = false;
    },
    flush: () => sync?.flush(),
  };
}

export function mountFeedUi(config: Partial<FirebaseConfig>) {
  const signIn = get<HTMLButtonElement>('feed-sign-in');
  const refresh = get<HTMLButtonElement>('feed-refresh-access');
  const signOut = get<HTMLButtonElement>('feed-sign-out');
  const say = (text: string) => { get('feed-message').textContent = text; };
  if (!hasCompleteFirebaseConfig(config)) { say('FamilyHub 的 Firebase 配置不完整，读不到内容。'); return; }

  const session = new FirebaseHouseholdSession(config);
  const feed = createFeed(() => session.getStatus().networkConnected === true);
  let connectedUid = '';
  let stop: (() => void) | undefined;

  const listen = (uid: string) => {
    say('正在读取最新一批…');
    feed.start(createFeedbackSync(session.database, config.householdId, uid, feed.paint));
    stop = onValue(ref(session.database, `households/${config.householdId}/feed/batch`), (snapshot) => {
      const batch: FeedBatch | null = snapshot.val();
      if (!batch) { say('还没有内容，等第一批发布。'); return; }
      feed.receive(batch).catch(() => say('这一批显示不出来，刷新页面再试。'));
    }, () => say('内容读取失败，刷新页面再试。'));
  };
  const show = (status: HouseholdSessionStatus) => {
    const connected = status.connection === 'connected' && Boolean(status.uid);
    signIn.hidden = !(status.connection === 'signed-out' || (status.connection === 'error' && !status.email));
    refresh.hidden = !(status.connection === 'pending' || (status.connection === 'error' && Boolean(status.email)));
    signOut.hidden = connected || !status.email;
    if (!connected) {
      stop?.();
      stop = undefined;
      connectedUid = '';
      feed.clear();
      say(status.error || status.label);
    } else if (connectedUid !== status.uid) {
      connectedUid = status.uid!;
      listen(connectedUid);
    } else feed.paint();
  };

  const act = (button: HTMLButtonElement, action: () => Promise<void>) => button.addEventListener('click', () => {
    button.disabled = true;
    // The session has already put the failure in its status.
    void action().catch(() => {}).finally(() => { button.disabled = false; });
  });
  act(signIn, () => session.signInWithGoogle());
  act(refresh, () => session.refreshAccess());
  act(signOut, () => session.signOut());
  session.subscribe(show);
  void session.ready.catch((error: Error) => say(error.message));
  // Phones may drop a page once it is in the background, so a half-typed note goes out right away.
  document.addEventListener('visibilitychange', () => { if (document.hidden) feed.flush(); });
}
