import { agendaForDate, agendaTimeLabel, EMPTY_AGENDA, isAgendaDeadline, overnightAgendaForDate, type AgendaData } from './agenda';
import { dateFromKey, isDateKey, localDateKey } from './calendarModel';
import type { CompletedTaskRecord } from './completedTasks';
import { visibleTaskText } from './taskImages';
import { quadrantNames, type Task } from './types';

export interface WeeklyReviewRecord { source: string; report: string; modelLabel: string; fingerprint?: string }
export const weeklySourceLimit = 6000;
export const isReviewProfileId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
const periods = { morning: '早上', afternoon: '下午', evening: '晚上' };

export function shiftReviewDate(date: string, days: number): string {
  const local = dateFromKey(date);
  local.setDate(local.getDate() + days);
  return localDateKey(local);
}

export function weekStart(date: string): string {
  return shiftReviewDate(date, -((dateFromKey(date).getDay() + 6) % 7));
}

function taskDate(stamp?: string): string | undefined {
  return stamp && Number.isFinite(Date.parse(stamp)) ? localDateKey(new Date(stamp)) : undefined;
}

function reviewSchedule(agenda: AgendaData, start: string) {
  return Array.from({ length: 7 }, (_, offset) => shiftReviewDate(start, offset)).flatMap(date =>
    [...overnightAgendaForDate(agenda, date), ...agendaForDate(agenda, date)].map(event => ({
      date,
      title: visibleTaskText(event.text).trim().slice(0, 200),
      time: event.occurrenceDate < date ? `00:00–${event.endTime}（昨日延续）` :
        agendaTimeLabel(event) || (isAgendaDeadline(event) ? '截止' : periods[event.period]),
      checked: event.isCompleted,
      taskId: event.taskId,
      period: event.period,
    })));
}

export function buildWeeklyReview({ start, today, tasks, archived, agenda = EMPTY_AGENDA }: {
  start: string; today: string; tasks: Task[]; archived: CompletedTaskRecord[]; agenda?: AgendaData;
}) {
  const end = shiftReviewDate(start, 6);
  const through = today < end ? today : end;
  const nextStart = shiftReviewDate(start, 7);
  const schedule = reviewSchedule(agenda, start);
  const nextSchedule = reviewSchedule(agenda, nextStart);
  const linked = new Set(schedule.map(item => item.taskId).filter(Boolean));
  const inWeek = (date?: string) => date !== undefined && start <= date && date <= through;
  const records = new Map(tasks.map(task => [task.id, task]));
  for (const { task } of archived) {
    const completion = taskDate(task.completedAt);
    if (inWeek(completion) && !inWeek(taskDate(records.get(task.id)?.completedAt))) records.set(task.id, task);
    else if (!completion && inWeek(taskDate(task.createdAt)) && !records.has(task.id)) records.set(task.id, task);
  }
  const completedTaskIds = new Set<string>();
  const weekTasks = [...records.values()].flatMap(task => {
    const title = visibleTaskText(task.text).trim().slice(0, 160);
    const created = taskDate(task.createdAt);
    const completed = task.completed ? taskDate(task.completedAt) : undefined;
    if (!title || (created && created > through) || (completed && completed < start) ||
      !(inWeek(created) || inWeek(completed) || linked.has(task.id))) return [];
    const status = inWeek(completed) ? '本周完成' : task.completed && !completed ? '已勾选，完成日期未知' : '待完成';
    if (status === '本周完成') completedTaskIds.add(task.id);
    return [{ title, priority: quadrantNames[task.quadrant], created, completed, status }];
  });
  const completed = weekTasks.filter(item => item.status === '本周完成').length;
  const unknown = weekTasks.filter(item => item.status === '已勾选，完成日期未知').length;
  const completedItems = weekTasks.flatMap(item => item.status === '本周完成' && item.completed
    ? [{ date: item.completed, title: item.title, kind: '任务' }] : []);
  for (const event of agenda.events) {
    const dates = event.repeat === 'daily' || event.repeat === 'weekly' ? event.completedDates ?? [] :
      event.completed && !completedTaskIds.has(event.taskId ?? '') ? [taskDate(event.completedAt)] : [];
    const title = visibleTaskText(event.text).trim();
    for (const date of dates) {
      if (date && inWeek(date) && title) completedItems.push({ date, title, kind: '日程' });
    }
  }
  completedItems.sort((first, second) => first.date.localeCompare(second.date));
  const followUp = tasks.flatMap(task => {
    const created = taskDate(task.createdAt);
    const title = visibleTaskText(task.text).trim();
    return !task.completed && title && (!created || created <= through)
      ? [{ title: title.slice(0, 65), priority: quadrantNames[task.quadrant] }] : [];
  });
  return {
    start, end, through, nextStart, nextEnd: shiftReviewDate(nextStart, 6), tasks: weekTasks, schedule, nextSchedule, followUp, completedItems,
    counts: { total: weekTasks.length, completed, unknown, pending: weekTasks.length - completed - unknown },
  };
}

export function buildWeeklyContext(input: Parameters<typeof buildWeeklyReview>[0], source: string) {
  const model = buildWeeklyReview(input);
  const history = Array.from({ length: 4 }, (_, index) => {
    const start = shiftReviewDate(model.start, -(index + 1) * 7);
    const week = buildWeeklyReview({ ...input, start });
    return {
      周起始: start, 已完成任务: week.counts.completed, 已完成日程: week.completedItems.length - week.counts.completed,
      待完成任务: week.counts.pending, 日程: week.schedule.length,
      完成任务优先级: Object.values(quadrantNames).map(priority => ({
        priority, count: week.tasks.filter(task => task.status === '本周完成' && task.priority === priority).length,
      })).filter(item => item.count > 0),
      日程时段分布: Object.fromEntries(Object.entries(periods).map(([period, label]) =>
        [label, week.schedule.filter(item => item.period === period).length])),
    };
  }).filter(week => week.已完成任务 || week.待完成任务 || week.日程 || week.已完成日程);
  const { tasks, schedule, nextSchedule, followUp, completedItems, ...summary } = model;
  const short = <T extends { title: string }>(items: T[], limit: number) =>
    items.slice(0, limit).map(item => ({ ...item, title: item.title.slice(0, 65) }));
  const bareSchedule = (rows: typeof schedule) => rows.map(({ taskId, period, ...row }) => ({ ...row, 关联待办: Boolean(taskId) }));
  const payload = {
    ...summary, 补充任务清单: source.trim(), 近四周本机记录: history,
    本周完成明细: short(completedItems, completedItems.length),
    本周任务: short(tasks.filter(task => task.status !== '本周完成'), 20),
    本周日程: short(bareSchedule(schedule), 20), 下周日程: short(bareSchedule(nextSchedule), 18), 待跟进: followUp.slice(0, 10),
    明细总数: { tasks: tasks.length, schedule: schedule.length, nextSchedule: nextSchedule.length, completed: completedItems.length },
  };
  // Preserve confirmed completions first when the transport's input limit is reached.
  const encoder = new TextEncoder();
  let context = JSON.stringify(payload);
  for (const rows of [payload.本周日程, payload.本周任务, payload.下周日程, payload.待跟进, payload.本周完成明细]) {
    while (rows.length && encoder.encode(context).length > 42_000) {
      rows.pop();
      context = JSON.stringify(payload);
    }
  }
  return { model, context };
}

export async function weeklyContextSignature(context: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(context));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function parseWeeklyReviews(value: unknown): Record<string, WeeklyReviewRecord> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw Error('每周整理记录无法读取');
  const entries = Object.entries(value);
  for (const [date, record] of entries) {
    if (!isDateKey(date) || !record || typeof record.source !== 'string' || typeof record.report !== 'string' ||
      typeof record.modelLabel !== 'string' || record.fingerprint !== undefined &&
      (typeof record.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(record.fingerprint))) throw Error('每周整理记录无法读取');
  }
  return Object.fromEntries(entries);
}
