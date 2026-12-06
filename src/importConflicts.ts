import { agendaForDate, agendaSpansOverlap, agendaTimeSpan, isAgendaDeadline, type AgendaData, type CalendarEvent } from './agenda';
import type { ChatEntry } from './chatImport';
import { hourLabel, memoHours, type DailyMemoSchedules } from './memoSchedule';
import { memoPeriods, type DailyMemos, type MemoPeriod } from './types';

export interface ImportConflictRow {
  date: string;
  time: string;
  text: string;
  source: 'calendar' | 'batch' | 'memo';
}

interface ImportConflicts { overlaps: ImportConflictRow[]; needsReview: ImportConflictRow[] }
interface Slot { row: ImportConflictRow; start: number; end: number; exact: boolean }

const dayMinutes = 1440;
const periodWindows = {
  morning: { time: '早上', start: 0, end: 720 },
  afternoon: { time: '下午', start: 720, end: 1080 },
  evening: { time: '晚上', start: 1080, end: dayMinutes },
} satisfies Record<MemoPeriod, { time: string; start: number; end: number }>;

function slot(date: string, time: string, text: string, source: ImportConflictRow['source'], start: number, end: number, exact = false): Slot {
  const midnight = Date.parse(date) / 60_000;
  return { row: { date, time, text, source }, start: midnight + start, end: midnight + end, exact };
}

function eventSlot(event: Pick<CalendarEvent, 'date' | 'text' | 'period' | 'startTime' | 'endTime' | 'deadline'>, source: 'calendar' | 'batch'): Slot | undefined {
  if (isAgendaDeadline(event)) return;
  const { date, period, text, startTime, endTime } = event;
  const range = agendaTimeSpan(event);
  if (startTime && range) {
    const time = endTime ? `${startTime}–${endTime < startTime ? '次日 ' : ''}${endTime}` : startTime;
    return slot(date, time, text, source, range.start, range.end, true);
  }
  const window = periodWindows[period];
  return slot(date, window.time, text, source, window.start, window.end);
}

export function findImportConflicts(agenda: AgendaData, selected: ReadonlyMap<number, ChatEntry>, memos: DailyMemos, schedules?: DailyMemoSchedules) {
  const drafts = [...selected].flatMap(([id, entry]) => {
    if (entry.quadrant && !entry.includeAgenda) return [];
    const item = eventSlot({ ...entry, text: entry.description ?? entry.text }, 'batch');
    return item ? [{ id, item }] : [];
  });
  const days = new Set(drafts.flatMap(({ item }) => {
    // Include occurrences that start on either side of midnight.
    const date = Date.parse(item.row.date);
    return [-1, 0, 1].map(offset => new Date(date + offset * dayMinutes * 60_000).toISOString().slice(0, 10));
  }));
  const calendarSlots: Slot[] = [];
  for (const date of days) {
    for (const event of agendaForDate(agenda, date)) {
      if (event.isCompleted) continue;
      const item = eventSlot({ ...event, date }, 'calendar');
      if (item) calendarSlots.push(item);
    }
    for (const period of memoPeriods) {
      const text = memos[date]?.[period]?.trim();
      if (!text) continue;
      const { time, start, end } = periodWindows[period];
      calendarSlots.push(slot(date, time, text, 'memo', start, end));
    }
    for (const hour of memoHours) {
      const text = schedules?.[date]?.notes[hour]?.trim();
      if (text) calendarSlots.push(slot(date, hourLabel(hour), text, 'memo', hour * 60, (hour + 1) * 60));
    }
  }
  const all = [...calendarSlots, ...drafts.map(({ item }) => item)].sort((a, b) => a.start - b.start);
  const results = new Map<number, ImportConflicts>();
  for (const { id, item } of drafts) {
    const overlaps: ImportConflictRow[] = [];
    const needsReview: ImportConflictRow[] = [];
    for (const other of all) {
      if (item === other || !agendaSpansOverlap(item, other)) continue;
      (item.exact && other.exact ? overlaps : needsReview).push(other.row);
    }
    if (overlaps.length || needsReview.length) results.set(id, { overlaps, needsReview });
  }
  return results;
}
