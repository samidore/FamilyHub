/** Read-only quota dashboard page: household sign-in, live opsQuota subscription, and rendering. */
import { onValue, ref } from 'firebase/database';
import { FirebaseHouseholdSession, hasCompleteFirebaseConfig, type FirebaseConfig, type HouseholdSessionStatus } from './householdSession.ts';
import { accountColor, buildQuotaChart } from './quotaChart.ts';
import { buildTaskList, tickTasks } from './quotaTasks.ts';
import {
  escapeHtml, formatAge, formatClock, formatCountdown, formatStamp, groupAccounts, isQuotaStale, isRunningTask, parseQuota,
  type QuotaAccount, type QuotaDashboard, type QuotaWindow,
} from './quotaView.ts';

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const num = (value: number) => String(Math.round(value * 10) / 10);
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const hourMs = 3_600_000;

// Each card is one rolling window that ends at resets_at; only the weekly one needs the date and bars.
interface WindowKind { kind: string; title: string; span: number | null; stamp: (ms: number) => string; pick: (entry: QuotaAccount) => QuotaWindow | null }
const windowKinds: WindowKind[] = [
  { kind: 'five-hour', title: '5 小时', span: null, stamp: formatClock, pick: (entry) => entry.fiveHour },
  { kind: 'week', title: '本周', span: 7 * 24 * hourMs, stamp: formatStamp, pick: (entry) => entry.week },
];

// An account with a reserve may only use up to 100 − reserve, so usage reads as x/y of that budget.
function usage(slot: QuotaWindow) {
  const budget = 100 - slot.reserve;
  return slot.reserve > 0
    ? { text: `${num(slot.used)}% / ${num(budget)}%`, fraction: clamp(slot.used / budget) }
    : { text: `${num(slot.used)}%`, fraction: clamp(slot.used / 100) };
}

function bar(kind: 'used' | 'time', label: string, fraction: number, color = '', marks: Record<string, number> = {}) {
  const style = `width:${(fraction * 100).toFixed(1)}%${color ? `;background:${color}` : ''}`;
  const lines = Object.entries(marks).map(([mark, at]) => `<b class="quota-mark" data-mark="${mark}" style="left:${(at * 100).toFixed(1)}%"></b>`).join('');
  return `<div class="quota-bar" data-bar="${kind}"><span>${label}</span><div class="quota-track"><i style="${style}"></i>${lines}</div></div>`;
}

function row(entry: QuotaAccount, win: WindowKind, color: string, now: number) {
  const name = escapeHtml(entry.account);
  const attrs = `class="quota-row" data-account="${name}" data-error="${Boolean(entry.error)}"`;
  const head = (value: string) => `<div class="quota-row-head"><span class="quota-name">${name}</span>${value}</div>`;
  if (entry.error) return `<div ${attrs}>${head('')}<p class="quota-error">${escapeHtml(entry.error)}</p></div>`;
  const slot = win.pick(entry);
  if (!slot) return '';
  // The reading age is per account, so it sits once on the short 5-hour meta line.
  const age = win.span === null && entry.asOf !== null ? `<span class="quota-age">读数 ${formatAge(now - entry.asOf)}</span>` : '';
  const foot = (meta: string) => (age ? `<div class="quota-foot"><p class="quota-meta">${meta}</p>${age}</div>` : `<p class="quota-meta">${meta}</p>`);
  // Past its reset time the published usage is stale: the 5-hour window reads as not started, the weekly one as reset.
  const reset = !slot.fresh && slot.resetsAt !== null && slot.resetsAt < now;
  if (reset && win.span !== null) return `<div ${attrs}>${head('<strong class="quota-used">已重置</strong>')}${foot('等下次数据更新')}</div>`;
  if (reset) return `<div ${attrs}>${head('')}${foot('窗口未开')}</div>`;
  const used = usage(slot);
  const top = head(`<strong class="quota-used"><small>已用</small> ${used.text}</strong>`);
  if (slot.fresh) return `<div ${attrs}>${top}${foot('窗口未开')}</div>`;
  // Only the weekly card draws bars; the 5-hour usage is read from the numbers.
  const bars = win.span === null ? [] : [bar('used', '额度', used.fraction, color)];
  let meta = '重置时间未知';
  if (slot.resetsAt !== null) {
    const left = slot.resetsAt - now;
    // Marks on the weekly time bar: past "full" (white), even full use of every window leaves quota unspent;
    // past "lifted" (amber, Sami only), the same holds with the reserves lifted.
    const at = { full: slot.fullFrom, lifted: slot.liftedFrom };
    const marks: Record<string, number> = {};
    for (const [mark, time] of Object.entries(at)) if (win.span !== null && time !== null) marks[mark] = clamp(1 - (slot.resetsAt - time) / win.span);
    if (win.span !== null) bars.push(bar('time', '时间', clamp(1 - left / win.span), '', marks));
    meta = `${win.stamp(slot.resetsAt)} 重置 · ${left > 0 ? `还有 ${formatCountdown(left)}` : '已到重置时间'}`;
    if (win.span !== null && left > 0) {
      if (at.full !== null) meta += at.full > now ? ` · 最晚 ${formatStamp(at.full)} 起满跑` : ' · 满跑也用不完';
      if (at.lifted !== null) meta += ` · <span class="quota-lifted">${at.lifted > now ? `放开最晚 ${formatStamp(at.lifted)}` : '放开也用不完'}</span>`;
    }
  }
  return `<div ${attrs}>${top}${bars.join('')}${foot(meta)}</div>`;
}

function cards(accounts: QuotaAccount[], now: number) {
  const groups = groupAccounts(accounts);
  const order = groups.flat();
  return windowKinds.map((win) => {
    const body = groups.map((group) => `<div class="quota-group">${group.map((entry) => row(entry, win, accountColor(entry.account, order.indexOf(entry)), now)).join('')}</div>`).join('');
    return `<article class="quota-card" data-card="${win.kind}"><h2>${win.title}</h2>${body}</article>`;
  }).join('');
}

export function renderQuota(data: QuotaDashboard, now: number) {
  const advice = get('quota-advice');
  advice.innerHTML = data.advice.map((line) => `<li>${escapeHtml(line)}</li>`).join('');
  advice.hidden = !data.advice.length;
  get('quota-cards').innerHTML = cards(data.accounts, now);
  get('quota-chart').innerHTML = buildQuotaChart(data, now);
  get('quota-tasks').innerHTML = buildTaskList(data.tasks, now);
  const running = data.tasks.filter(isRunningTask).length;
  const count = get('quota-tab-count');
  count.textContent = String(running);
  count.hidden = !running;
  const updated = get('quota-updated');
  const stale = isQuotaStale(data.generatedAt, now);
  updated.classList.toggle('quota-stale', stale);
  updated.textContent = `更新于 ${formatClock(data.generatedAt)}${stale ? ' · 数据过期' : ''}`;
}

// Two top tabs switch between the quota and task views; the choice is not persisted.
function mountTabs() {
  const tabs = ['quota', 'tasks'].map((view) => ({ tab: get<HTMLButtonElement>(`quota-tab-${view}`), panel: get(`quota-view-${view}`) }));
  for (const { tab } of tabs) {
    tab.addEventListener('click', () => {
      for (const other of tabs) {
        other.tab.setAttribute('aria-selected', String(other.tab === tab));
        other.panel.hidden = other.tab !== tab;
      }
    });
  }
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
  mountTabs();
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
  window.setInterval(() => tickTasks(get('quota-tasks'), Date.now()), 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) draw(); });
}
