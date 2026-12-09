import { useRef, useState } from 'react';
import { buildAssistantDay, formatDailyReport, type AssistantDayInput } from '../assistantDayModel';
import { isDateKey } from '../calendarModel';
import './assistantDay.css';

export interface AssistantDayProps extends AssistantDayInput {
  reports?: Record<string, string>;
  onDateChange: (date: string) => void;
  onSaveReport: (date: string, text: string) => Promise<void>;
}

type Model = ReturnType<typeof buildAssistantDay>;
function message(cause: unknown, fallback: string) {
  return cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : fallback;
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

export function AssistantDay({ reports, onDateChange, onSaveReport, ...input }: AssistantDayProps) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const model = buildAssistantDay(input);
  const { date } = input;
  return <section className="assistant-day" aria-label="个人日报">
    <header className="assistant-day-heading">
      <label>日期<input type="date" aria-label="日报日期" value={date} onChange={event => {
        if (isDateKey(event.target.value)) onDateChange(event.target.value);
      }} /></label>
    </header>
    <Report key={date} date={date} model={model} savedText={reports?.[date]} draft={drafts[date]}
      onDraft={text => setDrafts(current => ({ ...current, [date]: text }))} onSaveReport={onSaveReport} />
  </section>;
}
