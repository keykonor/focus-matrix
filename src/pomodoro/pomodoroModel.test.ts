import { describe, expect, it } from 'vitest';
import {
  advancePhase,
  createInitialPomodoroState,
  defaultPomodoroConfig,
  displayClockMs,
  extendPomodoro,
  formatClock,
  parsePomodoroConfig,
  switchPomodoroMode,
  tickPomodoro,
} from './pomodoroModel';

import { parseBreakScreenParams } from './BreakScreen';

describe('pomodoro model', () => {
  it('clamps out-of-range config values and falls back safely', () => {
    expect(parsePomodoroConfig(null)).toEqual(defaultPomodoroConfig);
    expect(parsePomodoroConfig({
      workMinutes: 999,
      shortBreakMinutes: 0,
      longBreakMinutes: -5,
      roundsBeforeLongBreak: 1,
      countdownMinutes: 500,
      autoStartBreak: true,
      breakScreenEnabled: false,
      breakStrictMode: true,
      drinkWaterPopup: false,
    })).toMatchObject({
      workMinutes: 120,
      shortBreakMinutes: 1,
      longBreakMinutes: 1,
      roundsBeforeLongBreak: 2,
      countdownMinutes: 180,
      autoStartBreak: true,
      autoStartWork: false,
      breakScreenEnabled: false,
      breakStrictMode: true,
      drinkWaterPopup: false,
    });
  });

  it('parses break screen query params safely', () => {
    expect(parseBreakScreenParams('?break=1&duration=300&phase=long-break&strict=1&water=1&preview=0')).toEqual({
      durationSecs: 300,
      phase: 'long-break',
      strict: true,
      drinkWater: true,
      preview: false,
    });
    expect(parseBreakScreenParams('?break=1&duration=2&water=0&preview=1')).toEqual({
      durationSecs: 5,
      phase: 'short-break',
      strict: false,
      drinkWater: false,
      preview: true,
    });
  });

  it('cycles work -> short break -> ... -> long break -> round 1', () => {
    const config = { ...defaultPomodoroConfig, workMinutes: 1, shortBreakMinutes: 1, longBreakMinutes: 2, roundsBeforeLongBreak: 2, autoStartBreak: true, autoStartWork: false };
    let state = { ...createInitialPomodoroState(config), status: 'running' as const };

    const afterWork1 = tickPomodoro(state, 60_000, config);
    expect(afterWork1.completedPhase).toBe('work');
    expect(afterWork1.state).toMatchObject({ phase: 'short-break', status: 'running', round: 1, completedSessions: 1, durationMs: 60_000 });

    const afterBreak1 = tickPomodoro(afterWork1.state, 60_000, config);
    expect(afterBreak1.completedPhase).toBe('short-break');
    expect(afterBreak1.state).toMatchObject({ phase: 'work', status: 'idle', round: 2, completedSessions: 1 });

    state = { ...afterBreak1.state, status: 'running' };
    const afterWork2 = tickPomodoro(state, 60_000, config);
    expect(afterWork2.state).toMatchObject({ phase: 'long-break', status: 'running', round: 2, completedSessions: 2, durationMs: 120_000 });

    const afterLongBreak = advancePhase(afterWork2.state, config, false);
    expect(afterLongBreak).toMatchObject({ phase: 'work', round: 1, status: 'idle' });
  });

  it('supports flowtime count-up, countdown completion, and +5 minute extension', () => {
    const config = { ...defaultPomodoroConfig, countdownMinutes: 10 };
    const flow = switchPomodoroMode(createInitialPomodoroState(config), 'flowtime', config);
    const tickedFlow = tickPomodoro({ ...flow, status: 'running' }, 125_000, config);
    expect(tickedFlow.completedPhase).toBeUndefined();
    expect(displayClockMs(tickedFlow.state)).toBe(125_000);
    expect(formatClock(displayClockMs(tickedFlow.state))).toBe('02:05');

    const countdown = switchPomodoroMode(createInitialPomodoroState(config), 'countdown', config);
    const done = tickPomodoro({ ...countdown, status: 'running' }, 10 * 60_000, config);
    expect(done.completedMode).toBe('countdown');
    expect(done.state.status).toBe('finished');

    const extended = extendPomodoro(done.state, 5);
    expect(extended.status).toBe('running');
    expect(displayClockMs(extended)).toBe(5 * 60_000);
    expect(formatClock(3_661_000)).toBe('1:01:01');
  });
});
