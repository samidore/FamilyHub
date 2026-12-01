/** Agent task list under the quota cards: running tasks with a live clock above finished ones with their total time. */
import { escapeHtml, formatClock, formatDay, formatDuration, formatElapsed, formatStamp, type QuotaTask } from './quotaView.ts';

const finishedLabels: Record<string, string> = { completed: '完成', failed: '失败', stopped: '停止' };

// Times from today show the clock only; older ones add the date.
const when = (ms: number, now: number) => (formatDay(ms) === formatDay(now) ? formatClock(ms) : formatStamp(ms));

function item(task: QuotaTask, now: number) {
  const running = task.endedAt === null;
  const who = [task.agent, task.account].filter(Boolean).map(escapeHtml).join(' · ');
  const time = running
    ? `<span class="task-time" data-started="${task.startedAt}">${formatElapsed(now - task.startedAt)}</span>`
    : `<span class="task-time">${formatDuration(task.endedAt! - task.startedAt)}</span>`;
  const state = running
    ? `<span class="task-state"><i></i>${when(task.startedAt, now)} 开始</span>`
    : `<span class="task-state">${finishedLabels[task.status] ?? escapeHtml(task.status)} ${when(task.endedAt!, now)}</span>`;
  return `<li class="task" data-status="${running ? 'running' : escapeHtml(task.status)}">`
    + `<div class="task-line"><span class="task-name">${escapeHtml(task.name)}</span>${time}</div>`
    + `<div class="task-line task-sub"><span class="task-who">${who}</span>${state}</div></li>`;
}

function group(kind: string, title: string, tasks: QuotaTask[], now: number) {
  if (!tasks.length) return '';
  return `<h3 class="task-group-title">${title}<span>${tasks.length}</span></h3>`
    + `<ol class="task-list" data-group="${kind}">${tasks.map((task) => item(task, now)).join('')}</ol>`;
}

export function buildTaskList(tasks: QuotaTask[], now: number) {
  const running = tasks.filter((task) => task.endedAt === null);
  const finished = tasks.filter((task) => task.endedAt !== null);
  return group('running', '进行中', running, now) + group('finished', '已结束', finished, now);
}

/** Advances the running clocks between full redraws. */
export function tickTasks(root: HTMLElement, now: number) {
  root.querySelectorAll<HTMLElement>('[data-started]').forEach((clock) => {
    clock.textContent = formatElapsed(now - Number(clock.dataset.started));
  });
}
