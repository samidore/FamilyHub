/** Parses the published quota dashboard and formats its times for display.
 * Reads: households/<id>/opsQuota (RTDB JSON from scripts/publish-quota.mjs; null and empty fields are absent)
 */
// fullFrom (weekly only): latest moment from which using every 5-hour window to its limit still spends the rest of the week.
// liftedFrom (weekly, Sami only): the same moment if the reserves are lifted and the whole week is used up.
export interface QuotaWindow { used: number; resetsAt: number | null; fresh: boolean; reserve: number; fullFrom: number | null; liftedFrom: number | null }
export interface QuotaAccount { account: string; asOf: number | null; error: string; fiveHour: QuotaWindow | null; week: QuotaWindow | null }
export interface QuotaPoint { at: number; week: number }
// Published newest-first with running tasks ahead of finished ones; endedAt is null while running.
// Text fields missing from the data are empty strings; fiveHourUsed is percentage points of the 5-hour window,
// a lower bound when fiveHourCrossed (the task ran across a window reset).
interface TaskDetails {
  name: string; executor: string; model: string; effort: string;
}
export interface StartedQuotaTask extends TaskDetails {
  account: string; status: string;
  startedAt: number; endedAt: number | null; fiveHourUsed: number | null; fiveHourCrossed: boolean;
}
export interface QueuedQuotaTask extends TaskDetails {
  status: 'queued'; startedAt: null; queuedAt: number; tier: string; priority: string; position: number; waitingFor: string;
}
export type QuotaTask = StartedQuotaTask | QueuedQuotaTask;

export function isRunningTask(task: QuotaTask) {
  return task.startedAt !== null && task.endedAt === null;
}
export interface QuotaDashboard {
  generatedAt: number;
  accounts: QuotaAccount[];
  advice: string[];
  history: Record<string, QuotaPoint[]>;
  tasks: QuotaTask[];
}

export const isQuotaStale = (generatedAt: number, now: number) => now - generatedAt > 3_600_000;

// Fixed display order, grouped; accounts not listed form a trailing group.
const accountGroups = [['claude-main'], ['codex-main', 'codex-sami'], ['claude-sami'], ['agy-main']];
export function groupAccounts(accounts: QuotaAccount[]): QuotaAccount[][] {
  const known = new Set(accountGroups.flat());
  const groups = accountGroups.map((names) => names.flatMap((name) => accounts.filter((entry) => entry.account === name)));
  groups.push(accounts.filter((entry) => !known.has(entry.account)));
  return groups.filter((group) => group.length);
}

type Raw = Record<string, unknown>;
const record = (value: unknown): Raw | null => (value && typeof value === 'object' && !Array.isArray(value) ? value as Raw : null);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : record(value) ? Object.values(value as Raw) : []);
const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const text = (value: unknown) => (typeof value === 'string' ? value : '');
// Quota times are local without a zone suffix, which Date.parse reads as local time; task and reading
// times carry an offset and microseconds, trimmed to milliseconds for strict (Safari) parsers.
const time = (value: unknown) => {
  const parsed = typeof value === 'string' ? Date.parse(value.replace(/(\.\d{3})\d+/, '$1')) : NaN;
  return Number.isNaN(parsed) ? null : parsed;
};

function parseWindow(value: unknown): QuotaWindow | null {
  const raw = record(value);
  if (!raw) return null;
  return { used: num(raw.used), resetsAt: time(raw.resets_at), fresh: raw.fresh === true, reserve: num(raw.reserve), fullFrom: time(raw.full_from), liftedFrom: time(raw.lifted_from) };
}

export function parseQuota(value: unknown): QuotaDashboard | null {
  const raw = record(value);
  const generatedAt = time(raw?.generated_at);
  if (!raw || generatedAt === null) return null;
  const accounts = list(raw.accounts).flatMap((entry) => {
    const item = record(entry);
    if (!item || typeof item.account !== 'string') return [];
    return [{
      account: item.account,
      asOf: time(item.as_of),
      error: text(item.error),
      fiveHour: parseWindow(item.five_hour),
      week: parseWindow(item.week),
    }];
  });
  const history: Record<string, QuotaPoint[]> = {};
  for (const [account, rows] of Object.entries(record(raw.history) ?? {})) {
    history[account] = list(rows).flatMap((row) => {
      const [at, week] = list(row);
      const parsed = time(at);
      return parsed === null ? [] : [{ at: parsed, week: num(week) }];
    }).sort((a, b) => a.at - b.at);
  }
  const tasks = list(raw.tasks).flatMap<QuotaTask>((entry) => {
    const item = record(entry);
    if (!item) return [];
    const details = {
      name: text(item.name) || text(item.file), executor: text(item.executor), model: text(item.model), effort: text(item.effort),
    };
    if (item.status === 'queued') {
      const queuedAt = time(item.queued_at);
      const position = num(item.position);
      if (queuedAt === null || !Number.isInteger(position) || position < 1) return [];
      return [{ ...details, status: 'queued', startedAt: null, queuedAt, tier: text(item.tier),
        priority: text(item.priority), position, waitingFor: text(item.waiting_for) }];
    }
    const startedAt = time(item.started_at);
    if (startedAt === null) return [];
    return [{
      ...details,
      account: text(item.account), status: text(item.status), startedAt, endedAt: time(item.ended_at),
      fiveHourUsed: typeof item.five_hour_used === 'number' && Number.isFinite(item.five_hour_used) ? item.five_hour_used : null,
      fiveHourCrossed: item.five_hour_crossed === true,
    }];
  });
  return { generatedAt, accounts, advice: list(raw.advice).filter((line): line is string => typeof line === 'string'), history, tasks };
}

const pad = (value: number) => String(value).padStart(2, '0');
export const formatDay = (ms: number) => { const date = new Date(ms); return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`; };
export const formatClock = (ms: number) => { const date = new Date(ms); return `${pad(date.getHours())}:${pad(date.getMinutes())}`; };
export const formatStamp = (ms: number) => `${formatDay(ms)} ${formatClock(ms)}`;

/** Time left until a future moment, e.g. "2 天 12 小时" or "1 小时 23 分钟". */
export function formatCountdown(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days) return `${days} 天 ${hours} 小时`;
  return hours ? `${hours} 小时 ${minutes % 60} 分钟` : `${minutes} 分钟`;
}

/** How long ago a reading was taken, e.g. "刚刚", "3 分钟前", "2 小时前". */
export function formatAge(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  return minutes < 1440 ? `${Math.floor(minutes / 60)} 小时前` : `${Math.floor(minutes / 1440)} 天前`;
}

/** Running or total task time, e.g. "12 秒", "15 分钟" or "1 小时 3 分钟". */
export const formatDuration = (ms: number) => (ms < 60_000 ? `${Math.max(0, Math.floor(ms / 1000))} 秒` : formatCountdown(ms));

export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
