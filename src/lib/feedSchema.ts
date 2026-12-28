/** Data exchanged with sami-feed's publish and feedback tools under households/<householdId>/feed. */

/** feed/batch: the one batch on display, replaced whole by each publish. RTDB drops empty lists. */
export interface FeedBatch {
  date: string;
  /** Base64 woff2 holding only the glyphs this batch's titles use. */
  titleFont: string;
  items: FeedItem[];
}

export interface FeedItem {
  slug: string;
  kind: 'post' | 'local' | 'short' | 'long' | 'puzzle';
  topic: string;
  minutes: number;
  explore: boolean;
  /** Title split into words, so lines break only between them. */
  title: string[];
  hook: string;
  html: string;
  hint?: string;
  answer?: string;
  sources?: { title: string; url: string }[];
}

export const FEED_PICKS = ['想看深的', '早知道了', '没意思'] as const;
export type FeedPick = (typeof FEED_PICKS)[number];
export const FEED_NOTE_MAX = 2000;

/** feed/feedback/<uid>/<date>/<slug>: absent when nothing is picked or written. `at` is the client's edit time in ms. */
export interface FeedFeedback {
  pick?: FeedPick;
  note?: string;
  at: number;
}
