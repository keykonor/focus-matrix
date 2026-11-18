import { useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { agendaForDate, overnightAgendaForDate, type AgendaData, type AgendaOccurrence } from '../agenda';
import { isDateKey } from '../calendarModel';
import { ALL_PLANNER_HOURS, layoutDay, movedEndTime, plannerMinuteTop, PLANNER_HOUR_HEIGHT, timeMinutes, visiblePlannerHours, type PlanRequest, type TimedItem } from '../dayPlanner';
import { visibleTaskText } from '../taskImages';
import type { Task } from '../types';
import { AgendaDeleteConfirmation } from './AgendaDeleteConfirmation';
import './dayPlanner.css';

export type { PlanRequest } from '../dayPlanner';

interface Props {
  date: string;
  today: string;
  agenda: AgendaData;
  tasks: Task[];
  hours: number[];
  previews?: Array<{ title: string; date: string; startTime: string; endTime?: string; deadline?: boolean }>;
  renderMemo: (hour: number) => ReactNode;
  onPlan: (request: PlanRequest) => Promise<void>;
  onComplete: (eventId: string, completed: boolean) => void;
  onCreateTask?: (eventId: string) => void;
  onDelete?: (eventId: string) => void;
  onEdit: (eventId: string) => void;
}

interface Proposal extends PlanRequest { title: string; repeat?: string; deadline?: boolean }
const planMime = 'application/x-focus-matrix-plan';
const hourTime = (hour: number) => `${String(hour).padStart(2, '0')}:00`;
const eventTime = (event: { startTime?: string; endTime?: string; deadline?: boolean }) => !event.startTime ? '待安排' :
  event.deadline ? `${event.startTime} 截止` : event.endTime ? `${event.startTime}—${event.endTime < event.startTime ? '次日 ' : ''}${event.endTime}` : `${event.startTime} 开始`;

export function DayPlanner({ date, today, agenda, tasks, hours, previews = [], renderMemo, onPlan, onComplete, onCreateTask, onDelete, onEdit }: Props) {
  const [showAll, setShowAll] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [proposal, setProposal] = useState<Proposal>();
  const [selected, setSelected] = useState<string>();
  const [deleteId, setDeleteId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const pending = useRef(false);
  const root = useRef<HTMLElement>(null);
  const proposalTrigger = useRef<HTMLButtonElement | null>(null);
  const deleteTrigger = useRef<HTMLButtonElement | null>(null);
  const formId = useId();
  const proposalDate = useRef(date);
  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 30_000); return () => window.clearInterval(timer); }, []);
  useEffect(() => { setProposal(undefined); setSelected(undefined); setDeleteId(undefined); setShowAll(false); setError(''); setNotice(''); proposalDate.current = date; }, [date]);

  const occurrences = agendaForDate(agenda, date);
  const continued = overnightAgendaForDate(agenda, date);
  const eventMap = new Map<string, AgendaOccurrence>();
  const timed: Array<TimedItem & { title: string; preview?: boolean }> = [];
  for (const event of [...continued, ...occurrences]) {
    if (!event.startTime) continue;
    const key = `${event.id}:${event.occurrenceDate}`;
    eventMap.set(key, event);
    timed.push({ id: key, title: event.text, startTime: event.startTime, endTime: event.endTime, deadline: event.deadline,
      dayOffset: event.occurrenceDate === date ? 0 : -1 });
  }
  previews.forEach((preview, index) => { if (preview.date === date) timed.push({ ...preview, id: `capture-preview-${index}`, preview: true }); });
  if (proposal?.date === date && Number.isFinite(timeMinutes(proposal.startTime)) &&
    (!proposal.endTime || Number.isFinite(timeMinutes(proposal.endTime)) && proposal.endTime !== proposal.startTime)) {
    timed.push({ ...proposal, id: 'planning-preview', title: proposal.title, preview: true });
  }
  const visibleHours = visiblePlannerHours(showAll ? ALL_PLANNER_HOURS : hours, timed);
  const layout = layoutDay(timed, visibleHours);
  const itemMap = new Map(timed.map(item => [item.id, item]));
  const scheduledTaskIds = new Set([...continued, ...occurrences].filter(event => event.startTime && event.taskId).map(event => event.taskId));
  const unplannedEvents = occurrences.filter(event => !event.startTime);
  const unplannedTasks = tasks.filter(task => !task.completed && visibleTaskText(task.text).trim() && !scheduledTaskIds.has(task.id));
  const selectedEvent = selected ? eventMap.get(selected) : undefined;

  const propose = (kind: 'event' | 'task', id: string, hour?: number, trigger?: HTMLButtonElement) => {
    if (pending.current) return;
    const event = kind === 'event' ? agenda.events.find(item => item.id === id) : undefined;
    const task = kind === 'task' ? tasks.find(item => item.id === id && !item.completed) : undefined;
    if (!event && !task) return;
    proposalTrigger.current = trigger ?? null;
    const startTime = hour === undefined ? event?.startTime ?? '09:00' : hourTime(hour);
    setProposal({ eventId: event?.id, taskId: task?.id, date, title: visibleTaskText(event?.text ?? task!.text), startTime,
      endTime: event?.startTime ? movedEndTime(event.startTime, event.endTime, startTime) : undefined,
      repeat: event?.repeat, deadline: event?.deadline });
    setError(''); setNotice('');
    requestAnimationFrame(() => root.current?.querySelector<HTMLInputElement>('.planner-proposal input')?.focus());
  };
  const startDrag = (event: DragEvent, kind: 'event' | 'task', id: string) => {
    if (pending.current) { event.preventDefault(); return; }
    event.dataTransfer.setData(planMime, JSON.stringify({ kind, id }));
    event.dataTransfer.effectAllowed = 'move';
  };
  const drop = (event: DragEvent, hour: number) => {
    if (!event.dataTransfer.types.includes(planMime)) return;
    event.preventDefault(); event.stopPropagation();
    try {
      const item: { kind: 'event' | 'task'; id: string } = JSON.parse(event.dataTransfer.getData(planMime));
      if (item.kind === 'event' || item.kind === 'task') propose(item.kind, item.id, hour);
    } catch { /* External drags are handled by the memo fields. */ }
  };
  const allowDrop = (event: DragEvent) => {
    if (event.dataTransfer.types.includes(planMime)) event.preventDefault();
  };
  const dropOnEvents = (event: DragEvent) => {
    const y = event.clientY - event.currentTarget.getBoundingClientRect().top;
    const hour = visibleHours[Math.floor(y / PLANNER_HOUR_HEIGHT)];
    if (hour !== undefined) drop(event, hour);
  };
  const confirm = async () => {
    if (!proposal || pending.current) return;
    if (!isDateKey(proposal.date) ||
      !Number.isFinite(timeMinutes(proposal.startTime)) || proposal.endTime && (!Number.isFinite(timeMinutes(proposal.endTime)) || proposal.endTime === proposal.startTime)) {
      setError('请填写有效日期和时间，结束时间不能与开始时间相同。'); return;
    }
    pending.current = true; setBusy(true); setError('');
    const submittedDate = date;
    try {
      await onPlan({ eventId: proposal.eventId, taskId: proposal.taskId, date: proposal.date, startTime: proposal.startTime, endTime: proposal.endTime || undefined, occurrenceDate: date });
      if (proposalDate.current === submittedDate) { setProposal(undefined); setNotice('时间安排已保存。'); }
    } catch (cause) {
      if (proposalDate.current === submittedDate) setError(cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '安排未保存，请重试。');
    } finally { pending.current = false; setBusy(false); }
  };
  const controls = (event: AgendaOccurrence) => <><div className="planner-event-actions">
    {event.occurrenceDate === date || !event.repeat || event.repeat === 'none'
      ? <label><input type="checkbox" aria-label={`完成日程：${event.text}`} checked={event.isCompleted} onChange={change => onComplete(event.id, change.target.checked)} />完成</label>
      : <span className="planner-hint">请切到 {event.occurrenceDate} 管理此次完成状态。</span>}
    <button type="button" onClick={click => propose('event', event.id, undefined, click.currentTarget)}>安排时间</button>
    <button type="button" onClick={() => onEdit(event.id)}>编辑</button>
    {!event.taskId && onCreateTask && <button type="button" onClick={() => onCreateTask(event.id)}>生成待办</button>}
    {onDelete && <button type="button" onClick={click => {
      deleteTrigger.current = click.currentTarget;
      setDeleteId(event.id);
    }}>删除</button>}
  </div>{onDelete && deleteId === event.id && <AgendaDeleteConfirmation repeat={event.repeat}
    onCancel={() => { setDeleteId(undefined); deleteTrigger.current?.focus(); }} onConfirm={() => {
      onDelete(event.id);
      setDeleteId(undefined);
      if (selectedEvent?.id === event.id) setSelected(undefined);
      if (proposal?.eventId === event.id) { setProposal(undefined); setError(''); }
      root.current?.focus({ preventScroll: true });
    }} />}</>;
  const currentMinute = now.getHours() * 60 + now.getMinutes();
  const showNow = date === today && visibleHours.includes(now.getHours());

  return <section className="day-planner" aria-label="规划这一天" tabIndex={-1} ref={root} data-planner-date={date}>
    <header className="planner-heading"><div><h3>规划这一天</h3><span>Plan your day</span></div><div className="planner-toolbar">
      {date === today && <button type="button" onClick={() => {
        setShowAll(true);
        requestAnimationFrame(() => root.current?.querySelector(`[data-planner-hour="${now.getHours()}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
      }}>定位现在</button>}
      {hours.length < 24 && <button type="button" aria-pressed={showAll} onClick={() => setShowAll(value => !value)}>{showAll ? '收起其余小时' : '显示其余小时'}</button>}
    </div></header>
    {proposal && <form className="planner-proposal" aria-label="待确认时间安排" onSubmit={event => { event.preventDefault(); void confirm(); }}>
      <div className="planner-proposal-heading"><strong>{proposal.title}</strong><span>未保存</span></div>
      <fieldset disabled={busy}><div className="planner-proposal-fields">
        <label htmlFor={`${formId}-date`}>日期<input id={`${formId}-date`} type="date" required value={proposal.date} onChange={event => setProposal({ ...proposal, date: event.target.value })} /></label>
        <label htmlFor={`${formId}-start`}>开始<input id={`${formId}-start`} type="time" required value={proposal.startTime} onChange={event => setProposal({ ...proposal, startTime: event.target.value })} /></label>
        {!proposal.deadline && <label htmlFor={`${formId}-end`}>结束（可留空）<input id={`${formId}-end`} type="time" value={proposal.endTime ?? ''} onChange={event => setProposal({ ...proposal, endTime: event.target.value || undefined })} /></label>}
      </div>
      {proposal.endTime && proposal.endTime < proposal.startTime && <p>结束于次日 {proposal.endTime}</p>}
      {proposal.date !== date && <p>保存到 {proposal.date}，当前日期不显示此预览。</p>}
      {(proposal.repeat === 'daily' || proposal.repeat === 'weekly') && <p className="planner-series-warning">这是重复日程，调整会应用到整个重复系列。</p>}
      <div className="planner-proposal-actions"><button type="button" onClick={() => {
        setProposal(undefined);
        setError('');
        proposalTrigger.current?.focus({ preventScroll: true });
      }}>取消安排</button><button type="submit" className="planner-confirm">{busy ? '正在保存…' : '确认安排'}</button></div></fieldset>
      {error && <p role="alert">{error}</p>}
    </form>}
    {notice && <p className="planner-notice" role="status">{notice}</p>}
    <div className="planner-workspace">
      <aside className="planner-backlog" aria-label="当日清单"><h4>当日清单 <span>{unplannedEvents.length + unplannedTasks.length}</span></h4>
        <p className="planner-hint">拖到时间轴，或选择安排时间。</p>
        {!unplannedEvents.length && !unplannedTasks.length && <p className="planner-hint">暂无待安排事项。用快速记录添加想做的事。</p>}
        <ul>{unplannedEvents.map(event => <li key={`event-${event.id}`} className={event.isCompleted ? 'is-completed' : ''} draggable={!busy} onDragStart={drag => startDrag(drag, 'event', event.id)}>
          <span className="planner-kind">日程{event.repeat && event.repeat !== 'none' ? ' · 重复' : ''}</span><p>{event.text}</p>{controls(event)}
        </li>)}{unplannedTasks.map(task => <li key={`task-${task.id}`} draggable={!busy} onDragStart={drag => startDrag(drag, 'task', task.id)}>
          <span className="planner-kind">四宫格待办</span><p>{visibleTaskText(task.text)}</p><button type="button" onClick={click => propose('task', task.id, undefined, click.currentTarget)}>安排时间</button>
        </li>)}</ul>
      </aside>
      <div className="planner-timeline-section">
        {selectedEvent && <section className="planner-selection" aria-label="已选日程"><div><strong>{selectedEvent.text}</strong><button type="button" aria-label="收起日程详情" onClick={() => { setSelected(undefined); setDeleteId(undefined); }}>×</button></div>
          <p>{selectedEvent.occurrenceDate !== date ? '昨日延续 · ' : ''}{eventTime(selectedEvent)}{selectedEvent.repeat && selectedEvent.repeat !== 'none' ? ' · 重复日程' : ''}</p>{controls(selectedEvent)}
          {selectedEvent.sourceText && <details><summary>查看原文</summary><p>{selectedEvent.sourceText}</p></details>}
        </section>}
        <div className="planner-column-headings"><span>时间与日程</span><span>小时备忘录 / 附件</span></div>
        {!visibleHours.length && <p className="planner-hint">尚未选择小时。选择“显示其余小时”开始规划。</p>}
        <div className="planner-time-grid" style={{ minHeight: visibleHours.length * PLANNER_HOUR_HEIGHT + 24 }}>
          <div className="planner-hour-rows">{visibleHours.map((hour, index) => <div className="planner-hour-row" key={hour} data-planner-hour={hour} style={{ height: PLANNER_HOUR_HEIGHT }}>
            <div className="planner-hour-slot" onDragOver={allowDrop} onDrop={event => drop(event, hour)}>
              <time>{hourTime(hour)}</time>{index > 0 && hour > visibleHours[index - 1] + 1 && <span className="planner-gap">其余小时已隐藏</span>}
            </div>
            <div className="planner-memo-cell" onDropCapture={event => { if (event.dataTransfer.types.includes(planMime)) { event.preventDefault(); event.stopPropagation(); } }}>{renderMemo(hour)}</div>
          </div>)}</div>
          <div className="planner-events" aria-label="定时日程" onDragOver={allowDrop} onDrop={dropOnEvents}>{layout.map(item => {
            const source = itemMap.get(item.id)!;
            const event = eventMap.get(item.id);
            const time = `${item.continuesPreviousDay ? '昨日延续 · ' : ''}${eventTime(item)}`;
            return <button type="button" key={item.id} draggable={!source.preview && !busy} disabled={source.preview}
              data-event-id={event?.id} data-preview={source.preview ? 'true' : undefined}
              className={`planner-block${item.point ? ' is-point' : ''}${item.deadline ? ' is-deadline' : ''}${source.preview ? ' is-preview' : ''}${event?.isCompleted ? ' is-completed' : ''}${selected === item.id ? ' is-selected' : ''}`}
              style={{ top: item.top, height: item.height, left: `calc(${item.column / item.columns * 100}% + 3px)`, width: `calc(${100 / item.columns}% - 6px)` }}
              aria-label={`${source.title}，${time}${source.preview ? '，未保存' : ''}`} title={`${source.title}\n${time}${source.preview ? '\n未保存' : '\n点击查看或安排时间'}`}
              onClick={() => { setSelected(item.id); setDeleteId(undefined); }} onDragStart={drag => event && startDrag(drag, 'event', event.id)}>
              <span className="planner-block-title">{source.preview ? '未保存 · ' : ''}{item.point ? `${item.deadline ? '◆ ' : ''}${item.startTime}${item.deadline ? ' 截止' : ''} · ` : ''}{source.title}</span>
              {!item.point && item.height >= 36 && <span className="planner-block-time">{time}</span>}
            </button>;
          })}
            {showNow && <div className="planner-now" aria-label={`现在 ${hourTime(now.getHours()).slice(0, 3)}${String(now.getMinutes()).padStart(2, '0')}`} style={{ top: plannerMinuteTop(currentMinute, visibleHours) }}><span>现在 {String(now.getHours()).padStart(2, '0')}:{String(now.getMinutes()).padStart(2, '0')}</span></div>}
          </div>
        </div>
      </div>
    </div>
  </section>;
}
