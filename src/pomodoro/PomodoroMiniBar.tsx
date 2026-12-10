import { displayClockMs, formatClock } from './pomodoroModel';
import type { PomodoroController } from './usePomodoro';
import { quadrantNames, type QuadrantType } from '../types';

interface Props {
  controller: PomodoroController;
  quadrant?: QuadrantType;
  disabled?: boolean;
}

export function PomodoroMiniBar({ controller, disabled, quadrant }: Props) {
  const { state, open, setOpen } = controller;
  const active = state.status === 'running' || state.status === 'paused';
  const isBreak = state.mode === 'pomodoro' && state.phase !== 'work';
  const clock = formatClock(displayClockMs(state));
  const taskQuadrant = isBreak ? undefined : quadrant;
  const label = active ? `专注计时中 ${clock}，点击展开` : '打开番茄钟专注模式';

  return <button type="button"
    className={`pomodoro-trigger${active ? ' is-active' : ''}${state.status === 'running' ? ' is-running' : ''}${isBreak ? ' is-break' : ''}`}
    disabled={disabled}
    data-task-quadrant={taskQuadrant}
    aria-label={taskQuadrant ? `${label}，${quadrantNames[taskQuadrant]}` : label}
    aria-pressed={open}
    title={active ? `专注模式 (${clock}) · 点击展开` : '番茄钟与专注模式 (Ctrl+Shift+F)'}
    onClick={() => setOpen(!open)}>
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2.5 1.5M9 2h6" />
    </svg>
    {active ? <span className="pomodoro-trigger-clock">{clock}</span> : <span className="pomodoro-trigger-label">专注</span>}
  </button>;
}
