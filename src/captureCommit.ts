import { EMPTY_AGENDA, importAgendaEntries, isAgendaDeadline, parseAgenda, type CalendarEvent } from './agenda';
import { chatPeriodForHour, hasDeadlineMarker, type ChatEntry } from './chatImport';
import { readyCapture, type CaptureDraft } from './captureModel';
import { changeMemo, isDateKey } from './calendarModel';
import { defaultMemoSchedule } from './memoSchedule';
import type { AppData } from './storage';
import type { PlanRequest } from './components/DayPlanner';
import type { MemoPeriod, Task } from './types';

export interface CaptureCommit { persisted: AppData; visible: AppData; count: number }
export interface MemoPromotionRequest { date: string; period: MemoPeriod; text: string; startTime: string; endTime?: string }
const time = (value: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
function includeHours(data: AppData, entries: { date: string; startTime?: string }[]): AppData {
  let schedules = data.dailyMemoSchedules;
  for (const entry of entries) {
    if (!entry.startTime) continue;
    const before = schedules?.[entry.date] ?? defaultMemoSchedule;
    schedules = { ...schedules, [entry.date]: { ...before, mode: before === defaultMemoSchedule ? 'hourly' : before.mode,
      hours: [...new Set([...before.hours, Number(entry.startTime.slice(0, 2))])].sort((a, b) => a - b) } };
  }
  return { ...data, dailyMemoSchedules: schedules };
}
function result(current: AppData, baseline: AppData, visible: AppData, newTasks = current.tasks.slice(0, 0), count = 1): CaptureCommit {
  return { visible, persisted: { ...visible, tasks: [...baseline.tasks, ...newTasks],
    completedTasks: baseline.completedTasks, taskDay: baseline.taskDay }, count };
}
export function captureCommit(current: AppData, baseline: AppData, drafts: CaptureDraft[], now: string, createId: () => string): CaptureCommit {
  if (!drafts.length || drafts.some(draft => !readyCapture(draft))) throw Error('请先补齐预览中的内容、日期和时间。');
  const added = drafts.filter(draft => draft.target === 'task').map(draft => ({
    id: createId(), text: draft.title.trim(), quadrant: draft.quadrant, completed: false, createdAt: now, updatedAt: now,
  }));
  const entries: ChatEntry[] = drafts.filter(draft => draft.target === 'agenda').map(draft => ({
    date: draft.date, period: draft.startTime ? chatPeriodForHour(Number(draft.startTime.slice(0, 2))) : draft.period,
    text: draft.title.trim(), description: draft.title.trim() + (draft.deadline && !draft.startTime && !hasDeadlineMarker(draft.title) ? '（截止）' : ''), ...(draft.startTime && { startTime: draft.startTime, hour: Number(draft.startTime.slice(0, 2)) }),
    ...(draft.endTime && !draft.deadline && { endTime: draft.endTime }),
    ...(draft.deadline && draft.startTime && { deadline: true }), sourceText: draft.sourceText,
  }));
  const imported = importAgendaEntries(current.agenda ?? EMPTY_AGENDA, entries, now, createId);
  const visible = includeHours({ ...current, tasks: [...current.tasks, ...added], agenda: imported.agenda }, entries);
  return result(current, baseline, visible, added, added.length + imported.count);
}
export function promoteMemoCommit(current: AppData, baseline: AppData, request: MemoPromotionRequest, now: string, createId: () => string): CaptureCommit {
  const { date, period, text, startTime, endTime } = request;
  if (!isDateKey(date) || !time(startTime) || (endTime && (!time(endTime) || endTime === startTime))) throw Error('请核对日期和起止时间。');
  if (!text.trim() || current.dailyMemos[date]?.[period] !== text) throw Error('备忘录内容已变更，请重新选择。');
  const agenda = current.agenda ?? EMPTY_AGENDA;
  const task: Task = { id: createId(), text, quadrant: 'important-not-urgent', completed: false, createdAt: now, updatedAt: now };
  const event: CalendarEvent = { id: createId(), date, period: chatPeriodForHour(Number(startTime.slice(0, 2))),
    startTime, ...(endTime && { endTime }), text, completed: false, createdAt: now, updatedAt: now, taskId: task.id,
    memoPromotion: { date, period, taskId: task.id } };
  const next = parseAgenda({ ...agenda, events: [...agenda.events, event] });
  return result(current, baseline, { ...current, agenda: next, tasks: [...current.tasks, task],
    dailyMemos: changeMemo(current.dailyMemos, date, period, '') }, [task]);
}

export function undoMemoPromotion(current: AppData, baseline: AppData, eventId: string): CaptureCommit {
  const agenda = current.agenda ?? EMPTY_AGENDA;
  const event = agenda.events.find(item => item.id === eventId);
  if (!event?.memoPromotion) throw Error('这条日程无法撤回转换。');
  const { date, period, taskId } = event.memoPromotion;
  const memo = current.dailyMemos[date]?.[period] ?? '';
  const text = memo && memo !== event.text ? `${memo}\n\n${event.text}` : event.text;
  const events = agenda.events.filter(item => item.id !== eventId);
  const savedTask = baseline.tasks.find(task => task.id === taskId);
  const liveTask = current.tasks.find(task => task.id === taskId);
  // Keep a generated task if it has independent edits or another schedule.
  const removeTask = savedTask && savedTask.createdAt === event.createdAt && savedTask.updatedAt === savedTask.createdAt &&
    !savedTask.completed && JSON.stringify(liveTask) === JSON.stringify(savedTask) && !events.some(item => item.taskId === taskId);
  const visible: AppData = { ...current, agenda: { ...agenda, events, receipts: agenda.receipts.filter(item => item.eventId !== eventId) },
    dailyMemos: changeMemo(current.dailyMemos, date, period, text), tasks: removeTask ? current.tasks.filter(task => task.id !== taskId) : current.tasks };
  const commit = result(current, baseline, visible);
  if (removeTask) commit.persisted.tasks = baseline.tasks.filter(task => task.id !== taskId);
  return commit;
}
export function planCommit(current: AppData, baseline: AppData, request: PlanRequest, now: string, createId: () => string): CaptureCommit {
  if (!isDateKey(request.date) || !time(request.startTime) || (request.endTime && (!time(request.endTime) || request.endTime === request.startTime))) throw Error('请核对日期和起止时间。');
  const agenda = current.agenda ?? EMPTY_AGENDA;
  const source = request.eventId ? agenda.events.find(event => event.id === request.eventId) : undefined;
  if (request.eventId && !source) throw Error('日程已变更，请重新选择。');
  const task = request.taskId ? baseline.tasks.find(task => task.id === request.taskId) : undefined;
  if (request.taskId && (!task || JSON.stringify(current.tasks.find(item => item.id === task.id)) !== JSON.stringify(task))) {
    throw Error('任务修改尚未保存，请等自动保存完成后再安排时间。');
  }
  if (!source && !task) throw Error('请先选择要安排的事项。');
  if (!source && agenda.events.some(event => event.taskId === task?.id && event.date === request.date)) throw Error('此任务当天已有日程，请编辑已有安排。');
  const seriesDate = source?.repeat && source.repeat !== 'none'
    ? new Date(Date.parse(source.date) + Date.parse(request.date) - Date.parse(request.occurrenceDate ?? source.date)).toISOString().slice(0, 10) : request.date;
  const deadline = source && isAgendaDeadline(source);
  const event: CalendarEvent = source ? { ...source, date: seriesDate,
    startTime: request.startTime, endTime: deadline ? undefined : request.endTime,
    deadline: deadline ? true : source.deadline,
    period: chatPeriodForHour(Number(request.startTime.slice(0, 2))), updatedAt: now } : {
    id: createId(), text: task!.text, date: request.date, startTime: request.startTime, endTime: request.endTime,
    period: chatPeriodForHour(Number(request.startTime.slice(0, 2))), taskId: task!.id, completed: task!.completed, createdAt: now, updatedAt: now,
  };
  const next = parseAgenda({ ...agenda, events: source ? agenda.events.map(item => item.id === source.id ? event : item) : [...agenda.events, event] });
  return result(current, baseline, includeHours({ ...current, agenda: next }, [{ date: request.date, startTime: request.startTime }]));
}
