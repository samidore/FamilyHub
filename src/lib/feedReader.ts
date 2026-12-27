/** Moves between the feed and its reading pages (#slug), and remembers positions in this browser.
 * Reads/Writes: localStorage feed:reading (JSON, current batch only), sessionStorage feed:scroll (JSON) */

interface Progress { done?: true; y?: number; section?: number }
interface ReaderHooks {
  /** Called whenever the feed comes into view, before its scroll position is restored. */
  onFeed: () => void;
}

const READING = 'feed:reading';
const SCROLL = 'feed:scroll';
/** Shorter reads than this start over from the top. */
const RESUME_FROM = 300;

const find = <T extends HTMLElement>(selector: string, root: ParentNode = document) => root.querySelector<T>(selector)!;
const readJson = (storage: Storage, key: string) => JSON.parse(storage.getItem(key) ?? '{}');

export function createReader(hooks: ReaderHooks) {
  const toc = find<HTMLDialogElement>('#toc');
  const resume = find('#resume');
  let date = '';
  let current: HTMLElement | null = null;
  let fromFeed = false;
  let resumeTimer = 0;

  const progress = (): Record<string, Progress> => {
    const saved = readJson(localStorage, READING);
    return saved.date === date ? saved.items : {};
  };
  const remember = (slug: string, value: Progress) =>
    localStorage.setItem(READING, JSON.stringify({ date, items: { ...progress(), [slug]: value } }));
  const headings = () => [...current!.querySelectorAll<HTMLElement>('.body h2')];
  const sectionAt = () => headings().filter((heading) => heading.getBoundingClientRect().top < innerHeight * 0.4).length - 1;

  function track() {
    if (!date) return;
    if (!current) { sessionStorage.setItem(SCROLL, JSON.stringify({ date, y: scrollY })); return; }
    const end = find('.body', current).getBoundingClientRect().bottom + scrollY - innerHeight;
    find('#progress').style.transform = `scaleX(${end > 0 ? Math.min(1, scrollY / end) : 1})`;
    if (current.matches('.long')) remember(current.dataset.slug!, scrollY >= end ? { done: true } : { y: scrollY, section: sectionAt() });
  }

  function openArticle(article: HTMLElement) {
    const long = article.matches('.long');
    const y = progress()[article.dataset.slug!]?.y ?? 0;
    article.hidden = false;
    find('#toc-open').hidden = !long;
    if (long && y > RESUME_FROM) {
      scrollTo(0, y);
      resume.hidden = false;
      resumeTimer = window.setTimeout(() => { resume.hidden = true; }, 6000);
    } else {
      scrollTo(0, 0);
      if (!long) remember(article.dataset.slug!, { done: true });
    }
    track();
  }

  function route() {
    if (!date) return;
    const slug = decodeURIComponent(location.hash.slice(1));
    if (toc.open) toc.close();
    window.clearTimeout(resumeTimer);
    resume.hidden = true;
    if (current) current.hidden = true;
    current = [...document.querySelectorAll<HTMLElement>('#articles article')].find((article) => article.dataset.slug === slug) ?? null;
    find('#feed').hidden = Boolean(current);
    find('#bar').hidden = !current;
    if (current) { openArticle(current); return; }
    fromFeed = false;
    const saved = readJson(sessionStorage, SCROLL);
    hooks.onFeed();
    scrollTo(0, saved.date === date ? saved.y : 0);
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
  find('#cards').addEventListener('click', (event) => { if ((event.target as Element).closest('.card')) fromFeed = true; });
  // 直接打开或刷新过的阅读页前面未必是信息流；不用 location.hash = ""，它会先滚到页顶、冲掉阅读位置
  find('#back').addEventListener('click', () => {
    if (fromFeed) { history.back(); return; }
    history.replaceState(null, '', location.pathname + location.search);
    route();
  });
  find('#toc-open').addEventListener('click', openToc);
  toc.addEventListener('click', (event) => { if (event.target === toc) toc.close(); });
  find('button', resume).addEventListener('click', () => { resume.hidden = true; scrollTo(0, 0); });

  return {
    isReading: () => Boolean(current),
    /** Shows a batch whose cards and articles are already in the page. */
    show(nextDate: string) { date = nextDate; current = null; route(); },
    hide() {
      date = '';
      current = null;
      if (toc.open) toc.close();
      for (const selector of ['#feed', '#bar', '#resume']) find(selector).hidden = true;
    },
    paintCard(card: HTMLElement, feedbackLabel: string) {
      const read = progress()[card.dataset.slug!];
      find('.state', card).textContent = feedbackLabel || (read?.done ? '看过' : '');
      card.querySelectorAll('.outline li').forEach((item, index) =>
        item.classList.toggle('here', Boolean(read && !read.done && read.y! > RESUME_FROM && read.section === index)));
    },
  };
}
