export type FocusMode = 'pomodoro' | 'flowtime' | 'countdown';
export type PomodoroPhase = 'work' | 'short-break' | 'long-break';
export type TimerStatus = 'idle' | 'running' | 'paused' | 'finished';

export interface PomodoroConfig {
  workMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  roundsBeforeLongBreak: number;
  countdownMinutes: number;
  autoStartBreak: boolean;
  autoStartWork: boolean;
  soundEnabled: boolean;
  desktopNotify: boolean;
  breakScreenEnabled: boolean;
  breakStrictMode: boolean;
  drinkWaterPopup: boolean;
}

export const defaultPomodoroConfig: PomodoroConfig = {
  workMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  roundsBeforeLongBreak: 4,
  countdownMinutes: 15,
  autoStartBreak: false,
  autoStartWork: false,
  soundEnabled: true,
  desktopNotify: true,
  breakScreenEnabled: true,
  breakStrictMode: false,
  drinkWaterPopup: true,
};

export interface PomodoroState {
  mode: FocusMode;
  phase: PomodoroPhase;
  status: TimerStatus;
  durationMs: number;
  elapsedMs: number;
  round: number;
  completedSessions: number;
  taskId: string | null;
}

const STORAGE_KEY = 'focus-matrix:pomodoro-config:v1';

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function parsePomodoroConfig(value: unknown): PomodoroConfig {
  if (typeof value !== 'object' || value === null) return { ...defaultPomodoroConfig };
  const input = value as Partial<PomodoroConfig>;
  return {
    workMinutes: clampInt(input.workMinutes, defaultPomodoroConfig.workMinutes, 1, 120),
    shortBreakMinutes: clampInt(input.shortBreakMinutes, defaultPomodoroConfig.shortBreakMinutes, 1, 60),
    longBreakMinutes: clampInt(input.longBreakMinutes, defaultPomodoroConfig.longBreakMinutes, 1, 90),
    roundsBeforeLongBreak: clampInt(input.roundsBeforeLongBreak, defaultPomodoroConfig.roundsBeforeLongBreak, 2, 8),
    countdownMinutes: clampInt(input.countdownMinutes, defaultPomodoroConfig.countdownMinutes, 1, 180),
    autoStartBreak: typeof input.autoStartBreak === 'boolean' ? input.autoStartBreak : defaultPomodoroConfig.autoStartBreak,
    autoStartWork: typeof input.autoStartWork === 'boolean' ? input.autoStartWork : defaultPomodoroConfig.autoStartWork,
    soundEnabled: typeof input.soundEnabled === 'boolean' ? input.soundEnabled : defaultPomodoroConfig.soundEnabled,
    desktopNotify: typeof input.desktopNotify === 'boolean' ? input.desktopNotify : defaultPomodoroConfig.desktopNotify,
    breakScreenEnabled: typeof input.breakScreenEnabled === 'boolean' ? input.breakScreenEnabled : defaultPomodoroConfig.breakScreenEnabled,
    breakStrictMode: typeof input.breakStrictMode === 'boolean' ? input.breakStrictMode : defaultPomodoroConfig.breakStrictMode,
    drinkWaterPopup: typeof input.drinkWaterPopup === 'boolean' ? input.drinkWaterPopup : defaultPomodoroConfig.drinkWaterPopup,
  };
}

export function loadPomodoroConfig(): PomodoroConfig {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...defaultPomodoroConfig };
    return parsePomodoroConfig(JSON.parse(raw));
  } catch {
    return { ...defaultPomodoroConfig };
  }
}

export function savePomodoroConfig(config: PomodoroConfig): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(parsePomodoroConfig(config)));
  } catch {
    // Ignore storage quota / sandbox restrictions.
  }
}

export function phaseDurationMs(mode: FocusMode, phase: PomodoroPhase, config: PomodoroConfig): number {
  if (mode === 'flowtime') return 0;
  if (mode === 'countdown') return config.countdownMinutes * 60_000;
  if (phase === 'short-break') return config.shortBreakMinutes * 60_000;
  if (phase === 'long-break') return config.longBreakMinutes * 60_000;
  return config.workMinutes * 60_000;
}

export function createInitialPomodoroState(config: PomodoroConfig, mode: FocusMode = 'pomodoro'): PomodoroState {
  return {
    mode,
    phase: 'work',
    status: 'idle',
    durationMs: phaseDurationMs(mode, 'work', config),
    elapsedMs: 0,
    round: 1,
    completedSessions: 0,
    taskId: null,
  };
}

export interface TickResult {
  state: PomodoroState;
  completedPhase?: PomodoroPhase;
  completedMode?: FocusMode;
}

export function advancePhase(state: PomodoroState, config: PomodoroConfig, completedWork: boolean): PomodoroState {
  if (state.mode !== 'pomodoro') {
    return {
      ...state,
      phase: 'work',
      status: 'finished',
      elapsedMs: state.mode === 'countdown' ? state.durationMs : state.elapsedMs,
      completedSessions: completedWork ? state.completedSessions + 1 : state.completedSessions,
    };
  }
  if (state.phase === 'work') {
    const nextCompleted = completedWork ? state.completedSessions + 1 : state.completedSessions;
    const isLongBreak = state.round >= config.roundsBeforeLongBreak;
    const nextPhase: PomodoroPhase = isLongBreak ? 'long-break' : 'short-break';
    return {
      ...state,
      phase: nextPhase,
      status: config.autoStartBreak ? 'running' : 'idle',
      durationMs: phaseDurationMs('pomodoro', nextPhase, config),
      elapsedMs: 0,
      completedSessions: nextCompleted,
    };
  }
  const nextRound = state.phase === 'long-break' ? 1 : state.round + 1;
  return {
    ...state,
    phase: 'work',
    status: config.autoStartWork ? 'running' : 'idle',
    durationMs: phaseDurationMs('pomodoro', 'work', config),
    elapsedMs: 0,
    round: nextRound,
  };
}

export function tickPomodoro(state: PomodoroState, deltaMs: number, config: PomodoroConfig): TickResult {
  if (state.status !== 'running' || deltaMs <= 0) return { state };
  const nextElapsed = state.elapsedMs + deltaMs;
  if (state.mode === 'flowtime') {
    return { state: { ...state, elapsedMs: nextElapsed } };
  }
  if (nextElapsed < state.durationMs) {
    return { state: { ...state, elapsedMs: nextElapsed } };
  }
  const finishedPhase = state.phase;
  const finishedMode = state.mode;
  const next = advancePhase(state, config, finishedPhase === 'work');
  return { state: next, completedPhase: finishedPhase, completedMode: finishedMode };
}

export function extendPomodoro(state: PomodoroState, minutes: number): PomodoroState {
  if (state.mode === 'flowtime' || minutes <= 0) return state;
  const extraMs = Math.round(minutes * 60_000);
  if (state.status === 'finished') {
    return {
      ...state,
      status: 'running',
      durationMs: state.durationMs + extraMs,
    };
  }
  return { ...state, durationMs: state.durationMs + extraMs };
}

export function switchPomodoroMode(state: PomodoroState, mode: FocusMode, config: PomodoroConfig): PomodoroState {
  return {
    ...state,
    mode,
    phase: 'work',
    status: 'idle',
    durationMs: phaseDurationMs(mode, 'work', config),
    elapsedMs: 0,
    round: 1,
  };
}

export function applyConfigToState(state: PomodoroState, config: PomodoroConfig): PomodoroState {
  if (state.status !== 'idle') return state;
  return {
    ...state,
    durationMs: phaseDurationMs(state.mode, state.phase, config),
    elapsedMs: 0,
  };
}

export function displayClockMs(state: PomodoroState): number {
  if (state.mode === 'flowtime') return state.elapsedMs;
  return Math.max(0, state.durationMs - state.elapsedMs);
}

export function progressRatio(state: PomodoroState): number {
  if (state.mode === 'flowtime') {
    // Visual 25-minute soft cycle ring during open-ended Flowtime.
    return (state.elapsedMs % (25 * 60_000)) / (25 * 60_000);
  }
  if (state.durationMs <= 0) return 0;
  return Math.max(0, Math.min(1, state.elapsedMs / state.durationMs));
}

export function formatClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function phaseTitle(state: PomodoroState, config: PomodoroConfig): string {
  if (state.mode === 'flowtime') return state.status === 'running' ? '心流专注中' : '心流正计时';
  if (state.mode === 'countdown') return state.status === 'finished' ? '倒计时结束' : '自由倒计时';
  if (state.phase === 'short-break') return '短休放松';
  if (state.phase === 'long-break') return '长休恢复';
  return `专注 · 第 ${state.round}/${config.roundsBeforeLongBreak} 轮`;
}
