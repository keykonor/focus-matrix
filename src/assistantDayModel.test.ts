import { describe, expect, it } from 'vitest';
import { buildAssistantDay, formatDailyReport, type AssistantDayInput } from './assistantDayModel';
import { EMPTY_AGENDA, type CalendarEvent } from './agenda';
import type { Task } from './types';

const date = '2026-11-20';
const noon = new Date(2026, 10, 20, 12).toISOString();
const later = new Date(2026, 10, 21, 12).toISOString();
const earlier = new Date(2026, 10, 18, 12).toISOString();
const task = (id: string, patch: Partial<Task> = {}): Task => ({
  id, text: id, quadrant: 'important-not-urgent', createdAt: earlier, updatedAt: earlier, completed: false, ...patch,
});
const event = (id: string, patch: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id, text: id, date, period: 'afternoon', completed: false, createdAt: earlier, updatedAt: earlier, ...patch,
});
const base: AssistantDayInput = { date, today: date, tasks: [], completedTasks: [], agenda: EMPTY_AGENDA };

describe('daily planning and personal report', () => {
  it('only attributes completions to dated evidence and counts a linked task once', () => {
    const done = task('当天完成', { completed: true, completedAt: noon, updatedAt: later });
    const model = buildAssistantDay({ ...base, tasks: [done, task('只有修改时间', { completed: true, updatedAt: noon })],
      completedTasks: [
        { id: 'copy', archivedAt: later, archivedDate: '2026-11-21', task: done },
        { id: 'old', archivedAt: noon, archivedDate: date, task: task('之前完成', { completed: true, completedAt: earlier }) },
      ], agenda: { ...EMPTY_AGENDA, events: [
        event('未确认计划'), event('关联日程', { completed: true, completedAt: noon, taskId: done.id }),
        event('迟办的事项', { date: '2026-11-18', completed: true, completedAt: noon }),
        event('重复复盘', { date: '2026-11-19', repeat: 'daily', completedDates: [date] }),
      ] } });
    expect(model.completed).toEqual(['当天完成', '迟办的事项', '重复复盘']);
    expect(model.schedule.map(item => item.text)).toContain('未确认计划');
  });
  it('shows existing precision, overnight carryover and conflicts on the selected day', () => {
    const model = buildAssistantDay({ ...base, agenda: { ...EMPTY_AGENDA, events: [
      event('值班', { date: '2026-11-19', startTime: '22:00', endTime: '01:00' }),
      event('发布', { startTime: '00:45', endTime: '02:20' }),
      event('阅读'), event('交稿', { startTime: '15:45', deadline: true }),
    ] } });
    expect(model.schedule.map(item => [item.time, item.text])).toEqual(expect.arrayContaining([
      ['00:00–01:00（昨日延续）', '值班'], ['00:45–02:20', '发布'], ['下午', '阅读'], ['15:45 截止', '交稿'],
    ]));
    expect(model.conflicts).toHaveLength(1);
    expect(model.conflicts[0]).toContain('值班');
    expect(model.conflicts[0]).toContain('发布');
    expect(model.conflicts[0]).toContain('00:45');
  });
  it('prioritizes pending tasks and omits linked tasks already on the selected day', () => {
    const model = buildAssistantDay({ ...base, tasks: [task('次要', {quadrant: 'not-important-not-urgent'}), task('可安排'),
      task('紧急', { quadrant: 'important-urgent' }), task('已有安排'), task('空', {text: '  '})],
      agenda: { ...EMPTY_AGENDA, events: [event('提前开始', { taskId: '已有安排', repeat: 'daily', date: '2026-11-18' })] } });
    expect(model.proposals.map(item => item.id)).toEqual(['紧急', '可安排', '次要']);
  });
  it('includes only explicitly added excerpts for this day, and excludes later tasks from a historical report', () => {
    const model = buildAssistantDay({ ...base, today: '2026-11-21', tasks: [
      task('当天未处理'), task('后来新增', { createdAt: later, updatedAt: later }), task('后来修改', { updatedAt: later }),
    ], excerpts: [{ date, source: '第 8 期 · 城市笔记', text: '保存的原句' },
      { date: '2026-11-19', source: '第 7 期', text: '别日摘录' }] });
    const report = formatDailyReport(date, model);
    expect(report).toContain('第 8 期 · 城市笔记');
    expect(report).toContain('保存的原句');
    expect(report).toContain('当天未处理');
    expect(report).not.toMatch(/后来新增|后来修改|别日摘录/);
  });
});
