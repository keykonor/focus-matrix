export interface PlanRequest { eventId?: string; taskId?: string; date: string; startTime: string; endTime?: string; occurrenceDate?: string }
export interface TimedItem { id: string; startTime: string; endTime?: string; deadline?: boolean; dayOffset?: number }
export interface TimedLayout extends TimedItem { top: number; height: number; column: number; columns: number; point: boolean; endMinute?: number; continuesNextDay: boolean; continuesPreviousDay: boolean }
export const PLANNER_HOUR_HEIGHT = 76;
export const ALL_PLANNER_HOURS = Array.from({ length: 24 }, (_, hour) => hour);

export function timeMinutes(time: string): number {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN;
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

function range(item: TimedItem) {
  const start = timeMinutes(item.startTime) + (item.dayOffset ?? 0) * 1440;
  let end = item.endTime && !item.deadline ? timeMinutes(item.endTime) + (item.dayOffset ?? 0) * 1440 : undefined;
  if (end !== undefined && end < start) end += 1440;
  return { start, end };
}

export function visiblePlannerHours(hours: number[], items: TimedItem[]): number[] {
  const visible = new Set(hours.filter(hour => Number.isInteger(hour) && hour >= 0 && hour < 24));
  for (const item of items) {
    const { start, end } = range(item);
    if (!Number.isFinite(start) || end !== undefined && (!Number.isFinite(end) || end <= 0) || start >= 1440) continue;
    const first = Math.max(0, Math.floor(start / 60));
    const last = Math.min(23, end === undefined ? first : Math.ceil(end / 60) - 1);
    for (let hour = first; hour <= last; hour++) visible.add(hour);
  }
  return [...visible].sort((a, b) => a - b);
}

/** Map a real minute to the compact timeline while retaining minute precision. */
export function plannerMinuteTop(minute: number, hours: number[]): number {
  return hours.reduce((height, hour) => height + Math.max(0, Math.min(60, minute - hour * 60)) / 60 * PLANNER_HOUR_HEIGHT, 0);
}

export function layoutDay(items: TimedItem[], hours: number[]): TimedLayout[] {
  const rows = visiblePlannerHours(hours, []);
  const laidOut = items.flatMap(item => {
    const { start, end } = range(item);
    if (!Number.isFinite(start) || start >= 1440 || end !== undefined && (!Number.isFinite(end) || end <= 0) || end === undefined && start < 0) return [];
    if (!rows.includes(Math.floor(Math.max(0, start) / 60))) return [];
    const top = plannerMinuteTop(Math.max(0, start), rows);
    return [{ ...item, top, height: end === undefined ? 24 : Math.max(18, plannerMinuteTop(Math.min(1440, end), rows) - top),
      column: 0, columns: 1, point: end === undefined, endMinute: end,
      continuesNextDay: end !== undefined && end > 1440, continuesPreviousDay: start < 0 }];
  }).sort((a, b) => a.top - b.top);
  let group: TimedLayout[] = [];
  let occupiedUntil: number[] = [];
  let groupEnd = -1;
  const finishGroup = () => { for (const item of group) item.columns = occupiedUntil.length; };
  for (const item of laidOut) {
    if (item.top >= groupEnd) {
      finishGroup(); group = []; occupiedUntil = []; groupEnd = -1;
    }
    const bottom = item.top + Math.max(24, item.height);
    const available = occupiedUntil.findIndex(end => end <= item.top);
    item.column = available === -1 ? occupiedUntil.length : available;
    occupiedUntil[item.column] = bottom;
    groupEnd = Math.max(groupEnd, bottom);
    group.push(item);
  }
  finishGroup();
  return laidOut;
}

export function movedEndTime(start: string, end: string | undefined, next: string): string | undefined {
  if (!end) return undefined;
  const duration = (timeMinutes(end) - timeMinutes(start) + 1440) % 1440;
  const minute = (timeMinutes(next) + duration) % 1440;
  if (!Number.isFinite(minute)) return undefined;
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}
