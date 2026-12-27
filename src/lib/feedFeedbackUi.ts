/** Wires the feedback buttons and note box under each reading page. */
import type { FeedbackSync } from './feedFeedback.ts';
import type { FeedPick } from './feedSchema.ts';

const NOTE_PAUSE_MS = 800;

export function bindFeedback(article: HTMLElement, sync: FeedbackSync, isOnline: () => boolean) {
  const slug = article.dataset.slug!;
  const find = <T extends HTMLElement>(selector: string) => article.querySelector<T>(selector)!;
  const picks = [...article.querySelectorAll<HTMLButtonElement>('[data-pick]')];
  const note = find('.note');
  const text = find<HTMLTextAreaElement>('textarea');
  const write = find<HTMLButtonElement>('.write');
  const ack = find('.ack');

  const paint = () => {
    const feedback = sync.get(slug);
    const state = sync.state(slug);
    for (const button of picks) button.setAttribute('aria-pressed', String(button.dataset.pick === feedback?.pick));
    write.classList.toggle('has-note', Boolean(feedback?.note));
    write.textContent = feedback?.note ? '改这句话' : '写一句话';
    write.setAttribute('aria-expanded', String(!note.hidden));
    const lines = [
      feedback?.pick && `记下了「${feedback.pick}」，再点一次撤销。`,
      feedback?.note && note.hidden && `你写的：${feedback.note}`,
      state === 'rejected' && '没存上，先留在这台设备里，下次打开再存。',
      state === 'pending' && !isOnline() && '现在没联网，连上后自动存。',
    ].filter(Boolean).join('\n');
    if (ack.textContent !== lines) ack.textContent = lines;
  };

  for (const button of picks) {
    button.addEventListener('click', () => sync.save(slug, {
      pick: button.getAttribute('aria-pressed') === 'true' ? undefined : button.dataset.pick as FeedPick,
    }));
  }
  write.addEventListener('click', () => {
    note.hidden = !note.hidden;
    if (!note.hidden) { text.value = sync.get(slug)?.note ?? ''; text.focus({ preventScroll: true }); }
    paint();
    if (!note.hidden) note.scrollIntoView({ block: 'center' });
  });
  text.addEventListener('input', () => sync.save(slug, { note: text.value.trim() }, NOTE_PAUSE_MS));
  find('.done').addEventListener('click', () => { note.hidden = true; paint(); sync.flush(); });
  find('.drop').addEventListener('click', () => { text.value = ''; note.hidden = true; sync.save(slug, { note: '' }); });
  paint();
  return paint;
}
