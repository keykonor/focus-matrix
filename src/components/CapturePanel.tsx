import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { parseCapture, readyCapture, type CaptureDraft } from '../captureModel';
import { quadrantNames, quadrants, type QuadrantType, type MemoPeriod } from '../types';
import './capture.css';

export interface CaptureSeed { text: string; files?: File[]; nativeId?: string }
interface Props {
  open: boolean; today: string; contextDate?: string;
  onClose: () => void;
  onSave: (drafts: CaptureDraft[]) => Promise<number>;
  onPreviewChange: (drafts: CaptureDraft[]) => void;
  onOpenImport: (seed: CaptureSeed) => void;
}
export function CapturePanel({ open, today, contextDate, onClose, onSave, onPreviewChange, onOpenImport }: Props) {
  const [text, setText] = useState('');
  const [drafts, setDrafts] = useState<CaptureDraft[]>([]);
  const [batch, setBatch] = useState<'split' | 'one'>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const zone = useRef<HTMLElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const saving = useRef(false);
  const composing = useRef(false);
  const reference = useRef({ today, contextDate });
  const importRef = useRef(onOpenImport);
  importRef.current = onOpenImport;
  const multiline = text.trim().includes('\n');
  const long = text.length > 260;
  const choose = multiline && !batch;
  const parse = (value: string, mode?: 'split' | 'one') => parseCapture(mode === 'one' ? value.replace(/\s*\n\s*/g, ' ') : value, reference.current.today, reference.current.contextDate);
  const changeText = (value: string) => {
    if (!text.trim()) reference.current = { today, contextDate };
    setText(value); setBatch(undefined); setMessage('');
    setDrafts(value.trim() ? parse(value) : []);
  };
  useEffect(() => { onPreviewChange(open && !choose && !long ? drafts : []); }, [open, choose, long, drafts, onPreviewChange]);
  useEffect(() => { if (open && !text.trim()) reference.current = { today, contextDate }; }, [open]);
  useEffect(() => { if (open && !busy) field.current?.focus(); }, [open, busy]);
  useLayoutEffect(() => {
    const el = zone.current;
    const receive = (event: Event) => {
      if (saving.current) return;
      const { id, text: value } = (event as CustomEvent<{ id?: string; text?: string }>).detail;
      if (id) importRef.current({ text: field.current?.value ?? '', nativeId: id });
      else if (value) changeText([field.current?.value ?? '', value].filter(Boolean).join('\n'));
    };
    el?.addEventListener('focus-matrix:file-drop', receive);
    return () => el?.removeEventListener('focus-matrix:file-drop', receive);
  }, [today, contextDate]);
  const patch = (index: number, update: Partial<CaptureDraft>) => setDrafts(current => current.map((draft, i) => i === index ? { ...draft, ...update, error: undefined } : draft));
  const valid = drafts.length > 0 && drafts.every(readyCapture) && !choose && !long;
  const save = async () => {
    if (saving.current || !valid || composing.current) return;
    saving.current = true; setBusy(true); setMessage('正在保存…');
    try {
      const count = await onSave(drafts);
      setText(''); setDrafts([]); setBatch(undefined);
      setMessage(count ? `已保存 ${count} 条记录。` : '相同日程已存在，没有新增。');
    } catch (error) { setMessage(error instanceof Error ? error.message : '保存失败，请重试。'); }
    finally { saving.current = false; setBusy(false); }
  };
  return <section ref={zone} hidden={!open} className="capture-panel" aria-label="快速记录 Capture"
    onDragOver={event => event.preventDefault()} onDrop={event => {
      event.preventDefault(); if (saving.current) return;
      const files = Array.from(event.dataTransfer.files);
      if (files.length) onOpenImport({ text, files });
      else changeText([text, event.dataTransfer.getData('text/plain')].filter(Boolean).join('\n'));
    }} onPaste={event => {
      const files = Array.from(event.clipboardData.files);
      if (files.length) { event.preventDefault(); if (!saving.current) onOpenImport({ text, files }); }
    }}>
    <div className="capture-heading"><div><strong>快速记录</strong><span>输入即预览，确认后保存</span></div>
      <button className="capture-close" type="button" onClick={onClose} disabled={busy}>收起{text.trim() ? '并保留草稿' : ''}</button></div>
    <textarea ref={field} id="capture-input" aria-label="快速记录内容" rows={2} maxLength={12000} value={text} disabled={busy}
      placeholder="例如：明天下午三点到四点讨论方案，或写下一件待办…"
      onChange={event => changeText(event.target.value)}
      onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
      onKeyDown={event => {
        if (event.key === 'Escape' && !composing.current && !busy) { event.preventDefault(); onClose(); }
        if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composing.current) return;
        event.preventDefault(); if (!event.repeat) void save();
      }} />
    {choose && <div className="capture-batch-choice" role="group" aria-label="多行文字处理方式"><span>这段文字包含多行，请选择处理方式。</span>
      <button type="button" data-capture-split onClick={() => { setBatch('split'); setDrafts(parse(text, 'split')); }}>按行预览待办</button>
      <button type="button" onClick={() => { setBatch('one'); setDrafts(parse(text, 'one')); }}>作为一条记录</button>
      <button type="button" onClick={() => onOpenImport({ text })}>整段提取关键事项</button></div>}
    {long && <p className="capture-message">长文请使用“提取关键事项”，保留通知中的多日期、多时间和原文依据。</p>}
    {!choose && !long && <div className="capture-rows" aria-live="polite">{drafts.map((draft, index) => <div className="capture-row" key={index}>
      <input aria-label="事项内容" value={draft.title} disabled={busy} onChange={event => patch(index, { title: event.target.value })} />
      <div className="capture-fields">
        <label>保存到<select aria-label="保存目标" value={draft.target} disabled={busy} onChange={event => patch(index, { target: event.target.value as CaptureDraft['target'], date: draft.date || contextDate || today, suggestedDate: true })}>
          <option value="task">四宫格待办</option><option value="agenda">日期日程</option></select></label>
        {draft.target === 'task' ? <label>象限<select aria-label="待办象限" value={draft.quadrant} disabled={busy} onChange={event => patch(index, { quadrant: event.target.value as QuadrantType })}>
          {quadrants.map(value => <option key={value} value={value}>{quadrantNames[value]}</option>)}</select></label> : <>
          <label>{draft.suggestedDate ? '参考日期' : '日期'}<input aria-label="记录日期" type="date" value={draft.date} disabled={busy} onChange={event => patch(index, { date: event.target.value, suggestedDate: false })} /></label>
          <label>开始<input type="time" aria-label="开始时间" value={draft.startTime} disabled={busy} onChange={event => patch(index, { startTime: event.target.value, ...(!event.target.value && { endTime: '', deadline: false }) })} /></label>
          <label>结束<input type="time" aria-label="结束时间" value={draft.endTime} disabled={busy || !draft.startTime || draft.deadline} onChange={event => patch(index, { endTime: event.target.value })} /></label>
          {!draft.startTime && <label>待安排时段<select value={draft.period} disabled={busy} onChange={event => patch(index, { period: event.target.value as MemoPeriod })}>
            <option value="morning">早上</option><option value="afternoon">下午</option><option value="evening">晚上</option></select></label>}
          <label className="capture-check"><input type="checkbox" checked={draft.deadline} disabled={busy || !draft.startTime} onChange={event => patch(index, { deadline: event.target.checked, endTime: '' })} />截止时间</label>
        </>}
        <button type="button" disabled={busy} onClick={() => setDrafts(current => current.filter((_, i) => i !== index))} aria-label={`移除预览 ${index + 1}`}>移除</button>
      </div>
      {draft.error && <p role="alert">{draft.error}</p>}
      {draft.target === 'agenda' && !draft.startTime && <small>未指定具体时间，保存后放入待安排清单。</small>}
      {draft.startTime && draft.endTime && draft.endTime < draft.startTime && <small>次日 {draft.endTime} 结束</small>}
    </div>)}</div>}
    <footer className="capture-footer"><div><button type="button" disabled={busy} onClick={() => picker.current?.click()}>图片 / 截图</button>
      <button type="button" disabled={busy} onClick={() => onOpenImport({ text })}>提取关键事项</button>
      <input ref={picker} type="file" hidden multiple accept="image/png,image/jpeg,image/webp" onChange={event => {
        const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = '';
        if (files.length) onOpenImport({ text, files });
      }} /></div><button type="button" className="capture-save" disabled={busy || !valid} onClick={() => void save()}>{busy ? '保存中…' : `确认保存${drafts.length ? ` ${drafts.length} 条` : ''}`}</button></footer>
    <p role="status" className="capture-message">{message || 'Enter 确认 · Shift+Enter 换行 · Ctrl+K 快速记录'}</p>
  </section>;
}
