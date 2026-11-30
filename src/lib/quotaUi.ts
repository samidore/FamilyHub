/** Read-only quota dashboard page: household sign-in, live opsQuota subscription, and rendering. */
import { onValue, ref } from 'firebase/database';
import { FirebaseHouseholdSession, hasCompleteFirebaseConfig, type FirebaseConfig, type HouseholdSessionStatus } from './householdSession.ts';
import { buildQuotaChart } from './quotaChart.ts';
import {
  escapeHtml, formatCountdown, formatStamp, groupAccounts, parseQuota, staleAfterMs,
  type QuotaAccount, type QuotaDashboard, type QuotaWindow,
} from './quotaView.ts';

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const pct = (value: number) => `${Math.round(value * 10) / 10}%`;

function resetText(slot: QuotaWindow, now: number) {
  if (slot.fresh) return '窗口未开';
  if (slot.resetsAt === null) return '重置时间未知';
  return `重置 ${formatStamp(slot.resetsAt)} · ${slot.resetsAt > now ? '还剩 ' : ''}${formatCountdown(slot.resetsAt - now)}`;
}

function aheadText(ahead: number) {
  return ahead > 0 ? `超前 ${pct(ahead)}` : ahead < 0 ? `落后 ${pct(-ahead)}` : '与进度持平';
}

function row(entry: QuotaAccount, slot: QuotaWindow | null, meta: (slot: QuotaWindow) => string) {
  const name = escapeHtml(entry.account);
  const attrs = `class="quota-row" data-account="${name}" data-error="${Boolean(entry.error)}"`;
  if (entry.error) return `<div ${attrs}><div class="quota-row-head"><span>${name}</span></div><p class="quota-error">${escapeHtml(entry.error)}</p></div>`;
  if (!slot) return '';
  return `<div ${attrs}><div class="quota-row-head"><span>${name}</span><strong>已用 ${pct(slot.used)}</strong></div><p class="quota-meta">${meta(slot)}</p></div>`;
}

function card(kind: string, title: string, groups: QuotaAccount[][], pick: (entry: QuotaAccount) => QuotaWindow | null, meta: (slot: QuotaWindow) => string) {
  const body = groups.map((group) => `<div class="quota-group">${group.map((entry) => row(entry, pick(entry), meta)).join('')}</div>`).join('');
  return `<article class="quota-card" data-card="${kind}"><h2>${title}</h2>${body}</article>`;
}

function cards(accounts: QuotaAccount[], now: number) {
  const groups = groupAccounts(accounts);
  return card('five-hour', '5 小时', groups, (entry) => entry.fiveHour,
    (slot) => resetText(slot, now) + (slot.reserve > 0 ? ` · 留量线 ${pct(100 - slot.reserve)}` : ''))
    + card('week', '本周', groups, (entry) => entry.week, (slot) => `${resetText(slot, now)} · ${aheadText(slot.ahead)}`);
}

export function renderQuota(data: QuotaDashboard, now: number) {
  const advice = get('quota-advice');
  advice.innerHTML = data.advice.map((line) => `<li>${escapeHtml(line)}</li>`).join('');
  advice.hidden = !data.advice.length;
  get('quota-cards').innerHTML = cards(data.accounts, now);
  get('quota-chart').innerHTML = buildQuotaChart(data, now);
  const stale = now - data.generatedAt > staleAfterMs;
  get('quota-footer').innerHTML = `数据生成于 ${formatStamp(data.generatedAt)}${stale ? ' <strong class="quota-stale">数据过期</strong>' : ''}`;
}

export function mountQuotaUi(config: Partial<FirebaseConfig>) {
  const app = get('quota-app');
  const message = get('quota-message');
  const signIn = get<HTMLButtonElement>('quota-sign-in');
  const refresh = get<HTMLButtonElement>('quota-refresh-access');
  const retry = get<HTMLButtonElement>('quota-retry');
  const signOut = get<HTMLButtonElement>('quota-sign-out');
  let data: QuotaDashboard | null = null;
  let connectedUid = '';
  let stop: (() => void) | undefined;

  const draw = () => {
    app.hidden = !data;
    if (data) renderQuota(data, Date.now());
  };
  const setNote = (text: string, canRetry = false) => {
    message.textContent = text;
    message.hidden = !text;
    retry.hidden = !canRetry;
  };
  const listen = (session: FirebaseHouseholdSession, uid: string) => {
    stop?.();
    data = null; draw();
    setNote('正在读取额度数据…');
    stop = onValue(ref(session.database, `households/${config.householdId}/opsQuota`), (snapshot) => {
      const value = snapshot.val();
      data = parseQuota(value);
      draw();
      setNote(data ? '' : value === null ? '还没有额度数据：发布脚本尚未运行。' : '额度数据格式不正确。');
    }, () => {
      if (connectedUid === uid) setNote('额度数据读取失败，请重试。', true);
    });
  };
  const show = (session: FirebaseHouseholdSession, status: HouseholdSessionStatus) => {
    signIn.hidden = !(status.connection === 'signed-out' || (status.connection === 'error' && !status.email));
    refresh.hidden = !(status.connection === 'pending' || (status.connection === 'error' && Boolean(status.email)));
    signOut.hidden = !status.email;
    if (status.connection !== 'connected' || !status.uid) {
      stop?.(); stop = undefined; connectedUid = ''; data = null; draw();
      retry.hidden = true;
      setNote(status.error || status.label);
      return;
    }
    if (connectedUid !== status.uid) { connectedUid = status.uid; listen(session, status.uid); }
  };

  if (!hasCompleteFirebaseConfig(config)) {
    setNote('FamilyHub 的 Firebase 配置不完整，无法读取额度数据。');
    return;
  }
  const session = new FirebaseHouseholdSession(config);
  const act = (button: HTMLButtonElement, action: () => Promise<void>) => {
    button.disabled = true;
    void action().catch(() => show(session, session.getStatus())).finally(() => { button.disabled = false; });
  };
  signIn.addEventListener('click', () => act(signIn, () => session.signInWithGoogle()));
  refresh.addEventListener('click', () => act(refresh, () => session.refreshAccess()));
  signOut.addEventListener('click', () => act(signOut, () => session.signOut()));
  retry.addEventListener('click', () => { if (connectedUid) listen(session, connectedUid); });
  session.subscribe((status) => show(session, status));
  void session.ready.catch((error: Error) => setNote(error.message));
  // Countdowns and the stale flag follow the clock, not the last publish.
  window.setInterval(draw, 30_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) draw(); });
}
