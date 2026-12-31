/** Moves between the feed and on-demand reading pages (#id), remembering scroll positions locally.
 * Reads/Writes: localStorage feed:reading (JSON, per-item scroll y), sessionStorage feed:scroll (JSON, per-tab scroll y) */
import { isLong, type FeedBody, type FeedCard, type FeedTab } from './feedSchema.ts';
import { articleContentHtml, articleErrorHtml, articleMissingHtml, articleShellHtml } from './feedView.ts';

interface LocalProgress { y: number; section?: number }

export interface ReaderHooks {
  getCard: (id: string) => FeedCard | undefined;
  getTab: () => FeedTab;
  getNext: (id: string) => FeedCard | undefined;
  loadBody: (id: string) => Promise<FeedBody | null>;
  onMarkRead: (id: string) => void;
  onBindFeedback: (article: HTMLElement, id: string, clearProgress: () => void) => () => void;
  onFeed: () => void;
}

const READING = 'feed:reading';
const SCROLL = 'feed:scroll';
/** Shorter scroll offsets than this start over from the top. */
const RESUME_FROM = 300;

const find = <T extends HTMLElement>(selector: string, root: ParentNode = document) => root.querySelector<T>(selector)!;
const readJson = <T>(storage: Storage, key: string, fallback: T): T => {
  try { return JSON.parse(storage.getItem(key) ?? '') ?? fallback; } catch { return fallback; }
};

export function createReader(hooks: ReaderHooks) {
  const toc = find<HTMLDialogElement>('#toc');
  const resume = find('#resume');
  const articles = find('#articles');
  const progressBar = find('#progress');
  const tocOpen = find('#toc-open');
  let active = false;
  let currentId = '';
  let currentCard: FeedCard | null = null;
  let currentArticle: HTMLElement | null = null;
  let bodyLoaded = false;
  let paintFeedback: (() => void) | undefined;
  let fromFeed = false;
  let resumeTimer = 0;
  let openToken = 0;

  const readProgress = (): Record<string, LocalProgress> => readJson(localStorage, READING, {});
  const writeProgress = (next: Record<string, LocalProgress>) => localStorage.setItem(READING, JSON.stringify(next));
  const remember = (id: string, value: LocalProgress) => writeProgress({ ...readProgress(), [id]: value });
  const clearProgress = (id: string) => {
    const saved = readProgress();
    if (!(id in saved)) return;
    delete saved[id];
    writeProgress(saved);
  };
  const headings = () => (currentArticle ? [...currentArticle.querySelectorAll<HTMLElement>('.body h2')] : []);
  const sectionAt = () => headings().filter((heading) => heading.getBoundingClientRect().top < innerHeight * 0.4).length - 1;

  function markRead(id: string) {
    clearProgress(id);
    hooks.onMarkRead(id);
  }

  function track() {
    if (!active) return;
    if (!currentCard) {
      const saved = readJson<Record<string, number>>(sessionStorage, SCROLL, {});
      saved[hooks.getTab()] = scrollY;
      sessionStorage.setItem(SCROLL, JSON.stringify(saved));
      return;
    }
    if (!bodyLoaded || !currentArticle) return;
    const long = isLong(currentCard);
    if (!long) return;
    const bodyEl = currentArticle.querySelector<HTMLElement>('.body');
    if (!bodyEl) return;
    const end = bodyEl.getBoundingClientRect().bottom + scrollY - innerHeight;
    progressBar.style.transform = `scaleX(${end > 0 ? Math.min(1, scrollY / end) : 1})`;
    if (scrollY >= end - 4) {
      if (currentCard.kind !== 'puzzle') markRead(currentCard.id);
      else clearProgress(currentCard.id);
    } else if (scrollY > 0) {
      remember(currentCard.id, { y: scrollY, section: sectionAt() });
    }
  }

  async function loadAndRender(card: FeedCard, token: number) {
    const article = currentArticle;
    if (!article) return;
    const bodySlot = article.querySelector<HTMLElement>('.body')!;
    bodySlot.innerHTML = '<p class="load-state" role="status">正在加载正文…</p>';
    try {
      const body = await hooks.loadBody(card.id);
      if (token !== openToken || currentId !== card.id) return;
      if (!body) {
        bodySlot.innerHTML = articleMissingHtml();
        return;
      }
      const next = hooks.getNext(card.id);
      bodySlot.outerHTML = articleContentHtml(card, body, next);
      // Replacing the history entry keeps 返回 going straight back to the list.
      article.querySelector('.next')?.addEventListener('click', () => { location.replace(`#${next!.id}`); });
      bodyLoaded = true;
      tocOpen.hidden = headings().length === 0;
      paintFeedback = hooks.onBindFeedback(article, card.id, () => clearProgress(card.id));

      if (card.kind === 'puzzle') {
        const answer = article.querySelector<HTMLDetailsElement>('details[data-answer]');
        answer?.addEventListener('toggle', () => {
          if (answer.open) markRead(card.id);
        });
      }

      const long = isLong(card);
      progressBar.hidden = !long;
      const savedY = readProgress()[card.id]?.y ?? 0;
      if (long && savedY > RESUME_FROM) {
        scrollTo(0, savedY);
        resume.hidden = false;
        resumeTimer = window.setTimeout(() => { resume.hidden = true; }, 6000);
      } else {
        scrollTo(0, 0);
        if (!long && card.kind !== 'puzzle') markRead(card.id);
      }
      track();
    } catch {
      if (token !== openToken || currentId !== card.id) return;
      bodySlot.innerHTML = articleErrorHtml();
      bodySlot.querySelector('.retry')?.addEventListener('click', () => { void loadAndRender(card, token); });
    }
  }

  function openArticle(card: FeedCard) {
    openToken += 1;
    currentId = card.id;
    currentCard = card;
    bodyLoaded = false;
    paintFeedback = undefined;
    find('#toast').hidden = true;
    articles.innerHTML = articleShellHtml(card);
    currentArticle = articles.querySelector('article');
    tocOpen.hidden = true;
    progressBar.hidden = !isLong(card);
    progressBar.style.transform = 'scaleX(0)';
    scrollTo(0, 0);
    void loadAndRender(card, openToken);
  }

  function route() {
    if (!active) return;
    const id = decodeURIComponent(location.hash.slice(1));
    if (toc.open) toc.close();
    window.clearTimeout(resumeTimer);
    resume.hidden = true;
    const card = id ? hooks.getCard(id) : undefined;
    if (card) {
      find('#feed').hidden = true;
      find('#tabs').hidden = true;
      find('#bar').hidden = false;
      if (currentId !== card.id) openArticle(card);
      return;
    }
    openToken += 1;
    currentId = '';
    currentCard = null;
    currentArticle = null;
    bodyLoaded = false;
    paintFeedback = undefined;
    articles.replaceChildren();
    find('#feed').hidden = false;
    find('#tabs').hidden = false;
    find('#bar').hidden = true;
    fromFeed = false;
    hooks.onFeed();
    const saved = readJson<Record<string, number>>(sessionStorage, SCROLL, {});
    scrollTo(0, saved[hooks.getTab()] ?? 0);
  }

  function openToc() {
    const at = sectionAt();
    toc.replaceChildren(...headings().map((heading, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = heading.textContent;
      button.classList.toggle('here', index === at);
      button.addEventListener('click', () => { toc.close(); heading.scrollIntoView(); });
      return button;
    }));
    toc.showModal();
  }

  history.scrollRestoration = 'manual';
  addEventListener('scroll', track, { passive: true });
  addEventListener('hashchange', route);
  find('#cards').addEventListener('click', (event) => {
    if ((event.target as Element).closest('.card-link, .card-cover')) fromFeed = true;
  });
  find('#back').addEventListener('click', () => {
    if (fromFeed) { history.back(); return; }
    history.replaceState(null, '', location.pathname + location.search);
    route();
  });
  tocOpen.addEventListener('click', openToc);
  toc.addEventListener('click', (event) => { if (event.target === toc) toc.close(); });
  find('button', resume).addEventListener('click', () => {
    resume.hidden = true;
    if (currentId) clearProgress(currentId);
    scrollTo(0, 0);
  });

  return {
    isReading: () => Boolean(currentId),
    paintFeedback: () => paintFeedback?.(),
    inProgressIds(): Set<string> {
      const saved = readProgress();
      return new Set(Object.entries(saved).filter(([, item]) => item.y > RESUME_FROM).map(([id]) => id));
    },
    show() { active = true; route(); },
    restoreTabScroll() {
      const saved = readJson<Record<string, number>>(sessionStorage, SCROLL, {});
      scrollTo(0, saved[hooks.getTab()] ?? 0);
    },
    hide() {
      active = false;
      openToken += 1;
      currentId = '';
      currentCard = null;
      currentArticle = null;
      bodyLoaded = false;
      paintFeedback = undefined;
      if (toc.open) toc.close();
      articles.replaceChildren();
      for (const selector of ['#feed', '#tabs', '#bar', '#resume']) find(selector).hidden = true;
    },
  };
}
