import { expect, it } from 'vitest';
import { EMPTY_AGENDA, type CalendarEvent } from './agenda';
import type { ChatEntry } from './chatImport';
import { findImportConflicts } from './importConflicts';

const date = '2026-12-06';
const stamp = `${date}T00:00:00.000Z`;
const meeting: ChatEntry = { date, period: 'afternoon', text: '要导入的汇报', startTime: '14:00', endTime: '16:00' };
const event = (id: string, fields: Partial<CalendarEvent> = {}): CalendarEvent => ({
  ...meeting, id, text: id, completed: false, createdAt: stamp, updatedAt: stamp, ...fields,
});

it('lists saved and selected batch overlaps by date, exact time and content', () => {
  const agenda = { ...EMPTY_AGENDA, events: [
    event('重复例会', { date: '2026-11-29', repeat: 'weekly', startTime: '13:30', endTime: '14:30' }),
    event('相邻', { startTime: '16:00', endTime: '17:00' }),
    event('截止', { deadline: true, endTime: undefined }),
    event('已完成', { completed: true }),
  ] };
  const batch = new Map([[1, meeting], [2, { ...meeting, startTime: '15:30', endTime: undefined, text: '待导入讨论' }]]);
  expect(findImportConflicts(agenda, batch, {}).get(1)).toEqual({
    overlaps: [
      { date, time: '13:30–14:30', text: '重复例会', source: 'calendar' },
      { date, time: '15:30', text: '待导入讨论', source: 'batch' },
    ], needsReview: [],
  });
});

it('accounts for overnight continuations and distinguishes approximate times', () => {
  const agenda = { ...EMPTY_AGENDA, events: [
    event('夜间值班', { date: '2026-12-05', startTime: '23:30', endTime: '00:30' }),
    event('早上未定', { period: 'morning', startTime: undefined, endTime: undefined }),
    event('只有日期（截止）', { period: 'morning', startTime: undefined, endTime: undefined }),
  ] };
  const memos = { [date]: { morning: '取设备', afternoon: '', evening: '', updatedAt: stamp } };
  const schedules = { [date]: { mode: 'periods' as const, hours: [0], notes: { 0: '检查系统' } } };
  const batch = new Map([[1, { ...meeting, startTime: '00:10', endTime: '00:45' }]]);
  expect(findImportConflicts(agenda, batch, memos, schedules).get(1)).toEqual({
    overlaps: [{ date: '2026-12-05', time: '23:30–次日 00:30', text: '夜间值班', source: 'calendar' }],
    needsReview: [
      { date, time: '早上', text: '早上未定', source: 'calendar' },
      { date, time: '早上', text: '取设备', source: 'memo' },
      { date, time: '00:00', text: '检查系统', source: 'memo' },
    ],
  });
});

it('does not report a conflict from the saved layout alone or a cutoff import', () => {
  const schedules = { [date]: { mode: 'periods' as const, hours: [14], notes: {} } };
  const batch = new Map([[1, meeting], [2, { ...meeting, endTime: undefined, deadline: true, text: '交稿' }]]);
  expect(findImportConflicts(EMPTY_AGENDA, batch, {}, schedules).size).toBe(0);
});
