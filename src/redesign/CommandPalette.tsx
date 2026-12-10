import { useEffect, useMemo, useRef, useState } from 'react';
import { agendaTimeLabel, isAgendaDeadline, type AgendaData } from '../agenda';
import type { CompletedTaskRecord } from '../completedTasks';
import { visibleTaskText } from '../taskImages';
import { quadrantNames, type DailyMemos, type QuadrantType, type Task } from '../types';

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  sub?: string;
  badge?: string;
  quadrant?: QuadrantType;
  run: () => void;
}

interface Props {
  tasks: Task[];
  agenda?: AgendaData;
  completedTasks: CompletedTaskRecord[];
  dailyMemos: DailyMemos;
  dailyDiaries: Record<string, string>;
  today: string;
  calendarOpen: boolean;
  showCompleted: boolean;
  onClose: () => void;
  onJumpTask: (task: Task) => void;
  onJumpDate: (date: string) => void;
  onNewTask: (quadrant: QuadrantType) => void;
  onOpenCapture: () => void;
  onOpenPomodoro?: () => void;
  onOpenImport: () => void;
  onGoSection: (section: 'today' | 'week' | 'reader') => void;
  onToggleCalendar: () => void;
  onToggleCompletedVisible: () => void;
  onSaveVersion: () => void;
  onOpenRecords: (tab: 'history' | 'completed') => void;
  onOpenCloud: () => void;
  onOpenSettings: () => void;
}

export function CommandPalette({
  tasks, agenda, completedTasks, dailyMemos, dailyDiaries, today, calendarOpen, showCompleted,
  onClose, onJumpTask, onJumpDate, onNewTask, onOpenCapture, onOpenPomodoro, onOpenImport, onGoSection,
  onToggleCalendar, onToggleCompletedVisible, onSaveVersion, onOpenRecords, onOpenCloud, onOpenSettings,
}: Props) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLocaleLowerCase();
    const actions: PaletteItem[] = [
      {
        id: 'act-capture', group: '快捷工作台',
        label: '打开快速记录（支持自然语言时间与象限识别）',
        badge: 'Ctrl+K', run: () => { onClose(); onOpenCapture(); },
      },
      ...(onOpenPomodoro ? [{
        id: 'act-pomodoro', group: '快捷工作台',
        label: '打开番茄钟 / 专注模式（支持心流与自由倒计时）',
        badge: 'Ctrl+Shift+F', run: () => { onClose(); onOpenPomodoro(); },
      }] : []),
      {
        id: 'act-new-q2', group: '快捷工作台',
        label: '在「重要紧急」新建一条任务',
        badge: '聚焦', quadrant: 'important-urgent',
        run: () => { onClose(); onNewTask('important-urgent'); },
      },
      {
        id: 'act-new-q1', group: '快捷工作台',
        label: '在「重要不紧急」新建一条任务',
        badge: '深耕', quadrant: 'important-not-urgent',
        run: () => { onClose(); onNewTask('important-not-urgent'); },
      },
      {
        id: 'act-import', group: '快捷工作台',
        label: '打开导入信息与聊天提取',
        run: () => { onClose(); onOpenImport(); },
      },
      {
        id: 'act-week', group: '工作区切换',
        label: '前往「每周整理」周报视图',
        run: () => { onClose(); onGoSection('week'); },
      },
      {
        id: 'act-reader', group: '工作区切换',
        label: '打开「AI 阅读」期刊工作区',
        run: () => { onClose(); onGoSection('reader'); },
      },
      {
        id: 'act-view', group: '工作区切换',
        label: calendarOpen ? '切回四象限任务矩阵' : `查看今日日程、备忘与日记（${today}）`,
        run: () => { onClose(); onToggleCalendar(); },
      },
      {
        id: 'act-save', group: '数据与设置',
        label: '立即保存当前待办快照到历史',
        badge: 'Ctrl+S', run: () => { onClose(); onSaveVersion(); },
      },
      {
        id: 'act-show-done', group: '数据与设置',
        label: showCompleted ? '隐藏矩阵中的已完成任务' : '显示矩阵中的已完成任务',
        run: () => { onClose(); onToggleCompletedVisible(); },
      },
      {
        id: 'act-repo', group: '数据与设置',
        label: `打开已完成仓库（共 ${completedTasks.length} 项）`,
        run: () => { onClose(); onOpenRecords('completed'); },
      },
      {
        id: 'act-history', group: '数据与设置',
        label: '打开待办历史记录与恢复',
        run: () => { onClose(); onOpenRecords('history'); },
      },
      {
        id: 'act-cloud', group: '数据与设置',
        label: '打开云端同步与手机配对设置',
        run: () => { onClose(); onOpenCloud(); },
      },
      {
        id: 'act-settings', group: '数据与设置',
        label: '打开外观、主题与窗口设置',
        run: () => { onClose(); onOpenSettings(); },
      },
    ];

    const taskItems: PaletteItem[] = tasks.map(task => {
      const clean = visibleTaskText(task.text).trim() || '（未命名任务）';
      const subText = (task.subtasks ?? []).map(s => visibleTaskText(s.text)).filter(Boolean).join(' · ');
      return {
        id: `task-${task.id}`,
        group: '当前待办',
        label: clean.split('\n')[0],
        sub: subText || quadrantNames[task.quadrant],
        badge: task.completed ? '已完成' : quadrantNames[task.quadrant],
        quadrant: task.quadrant,
        run: () => { onClose(); onJumpTask(task); },
      };
    });

    const eventItems: PaletteItem[] = (agenda?.events ?? []).slice(0, 60).map(ev => {
      const clean = visibleTaskText(ev.text).trim() || '日程事项';
      const time = agendaTimeLabel(ev) || (isAgendaDeadline(ev) ? 'DDL 截止' : ev.period);
      return {
        id: `event-${ev.id}`,
        group: '日程与截止事项',
        label: clean.split('\n')[0],
        sub: `${ev.date} · ${time}`,
        badge: isAgendaDeadline(ev) ? 'DDL' : ev.date === today ? '今日日程' : ev.date,
        run: () => { onClose(); onJumpDate(ev.date); },
      };
    });

    const dateKeys = new Set([...Object.keys(dailyMemos), ...Object.keys(dailyDiaries)]);
    const dateItems: PaletteItem[] = [...dateKeys].sort((a, b) => b.localeCompare(a)).flatMap(date => {
      const memo = dailyMemos[date];
      const diary = dailyDiaries[date] ?? '';
      const snippet = [memo?.morning, memo?.afternoon, memo?.evening, diary].filter(Boolean).join(' / ').trim();
      if (!snippet) return [];
      return [{
        id: `date-${date}`,
        group: '日期备忘与日记',
        label: `${date} 备忘与日记`,
        sub: snippet.slice(0, 72),
        badge: date === today ? '今天' : '跳至该日',
        run: () => { onClose(); onJumpDate(date); },
      }];
    });

    const archiveItems: PaletteItem[] = q ? completedTasks.slice(0, 60).flatMap(rec => {
      const clean = visibleTaskText(rec.task.text).trim();
      const hay = `${clean}\n${(rec.task.subtasks ?? []).map(s => s.text).join('\n')}`.toLocaleLowerCase();
      if (!hay.includes(q)) return [];
      return [{
        id: `arch-${rec.id}`,
        group: '已完成仓库',
        label: clean.split('\n')[0] || '（归档任务）',
        sub: `${rec.archivedDate} 归档 · ${quadrantNames[rec.task.quadrant]}`,
        badge: '仓库',
        quadrant: rec.task.quadrant,
        run: () => { onClose(); onOpenRecords('completed'); },
      }];
    }) : [];

    if (!q) {
      return [...actions.slice(0, 4), ...taskItems.slice(0, 5), ...eventItems.slice(0, 3), ...dateItems.slice(0, 2), ...actions.slice(4)];
    }
    const match = (item: PaletteItem) =>
      `${item.label}\n${item.sub ?? ''}\n${item.badge ?? ''}`.toLocaleLowerCase().includes(q);
    return [...taskItems.filter(match), ...eventItems.filter(match), ...dateItems.filter(match), ...archiveItems, ...actions.filter(match)];
  }, [
    query, tasks, agenda, completedTasks, dailyMemos, dailyDiaries, today,
    calendarOpen, showCompleted, onClose, onJumpTask, onJumpDate,
    onNewTask, onOpenCapture, onOpenPomodoro, onOpenImport, onGoSection, onToggleCalendar,
    onToggleCompletedVisible, onSaveVersion, onOpenRecords, onOpenCloud, onOpenSettings,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  return <div className="modal-backdrop command-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="command-palette" role="dialog" aria-modal="true" aria-label="全局速查与命令面板"
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
        else if (event.key === 'ArrowDown') {
          event.preventDefault();
          setActiveIndex(i => items.length ? (i + 1) % items.length : 0);
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          setActiveIndex(i => items.length ? (i - 1 + items.length) % items.length : 0);
        } else if (event.key === 'Enter' && !event.nativeEvent.isComposing && items[activeIndex]) {
          event.preventDefault();
          items[activeIndex].run();
        }
      }}>
      <div className="command-search-row">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
        </svg>
        <input ref={inputRef} type="search" className="command-input" value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="搜索待办、日程、备忘与日记、仓库归档，或跳转任意工作区…"
          aria-label="全局搜索或输入指令" />
        <kbd className="command-esc" onClick={onClose}>ESC</kbd>
      </div>
      <div className="command-results" role="listbox">
        {items.length === 0 ? <p className="command-empty">未找到匹配的任务、日程或操作</p> :
          items.map((item, idx) => {
            const showGroup = idx === 0 || items[idx - 1].group !== item.group;
            return <div key={item.id}>
              {showGroup && <div className="command-group-label">{item.group}</div>}
              <button type="button" role="option" aria-selected={idx === activeIndex}
                className={`command-item${idx === activeIndex ? ' is-selected' : ''}${item.quadrant ? ` q-opt-${item.quadrant}` : ''}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => item.run()}>
                <div className="command-item-main">
                  {item.quadrant && <i className="q-opt-dot" aria-hidden="true" />}
                  <div className="command-item-texts">
                    <span className="command-item-title">{item.label}</span>
                    {item.sub && <small className="command-item-sub">{item.sub}</small>}
                  </div>
                </div>
                {item.badge && <span className="command-item-badge">{item.badge}</span>}
              </button>
            </div>;
          })}
      </div>
      <footer className="command-footer">
        <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
        <span><kbd>Enter</kbd> 跳转 / 执行</span>
        <span><kbd>Ctrl+P</kbd> 全局速查 · <kbd>Ctrl+K</kbd> 快速记录</span>
      </footer>
    </div>
  </div>;
}
