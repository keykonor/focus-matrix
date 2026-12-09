import { useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { buildWeeklyReview, shiftReviewDate, weeklySourceLimit, weekStart, type WeeklyReviewRecord } from '../weeklyReview';
import { readScheduleDocument, scheduleDocumentAccept, validateScheduleDocuments } from '../scheduleDocuments';
import './assistantDay.css';

type ReviewInput = Omit<Parameters<typeof buildWeeklyReview>[0], 'start'>;

export function WeeklyReview({ saved, onSave, ...input }: ReviewInput & {
  saved?: Record<string, WeeklyReviewRecord>;
  onSave: (week: string, record: WeeklyReviewRecord) => Promise<void>;
}) {
  const current = weekStart(input.today);
  const [selected, setSelected] = useState<string>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [pendingReport, setPendingReport] = useState<{ week: string; record: WeeklyReviewRecord }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const start = selected ?? current;
  const source = drafts[start] ?? saved?.[start]?.source ?? '';
  const record = pendingReport?.week === start ? pendingReport.record : saved?.[start];
  const model = buildWeeklyReview({ ...input, start });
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
  const generate = () => run(async () => {
    const { tasks, schedule, nextSchedule, followUp, ...summary } = model;
    const short = <T extends { title: string }>(items: T[], limit: number) =>
      items.slice(0, limit).map(item => ({ ...item, title: item.title.slice(0, 65) }));
    const context = JSON.stringify({ ...summary, 补充任务清单: source.trim(),
      本周任务: short(tasks, 28), 本周日程: short(schedule, 27), 下周日程: short(nextSchedule, 20), 待跟进: followUp.slice(0, 10),
      明细总数: { tasks: tasks.length, schedule: schedule.length, nextSchedule: nextSchedule.length },
    });
    const result = await invoke<Pick<WeeklyReviewRecord, 'report' | 'modelLabel'>>('generate_weekly_review', { week: start, context });
    if (!result?.report?.trim() || typeof result.modelLabel !== 'string') throw Error('模型没有返回可用的复盘，请重试。');
    const next = { source, report: result.report, modelLabel: result.modelLabel };
    setPendingReport({ week: start, record: next });
    await onSave(start, next);
    setPendingReport(undefined);
  });
  const navigate = (date: string) => { setSelected(date); setError(''); };
  return <section className="assistant-day weekly-review" aria-label="每周整理">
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
          <textarea value={source} maxLength={weeklySourceLimit} disabled={busy} rows={8}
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
          <button type="button" className="primary" disabled={busy || !source.trim() && !model.tasks.length &&
            !model.schedule.length && !model.nextSchedule.length} onClick={() => void generate()}>
            {busy ? '处理中…' : source.trim() ? '整理任务清单' : '整理本周记录'}
          </button>
        </div>
        <p className="weekly-model-note">整理会使用已接入的模型，优先云端，云端不可用时使用本机模型。</p>
        {error && <p role="alert">{error}</p>}
      </section>
      <section>
        <div className="assistant-day-subhead"><h3>本周复盘</h3>
          {record && <span>{record.modelLabel}{pendingReport?.week === start ? ' · 待保存' : ' · 已保存'}</span>}
        </div>
        {record ? <div className="weekly-report">{record.report}</div> :
          <p>生成后可查看任务完成、行程侧重点、状态观察、鼓励和下周提醒。</p>}
        {pendingReport?.week === start && !busy && <button type="button" onClick={() => void run(async () => {
          await onSave(start, pendingReport.record);
          setPendingReport(undefined);
        })}>重试保存</button>}
      </section>
    </div>
  </section>;
}
