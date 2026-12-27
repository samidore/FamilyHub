/** Keeps one member's feedback in sync with the household database.
 * Reads: households/<householdId>/feed/feedback/<uid>/<date> (RTDB)
 * Writes: households/<householdId>/feed/feedback/<uid>/<date>/<slug> (RTDB), localStorage feed:outbox:<uid> (JSON)
 *
 * The RTDB web SDK forgets queued writes when the page closes, so every edit sits in the localStorage
 * outbox until the server accepts it, and whatever is left there is sent again on the next visit. */
import { onValue, ref, set, type Database } from 'firebase/database';
import type { FeedFeedback } from './feedSchema.ts';

type Outbox = Record<string, FeedFeedback>;
export type FeedbackChange = Partial<Pick<FeedFeedback, 'pick' | 'note'>>;
export type FeedbackSync = ReturnType<typeof createFeedbackSync>;

export function createFeedbackSync(database: Database, householdId: string, uid: string, onChange: () => void) {
  const root = `households/${householdId}/feed/feedback/${uid}`;
  const storageKey = `feed:outbox:${uid}`;
  const readOutbox = (): Outbox => JSON.parse(localStorage.getItem(storageKey) ?? '{}');
  const writeOutbox = (outbox: Outbox) => localStorage.setItem(storageKey, JSON.stringify(outbox));
  const timers = new Map<string, number>();
  const rejected = new Set<string>();
  let server: Record<string, FeedFeedback> = {};
  let date = '';
  let stop: (() => void) | undefined;

  function send(key: string) {
    window.clearTimeout(timers.get(key));
    const entry = readOutbox()[key];
    if (!entry) return;
    set(ref(database, `${root}/${key}`), entry.pick || entry.note ? entry : null).then(() => {
      const outbox = readOutbox();
      // A newer edit made while this one was in flight stays queued.
      if (outbox[key]?.at === entry.at) { delete outbox[key]; writeOutbox(outbox); }
      rejected.delete(key);
      onChange();
    }, () => { rejected.add(key); onChange(); });
  }
  const flush = () => Object.keys(readOutbox()).forEach(send);

  /** Another device may have changed an entry after this one queued its edit; the later edit wins. */
  function dropOutdated() {
    const outbox = readOutbox();
    for (const [slug, saved] of Object.entries(server)) {
      if (outbox[`${date}/${slug}`]?.at < saved.at) delete outbox[`${date}/${slug}`];
    }
    writeOutbox(outbox);
  }

  const get = (slug: string): FeedFeedback | undefined => readOutbox()[`${date}/${slug}`] ?? server[slug];

  return {
    get,
    state(slug: string): 'saved' | 'pending' | 'rejected' {
      const key = `${date}/${slug}`;
      return !readOutbox()[key] ? 'saved' : rejected.has(key) ? 'rejected' : 'pending';
    },
    watch(nextDate: string) {
      if (nextDate === date) return;
      stop?.();
      date = nextDate;
      server = {};
      let first = true;
      stop = onValue(ref(database, `${root}/${date}`), (snapshot) => {
        server = snapshot.val() ?? {};
        if (first) { first = false; dropOutdated(); flush(); }
        onChange();
      });
    },
    /** Typing passes a delay so the database gets one write per pause, not one per key. */
    save(slug: string, change: FeedbackChange, delay = 0) {
      const key = `${date}/${slug}`;
      const previous = get(slug);
      const next = { ...previous, ...change };
      writeOutbox({ ...readOutbox(), [key]: {
        ...(next.pick ? { pick: next.pick } : {}),
        ...(next.note ? { note: next.note } : {}),
        // Later than the edit it replaces even if that one came from a device whose clock runs ahead.
        at: Math.max(Date.now(), (previous?.at ?? 0) + 1),
      } });
      window.clearTimeout(timers.get(key));
      if (delay) timers.set(key, window.setTimeout(() => send(key), delay));
      else send(key);
      onChange();
    },
    flush,
    dispose() {
      stop?.();
      timers.forEach((timer) => window.clearTimeout(timer));
    },
  };
}
