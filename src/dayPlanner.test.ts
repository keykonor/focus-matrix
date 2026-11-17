import { describe, expect, it } from 'vitest';
import { layoutDay, movedEndTime, visiblePlannerHours, type TimedItem } from './dayPlanner';

const block = (id: string, startTime: string, endTime?: string, deadline?: boolean): TimedItem => ({ id, startTime, endTime, deadline });

describe('day planner geometry', () => {
  it('positions minute starts and makes explicit durations proportional', () => {
    const items = layoutDay([block('a', '09:15', '10:45'), block('b', '12:00', '12:30')], Array.from({ length: 24 }, (_, i) => i));
    expect(items[0]).toMatchObject({ id: 'a', top: 703, height: 114, column: 0, columns: 1, point: false });
    expect(items[1]).toMatchObject({ id: 'b', top: 912, height: 38 });
  });

  it('keeps simultaneous and chained overlapping events in separate columns', () => {
    const items = layoutDay([block('a', '09:00', '10:00'), block('b', '09:30', '10:30'), block('c', '10:00', '11:00'), block('d', '12:00', '13:00')], [9, 10, 11, 12]);
    expect(items.map(({ id, column, columns }) => ({ id, column, columns }))).toEqual([
      { id: 'a', column: 0, columns: 2 }, { id: 'b', column: 1, columns: 2 },
      { id: 'c', column: 0, columns: 2 }, { id: 'd', column: 0, columns: 1 },
    ]);
  });

  it('clips midnight blocks at the day boundary while retaining their actual next-day end', () => {
    expect(layoutDay([block('night', '23:30', '01:15')], [23])[0]).toMatchObject({ top: 38, height: 38, endMinute: 1515, continuesNextDay: true, point: false });
  });

  it('renders start-only events and deadlines as points without inventing an end', () => {
    const items = layoutDay([block('start', '10:15'), block('due', '10:15', undefined, true)], [10]);
    expect(items[0]).toMatchObject({ top: 19, point: true, endMinute: undefined, columns: 2 });
    expect(items[1]).toMatchObject({ top: 19, point: true, endMinute: undefined, columns: 2 });
  });

  it('retains every hour intersected by events and previews even when hidden by the memo layout', () => {
    expect(visiblePlannerHours([8, 17], [block('meeting', '09:45', '11:00'), block('preview', '23:20', '00:30')])).toEqual([8, 9, 10, 17, 23]);
    expect(layoutDay([block('meeting', '09:45', '11:00')], [8, 9, 10, 17])[0]).toMatchObject({ top: 133, height: 95 });
  });

  it('can display a previous-day overnight continuation without showing its previous-day start', () => {
    expect(layoutDay([{ ...block('continued', '23:30', '01:15'), dayOffset: -1 }], [0, 1])[0]).toMatchObject({ top: 0, height: 95, continuesPreviousDay: true, continuesNextDay: false });
  });

  it('preserves explicit duration when a block is moved across midnight and preserves point events', () => {
    expect(movedEndTime('23:30', '01:15', '22:45')).toBe('00:30');
    expect(movedEndTime('09:15', '10:45', '23:30')).toBe('01:00');
    expect(movedEndTime('10:00', undefined, '12:00')).toBeUndefined();
  });
});
