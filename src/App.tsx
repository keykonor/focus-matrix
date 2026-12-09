import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type SyntheticEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { disable, enable, isEnabled } from '@tauri-apps/plugin-autostart';
import { saveWindowState, StateFlags } from '@tauri-apps/plugin-window-state';
import { AssistantReader } from './components/AssistantReader';
import { AssistantDay } from './components/AssistantDay';
import { WeeklyReview } from './components/WeeklyReview';
import { dateTargetAt, placeBoardEvent, placeBoardTask, placementLabel, type BoardDateTarget } from './boardPlacement';
import { assistantImport, undoAssistantImport } from './assistantImport';
import './assistant.css';
import { Quadrant } from './components/Quadrant';
import { SettingsModal } from './components/SettingsModal';
import { CapturePanel, type CaptureSeed } from './components/CapturePanel';
import { captureCommit, planCommit, promoteMemoCommit, undoMemoPromotion, type CaptureCommit, type MemoPromotionRequest } from './captureCommit';
import type { CaptureDraft } from './captureModel';
import type { PlanRequest } from './components/DayPlanner';
import { TitleBar } from './components/TitleBar';
import { ChatImportPanel } from './components/ChatImportPanel';
import { CalendarPanel } from './components/CalendarPanel';
import { defaultMemoSchedule, type DailyMemoSchedules, type MemoSchedule } from './memoSchedule';
import { RecordsModal } from './components/RecordsModal';
import { CommandPalette } from './redesign/CommandPalette';
import { FocusedQuadrantNav } from './redesign/FocusedQuadrantNav';
import { rolloverCompletedTasks, type CompletedTaskRecord } from './completedTasks';
import { CloudShareModal } from './components/CloudShareModal';
import { useCloudSharing, type CloudDelivery } from './hooks/useCloudSharing';
import { mergeContent,same,type EditMark } from '../cloud-site/lib/syncModel';
import { archiveContent, type ContentVersion } from './contentHistory';
import { restoreTaskContent } from './taskHistory';
import { changeMemo, localDateKey } from './calendarModel';
import { useToday } from './hooks/useToday';
import { changeTask, newTask } from './taskModel';
import { changeDiary } from './diary';
import { chatEntryFingerprint, type ChatEntry, type ChatLayouts } from './chatImport';
import { EMPTY_AGENDA, agendaLayout, agendaTimeLabel, dueReminders, type AgendaData } from './agenda';
import { hasPendingImages } from './taskImages';
import { cloudTasks, retainLocalSubtasks } from './subtasks';
import { openDataStore, saveData, type AppData, type LocalDataStore } from './storage';
import { defaultSettings, quadrants, type AppSettings, type DailyMemos, type MemoPeriod, type QuadrantType, type Task } from './types';

const windowHandle = getCurrentWindow();
const windowStateFlags = StateFlags.POSITION | StateFlags.SIZE | StateFlags.MAXIMIZED;
const wideWindowQuery = '(min-width: 1000px)';

function logError(message: string, error: unknown) {
  if (import.meta.env.DEV) console.error(message, error);
}

export default function App() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [settings, setSettings] = useState<AppSettings>(defaultSettings);
  const [dailyMemos, setDailyMemos] = useState<DailyMemos>({});
  const [dailyDiaries, setDailyDiaries] = useState<Record<string,string>>({});
  const [dailyMemoSchedules, setDailyMemoSchedules] = useState<DailyMemoSchedules>();
  const [agenda, setAgenda] = useState<AgendaData>();
  const [section, setSection] = useState<'today'|'reader'|'week'|'report'>('today');
  const [dayDate, setDayDate] = useState<string>();
  const [calendarOnly, setCalendarOnly] = useState(false);
  const [wideWindow, setWideWindow] = useState(() => window.matchMedia(wideWindowQuery).matches);
  const [maximized, setMaximized] = useState(false);
  const datePanel = useRef<HTMLDivElement>(null);
  const [placed, setPlaced] = useState<{ date: string; mode: MemoSchedule['mode'] }>();
  const [readerOpened, setReaderOpened] = useState(false);
  const readerReturn = useRef<'today' | 'week' | 'report'>('today');
  const splitView = wideWindow || maximized;
  const monthPreview = maximized;
  const showCalendarOnly = !splitView && calendarOnly;
  useEffect(() => {
    const width = window.matchMedia(wideWindowQuery);
    const updateWidth = () => setWideWindow(width.matches);
    let active = true;
    const updateWindowMode = () => {
      void windowHandle.isMaximized().then(large => {
        if (active) setMaximized(large === true);
      }).catch(() => {});
    };
    width.addEventListener('change', updateWidth);
    window.addEventListener('resize', updateWindowMode);
    updateWidth();
    updateWindowMode();
    return () => {
      active = false;
      width.removeEventListener('change', updateWidth);
      window.removeEventListener('resize', updateWindowMode);
    };
  }, []);
  const [weekOpened, setWeekOpened] = useState(false);
  const [weeklyReviewProfileId, setWeeklyReviewProfileId] = useState<string>();
  const [weeklyReviews, setWeeklyReviews] = useState<AppData['weeklyReviews']>();
  const [dailyReports, setDailyReports] = useState<AppData['dailyReports']>();
  const [readingExcerpts, setReadingExcerpts] = useState<AppData['readingExcerpts']>();
  const [importOpen, setImportOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const captureButton = useRef<HTMLButtonElement>(null);
  const [captureDate, setCaptureDate] = useState<string>();
  const [importSeed, setImportSeed] = useState<CaptureSeed>();
  const [savedRevision, setSavedRevision] = useState(0);
  const remindersBusy = useRef(false);
  const reminded = useRef(new Set<string>());
  const [completedTasks, setCompletedTasks] = useState<CompletedTaskRecord[]>([]);
  const [taskDay, setTaskDay] = useState('');
  const today = useToday();
  const [ready, setReady] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [recordsTab, setRecordsTab] = useState<'history' | 'completed'>('history');
  const [cloudOpen, setCloudOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [focusedQuadrant, setFocusedQuadrant] = useState<QuadrantType | null>(null);
  const [syncMarks,setSyncMarks] = useState<Record<string,EditMark>>({});
  const [focusId, setFocusId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState(false);
  const [savingVersion, setSavingVersion] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');
  const [updating, setUpdating] = useState(false);
  const [taskSaveRequest, setTaskSaveRequest] = useState(0);
  const savingVersionRef = useRef(false);
  const storeRef = useRef<LocalDataStore | null>(null);
  const updatingRef = useRef(false);
  const rolloverGuard = useRef<string | null>(null);
  const dataRef = useRef<AppData>({ tasks, settings, dailyMemos, dailyDiaries, dailyReports, weeklyReviews, weeklyReviewProfileId, readingExcerpts, dailyMemoSchedules, agenda, syncMarks, completedTasks, taskDay });
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closingRef = useRef(false);
  const restoringRef = useRef(false);
  const readyRef = useRef(false);
  const interactionRoot = useRef<HTMLDivElement>(null);
  const [interactionLocked, setInteractionLocked] = useState(true);
  const canEdit = useCallback(() => readyRef.current && !restoringRef.current && !updatingRef.current && !closingRef.current, []);
  const refreshInteractionLock = useCallback(() => {
    const locked = !canEdit();
    // Block native input immediately, before React renders the state change.
    if (interactionRoot.current) interactionRoot.current.inert = locked;
    setInteractionLocked(locked);
  }, [canEdit]);
  useLayoutEffect(() => { readyRef.current = ready; refreshInteractionLock(); }, [ready, refreshInteractionLock]);
  const protectInteraction = (event: SyntheticEvent) => {
    if (!canEdit()) { event.preventDefault(); event.stopPropagation(); }
  };
  dataRef.current = { tasks, settings, dailyMemos, dailyDiaries, dailyReports, weeklyReviews, weeklyReviewProfileId, readingExcerpts, dailyMemoSchedules, agenda, syncMarks, completedTasks, taskDay };

  const flushSave = useCallback(async (forUpdate = false, allowRollover = true) => {
    if (restoringRef.current || (updatingRef.current && !forUpdate)) return false;
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    const store = storeRef.current;
    if (!store) return false;
    const current = dataRef.current;
    const snapshot = !allowRollover || forUpdate || rolloverGuard.current === localDateKey() ? current : rolloverCompletedTasks(current, localDateKey());
    const rollingOver = snapshot !== current;
    if (rollingOver) { restoringRef.current = true; refreshInteractionLock(); }
    const next = saveQueue.current.catch(() => undefined).then(() => saveData(store, snapshot));
    saveQueue.current = next;
    try {
      await next;
      if (rollingOver) {
        dataRef.current = snapshot;
        setTasks(snapshot.tasks); setCompletedTasks(snapshot.completedTasks ?? []); setTaskDay(snapshot.taskDay ?? '');
        const moved = current.tasks.length - snapshot.tasks.length;
        if (moved > 0) { setFocusId(null); setSaveNotice(`已将 ${moved} 项已完成任务移入仓库`); }
      }
      setSaveError(false); setSavedRevision(value => value + 1); return true;
    }
    catch (error) { setSaveError(true); logError('自动保存失败', error); return false; }
    finally { if (rollingOver) { restoringRef.current = false; refreshInteractionLock(); } }
  }, [refreshInteractionLock]);

  const readContent = useCallback(() => {
    const { tasks, dailyMemos, dailyDiaries, dailyMemoSchedules, agenda } = dataRef.current;
    return { tasks, dailyMemos, dailyDiaries, dailyMemoSchedules, ...(agenda === undefined ? {} : { agenda }) };
  }, []);
  useEffect(()=>{
    let disposed=false;let unlisten:UnlistenFn|undefined;
    void listen<{id?:string;text?:string;x:number;y:number;name?:string}>('focus-matrix://files-dropped',event=>{
      if(!canEdit())return;
      const {id,text,x,y,name}=event.payload;
      const hit=document.elementFromPoint(x,y);
      const row=hit?.closest<HTMLElement>('.subtask-row, .task-item, .memo-section, .chat-import-zone, .capture-panel');
      if(row){row.dispatchEvent(new CustomEvent('focus-matrix:file-drop',{detail:{id,text}}));return;}
      const quadrant=hit?.closest<HTMLElement>('.quadrant')?.dataset.quadrant as QuadrantType|undefined;
      if(!quadrant||!quadrants.includes(quadrant)){setSaveNotice('请将文件拖到任务、备忘录时段或四象限空白处');return;}
      const task={...newTask(quadrant),text:text||name||'文件'};
      setTasks(current=>[...current,task]);setFocusId(task.id);
      if(!id)return;
      const deliver=(attempt=0)=>{
        const target=document.querySelector(`[data-task-id="${task.id}"]`);
        if(target)target.dispatchEvent(new CustomEvent('focus-matrix:file-drop',{detail:{id}}));
        else if(attempt<30)requestAnimationFrame(()=>deliver(attempt+1));
      };requestAnimationFrame(()=>deliver());
    }).then(off=>{if(disposed)off();else unlisten=off;}).catch(error=>logError('文件拖放不可用',error));
    return()=>{disposed=true;unlisten?.();};
  },[canEdit]);
  const hasPendingTaskEdits = useCallback(() => hasPendingImages() || !same(dataRef.current.tasks, storeRef.current?.baseline?.tasks ?? []), []);
  const readSavedContent = useCallback(() => {
    const saved = storeRef.current?.baseline ?? dataRef.current;
    return { tasks: cloudTasks(saved.tasks), dailyMemos: saved.dailyMemos };
  }, []);
  const applyCloud = useCallback(async (delivery:CloudDelivery) => {
    if (!canEdit()) throw Error('当前内容正在加载或保存，同步稍后重试');
    if (hasPendingTaskEdits()) throw Error('任务修改正在保存，保存完成后将同步');
    if(!(await flushSave())) throw Error('无法保存当前内容，同步稍后重试');
    if(!canEdit()) throw Error('当前内容正在加载或保存，同步稍后重试');
    if (hasPendingTaskEdits()) throw Error('任务修改正在保存，保存完成后将同步');
    const current=dataRef.current;
    const merged=mergeContent(delivery.sentContent,{tasks:current.tasks,dailyMemos:current.dailyMemos},
      {...delivery.snapshot.content,tasks:cloudTasks(delivery.snapshot.content.tasks)});
    merged.content.tasks=retainLocalSubtasks(current.tasks,merged.content.tasks);
    const priorTasks = new Map(current.tasks.map(task => [task.id, task.completed]));
    const completionChanges = new Map(merged.content.tasks.filter(task =>
      priorTasks.has(task.id) && priorTasks.get(task.id) !== task.completed,
    ).map(task => [task.id, task.completed]));
    const nextAgenda = completionChanges.size && current.agenda ? {
      ...current.agenda,
      events: current.agenda.events.map(event => {
        const completed = event.taskId && (!event.repeat || event.repeat === 'none') ? completionChanges.get(event.taskId) : undefined;
        return completed === undefined || completed === event.completed ? event : { ...event, completed, completedAt: undefined, updatedAt: new Date().toISOString() };
      }),
    } : current.agenda;
    const next={...current,...merged.content,agenda:nextAgenda,syncMarks:delivery.snapshot.marks};
    if(same(next,current))return;
    restoringRef.current=true;refreshInteractionLock();
    if(saveTimer.current){clearTimeout(saveTimer.current);saveTimer.current=null;}
    try {const store=storeRef.current;if(!store)throw Error('本地存储未就绪');
      const operation=saveQueue.current.catch(()=>undefined).then(()=>saveData(store,next));saveQueue.current=operation;await operation;
      dataRef.current=next;setTasks(next.tasks);setDailyMemos(next.dailyMemos);setAgenda(next.agenda);setSyncMarks(next.syncMarks);setSaveError(false);
    }catch(error){setSaveError(true);throw error;}finally{restoringRef.current=false;refreshInteractionLock();}
  },[flushSave,canEdit,refreshInteractionLock,hasPendingTaskEdits]);
  const cloud=useCloudSharing(ready && !updating,{flush:flushSave,read:readSavedContent,apply:applyCloud,hasPendingEdits:hasPendingTaskEdits});

  useEffect(() => {
    let active = true;
    openDataStore().then(({ store, data, guardDate }) => {
      if (!active) return;
      storeRef.current = store;
      rolloverGuard.current = guardDate;
      setTasks(data.tasks);
      setSettings(data.settings);
      setDailyMemos(data.dailyMemos);
      setDailyDiaries(data.dailyDiaries ?? {}); setDailyReports(data.dailyReports); setWeeklyReviews(data.weeklyReviews); setWeeklyReviewProfileId(data.weeklyReviewProfileId); setReadingExcerpts(data.readingExcerpts);
      setDailyMemoSchedules(data.dailyMemoSchedules);
      setAgenda(data.agenda);
      setSyncMarks(data.syncMarks??{});
      setCompletedTasks(data.completedTasks ?? []);
      setTaskDay(data.taskDay ?? '');
      setReady(true);
    }).catch((error) => { logError('无法打开本地数据', error); if (active) setSaveError(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!ready || interactionLocked || !canEdit()) return;
    const baseline = storeRef.current?.baseline;
    if (baseline && same(tasks, baseline.tasks) && same(settings, baseline.settings) && same(dailyMemos, baseline.dailyMemos) &&
        same(dailyDiaries, baseline.dailyDiaries ?? {}) && same(dailyMemoSchedules, baseline.dailyMemoSchedules) && same(agenda, baseline.agenda)) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { void flushSave(false, false); }, 400);
    return () => {
      if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    };
  }, [tasks, settings, dailyMemos, dailyDiaries, dailyMemoSchedules, agenda, ready, interactionLocked, savedRevision, canEdit, flushSave]);

  useEffect(() => {
    const flushWhenHidden = () => {
      if (document.hidden && saveTimer.current && canEdit()) void flushSave(false, false);
    };
    document.addEventListener('visibilitychange', flushWhenHidden);
    return () => document.removeEventListener('visibilitychange', flushWhenHidden);
  }, [canEdit, flushSave]);

  useEffect(() => {
    if (taskSaveRequest > 0) void flushSave();
  }, [taskSaveRequest, flushSave]);

  useEffect(() => {
    if (!ready) return;
    const checkDay = () => {
      if (hasPendingImages()) return;
      const day = dataRef.current.taskDay;
      if (rolloverGuard.current !== localDateKey() && (!day || day < localDateKey())) void flushSave();
    };
    checkDay();
    // Also retry failed writes, and recheck when a sleeping/hidden app wakes up.
    const retry = window.setInterval(checkDay, 30_000);
    window.addEventListener('focus', checkDay);
    document.addEventListener('visibilitychange', checkDay);
    return () => { window.clearInterval(retry); window.removeEventListener('focus', checkDay); document.removeEventListener('visibilitychange', checkDay); };
  }, [today, ready, flushSave]);

  useEffect(() => {
    if (!ready) return;
    const check = async () => {
      if (!canEdit() || remindersBusy.current) return;
      const saved = storeRef.current?.baseline?.agenda;
      if (!saved) return;
      remindersBusy.current = true;
      try {
        for (const due of dueReminders(saved, new Date())) {
          if (!canEdit()) break;
          const key = JSON.stringify(due.receipt);
          if (reminded.current.has(key)) continue;
          const current = dataRef.current.agenda;
          // Never alert for a just-deleted, edited or completed event awaiting save.
          if (!current || !same(current.events.find(event => event.id === due.event.id), saved.events.find(event => event.id === due.event.id))) continue;
          try {
            await invoke('notify_agenda', { title: 'Focus Matrix · 日程提醒', body: `${due.event.occurrenceDate} ${due.event.startTime} ${due.event.text}` });
            reminded.current.add(key);
            if (dataRef.current.agenda) {
              dataRef.current.agenda = { ...dataRef.current.agenda, receipts: [...dataRef.current.agenda.receipts, due.receipt] };
              setAgenda(value => value ? { ...value, receipts: [...value.receipts, due.receipt] } : value);
            }
            setSaveNotice(`日程提醒：${due.event.text}`);
          } catch (error) {
            setSaveNotice('日程提醒发送失败，请在 Windows 中检查通知设置；日程仍已保留');
            logError('日程提醒失败', error);
          }
        }
      } finally { remindersBusy.current = false; }
    };
    void check();
    const timer = window.setInterval(() => void check(), 15_000);
    const wake = () => void check();
    window.addEventListener('focus', wake); document.addEventListener('visibilitychange', wake);
    return () => { clearInterval(timer); window.removeEventListener('focus', wake); document.removeEventListener('visibilitychange', wake); };
  }, [ready, canEdit, savedRevision]);

  useEffect(() => {
    if (!ready) return;
    void (async () => {
      await windowHandle.setAlwaysOnTop(false);
      await invoke('set_desktop_layer', { enabled: settings.desktopMode && !settings.alwaysOnTop });
      if (settings.alwaysOnTop) await windowHandle.setAlwaysOnTop(true);
    })().catch((error) => logError('设置窗口层级失败', error));
    // A development executable depends on Vite and must not be registered at login.
    if (import.meta.env.DEV) return;
    isEnabled().then((enabled) => {
      if (enabled !== settings.autostart) return settings.autostart ? enable() : disable();
    }).catch((error) => logError('设置开机启动失败', error));
  }, [settings.alwaysOnTop, settings.desktopMode, settings.autostart, ready]);

  const closeApplication = useCallback(async (forceQuit = false) => {
    if (!readyRef.current || closingRef.current) return;
    if (hasPendingImages()) { setSaveNotice('图片正在保存，请稍候再关闭。'); return; }
    closingRef.current = true; refreshInteractionLock();
    let exited = false;
    try {
      const nonce = await invoke<string | null>('read_update_request');
      if (nonce) { updatingRef.current = true; setUpdating(true); }
      if (!(await flushSave(Boolean(nonce)))) throw new Error('退出前保存失败');
      if (nonce) {
        await archiveContent(readContent(), 'update-backup');
        await saveWindowState(windowStateFlags);
        await invoke('finish_update_prepare', { nonce });
      } else await saveWindowState(windowStateFlags).catch((error) => logError('保存窗口状态失败', error));
      if (nonce || forceQuit || dataRef.current.settings.closeBehavior === 'quit') {
        await invoke('quit_app'); exited = true;
      } else await windowHandle.hide();
    } catch (error) {
      setSaveError(true); logError('保存退出失败，已保留当前内容', error);
      if (forceQuit) await windowHandle.show().catch((cause) => logError('显示窗口失败', cause));
    } finally {
      // A successful quit stays locked until the native process exits. Failure
      // and hide-to-tray both restore interaction, without releasing other locks.
      if (!exited) {
        updatingRef.current = false; setUpdating(false); closingRef.current = false;
        refreshInteractionLock();
      }
    }
  }, [flushSave, readContent, refreshInteractionLock]);

  useEffect(() => {
    if (!ready) return;
    let disposed = false;
    const unlisteners: UnlistenFn[] = [];
    const register = async () => {
      unlisteners.push(await windowHandle.onCloseRequested(async (event) => {
        event.preventDefault();
        await closeApplication();
      }));
      unlisteners.push(await listen('focus-matrix://open-settings', () => setSettingsOpen(true)));
      unlisteners.push(await listen('focus-matrix://quit-requested', () => {
        void closeApplication(true);
      }));
      let windowTimer: ReturnType<typeof setTimeout> | null = null;
      const queueWindowSave = () => {
        if (windowTimer) clearTimeout(windowTimer);
        windowTimer = setTimeout(() => { void saveWindowState(windowStateFlags).catch((error) => logError('保存窗口状态失败', error)); }, 600);
      };
      unlisteners.push(await windowHandle.onMoved(queueWindowSave));
      unlisteners.push(await windowHandle.onResized(queueWindowSave));
      if (disposed) { unlisteners.forEach((fn) => fn()); }
    };
    void register().catch((error) => logError('窗口事件注册失败', error));
    return () => { disposed = true; unlisteners.forEach((fn) => fn()); };
  }, [ready, closeApplication]);

  const addTask = (quadrant: QuadrantType, afterId?: string) => {
    if(!canEdit())return;
    const task = newTask(quadrant);
    setTasks((current) => {
      const index = afterId ? current.findIndex((item) => item.id === afterId) : -1;
      if (index < 0) return [...current, task];
      const next = [...current]; next.splice(index + 1, 0, task); return next;
    });
    setFocusId(task.id);
    if (afterId) setTaskSaveRequest(request => request + 1);
  };
  const updateTask = (id: string, patch: Partial<Pick<Task, 'text' | 'completed' | 'subtasks'>>, commit = false) => {
    if(!canEdit())return;
    setTasks(current => current.map(task => task.id === id ? changeTask(task, patch) : task));
    if (patch.completed !== undefined) setAgenda(current => current ? { ...current, events: current.events.map(event =>
      event.taskId === id && (!event.repeat || event.repeat === 'none') ? { ...event, completed: patch.completed!, completedAt: patch.completed ? new Date().toISOString() : undefined, updatedAt: new Date().toISOString() } : event) } : current);
    if (patch.completed !== undefined || commit) setTaskSaveRequest(request => request + 1);
  };
  const deleteTask = (id: string) => {
    if(!canEdit())return;
    setTasks(current => current.filter(task => task.id !== id));
    setTaskSaveRequest(request => request + 1);
  };
  const moveTask = (id: string, quadrant: QuadrantType) => {
    if(!canEdit())return;
    setTasks(current => current.map(task => task.id === id && task.quadrant !== quadrant ? changeTask(task, { quadrant }) : task));
    setTaskSaveRequest(request => request + 1);
  };
  const onSettingsChange = (next: AppSettings) => {if(canEdit())setSettings(next);};
  const updateMemo = (date: string, period: MemoPeriod, text: string) => {if(canEdit())setDailyMemos((current) => changeMemo(current, date, period, text));};
  const updateDiary = (date: string, text: string) => { if (canEdit()) setDailyDiaries(current => changeDiary(current, date, text)); };

  const commitAgenda = async (next: AppData) => {
    const store = storeRef.current;
    if (!store || !canEdit()) throw new Error('当前正在保存，请稍后重试。');
    restoringRef.current = true; refreshInteractionLock();
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    const operation = saveQueue.current.catch(() => undefined).then(() => {
      const saved = store.baseline;
      return saveData(store, saved ? {
        ...next, tasks: saved.tasks, taskDay: saved.taskDay, completedTasks: saved.completedTasks,
      } : next);
    });
    saveQueue.current = operation;
    try {
      await operation;
      dataRef.current = next;
      setAgenda(next.agenda); setDailyMemoSchedules(next.dailyMemoSchedules); setReadingExcerpts(next.readingExcerpts); setDailyReports(next.dailyReports); setWeeklyReviews(next.weeklyReviews); setWeeklyReviewProfileId(next.weeklyReviewProfileId); setSaveError(false);
    } catch (error) {
      setSaveError(true); logError('日程批次保存失败', error);
      throw new Error('写入失败，请检查本地存储后重试。');
    } finally {
      restoringRef.current = false; refreshInteractionLock();
    }
  };
  const commitCaptureChange = async (build: (current: AppData, baseline: AppData) => CaptureCommit) => {
    const store = storeRef.current;
    if (!store || !canEdit()) throw Error('当前正在保存，请稍后重试。');
    restoringRef.current = true; refreshInteractionLock();
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    let committed: CaptureCommit | undefined;
    const operation = saveQueue.current.catch(() => undefined).then(async () => {
      if (!store.baseline) throw Error('本地存储未就绪。');
      committed = build(dataRef.current, store.baseline);
      if (committed.count) await saveData(store, committed.persisted);
    });
    saveQueue.current = operation;
    try {
      await operation;
      if (!committed) throw Error('保存失败。');
      if (committed.count) {
        dataRef.current = committed.visible;
        setTasks(committed.visible.tasks); setAgenda(committed.visible.agenda);
        setDailyMemos(committed.visible.dailyMemos);
        setDailyMemoSchedules(committed.visible.dailyMemoSchedules);
        setSaveError(false); setSavedRevision(value => value + 1);
      }
      return committed.count;
    } catch (error) {
      logError('快速记录保存失败', error);
      throw Error(error instanceof Error && !error.message.includes('Simulated') ? error.message : '保存失败，请重试。');
    } finally { restoringRef.current = false; refreshInteractionLock(); }
  };
  const saveCapture = (drafts: CaptureDraft[]) => commitCaptureChange((current, baseline) =>
    captureCommit(current, baseline, drafts, new Date().toISOString(), () => crypto.randomUUID()));
  const planDay = async (request: PlanRequest) => { await commitCaptureChange((current, baseline) =>
    planCommit(current, baseline, request, new Date().toISOString(), () => crypto.randomUUID())); };
  const promoteMemo = async (request: MemoPromotionRequest) => {
    await commitCaptureChange((current, baseline) => promoteMemoCommit(current, baseline, request, new Date().toISOString(), () => crypto.randomUUID()));
    setSaveNotice('已转为日程，并添加到四宫格待办');
  };
  const undoPromotion = async (id: string) => {
    try {
      await commitCaptureChange((current, baseline) => undoMemoPromotion(current, baseline, id));
      setSaveNotice('已撤回转换，内容已放回原日期的备忘录');
    } catch (error) { setSaveNotice(error instanceof Error ? error.message : '撤回未保存，请重试。'); }
  };
  const captureToImport = (seed: CaptureSeed) => {
    if (!canEdit()) return;
    setImportSeed(seed); setCaptureOpen(false);
    setImportOpen(true);
  };
  const importChat = (entries: ChatEntry[], modes: ChatLayouts) => commitCaptureChange((current, baseline) =>
    assistantImport(current, baseline, entries, modes, new Date().toISOString(), () => crypto.randomUUID()));
  const latestBatch = agenda?.batches.filter(batch => !batch.undoneAt).at(-1);
  const undoChat = latestBatch && (async () => {
    let count = 0;
    await commitCaptureChange((current, baseline) => {
      const result = undoAssistantImport(current, baseline, latestBatch.id, new Date().toISOString());
      count = current.tasks.length - result.visible.tasks.length + (current.agenda?.events.length ?? 0) - (result.visible.agenda?.events.length ?? 0);
      return result;
    });
    return count;
  });
  const updateAgendaText = (id: string, text: string) => {
    const current = dataRef.current;
    const agenda = current.agenda ?? EMPTY_AGENDA;
    const event = agenda.events.find(item => item.id === id);
    const value = text.trim();
    if (!event || !value || event.text === value) return;
    const updated = { ...event, text: value, updatedAt: new Date().toISOString() };
    setAgenda({ ...agenda, events: agenda.events.map(item => item.id === id ? updated : item) });
  };
  const changeAgenda = (next: AgendaData) => {
    if (!canEdit()) return;
    const current = dataRef.current;
    const prior = new Map(current.agenda?.events.map(event => [event.id, event]));
    const linked = new Map(next.events.filter(event =>
      event.taskId && (!event.repeat || event.repeat === 'none') && prior.get(event.id)?.completed !== event.completed,
    ).map(event => [event.taskId!, event]));
    const changedTasks = current.tasks.map(task => {
      const event = linked.get(task.id);
      return event && event.completed !== task.completed ? changeTask(task, { completed: event.completed }) : task;
    });
    dataRef.current = { ...current, agenda: next, tasks: changedTasks };
    setAgenda(next); setTasks(changedTasks);
    if (!same(current.tasks, changedTasks)) setTaskSaveRequest(value => value + 1);
  };
  const createAgendaTask = (eventId: string) => {
    if (!canEdit()) return;
    const current = dataRef.current;
    const event = current.agenda?.events.find(item => item.id === eventId);
    if (!event || event.taskId) return;
    const task = { ...newTask('important-not-urgent'), text: event.text, completed: event.completed, completedAt: event.completedAt };
    const next = { ...current.agenda!, events: current.agenda!.events.map(item => item.id === eventId ? { ...item, taskId: task.id, updatedAt: new Date().toISOString() } : item) };
    dataRef.current = { ...current, agenda: next, tasks: [...current.tasks, task] };
    setAgenda(next); setTasks(dataRef.current.tasks); setTaskSaveRequest(value => value + 1);
    setSaveNotice('已关联到“重要不紧急”待办，可在四宫格调整象限');
  };
  const openImport = () => { if (canEdit()) { if (!importOpen) setImportSeed(undefined); setCaptureOpen(false); setImportOpen(true); } };
  const toggleCalendar = () => {
    if (!canEdit()) return;
    setImportOpen(false);
    setSection('today');
    if (splitView) {
      requestAnimationFrame(() => datePanel.current?.querySelector<HTMLButtonElement>('.calendar-day.is-selected')?.focus());
    } else setCalendarOnly(value => section === 'today' ? !value : true);
  };
  const openHistory = async (tab: 'history' | 'completed' = 'history') => { await flushSave(); setRecordsTab(tab); setHistoryOpen(true); };
  const saveVersion = async () => {
    if (hasPendingImages()) throw new Error('图片正在保存，请稍候');
    if (savingVersionRef.current || !canEdit()) throw new Error('正在保存或恢复，请稍后重试');
    savingVersionRef.current = true; setSavingVersion(true);
    try {
      if (!(await flushSave())) throw new Error('Current content could not be saved');
      await archiveContent(readContent(), 'manual');
    } finally { savingVersionRef.current = false; setSavingVersion(false); }
  };
  const saveFromMain = async () => {
    setSaveNotice('');
    try { await saveVersion(); setSaveNotice('待办已保存，可在历史中查看和恢复'); }
    catch (error) { setSaveError(true); logError('手动保存待办失败', error); }
  };
  useEffect(() => {
    if (!saveNotice) return;
    const timer = setTimeout(() => setSaveNotice(''), 4000);
    return () => clearTimeout(timer);
  }, [saveNotice]);
  const restoreVersion = async (version: ContentVersion) => {
    if (hasPendingImages()) throw new Error('图片正在保存，请稍候');
    if (!canEdit()) throw new Error('正在加载或保存，请稍后重试');
    if (!(await flushSave())) throw new Error('Current content could not be saved');
    if (!canEdit()) throw new Error('正在加载或保存，请稍后重试');
    const store = storeRef.current;
    if (!store) throw new Error('Data store is not ready');
    restoringRef.current = true; refreshInteractionLock();
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    const current = { ...dataRef.current };
    const restored = { ...current, ...restoreTaskContent(current, version.content) };
    const operation = saveQueue.current.catch(() => undefined).then(async () => {
      const { tasks, dailyMemos, dailyDiaries, dailyMemoSchedules, agenda } = current;
      await archiveContent({ tasks, dailyMemos, dailyDiaries, dailyMemoSchedules, ...(agenda === undefined ? {} : { agenda }) }, 'before-restore');
      await saveData(store, restored);
    });
    saveQueue.current = operation;
    try {
      await operation;
      dataRef.current = restored;
      setTasks(restored.tasks); setFocusId(null); setSaveError(false);
    } catch (error) { setSaveError(true); throw error; }
    finally { restoringRef.current = false; refreshInteractionLock(); }
  };

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!canEdit()) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        const key = event.key.toLowerCase();
        if (key === 'k') {
          event.preventDefault(); setCommandOpen(false);
          if (!importOpen) setImportSeed(undefined); setImportOpen(true); setCaptureOpen(true);
          requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('#capture-input')?.focus());
        } else if (key === 'p' || event.key === '/') {
          event.preventDefault(); setCommandOpen(open => !open);
        } else if (key === 's') {
          event.preventDefault(); void saveFromMain();
        }
      } else if (event.key === 'Escape' && focusedQuadrant && !commandOpen && !settingsOpen && !historyOpen && !cloudOpen && !importOpen && section === 'today') {
        event.preventDefault();
        setFocusedQuadrant(null);
      }
    };
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, [canEdit, importOpen, focusedQuadrant, commandOpen, settingsOpen, historyOpen, cloudOpen, section]);

  const go = (view: 'today' | 'week' | 'report') => {
    if (!canEdit()) return;
    setImportOpen(false);
    if (view === 'week') setWeekOpened(true);
    setSection(view);
    if (view === 'today') setCalendarOnly(false);
    else setDayDate(captureDate);
  };
  const toggleReader = () => {
    if (!canEdit()) return;
    setImportOpen(false);
    if (section === 'reader') setSection(readerReturn.current);
    else {
      readerReturn.current = section;
      setReaderOpened(true);
      setSection('reader');
    }
  };
  useEffect(() => {
    if (section !== 'reader') return;
    const back = (event: KeyboardEvent) => {
      if (!canEdit() || !['Escape', 'BrowserBack'].includes(event.key) && !(event.altKey && event.key === 'ArrowLeft')) return;
      event.preventDefault();
      if (importOpen) setImportOpen(false);
      else setSection(readerReturn.current);
    };
    document.addEventListener('keydown', back);
    return () => document.removeEventListener('keydown', back);
  }, [section, importOpen, canEdit]);
  const extractSelection = (text: string, date: string, source?: string) => {
    captureToImport({ text, referenceDate: date, source });
  };
  const saveExcerpt = async (text: string, _date: string, source: string) => {
    try {
      const current = dataRef.current;
      const rows = current.readingExcerpts ?? [];
      if (!rows.some(row => row.date === today && row.text === text && row.source === source))
        await commitAgenda({ ...current, readingExcerpts: [...rows, { date: today, text, source }] });
      setSaveNotice('已加入今日阅读摘录');
    } catch { throw Error('摘录未保存，请重试'); }
  };
  const toggleWindowSize = async () => {
    try {
      await windowHandle.toggleMaximize();
      setMaximized(await windowHandle.isMaximized());
    } catch { setSaveNotice('无法切换窗口大小，请使用标题栏的窗口按钮'); }
  };
  const onPlaceTask = async (id: string, target: BoardDateTarget) => {
    try {
      await commitCaptureChange((current, baseline) => placeBoardTask(current, baseline, id, target, new Date().toISOString(), () => crypto.randomUUID()));
      const event = dataRef.current.agenda?.events.find(item => item.taskId === id && item.date === target.date);
      if (event) setPlaced({ date: target.date, mode: agendaLayout(event) });
      setSaveNotice('任务已安排到 ' + placementLabel(target));
    } catch (error) { setSaveNotice(error instanceof Error ? error.message : '日程未保存，请重试。'); }
  };
  const onPlaceEvent = async (id: string, quadrant: QuadrantType) => {
    try {
      await commitCaptureChange((current, baseline) => placeBoardEvent(current, baseline, id, quadrant, new Date().toISOString(), () => crypto.randomUUID()));
      setSaveNotice('已更新四宫格中的关联任务');
    } catch (error) { setSaveNotice(error instanceof Error ? error.message : '关联任务未保存，请重试。'); }
  };
  const sources = new Map(agenda?.batches.flatMap(batch => batch.importedTasks?.map(item => [item.id, item.source] as const) ?? []));
  const scheduleByTask = new Map<string, string>();
  for (const event of agenda?.events ?? []) {
    if (!event.memoPromotion || !event.taskId) continue;
    const time = agendaTimeLabel(event);
    scheduleByTask.set(event.taskId, time ? `${event.date} · ${time}` : event.date);
  }
  const importContext = {
    memos: dailyMemos, schedules: dailyMemoSchedules, agenda, onImport: importChat, onUndo: undoChat,
    existingFingerprints: new Set([...(agenda?.events.map(chatEntryFingerprint) ?? []), ...tasks.map(task => 'task:' + task.text.trim())]),
  };
  return <div className={`app font-${settings.fontSize} theme-${settings.theme ?? 'classic'} density-${settings.density ?? 'comfortable'}`} aria-busy={interactionLocked} style={{ '--surface-alpha': settings.opacity / 100 } as CSSProperties}>
    {saveNotice && <div className="save-notice" role="status">{saveNotice}</div>}
    {updating && <div className="save-error" role="status">正在保存当前完整版本并准备更新，请稍候…</div>}
    {saveError && <div className="save-error" role="alert">本地读取或保存失败，原文件和备份仍保留。请检查磁盘空间、文件权限或从更新备份恢复。</div>}
    <div ref={interactionRoot} inert={interactionLocked} aria-disabled={interactionLocked} style={{ display: 'contents' }}
      onBeforeInputCapture={protectInteraction} onInputCapture={protectInteraction} onChangeCapture={protectInteraction}
      onClickCapture={protectInteraction} onKeyDownCapture={protectInteraction} onDragStartCapture={protectInteraction} onDropCapture={protectInteraction}>
    <div className={splitView ? 'assistant-frame split-view' : 'assistant-frame'}><div className="assistant-surface">
    <TitleBar onSettings={() => setSettingsOpen(true)} importButtonRef={captureButton}
      today={today} calendarOpen={section === 'today' && showCalendarOnly} onCalendar={toggleCalendar} onCommand={() => setCommandOpen(true)} onImport={openImport} onSave={() => void saveFromMain()} saving={savingVersion} disabled={interactionLocked}
      navigation={<nav className="assistant-navigation" aria-label="工作区">
        <button className="assistant-reading-entry" type="button" aria-pressed={section === 'reader'} onClick={toggleReader}>AI 阅读</button>
        {section === 'reader' ? <button type="button" onClick={toggleReader}>← 返回</button> :
          <>{section !== 'today' && <button type="button" onClick={() => go('today')}>← 首页</button>}
          <button type="button" aria-pressed={section === 'week'} onClick={() => go('week')}>每周整理</button>
          <button type="button" aria-pressed={section === 'report'} onClick={() => go('report')}>日报</button></>}
        <button type="button" onClick={() => void toggleWindowSize()}>{maximized ? '退出全屏' : '全屏'}</button>
      </nav>} />
    <main className={importOpen ? 'chat-import' : undefined} hidden={!importOpen} data-capture={captureOpen} aria-label={captureOpen ? '快速记录' : 'AI提取'}>
      <header className="chat-import-heading">
        <h2>{captureOpen ? '快速记录' : 'AI提取'}</h2>
        <div className="chat-heading-actions">
          <button type="button" className="chat-button" onClick={() => setCaptureOpen(!captureOpen)}>{captureOpen ? '返回AI提取' : '快速记录'}</button>
          <button type="button" className="chat-button chat-quiet chat-back" onClick={() => { setImportOpen(false); captureButton.current?.focus(); }}>取消</button>
        </div>
      </header>
      <CapturePanel open={importOpen && captureOpen} today={today} contextDate={showCalendarOnly ? captureDate ?? today : undefined}
        onClose={() => setCaptureOpen(false)} onSave={saveCapture} onOpenImport={captureToImport} importContext={importContext} />
      {importOpen && <div hidden={captureOpen}><ChatImportPanel {...importContext} today={today} seed={importSeed} suspended={captureOpen} /></div>}
    </main>
    {readerOpened && <div className="assistant-reader-panel" hidden={section !== 'reader' || importOpen}><AssistantReader active={section === 'reader' && !importOpen} expanded={splitView} today={today} onExtract={extractSelection} onExcerpt={saveExcerpt} /></div>}
    {weekOpened && <WeeklyReview active={!importOpen && section === 'week'} today={today} tasks={tasks} archived={completedTasks}
      agenda={agenda} saved={weeklyReviews} onSave={async (week, record) => {
        const current = dataRef.current;
        await commitAgenda({ ...current, weeklyReviewProfileId: current.weeklyReviewProfileId ?? crypto.randomUUID(),
          weeklyReviews: { ...current.weeklyReviews, [week]: record } });
      }} />}
    {!importOpen && section === 'report' && <AssistantDay date={dayDate ?? today} today={today} tasks={storeRef.current?.baseline?.tasks ?? tasks} completedTasks={completedTasks}
      agenda={agenda} reports={dailyReports} excerpts={readingExcerpts} onDateChange={setDayDate}
      onSaveReport={async (date, text) => { const current = dataRef.current; await commitAgenda({ ...current, dailyReports: { ...current.dailyReports, [date]: text } }); }} />}
    <div className="assistant-columns" hidden={section !== 'today' || importOpen}>
      <div className="matrix-column" hidden={showCalendarOnly}>
        {focusedQuadrant && <FocusedQuadrantNav active={focusedQuadrant} tasks={tasks} showCompleted={settings.showCompleted}
          onSelect={setFocusedQuadrant} onExit={() => setFocusedQuadrant(null)} />}
        <main className={`matrix${focusedQuadrant ? ' has-focused-quadrant' : ''}`} aria-label="艾森豪威尔任务矩阵">
          {quadrants.map(quadrant => <Quadrant key={quadrant} quadrant={quadrant} sources={sources} scheduleByTask={scheduleByTask}
            tasks={tasks.filter(task => task.quadrant === quadrant && (settings.showCompleted || !task.completed))}
            focusId={focusId} fontSize={settings.fontSize}
            isFocused={focusedQuadrant === quadrant} hiddenByFocus={Boolean(focusedQuadrant && focusedQuadrant !== quadrant)}
            onToggleFocus={() => setFocusedQuadrant(current => current === quadrant ? null : quadrant)}
            onAdd={addTask} onChange={updateTask} onDelete={deleteTask} onMove={moveTask}
            onPlace={splitView ? onPlaceTask : undefined} onPlaceEvent={splitView ? onPlaceEvent : undefined} />)}
        </main>
      </div>
      <div className="assistant-dates" ref={datePanel} hidden={!splitView && !showCalendarOnly} onDragOverCapture={event => {
        if (event.dataTransfer.types.includes('text/task-id')) event.preventDefault();
      }} onDropCapture={event => {
        const id = event.dataTransfer.getData('text/task-id');
        if (!id) return;
        event.preventDefault(); event.stopPropagation();
        const target = dateTargetAt(event.target instanceof Element ? event.target : null);
        if (target) void onPlaceTask(id, target);
      }}>
        <CalendarPanel today={today} monthPreview={monthPreview} onSelectedDateChange={setCaptureDate} onPlan={planDay} memos={dailyMemos} diaries={dailyDiaries}
          agenda={agenda} tasks={tasks} onAgendaChange={changeAgenda} onUpdateAgendaText={updateAgendaText} onCreateAgendaTask={createAgendaTask} onPromoteMemo={promoteMemo} onUndoMemoPromotion={undoPromotion}
          placed={placed} onPlaceEvent={splitView ? onPlaceEvent : undefined} schedules={dailyMemoSchedules} onScheduleChange={(date: string, update: (current: MemoSchedule) => MemoSchedule) => {
            if (canEdit()) setDailyMemoSchedules(current => ({ ...current, [date]: update(current?.[date] ?? defaultMemoSchedule) }));
          }} onDiaryChange={updateDiary} onChange={updateMemo} />
      </div>
    </div>
    </div></div>
    {settingsOpen && <SettingsModal settings={settings} onChange={onSettingsChange} onClose={() => setSettingsOpen(false)} onRecords={() => {setSettingsOpen(false); void openHistory('history');}} onCloud={() => {setSettingsOpen(false); setCloudOpen(true);}} onImport={() => {setSettingsOpen(false); openImport();}} />}
    {historyOpen && <RecordsModal initialSection={recordsTab} records={completedTasks} onClose={() => setHistoryOpen(false)} onSaveVersion={saveVersion} onRestore={restoreVersion} />}
    {cloudOpen && <CloudShareModal status={cloud.status} busy={cloud.busy} onClose={() => setCloudOpen(false)} onSync={cloud.sync} onToggle={cloud.toggle} onEditing={cloud.editing} onRotate={cloud.rotate} />}
    {commandOpen && <CommandPalette tasks={tasks} agenda={agenda} completedTasks={completedTasks} dailyMemos={dailyMemos} dailyDiaries={dailyDiaries}
      today={today} calendarOpen={section === 'today' && showCalendarOnly} showCompleted={settings.showCompleted}
      onClose={() => setCommandOpen(false)}
      onJumpTask={task => {
        setImportOpen(false); setSection('today'); setCalendarOnly(false);
        if (task.completed && !settings.showCompleted) onSettingsChange({ ...settings, showCompleted: true });
        if (focusedQuadrant && focusedQuadrant !== task.quadrant) setFocusedQuadrant(task.quadrant);
        setFocusId(task.id);
        requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(`[data-task-id="${task.id}"] .task-text`)?.focus());
      }}
      onJumpDate={date => {
        setImportOpen(false); setSection('today');
        if (!splitView) setCalendarOnly(true);
        setPlaced({ date, mode: 'periods' });
      }}
      onNewTask={quadrant => {
        setImportOpen(false); setSection('today'); setCalendarOnly(false);
        if (focusedQuadrant && focusedQuadrant !== quadrant) setFocusedQuadrant(quadrant);
        addTask(quadrant);
      }}
      onOpenCapture={() => {
        if (!importOpen) setImportSeed(undefined);
        setImportOpen(true); setCaptureOpen(true);
        requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('#capture-input')?.focus());
      }}
      onOpenImport={openImport}
      onGoSection={target => { if (target === 'reader') toggleReader(); else go(target); }}
      onToggleCalendar={toggleCalendar}
      onToggleCompletedVisible={() => onSettingsChange({ ...settings, showCompleted: !settings.showCompleted })}
      onSaveVersion={() => void saveFromMain()}
      onOpenRecords={tab => void openHistory(tab)}
      onOpenCloud={() => setCloudOpen(true)}
      onOpenSettings={() => setSettingsOpen(true)} />}
    </div>
  </div>;
}
