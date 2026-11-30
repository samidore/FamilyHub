/** Parses the published quota dashboard and formats its times for display.
 * Reads: households/<id>/opsQuota (RTDB JSON from scripts/publish-quota.mjs; null and empty fields are absent)
 */
export interface QuotaWindow { used: number; resetsAt: number | null; fresh: boolean; reserve: number }
export interface QuotaAccount { account: string; error: string; fiveHour: QuotaWindow | null; week: QuotaWindow | null }
export interface QuotaPoint { at: number; week: number }
export interface QuotaDashboard {
  generatedAt: number;
  accounts: QuotaAccount[];
  advice: string[];
  history: Record<string, QuotaPoint[]>;
}

export const staleAfterMs = 2 * 3600_000;

// Fixed display order, grouped; accounts not listed form a trailing group.
const accountGroups = [['claude-main'], ['codex-main', 'codex-sami'], ['claude-sami']];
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
// Times are local and carry no zone suffix, which Date.parse reads as local time.
const time = (value: unknown) => {
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isNaN(parsed) ? null : parsed;
};

function parseWindow(value: unknown): QuotaWindow | null {
  const raw = record(value);
  if (!raw) return null;
  return { used: num(raw.used), resetsAt: time(raw.resets_at), fresh: raw.fresh === true, reserve: num(raw.reserve) };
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
      error: typeof item.error === 'string' ? item.error : '',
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
  return { generatedAt, accounts, advice: list(raw.advice).filter((line): line is string => typeof line === 'string'), history };
}

const pad = (value: number) => String(value).padStart(2, '0');
export const formatDay = (ms: number) => { const date = new Date(ms); return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`; };
export const formatClock = (ms: number) => { const date = new Date(ms); return `${pad(date.getHours())}:${pad(date.getMinutes())}`; };
export const formatStamp = (ms: number) => `${formatDay(ms)} ${formatClock(ms)}`;

/** Time left until a future moment, e.g. "2 天 12 小时" or "1 小时 23 分". */
export function formatCountdown(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days) return `${days} 天 ${hours} 小时`;
  return hours ? `${hours} 小时 ${minutes % 60} 分` : `${minutes} 分`;
}

export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);