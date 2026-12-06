import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState, type ReactNode } from 'react';
import { agendaConflicts, agendaForDate, agendaPeriod, agendaPeriodSlices, agendaTimeLabel, isAgendaDeadline, overnightAgendaForDate, setAgendaCompletion, type AgendaData, type AgendaOccurrence, type CalendarEvent } from '../agenda';
import { hourLabel } from '../memoSchedule';
import { isDateKey } from '../calendarModel';
import { findTaskLinks } from '../taskLinks';
import { memoPeriods, type MemoPeriod, type Task } from '../types';
import { BoardEventHandle, type EventToQuadrant } from './BoardEventHandle';
import { AgendaDeleteConfirmation } from './AgendaDeleteConfirmation';
import '../agenda.css';

const periodNames: Record<MemoPeriod, string> = { morning: '早上', afternoon: '下午', evening: '晚上' };
const reminderOptions = [0, 5, 15, 30, 60];
const repeatNames = { none: '不重复', daily: '每天', weekly: '每周' };

interface Props {
  date: string;
  onPlaceEvent?: EventToQuadrant;
  mode: 'periods' | 'hourly';
  agenda: AgendaData;
  tasks: Task[];
  occupiedPeriods: MemoPeriod[];
  occupiedHours: number[];
  renderPeriod: (period: MemoPeriod, events: ReactNode) => ReactNode;
  onChange: (next: AgendaData) => void;
  onJump: (mode: Props['mode'], field: string) => void;
  onCreateTask?: (eventId: string) => void;
  onUndoMemoPromotion?: (eventId: string) => Promise<void>;
  editEventId?: string;
  onEditConsumed?: () => void;
}

type Draft = Pick<CalendarEvent, 'text' | 'date' | 'period' | 'startTime' | 'endTime' | 'deadline' | 'repeat' | 'remindMinutes' | 'id'>;

function AgendaText({ text, onLinkError }: { text: string; onLinkError: () => void }) {
  const links = new Set(findTaskLinks(text).map(link => link.url));
  const parts = text.split(/(https?:\/\/[^\s<>"'，。！？；、（）【】]+)/gi);
  return <>{parts.map((part, index) => {
    const url = part.replace(/[.,!?;:]+$/, '');
    return index % 2 && links.has(url) ? <span key={index}>
      <a href={url} onClick={event => { event.preventDefault(); void invoke('open_task_link', { url }).catch(onLinkError); }}>{url}</a>
      {part.slice(url.length)}
    </span> : part;
  })}</>;
}

function editorDraft(event: CalendarEvent): Draft {
  return { ...event, period: agendaPeriod(event), deadline: event.deadline ?? (isAgendaDeadline(event) || undefined) };
}

export function AgendaPanel({ date, onPlaceEvent, mode, agenda, tasks, occupiedPeriods, occupiedHours, renderPeriod, onChange, onJump, onCreateTask, onUndoMemoPromotion, editEventId, onEditConsumed }: Props) {
  const [draft, setDraft] = useState<Draft>();
  const [deleteId, setDeleteId] = useState<string>();
  const [linkError, setLinkError] = useState(false);
  const occurrences = agendaForDate(agenda, date);
  const continuations = overnightAgendaForDate(agenda, date);
  const conflicts = mode === 'hourly' ? agendaConflicts(agenda, date) : [];
  const draftSource = draft ? agenda.events.find(event => event.id === draft.id) : undefined;
  const taskById = new Map(tasks.map(task => [task.id, task]));
  const untimed = occurrences.filter(event => !event.startTime);
  const periodItems = mode === 'periods' ? [...continuations, ...occurrences].flatMap(event =>
    agendaPeriodSlices(event, event.occurrenceDate === date ? 0 : -1).map(slice => ({ ...slice, event }))) : [];
  const periodSummary = memoPeriods.filter(period => occupiedPeriods.includes(period) || untimed.some(event => event.period === period));

  const hourlySummary = new Map(occupiedHours.map(hour => [hourLabel(hour), `hour-${hour}`]));
  for (const event of occurrences) {
    if (event.startTime) {
      hourlySummary.set(agendaTimeLabel(event), `hour-${Number(event.startTime.slice(0, 2))}`);
    }
  }
  for (const event of continuations) hourlySummary.set(`00:00–${event.endTime}（昨日延续）`, 'hour-0');
  const hourEntries = [...hourlySummary].sort(([a], [b]) => a.localeCompare(b));
  const hasSummary = periodSummary.length > 0 || hourEntries.length > 0;

  useEffect(() => {
    if (!editEventId) return;
    const event = agenda.events.find(item => item.id === editEventId);
    if (event) setDraft(editorDraft(event));
    onEditConsumed?.();
  }, [editEventId, agenda, onEditConsumed]);
  useEffect(() => {
    if (draft && !draftSource) setDraft(undefined);
  }, [draft, draftSource]);

  const validDraft = (value: Draft) => value.text.trim() && isDateKey(value.date) &&
    (!value.startTime || value.endTime !== value.startTime);
  const update = (patch: Partial<Draft>) => {
    if (!draft || !draftSource) return;
    const next = { ...draft, ...patch };
    setDraft(next);
    if (!validDraft(next)) return;
    const { id, text, date, startTime, endTime, deadline, repeat, remindMinutes } = next;
    const title = text.trim();
    const untimedCutoff = !startTime && deadline;
    const saved = {
      ...draftSource, text: untimedCutoff ? (isAgendaDeadline({ text: title }) ? title : title + '（截止）') : title,
      date, period: agendaPeriod(next), startTime, endTime: startTime && !deadline ? endTime : undefined,
      deadline: untimedCutoff ? undefined : deadline, repeat, remindMinutes: startTime ? remindMinutes : undefined,
      updatedAt: new Date().toISOString(),
    };
    onChange({ ...agenda, events: agenda.events.map(item => item.id === id ? saved : item) });
  };

  const renderOccurrence = (event: AgendaOccurrence, slice?: { period: MemoPeriod; time?: string }) => {
    const task = event.taskId ? taskById.get(event.taskId) : undefined;
    const deadline = isAgendaDeadline(event);
    const occurrenceKey = `${event.id}:${event.occurrenceDate}:${slice?.period ?? ''}`;
    const timeLabel = slice?.time ? slice.time + (event.occurrenceDate !== date ? ' 昨日延续' : '') :
      agendaTimeLabel(event) || (deadline ? '截止' : mode === 'hourly' ? periodNames[event.period] : '');
    return <li className="agenda-item" data-agenda-id={event.id} key={occurrenceKey}>
      {onPlaceEvent && <BoardEventHandle id={event.id} onMove={onPlaceEvent} />}
      <input type="checkbox" aria-label={`完成日程：${event.text}`} checked={event.isCompleted}
        onChange={change => onChange(setAgendaCompletion(agenda, event.id, event.occurrenceDate, change.target.checked, new Date().toISOString()))} />
      <div className="agenda-item-body">
        <div className={event.isCompleted ? 'agenda-text is-completed' : 'agenda-text'}>
          {timeLabel && <strong className="agenda-event-time" data-deadline={deadline || undefined}>{timeLabel}</strong>}
          <AgendaText text={event.text} onLinkError={() => setLinkError(true)} />
        </div>
        {((event.repeat && event.repeat !== 'none') || event.remindMinutes !== undefined) && <div className="agenda-item-meta">
          {event.repeat && event.repeat !== 'none' && <span>{repeatNames[event.repeat]}</span>}
          {event.remindMinutes !== undefined && <span>{event.remindMinutes === 0 ? '准时提醒' : `提前 ${event.remindMinutes} 分钟提醒`}</span>}
        </div>}
        {event.taskId && <div className="agenda-item-meta">{task ? `关联任务${task.completed ? '已完成' : '待完成'}` : '关联任务已归档或删除'}</div>}
        {event.sourceText && <details className="agenda-source"><summary>聊天原文</summary><p>{event.sourceText}</p></details>}
        {deleteId === occurrenceKey && <AgendaDeleteConfirmation repeat={event.repeat}
          onCancel={() => setDeleteId(undefined)} onConfirm={() => {
            onChange({ ...agenda, events: agenda.events.filter(item => item.id !== event.id) });
            if (draft?.id === event.id) setDraft(undefined);
            setDeleteId(undefined);
          }} />}
      </div>
      <div className="agenda-item-actions">
        {!event.taskId && onCreateTask && <button type="button" onClick={() => onCreateTask(event.id)}>生成任务</button>}
        {event.memoPromotion && onUndoMemoPromotion && <button type="button" className="agenda-undo-promotion" onClick={() => void onUndoMemoPromotion(event.id)}>撤回转换</button>}
        <button type="button" className="agenda-edit" onClick={() => {
          setDraft(editorDraft(event));
          const field = mode === 'hourly' ? '.agenda-start-time' : 'textarea';
          requestAnimationFrame(() => document.querySelector<HTMLElement>(`.agenda-editor ${field}`)?.focus());
        }}>{mode === 'hourly' ? '安排时间' : '编辑'}</button>
        <button type="button" onClick={() => setDeleteId(occurrenceKey)}>删除</button>
      </div>
    </li>;
  };

  return <><section className="agenda-panel" aria-label="当日日程">
    <header className="agenda-heading">
      <h3>日程</h3>
      {hasSummary && <ul className="agenda-summary" aria-label="有安排的时段">
        {periodSummary.map(period => <li key={period}>
          <button type="button" onClick={() => onJump('periods', period)}>{periodNames[period]}</button>
        </li>)}
        {hourEntries.map(([label, field]) => <li key={label}>
          <button type="button" onClick={() => onJump('hourly', field)}>{label}</button>
        </li>)}
      </ul>}
    </header>
    {conflicts.length > 0 && <p className="agenda-status" role="status">有 {conflicts.length} 组日程时间重叠。</p>}
    {linkError && <p className="agenda-status" role="status">无法打开此网址。</p>}
    {draft && <form className="agenda-editor" aria-label="编辑日程" onSubmit={event => { event.preventDefault(); if (validDraft(draft)) setDraft(undefined); }}>
      <label className="agenda-title">日程内容<textarea rows={2} required value={draft.text} onChange={event => update({ text: event.target.value })} autoFocus /></label>
      <div className="agenda-fields">
        <label>日期<input type="date" required value={draft.date} onChange={event => update({ date: event.target.value })} /></label>
        {!draft.startTime && <label>时段<select value={draft.period} onChange={event => update({ period: event.target.value as MemoPeriod })}>
          {memoPeriods.map(period => <option value={period} key={period}>{periodNames[period]}</option>)}
        </select></label>}
        <label>{draft.deadline ? '截止时间' : '开始时间'}<input type="time" className="agenda-start-time" value={draft.startTime ?? ''} onChange={event => {
          const time = event.target.value;
          if (time) update({ startTime: time, period: agendaPeriod({ startTime: time, period: draft.period }) });
        }} /></label>
        <label>结束时间<input type="time" value={draft.endTime ?? ''} disabled={!draft.startTime || draft.deadline}
          onChange={event => update({ endTime: event.target.value || undefined })} /></label>
        <label>重复<select value={draft.repeat ?? 'none'} onChange={event => update({ repeat: event.target.value as CalendarEvent['repeat'] })}>
          {Object.entries(repeatNames).map(([value, name]) => <option value={value} key={value}>{name}</option>)}
        </select></label>
        <label>提醒<select value={draft.remindMinutes ?? ''} disabled={!draft.startTime} onChange={event => update({
          remindMinutes: event.target.value === '' ? undefined : Number(event.target.value),
        })}>
          <option value="">关闭</option>
          {draft.remindMinutes !== undefined && !reminderOptions.includes(draft.remindMinutes) && <option value={draft.remindMinutes}>提前 {draft.remindMinutes} 分钟</option>}
          {reminderOptions.map(minutes => <option value={minutes} key={minutes}>{minutes ? `提前 ${minutes} 分钟` : '准时提醒'}</option>)}
        </select></label>
      </div>
      <div className="agenda-time-tools">
        <label className="agenda-deadline"><input type="checkbox" checked={draft.deadline ?? false}
          onChange={event => update({ deadline: event.target.checked, endTime: undefined })} />标记为截止事项</label>
        {draft.startTime && <button className="memo-schedule-button agenda-clear-time" type="button"
          onClick={() => update({ startTime: undefined, endTime: undefined, remindMinutes: undefined })}>改为时段安排</button>}
      </div>
      {draft.startTime && draft.endTime && draft.endTime < draft.startTime && <p className="agenda-status">此日程将于次日 {draft.endTime} 结束。</p>}
      {draft.startTime && draft.endTime === draft.startTime && <p className="agenda-status">开始和结束时间不能相同。</p>}
      {draftSource?.repeat && draftSource.repeat !== 'none' && <p className="agenda-status">编辑将应用于整项重复日程，包括之后的日期。</p>}
      <div className="agenda-editor-actions">
        <span className="agenda-status">{validDraft(draft) ? '改动自动保存' : '当前输入无效，已保留上次有效内容'}</span>
        <button type="button" className="memo-schedule-button" onClick={() => setDraft(undefined)}>关闭</button>
      </div>
    </form>}
    {!hasSummary && !draft && <p className="agenda-empty">当天暂无日程</p>}
  </section>
    {mode === 'hourly' && untimed.length > 0 && <section className="agenda-unscheduled" aria-label="待定时间">
      <h3>待定时间</h3><ul className="agenda-list">{untimed.map(event => renderOccurrence(event))}</ul>
    </section>}
    {mode === 'periods' && memoPeriods.map(period => {
      const items = periodItems.filter(item => item.period === period);
      return renderPeriod(period, items.length > 0 && <ul className="agenda-list" aria-label={`${periodNames[period]}日程`}>
        {items.map(({ event, ...slice }) => renderOccurrence(event, slice))}
      </ul>);
    })}
  </>;
}
