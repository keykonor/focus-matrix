import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { parseCapture } from '../captureModel';
import { expandScheduleLinks } from '../scheduleLinks';
import { startVoiceAudio, type VoiceAudioCapture } from '../chatVoiceAudio';
import { invoke } from '@tauri-apps/api/core';
import { chatEntryFingerprint, chatPeriodForHour, chatTimeLabel, confirmChatEntry, planChatLayouts, type ChatEntry, type ChatLayout, type ChatLayouts, type ChatPreview } from '../chatImport';
import { buildChatExtractionInput, normalizeScreenshotText, previewChatEvents, previewCloudEvents, previewVisionEvents, screenshotSources } from '../chatExtraction';
import { localDateKey } from '../calendarModel';
import { EMPTY_AGENDA, type AgendaData } from '../agenda';
import { findImportConflicts, type ImportConflictRow } from '../importConflicts';
import { memoPeriods, quadrants, quadrantNames, type QuadrantType, type DailyMemos, type MemoPeriod } from '../types';
import type { DailyMemoSchedules } from '../memoSchedule';
import { encodeChatImages, validateChatImages } from '../chatImportImages';
import { isScheduleDocument, readScheduleDocument, scheduleDocumentAccept, unpackScheduleDrop, validateScheduleDocuments } from '../scheduleDocuments';
import { mergeSchedulePreviews, scheduleBatches, scheduleTextLimit } from '../scheduleText';
import './chatImport.css';
import type { CaptureSeed } from './CapturePanel';

interface Props {
  today: string;
  seed?: CaptureSeed;
  memos: DailyMemos;
  schedules?: DailyMemoSchedules;
  agenda?: AgendaData;
  existingFingerprints?: ReadonlySet<string>;
  suspended?: boolean;
  onImport: (entries: ChatEntry[], modes: ChatLayouts) => Promise<number>;
  onUndo?: () => Promise<number>;
}

type NativeDrop = { id?: string; text?: string };
type PreviewRow = ChatPreview & { id: number; quadrant?: QuadrantType; includeAgenda?: boolean; timeMode: ChatLayout; clockInput?: string; selected: boolean; suggestedDate?: boolean; suggestedPeriod?: boolean };
type Extraction = { requestId: string; controller: AbortController; native: boolean };
type CloudChatModel = { id: string; label: string; provider: string; available: boolean; vision?: boolean; reason?: string };
type VoiceProvider = 'deepseek' | 'windows';
type VoiceRecording = {
  requestId: string;
  provider: VoiceProvider;
  controller: AbortController;
  capture?: VoiceAudioCapture;
  timer?: number;
  finishing?: boolean;
};
const periodLabels: Record<MemoPeriod, string> = { morning: '早上', afternoon: '下午', evening: '晚上' };
const layoutLabels: Record<ChatLayout, string> = { periods: '早上／下午／晚上', hourly: '24 小时' };

function abortExtraction(extraction: Extraction) {
  extraction.controller.abort();
  return extraction.native
    ? invoke('cancel_chat_extraction', { requestId: extraction.requestId }).catch(() => undefined)
    : Promise.resolve();
}

function discardVoice(voice: VoiceRecording) {
  window.clearTimeout(voice.timer);
  voice.controller.abort();
  if (voice.provider === 'deepseek') {
    voice.capture?.cancel();
    return invoke('cancel_deepseek_voice', { requestId: voice.requestId }).catch(() => {});
  }
  return invoke('stop_chat_voice', { requestId: voice.requestId, discard: true }).catch(() => {});
}

function Screenshot({ file, index }: { file: File; index: number }) {
  const [url, setUrl] = useState('');
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url ? <button type="button" className="chat-screenshot" aria-expanded={expanded}
    aria-label={(expanded ? '缩小截图 ' : '放大截图 ') + (index + 1)} onClick={() => setExpanded(value => !value)}>
    <img src={url} alt={'聊天截图 ' + (index + 1)} />
  </button> : null;
}

function ConflictList({ title, rows, confirmed = false }: { title: string; rows: ImportConflictRow[]; confirmed?: boolean }) {
  if (!rows.length) return null;
  return <section className="chat-schedule-conflicts" aria-label={title} data-confirmed={confirmed}>
    <strong>{title}</strong>
    <ul className="chat-conflict-list">
      {rows.map((row, index) => <li key={index}>
        <time dateTime={row.date}>{row.date}</time>
        <span className="chat-conflict-time">{row.time}</span>
        <div className="chat-conflict-text">{row.text}{row.source !== 'calendar' && <small>{row.source === 'batch' ? '本批待导入' : '备忘录'}</small>}</div>
      </li>)}
    </ul>
  </section>;
}

export function ChatImportPanel({ today, seed, memos, schedules, agenda = EMPTY_AGENDA, existingFingerprints, suspended, onImport, onUndo }: Props) {
  const [text, setText] = useState(seed?.text ?? '');
  const [selectedReference, setSelectedReference] = useState(seed?.referenceDate);
  const reference = selectedReference ?? today;
  const [sourceSnapshot, setSourceSnapshot] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [linkNotice, setLinkNotice] = useState(false);
  const linkNoticeTimer = useRef<number | undefined>(undefined);
  const [downloadingModel, setDownloadingModel] = useState(false);
  const [catalog, setCatalog] = useState<CloudChatModel[]>();
  const [selectedModel, setSelectedModel] = useState<string>();
  const [modelError, setModelError] = useState('');
  const [preview, setPreview] = useState<PreviewRow[]>([]);
  const [layoutChoices, setLayoutChoices] = useState<ChatLayouts>({});
  const [images, setImages] = useState<File[]>(seed?.files ?? []);
  const [documents, setDocuments] = useState<File[]>([]);
  const [voice, setVoice] = useState<'starting' | 'recording' | 'transcribing'>();
  const [deepSeekVoice, setDeepSeekVoice] = useState<boolean>();
  const [selectedVoice, setSelectedVoice] = useState<VoiceProvider>();
  const voiceProvider = selectedVoice ?? (deepSeekVoice ? 'deepseek' : 'windows');
  const cloudModels = catalog ?? [];
  const recommendedAvailable = cloudModels.some(model => model.provider === 'zhipu' && model.available);
  const model = selectedModel ?? (recommendedAvailable ? 'recommended' : 'local');
  const inputLocked = busy || Boolean(voice);
  const canExtract = catalog !== undefined && !inputLocked && !downloadingModel && Boolean(reference) &&
    (text.trim().length > 0 || images.length > 0 || documents.length > 0);
  const recording = useRef<VoiceRecording | undefined>(undefined);
  const suspendedRef = useRef(suspended);
  suspendedRef.current = suspended;
  const imageQueue = useRef<File[]>(seed?.files ?? []);
  const zone = useRef<HTMLElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const processing = useRef(false);
  const active = useRef<Extraction | undefined>(undefined);
  const cancelWait = useRef<Promise<unknown> | undefined>(undefined);
  const mounted = useRef(false);
  const receiveDrop = useRef<(drop: NativeDrop) => void>(() => {});
  const downloadModel = async () => {
    if (processing.current || downloadingModel) return;
    setDownloadingModel(true);
    setMessage('正在下载本机模型（约 3.3 GB），请保持 Ollama 和网络连接。');
    try {
      await invoke('install_local_chat_model');
      if (mounted.current) setMessage('模型已就绪，可以提取并预览。');
    } catch (error) {
      if (mounted.current) setMessage(String(error));
    } finally {
      if (mounted.current) setDownloadingModel(false);
    }
  };
  const updateImages = (files: File[]) => {
    imageQueue.current = files;
    setImages(files);
  };

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(linkNoticeTimer.current);
      if (active.current) void abortExtraction(active.current);
      const current = recording.current;
      if (current) {
        recording.current = undefined;
        void discardVoice(current);
      }
    };
  }, []);

  useEffect(() => {
    let current = true;
    void invoke<{ models: CloudChatModel[] }>('get_cloud_chat_models').then(
      result => { if (current) setCatalog(result?.models ?? []); },
      error => { if (current) { setCatalog([]); setModelError(String(error)); } }
    );
    void invoke<boolean>('deepseek_voice_available').then(
      available => { if (current) setDeepSeekVoice(available === true); },
      () => { if (current) setDeepSeekVoice(false); }
    );
    return () => { current = false; };
  }, []);

  const cancel = async () => {
    const current = active.current;
    if (!current) return;
    active.current = undefined;
    setMessage('提取已取消。');
    const pending = abortExtraction(current);
    cancelWait.current = pending;
    await pending;
    if (cancelWait.current !== pending) return;
    cancelWait.current = undefined;
    processing.current = false;
    if (mounted.current) setBusy(false);
  };

  const extract = async (sourceText = text, transcribed = false) => {
    if (processing.current || downloadingModel) return;
    const now = new Date();
    const systemDate = localDateKey(now);
    const reference = selectedReference ?? systemDate;
    const referenceTime = reference === systemDate ? chatTimeLabel(now.getHours(), now.getMinutes()) : undefined;
    const requestId = crypto.getRandomValues(new Uint32Array(4)).join('-');
    const request: Extraction = { requestId, controller: new AbortController(), native: false };
    active.current = request;
    const current = () => mounted.current && active.current === request;
    processing.current = true;
    setBusy(true);
    setSourceSnapshot('');
    setPreview([]);
    setLayoutChoices({});
    window.clearTimeout(linkNoticeTimer.current);
    setLinkNotice(false);
    const online = navigator.onLine !== false;
    let cloud = model !== 'local' && online;
    let usedLocalFallback = model !== 'local' && !cloud;
    const signal = request.controller.signal;
    const usedModels = new Set<string>();
    const infer = async (text: string, sourceKind: string, useCloud: boolean, imageData?: string[]) => {
      signal.throwIfAborted();
      const input = buildChatExtractionInput(text, reference, imageData, referenceTime);
      request.native = true;
      try {
        const response = await invoke<string>('extract_chat_events', {
          input, requestId, sourceKind, ...(useCloud ? { model } : {}),
        });
        signal.throwIfAborted();
        if (!useCloud) return { output:response, modelLabel:undefined };
        return JSON.parse(response) as { output:string; modelLabel:string };
      } finally { request.native = false; }
    };
    try {
      const { text:source, unreadable } = await expandScheduleLinks(sourceText, signal, online);
      if (!current()) return;
      if (unreadable) {
        setLinkNotice(true);
        linkNoticeTimer.current = window.setTimeout(() => setLinkNotice(false), 1000);
      }
      let rawSource = source;
      const queued = imageQueue.current;
      const sources: { name?: string; text: string }[] = [{ text:source }];
      let characters = source.length;
      for (const file of documents) {
        setMessage('正在读取 ' + file.name + '…');
        try {
          const text = await readScheduleDocument(file, signal);
          if (!current()) return;
          sources.push({ name: file.name, text });
          characters += text.length;
        } catch (cause) {
          throw Error(file.name + ' · ' + (cause instanceof Error ? cause.message : '无法读取文档。'));
        }
        if (characters > scheduleTextLimit) break;
      }
      if (characters > scheduleTextLimit) throw Error('本批正文超过 48,000 字，请分批导入。');
      const updateSnapshot = () => setSourceSnapshot([rawSource, ...sources.slice(1).map(file => `【文档 ${file.name}】\n${file.text}`)]
        .filter(Boolean).join('\n\n'));
      updateSnapshot();
      let chunks = scheduleBatches(sources);
      const collected: ChatPreview[] = [];
      let visionDone = false;
      const vision = cloud && queued.length > 0 && cloudModels.some(row => row.available && row.vision &&
        (model === 'recommended' ? row.provider === 'zhipu' : row.id === model));
      if (vision) {
        setMessage('正在用云端模型识别截图并提取事项…');
        try {
          const imageData = await encodeChatImages(queued, signal);
          const result = await infer(chunks[0]?.text ?? '', 'ocr', true, imageData);
          if (!current()) return;
          const { entries, excerpts } = previewVisionEvents(result.output);
          collected.push(...entries);
          rawSource = [source.trim(), excerpts].filter(Boolean).join('\n\n');
          updateSnapshot();
          chunks = chunks.slice(1);
          if (result.modelLabel) usedModels.add(result.modelLabel);
          visionDone = true;
        } catch {
          if (!current()) return;
          cloud = false;
          usedLocalFallback = true;
        }
      }
      if (queued.length && !visionDone) {
        setMessage('正在本机识别截图…');
        const { readChatScreenshots } = await import('../chatOcr');
        const recognized = await readChatScreenshots(queued, (index, total) => {
          if (current()) setMessage('正在识别截图 ' + index + '/' + total + '…');
        }, signal);
        if (!current()) return;
        rawSource = screenshotSources(source, recognized);
        if (characters + rawSource.length - source.length > scheduleTextLimit) throw Error('本批正文超过 48,000 字，请分批导入。');
        sources[0].text = screenshotSources(source, recognized.map(normalizeScreenshotText));
        chunks = scheduleBatches(sources);
        updateSnapshot();
      }
      let failed = 0;
      let lastError: unknown;
      for (const [index, chunk] of chunks.entries()) {
        setMessage(chunks.length > 1 ? `正在提取第 ${index + 1}/${chunks.length} 段…` :
          cloud ? '正在用云端模型提取关键事项…' : '正在用本地千问提取关键事项…');
        const kind = chunk.text.includes('【截图 ') ? 'ocr' : chunk.document ? 'document' : transcribed ? 'voice' : 'text';
        try {
          let result;
          try { result = await infer(chunk.text, kind, cloud); }
          catch (cause) {
            if (!current() || !cloud) throw cause;
            cloud = false;
            usedLocalFallback = true;
            setMessage('云端模型暂不可用，正在用本地千问提取…');
            result = await infer(chunk.text, kind, false);
          }
          if (!current()) return;
          collected.push(...(cloud ? previewCloudEvents(result.output) : previewChatEvents(result.output, chunk.text, reference, referenceTime)));
          if (result.modelLabel) usedModels.add(result.modelLabel);
        } catch (cause) {
          if (!current()) return;
          failed++;
          lastError = cause;
          collected.push(...previewChatEvents('{"events":[]}', chunk.text, reference, referenceTime));
        }
      }
      const entries = mergeSchedulePreviews(collected);
      if (!entries.length && failed) throw lastError;
      setPreview(entries.map((entry, id) => ({ ...entry, id, selected: true,
        quadrant: seed?.source && !entry.date && entry.hour === undefined && !entry.period ? parseCapture(entry.text, reference)[0]?.quadrant : undefined,
        date: entry.ambiguousDate ? undefined : entry.date ?? reference, period: entry.period ?? (entry.allDay ? undefined : 'afternoon'),
        suggestedDate: !entry.date, suggestedPeriod: !entry.period && !entry.allDay,
        timeMode: entry.hour === undefined ? 'periods' : 'hourly' })));
      setLayoutChoices({});
      setMessage(entries.length ? `已提取 ${entries.length} 条事项，等待确认。` +
        (usedModels.size ? ` 使用 ${[...usedModels].join('、')}。` : '') +
        (usedLocalFallback && !failed ? ' 已转用本地千问。' : '') +
        (failed ? ` 模型暂不可用（${failed} 段），这些段落仅保留可直接识别的结果，请核对原文。` : '') :
        '没有找到可安排的事项。请核对「本批提取原文」。');
    } catch (cause) {
      if (current()) setMessage(typeof cause === 'string' ? cause : cause instanceof Error ? cause.message : '提取失败，请重试。');
    } finally {
      if (active.current === request) {
        active.current = undefined;
        processing.current = false;
        if (mounted.current) setBusy(false);
      }
    }
  };
  const finishVoice = async (discard = false) => {
    const current = recording.current;
    if (!current) return;
    if (current.finishing) {
      if (discard && !current.controller.signal.aborted) {
        void discardVoice(current);
        setMessage('录音已取消。');
      }
      return;
    }
    current.finishing = true;
    window.clearTimeout(current.timer);
    setVoice('transcribing');
    setMessage(discard ? '正在取消录音…' : current.provider === 'deepseek' ? '正在用 DeepSeek 转写语音…' : '正在本机识别语音…');
    let transcript = '';
    try {
      if (discard) {
        await discardVoice(current);
      } else if (current.provider === 'deepseek') {
        if (!current.capture) throw Error('麦克风尚未就绪，请重试。');
        const audio = await current.capture.finish();
        current.controller.signal.throwIfAborted();
        transcript = await invoke<string>('transcribe_deepseek_voice', audio, {
          headers: { 'x-focus-matrix-voice-id': current.requestId },
        });
      } else {
        transcript = await invoke<string>('stop_chat_voice', { requestId: current.requestId, discard: false });
      }
    } catch (cause) {
      if (mounted.current && recording.current === current && !current.controller.signal.aborted) setMessage(String(cause));
      return;
    } finally {
      if (recording.current === current) {
        recording.current = undefined;
        processing.current = false;
        if (mounted.current) setVoice(undefined);
      }
    }
    if (!mounted.current || (!discard && current.controller.signal.aborted)) return;
    if (discard) {
      setMessage('录音已取消。');
      return;
    }
    const next = [text.trim(), transcript.trim()].filter(Boolean).join('\n\n');
    if (next.length > scheduleTextLimit) {
      setMessage('加入语音后正文超过 48,000 字，请缩短现有正文后重试。');
      return;
    }
    setText(next);
    if (suspendedRef.current) setMessage('语音已转写，返回后可提取事项。');
    else void extract(next, true);
  };

  const startVoice = async () => {
    if (processing.current || downloadingModel || !reference || suspended) return;
    const current: VoiceRecording = {
      requestId: crypto.getRandomValues(new Uint32Array(4)).join('-'),
      provider: navigator.onLine === false ? 'windows' : voiceProvider,
      controller: new AbortController(),
    };
    recording.current = current;
    processing.current = true;
    setVoice('starting');
    setMessage('正在启动麦克风…');
    try {
      if (current.provider === 'deepseek') {
        current.capture = await startVoiceAudio(current.controller.signal);
      } else {
        await invoke('start_chat_voice', { requestId: current.requestId });
      }
      if (!mounted.current || recording.current !== current || current.finishing) {
        void discardVoice(current);
        return;
      }
      setVoice('recording');
      setMessage(current.provider === 'deepseek' ?
        '正在录音。结束后将发送到 DeepSeek 转写并提取事项。' : '正在录音。结束后会自动识别并提取事项。');
      current.timer = window.setTimeout(() => { void finishVoice(); }, 120_000);
    } catch (cause) {
      if (!mounted.current || recording.current !== current || current.finishing) return;
      recording.current = undefined;
      processing.current = false;
      setVoice(undefined);
      setMessage(String(cause));
    }
  };

  useEffect(() => {
    if (suspended && recording.current) void finishVoice(true);
  }, [suspended]);

  useEffect(() => {
    if (!voice) return;
    const stopWhenHidden = () => { if (document.hidden) void finishVoice(true); };
    document.addEventListener('visibilitychange', stopWhenHidden);
    return () => document.removeEventListener('visibilitychange', stopWhenHidden);
  }, [voice]);

  const addFiles = (files: File[]) => {
    try {
      const newDocuments = files.filter(isScheduleDocument);
      const nextImages = [...imageQueue.current, ...files.filter(file => !isScheduleDocument(file))];
      const nextDocuments = [...documents, ...newDocuments];
      validateScheduleDocuments(nextDocuments);
      validateChatImages(nextImages);
      updateImages(nextImages);
      setDocuments(nextDocuments);
      setMessage('已添加 ' + nextDocuments.length + ' 份文档、' + nextImages.length + ' 张截图，等待提取。');
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : '无法添加文件。');
    }
  };
  const updateText = (value: string) => {
    if (value.length > scheduleTextLimit) {
      setMessage('每批最多导入 48,000 字，请分批添加。');
      return;
    }
    setText(value);
  };
  const addText = (value: string) => {
    if (processing.current || !value.trim()) return;
    const next = [text.trim(), value.trim()].filter(Boolean).join('\n\n');
    updateText(next);
  };
  const readNativeDrop = async (id: string) => {
    if (processing.current) return;
    processing.current = true;
    setBusy(true);
    try {
      const files = unpackScheduleDrop(await invoke<ArrayBuffer>('take_chat_import_files', { id }));
      if (mounted.current) addFiles(files);
    } catch (cause) {
      if (mounted.current) setMessage(typeof cause === 'string' ? cause : '无法读取拖入的文件。');
    } finally {
      processing.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const initialSeed = useRef(seed);
  const handledSeed = useRef<CaptureSeed | undefined>(undefined);
  useEffect(() => {
    if (!seed || handledSeed.current === seed) return;
    handledSeed.current = seed;
    const first = seed === initialSeed.current;
    void (async () => {
      if (active.current) await cancel();
      if (!mounted.current || handledSeed.current !== seed) return;
      if (!first) {
        setText(current => {
          const next = [current.trim(), seed.text.trim()].filter(Boolean).join('\n\n');
          // Do not truncate either source. The existing extraction limit is shown below.
          return next;
        });
        setPreview([]); setLayoutChoices({}); setSourceSnapshot('');
        setMessage('已合并快速记录内容，请重新提取并核对。');
      }
      if (seed.files?.length) {
        try {
          const batch = first ? seed.files : [...imageQueue.current, ...seed.files];
          validateChatImages(batch); updateImages(batch);
        } catch (error) { if (first) updateImages([]); setMessage(String(error)); }
      }
      if (seed.nativeId) void readNativeDrop(seed.nativeId);
    })();
  }, [seed]);

  receiveDrop.current = ({ id, text: value }) => {
    if (id) void readNativeDrop(id);
    else if (value) addText(value);
  };
  useLayoutEffect(() => {
    const element = zone.current;
    if (!element) return;
    const receive = (event: Event) => receiveDrop.current((event as CustomEvent<NativeDrop>).detail);
    element.addEventListener('focus-matrix:file-drop', receive);
    return () => element.removeEventListener('focus-matrix:file-drop', receive);
  }, []);

  const seen = new Set(existingFingerprints);
  const duplicate = new Set<number>();
  const selected = new Map<number, ChatEntry>();
  let incomplete = 0;
  for (const entry of preview) {
    const confirmed = confirmChatEntry(entry);
    if (!confirmed) {
      if (entry.selected) incomplete++;
      continue;
    }
    confirmed.quadrant = entry.quadrant;
    confirmed.includeAgenda = entry.includeAgenda;
    if (seed?.source) confirmed.sourceText = [seed.source, confirmed.sourceText ?? entry.text].join('\n');
    const key = entry.quadrant && !entry.includeAgenda ? 'task:' + confirmed.description : chatEntryFingerprint(confirmed);
    if (seen.has(key)) duplicate.add(entry.id);
    else if (entry.selected) {
      seen.add(key);
      selected.set(entry.id, confirmed);
    }
  }
  const ready = [...selected.values()];
  const plans = planChatLayouts(ready.filter(entry => !entry.quadrant || entry.includeAgenda), schedules, memos);
  const conflicts = findImportConflicts(agenda, selected, memos, schedules);
  const defaultLayout = (plan: (typeof plans)[string]) => plan.existing ?? plan.suggested;
  const patch = (id: number, changes: Partial<Omit<PreviewRow, 'id'>>) => setPreview(current =>
    current.map(entry => entry.id === id ? { ...entry, ...changes } : entry));
  const notes = preview.flatMap((entry, index) => {
    const notices = [
      duplicate.has(entry.id) && '重复事项，导入时跳过',
      entry.suggestedDate && (entry.ambiguousDate ? '日期待确认' : '日期待确认，暂用参考日期'),
      entry.suggestedPeriod && entry.timeMode === 'periods' && '暂放下午',
      seed?.source && entry.date && entry.date < today && '日期已过，请核对',
    ].filter(Boolean);
    return notices.length ? [{ id: entry.id, text: `第 ${index + 1} 条：${notices.join('。')}` }] : [];
  });

  return <div className="chat-import-workspace">
    <section ref={zone} className="chat-import-zone" aria-label="聊天导入区"
      onDragOver={event => event.preventDefault()}
      onDrop={event => {
        event.preventDefault();
        if (processing.current) return;
        if (event.dataTransfer.files.length) addFiles(Array.from(event.dataTransfer.files));
        else addText(event.dataTransfer.getData('text/plain') || event.dataTransfer.getData('text/uri-list').split(/\r?\n/).filter(line => !line.startsWith('#')).join('\n'));
      }}
      onPaste={event => {
        if (processing.current) return;
        const files = Array.from(event.clipboardData.files);
        if (files.length) { event.preventDefault(); addFiles(files); }
        else if (!(event.target instanceof HTMLTextAreaElement) && !(event.target instanceof HTMLInputElement) &&
          event.clipboardData.getData('text/plain').trim()) {
          event.preventDefault();
          addText(event.clipboardData.getData('text/plain'));
        }
      }}>
      <div className="chat-section-heading"><h3><label htmlFor="chat-source">聊天内容</label></h3></div>
      <textarea id="chat-source" placeholder="粘贴聊天、长文或链接，也可拖入文件。" rows={5} value={text}
        disabled={inputLocked} onChange={event => updateText(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          event.preventDefault();
          if (canExtract && !event.repeat) void extract();
        }} />
      <div className="chat-import-actions">
        <button type="button" className="chat-button" disabled={inputLocked} onClick={() => picker.current?.click()}>添加附件</button>
        <input ref={picker} type="file" hidden multiple accept={`image/png,image/jpeg,image/webp,${scheduleDocumentAccept}`} onChange={event => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          if (files.length) addFiles(files);
        }} />
        <button type="button" className="chat-button chat-voice-action"
          disabled={busy || downloadingModel || catalog === undefined || deepSeekVoice === undefined || !reference || voice === 'starting' || voice === 'transcribing'}
          title={voiceProvider === 'deepseek' ? '录音结束后由 DeepSeek 转写' : '由 Windows 本机听写'}
          onClick={() => { if (voice === 'recording') void finishVoice(); else void startVoice(); }}>
          {voice === 'recording' ? '结束录音并提取' : '语音输入'}
        </button>
        {(voice === 'recording' || (voice === 'transcribing' && recording.current?.provider === 'deepseek' &&
          !recording.current.controller.signal.aborted)) && <button type="button" className="chat-button chat-voice-cancel"
          onClick={() => void finishVoice(true)}>{voice === 'recording' ? '取消录音' : '取消转写'}</button>}
        {cloudModels.length > 0 && <select className="chat-model-select" aria-label="提取模型"
          value={model} disabled={inputLocked} onChange={event => setSelectedModel(event.currentTarget.value)}>
          <option value="recommended" disabled={!recommendedAvailable}>推荐模型 · 智谱</option>
          {cloudModels.map(model => <option key={model.id} value={model.id} disabled={!model.available}>
            {model.label}{model.available ? '' : `（${model.reason ?? '未就绪'}）`}
          </option>)}
          <option value="local">本机千问</option>
        </select>}
        {busy && active.current
          ? <button type="button" className="chat-button chat-extract-action" onClick={() => void cancel()}>取消提取</button>
          : <button type="button" className="chat-button chat-extract-action chat-primary" disabled={!canExtract} onClick={() => void extract()}>
            {model === 'local' ? '提取' : '云端提取'}
          </button>}
      </div>
      <p role="status" className="chat-status" data-busy={busy}>{message}</p>
      {linkNotice && <div role="status" className="save-notice chat-link-notice">无法打开链接</div>}
      {images.length > 0 && <ul className="chat-import-images" aria-label="待提取截图">
        {images.map((file, index) => <li key={index}><Screenshot file={file} index={index} /><span>{file.name}</span>
          <button type="button" aria-label={'移除截图 ' + (index + 1)} disabled={inputLocked}
            onClick={() => updateImages(imageQueue.current.filter((_, position) => position !== index))}>移除</button></li>)}
      </ul>}
      {documents.length > 0 && <ul className="chat-import-images" aria-label="待提取文档">
        {documents.map((file, index) => <li key={index}><span>{file.name}</span>
          <button type="button" aria-label={'移除文档 ' + (index + 1)} disabled={inputLocked}
            onClick={() => setDocuments(current => current.filter((_, position) => position !== index))}>移除</button></li>)}
      </ul>}
    </section>
    <section className="chat-import-preview" aria-labelledby="chat-preview-heading">
      <div className="chat-section-heading">
        <h3 id="chat-preview-heading">导入预览</h3>
        {preview.length > 0 && <span className="chat-count">{preview.length} 条待确认</span>}
      </div>
      {preview.length > 0 && <ul>
        {preview.map((entry, index) => {
          const key = entry.date ?? '';
          const plan = entry.quadrant && !entry.includeAgenda ? undefined : plans[key];
          const timeMode = entry.timeMode;
          const clock = entry.clockInput ?? (entry.hour === undefined ? '' : chatTimeLabel(entry.hour, entry.minute ?? 0));
          const time = timeMode === 'periods' ? (entry.period && periodLabels[entry.period])
            : entry.hour !== undefined && (entry.endTime && !entry.deadline ? `${clock}–${entry.endTime < clock ? '次日 ' : ''}${entry.endTime}` : clock);
          const destination = entry.quadrant ? `四宫格 ${quadrantNames[entry.quadrant]}${entry.includeAgenda ? '与日程' : ''}` : '日程';
          const conflict = conflicts.get(entry.id);
          return <li key={entry.id}>
          <div className="chat-preview-title">
            <input type="checkbox" aria-label={'选择第 ' + (index + 1) + ' 条'} checked={entry.selected && !duplicate.has(entry.id)}
              disabled={duplicate.has(entry.id)} onChange={event => patch(entry.id, { selected: event.target.checked })} />
            <input type="text" aria-label={'第 ' + (index + 1) + ' 条内容'} value={entry.text} maxLength={12000}
              onChange={event => patch(entry.id, { text: event.target.value })} />
          </div>
          <p className="chat-preview-meta">{entry.deadline ? '截止日期 ' : ''}{entry.date || '待补日期'} · {time || (entry.allDay ? '全天，待选时段' : '待补时段')} · {destination}
            {entry.repeat && ` · ${entry.repeat === 'daily' ? '每天' : '每周'}重复`}{entry.hour !== undefined && entry.remindMinutes !== undefined &&
              ` · ${entry.remindMinutes ? `提前 ${entry.remindMinutes} 分钟提醒` : '到点提醒'}`}</p>
          {conflict && <>
            <ConflictList title="时间重叠" rows={conflict.overlaps} confirmed />
            <ConflictList title="同一时段待核对" rows={conflict.needsReview} />
          </>}
          <details className="chat-row-options">
            <summary>编辑</summary>
          <div className="chat-preview-fields">
            <label>保存到 <select value={entry.quadrant ?? 'agenda'} onChange={event => patch(entry.id, { quadrant: quadrants.find(q => q === event.target.value), includeAgenda: false })}>
              <option value="agenda">日程</option>{quadrants.map(q => <option key={q} value={q}>四宫格 · {quadrantNames[q]}</option>)}
            </select></label>
            <label>{entry.deadline ? '截止日期' : '日期'} <input type="date" value={entry.date ?? ''} onChange={event =>
              patch(entry.id, { date: event.target.value || undefined, suggestedDate: false })} /></label>
            {entry.quadrant && <label className="chat-include-agenda"><input type="checkbox" checked={!!entry.includeAgenda} onChange={event => patch(entry.id, {includeAgenda:event.target.checked})} />同时加入日程</label>}
            <div className="chat-time-modes" role="group" aria-label="时段模式">
              <button type="button" className="chat-button" aria-pressed={timeMode === 'periods'}
                onClick={() => patch(entry.id, { timeMode: 'periods' })}>{layoutLabels.periods}</button>
              <button type="button" className="chat-button" aria-pressed={timeMode === 'hourly'}
                onClick={() => patch(entry.id, { timeMode: 'hourly' })}>{layoutLabels.hourly}</button>
            </div>
            <div className="chat-time-fields">
            {timeMode === 'periods' ? <label>时段 <select value={entry.period ?? ''} onChange={event => {
              patch(entry.id, { period: memoPeriods.find(value => value === event.target.value), suggestedPeriod: false });
            }}>
              <option value="">选择时段</option>
              {memoPeriods.map(period => <option key={period} value={period}>{periodLabels[period]}</option>)}
            </select></label> : <label>{entry.deadline ? '截止时间' : '开始时间'}
              <input className="chat-clock-input" type="text" placeholder="HH:mm" maxLength={5} value={clock}
                aria-invalid={Boolean(clock && entry.hour === undefined)}
                onChange={event => {
                  const clockInput = event.target.value;
                  const match = /^(\d|[01]\d|2[0-3]):([0-5]\d)$/.exec(clockInput);
                  const hour = match ? Number(match[1]) : undefined;
                  patch(entry.id, { clockInput, hour, minute: match ? Number(match[2]) : undefined,
                    period: hour === undefined ? entry.period : chatPeriodForHour(hour), suggestedPeriod: hour === undefined && entry.suggestedPeriod });
                }}
                onBlur={() => {
                  if (entry.hour !== undefined && entry.minute !== undefined) {
                    patch(entry.id, { clockInput: chatTimeLabel(entry.hour, entry.minute) });
                  }
                }} />
            </label>}
            {timeMode === 'hourly' && !entry.deadline && <label>结束时间
              <input type="time" value={entry.endTime ?? ''} onChange={event =>
                patch(entry.id, { endTime: event.target.value || undefined })} />
            </label>}
            </div>
          {selected.has(entry.id) && plan?.conflict && <label className="chat-layout-choice">
            当天显示方式 <select value={layoutChoices[key] ?? defaultLayout(plan)} onChange={event => {
              const mode = event.target.value;
              setLayoutChoices(current => {
                const next = { ...current };
                if (mode === 'hourly' || mode === 'periods') next[key] = mode;
                else delete next[key];
                return next;
              });
            }}>
              <option value="periods">{layoutLabels.periods}</option>
              <option value="hourly">{layoutLabels.hourly}</option>
            </select></label>}
          </div>
          <div className="chat-row-actions">
            {entry.sourceText && <details className="chat-source-evidence">
              <summary>原文依据</summary><p>{entry.sourceText}</p>
            </details>}
            <button type="button" className="chat-button chat-quiet" aria-label={'移除第 ' + (index + 1) + ' 条'} onClick={() =>
              setPreview(current => current.filter(item => item.id !== entry.id))}>移除</button>
          </div>
          </details>
        </li>;
        })}
      </ul>}
      {(onUndo || preview.length > 0) && <div className="chat-import-actions chat-preview-actions">
        {onUndo && <button type="button" className="chat-button chat-quiet" disabled={inputLocked} onClick={async () => {
          setBusy(true);
          try {
            const count = await onUndo();
            setMessage('已撤销 ' + count + ' 条记录，编辑过的内容已保留。');
          } catch (error) {
            setMessage(error instanceof Error ? error.message : '撤销保存失败，请重试。');
          } finally { setBusy(false); }
        }}>撤销本批</button>}
        {preview.length > 0 && <button type="button" className="chat-button chat-primary" disabled={inputLocked || incomplete > 0 || ready.length === 0}
          title={incomplete > 0 ? '请补齐所选事项的日期和时间，或取消选择。' : undefined} onClick={async () => {
          const modes = Object.fromEntries(Object.entries(plans).map(([date, plan]) =>
            [date, layoutChoices[date] ?? defaultLayout(plan)]));
          setBusy(true);
          try {
            const count = await onImport(ready, modes);
            setPreview([]);
            setLayoutChoices({});
            setMessage(count ? (ready.some(item => item.quadrant) ? '已写入 ' : '已写入日历 ') + count + ' 条记录。' : '没有新增记录，相同事项已跳过。');
          } catch (error) {
            setMessage(error instanceof Error ? error.message : '导入保存失败，请重试。');
          } finally { setBusy(false); }
        }}>确认导入 {ready.length} 条</button>}
      </div>}
    </section>
    <details className="chat-options">
      <summary>详细介绍</summary>
      <div className="chat-option-fields">
        <label>参考日期 <input type="date" value={reference} disabled={inputLocked} onChange={event => setSelectedReference(event.target.value)} /></label>
        <label>语音转写方式 <select aria-label="语音转写方式" value={voiceProvider} disabled={inputLocked || deepSeekVoice === undefined}
          onChange={event => setSelectedVoice(event.currentTarget.value === 'deepseek' ? 'deepseek' : 'windows')}>
          <option value="deepseek" disabled={!deepSeekVoice}>DeepSeek ASR{deepSeekVoice === false ? '（待配置 API Key）' : ''}</option>
          <option value="windows">Windows 本机听写</option>
        </select></label>
        <p>{voiceProvider === 'deepseek' ? '录音结束后上传到 DeepSeek 转写，按音频时长计费。' : 'Windows 听写在本机转写录音。'} 单次录音最多 120 秒。</p>
        {model !== 'local' && <p>云端提取将本批正文和截图发给所选模型。</p>}
        <p>支持截图、DOCX、文本型 PDF、TXT、MD、CSV。网页链接请独占一行，正文每批最多 48,000 字。</p>
        <p>Enter 提取，Shift+Enter 换行。标准版首次使用本机千问需安装并启动 Ollama，再下载模型。</p>
        {incomplete > 0 && <p>请补齐所选事项的日期和时间，或取消选择。</p>}
        {seed?.source && <p>{seed.source} · 参考日期 {reference}</p>}
        {notes.length > 0 && <ul className="chat-option-notes">{notes.map(note => <li key={note.id}>{note.text}</li>)}</ul>}
        {modelError && <p>{modelError}</p>}
        {sourceSnapshot && <details className="chat-source-evidence">
          <summary>本批提取原文</summary><p>{sourceSnapshot}</p>
        </details>}
        <div className="chat-import-actions">
          <button type="button" className="chat-button" onClick={() => void invoke('open_task_link', { url: 'https://ollama.com/download/windows' }).catch(error => setMessage(String(error)))}>打开 Ollama 下载页</button>
          <button type="button" className="chat-button" disabled={inputLocked || downloadingModel} onClick={() => void downloadModel()}>{downloadingModel ? '模型下载中…' : '下载 Qwen3.5 4B'}</button>
        </div>
      </div>
    </details>
    </div>;
}
