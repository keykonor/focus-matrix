import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { buildWeeklyContext, buildWeeklyReview, shiftReviewDate, weeklyContextSignature, weekStart, type WeeklyReviewRecord } from '../weeklyReview';
import { createWeeklyDocx, weeklyDocumentBlocks } from '../weeklyDocument';
import { WeeklyConversation, WeeklyDocumentBody } from './WeeklyConversation';
import './assistantDay.css';

type ReviewInput = Omit<Parameters<typeof buildWeeklyReview>[0], 'start'>;

export function WeeklyReview({ active, saved, onSave, today, tasks, archived, agenda }: ReviewInput & {
  active: boolean;
  saved?: Record<string, WeeklyReviewRecord>;
  onSave: (week: string, record: WeeklyReviewRecord) => Promise<void>;
}) {
  const current = weekStart(today);
  const [selected, setSelected] = useState<string>();
  const [pendingReports, setPendingReports] = useState<Record<string, WeeklyReviewRecord>>({});
  const [busy, setBusy] = useState(false);
  const [chatBusy, setChatBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const attempts = useRef(new Map<string, string>());
  const pending = useRef(false);
  const questionField = useRef<HTMLTextAreaElement>(null);
  const start = selected ?? current;
  const source = saved?.[start]?.source ?? '';
  const unsaved = pendingReports[start];
  const record = unsaved ?? saved?.[start];
  const { model, context } = useMemo(() => buildWeeklyContext({ today, tasks, archived, agenda, start }, source),
    [today, tasks, archived, agenda, start, source]);
  const hasEvidence = Boolean(source.trim() || model.tasks.length || model.completedItems.length || model.schedule.length || model.nextSchedule.length);
  const range = `${start} 至 ${model.end}`;
  const blocks = useMemo(() => weeklyDocumentBlocks(record?.report ?? ''), [record?.report]);
  const run = async (operation: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true); setError('');
    try { await operation(); }
    catch (cause) { setError(typeof cause === 'string' ? cause : cause instanceof Error ? cause.message : '整理失败，请重试。'); }
    finally { pending.current = false; setBusy(false); }
  };
  const saveReport = async (week: string, report: WeeklyReviewRecord) => {
    await onSave(week, report);
    setPendingReports(current => {
      const next = { ...current };
      delete next[week];
      return next;
    });
  };
  const beginReview = useRef<(week: string, input: string, supplemental: string, fingerprint: string) => void>(() => {});
  beginReview.current = (week, input, supplemental, fingerprint) => void run(async () => {
    const result = await invoke<Pick<WeeklyReviewRecord, 'report' | 'modelLabel'>>('generate_weekly_review', { week, context: input });
    if (!result?.report?.trim() || typeof result.modelLabel !== 'string') throw Error('模型没有返回可用的复盘，请重试。');
    const next = { source: supplemental, report: result.report, modelLabel: result.modelLabel, fingerprint };
    setPendingReports(current => ({ ...current, [week]: next }));
    await saveReport(week, next);
  });
  const savedFingerprint = saved?.[start]?.fingerprint;
  useEffect(() => {
    if (!active || !hasEvidence || busy || chatBusy || unsaved || attempts.current.get(start) === context) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void weeklyContextSignature(context).then(fingerprint => {
        if (cancelled || pending.current) return;
        attempts.current.set(start, context);
        if (fingerprint !== savedFingerprint) beginReview.current(start, context, source, fingerprint);
      }).catch(() => { if (!cancelled) setError('无法读取复盘缓存，请重试。'); });
    }, 750);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [active, hasEvidence, busy, chatBusy, unsaved, start, context, source, savedFingerprint, retry]);
  useEffect(() => {
    if (active) setSelected(undefined);
  }, [active]);
  const navigate = (date: string) => {
    attempts.current.delete(date);
    setSelected(date);
    setError('');
  };
  const download = () => {
    const appendix = model.completedItems.length ? [
      { type: 'heading' as const, text: '全部已完成事项' },
      ...model.completedItems.map(item => ({ type: 'bullet' as const, text: `${item.date} · ${item.title}` })),
    ] : [];
    const bytes = Uint8Array.from(createWeeklyDocx(range, [...blocks, ...appendix]));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `本周复盘-${start}.docx`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };
  return <section className="assistant-day weekly-review" aria-label="每周整理" hidden={!active}>
    <div className="weekly-workspace">
    <header className="assistant-day-heading">
      <h2>每周整理</h2>
      <div className="assistant-day-actions">
        <button type="button" disabled={busy} onClick={() => navigate(shiftReviewDate(start, -7))}>上一周</button>
        <button type="button" disabled={busy || start >= current} onClick={() => navigate(current)}>本周</button>
        <button type="button" disabled={busy || start >= current} onClick={() => navigate(shiftReviewDate(start, 7))}>下一周</button>
        <button type="button" onClick={() => questionField.current?.focus()}>和 AI 对话</button>
      </div>
    </header>
      <article className="weekly-paper" aria-label="本周复盘">
        <div className="assistant-day-subhead">
          <div><h3>本周复盘</h3><p>{range}</p></div>
          <div className="assistant-day-actions">
            {busy ? <span role="status">正在整理…</span> : record && <span>{record.modelLabel}{unsaved ? ' · 待保存' : ' · 已保存'}</span>}
            <button type="button" className="weekly-download" onClick={download} disabled={!blocks.length}>导出 Word</button>
          </div>
        </div>
        {record ? <div className="weekly-report"><WeeklyDocumentBody blocks={blocks} /></div> :
          <p>{hasEvidence ? '正在准备复盘。' : '有任务或日程记录后会自动生成复盘。'}</p>}
        {error && <p role="alert">{error}</p>}
        {error && !unsaved && <button type="button" disabled={busy || chatBusy || !hasEvidence} onClick={() => {
          attempts.current.delete(start);
          setError('');
          setRetry(value => value + 1);
        }}>重试整理</button>}
        {model.completedItems.length > 0 && <details className="weekly-completions">
          <summary>全部已完成事项（{model.completedItems.length} 项）</summary>
          <ul>{model.completedItems.map((item, index) => <li key={index}>{item.date} · {item.kind} · {item.title}</li>)}</ul>
        </details>}
        {unsaved && !busy && <button type="button" onClick={() => void run(() => saveReport(start, unsaved))}>重试保存</button>}
      </article>
      <WeeklyConversation week={start} context={context} report={blocks.map(item => item.text).join('\n')}
        reviewBusy={busy} inputRef={questionField} onBusyChange={setChatBusy} />
    </div>
  </section>;
}
