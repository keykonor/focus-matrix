import { useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { agendaLayout, agendaForDate, overnightAgendaForDate, type AgendaData, type AgendaOccurrence } from '../agenda';
import { isDateKey } from '../calendarModel';
import { ALL_PLANNER_HOURS, movedEndTime, timeMinutes, visiblePlannerHours, type PlanRequest, type TimedItem } from '../dayPlanner';
import { BoardEventHandle, type EventToQuadrant } from './BoardEventHandle';
import { AgendaDeleteConfirmation } from './AgendaDeleteConfirmation';
import './dayPlanner.css';

export type { PlanRequest } from '../dayPlanner';

interface Props {
  date: string;
  today: string;
  onPlaceEvent?: EventToQuadrant;
  agenda: AgendaData;
  hours: number[];
  renderMemo: (hour: number, events: ReactNode) => ReactNode;
  onSaveText?: (id: string, text: string) => Promise<void>;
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

export function DayPlanner({ date, today, onPlaceEvent, agenda, hours, renderMemo, onSaveText, onPlan, onComplete, onCreateTask, onDelete, onEdit }: Props) {
  const [showAll, setShowAll] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [proposal, setProposal] = useState<Proposal>();
  const [selected, setSelected] = useState<string>();
  const [eventText, setEventText] = useState('');
  const [textError, setTextError] = useState('');
  const [savingText, setSavingText] = useState(false);
  const [deleteId, setDeleteId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const pending = useRef(false);
  const root = useRef<HTMLElement>(null);
  const proposalTrigger = useRef<HTMLButtonElement | null>(null);
  const deleteTrigger = useRef<HTMLButtonElement | null>(null);
  const formId = useId();
  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 30_000); return () => window.clearInterval(timer); }, []);

  const occurrences = agendaForDate(agenda, date);
  const continued = overnightAgendaForDate(agenda, date);
  const eventsByHour = new Map<number, AgendaOccurrence[]>();
  const timed: TimedItem[] = [];
  for (const event of [...continued, ...occurrences]) {
    if (!event.startTime || agendaLayout(event) !== 'hourly') continue;
    const continuation = event.occurrenceDate !== date;
    const hour = continuation ? 0 : Number(event.startTime.slice(0, 2));
    const group = eventsByHour.get(hour) ?? [];
    group.push(event);
    eventsByHour.set(hour, group);
    timed.push({ id: event.id, startTime: event.startTime, endTime: event.endTime, deadline: event.deadline,
      dayOffset: continuation ? -1 : 0 });
  }
  const preview = proposal?.date === date && Number.isFinite(timeMinutes(proposal.startTime)) &&
    (!proposal.endTime || Number.isFinite(timeMinutes(proposal.endTime)) && proposal.endTime !== proposal.startTime) ? proposal : undefined;
  if (preview) timed.push({ ...preview, id: 'planning-preview' });
  const visibleHours = visiblePlannerHours(showAll ? ALL_PLANNER_HOURS : hours, timed);

  const saveText = async (event: AgendaOccurrence) => {
    if (!onSaveText || savingText || !eventText.trim()) return;
    setSavingText(true);
    setTextError('');
    try {
      await onSaveText(event.id, eventText);
      setSelected(undefined);
    } catch (cause) {
      setTextError(cause instanceof Error ? cause.message : '日程未保存，请重试。');
    } finally {
      setSavingText(false);
    }
  };

  const propose = (id: string, hour?: number, trigger?: HTMLButtonElement) => {
    if (pending.current) return;
    const event = agenda.events.find(item => item.id === id);
    if (!event) return;
    proposalTrigger.current = trigger ?? null;
    const startTime = hour === undefined ? event.startTime ?? '09:00' : hourTime(hour);
    setProposal({ eventId: event.id, date, title: event.text, startTime,
      endTime: event.startTime ? movedEndTime(event.startTime, event.endTime, startTime) : undefined,
      repeat: event.repeat, deadline: event.deadline });
    setError(''); setNotice('');
    requestAnimationFrame(() => root.current?.querySelector<HTMLInputElement>('.planner-proposal input')?.focus());
  };
  const startDrag = (event: DragEvent, id: string) => {
    if (pending.current) { event.preventDefault(); return; }
    event.dataTransfer.setData(planMime, id);
    event.dataTransfer.effectAllowed = 'move';
  };
  const drop = (event: DragEvent, hour: number) => {
    if (!event.dataTransfer.types.includes(planMime)) return;
    event.preventDefault(); event.stopPropagation();
    propose(event.dataTransfer.getData(planMime), hour);
  };
  const allowDrop = (event: DragEvent) => {
    if (event.dataTransfer.types.includes(planMime)) event.preventDefault();
  };
  const confirm = async () => {
    if (!proposal || pending.current) return;
    if (!isDateKey(proposal.date) ||
      !Number.isFinite(timeMinutes(proposal.startTime)) || proposal.endTime && (!Number.isFinite(timeMinutes(proposal.endTime)) || proposal.endTime === proposal.startTime)) {
      setError('请填写有效日期和时间，结束时间不能与开始时间相同。'); return;
    }
    pending.current = true; setBusy(true); setError('');
    try {
      await onPlan({ eventId: proposal.eventId, taskId: proposal.taskId, date: proposal.date, startTime: proposal.startTime, endTime: proposal.endTime || undefined, occurrenceDate: date });
      setProposal(undefined);
      setNotice('时间安排已保存。');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '安排未保存，请重试。');
    } finally { pending.current = false; setBusy(false); }
  };
  const controls = (event: AgendaOccurrence) => <><div className="planner-event-actions">
    {event.occurrenceDate === date || !event.repeat || event.repeat === 'none'
      ? <label><input type="checkbox" aria-label={`完成日程：${event.text}`} checked={event.isCompleted} onChange={change => onComplete(event.id, change.target.checked)} />完成</label>
      : <span className="planner-hint">请切到 {event.occurrenceDate} 管理此次完成状态。</span>}
    <button type="button" onClick={click => propose(event.id, undefined, click.currentTarget)}>安排时间</button>
    <button type="button" onClick={() => onEdit(event.id)}>详细设置</button>
    {!event.taskId && onCreateTask && <button type="button" onClick={() => onCreateTask(event.id)}>生成待办</button>}
    {onDelete && <button type="button" onClick={click => {
      deleteTrigger.current = click.currentTarget;
      setDeleteId(event.id);
    }}>删除</button>}
  </div>{onDelete && deleteId === event.id && <AgendaDeleteConfirmation repeat={event.repeat}
    onCancel={() => { setDeleteId(undefined); deleteTrigger.current?.focus(); }} onConfirm={() => {
      onDelete(event.id);
      setDeleteId(undefined);
      setSelected(undefined);
      if (proposal?.eventId === event.id) { setProposal(undefined); setError(''); }
      root.current?.focus({ preventScroll: true });
    }} />}</>;
  const renderEvent = (event: AgendaOccurrence) => {
    const key = `${event.id}:${event.occurrenceDate}`;
    const time = event.occurrenceDate === date ? eventTime(event) : `昨日延续 · 至 ${event.endTime}`;
    return <div className="planner-event" key={key}>
      {onPlaceEvent && <BoardEventHandle id={event.id} onMove={onPlaceEvent} />}
      <button type="button" className={`planner-block${event.isCompleted ? ' is-completed' : ''}`}
        draggable={!busy && !savingText} data-event-id={event.id} aria-expanded={selected === key}
        onDragStart={drag => startDrag(drag, event.id)} onClick={() => {
          setSelected(selected === key ? undefined : key);
          setEventText(event.text);
          setTextError('');
          setDeleteId(undefined);
        }}>
        <span className="planner-block-time">{time}</span>
        <span className="planner-block-title">{event.text}</span>
      </button>
      {selected === key && <section className="planner-selection" aria-label="已选日程">
        {onSaveText && <form onSubmit={submit => { submit.preventDefault(); void saveText(event); }}>
          <label>日程内容<textarea aria-label="编辑此小时的日程" autoFocus rows={2} required disabled={savingText}
            value={eventText} onChange={change => setEventText(change.target.value)} /></label>
          {event.repeat && event.repeat !== 'none' && <p>内容修改将应用于整项重复日程。</p>}
          <button type="submit" className="planner-save-text" disabled={savingText || !eventText.trim() || eventText.trim() === event.text}>
            {savingText ? '保存中…' : '保存内容'}
          </button>
          {textError && <p role="alert">{textError}</p>}
        </form>}
        {controls(event)}
        {event.sourceText && <details><summary>查看原文</summary><p>{event.sourceText}</p></details>}
      </section>}
    </div>;
  };

  return <section className="day-planner" aria-label="规划这一天" tabIndex={-1} ref={root} data-planner-date={date}>
    <header className="planner-heading"><h3>按小时安排</h3><div className="planner-toolbar">
      {date === today && <button type="button" onClick={() => {
        setShowAll(true);
        requestAnimationFrame(() => root.current?.querySelector(`[data-planner-hour="${now.getHours()}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
      }}>定位现在</button>}
      {new Set(hours).size < 24 && <button type="button" aria-pressed={showAll} onClick={() => setShowAll(value => !value)}>{showAll ? '收起其余小时' : '显示其余小时'}</button>}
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
    <div className="planner-time-grid">
      {visibleHours.map(hour => <div className="planner-hour-row" key={hour} data-planner-hour={hour}
        onDragOverCapture={allowDrop} onDropCapture={event => drop(event, hour)}>
        {renderMemo(hour, <>
          {date === today && hour === now.getHours() && <span className="planner-now">现在 {hourTime(hour).slice(0, 3)}{String(now.getMinutes()).padStart(2, '0')}</span>}
          {eventsByHour.get(hour)?.map(renderEvent)}
          {preview && hour === Number(preview.startTime.slice(0, 2)) &&
            <p className="planner-time-preview" data-preview="true">未保存 · {eventTime(preview)} · {preview.title}</p>}
        </>)}
      </div>)}
    </div>
  </section>;
}
