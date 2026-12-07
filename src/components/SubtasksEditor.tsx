import { useLayoutEffect, useRef, useState, type DragEvent } from 'react';
import { flushSync } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import type { Subtask } from '../types';
import { changeSubtask, newSubtask } from '../subtasks';
import { beginImageSave, endImageSave, imageIds, visibleTaskText, withTaskImages } from '../taskImages';
import { taskDocuments, withDocuments } from '../taskDocuments';
import { appendTaskAttachments, importTaskFiles, type ImportedTaskFile } from '../taskAttachments';
import { SubtaskAttachments } from './SubtaskAttachments';

type NativeDrop = { id?: string; text?: string };
type UpdateItems = (items: Subtask[]) => Subtask[];
const isTaskDrag = (event: DragEvent) => event.dataTransfer.types.some(type =>
  type === 'text/task-id' || type === 'application/x-focus-matrix-plan');

function SubtaskRow({ item, focus, onTextChange, onEnter, onDelete }: {
  item: Subtask; focus: boolean;
  onTextChange: (update: (text: string) => string, commit?: boolean) => void;
  onEnter: () => void; onDelete: () => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const editText = (update: (text: string) => string, commit = false) =>
    onTextChange(current => withDocuments(withTaskImages(update(visibleTaskText(current)), imageIds(current)), taskDocuments(current)), commit);
  const appendText = (value: string) => editText(current => current ? `${current} ${value}` : value, true);

  const importFiles = async (load: () => Promise<ImportedTaskFile[]>) => {
    if (pending.current) { setError('附件正在保存，请稍候再添加。'); return; }
    pending.current = true;
    beginImageSave();
    setBusy(true);
    setError('');
    try {
      const files = await load();
      if (files.length) flushSync(() => onTextChange(current => appendTaskAttachments(current, files), true));
    } catch (cause) {
      setError(typeof cause === 'string' ? cause : cause instanceof Error ? cause.message : '附件保存失败，请重试。');
    } finally {
      pending.current = false;
      endImageSave();
      setBusy(false);
    }
  };
  const addFiles = (files: File[]) => void importFiles(() => importTaskFiles(files));
  const nativeDrop = useRef<(drop: NativeDrop) => void>(() => {});
  nativeDrop.current = ({ id, text }) => {
    if (id) void importFiles(() => invoke<ImportedTaskFile[]>('take_dropped_files', { id }));
    else if (text) appendText(text);
  };
  useLayoutEffect(() => {
    const element = row.current;
    const receive = (event: Event) => nativeDrop.current((event as CustomEvent<NativeDrop>).detail);
    element?.addEventListener('focus-matrix:file-drop', receive);
    return () => element?.removeEventListener('focus-matrix:file-drop', receive);
  }, []);
  useLayoutEffect(() => { if (focus) input.current?.focus(); }, [focus]);
  const text = visibleTaskText(item.text);
  return <div ref={row} className="subtask-row" data-subtask-id={item.id}
    onDragOver={event => { if (!isTaskDrag(event)) event.preventDefault(); }}
    onDrop={event => {
      if (isTaskDrag(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const files = Array.from(event.dataTransfer.files);
      if (files.length) { addFiles(files); return; }
      const link = event.dataTransfer.getData('text/uri-list').split(/\r?\n/).find(line => /^https?:\/\//i.test(line));
      const value = link || event.dataTransfer.getData('text/plain');
      if (value) appendText(value);
    }}>
    <textarea ref={input} rows={1} className="subtask-text" aria-label="子任务内容" placeholder="输入子任务，回车新增下一项…"
      value={text} title={text} onChange={event => {
        const value = event.target.value;
        editText(() => value);
      }}
      onBlur={event => { event.currentTarget.scrollTop = 0; }}
      onPaste={event => {
        const files = Array.from(event.clipboardData.files);
        if (files.length) { event.preventDefault(); addFiles(files); }
        else if (!event.clipboardData.getData('text/plain') && !event.clipboardData.getData('text/html')) {
          event.preventDefault();
          void importFiles(() => invoke<ImportedTaskFile[]>('paste_task_documents'));
        }
      }}
      onKeyDown={event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); onEnter(); }
      }} />
    <SubtaskAttachments text={item.text} busy={busy} error={error} actions={{
      addFiles,
      addLink: appendText,
      removeDocument: index => onTextChange(current => withDocuments(withTaskImages(visibleTaskText(current), imageIds(current)),
        taskDocuments(current).filter((_, position) => position !== index)), true),
      removeImage: index => onTextChange(current => withDocuments(
        withTaskImages(visibleTaskText(current), imageIds(current).filter((_, position) => position !== index)), taskDocuments(current)), true),
    }} />
    <button type="button" className="subtask-delete" aria-label="删除子任务" title="删除子任务" disabled={busy} onClick={onDelete}>×</button>
  </div>;
}

export function SubtasksEditor({ items, focusId, onChange }: {
  items: Subtask[]; focusId: string | null; onChange: (update: UpdateItems, commit: boolean) => void;
}) {
  const [nextFocusId, setNextFocusId] = useState<string | null>(null);
  const add = (afterId?: string, commit = false) => {
    const item = newSubtask();
    onChange(current => {
      const next = [...current];
      const index = afterId ? current.findIndex(child => child.id === afterId) : -1;
      next.splice(index < 0 ? next.length : index + 1, 0, item);
      return next;
    }, commit);
    setNextFocusId(item.id);
  };
  return <div className="subtasks-editor">
    {items.length > 0 && <div className="subtasks-list">
      {items.map(item => <SubtaskRow key={item.id} item={item} focus={focusId === item.id || nextFocusId === item.id}
        onTextChange={(update, commit = false) => onChange(current => {
          const child = current.find(other => other.id === item.id);
          return child ? changeSubtask(current, item.id, { text: update(child.text) }) : current;
        }, commit)}
        onEnter={() => add(item.id, true)} onDelete={() => onChange(current => current.filter(other => other.id !== item.id), true)} />)}
    </div>}
  </div>;
}

export function SubtasksPreview({ items }: { items?: Subtask[] }) {
  if (!items?.length) return null;
  return <ul className="subtasks-preview" aria-label="子任务记录">{items.map(item => <li key={item.id}>
    <span>{visibleTaskText(item.text) || (item.text ? '附件子任务' : '（空白子任务）')}</span>
    <SubtaskAttachments text={item.text} />
  </li>)}</ul>;
}
