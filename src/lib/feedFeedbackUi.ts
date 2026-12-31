/** Wires the 3 icon-only rating buttons and note box under each reading page. */
import type { StateSync } from './feedFeedback.ts';
import { RATING_LABELS, type FeedRating } from './feedSchema.ts';

const NOTE_PAUSE_MS = 800;

export function bindFeedback(
  article: HTMLElement,
  id: string,
  sync: StateSync,
  isOnline: () => boolean,
  onMarkRead: () => void,
) {
  const find = <T extends HTMLElement>(selector: string) => article.querySelector<T>(selector)!;
  const ratings = [...article.querySelectorAll<HTMLButtonElement>('[data-rating]')];
  const note = find('.note');
  const text = find<HTMLTextAreaElement>('textarea');
  const write = find<HTMLButtonElement>('.write');
  const ack = find('.ack');

  const paint = () => {
    const state = sync.get(id);
    const syncStatus = sync.syncState(id);
    for (const button of ratings) {
      button.setAttribute('aria-pressed', String(button.dataset.rating === state?.rating));
    }
    write.classList.toggle('has-note', Boolean(state?.note));
    write.textContent = state?.note ? '改这句话' : '写一句话';
    write.setAttribute('aria-expanded', String(!note.hidden));
    const lines = [
      state?.rating && `已评「${RATING_LABELS[state.rating]}」，再点一次撤销。`,
      state?.note && note.hidden && `你写的：${state.note}`,
      syncStatus === 'rejected' && '没存上，先留在这台设备里，下次打开再存。',
      syncStatus === 'pending' && !isOnline() && '现在没联网，连上后自动存。',
    ].filter(Boolean).join('\n');
    if (ack.textContent !== lines) ack.textContent = lines;
  };

  for (const button of ratings) {
    button.addEventListener('click', () => {
      const active = button.getAttribute('aria-pressed') === 'true';
      if (active) {
        sync.save(id, { rating: null });
      } else {
        const rating = button.dataset.rating as FeedRating;
        const current = sync.get(id);
        // 评过分也算看过
        sync.save(id, current?.status === 'read' ? { rating } : { rating, status: 'read' });
        onMarkRead();
      }
    });
  }

  write.addEventListener('click', () => {
    note.hidden = !note.hidden;
    if (!note.hidden) {
      text.value = sync.get(id)?.note ?? '';
      text.focus({ preventScroll: true });
    }
    paint();
    if (!note.hidden) note.scrollIntoView({ block: 'center' });
  });
  text.addEventListener('input', () => sync.save(id, { note: text.value.trim() }, NOTE_PAUSE_MS));
  find('.done').addEventListener('click', () => { note.hidden = true; paint(); sync.flush(); });
  find('.drop').addEventListener('click', () => { text.value = ''; note.hidden = true; sync.save(id, { note: null }); });
  paint();
  return paint;
}
