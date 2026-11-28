import { EMPTY_AGENDA, parseAgenda, type CalendarEvent } from './agenda';
import { isDateKey } from './calendarModel';
import { planCommit, type CaptureCommit } from './captureCommit';
import { chatPeriodForHour } from './chatImport';
import { movedEndTime } from './dayPlanner';
import type { AppData } from './storage';
import { memoPeriods, type MemoPeriod, type QuadrantType, type Task } from './types';

export interface BoardDateTarget { date: string; hour?: number; period?: MemoPeriod }

export function placeBoardTask(current: AppData, baseline: AppData, taskId: string, target: BoardDateTarget, now: string, id: () => string): CaptureCommit {
  const task = baseline.tasks.find(item => item.id === taskId);
  if (!task?.text.trim() || JSON.stringify(task) !== JSON.stringify(current.tasks.find(item => item.id === taskId))) {
    throw Error('任务修改尚未保存，请等自动保存完成后再拖到日期。');
  }
  if (!isDateKey(target.date)) throw Error('请选择有效的日期。');
  const agenda = current.agenda ?? EMPTY_AGENDA;
  const links = agenda.events.filter(event => event.taskId === taskId);
  const source = links.find(event => event.date === target.date)
    ?? (links.length === 1 && !links[0].completed && (!links[0].repeat || links[0].repeat === 'none') ? links[0] : undefined);
  if (source?.repeat && source.repeat !== 'none') throw Error('请在日程编辑器中调整重复安排。');
  if (target.hour !== undefined) {
    if (!Number.isInteger(target.hour) || target.hour < 0 || target.hour > 23) throw Error('请选择有效的小时。');
    const startTime = String(target.hour).padStart(2, '0') + ':00';
    const endTime = source?.startTime && movedEndTime(source.startTime, source.endTime, startTime);
    const scheduled = planCommit(current, baseline, { eventId: source?.id, taskId, date: target.date, startTime, endTime }, now, id);
    if (source?.layout !== 'periods') return scheduled;
    const updated = (data: AppData) => ({ ...data, agenda: data.agenda && { ...data.agenda,
      events: data.agenda.events.map(event => event.id === source.id ? { ...event, layout: 'hourly' as const } : event),
    }});
    return { ...scheduled, visible: updated(scheduled.visible), persisted: updated(scheduled.persisted) };
  }
  if (source?.startTime && !target.period) {
    return planCommit(current, baseline, { eventId: source.id, taskId, date: target.date, startTime: source.startTime, endTime: source.endTime }, now, id);
  }
  if (source?.deadline && target.period) throw Error('请在日程编辑器中调整截止时间。');
  const position = { date: target.date, period: target.period ?? source?.period ?? 'afternoon' };
  const event: CalendarEvent = source
    ? { ...source, ...position, layout: 'periods', startTime: undefined, endTime: undefined, updatedAt: now }
    : { ...position, id: id(), taskId, text: task.text, completed: task.completed, completedAt: task.completedAt, createdAt: now, updatedAt: now };
  const next = parseAgenda({ ...agenda, events: source ? agenda.events.map(item => item.id === source.id ? event : item) : [...agenda.events, event] });
  const visible = { ...current, agenda: next };
  return { visible, persisted: { ...visible, tasks: baseline.tasks, completedTasks: baseline.completedTasks, taskDay: baseline.taskDay }, count: 1 };
}

export function placeBoardEvent(current: AppData, baseline: AppData, eventId: string, quadrant: QuadrantType, now: string, id: () => string): CaptureCommit {
  const agenda = current.agenda ?? EMPTY_AGENDA;
  const event = agenda.events.find(item => item.id === eventId);
  if (!event) throw Error('这条日程已变更，请刷新后重试。');
  const previous = event.taskId && baseline.tasks.find(task => task.id === event.taskId);
  if (event.taskId && (!previous || !current.tasks.some(task => task.id === event.taskId))) throw Error('关联任务已归档或删除。');
  const linked: Task = previous ? { ...previous, quadrant, updatedAt: now } :
    { id: id(), text: event.text, quadrant, completed: event.completed, completedAt: event.completedAt, createdAt: now, updatedAt: now };
  const move = (tasks: Task[]) => previous
    ? tasks.map(task => task.id === linked.id ? { ...task, quadrant, updatedAt: now } : task)
    : [...tasks, linked];
  const next = { ...agenda, events: agenda.events.map(row => row === event && !row.taskId ? { ...row, taskId: linked.id, updatedAt: now } : row) };
  const visible = { ...current, agenda: next, tasks: move(current.tasks) };
  return { visible, persisted: { ...visible, tasks: move(baseline.tasks), completedTasks: baseline.completedTasks, taskDay: baseline.taskDay }, count: 1 };
}

export function dateTargetAt(element: Element | null): BoardDateTarget | undefined {
  const calendar = element?.closest<HTMLElement>('.calendar-panel');
  if (!calendar) return;
  const day = element?.closest<HTMLElement>('.calendar-day[data-date]');
  const date = day?.dataset.date ?? calendar.querySelector<HTMLElement>('[data-selected-date]')?.dataset.selectedDate;
  if (!date || !isDateKey(date)) return;
  const hourValue = element?.closest<HTMLElement>('[data-planner-hour]')?.dataset.plannerHour;
  const period = element?.closest<HTMLElement>('[data-board-period]')?.dataset.boardPeriod as MemoPeriod | undefined;
  return { date, ...(hourValue !== undefined && { hour: Number(hourValue) }), ...(period && memoPeriods.includes(period) && { period }) };
}

export function placementLabel(target: BoardDateTarget) {
  const period = target.hour !== undefined ? chatPeriodForHour(target.hour) : target.period;
  return target.date + (target.hour !== undefined ? ' ' + String(target.hour).padStart(2, '0') + ':00'
    : period ? ' ' + {morning:'早上',afternoon:'下午',evening:'晚上'}[period] : '');
}
