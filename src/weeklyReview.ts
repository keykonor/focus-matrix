import { agendaForDate, agendaTimeLabel, EMPTY_AGENDA, isAgendaDeadline, overnightAgendaForDate, type AgendaData } from './agenda';
import { dateFromKey, isDateKey, localDateKey } from './calendarModel';
import type { CompletedTaskRecord } from './completedTasks';
import { visibleTaskText } from './taskImages';
import { quadrantNames, type Task } from './types';

export interface WeeklyReviewRecord { source: string; report: string; modelLabel: string }
export const weeklySourceLimit = 6000;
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
  const weekTasks = [...records.values()].flatMap(task => {
    const title = visibleTaskText(task.text).trim().slice(0, 160);
    const created = taskDate(task.createdAt);
    const completed = task.completed ? taskDate(task.completedAt) : undefined;
    if (!title || (created && created > through) || (completed && completed < start) ||
      !(inWeek(created) || inWeek(completed) || linked.has(task.id))) return [];
    const status = inWeek(completed) ? '本周完成' : task.completed && !completed ? '已勾选，完成日期未知' : '待完成';
    return [{ title, priority: quadrantNames[task.quadrant], created, completed, status }];
  });
  const completed = weekTasks.filter(item => item.status === '本周完成').length;
  const unknown = weekTasks.filter(item => item.status === '已勾选，完成日期未知').length;
  const followUp = tasks.flatMap(task => {
    const created = taskDate(task.createdAt);
    const title = visibleTaskText(task.text).trim();
    return !task.completed && title && (!created || created <= through)
      ? [{ title: title.slice(0, 65), priority: quadrantNames[task.quadrant] }] : [];
  });
  return {
    start, end, through, nextStart, nextEnd: shiftReviewDate(nextStart, 6), tasks: weekTasks, schedule, nextSchedule, followUp,
    counts: { total: weekTasks.length, completed, unknown, pending: weekTasks.length - completed - unknown },
  };
}

export function parseWeeklyReviews(value: unknown): Record<string, WeeklyReviewRecord> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw Error('每周整理记录无法读取');
  const entries = Object.entries(value);
  for (const [date, record] of entries) {
    if (!isDateKey(date) || !record || typeof record.source !== 'string' || typeof record.report !== 'string' ||
      typeof record.modelLabel !== 'string') throw Error('每周整理记录无法读取');
  }
  return Object.fromEntries(entries);
}
