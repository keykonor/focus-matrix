import { describe, it, expect } from 'vitest';
import { captureCommit, planCommit } from './captureCommit';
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
    expect(() => planCommit(current, baseline, { taskId: 'old', date: '2026-11-18', startTime: '09:00' }, stamp, id)).toThrow(/Enter|回车/);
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
