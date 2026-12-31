/** Mounts the private feed page: household sign-in, card inventory, on-demand bodies, and per-member state.
 * Reads: households/<householdId>/feed/{titleFont,cards,bodies/<id>,states/<uid>} (RTDB) */
import { get as dbGet, onValue, ref } from 'firebase/database';
import { createStateSync, type StateSync } from './feedFeedback.ts';
import { bindFeedback } from './feedFeedbackUi.ts';
import { createReader } from './feedReader.ts';
import { isExpired, isLong, type FeedBody, type FeedCard, type FeedTab } from './feedSchema.ts';
import { cardsListHtml, orderHistory, orderLongUnread, orderUnread } from './feedView.ts';
import {
  FirebaseHouseholdSession,
  hasCompleteFirebaseConfig,
  type FirebaseConfig,
  type HouseholdSessionStatus,
} from './householdSession.ts';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const TOAST_MS = 5000;

function createFeed(
  isOnline: () => boolean,
  fetchBody: (id: string) => Promise<FeedBody | null>,
) {
  let sync: StateSync | undefined;
  let cards: Record<string, FeedCard> = {};
  let cardsLoaded = false;
  let tab: FeedTab = 'short';
  let font: FontFace | undefined;
  let fontSource = '';
  let toastTimer = 0;
  let undoId = '';
  /** Unread ids in the order last listed, so 下一篇 follows what the reader saw. */
  let queue: string[] = [];
  const bodyCache = new Map<string, FeedBody>();

  const toast = byId('toast');
  const cardsEl = byId('cards');
  const tabButtons = [...document.querySelectorAll<HTMLButtonElement>('#tabs [data-tab]')];

  const visibleCards = () => Object.values(cards).filter((card) => !isExpired(card));
  const isUnread = (card: FeedCard) => {
    const status = sync?.get(card.id)?.status;
    return status !== 'read' && status !== 'dismissed';
  };

  function hideToast() {
    window.clearTimeout(toastTimer);
    undoId = '';
    toast.hidden = true;
  }

  function showUndoToast(id: string) {
    window.clearTimeout(toastTimer);
    undoId = id;
    toast.hidden = false;
    toastTimer = window.setTimeout(hideToast, TOAST_MS);
  }

  function nextUnread(id: string): FeedCard | undefined {
    const long = isLong(cards[id]);
    const candidates = visibleCards().filter((card) => card.id !== id && isLong(card) === long && isUnread(card));
    const at = queue.indexOf(id);
    const listed = at === -1 ? [] : [...queue.slice(at + 1), ...queue.slice(0, at)];
    return listed.map((next) => candidates.find((card) => card.id === next)).find(Boolean)
      ?? (long ? orderLongUnread(candidates, reader.inProgressIds()) : orderUnread(candidates))[0];
  }

  function renderList() {
    if (!sync || !cardsLoaded) return;
    const all = visibleCards();
    const unreadShort = all.filter((card) => !isLong(card) && isUnread(card));
    const unreadLong = all.filter((card) => isLong(card) && isUnread(card));
    const inProgress = reader.inProgressIds();

    for (const button of tabButtons) {
      const name = button.dataset.tab as FeedTab;
      button.setAttribute('aria-selected', String(name === tab));
      const badge = button.querySelector('.count');
      if (badge) badge.textContent = String(name === 'short' ? unreadShort.length : unreadLong.length);
    }

    const list = tab === 'short'
      ? orderUnread(unreadShort)
      : tab === 'long'
        ? orderLongUnread(unreadLong, inProgress)
        : orderHistory(all, (id) => sync?.get(id));

    queue = tab === 'history' ? [] : list.map((card) => card.id);
    cardsEl.innerHTML = cardsListHtml(tab, list, inProgress, (id) => sync?.get(id));
  }

  const reader = createReader({
    getCard: (id) => {
      const card = cards[id];
      return card && !isExpired(card) ? card : undefined;
    },
    getTab: () => tab,
    getNext: nextUnread,
    async loadBody(id) {
      const cached = bodyCache.get(id);
      if (cached) return cached;
      const body = await fetchBody(id);
      if (body) bodyCache.set(id, body);
      return body;
    },
    onMarkRead(id) {
      if (!sync) return;
      if (sync.get(id)?.status !== 'read') sync.save(id, { status: 'read' });
    },
    onBindFeedback(article, id, clearProgress) {
      return bindFeedback(article, id, sync!, isOnline, clearProgress);
    },
    onFeed: renderList,
  });

  for (const button of tabButtons) {
    button.addEventListener('click', () => {
      const next = button.dataset.tab as FeedTab;
      if (next === tab) return;
      tab = next;
      hideToast();
      renderList();
      reader.restoreTabScroll();
    });
  }

  cardsEl.addEventListener('click', (event) => {
    const target = event.target as Element;
    const dismiss = target.closest<HTMLButtonElement>('[data-dismiss]');
    if (dismiss && sync) {
      const id = dismiss.dataset.dismiss!;
      sync.save(id, { status: 'dismissed' });
      showUndoToast(id);
      return;
    }
    const restore = target.closest<HTMLButtonElement>('[data-restore]');
    if (restore && sync) {
      sync.save(restore.dataset.restore!, { status: null });
    }
  });

  toast.querySelector('button')!.addEventListener('click', () => {
    if (undoId && sync) sync.save(undoId, { status: null });
    hideToast();
  });

  return {
    onStateChange() {
      if (reader.isReading()) reader.paintFeedback();
      else renderList();
    },
    start(next: StateSync) {
      sync = next;
    },
    async setFont(base64: string) {
      if (!base64 || base64 === fontSource) return;
      const nextFont = new FontFace('Marker', `url(data:font/woff2;base64,${base64})`);
      await nextFont.load();
      if (!sync) return;
      if (font) document.fonts.delete(font);
      document.fonts.add(font = nextFont);
      fontSource = base64;
    },
    setCards(next: Record<string, FeedCard>) {
      const first = !cardsLoaded;
      cards = next;
      cardsLoaded = true;
      bodyCache.clear();
      byId('gate').hidden = true;
      if (first) reader.show();
      else if (!reader.isReading()) renderList();
    },
    clear() {
      sync?.dispose();
      sync = undefined;
      cards = {};
      cardsLoaded = false;
      tab = 'short';
      bodyCache.clear();
      hideToast();
      reader.hide();
      cardsEl.replaceChildren();
      byId('gate').hidden = false;
    },
    flush: () => sync?.flush(),
  };
}

export function mountFeedUi(config: Partial<FirebaseConfig>) {
  const signIn = byId<HTMLButtonElement>('feed-sign-in');
  const refresh = byId<HTMLButtonElement>('feed-refresh-access');
  const signOut = byId<HTMLButtonElement>('feed-sign-out');
  const say = (text: string) => { byId('feed-message').textContent = text; };
  if (!hasCompleteFirebaseConfig(config)) { say('FamilyHub 的 Firebase 配置不完整，读不到内容。'); return; }

  const session = new FirebaseHouseholdSession(config);
  const feed = createFeed(
    () => session.getStatus().networkConnected === true,
    async (id) => {
      const snapshot = await dbGet(ref(session.database, `households/${config.householdId}/feed/bodies/${id}`));
      return snapshot.val() as FeedBody | null;
    },
  );
  let connectedUid = '';
  let wasOnline = false;
  let stops: (() => void)[] = [];

  const stopAll = () => {
    stops.forEach((stop) => stop());
    stops = [];
  };

  const listen = (uid: string) => {
    say('正在读取内容…');
    feed.start(createStateSync(session.database, config.householdId, uid, () => feed.onStateChange()));
    stops.push(
      onValue(ref(session.database, `households/${config.householdId}/feed/titleFont`), (snapshot) => {
        const value = snapshot.val();
        if (typeof value === 'string') void feed.setFont(value).catch(() => {});
      }),
      onValue(ref(session.database, `households/${config.householdId}/feed/cards`), (snapshot) => {
        const value = (snapshot.val() ?? {}) as Record<string, FeedCard>;
        feed.setCards(value);
      }, () => say('内容读取失败，刷新页面再试。')),
    );
  };

  const show = (status: HouseholdSessionStatus) => {
    const connected = status.connection === 'connected' && Boolean(status.uid);
    const online = status.networkConnected === true;
    signIn.hidden = !(status.connection === 'signed-out' || (status.connection === 'error' && !status.email));
    refresh.hidden = !(status.connection === 'pending' || (status.connection === 'error' && Boolean(status.email)));
    signOut.hidden = connected || !status.email;
    if (!connected) {
      stopAll();
      connectedUid = '';
      wasOnline = false;
      feed.clear();
      say(status.error || status.label);
    } else if (connectedUid !== status.uid) {
      connectedUid = status.uid!;
      wasOnline = online;
      listen(connectedUid);
    } else {
      if (online && !wasOnline) feed.flush();
      wasOnline = online;
      feed.onStateChange();
    }
  };

  const act = (button: HTMLButtonElement, action: () => Promise<void>) => button.addEventListener('click', () => {
    button.disabled = true;
    void action().catch(() => {}).finally(() => { button.disabled = false; });
  });
  act(signIn, () => session.signInWithGoogle());
  act(refresh, () => session.refreshAccess());
  act(signOut, () => session.signOut());
  session.subscribe(show);
  void session.ready.catch((error: Error) => say(error.message));
  document.addEventListener('visibilitychange', () => { if (document.hidden) feed.flush(); });
}
