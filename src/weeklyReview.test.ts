import { describe, expect, it } from 'vitest';
import { buildWeeklyReview, weekStart } from './weeklyReview';
import { EMPTY_AGENDA, type CalendarEvent } from './agenda';
import type { Task } from './types';

const date = '2026-12-09';
const task = (id: string, createdAt: string, completedAt?: string): Task => ({
  id, text: id, createdAt, updatedAt: completedAt ?? createdAt, completedAt, completed: Boolean(completedAt),
  quadrant: 'important-urgent',
});
const event = (id: string, date: string, taskId?: string): CalendarEvent => ({
  id, date, taskId, text: id, period: 'afternoon', startTime: '13:30', endTime: '14:30',
  completed: false, createdAt: '2026-12-01T12:00:00Z', updatedAt: '2026-12-01T12:00:00Z',
});
describe('weekly review evidence', () => {
  it('uses Monday through Sunday across a year boundary', () => {
    expect(weekStart('2027-01-01')).toBe('2026-12-28');
  });

  it('includes archived and linked work, leaves unknown dates uncounted and separates next week', () => {
    const done = task('已归档', '2026-12-01T12:00:00+08:00', '2026-12-08T10:00:00+08:00');
    const model = buildWeeklyReview({
      start: weekStart(date), today: date, tasks: [
        task('旧待办', '2026-12-01T12:00:00+08:00'),
        { ...task('未知日期', '2026-12-07T12:00:00+08:00'), completed: true },
        task('下周创建', '2026-12-14T12:00:00+08:00'),
      ],
      archived: [{ id: 'record', task: done, archivedAt: '2026-12-09T00:01:00+08:00', archivedDate: date }],
      agenda: { ...EMPTY_AGENDA, events: [event('本周例会', date, '旧待办'), event('下周评审', '2026-12-14')] },
    });
    expect(model.tasks.map(item => [item.title, item.status])).toEqual([
      ['旧待办', '待完成'], ['未知日期', '已勾选，完成日期未知'], ['已归档', '本周完成'],
    ]);
    expect(model.schedule.map(item => item.title)).toEqual(['本周例会']);
    expect(model.nextSchedule.map(item => item.title)).toEqual(['下周评审']);
    expect(model.counts).toEqual({ total: 3, completed: 1, unknown: 1, pending: 1 });
  });
});
