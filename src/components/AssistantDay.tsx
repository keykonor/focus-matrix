import { useEffect, useRef, useState } from 'react';
import { buildAssistantDay, formatDailyReport, type AssistantDayInput } from '../assistantDayModel';
import { isDateKey } from '../calendarModel';
import type { PlanRequest } from '../dayPlanner';
import { quadrantNames } from '../types';
import { visibleTaskText } from '../taskImages';
import './assistantDay.css';

export interface AssistantDayProps extends AssistantDayInput {
  reports?: Record<string, string>;
  initialView?: 'plan' | 'report';
  onDateChange: (date: string) => void;
  onPlan: (request: PlanRequest) => Promise<void>;
  onSaveReport: (date: string, text: string) => Promise<void>;
}

type Model = ReturnType<typeof buildAssistantDay>;
function message(cause: unknown, fallback: string) {
  return cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : fallback;
}

function Plan({ date, model, onPlan }: Pick<AssistantDayProps, 'date' | 'onPlan'> & { model: Model }) {
  const [taskId, setTaskId] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const pending = useRef(false);
  const selected = model.proposals.find(task => task.id === taskId);
  const confirm = async () => {
    if (!selected || pending.current || !startTime || endTime === startTime) return;
    pending.current = true; setBusy(true); setError(''); setNotice('');
    try {
      await onPlan({ taskId: selected.id, date, startTime, endTime: endTime || undefined });
      setTaskId(''); setNotice('已将任务安排到 ' + date + ' ' + startTime + '。');
    } catch (cause) {
      setError(message(cause, '安排未保存，请重试。'));
    } finally { pending.current = false; setBusy(false); }
  };
  return <div className="assistant-day-columns">
    <section><h3>已有安排</h3>
      {model.schedule.length ? <ol className="assistant-day-schedule">{model.schedule.map(item =>
        <li key={item.id}><span>{item.time}</span><strong>{item.text}</strong></li>)}</ol> : <p>当天暂无日程。</p>}
      {model.conflicts.length > 0 && <aside className="assistant-day-conflicts" aria-label="时间冲突">
        <h4>时间重叠</h4><ul>{model.conflicts.map((conflict, index) => <li key={index}>{conflict}</li>)}</ul></aside>}
    </section>
    <section><h3>建议先做</h3>
      {model.proposals.length ? <ol className="assistant-day-tasks">{model.proposals.map(task => <li key={task.id}>
        <button type="button" disabled={busy} aria-pressed={task.id === taskId} onClick={() => {
          setTaskId(task.id); setError(''); setNotice(''); setStartTime(''); setEndTime('');
        }}><small>{quadrantNames[task.quadrant]}</small><span>{visibleTaskText(task.text)}</span></button>
      </li>)}</ol> : <p>暂无需要安排的待办。</p>}
      {selected && <form aria-label="任务时间预览" className="assistant-day-plan-form" onSubmit={event => { event.preventDefault(); void confirm(); }}>
        <h4>{visibleTaskText(selected.text)}</h4><fieldset disabled={busy}>
          <label>开始时间<input type="time" required value={startTime} onChange={event => setStartTime(event.target.value)} /></label>
          <label>结束时间（可选）<input type="time" value={endTime} onChange={event => setEndTime(event.target.value)} /></label>
          {endTime && startTime && endTime < startTime && <p>结束于次日 {endTime}</p>}
          {endTime && endTime === startTime && <p role="alert">结束时间不能与开始时间相同。</p>}
          <div className="assistant-day-actions"><button type="submit" className="primary" disabled={!startTime || endTime === startTime}>{busy ? '正在保存…' : '确认安排'}</button>
            <button type="button" onClick={() => { setTaskId(''); setError(''); }}>取消</button></div>
        </fieldset></form>}
      {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    </section>
  </div>;
}

function Report({ date, model, savedText, draft, onDraft, onSaveReport }: {
  date: string; model: Model; savedText?: string; draft?: string; onDraft: (text: string) => void;
  onSaveReport: AssistantDayProps['onSaveReport'];
}) {
  const [initial] = useState(() => savedText ?? formatDailyReport(date, model));
  const text = draft ?? initial;
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const pending = useRef(false);
  const save = async () => {
    if (pending.current || !text.trim() || savedText === text) return;
    pending.current = true; setBusy(true); setError(''); setNotice('');
    try {
      await onSaveReport(date, text);
      setNotice(date + ' 的个人日报已保存。');
    } catch (cause) { setError(message(cause, '日报未保存，请重试。')); }
    finally { pending.current = false; setBusy(false); }
  };
  const copy = async () => {
    setError(''); setNotice('');
    try { await navigator.clipboard.writeText(text); setNotice('日报已复制。'); }
    catch { setError('无法访问剪贴板，请在编辑框中选中并复制日报。'); }
  };
  return <section className="assistant-day-report">
    <div className="assistant-day-subhead"><h3>个人日报</h3><span>{text === savedText ? '已保存' : '待保存草稿'}</span></div>
    <textarea aria-label="个人日报正文" value={text} disabled={busy} rows={18} onChange={event => {
      onDraft(event.target.value); setError(''); setNotice(''); setReplace(false);
    }} />
    <div className="assistant-day-actions">
      <button type="button" className="primary" onClick={() => void save()} disabled={busy || !text.trim() || savedText === text}>{busy ? '正在保存…' : '保存日报'}</button>
      <button type="button" onClick={() => void copy()} disabled={busy || !text}>复制</button>
      <button type="button" onClick={() => setReplace(true)} disabled={busy || replace}>重新生成</button>
    </div>
    {replace && <div className="assistant-day-replace"><p>用此日期的最新记录替换编辑框中的日报？</p>
      <div className="assistant-day-actions"><button type="button" onClick={() => {
        onDraft(formatDailyReport(date, model)); setReplace(false); setNotice('已重新生成草稿。'); setError('');
      }}>替换草稿</button><button type="button" onClick={() => setReplace(false)}>保留当前内容</button></div></div>}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  </section>;
}

export function AssistantDay({ reports, initialView = 'plan', onDateChange, onSaveReport, onPlan, ...input }: AssistantDayProps) {
  const [view, setView] = useState(initialView);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  useEffect(() => setView(initialView), [initialView]);
  const model = buildAssistantDay(input);
  const { date, today } = input;
  return <section className="assistant-day" aria-label="每日规划与个人日报">
    <header className="assistant-day-heading">
      <div className="assistant-day-actions">
        <button type="button" aria-pressed={view === 'plan'} onClick={() => setView('plan')}>{date === today ? '规划今天' : '规划当日'}</button>
        <button type="button" aria-pressed={view === 'report'} onClick={() => setView('report')}>个人日报</button>
      </div>
      <label>日期<input type="date" aria-label="规划与日报日期" value={date} onChange={event => {
        if (isDateKey(event.target.value)) onDateChange(event.target.value);
      }} /></label>
    </header>
    {view === 'plan' ? <Plan key={date} date={date} model={model} onPlan={onPlan} /> :
      <Report key={date} date={date} model={model} savedText={reports?.[date]} draft={drafts[date]}
        onDraft={text => setDrafts(current => ({ ...current, [date]: text }))} onSaveReport={onSaveReport} />}
  </section>;
}
