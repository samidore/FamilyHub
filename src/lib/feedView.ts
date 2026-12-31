/** Builds the feed page's cards, empty states, icons, ordering, and reading page HTML. */
import {
  FEED_NOTE_MAX,
  FEED_RATINGS,
  isLong,
  HISTORY_LIMIT,
  RATING_LABELS,
  type FeedBody,
  type FeedCard,
  type FeedRating,
  type FeedState,
  type FeedTab,
} from './feedSchema.ts';

const kinds = { post: '帖子', local: '本地', short: '短帖', long: '长文', puzzle: '题' };
const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);

const DISMISS_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">'
  + '<path d="M6 6l12 12M18 6L6 18"/></svg>';

const THUMB_UP_PATH =
  'M7 21H4a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1h3m0 10V11m0 10h9.4a2 2 0 0 0 1.96-1.6l1.2-6A2 2 0 0 0 17.6 11H13V6.5A2.5 2.5 0 0 0 10.5 4L7 11';

const THUMB_DOWN_PATH =
  'M17 3h3a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-3m0-10v10m0-10H7.6a2 2 0 0 0-1.96 1.6l-1.2 6A2 2 0 0 0 6.4 13H11v4.5A2.5 2.5 0 0 0 13.5 20L17 13';

export const RATING_ICONS: Record<FeedRating, string> = {
  bad: `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${THUMB_DOWN_PATH}"/></svg>`,
  good: `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${THUMB_UP_PATH}"/></svg>`,
  great: `<svg viewBox="0 0 36 24" width="34" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">`
    + `<g transform="translate(-1 0) scale(0.84) translate(0 2)"><path d="${THUMB_UP_PATH}"/></g>`
    + `<g transform="translate(15 0) scale(0.84) translate(0 2)"><path d="${THUMB_UP_PATH}"/></g></svg>`,
};

/** 每个分句尽量占整行，行内只在词间断开。 */
export function titleHtml(words: string[]) {
  const text = words.map(escapeHtml).join('<wbr>').replace(/<wbr>(?=[，：、。？！])/g, '');
  return (text.match(/[^，：]+[，：]?/g) ?? []).map((clause) => `<span>${clause}</span>`).join('');
}

function meta(card: FeedCard, badge = '') {
  return `<p class="meta"><b>${kinds[card.kind]}</b><span>${escapeHtml(card.topic)}</span><span>${card.minutes} 分钟</span>`
    + `${card.explore ? '<span class="new">新方向</span>' : ''}${badge}</p>`;
}

/** Newest first, avoiding adjacent cards with the same topic when possible. */
export function orderUnread(cards: FeedCard[]): FeedCard[] {
  const pool = [...cards].sort((a, b) => b.publishedAt - a.publishedAt || b.id.localeCompare(a.id));
  const ordered: FeedCard[] = [];
  while (pool.length) {
    const prevTopic = ordered[ordered.length - 1]?.topic;
    const index = prevTopic ? pool.findIndex((item) => item.topic !== prevTopic) : 0;
    ordered.push(pool.splice(index === -1 ? 0 : index, 1)[0]);
  }
  return ordered;
}

/** Unfinished long articles pin to the top; remaining unread items follow newest-first with topic spacing. */
export function orderLongUnread(cards: FeedCard[], inProgress: Set<string>): FeedCard[] {
  const resuming = cards
    .filter((card) => inProgress.has(card.id))
    .sort((a, b) => b.publishedAt - a.publishedAt || b.id.localeCompare(a.id));
  const rest = cards.filter((card) => !inProgress.has(card.id));
  return [...resuming, ...orderUnread(rest)];
}

/** Most recent 50 read or dismissed items, newest state change first. */
export function orderHistory(cards: FeedCard[], getState: (id: string) => FeedState | undefined): FeedCard[] {
  return cards
    .filter((card) => {
      const status = getState(card.id)?.status;
      return status === 'read' || status === 'dismissed';
    })
    .sort((a, b) => {
      const atA = getState(a.id)?.statusAt ?? 0;
      const atB = getState(b.id)?.statusAt ?? 0;
      return atB - atA || b.publishedAt - a.publishedAt || b.id.localeCompare(a.id);
    })
    .slice(0, HISTORY_LIMIT);
}

function unreadCardHtml(card: FeedCard, resuming: boolean) {
  const cover = card.cover
    ? `<a class="card-cover" href="#${card.id}" tabindex="-1" aria-hidden="true"><img class="cover" alt="" src="${escapeHtml(card.cover)}"></a>`
    : '';
  const puzzleTabs = card.kind === 'puzzle'
    ? '<div class="tabs" aria-hidden="true"><span>提示</span><span>答案</span></div>'
    : '';
  const badge = resuming ? '<span class="state resume">接着读</span>' : '';
  return `<div class="card ${card.kind}" data-id="${card.id}">${cover}<div class="card-inner">`
    + `<a class="card-link" href="#${card.id}">${meta(card, badge)}<h2>${titleHtml(card.title)}</h2>`
    + `<p class="hook">${escapeHtml(card.hook)}</p>${puzzleTabs}</a>`
    + `<button type="button" class="dismiss" data-dismiss="${card.id}" aria-label="不看">${DISMISS_ICON}</button>`
    + '</div></div>';
}

function historyCardHtml(card: FeedCard, state: FeedState) {
  const cover = card.cover
    ? `<a class="card-cover" href="#${card.id}" tabindex="-1" aria-hidden="true"><img class="cover" alt="" src="${escapeHtml(card.cover)}"></a>`
    : '';
  const parts: string[] = [];
  if (state.rating) parts.push(`<span class="rating-tag" aria-label="评分：${RATING_LABELS[state.rating]}">${RATING_LABELS[state.rating]}</span>`);
  if (state.status === 'dismissed') parts.push('<span class="dismissed-tag">不看</span>');
  const badge = parts.length ? `<span class="state">${parts.join(' ')}</span>` : '';
  const restore = state.status === 'dismissed'
    ? `<div class="card-foot"><button type="button" class="restore" data-restore="${card.id}">放回</button></div>`
    : '';
  return `<div class="card ${card.kind} history-card" data-id="${card.id}">${cover}<div class="card-inner">`
    + `<a class="card-link" href="#${card.id}">${meta(card, badge)}<h2>${titleHtml(card.title)}</h2>`
    + `<p class="hook">${escapeHtml(card.hook)}</p></a>${restore}</div></div>`;
}

const EMPTY_COPY: Record<FeedTab, { title: string; body: string }> = {
  short: { title: '短的看完了', body: '这一类目前没有未看的。' },
  long: { title: '长的看完了', body: '这一类目前没有未看的。' },
  history: { title: '还没有看过的', body: '看过或标为不看的会留在这里。' },
};

export function emptyHtml(tab: FeedTab) {
  const copy = EMPTY_COPY[tab];
  return `<section class="empty"><h2>${copy.title}</h2><p>${copy.body}</p></section>`;
}

export function cardsListHtml(
  tab: FeedTab,
  cards: FeedCard[],
  inProgress: Set<string>,
  getState: (id: string) => FeedState | undefined,
) {
  if (!cards.length) return emptyHtml(tab);
  if (tab === 'history') return cards.map((card) => historyCardHtml(card, getState(card.id) ?? {})).join('\n');
  return cards.map((card) => unreadCardHtml(card, tab === 'long' && inProgress.has(card.id))).join('\n');
}

const fold = (name: string, inner = '', attr = '') =>
  `<details class="fold"${attr}><summary><span>${name}</span></summary><div class="fold-body">${inner}</div></details>`;

export function articleShellHtml(card: FeedCard) {
  return `<article class="${card.kind}" data-id="${card.id}">`
    + `<header>${meta(card)}<h1>${titleHtml(card.title)}</h1></header>`
    + '<div class="body"><p class="load-state" role="status">正在加载正文…</p></div></article>';
}

export function articleErrorHtml() {
  return '<div class="load-error" role="alert"><p>正文下载失败，请检查网络后重试。</p>'
    + '<button type="button" class="retry">重试</button></div>';
}

export function articleMissingHtml() {
  return '<div class="load-error" role="alert"><p>这篇文章不见了。</p></div>';
}

export function articleContentHtml(card: FeedCard, body: FeedBody, next?: FeedCard) {
  const folds = card.kind === 'puzzle'
    ? fold('提示', body.hint) + fold('答案', body.answer, ' data-answer')
    : '';
  const sources = body.sources?.length
    ? `<section class="sources"><h2>哪来的</h2><ul>${body.sources.map((source) =>
      `<li><a target="_blank" rel="noopener noreferrer" href="${escapeHtml(source.url)}">${escapeHtml(source.title)}</a></li>`).join('')}</ul></section>`
    : '';
  const ratingButtons = FEED_RATINGS.map((rating) =>
    `<button type="button" data-rating="${rating}" aria-label="${RATING_LABELS[rating]}" aria-pressed="false">${RATING_ICONS[rating]}</button>`,
  ).join('\n');
  return `<div class="body">${body.html}${folds}</div>${sources}`
    + `<section class="feedback" aria-label="反馈">`
    + `<p class="ask">${card.explore ? '这是试着写的新方向，怎么样？' : '这条怎么样？'}</p>`
    + `<div class="ratings">${ratingButtons}</div>`
    + `<button type="button" class="write" aria-expanded="false">写一句话</button>`
    + `<p class="ack" role="status"></p>`
    + `<div class="note" hidden><textarea rows="3" maxlength="${FEED_NOTE_MAX}" aria-label="写一句话" placeholder="哪里好，哪里不对，想看什么"></textarea>`
    + `<div class="note-actions"><button type="button" class="drop">删掉</button><button type="button" class="done">写好了</button></div></div>`
    + `</section>`
    + (next
      ? `<button type="button" class="next"><span>下一篇 · ${next.minutes} 分钟</span><b>${escapeHtml(next.title.join(''))}</b></button>`
      : `<p class="next-none">${isLong(card) ? '长的' : '短的'}都看完了。</p>`);
}
