import { describe, it, expect } from 'vitest';
import { captureCommit, planCommit, promoteMemoCommit, undoMemoPromotion } from './captureCommit';
import { defaultSettings } from './types';
import { EMPTY_AGENDA, parseAgenda } from './agenda';
import type { AppData } from './storage';
import type { CaptureDraft } from './captureModel';

const stamp = '2026-11-18T01:00:00.000Z';
const task = { id: 'old', text: '已提交文字', quadrant: 'important-not-urgent' as const, completed: false, createdAt: stamp, updatedAt: stamp };
const baseline: AppData = { tasks: [task], settings: defaultSettings, dailyMemos: {}, agenda: EMPTY_AGENDA };
const current = { ...baseline, tasks: [{ ...task, text: '未提交草稿' }] };
const draft: CaptureDraft = { title: '新任务', date: '', startTime: '', endTime: '', period: 'afternoon', target: 'task', quadrant: 'important-urgent', deadline: false, sourceText: '新任务', suggestedDate: false };
let next = 0;
const id = () => `new-${++next}`;
describe('narrow capture commits', () => {
  it('moves a memo into one agenda record and retains adjacent notes, attachments and matrix drafts', () => {
    const date = '2026-11-18';
    const dailyMemoSchedules = { [date]: { mode: 'periods' as const, hours: [9], notes: { '9': '小时备忘' }, attachments: { afternoon: '附件' } } };
    const live = { ...current, dailyMemoSchedules, dailyMemos: { [date]: { morning: '保留', afternoon: '面试\n准备简历', evening: '', updatedAt: stamp } } };
    const request = { date, period: 'afternoon' as const, text: '面试\n准备简历', startTime: '19:30', endTime: '20:15' };
    const result = promoteMemoCommit(live, baseline, request, stamp, id);
    const [event] = parseAgenda(JSON.parse(JSON.stringify(result.persisted.agenda))).events;
    const added = result.persisted.tasks[1];
    expect(event).toMatchObject({ date, period: 'evening', startTime: '19:30', endTime: '20:15', taskId: added.id,
      text: request.text, memoPromotion: { date, period: 'afternoon', taskId: added.id } });
    expect(added).toMatchObject({ text: request.text, quadrant: 'important-not-urgent', completed: false });
    expect(result.persisted.dailyMemos[date]).toMatchObject({ morning: '保留', afternoon: '' });
    expect(result.persisted.dailyMemoSchedules).toEqual(dailyMemoSchedules);
    expect(result.persisted.tasks).toEqual([...baseline.tasks, added]);
    expect(result.visible.tasks).toEqual([...current.tasks, added]);
    expect(() => promoteMemoCommit(result.visible, baseline, request, stamp, id)).toThrow(/内容已变更/);
    const undo = undoMemoPromotion(result.visible, result.persisted, event.id);
    expect(undo.persisted.dailyMemos[date]).toMatchObject({ morning: '保留', afternoon: request.text, evening: '' });
    expect(undo.persisted.agenda).toEqual(EMPTY_AGENDA);
    expect(undo.persisted.dailyMemoSchedules).toEqual(dailyMemoSchedules);
    expect(undo.persisted.tasks).toEqual(baseline.tasks);
    expect(undo.visible.tasks).toEqual(current.tasks);
  });
  it('requires a valid start time and preserves independent memo and task edits on undo', () => {
    const date = '2026-11-18';
    const live = { ...current, dailyMemos: { [date]: { morning: '', afternoon: '', evening: '原备忘', updatedAt: stamp } } };
    const request = { date, period: 'evening' as const, text: '原备忘', startTime: '' };
    expect(() => promoteMemoCommit(live, baseline, request, stamp, id)).toThrow(/时间/);
    const change = promoteMemoCommit(live, baseline, { ...request, startTime: '23:30', endTime: '01:00' }, stamp, id);
    const [event] = change.visible.agenda!.events;
    const edited = { ...change.visible.tasks[1], text: '待办新草稿' };
    const next = { ...change.visible, tasks: [change.visible.tasks[0], edited],
      agenda: { ...EMPTY_AGENDA, events: [{ ...event, date: '2026-11-19', text: '编辑过的日程' }] },
      dailyMemos: { [date]: { ...live.dailyMemos[date], evening: '转换后新写的备忘' } } };
    const undo = undoMemoPromotion(next, change.persisted, event.id);
    expect(undo.persisted.dailyMemos[date].evening).toBe('转换后新写的备忘\n\n编辑过的日程');
    expect(undo.visible.tasks).toEqual(next.tasks);
    expect(undo.persisted.tasks).toEqual(change.persisted.tasks);
    expect(() => undoMemoPromotion(undo.visible, undo.persisted, event.id)).toThrow();
  });
  it('adds confirmed tasks without committing unrelated matrix drafts', () => {
    const result = captureCommit(current, baseline, [draft], stamp, id);
    expect(result.persisted.tasks.map(t => t.text)).toEqual(['已提交文字', '新任务']);
    expect(result.visible.tasks.map(t => t.text)).toEqual(['未提交草稿', '新任务']);
    expect(baseline.tasks).toEqual([task]);
  });
  it('creates a whole calendar batch atomically and deduplicates events', () => {
    const result = captureCommit(current, baseline, [{ ...draft, target: 'agenda', date: '2026-11-18', startTime: '23:30', endTime: '00:30' }], stamp, id);
    expect(result.persisted.tasks).toEqual(baseline.tasks);
    expect(parseAgenda(result.persisted.agenda).events[0]).toMatchObject({ text: '新任务', startTime: '23:30', endTime: '00:30' });
    expect(result.persisted.dailyMemoSchedules?.['2026-11-18'].hours).toContain(23);
    expect(captureCommit(result.visible, result.persisted, [{ ...draft, target: 'agenda', date: '2026-11-18', startTime: '23:30', endTime: '00:30' }], stamp, id).count).toBe(0);
  });
  it('rejects the complete batch when any record is incomplete', () => {
    expect(() => captureCommit(current, baseline, [draft, { ...draft, target: 'agenda', date: '2026-02-30' }], stamp, id)).toThrow();
  });
  it('keeps a date-only deadline visible without inventing a clock time', () => {
    const result = captureCommit(current, baseline, [{ ...draft, title: '报名', target: 'agenda', date: '2026-11-19', deadline: true }], stamp, id);
    expect(result.persisted.agenda?.events[0].text).toContain('截止');
    expect(result.persisted.agenda?.events[0].startTime).toBeUndefined();
  });
  it('refuses to schedule an uncommitted task and never saves that text implicitly', () => {
    expect(() => planCommit(current, baseline, { taskId: 'old', date: '2026-11-18', startTime: '09:00' }, stamp, id)).toThrow(/自动保存/);
  });
  it('links the committed task without changing it and keeps memos', () => {
    const result = planCommit(baseline, baseline, { taskId: 'old', date: '2026-11-18', startTime: '09:30', endTime: '10:30' }, stamp, id);
    expect(result.persisted.tasks).toEqual(baseline.tasks);
    expect(result.persisted.agenda?.events[0]).toMatchObject({ taskId: 'old', text: task.text, startTime: '09:30' });
    expect(result.persisted.dailyMemos).toEqual(baseline.dailyMemos);
  });
  it('moves the complete repeated series by the delta from the selected occurrence', () => {
    const source = { ...task, id: 'repeat', date: '2026-11-04', period: 'morning' as const, startTime: '09:00', repeat: 'weekly' as const };
    const data = { ...baseline, agenda: { ...EMPTY_AGENDA, events: [source] } };
    const change = planCommit(data, data, { eventId: 'repeat', occurrenceDate: '2026-11-18', date: '2026-11-19', startTime: '10:00' }, stamp, id);
    expect(change.persisted.agenda?.events[0]).toMatchObject({ date: '2026-11-05', startTime: '10:00', repeat: 'weekly' });
  });
});
