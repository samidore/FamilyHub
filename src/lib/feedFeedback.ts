/** Keeps one member's per-item state (read/dismissed, rating, note) in sync with RTDB.
 * Reads: households/<householdId>/feed/states/<uid> (RTDB)
 * Writes: households/<householdId>/feed/states/<uid>/<id> (RTDB), localStorage feed:state-outbox:<uid> (JSON)
 *
 * Each field carries its own client timestamp so offline edits on two devices merge per field
 * and older offline writes never overwrite newer server state.
 *
 * The RTDB web SDK shows a write to local listeners before the server accepts it, and forgets queued
 * writes when the page closes, so an edit leaves the outbox only once its update resolves. */
import { onValue, ref, update, type Database } from 'firebase/database';
import type { FeedRating, FeedState, FeedStatus } from './feedSchema.ts';

interface PendingField<T> {
  value?: T;
  at: number;
}
interface PendingState {
  status?: PendingField<FeedStatus>;
  rating?: PendingField<FeedRating>;
  note?: PendingField<string>;
}
type Outbox = Record<string, PendingState>;

export interface StateChange {
  status?: FeedStatus | null;
  rating?: FeedRating | null;
  note?: string | null;
}

export type StateSync = ReturnType<typeof createStateSync>;

const FIELDS = ['status', 'rating', 'note'] as const;

export function createStateSync(database: Database, householdId: string, uid: string, onChange: () => void) {
  const root = `households/${householdId}/feed/states/${uid}`;
  const storageKey = `feed:state-outbox:${uid}`;
  const readOutbox = (): Outbox => JSON.parse(localStorage.getItem(storageKey) ?? '{}');
  const writeOutbox = (outbox: Outbox) => localStorage.setItem(storageKey, JSON.stringify(outbox));
  const timers = new Map<string, number>();
  const rejected = new Set<string>();
  let server: Record<string, FeedState> = {};
  let ready = false;

  /** Drops queued fields the server has moved past. A field with the same timestamp may be this page's own
   * unconfirmed write, except in the first snapshot, which arrives before anything is sent. */
  function dropOutdated(first = false) {
    const outbox = readOutbox();
    let changed = false;
    for (const [id, pending] of Object.entries(outbox)) {
      const saved = server[id];
      for (const field of FIELDS) {
        const entry = pending[field];
        const savedAt = saved?.[`${field}At` as const] ?? 0;
        if (entry && (entry.at < savedAt || (first && entry.at === savedAt))) {
          delete pending[field];
          changed = true;
        }
      }
      if (!pending.status && !pending.rating && !pending.note) {
        delete outbox[id];
        changed = true;
      }
    }
    if (changed) writeOutbox(outbox);
  }

  function send(id: string) {
    window.clearTimeout(timers.get(id));
    if (!ready) return;
    const pending = readOutbox()[id];
    if (!pending) return;
    const saved = server[id];
    const patch: Record<string, unknown> = {};
    const sentAt: Partial<Record<(typeof FIELDS)[number], number>> = {};
    for (const field of FIELDS) {
      const entry = pending[field];
      const savedAt = saved?.[`${field}At` as const] ?? 0;
      if (entry && entry.at > savedAt) {
        patch[field] = entry.value ?? null;
        patch[`${field}At`] = entry.at;
        sentAt[field] = entry.at;
      }
    }
    if (Object.keys(patch).length === 0) {
      dropOutdated();
      return;
    }
    update(ref(database, `${root}/${id}`), patch).then(() => {
      const outbox = readOutbox();
      const current = outbox[id];
      if (current) {
        for (const field of FIELDS) {
          if (sentAt[field] !== undefined && current[field]?.at === sentAt[field]) delete current[field];
        }
        if (!current.status && !current.rating && !current.note) delete outbox[id];
        writeOutbox(outbox);
      }
      rejected.delete(id);
      onChange();
    }, () => {
      dropOutdated();
      if (readOutbox()[id]) rejected.add(id);
      else rejected.delete(id);
      onChange();
    });
  }

  const flush = () => {
    if (!ready) return;
    dropOutdated();
    Object.keys(readOutbox()).forEach(send);
  };

  const stop = onValue(ref(database, root), (snapshot) => {
    server = snapshot.val() ?? {};
    const first = !ready;
    ready = true;
    dropOutdated(first);
    if (first) Object.keys(readOutbox()).forEach(send);
    onChange();
  });

  function get(id: string): FeedState | undefined {
    const saved = server[id];
    const pending = readOutbox()[id];
    if (!saved && !pending) return undefined;
    const merged: FeedState = {};
    for (const field of FIELDS) {
      const savedAt = saved?.[`${field}At` as const] ?? 0;
      const entry = pending?.[field];
      if (entry && entry.at > savedAt) {
        if (entry.value !== undefined) (merged as Record<string, unknown>)[field] = entry.value;
        (merged as Record<string, unknown>)[`${field}At`] = entry.at;
      } else if (savedAt > 0) {
        if (saved?.[field] !== undefined) (merged as Record<string, unknown>)[field] = saved[field];
        (merged as Record<string, unknown>)[`${field}At`] = savedAt;
      }
    }
    return merged.statusAt || merged.ratingAt || merged.noteAt ? merged : undefined;
  }

  return {
    get,
    syncState(id: string): 'saved' | 'pending' | 'rejected' {
      return !readOutbox()[id] ? 'saved' : rejected.has(id) ? 'rejected' : 'pending';
    },
    /** Typing passes a delay so the database gets one write per pause, not one per key. */
    save(id: string, change: StateChange, delay = 0) {
      const outbox = readOutbox();
      const pending: PendingState = { ...outbox[id] };
      const saved = server[id];
      const now = Date.now();
      for (const field of FIELDS) {
        if (!(field in change)) continue;
        const raw = change[field];
        const prevAt = Math.max(saved?.[`${field}At` as const] ?? 0, pending[field]?.at ?? 0);
        const at = Math.max(now, prevAt + 1);
        const value = raw === null || raw === '' || raw === undefined ? undefined : raw;
        (pending as Record<string, PendingField<unknown>>)[field] = value !== undefined ? { value, at } : { at };
      }
      outbox[id] = pending;
      writeOutbox(outbox);
      window.clearTimeout(timers.get(id));
      if (delay) timers.set(id, window.setTimeout(() => send(id), delay));
      else send(id);
      onChange();
    },
    flush,
    dispose() {
      stop();
      timers.forEach((timer) => window.clearTimeout(timer));
    },
  };
}
