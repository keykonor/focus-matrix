import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { dateFromKey, hasMemo, monthDays, shiftMonth } from '../calendarModel';
import { memoPeriods, type DailyMemo, type DailyMemos, type MemoPeriod, type Task } from '../types';
import { setAgendaCompletion, agendaDayMarkers, agendaForDate, agendaTimeLabel, isAgendaDeadline, overnightAgendaForDate, EMPTY_AGENDA, type AgendaData } from '../agenda';
import { chatPeriodForHour } from '../chatImport';
import { defaultMemoSchedule, hourLabel, memoHours, type DailyMemoSchedules, type MemoSchedule } from '../memoSchedule';
import { MemoField } from './MemoField';
import { DayPlanner, type PlanRequest } from './DayPlanner';
import type { EventToQuadrant } from './BoardEventHandle';
import { AgendaPanel } from './AgendaPanel';
import type { MemoPromotionRequest } from '../captureCommit';
import { visibleTaskText } from '../taskImages';

const periodNames: Record<MemoPeriod, string> = { morning: '早上', afternoon: '下午', evening: '晚上' };
const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
const dateFormatter = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' });
const monthPreviewLimit = 2;

function previewTitle(text: string): string {
  const characters = [...text.replace(/\s+/g, ' ')];
  return characters.length > 4 ? `${characters.slice(0, 4).join('')}…` : text;
}

interface DayPreviewItem {
  key: string;
  time: string;
  text: string;
  deadline?: boolean;
  completed?: boolean;
}

function dayPreview(agenda: AgendaData, date: string, memo?: DailyMemo, schedule?: MemoSchedule): DayPreviewItem[] {
  const entries = [...overnightAgendaForDate(agenda, date), ...agendaForDate(agenda, date)].map(event => ({
    key: `${event.id}:${event.occurrenceDate}`,
    time: event.occurrenceDate !== date ? `00:00–${event.endTime}` :
      agendaTimeLabel(event) || (isAgendaDeadline(event) ? '截止' : periodNames[event.period]),
    text: visibleTaskText(event.text).trim() || '附件事项',
    deadline: isAgendaDeadline(event),
    completed: event.isCompleted,
  }));
  const periods = memoPeriods.flatMap(period => {
    const text = memo?.[period].trim();
    return text ? [{ key: period, time: periodNames[period], text }] : [];
  });
  const hours = memoHours.flatMap(hour => {
    const text = schedule?.notes[hour]?.trim();
    return text ? [{ key: `hour-${hour}`, time: hourLabel(hour), text }] : [];
  });
  return [...entries, ...periods, ...hours];
}

interface Props {
  today: string;
  monthPreview?: boolean;
  onPlaceEvent?: EventToQuadrant;
  placed?: { date: string; mode: MemoSchedule['mode'] };
  onSelectedDateChange?: (date: string) => void;
  onPlan?: (request: PlanRequest) => Promise<void>;
  memos: DailyMemos;
  diaries: Record<string,string>;
  schedules?: DailyMemoSchedules;
  onChange: (date: string, period: MemoPeriod, text: string) => void;
  onDiaryChange: (date: string, text: string) => void;
  onScheduleChange: (date: string, update: (current: MemoSchedule) => MemoSchedule) => void;
  agenda?: AgendaData;
  tasks?: Task[];
  onAgendaChange?: (next: AgendaData) => void;
  onUpdateAgendaText?: (id: string, text: string) => void;
  onCreateAgendaTask?: (eventId: string) => void;
  onPromoteMemo?: (request: MemoPromotionRequest) => Promise<void>;
  onUndoMemoPromotion?: (id: string) => Promise<void>;
  importOpen?: boolean;
}

export function CalendarPanel({
  today, monthPreview, onPlaceEvent, placed, onSelectedDateChange, onPlan, memos, diaries, schedules, onDiaryChange, onChange, onScheduleChange,
  agenda = EMPTY_AGENDA, tasks = [], onAgendaChange, onUpdateAgendaText, onCreateAgendaTask, onPromoteMemo, onUndoMemoPromotion, importOpen,
}: Props) {
  const [selectedDate, setSelectedDate] = useState(today);
  const [editEventId, setEditEventId] = useState<string>();
  const [promotion, setPromotion] = useState<MemoPromotionRequest>();
  const [promotionBusy, setPromotionBusy] = useState(false);
  const [promotionError, setPromotionError] = useState('');
  const [jump, setJump] = useState<{ date: string; mode: MemoSchedule['mode']; field: string }>();
  useLayoutEffect(() => {
    if (jump?.date === selectedDate) document.getElementById(`memo-field-${jump.field}`)?.focus();
  }, [jump, selectedDate]);
  useEffect(() => { onSelectedDateChange?.(selectedDate); }, [selectedDate, onSelectedDateChange]);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [diaryExpanded, setDiaryExpanded] = useState(false);
  useEffect(() => {
    if (!placed) return;
    setSelectedDate(placed.date);
    setMonth(placed.date.slice(0, 7));
    setJump({ ...placed, field: '' });
  }, [placed]);
  const [editingSchedule, setEditingSchedule] = useState<{ date: string; hours: number[] }>();
  const [expandedHours, setExpandedHours] = useState<{ date: string; hours: number[] }>();
  const previousToday = useRef(today);
  useEffect(() => {
    const previous = previousToday.current;
    if (previous !== today) {
      if (selectedDate === previous) {
        setSelectedDate(today);
        setMonth((value) => value === previous.slice(0, 7) ? today.slice(0, 7) : value);
      }
      previousToday.current = today;
    }
  }, [today, selectedDate]);
  const selectDate = (date: string) => {
    setPromotion(undefined);
    setJump(undefined); setEditingSchedule(undefined); setExpandedHours(undefined); setSelectedDate(date); setMonth(date.slice(0, 7));
  };
  const selected = dateFromKey(selectedDate);
  const schedule = schedules?.[selectedDate] ?? defaultMemoSchedule;
  const mode = jump?.date === selectedDate ? jump.mode : schedule.mode;
  const draft = mode === 'hourly' && editingSchedule?.date === selectedDate ? editingSchedule : undefined;
  const extraHours = expandedHours?.date === selectedDate ? expandedHours.hours : undefined;
  const switchMode = (next: MemoSchedule['mode']) => {
    setPromotion(undefined);
    setJump(undefined); setEditingSchedule(undefined); setExpandedHours(undefined);
    if (schedule.mode !== next) onScheduleChange(selectedDate, current => ({ ...current, mode: next }));
  };
  const jumpTo = (nextMode: MemoSchedule['mode'], field: string) => {
    setEditingSchedule(undefined);
    setJump({ date: selectedDate, mode: nextMode, field });
  };
  const hasPlanNotes = (date: string) => hasMemo(memos[date]) ||
    Object.values(schedules?.[date]?.notes ?? {}).some(text => text.trim()) ||
    Object.values(schedules?.[date]?.attachments ?? {}).some(Boolean);
  const occupiedPeriods = memoPeriods.filter(period => memos[selectedDate]?.[period]?.trim() || schedule.attachments?.[period]);
  const occupiedHours = memoHours.filter(hour => schedule.notes[hour]?.trim() || schedule.attachments?.[`hour-${hour}`]);
  const updateAttachments = (period: string, update: (current: string) => string) => onScheduleChange(selectedDate, current => {
    const attachments = { ...current.attachments };
    const next = update(attachments[period] ?? '');
    if (next) attachments[period] = next;
    else delete attachments[period];
    return { ...current, attachments };
  });
  const renderPeriod = (period: MemoPeriod, events?: ReactNode) => {
    const text = memos[selectedDate]?.[period] ?? '';
    const hours = occupiedHours.filter(hour => chatPeriodForHour(hour) === period);
    const pending = promotion?.date === selectedDate && promotion.period === period ? promotion : undefined;
    return <div data-board-period={period} key={`${selectedDate}-${period}`}>
      <MemoField period={period} label={periodNames[period]} text={text}
        attachments={schedule.attachments?.[period] ?? ''}
        actions={text.trim() && onPromoteMemo && <button type="button" className="memo-add-file memo-promote"
          aria-expanded={Boolean(pending)} aria-controls={pending ? 'memo-promotion-form' : undefined}
          onClick={() => {
            setPromotionError('');
            setPromotion(pending ? undefined : { date: selectedDate, period, text, startTime: '' });
          }}>转为日程</button>}
        onAttachmentsChange={update => updateAttachments(period, update)}
        onChange={value => onChange(selectedDate, period, value)}>
        {pending && onPromoteMemo && <form id="memo-promotion-form" className="memo-promotion-form" aria-label="备忘录转为日程"
          onSubmit={async event => {
            event.preventDefault();
            if (promotionBusy) return;
            setPromotionBusy(true);
            setPromotionError('');
            try {
              await onPromoteMemo(pending);
              setPromotion(undefined);
            } catch (error) {
              setPromotionError(error instanceof Error ? error.message : '转换未保存，请重试。');
            } finally { setPromotionBusy(false); }
          }}>
          <span className="memo-promotion-date">{dateFormatter.format(selected)}</span>
          <div className="memo-promotion-times">
            <label>开始时间<input name="startTime" type="time" required autoFocus value={pending.startTime} disabled={promotionBusy}
              onChange={event => setPromotion({ ...pending, startTime: event.target.value })} /></label>
            <label>结束时间（可选）<input name="endTime" type="time" value={pending.endTime ?? ''} disabled={promotionBusy}
              onChange={event => setPromotion({ ...pending, endTime: event.target.value || undefined })} /></label>
          </div>
          {promotionError && <span className="task-link-error" role="alert">{promotionError}</span>}
          <div className="memo-promotion-actions">
            <button type="button" className="memo-add-file" disabled={promotionBusy} onClick={() => setPromotion(undefined)}>取消</button>
            <button type="submit" className="memo-add-file memo-promotion-submit" disabled={promotionBusy || !pending.startTime}>确认转换</button>
          </div>
        </form>}
        {events}
        {hours.length > 0 && <ul className="calendar-hour-notes" aria-label={`${periodNames[period]}的小时备忘录`}>
          {hours.map(hour => <li className="calendar-hour-note" key={hour}>
            <button type="button" onClick={() => jumpTo('hourly', `hour-${hour}`)} aria-label={`查看 ${hourLabel(hour)} 备忘录`}>{hourLabel(hour)}</button>
            <span>{schedule.notes[hour] || '有附件'}</span>
          </li>)}
        </ul>}
      </MemoField>
    </div>;
  };
  if (importOpen) return null;
  return <main className={`calendar-panel${monthPreview ? ' with-month-preview' : ''}`} aria-label="日期与每日备忘录">
    <aside className="calendar-sidebar" aria-label="月历">
      <div className="calendar-month-header">
        <h2>{Number(month.slice(0, 4))}年{Number(month.slice(5))}月</h2>
        <div className="month-navigation">
          <button type="button" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="上个月">‹</button>
          <button type="button" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="下个月">›</button>
        </div>
      </div>
      <div className="calendar-weekdays" aria-hidden="true">{weekdays.map((day) => <span key={day}>{day}</span>)}</div>
      <div className="calendar-days" aria-label="选择日期">
        {monthDays(month).map(date => {
          const { task, deadline } = agendaDayMarkers(agenda, date, hasPlanNotes(date));
          const previews = monthPreview ? dayPreview(agenda, date, memos[date], schedules?.[date]) : [];
          const shown = previews.slice(0, monthPreviewLimit);
          const extra = previews.length - shown.length;
          const description = shown.map(item => `${item.time} ${item.text}`).join('，');
          return <button key={date} type="button" data-date={date}
            className={`calendar-day${date.startsWith(month) ? '' : ' outside-month'}${date === today ? ' is-today' : ''}${date === selectedDate ? ' is-selected' : ''}`}
            aria-label={`${date}${description ? `，${description}` : task ? '，有当日任务' : ''}${deadline ? '，有截止事项' : ''}${extra ? `，另有 ${extra} 项` : ''}`}
            aria-pressed={date === selectedDate} aria-current={date === today ? 'date' : undefined}
            onClick={() => selectDate(date)}>
            <span>{Number(date.slice(8))}</span>
            {(task || deadline) && <span className="calendar-day-markers" aria-hidden="true">
              {task && <i data-calendar-marker="task" />}{deadline && <i data-calendar-marker="deadline" />}
            </span>}
            {shown.map(item => <span className="calendar-day-preview" key={item.key}
              data-deadline={item.deadline || undefined} data-completed={item.completed || undefined}
              title={`${item.time} ${item.text}`}>
              <span className="calendar-preview-time">{item.time}</span>
              <span className="calendar-preview-title">{previewTitle(item.text)}</span>
            </span>)}
            {extra > 0 && <span className="calendar-preview-more">+{extra} 项</span>}
          </button>;
        })}
      </div>
      <div className="calendar-legend" aria-label="日期标记图例">
        <span><i data-calendar-marker="task" aria-hidden="true" />当日任务</span>
        <span><i data-calendar-marker="deadline" aria-hidden="true" />DDL 截止</span>
      </div>
      <section className={`diary-section${diaryExpanded ? ' is-expanded' : ''}`}>
        <div className="diary-heading">
          <label className="diary-label" htmlFor="calendar-diary">当日日记</label>
          <span className="diary-date">{dateFormatter.format(selected)}</span>
          <button type="button" className="diary-narrow-toggle" aria-controls="calendar-diary" aria-expanded={diaryExpanded}
            onClick={() => setDiaryExpanded(value => !value)}>{diaryExpanded ? '收起' : '展开'}</button>
        </div>
        <textarea id="calendar-diary" className="diary-text" placeholder="写下这一天…" value={diaries[selectedDate] ?? ''}
          onChange={event => onDiaryChange(selectedDate, event.target.value)} />
      </section>
    </aside>
    <section className="daily-memos" aria-labelledby="memo-date-heading" data-selected-date={selectedDate}>
      <div className="memo-heading">
        <h2 id="memo-date-heading">{dateFormatter.format(selected)}</h2>
        <div className="memo-save-hint"><button type="button" className="today-button" onClick={() => selectDate(today)}>回到今天</button><span>自动保存</span></div>
        <div className="calendar-view-switch" role="group" aria-label="日程视图">
          <button type="button" data-calendar-mode="periods" aria-pressed={mode === 'periods'} onClick={() => switchMode('periods')}>早上 / 下午 / 晚上</button>
          <button type="button" data-calendar-mode="hourly" aria-pressed={mode === 'hourly'} onClick={() => switchMode('hourly')}>24 小时</button>
        </div>
        {mode === 'hourly' && <div className="memo-heading-actions">
        <button type="button" className="memo-schedule-button" aria-expanded={Boolean(draft)} aria-controls="memo-schedule-editor"
          onClick={() => setEditingSchedule(draft ? undefined : { date: selectedDate, hours: schedule.hours })}>
          显示小时
        </button></div>}
      </div>
      {draft && <section className="memo-schedule-editor" id="memo-schedule-editor" aria-label="当日时间段设置">
        <fieldset aria-label="选择显示的小时">
          <div className="memo-hour-heading">
            <span>选择显示的小时</span>
            <div className="memo-hour-tools">
              <button type="button" onClick={() => setEditingSchedule({ ...draft, hours: memoHours })}>全选</button>
              <button type="button" onClick={() => setEditingSchedule({ ...draft, hours: [] })}>清除选择</button>
            </div>
          </div>
          <div className="memo-hour-options">{memoHours.map(hour => <button key={hour} type="button"
            aria-pressed={draft.hours.includes(hour)} onClick={() => {
              const hours = draft.hours.includes(hour) ? draft.hours.filter(value => value !== hour) :
                [...draft.hours, hour].sort((a, b) => a - b);
              setEditingSchedule({ ...draft, hours });
            }}>{hourLabel(hour)}</button>)}</div>
        </fieldset>
        <div className="memo-schedule-actions">
          <button type="button" onClick={() => setEditingSchedule(undefined)}>取消</button>
          <button type="button" className="memo-schedule-apply" disabled={!draft.hours.length} onClick={() => {
            onScheduleChange(selectedDate, current => ({ ...current, hours: draft.hours }));
            setExpandedHours({ date: selectedDate, hours: draft.hours });
            setEditingSchedule(undefined);
          }}>应用</button>
        </div>
      </section>}
      {onAgendaChange && <AgendaPanel onPlaceEvent={onPlaceEvent} key={selectedDate + mode} date={selectedDate} mode={mode} agenda={agenda} tasks={tasks}
        occupiedPeriods={occupiedPeriods} occupiedHours={occupiedHours} editEventId={editEventId} onEditConsumed={() => setEditEventId(undefined)}
        renderPeriod={renderPeriod} onJump={jumpTo}
        onChange={onAgendaChange} onCreateTask={onCreateAgendaTask} onUndoMemoPromotion={onUndoMemoPromotion} />}
      {mode === 'hourly' && <DayPlanner onPlaceEvent={onPlaceEvent} key={selectedDate} date={selectedDate} today={today} agenda={agenda}
        hours={occupiedHours} extraHours={extraHours} onExpandHours={expand => setExpandedHours(expand ? { date: selectedDate, hours: memoHours } : undefined)} onUpdateText={onUpdateAgendaText}
        onPlan={onPlan ?? (async () => { throw Error('暂时无法安排，请稍后重试。'); })}
        onComplete={(id, completed) => {
          const occursToday = agendaForDate(agenda, selectedDate).some(event => event.id === id);
          const occurrenceDate = occursToday ? selectedDate : agenda.events.find(event => event.id === id)?.date;
          if (occurrenceDate) onAgendaChange?.(setAgendaCompletion(agenda, id, occurrenceDate, completed, new Date().toISOString()));
        }}
        onDelete={onAgendaChange && (id => onAgendaChange({ ...agenda, events: agenda.events.filter(event => event.id !== id) }))}
        onEdit={setEditEventId} onCreateTask={onCreateAgendaTask} onUndoMemoPromotion={onUndoMemoPromotion}
        renderMemo={(hour, events) => <MemoField key={`${selectedDate}-hour-${hour}`} period={`hour-${hour}`} label={hourLabel(hour)} text={schedule.notes[hour] ?? ''}
          attachments={schedule.attachments?.[`hour-${hour}`] ?? ''} onAttachmentsChange={update => updateAttachments(`hour-${hour}`, update)}
          onChange={text => onScheduleChange(selectedDate, current => ({ ...current, notes: { ...current.notes, [hour]: text } }))}>{events}</MemoField>} />}
      {mode === 'periods' && !onAgendaChange && memoPeriods.map(period => renderPeriod(period))}
    </section>
  </main>;
}
