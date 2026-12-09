import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { buildWeeklyContext, buildWeeklyReview, shiftReviewDate, weeklyContextSignature, weeklySourceLimit, weekStart, type WeeklyReviewRecord } from '../weeklyReview';
import { readScheduleDocument, scheduleDocumentAccept, validateScheduleDocuments } from '../scheduleDocuments';
import './assistantDay.css';

type ReviewInput = Omit<Parameters<typeof buildWeeklyReview>[0], 'start'>;

export function WeeklyReview({ active, saved, onSave, today, tasks, archived, agenda }: ReviewInput & {
  active: boolean;
  saved?: Record<string, WeeklyReviewRecord>;
  onSave: (week: string, record: WeeklyReviewRecord) => Promise<void>;
}) {
  const current = weekStart(today);
  const [selected, setSelected] = useState<string>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [pendingReports, setPendingReports] = useState<Record<string, WeeklyReviewRecord>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const attempts = useRef(new Map<string, string>());
  const pending = useRef(false);
  const start = selected ?? current;
  const source = drafts[start] ?? saved?.[start]?.source ?? '';
  const unsaved = pendingReports[start];
  const record = unsaved ?? saved?.[start];
  const { model, context } = useMemo(() => buildWeeklyContext({ today, tasks, archived, agenda, start }, source),
    [today, tasks, archived, agenda, start, source]);
  const hasEvidence = Boolean(source.trim() || model.tasks.length || model.completedItems.length || model.schedule.length || model.nextSchedule.length);
  const changeSource = (text: string) => setDrafts(values => ({ ...values, [start]: text }));
  const run = async (operation: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true); setError('');
    try { await operation(); }
    catch (cause) { setError(typeof cause === 'string' ? cause : cause instanceof Error ? cause.message : '整理失败，请重试。'); }
    finally { pending.current = false; setBusy(false); }
  };
  const importFiles = (files: File[]) => run(async () => {
    validateScheduleDocuments(files);
    const signal = new AbortController().signal;
    const documents = await Promise.all(files.map(file => readScheduleDocument(file, signal)));
    const next = [source.trim(), ...documents].filter(Boolean).join('\n\n');
    if (next.length > weeklySourceLimit) throw Error(`补充清单超过 ${weeklySourceLimit} 字，请精简后导入。`);
    changeSource(next);
  });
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
    if (!active || !hasEvidence || busy || unsaved || attempts.current.get(start) === context) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void weeklyContextSignature(context).then(fingerprint => {
        if (cancelled || pending.current) return;
        attempts.current.set(start, context);
        if (fingerprint !== savedFingerprint) beginReview.current(start, context, source, fingerprint);
      }).catch(() => { if (!cancelled) setError('无法读取复盘缓存，请重试。'); });
    }, 750);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [active, hasEvidence, busy, unsaved, start, context, source, savedFingerprint, retry]);
  useEffect(() => {
    if (active) setSelected(undefined);
  }, [active]);
  const navigate = (date: string) => {
    attempts.current.delete(date);
    setSelected(date);
    setError('');
  };
  return <section className="assistant-day weekly-review" aria-label="每周整理" hidden={!active}>
    <header className="assistant-day-heading">
      <div><h2>每周整理</h2><span>{start} 至 {model.end}</span></div>
      <div className="assistant-day-actions">
        <button type="button" disabled={busy} onClick={() => navigate(shiftReviewDate(start, -7))}>上一周</button>
        <button type="button" disabled={busy || start >= current} onClick={() => navigate(current)}>本周</button>
        <button type="button" disabled={busy || start >= current} onClick={() => navigate(shiftReviewDate(start, 7))}>下一周</button>
      </div>
    </header>
    <div className="assistant-day-columns">
      <section>
        <h3>本周记录</h3>
        <p>已完成 {model.counts.completed} 项 · 待完成 {model.counts.pending} 项
          {model.counts.unknown > 0 && ` · 完成日期待核对 ${model.counts.unknown} 项`}</p>
        <p>本周日程 {model.schedule.length} 项 · 下周已安排 {model.nextSchedule.length} 项</p>
        <label className="weekly-source">补充任务清单
          <textarea value={source} maxLength={weeklySourceLimit} rows={8}
            placeholder="粘贴本周任务，可附优先级、完成情况和下周要跟进的事项。"
            onChange={event => changeSource(event.target.value)} />
        </label>
        <div className="assistant-day-actions">
          <label className="weekly-file">导入文档<input type="file" aria-label="导入每周任务文档" multiple accept={scheduleDocumentAccept} disabled={busy}
            onChange={event => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = '';
              if (files.length) void importFiles(files);
            }} /></label>
          {error && !unsaved && <button type="button" disabled={busy || !hasEvidence} onClick={() => {
            attempts.current.delete(start);
            setError('');
            setRetry(value => value + 1);
          }}>重试整理</button>}
        </div>
        <p className="weekly-model-note">打开后自动整理。根据本机记录生成个性化建议，优先使用已接入的云端模型。</p>
        {error && <p role="alert">{error}</p>}
      </section>
      <section>
        <div className="assistant-day-subhead"><h3>本周复盘</h3>
          {busy ? <span role="status">正在整理…</span> : record && <span>{record.modelLabel}{unsaved ? ' · 待保存' : ' · 已保存'}</span>}
        </div>
        {record ? <div className="weekly-report">{record.report}</div> :
          <p>{hasEvidence ? '正在准备复盘。' : '有任务或日程记录后会自动生成复盘。'}</p>}
        {model.completedItems.length > 0 && <details className="weekly-completions">
          <summary>全部已完成事项（{model.completedItems.length} 项）</summary>
          <ul>{model.completedItems.map((item, index) => <li key={index}>{item.date} · {item.kind} · {item.title}</li>)}</ul>
        </details>}
        {unsaved && !busy && <button type="button" onClick={() => void run(() => saveReport(start, unsaved))}>重试保存</button>}
      </section>
    </div>
  </section>;
}
