import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { parseCapture, readyCapture, type CaptureDraft } from '../captureModel';
import { quadrantNames, quadrants, type QuadrantType, type MemoPeriod } from '../types';
import { useCaptureVoice } from '../useCaptureVoice';
import { ChatImportPanel, type ImportContext } from './ChatImportPanel';
import './capture.css';

export interface CaptureSeed { text: string; referenceDate?: string; source?: string; files?: File[]; nativeId?: string }
interface Props {
  open: boolean; today: string; contextDate?: string;
  onClose: () => void;
  onSave: (drafts: CaptureDraft[]) => Promise<number>;
  onOpenImport: (seed: CaptureSeed) => void;
  importContext: ImportContext;
}
const captureLimit = 12000;
const voiceHoldMs = 480;
export function CapturePanel({ open, today, contextDate, onClose, onSave, onOpenImport, importContext }: Props) {
  const [text, setText] = useState('');
  const [drafts, setDrafts] = useState<CaptureDraft[]>([]);
  const [batch, setBatch] = useState<'split' | 'one'>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [request, setRequest] = useState<{ text: string; transcribed: boolean }>();
  const field = useRef<HTMLTextAreaElement>(null);
  const stopRecording = useRef<HTMLButtonElement>(null);
  const voiceHold = useRef<{ id: number; x: number; y: number; timer: number } | undefined>(undefined);
  const zone = useRef<HTMLElement>(null);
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
    setRequest(undefined);
    setDrafts(value.trim() ? parse(value) : []);
  };
  const voice = useCaptureVoice(open, transcript => {
    const value = [text.trim(), transcript].filter(Boolean).join('\n\n');
    if (value.length > captureLimit) {
      setMessage('加入语音后超过 12,000 字，请缩短正文后重试。');
      return;
    }
    changeText(value);
    setRequest({ text: value, transcribed: true });
  });
  const locked = busy || Boolean(voice.stage);
  const canStartVoice = open && !locked && voice.available !== undefined;
  const clearVoiceHold = useCallback(() => {
    window.clearTimeout(voiceHold.current?.timer);
    voiceHold.current = undefined;
  }, []);
  const startVoice = () => {
    if (!canStartVoice || composing.current || document.hidden) return;
    void voice.start(() => {
      setMessage('');
      setRequest(undefined);
    });
  };
  const holdForVoice = (event: PointerEvent<HTMLTextAreaElement>) => {
    if (!canStartVoice || composing.current || !event.isPrimary || event.button !== 0) return;
    const { right, bottom } = event.currentTarget.getBoundingClientRect();
    if (right - event.clientX < 16 && bottom - event.clientY < 16) return;
    clearVoiceHold();
    voiceHold.current = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      timer: window.setTimeout(() => {
        clearVoiceHold();
        startVoice();
      }, voiceHoldMs),
    };
  };
  const releaseVoiceHold = (event: PointerEvent<HTMLTextAreaElement>) => {
    if (voiceHold.current?.id === event.pointerId) clearVoiceHold();
  };
  useEffect(() => {
    if (!canStartVoice) return;
    window.addEventListener('blur', clearVoiceHold);
    return () => {
      window.removeEventListener('blur', clearVoiceHold);
      clearVoiceHold();
    };
  }, [canStartVoice, clearVoiceHold]);
  useEffect(() => { if (open && !text.trim()) reference.current = { today, contextDate }; }, [open]);
  useEffect(() => {
    if (!open) return;
    if (voice.stage === 'recording') stopRecording.current?.focus();
    else if (!locked) field.current?.focus();
  }, [open, locked, voice.stage]);
  useEffect(() => { if (!open) setRequest(undefined); }, [open]);
  useLayoutEffect(() => {
    const el = zone.current;
    const receive = (event: Event) => {
      if (saving.current || field.current?.disabled) return;
      const { id, text: value } = (event as CustomEvent<{ id?: string; text?: string }>).detail;
      if (id) importRef.current({ text: field.current?.value ?? '', nativeId: id });
      else if (value) changeText([field.current?.value ?? '', value].filter(Boolean).join('\n'));
    };
    el?.addEventListener('focus-matrix:file-drop', receive);
    return () => el?.removeEventListener('focus-matrix:file-drop', receive);
  }, [today, contextDate]);
  const patch = (index: number, update: Partial<CaptureDraft>) => setDrafts(current => current.map((draft, i) => i === index ? { ...draft, ...update, error: undefined } : draft));
  const valid = !request && drafts.length > 0 && drafts.every(readyCapture) && !choose && !long;
  const save = async () => {
    if (saving.current || locked || !valid || composing.current) return;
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
      event.preventDefault(); if (saving.current || locked) return;
      const files = Array.from(event.dataTransfer.files);
      if (files.length) onOpenImport({ text, files });
      else changeText([text, event.dataTransfer.getData('text/plain')].filter(Boolean).join('\n'));
    }} onPaste={event => {
      const files = Array.from(event.clipboardData.files);
      if (files.length) { event.preventDefault(); if (!saving.current && !locked) onOpenImport({ text, files }); }
    }}>
    <div className="capture-heading">
      <label htmlFor="capture-input">文字记录</label>
      {!voice.stage && <span id="capture-voice-hint" title="键盘快捷键 Ctrl+Shift+空格">长按输入框录音</span>}
    </div>
    <div className={`capture-input-box${voice.stage ? ' is-voice' : ''}`}>
      <textarea ref={field} id="capture-input" aria-label="快速记录内容" aria-describedby={voice.stage ? undefined : 'capture-voice-hint'}
        aria-keyshortcuts="Control+Shift+Space" rows={2} maxLength={captureLimit} value={text} disabled={locked}
        placeholder="写下要安排的事情…"
        onChange={event => changeText(event.target.value)}
        onPointerDown={holdForVoice} onPointerUp={releaseVoiceHold} onPointerLeave={releaseVoiceHold} onPointerCancel={releaseVoiceHold}
        onPointerMove={event => {
          const hold = voiceHold.current;
          if (hold?.id === event.pointerId && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > 10) clearVoiceHold();
        }}
        onContextMenu={event => { if (voiceHold.current && event.button !== 2) event.preventDefault(); }}
        onBlur={clearVoiceHold} onDragStart={clearVoiceHold}
        onCompositionStart={() => { clearVoiceHold(); composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composing.current) return;
          if (event.code === 'Space' && event.ctrlKey && event.shiftKey && canStartVoice) {
            event.preventDefault();
            if (!event.repeat) startVoice();
            return;
          }
          if (event.key === 'Escape' && !locked) { event.preventDefault(); onClose(); }
          if (event.key !== 'Enter' || event.shiftKey) return;
          event.preventDefault(); if (!event.repeat) void save();
        }} />
      {voice.stage === 'recording' ? <button ref={stopRecording} type="button" className="capture-stop-recording"
        onClick={voice.finish} onKeyDown={event => {
          if (event.key === 'Escape') { event.preventDefault(); void voice.cancel(); }
        }}><span aria-hidden="true" />录音中 · 点击结束</button> : voice.stage &&
        <div className="capture-voice-pending">{voice.stage === 'starting' ? '正在启动麦克风…' : '正在处理语音…'}</div>}
    </div>
    <div className="capture-input-actions">
      {open && voice.canCancel && <button type="button" className="chat-voice-cancel"
        onClick={() => void voice.cancel()}>{voice.stage === 'recording' ? '取消录音' : '取消转写'}</button>}
      {open && <select aria-label="语音转写方式" value={voice.provider} disabled={locked || voice.available === undefined}
        onChange={event => voice.select(event.target.value === 'deepseek' ? 'deepseek' : 'windows')}>
        <option value="deepseek" disabled={!voice.available}>DeepSeek ASR</option>
        <option value="windows">Windows 本机听写</option>
      </select>}
      <button type="button" className="capture-ai" disabled={locked || !text.trim() || !!request}
        onClick={() => { setMessage(''); setRequest({ text, transcribed: false }); }}>AI提取</button>
    </div>
    {voice.message && <p role="status" className="capture-message capture-voice-status">{voice.message}</p>}
    {!request && choose && <div className="capture-batch-choice" role="group" aria-label="多行文字处理方式"><span>这段文字包含多行，请选择处理方式。</span>
      <button type="button" data-capture-split disabled={locked} onClick={() => { setBatch('split'); setDrafts(parse(text, 'split')); }}>按行预览待办</button>
      <button type="button" disabled={locked} onClick={() => { setBatch('one'); setDrafts(parse(text, 'one')); }}>作为一条记录</button></div>}
    {!request && !choose && !long && <div className="capture-rows" aria-live="polite" inert={locked}>{drafts.map((draft, index) => <div className="capture-row" key={index}>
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
      {draft.target === 'agenda' && !draft.startTime && <small>未指定具体时间，保存后显示在早上／下午／晚上的对应时段。</small>}
      {draft.startTime && draft.endTime && draft.endTime < draft.startTime && <small>次日 {draft.endTime} 结束</small>}
    </div>)}</div>}
    {!request && <footer className="capture-footer"><button type="button" className="capture-save" disabled={locked || !valid} onClick={() => void save()}>{busy ? '保存中…' : `确认保存${drafts.length ? ` ${drafts.length} 条` : ''}`}</button></footer>}
    {open && request && <ChatImportPanel {...importContext} today={today} quick={request} onImport={async (entries, layouts) => {
      const count = await importContext.onImport(entries, layouts);
      changeText('');
      setMessage(count ? `已保存 ${count} 条记录。` : '相同事项已存在，没有新增。');
      return count;
    }} />}
    {!request && <p role="status" className="capture-message">{message || (long ? '长文字可使用 AI提取。' : 'Enter 确认 · Shift+Enter 换行 · Ctrl+K 快速记录')}</p>}
  </section>;
}
