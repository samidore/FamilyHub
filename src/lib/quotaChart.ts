/** Builds the 7-day weekly-usage line chart (SVG + legend) for all quota accounts. */
import { escapeHtml, formatDay, groupAccounts, type QuotaDashboard } from './quotaView.ts';

// Categorical colours lifted for the dark surface; colour follows the account, not its position.
const seriesColors: Record<string, string> = {
  'claude-main': '#4d9bf5', 'claude-sami': '#f7894f', 'codex-main': '#9d87ff', 'codex-sami': '#2fd3a6', 'agy-main': '#f4cf65',
};
const spareColors = ['#f5bd3d', '#f28fba', '#5ccf63', '#f26b6b'];
export const accountColor = (account: string, index: number) => seriesColors[account] ?? spareColors[index % spareColors.length];

const W = 340, H = 190, left = 40, right = 10, top = 10, bottom = 24;
const days = 7, dayMs = 86_400_000;
const escape = escapeHtml;

export function buildQuotaChart(data: QuotaDashboard, now: number) {
  const start = now - days * dayMs;
  const x = (at: number) => left + ((at - start) / (now - start)) * (W - left - right);
  const y = (percent: number) => top + (1 - Math.min(100, Math.max(0, percent)) / 100) * (H - top - bottom);
  const parts: string[] = [];
  for (const level of [0, 50, 100]) {
    parts.push(`<line class="quota-grid" x1="${left}" x2="${W - right}" y1="${y(level)}" y2="${y(level)}"/>`,
      `<text class="quota-axis" x="${left - 6}" y="${y(level) + 4}" text-anchor="end">${level}%</text>`);
  }
  const midnight = new Date(start); midnight.setHours(24, 0, 0, 0);
  for (let tick = midnight.getTime(); tick < now; tick = new Date(tick).setHours(24, 0, 0, 0)) {
    parts.push(`<text class="quota-axis" x="${x(tick)}" y="${H - 6}" text-anchor="middle">${formatDay(tick)}</text>`);
  }
  const legend: string[] = [];
  groupAccounts(data.accounts).flat().forEach((entry, index) => {
    const color = accountColor(entry.account, index);
    const points = (data.history[entry.account] ?? []).filter((point) => point.at >= start && point.at <= now);
    if (points.length > 1) {
      parts.push(`<polyline class="quota-line" data-account="${escape(entry.account)}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" points="${points.map((point) => `${x(point.at).toFixed(1)},${y(point.week).toFixed(1)}`).join(' ')}"/>`);
    }
    const last = points.at(-1);
    if (last) parts.push(`<circle cx="${x(last.at).toFixed(1)}" cy="${y(last.week).toFixed(1)}" r="4" fill="${color}" class="quota-dot"/>`);
    legend.push(`<li><i style="background:${color}"></i>${escape(entry.account)}${last ? ` <small>${Math.round(last.week)}%</small>` : ''}</li>`);
  });
  return `<svg class="quota-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="近 7 天各账号周用量">${parts.join('')}</svg><ul class="quota-legend">${legend.join('')}</ul>`;
}
