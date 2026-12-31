/** Data exchanged with sami-feed's publish, feedback and stock tools under households/<householdId>/feed. */

export type FeedKind = 'post' | 'local' | 'short' | 'long' | 'puzzle';
export type FeedTab = 'short' | 'long' | 'history';

/** feed/cards/<id>: card metadata loaded on page open; body HTML and images stay in feed/bodies/<id>. */
export interface FeedCard {
  id: string;
  kind: FeedKind;
  topic: string;
  minutes: number;
  explore: boolean;
  /** Title split into words, so lines break only between them. */
  title: string[];
  hook: string;
  publishedAt: number;
  /** Optional YYYY-MM-DD expiration date; hidden and excluded from stock after this local date. */
  expires?: string;
  /** Optional compressed cover thumbnail when the article has a photo. */
  cover?: string;
}

/** feed/bodies/<id>: reading page content fetched on demand when opening an item. */
export interface FeedBody {
  html: string;
  hint?: string;
  answer?: string;
  sources?: { title: string; url: string }[];
}

export const LONG_MINUTES = 5;
export const HISTORY_LIMIT = 50;
export const FEED_NOTE_MAX = 2000;

export const FEED_RATINGS = ['bad', 'good', 'great'] as const;
export type FeedRating = (typeof FEED_RATINGS)[number];
export type FeedStatus = 'read' | 'dismissed';

export const RATING_LABELS: Record<FeedRating, string> = {
  bad: '差',
  good: '好',
  great: '很好',
};

/** feed/states/<uid>/<id>: per-member state and feedback with per-field timestamps for multi-device LWW sync. */
export interface FeedState {
  status?: FeedStatus;
  statusAt?: number;
  rating?: FeedRating;
  ratingAt?: number;
  note?: string;
  noteAt?: number;
}

export const isLong = (card: Pick<FeedCard, 'minutes'>) => card.minutes >= LONG_MINUTES;

export function localDateIso(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export const isExpired = (card: Pick<FeedCard, 'expires'>, today = localDateIso()) =>
  Boolean(card.expires && today > card.expires);
