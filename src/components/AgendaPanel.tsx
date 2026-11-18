import { chatPeriodForHour } from '../chatImport';
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState, type FormEvent } from 'react';
import { agendaLayout, agendaConflicts, agendaForDate, overnightAgendaForDate, setAgendaCompletion, type AgendaData, type AgendaOccurrence, type CalendarEvent } from '../agenda';
import { hourLabel } from '../memoSchedule';
import { isDateKey } from '../calendarModel';
import { findTaskLinks } from '../taskLinks';
import { memoPeriods, type MemoPeriod, type Task } from '../types';
import { AgendaDeleteConfirmation } from './AgendaDeleteConfirmation';
import '../agenda.css';

const periodNames: Record<MemoPeriod, string> = { morning: '早上', afternoon: '下午', evening: '晚上' };
const reminderOptions = [0, 5, 15, 30, 60];
const repeatNames = { none: '不重复', daily: '每天', weekly: '每周' };

interface Props {
  date: string;
  mode: 'periods' | 'hourly';
  agenda: AgendaData;
  tasks: Task[];
  occupiedPeriods: MemoPeriod[];
  occupiedHours: number[];
  onChange: (next: AgendaData) => void;
  onJump: (mode: Props['mode'], field: string) => void;
  onCreateTask?: (eventId: string) => void;
  editEventId?: string;
  onEditConsumed?: () => void;
}

type Draft = Pick<CalendarEvent, 'text' | 'date' | 'period' | 'startTime' | 'endTime' | 'deadline' | 'repeat' | 'remindMinutes'> & { id?: string };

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

function agendaTimeLabel(event: CalendarEvent) {
  return event.startTime
      ? event.deadline ? event.startTime + ' 前' : event.endTime
        ? event.startTime + '–' + (event.endTime < event.startTime ? '次日 ' : '') + event.endTime : event.startTime
      : '';
}

export function AgendaPanel({ date, mode, agenda, tasks, occupiedPeriods, occupiedHours, onChange, onJump, onCreateTask, editEventId, onEditConsumed }: Props) {
  const [draft, setDraft] = useState<Draft>();
  const [deleteId, setDeleteId] = useState<string>();
  const [linkError, setLinkError] = useState(false);
  const occurrences = agendaForDate(agenda, date);
  const continuations = overnightAgendaForDate(agenda, date).filter(event => agendaLayout(event) === 'hourly');
  const conflicts = mode === 'hourly' ? agendaConflicts({ ...agenda, events: agenda.events.filter(event => agendaLayout(event) === mode) }, date) : [];
  const draftSource = draft?.id ? agenda.events.find(event => event.id === draft.id) : undefined;
  const taskById = new Map(tasks.map(task => [task.id, task]));
  const periodEvents = occurrences.filter(event => agendaLayout(event) === 'periods');
  const groups = memoPeriods.map(period => ({ key: period, label: periodNames[period], events: periodEvents.filter(event => event.period === period) }));
  const periodSummary = groups.filter(group => group.events.length || occupiedPeriods.includes(group.key));

  const hourlySummary = new Map(occupiedHours.map(hour => [hourLabel(hour), `hour-${hour}`]));
  for (const event of occurrences) {
    if (agendaLayout(event) === 'hourly' && event.startTime) {
      hourlySummary.set(agendaTimeLabel(event), `hour-${Number(event.startTime.slice(0, 2))}`);
    }
  }
  for (const event of continuations) hourlySummary.set(`00:00–${event.endTime}（昨日延续）`, 'hour-0');
  const hourEntries = [...hourlySummary].sort(([a], [b]) => a.localeCompare(b));
  const hasSummary = periodSummary.length > 0 || hourEntries.length > 0;

  useEffect(() => {
    if (!editEventId) return;
    const event = agenda.events.find(item => item.id === editEventId);
    if (event) setDraft({ ...event });
    onEditConsumed?.();
  }, [editEventId, agenda, onEditConsumed]);
  useEffect(() => {
    if (draft?.id && !draftSource) setDraft(undefined);
  }, [draft?.id, draftSource]);

  const update = (patch: Partial<Draft>) => setDraft(current => current && { ...current, ...patch });
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft || !draft.text.trim() || !isDateKey(draft.date) || (draft.id && !draftSource)) return;
    const { id, text, date, period, startTime, endTime, deadline, repeat, remindMinutes } = draft;
    const now = new Date().toISOString();
    const fields = {
      text: text.trim(), date, period, startTime, endTime: startTime && !deadline ? endTime : undefined,
      deadline: startTime ? deadline : undefined, repeat, remindMinutes: startTime ? remindMinutes : undefined,
    };
    if (startTime && fields.endTime === startTime) return;
    const saved = draftSource
      ? { ...draftSource, ...fields, updatedAt: now }
      : { ...fields, id: crypto.randomUUID(), completed: false, createdAt: now, updatedAt: now };
    const events = id ? agenda.events.map(item => item.id === id ? saved : item) : [...agenda.events, saved];
    onChange({ ...agenda, events });
    setDraft(undefined);
  };

  const renderOccurrence = (event: AgendaOccurrence) => {
    const task = event.taskId ? taskById.get(event.taskId) : undefined;
    const timeLabel = agendaTimeLabel(event);
    return <li className="agenda-item" key={event.id}>
      <input type="checkbox" aria-label={`完成日程：${event.text}`} checked={event.isCompleted}
        onChange={change => onChange(setAgendaCompletion(agenda, event.id, date, change.target.checked, new Date().toISOString()))} />
      <div className="agenda-item-body">
        {(timeLabel || (event.repeat && event.repeat !== 'none') || event.remindMinutes !== undefined) && <div className="agenda-item-meta">
          {timeLabel && <strong>{timeLabel}</strong>}
          {event.repeat && event.repeat !== 'none' && <span>{repeatNames[event.repeat]}</span>}
          {event.remindMinutes !== undefined && <span>{event.remindMinutes === 0 ? '准时提醒' : `提前 ${event.remindMinutes} 分钟提醒`}</span>}
        </div>}
        <div className={event.isCompleted ? 'agenda-text is-completed' : 'agenda-text'}><AgendaText text={event.text} onLinkError={() => setLinkError(true)} /></div>
        {event.taskId && <div className="agenda-item-meta">{task ? `关联任务${task.completed ? '已完成' : '待完成'}` : '关联任务已归档或删除'}</div>}
        {event.sourceText && <details className="agenda-source"><summary>聊天原文</summary><p>{event.sourceText}</p></details>}
        {deleteId === event.id && <AgendaDeleteConfirmation repeat={event.repeat}
          onCancel={() => setDeleteId(undefined)} onConfirm={() => {
            onChange({ ...agenda, events: agenda.events.filter(item => item.id !== event.id) });
            if (draft?.id === event.id) setDraft(undefined);
            setDeleteId(undefined);
          }} />}
      </div>
      <div className="agenda-item-actions">
        {!event.taskId && onCreateTask && <button type="button" onClick={() => onCreateTask(event.id)}>生成任务</button>}
        <button type="button" onClick={() => setDraft({ ...event })}>编辑</button>
        <button type="button" onClick={() => setDeleteId(event.id)}>删除</button>
      </div>
    </li>;
  };

  return <section className="agenda-panel" aria-label="当日日程">
    <header className="agenda-heading">
      <h3>日程</h3>
      <button type="button" className="memo-schedule-button" onClick={() => setDraft({ text: '', date, period: 'morning', startTime: mode === 'hourly' ? '09:00' : undefined, repeat: 'none' })}>新建日程</button>
    </header>
    {hasSummary && <ul className="agenda-summary" aria-label="有安排的时段">
      {periodSummary.map(({ key, label }) => <li key={key}>
        <button type="button" onClick={() => onJump('periods', key)}>{label}</button>
      </li>)}
      {hourEntries.map(([label, field]) => <li key={label}>
        <button type="button" onClick={() => onJump('hourly', field)}>{label}</button>
      </li>)}
    </ul>}
    {conflicts.length > 0 && <p className="agenda-status" role="status">有 {conflicts.length} 组日程时间重叠。</p>}
    {linkError && <p className="agenda-status" role="status">无法打开此网址。</p>}
    {draft && <form className="agenda-editor" aria-label={draft.id ? '编辑日程' : '新建日程'} onSubmit={save}>
      <label className="agenda-title">日程内容<textarea rows={2} required value={draft.text} onChange={event => update({ text: event.target.value })} autoFocus /></label>
      <div className="agenda-fields">
        <label>日期<input type="date" required value={draft.date} onChange={event => update({ date: event.target.value })} /></label>
        {mode === 'periods' && <label>时段<select value={draft.period} onChange={event => update({ period: event.target.value as MemoPeriod })}>
          {memoPeriods.map(period => <option value={period} key={period}>{periodNames[period]}</option>)}
        </select></label>}
        {mode === 'hourly' && <><label>{draft.deadline ? '截止时间' : '开始时间'}<input type="time" required value={draft.startTime ?? ''} onChange={event => update({
          startTime: event.target.value || undefined,
          period: chatPeriodForHour(Number(event.target.value.slice(0, 2))),
          ...(!event.target.value && { endTime: undefined, deadline: undefined, remindMinutes: undefined }),
        })} /></label>
        <label>结束时间<input type="time" value={draft.endTime ?? ''} disabled={!draft.startTime || draft.deadline}
          onChange={event => update({ endTime: event.target.value || undefined })} /></label></>}
        <label>重复<select value={draft.repeat ?? 'none'} onChange={event => update({ repeat: event.target.value as CalendarEvent['repeat'] })}>
          {Object.entries(repeatNames).map(([value, name]) => <option value={value} key={value}>{name}</option>)}
        </select></label>
        {mode === 'hourly' && <label>提醒<select value={draft.remindMinutes ?? ''} disabled={!draft.startTime} onChange={event => update({
          remindMinutes: event.target.value === '' ? undefined : Number(event.target.value),
        })}>
          <option value="">关闭</option>
          {draft.remindMinutes !== undefined && !reminderOptions.includes(draft.remindMinutes) && <option value={draft.remindMinutes}>提前 {draft.remindMinutes} 分钟</option>}
          {reminderOptions.map(minutes => <option value={minutes} key={minutes}>{minutes ? `提前 ${minutes} 分钟` : '准时提醒'}</option>)}
        </select></label>}
      </div>
      {mode === 'hourly' && <label className="agenda-deadline"><input type="checkbox" disabled={!draft.startTime} checked={draft.deadline ?? false}
        onChange={event => update({ deadline: event.target.checked, endTime: undefined })} />标记为截止时间</label>}
      {draft.startTime && draft.endTime && draft.endTime < draft.startTime && <p className="agenda-status">此日程将于次日 {draft.endTime} 结束。</p>}
      {draft.startTime && draft.endTime === draft.startTime && <p className="agenda-status">开始和结束时间不能相同。</p>}
      {draftSource?.repeat && draftSource.repeat !== 'none' && <p className="agenda-status">编辑将应用于整项重复日程，包括之后的日期。</p>}
      <div className="agenda-editor-actions">
        <button type="button" className="memo-schedule-button" onClick={() => setDraft(undefined)}>取消</button>
        <button type="submit" className="agenda-save" disabled={!draft.text.trim() || Boolean(draft.startTime && draft.endTime === draft.startTime)}>保存日程</button>
      </div>
    </form>}
    {!hasSummary && !draft && <p className="agenda-empty">当天暂无日程</p>}
    {mode === 'periods' && groups.filter(group => group.events.length > 0).map(group => <section className="agenda-group" key={group.key} aria-label={group.label}>
      <h4>{group.label}</h4><ul>{group.events.map(renderOccurrence)}</ul>
    </section>)}
  </section>;
}
