/** Builds the feed page's cards and reading pages from a published batch. */
import { FEED_NOTE_MAX, FEED_PICKS, type FeedBatch, type FeedItem } from './feedSchema.ts';

const kinds = { post: '帖子', local: '本地', short: '短帖', long: '长文', puzzle: '题' };
const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);

function meta(item: FeedItem) {
  return `<p class="meta"><b>${kinds[item.kind]}</b><span>${escapeHtml(item.topic)}</span><span>${item.minutes} 分钟</span>`
    + `${item.explore ? '<span class="new">新方向</span>' : ''}<span class="state"></span></p>`;
}

/** 每个分句尽量占整行，行内只在词间断开。 */
export function titleHtml(words: string[]) {
  const text = words.map(escapeHtml).join('<wbr>').replace(/<wbr>(?=[，：、。？！])/g, '');
  return (text.match(/[^，：]+[，：]?/g) ?? []).map((clause) => `<span>${clause}</span>`).join('');
}

function parse(html: string) {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content;
}

const sections = (html: string) => [...parse(html).querySelectorAll('h2')].map((heading) => heading.innerHTML);

/** 正文第一张图同时当卡片封面。 */
function cover(html: string) {
  const image = parse(html).querySelector('img');
  return image ? `<img class="cover" alt="" src="${escapeHtml(image.src)}">` : '';
}

function card(item: FeedItem) {
  const none = () => '';
  const extra = {
    post: none,
    local: none,
    short: none,
    long: () => `<ol class="outline">${sections(item.html).map((title) => `<li>${title}</li>`).join('')}</ol>`,
    puzzle: () => '<div class="tabs" aria-hidden="true"><span>提示</span><span>答案</span></div>',
  }[item.kind]();
  return `<a class="card ${item.kind}" href="#${item.slug}" data-slug="${item.slug}">${cover(item.html)}${meta(item)}`
    + `<h2>${titleHtml(item.title)}</h2><p class="hook">${escapeHtml(item.hook)}</p>${extra}</a>`;
}

const fold = (name: string, inner = '') =>
  `<details class="fold"><summary><span>${name}</span></summary><div class="fold-body">${inner}</div></details>`;

function article(item: FeedItem) {
  const folds = item.kind === 'puzzle' ? fold('提示', item.hint) + fold('答案', item.answer) : '';
  const sources = item.sources
    ? `<section class="sources"><h2>哪来的</h2><ul>${item.sources.map((source) =>
      `<li><a target="_blank" rel="noopener noreferrer" href="${escapeHtml(source.url)}">${escapeHtml(source.title)}</a></li>`).join('')}</ul></section>`
    : '';
  return `<article class="${item.kind}" data-slug="${item.slug}" hidden>
<header>${meta(item)}<h1>${titleHtml(item.title)}</h1></header>
<div class="body">${item.html}${folds}</div>
${sources}
<section class="feedback" aria-label="反馈">
<p class="ask">${item.explore ? '这是试着写的新方向，要不要继续，看你点哪个。' : '这条怎么样？'}</p>
<div class="picks">
${FEED_PICKS.map((pick) => `<button type="button" data-pick="${pick}" aria-pressed="false">${pick}</button>`).join('\n')}
<button type="button" class="write" aria-expanded="false">写一句话</button>
</div>
<p class="ack" role="status"></p>
<div class="note" hidden><textarea rows="3" maxlength="${FEED_NOTE_MAX}" aria-label="写一句话" placeholder="哪里好，哪里不对，想看什么"></textarea>
<div class="note-actions"><button type="button" class="drop">删掉</button><button type="button" class="done">写好了</button></div></div>
</section>
</article>`;
}

export function batchHeading(date: string) {
  const [, month, day] = date.split('-').map(Number);
  return `${month} 月 ${day} 日`;
}

export const cardsHtml = (batch: FeedBatch) => batch.items.map(card).join('\n');
export const articlesHtml = (batch: FeedBatch) => batch.items.map(article).join('\n');
