/** Agent task cards for the 任务 view: executor, model, effort and account as tags; running time ticks live. */
import { escapeHtml, formatClock, formatDay, formatDuration, formatStamp, type QuotaTask } from './quotaView.ts';

const finishedLabels: Record<string, string> = { completed: '完成', failed: '失败', stopped: '停止' };
const names: Record<string, string> = { claude: 'Claude', codex: 'Codex', gpt: 'GPT', opus: 'Opus', sonnet: 'Sonnet', sol: 'Sol', terra: 'Terra', luna: 'Luna' };
const label = (value: string) => names[value] ?? value;

// Times from today show the clock only; older ones add the date.
const when = (ms: number, now: number) => (formatDay(ms) === formatDay(now) ? formatClock(ms) : formatStamp(ms));

function tags(task: QuotaTask) {
  const out: string[] = [];
  if (task.executor) out.push(`<span class="tag tag-exec">${escapeHtml(label(task.executor))}</span>`);
  // A GPT executor running the gpt model would read "GPT GPT"; show it once.
  if (task.model && task.model !== task.executor) out.push(`<span class="tag tag-model">${escapeHtml(label(task.model))}</span>`);
  if (task.effort) out.push(`<span class="tag tag-effort" data-effort="${escapeHtml(task.effort)}">${escapeHtml(task.effort)}</span>`);
  if (task.account) out.push(`<span class="tag tag-account" data-account="${escapeHtml(task.account)}">${escapeHtml(task.account)}</span>`);
  return out.length ? `<div class="task-tags">${out.join('')}</div>` : '';
}

function item(task: QuotaTask, now: number) {
  const running = task.endedAt === null;
  const status = running ? 'running' : task.status;
  const time = running
    ? `<span class="task-time" data-started="${task.startedAt}">${formatDuration(now - task.startedAt)}</span>`
    : `<span class="task-time">${formatDuration(task.endedAt! - task.startedAt)}</span>`;
  const state = running
    ? `<span class="task-state"><i></i>${when(task.startedAt, now)} 开始</span>`
    : `<span class="task-state">${finishedLabels[task.status] ?? escapeHtml(task.status)} · ${when(task.endedAt!, now)}</span>`;
  const burn = task.fiveHourUsed === null ? ''
    : `<span class="task-burn"><small>5h 额度${task.fiveHourCrossed ? '（跨窗）' : ''}</small> ${task.fiveHourCrossed ? '≥' : ''}${Math.round(task.fiveHourUsed * 10) / 10}%</span>`;
  return `<li class="task" data-status="${escapeHtml(status)}" data-executor="${escapeHtml(task.executor)}">${tags(task)}`
    + `<p class="task-name">${escapeHtml(task.name)}</p>`
    + `<div class="task-foot"><div class="task-when">${time}${state}</div>${burn}</div></li>`;
}

function group(kind: string, title: string, tasks: QuotaTask[], now: number) {
  if (!tasks.length) return '';
  return `<h2 class="task-group-title">${title}<span>${tasks.length}</span></h2>`
    + `<ol class="task-list" data-group="${kind}">${tasks.map((task) => item(task, now)).join('')}</ol>`;
}

export function buildTaskList(tasks: QuotaTask[], now: number) {
  if (!tasks.length) return '<p class="task-empty">暂无任务</p>';
  const running = tasks.filter((task) => task.endedAt === null);
  const finished = tasks.filter((task) => task.endedAt !== null);
  return group('running', '进行中', running, now) + group('finished', '已结束', finished, now);
}

/** Advances the running clocks between full redraws. */
export function tickTasks(root: HTMLElement, now: number) {
  root.querySelectorAll<HTMLElement>('[data-started]').forEach((clock) => {
    clock.textContent = formatDuration(now - Number(clock.dataset.started));
  });
}
