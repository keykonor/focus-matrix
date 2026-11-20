import { expect, it } from 'vitest';
import { placeBoardEvent, placeBoardTask } from './boardPlacement';
import { EMPTY_AGENDA } from './agenda';
import { defaultSettings } from './types';

const day = '2026-11-20';
const time = '2026-11-20T06:00:00.000Z';
const task = { id: 'task', text: '复核材料', quadrant: 'important-urgent' as const, completed: false, createdAt: time, updatedAt: time };
const baseline = { tasks: [task], settings: defaultSettings, dailyMemos: {}, agenda: EMPTY_AGENDA };
const id = () => 'new';

it('links a drop at a chosen date and hour and moves the existing link on that date', () => {
  const result = placeBoardTask(baseline, baseline, task.id, {date: day, hour: 15}, time, id);
  expect(result.persisted.agenda?.events[0]).toMatchObject({ taskId: task.id, startTime: '15:00' });
  const moved = placeBoardTask(result.visible, result.persisted, task.id, {date: day, period: 'evening'}, time, id);
  expect(moved.persisted.agenda?.events).toHaveLength(1);
  expect(moved.persisted.agenda?.events[0]).toMatchObject({ taskId: task.id, period: 'evening', startTime: undefined });
});

it('moves a linked task to its new quadrant without writing its unrelated draft', () => {
  const placed = placeBoardTask(baseline, baseline, task.id, {date: day}, time, id);
  const current = {...placed.visible, tasks: [{...task, text: '尚未保存'}]};
  const moved = placeBoardEvent(current, placed.persisted, 'new', 'urgent-not-important', time, id);
  expect(moved.persisted.tasks).toEqual([{ ...task, quadrant: 'urgent-not-important' }]);
  expect(moved.visible.tasks[0].text).toBe('尚未保存');
});

it('creates one task for a standalone calendar item and reuses it on subsequent drops', () => {
  const standalone = {...baseline, agenda:{...EMPTY_AGENDA,events:[{id:'event',date:day,period:'morning' as const, text:'早会', completed:false,createdAt:time,updatedAt:time}]}};
  const moved = placeBoardEvent(standalone, standalone, 'event', 'urgent-not-important', time, id);
  expect(moved.persisted.agenda?.events[0].taskId).toBe('new');
  const again = placeBoardEvent(moved.visible, moved.persisted, 'event', 'important-not-urgent', time, id);
  expect(again.persisted.tasks.filter(task => task.text === '早会')).toHaveLength(1);
});
