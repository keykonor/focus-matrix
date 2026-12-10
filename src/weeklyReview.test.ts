import { describe, expect, it } from 'vitest';
import { buildWeeklyContext, buildWeeklyReview, weekStart } from './weeklyReview';
import { EMPTY_AGENDA, type CalendarEvent } from './agenda';
import type { Task } from './types';

const date = '2026-12-09';
const localNoon = (day: number) => new Date(2026, 11, day, 12).toISOString();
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
        { ...task('未知日期', localNoon(7)), completed: true },
        task('下周创建', localNoon(14)),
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

  it('sends all ordinary-sized completions and personalizes from ISO weeks of local evidence', () => {
    const completedAt = '2026-12-08T10:00:00+08:00';
    const tasks = Array.from({ length: 40 }, (_, index) => task(`已完成 ${index}`, completedAt, completedAt));
    const previous = task('上周完成的任务', '2026-12-02T10:00:00+08:00', '2026-12-02T17:00:00+08:00');
    const input = { start: weekStart(date), today: date, tasks: [...tasks, previous], archived: [], agenda: {
      ...EMPTY_AGENDA, events: [
        { ...event('已关联', '2026-12-08', tasks[0].id), completed: true, completedAt },
        { ...event('独立已完成', '2026-12-08'), completed: true, completedAt },
        event('上周例会', '2026-12-02'),
      ],
    } };
    const { model, context } = buildWeeklyContext(input, '');
    const payload = JSON.parse(context);
    expect(model.completedItems).toHaveLength(41);
    expect(payload.本周完成明细).toHaveLength(41);
    expect(payload.近四周本机记录).toMatchObject([{ 周起始: '2026-11-30', 已完成任务: 1, 日程时段分布: { 下午: 1 } }]);
    expect(JSON.parse(buildWeeklyContext({ ...input, tasks: [], agenda: EMPTY_AGENDA }, '').context).近四周本机记录).toEqual([]);
  });
});
