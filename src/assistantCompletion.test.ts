import { describe, expect, it, vi } from 'vitest';
import { EMPTY_AGENDA, setAgendaCompletion } from './agenda';
import { cloudTasks, retainLocalSubtasks } from './subtasks';
import { changeTask, newTask } from './taskModel';

describe('dated completion evidence', () => {
  const stamp = '2026-11-20T03:15:00.000Z';
  it('records the checkbox transition and preserves it through text edits, until unchecked', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(stamp));
      const done = changeTask(newTask('important-urgent'), { completed: true });
      vi.setSystemTime(new Date('2026-11-21T10:00:00.000Z'));
      expect(changeTask(done, { text: 'after editing' })).toHaveProperty('completedAt', stamp);
      expect(changeTask(done, { completed: false }).completedAt).toBeUndefined();
    } finally { vi.useRealTimers(); }
  });
  it('saves when a single event was checked independently of its scheduled date', () => {
    const agenda = { ...EMPTY_AGENDA, events: [{ id: 'a', period: 'morning' as const, date: '2026-11-18',
      text: '审阅', completed: false, createdAt: stamp, updatedAt: stamp }] };
    const done = setAgendaCompletion(agenda, 'a', '2026-11-18', true, stamp);
    expect(done.events[0]).toHaveProperty('completedAt', stamp);
    expect(setAgendaCompletion(done, 'a', '2026-11-18', false, stamp).events[0].completedAt).toBeUndefined();
  });
  it('keeps local evidence across unrelated cloud edits and clears it on remote reopening', () => {
    const done = { ...newTask('important-not-urgent'), completed: true, completedAt: stamp };
    const [remote] = cloudTasks([done]);
    expect(remote).not.toHaveProperty('completedAt');
    expect(retainLocalSubtasks([done], [{ ...remote, text: 'changed' }])[0]).toHaveProperty('completedAt', stamp);
    expect(retainLocalSubtasks([done], [{ ...remote, completed: false }])[0].completedAt).toBeUndefined();
  });
});
