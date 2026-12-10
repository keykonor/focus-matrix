import { useEffect, useRef, useState } from 'react';
import { visibleTaskText } from '../taskImages';
import type { Task } from '../types';
import { TaskQuadrantBadge } from '../components/TaskQuadrantBadge';
import {
  defaultPomodoroConfig,
  displayClockMs,
  formatClock,
  parsePomodoroConfig,
  phaseTitle,
  progressRatio,
  type FocusMode,
  type PomodoroConfig,
} from './pomodoroModel';
import type { PomodoroController } from './usePomodoro';
import './pomodoro.css';

const COUNTDOWN_PRESETS = [5, 10, 15, 30, 45];
const RING_RADIUS = 88;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

interface Props {
  controller: PomodoroController;
  tasks: Task[];
  onCompleteTask: (id: string, completed: boolean) => void;
}

export function PomodoroOverlay({ controller, tasks, onCompleteTask }: Props) {
  const { config, state, setOpen, updateConfig, toggleRun, reset, skip, extend, setMode, setCountdownMinutes, focusTask, finishFlowtime, previewBreakScreen, previewDesktopWater } = controller;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draft, setDraft] = useState<PomodoroConfig>(config);
  const dialogRef = useRef<HTMLDivElement>(null);
  const settingsDialogRef = useRef<HTMLDivElement>(null);

  const openSettingsModal = () => {
    setDraft({ ...config });
    setSettingsOpen(true);
  };
  const applySettings = () => {
    updateConfig(parsePomodoroConfig(draft));
    setSettingsOpen(false);
  };

  const activeTask = state.taskId ? tasks.find(t => t.id === state.taskId) : undefined;
  const activeTasks = tasks.filter(t => !t.completed);
  const selectTask = (id: string | null) => {
    focusTask(id);
    requestAnimationFrame(() => dialogRef.current?.querySelector<HTMLElement>(id ? '.pomodoro-clear-task' : '.pomodoro-task-choices summary')?.focus());
  };
  const clockText = formatClock(displayClockMs(state));
  const ratio = progressRatio(state);
  const dashOffset = RING_CIRCUMFERENCE * (1 - ratio);
  const isBreak = state.mode === 'pomodoro' && state.phase !== 'work';

  useEffect(() => {
    if (settingsOpen) {
      settingsDialogRef.current?.focus();
    } else {
      dialogRef.current?.focus();
    }
    const onKey = (event: KeyboardEvent) => {
      if (document.querySelector('.break-screen')) return; // The break owns Escape; keep the underlying settings open.
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (settingsOpen) setSettingsOpen(false);
        else {
          const choices = dialogRef.current?.querySelector<HTMLDetailsElement>('.pomodoro-task-choices[open]');
          if (choices) {
            choices.open = false;
            choices.querySelector('summary')?.focus();
          } else setOpen(false);
        }
        return;
      }
      if (!settingsOpen && event.code === 'Space' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const tag = (event.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'SUMMARY') return;
        event.preventDefault();
        toggleRun();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [setOpen, toggleRun, settingsOpen]);

  const modes: { id: FocusMode; label: string }[] = [
    { id: 'pomodoro', label: '番茄钟' },
    { id: 'flowtime', label: '心流正计时' },
    { id: 'countdown', label: '自由倒计时' },
  ];

  return <div className="modal-backdrop pomodoro-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setOpen(false); }}>
    <div ref={dialogRef} className={`pomodoro-overlay${isBreak ? ' is-break' : ''}${state.status === 'running' ? ' is-running' : ''}`}
      role="dialog" aria-modal="true" aria-labelledby="pomodoro-title" tabIndex={-1}>
      <header className="pomodoro-header">
        <div className="pomodoro-header-title">
          <h2 id="pomodoro-title">专注模式</h2>
          {state.completedSessions > 0 && <span className="pomodoro-session-pill">本次已完成 {state.completedSessions} 轮</span>}
        </div>
        <div className="pomodoro-header-actions">
          <button type="button" className={`pomodoro-icon-btn${settingsOpen ? ' is-active' : ''}`}
            aria-haspopup="dialog" aria-expanded={settingsOpen} aria-label="番茄钟设置" title="番茄钟设置"
            onClick={openSettingsModal}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
          <button type="button" className="pomodoro-minimize-btn" onClick={() => setOpen(false)} title="收起为顶栏迷你计时胶囊 (Esc)">
            收起
          </button>
        </div>
      </header>

      <div className="pomodoro-mode-tabs" role="tablist" aria-label="专注计时模式">
        {modes.map(item => <button key={item.id} type="button" role="tab"
          aria-selected={state.mode === item.id}
          className={state.mode === item.id ? 'is-selected' : undefined}
          onClick={() => setMode(item.id)}>
          {item.label}
        </button>)}
      </div>

      {/* Anchored Task Bar */}
      <div className="pomodoro-task-bar" data-task-quadrant={activeTask?.quadrant}>
        {activeTask ? <div className="pomodoro-active-task">
          <input type="checkbox" checked={activeTask.completed}
            aria-label={`完成当前专注任务 ${visibleTaskText(activeTask.text) || '任务'}`}
            onChange={event => onCompleteTask(activeTask.id, event.target.checked)} />
          <div className="pomodoro-active-task-info">
            <span className={activeTask.completed ? 'is-done' : undefined}>
              {visibleTaskText(activeTask.text).trim() || '（未命名任务）'}
            </span>
            <TaskQuadrantBadge quadrant={activeTask.quadrant} />
          </div>
          <button type="button" className="pomodoro-clear-task" onClick={() => selectTask(null)} aria-label="取消绑定任务" title="切换或取消绑定任务">更换</button>
        </div> : <div className="pomodoro-task-picker">
          <span className="pomodoro-task-label">锚定任务</span>
          <details className="pomodoro-task-choices" onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }} onKeyDown={event => {
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || !activeTasks.length) return;
            const menu = event.currentTarget;
            if (!menu.open && event.key !== 'ArrowDown') return;
            event.preventDefault();
            menu.open = true;
            const items = [...menu.querySelectorAll<HTMLElement>('summary, button')];
            const position = items.indexOf(document.activeElement as HTMLElement);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
              (position + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
            items[next]?.focus();
          }}>
            <summary aria-label="锚定任务，自由专注">自由专注</summary>
            <div className="pomodoro-task-options" aria-label="可选待办">
              {activeTasks.map(task => <button type="button" key={task.id} onClick={() => selectTask(task.id)}>
                <TaskQuadrantBadge quadrant={task.quadrant} />
                <span>{visibleTaskText(task.text).trim() || '未命名任务'}</span>
              </button>)}
              {!activeTasks.length && <p>暂无可选待办</p>}
            </div>
          </details>
        </div>}
      </div>

      {/* Circular Progress Ring */}
      <div className="pomodoro-ring-stage">
        <div className="pomodoro-ring-wrap">
          <svg className="pomodoro-ring-svg" viewBox="0 0 200 200" aria-hidden="true">
            <circle className="pomodoro-ring-track" cx="100" cy="100" r={RING_RADIUS} />
            <circle className="pomodoro-ring-fill" cx="100" cy="100" r={RING_RADIUS}
              strokeDasharray={RING_CIRCUMFERENCE} strokeDashoffset={dashOffset} />
          </svg>
          <div className="pomodoro-ring-center">
            <span className="pomodoro-phase-badge">{phaseTitle(state, config)}</span>
            <output className="pomodoro-clock" aria-live="off">{clockText}</output>
            <span className="pomodoro-status-hint">
              {state.status === 'running' ? '专注进行中…' : state.status === 'paused' ? '已暂停' : state.status === 'finished' ? '本轮已完成' : '按空格或点击开始'}
            </span>
          </div>
        </div>
      </div>

      {/* Quick Countdown Presets */}
      {state.mode === 'countdown' && <div className="pomodoro-presets" role="group" aria-label="倒计时快捷时长">
        {COUNTDOWN_PRESETS.map(mins => <button key={mins} type="button"
          aria-pressed={config.countdownMinutes === mins && state.status === 'idle'}
          onClick={() => setCountdownMinutes(mins)}>{mins} 分钟</button>)}
      </div>}

      {/* Primary Action Controls */}
      <div className="pomodoro-controls">
        <button type="button" className="pomodoro-secondary-btn" onClick={reset} disabled={state.status === 'idle' && state.elapsedMs === 0} title="重置当前计时">
          重置
        </button>
        <button type="button" className="pomodoro-primary-btn" onClick={toggleRun}>
          {state.status === 'running' ? '暂停' : state.status === 'paused' ? '继续专注' : state.status === 'finished' ? '再来一轮' : isBreak ? '开始休息' : '开始专注'}
        </button>
        {state.mode === 'flowtime' ? <button type="button" className="pomodoro-secondary-btn" onClick={finishFlowtime} disabled={state.elapsedMs < 1000}>
          结束本轮
        </button> : <button type="button" className="pomodoro-secondary-btn" onClick={() => extend(5)} title="延长当前计时 5 分钟">
          +5 分钟
        </button>}
        {state.mode === 'pomodoro' && <button type="button" className="pomodoro-ghost-btn" onClick={skip} title="直接进入下一阶段">
          跳过
        </button>}
      </div>

    </div>

    {/* Dedicated Pomodoro Settings Modal Dialog */}
    {settingsOpen && <div className="modal-backdrop pomodoro-settings-backdrop"
      onMouseDown={event => { if (event.target === event.currentTarget) setSettingsOpen(false); }}>
      <div ref={settingsDialogRef} className="pomodoro-settings-modal" role="dialog" aria-modal="true"
        aria-labelledby="pomodoro-settings-title" tabIndex={-1}>
        <header className="modal-header">
          <h2 id="pomodoro-settings-title">番茄钟设置</h2>
          <button type="button" aria-label="关闭番茄钟设置" onClick={() => setSettingsOpen(false)}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </header>
        <form onSubmit={event => { event.preventDefault(); applySettings(); }}>
          <div className="pomodoro-settings-grid">
            <label>
              <span>专注时长（分钟）</span>
              <input type="number" min={1} max={120} value={draft.workMinutes}
                onChange={e => setDraft(d => ({ ...d, workMinutes: Number(e.target.value) }))} />
            </label>
            <label>
              <span>短休时长（分钟）</span>
              <input type="number" min={1} max={60} value={draft.shortBreakMinutes}
                onChange={e => setDraft(d => ({ ...d, shortBreakMinutes: Number(e.target.value) }))} />
            </label>
            <label>
              <span>长休时长（分钟）</span>
              <input type="number" min={1} max={90} value={draft.longBreakMinutes}
                onChange={e => setDraft(d => ({ ...d, longBreakMinutes: Number(e.target.value) }))} />
            </label>
            <label>
              <span>长休间隔（轮）</span>
              <input type="number" min={2} max={8} value={draft.roundsBeforeLongBreak}
                onChange={e => setDraft(d => ({ ...d, roundsBeforeLongBreak: Number(e.target.value) }))} />
            </label>
          </div>
          <div className="pomodoro-settings-toggles">
            <label><input type="checkbox" checked={draft.autoStartBreak} onChange={e => setDraft(d => ({ ...d, autoStartBreak: e.target.checked }))} />专注后自动进入休息</label>
            <label><input type="checkbox" checked={draft.autoStartWork} onChange={e => setDraft(d => ({ ...d, autoStartWork: e.target.checked }))} />休息后自动开始下一轮</label>
            <label><input type="checkbox" checked={draft.soundEnabled} onChange={e => setDraft(d => ({ ...d, soundEnabled: e.target.checked }))} />结束提示音</label>
            <label><input type="checkbox" checked={draft.desktopNotify} onChange={e => setDraft(d => ({ ...d, desktopNotify: e.target.checked }))} />Windows 桌面通知</label>
          </div>
          <div className="pomodoro-break-section">
            <div className="pomodoro-break-section-head">
              <strong>休息与喝水提醒</strong>
              <button type="button" className="pomodoro-preview-water-btn" data-preview-water onClick={previewDesktopWater}>预览桌面喝水动画</button>
              <button type="button" className="pomodoro-preview-break-btn"
                onClick={() => previewBreakScreen({ strict: draft.breakStrictMode, drinkWater: draft.drinkWaterPopup })}>
                预览霸屏与喝水效果
              </button>
            </div>
            <div className="pomodoro-settings-toggles pomodoro-break-toggles">
              <label><input type="checkbox" checked={draft.breakScreenEnabled}
                onChange={e => setDraft(d => ({ ...d, breakScreenEnabled: e.target.checked }))} />开启休息全屏霸屏提醒</label>
              <label>
                <input type="checkbox" checked={draft.drinkWaterPopup}
                  onChange={e => setDraft(d => ({ ...d, drinkWaterPopup: e.target.checked }))} />休息时从屏幕底边弹出「快喝水!快喝水!」
              </label>
              <label className={!draft.breakScreenEnabled ? 'is-muted' : undefined}>
                <input type="checkbox" checked={draft.breakStrictMode} disabled={!draft.breakScreenEnabled}
                  onChange={e => setDraft(d => ({ ...d, breakStrictMode: e.target.checked }))} />严格模式（不显示延后，仍可随时退出）
              </label>
            </div>
          </div>
          <div className="pomodoro-settings-footer">
            <button type="button" className="reset-button" onClick={() => setDraft({ ...defaultPomodoroConfig })}>恢复默认 (25/5/15)</button>
            <div className="pomodoro-settings-actions">
              <button type="button" className="pomodoro-secondary-btn" onClick={() => setSettingsOpen(false)}>取消</button>
              <button type="submit" className="done-button pomodoro-apply-btn">应用</button>
            </div>
          </div>
        </form>
      </div>
    </div>}
  </div>;
}
