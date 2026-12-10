import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { appearanceFromClassList } from './breakAppearance';
import type { BreakScreenOptions } from './BreakScreen';
import {
  advancePhase,
  applyConfigToState,
  createInitialPomodoroState,
  defaultPomodoroConfig,
  extendPomodoro,
  loadPomodoroConfig,
  phaseDurationMs,
  savePomodoroConfig,
  switchPomodoroMode,
  tickPomodoro,
  type FocusMode,
  type PomodoroConfig,
  type PomodoroState,
} from './pomodoroModel';
import { playPomodoroChime } from './pomodoroSound';

export interface PomodoroController {
  config: PomodoroConfig;
  state: PomodoroState;
  open: boolean;
  setOpen: (open: boolean) => void;
  fallbackBreak: BreakScreenOptions | null;
  previewDesktopWater: () => void;
  updateConfig: (patch: Partial<PomodoroConfig>) => void;
  resetConfig: () => void;
  start: () => void;
  pause: () => void;
  toggleRun: () => void;
  reset: () => void;
  skip: () => void;
  extend: (minutes?: number) => void;
  setMode: (mode: FocusMode) => void;
  setCountdownMinutes: (minutes: number) => void;
  focusTask: (taskId: string | null, autoStart?: boolean) => void;
  finishFlowtime: () => void;
  previewBreakScreen: (override?: { strict?: boolean; drinkWater?: boolean }) => void;
}

export function usePomodoro(onNotice?: (message: string) => void): PomodoroController {
  const [config, setConfig] = useState<PomodoroConfig>(() => loadPomodoroConfig());
  const [state, setState] = useState<PomodoroState>(() => createInitialPomodoroState(loadPomodoroConfig()));
  const [open, setOpen] = useState(false);
  const [fallbackBreak, setFallbackBreak] = useState<BreakScreenOptions | null>(null);

  const configRef = useRef(config);
  configRef.current = config;
  const noticeRef = useRef(onNotice);
  noticeRef.current = onNotice;
  const lastTickRef = useRef<number | null>(null);

  const handleBreakAction = useCallback((action: string) => {
    setFallbackBreak(null);
    if (action === 'close') return;
    if (action === 'postpone') {
      setState(current => ({
        ...current,
        phase: 'work',
        status: 'running',
        durationMs: 2 * 60_000,
        elapsedMs: 0,
      }));
      noticeRef.current?.('休息已推迟 2 分钟，继续专注中。');
      return;
    }
    if (action === 'done' || action === 'skip') {
      setState(current => (current.mode === 'pomodoro' && current.phase !== 'work'
        ? advancePhase(current, configRef.current, false)
        : current));
      noticeRef.current?.(action === 'done' ? '休息完成，准备好进入下一轮专注啦！' : '已跳过本次休息。');
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten: UnlistenFn | undefined;
    void listen<string>('focus-matrix://break-screen-action', event => {
      handleBreakAction(event.payload);
    }).then(off => {
      if (disposed) off();
      else unlisten = off;
    }).catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [handleBreakAction]);

  const inlineWater=useRef<(()=>void)|null>(null);
  const previewDesktopWater=useCallback(()=>{
    void invoke('open_desktop_water').catch(async()=>{
      // Browser preview cannot overlay other apps; never fall back to a fullscreen window.
      if(document.querySelector('.break-screen'))return;
      const {mountWaterBurst}=await import('./waterBurst');
      if(document.querySelector('.break-screen'))return;
      inlineWater.current?.();const host=document.createElement('div');
      host.style.cssText='position:fixed;inset:0;z-index:9997;pointer-events:none';document.body.append(host);
      const burst=mountWaterBurst(host);const close=()=>{window.clearTimeout(timer);burst.dispose();host.remove();inlineWater.current=null};
      const timer=window.setTimeout(close,9000);inlineWater.current=close;
    });
  },[]);
  useEffect(()=>()=>{inlineWater.current?.()},[]);
  const launchBreakScreen = useCallback((params: {
    durationSecs: number;
    phase: 'short-break' | 'long-break';
    strict: boolean;
    drinkWater: boolean;
    preview: boolean;
  }) => {
    inlineWater.current?.();
    const appearance=appearanceFromClassList(Array.from(document.querySelector('.app')?.classList??[]));
    void invoke('open_break_screen', { payload: {...params,appearance} }).catch(() => {
      setFallbackBreak({
        ...params,appearance,
        onAction: action => handleBreakAction(action),
      });
    });
  }, [handleBreakAction]);

  const notifyCompletion = useCallback((completedPhase: PomodoroState['phase'], nextState: PomodoroState, mode: FocusMode) => {
    const cfg = configRef.current;
    const isWork = completedPhase === 'work';
    if (cfg.soundEnabled) playPomodoroChime(isWork ? 'work-done' : 'break-done');
    const title = isWork
      ? (mode === 'countdown' ? '知序 · 倒计时结束' : '知序 · 番茄专注完成')
      : '知序 · 休息结束';
    const body = isWork
      ? (mode === 'pomodoro' ? '已完成一轮专注，起来伸展休息、喝口水吧。' : '本次倒计时已完成。')
      : '休息时间结束，准备好进入下一轮专注了吗？';
    noticeRef.current?.(isWork ? '专注完成！记得稍作休息、补充水分。' : '休息结束，可开始下一轮专注。');
    if (cfg.desktopNotify) {
      void invoke('notify_agenda', { title, body }).catch(() => {});
    }
    // Trigger Stretchly-style fullscreen break screen when entering a Pomodoro break.
    if (isWork && mode === 'pomodoro' && cfg.breakScreenEnabled && nextState.phase !== 'work') {
      launchBreakScreen({
        durationSecs: Math.max(5, Math.round(nextState.durationMs / 1000)),
        phase: nextState.phase,
        strict: cfg.breakStrictMode,
        drinkWater: cfg.drinkWaterPopup,
        preview: false,
      });
    } else if(isWork && mode==='pomodoro' && cfg.drinkWaterPopup && nextState.phase!=='work') {
      previewDesktopWater();
    }
  }, [launchBreakScreen,previewDesktopWater]);

  useEffect(() => {
    if (state.status !== 'running') {
      lastTickRef.current = null;
      return;
    }
    lastTickRef.current = Date.now();
    const timer = window.setInterval(() => {
      const now = Date.now();
      const delta = lastTickRef.current === null ? 250 : Math.max(0, now - lastTickRef.current);
      lastTickRef.current = now;
      setState(current => {
        const result = tickPomodoro(current, delta, configRef.current);
        if (result.completedPhase && result.completedMode) {
          const nextSnap = result.state;
          queueMicrotask(() => notifyCompletion(result.completedPhase!, nextSnap, result.completedMode!));
        }
        return result.state;
      });
    }, 250);
    return () => window.clearInterval(timer);
  }, [state.status, notifyCompletion]);

  const updateConfig = useCallback((patch: Partial<PomodoroConfig>) => {
    setConfig(current => {
      const next = { ...current, ...patch };
      savePomodoroConfig(next);
      setState(s => applyConfigToState(s, next));
      return next;
    });
  }, []);

  const resetConfig = useCallback(() => {
    const next = { ...defaultPomodoroConfig };
    savePomodoroConfig(next);
    setConfig(next);
    setState(s => applyConfigToState(s, next));
  }, []);

  const start = useCallback(() => {
    setState(current => {
      if (current.status === 'finished') {
        return {
          ...current,
          status: 'running',
          durationMs: phaseDurationMs(current.mode, current.phase, configRef.current),
          elapsedMs: 0,
        };
      }
      return { ...current, status: 'running' };
    });
  }, []);

  const pause = useCallback(() => {
    setState(current => (current.status === 'running' ? { ...current, status: 'paused' } : current));
  }, []);

  const toggleRun = useCallback(() => {
    setState(current => {
      if (current.status === 'running') return { ...current, status: 'paused' };
      if (current.status === 'finished') {
        return {
          ...current,
          status: 'running',
          durationMs: phaseDurationMs(current.mode, current.phase, configRef.current),
          elapsedMs: 0,
        };
      }
      return { ...current, status: 'running' };
    });
  }, []);

  const reset = useCallback(() => {
    setState(current => ({
      ...current,
      status: 'idle',
      durationMs: phaseDurationMs(current.mode, current.phase, configRef.current),
      elapsedMs: 0,
    }));
  }, []);

  const skip = useCallback(() => {
    setState(current => advancePhase(current, configRef.current, false));
  }, []);

  const extend = useCallback((minutes = 5) => {
    setState(current => extendPomodoro(current, minutes));
  }, []);

  const setMode = useCallback((mode: FocusMode) => {
    setState(current => switchPomodoroMode(current, mode, configRef.current));
  }, []);

  const setCountdownMinutes = useCallback((minutes: number) => {
    setConfig(current => {
      const next = { ...current, countdownMinutes: minutes };
      savePomodoroConfig(next);
      setState(s => ({
        ...s,
        mode: 'countdown',
        phase: 'work',
        status: 'idle',
        durationMs: minutes * 60_000,
        elapsedMs: 0,
      }));
      return next;
    });
  }, []);

  const focusTask = useCallback((taskId: string | null, autoStart = false) => {
    setState(current => {
      const base = current.status === 'finished'
        ? { ...current, phase: 'work' as const, durationMs: phaseDurationMs(current.mode, 'work', configRef.current), elapsedMs: 0 }
        : current;
      return {
        ...base,
        taskId,
        status: autoStart ? 'running' : base.status,
      };
    });
    if (autoStart) setOpen(true);
  }, []);

  const finishFlowtime = useCallback(() => {
    setState(current => {
      if (current.mode !== 'flowtime' || current.elapsedMs < 1000) return current;
      const mins = Math.max(1, Math.round(current.elapsedMs / 60_000));
      noticeRef.current?.(`本次心流专注已结束（约 ${mins} 分钟）`);
      return {
        ...current,
        status: 'idle',
        elapsedMs: 0,
        completedSessions: current.completedSessions + 1,
      };
    });
  }, []);

  const previewBreakScreen = useCallback((override?: { strict?: boolean; drinkWater?: boolean }) => {
    const cfg = configRef.current;
    launchBreakScreen({
      durationSecs: 30,
      phase: 'short-break',
      strict: override?.strict ?? cfg.breakStrictMode,
      drinkWater: override?.drinkWater ?? cfg.drinkWaterPopup,
      preview: true,
    });
  }, [launchBreakScreen]);

  return {
    config,
    state,
    open,
    setOpen,
    fallbackBreak,
    updateConfig,
    resetConfig,
    start,
    pause,
    toggleRun,
    reset,
    skip,
    extend,
    setMode,
    setCountdownMinutes,
    focusTask,
    finishFlowtime,
    previewBreakScreen,
    previewDesktopWater,
  };
}
