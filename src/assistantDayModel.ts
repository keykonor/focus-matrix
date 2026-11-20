import { agendaForDate, EMPTY_AGENDA, overnightAgendaForDate, type AgendaData, type AgendaOccurrence } from './agenda';
import { localDateKey } from './calendarModel';
import { timeMinutes } from './dayPlanner';
import type { CompletedTaskRecord } from './completedTasks';
import { visibleTaskText } from './taskImages';
import type { Task } from './types';

export interface ReportExcerpt { date: string; text: string; source: string }
export interface AssistantDayInput {
  date: string;
  today: string;
  tasks: Task[];
  completedTasks: CompletedTaskRecord[];
  agenda?: AgendaData;
  excerpts?: ReportExcerpt[];
}

interface ScheduledItem { id: string; time: string; text: string; start?: number; end?: number; order: number }
interface AssistantDayModel {
  schedule: ScheduledItem[];
  conflicts: string[];
  proposals: Task[];
  completed: string[];
  followUp: string[];
  excerpts: ReportExcerpt[];
}

const periods = { morning: '早上', afternoon: '下午', evening: '晚上' };
const priority = { 'important-urgent': 1, 'important-not-urgent': 2, 'urgent-not-important': 3, 'not-important-not-urgent': 4 };
function stampDay(stamp?: string): string | undefined {
  if (typeof stamp !== 'string' || !Number.isFinite(Date.parse(stamp))) return undefined;
  return localDateKey(new Date(stamp));
}

function scheduledItem(event: AgendaOccurrence, date: string): ScheduledItem {
  const id = event.id + '/' + event.occurrenceDate;
  const text = visibleTaskText(event.text);
  if (!event.startTime) return { id, text, time: periods[event.period], order: { morning: 0, afternoon: 720, evening: 1080 }[event.period] };
  const continuation = event.occurrenceDate < date;
  const start = continuation ? 0 : timeMinutes(event.startTime);
  const time = continuation ? '00:00–' + event.endTime + '（昨日延续）'
    : event.deadline ? event.startTime + ' 截止'
    : event.endTime ? event.startTime + '–' + (event.endTime < event.startTime ? '次日 ' : '') + event.endTime
    : event.startTime;
  const end = !event.endTime || event.deadline ? undefined
    : !continuation && event.endTime < event.startTime ? 1440 : timeMinutes(event.endTime);
  return { id, text, time, start, end, order: start };
}

/** Point entries have no inferred duration. A point inside a recorded interval still overlaps it. */
function overlaps(a: ScheduledItem, b: ScheduledItem): boolean {
  if (a.start === undefined || b.start === undefined) return false;
  if (a.start === b.start) return true;
  const [first, second] = a.start < b.start ? [a, b] : [b, a];
  return first.end !== undefined && first.end > second.start!;
}

export function buildAssistantDay({ date, today, tasks, completedTasks, agenda = EMPTY_AGENDA, excerpts = [] }: AssistantDayInput): AssistantDayModel {
  const occurrences = agendaForDate(agenda, date);
  const entries = [...overnightAgendaForDate(agenda, date), ...occurrences];
  const schedule = entries.map(event => scheduledItem(event, date)).sort((a, b) => a.order - b.order);
  const conflicts: string[] = [];
  for (let i = 0; i < schedule.length; i++) {
    const a = schedule[i];
    for (const b of schedule.slice(i + 1)) {
      if (overlaps(a, b)) conflicts.push(a.time + ' ' + a.text + ' ／ ' + b.time + ' ' + b.text);
    }
  }
  const checked = new Map<string, string>();
  for (const task of [...tasks, ...completedTasks.map(record => record.task)]) {
    const text = visibleTaskText(task.text).trim();
    if (text && task.completed && stampDay(task.completedAt) === date && !checked.has('task/' + task.id)) checked.set('task/' + task.id, text);
  }
  const checkedOccurrences = new Set(occurrences.filter(event => event.isCompleted).map(event => event.id));
  for (const event of agenda.events) {
    const repeating = event.repeat === 'daily' || event.repeat === 'weekly';
    const completed = repeating ? checkedOccurrences.has(event.id) : event.completed && stampDay(event.completedAt) === date;
    const id = event.taskId && !repeating ? 'task/' + event.taskId : 'event/' + event.id;
    if (completed && !checked.has(id)) checked.set(id, visibleTaskText(event.text));
  }
  const pending = tasks.filter(task => !task.completed && visibleTaskText(task.text).trim())
    .sort((a, b) => priority[a.quadrant] - priority[b.quadrant]);
  const linked = new Set(entries.map(event => event.taskId));
  const followUp = pending.filter(task => {
    if (date === today) return true;
    const created = stampDay(task.createdAt), updated = stampDay(task.updatedAt);
    return date < today && created && updated && created <= date && updated <= date;
  });
  return { schedule, conflicts, proposals: pending.filter(task => !linked.has(task.id)), completed: [...checked.values()],
    followUp: followUp.map(task => visibleTaskText(task.text)), excerpts: excerpts.filter(item => item.date === date) };
}

export function formatDailyReport(date: string, model: AssistantDayModel): string {
  const section = (title: string, lines: string[], empty: string) =>
    title + '\n' + (lines.length ? lines.map(line => '• ' + line).join('\n') : empty);
  return [date + ' 个人日报',
    section('已完成', model.completed, '暂无可核实的完成记录。'),
    section('当日安排', model.schedule.map(item => item.time + '　' + item.text), '暂无安排。'),
    section('阅读摘录', model.excerpts.map(item => item.text + '　—— ' + item.source), '当天没有加入阅读摘录。'),
    section('待跟进', model.followUp, '暂无可核实的待跟进事项。'),
  ].join('\n\n');
}
