import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { flushSync } from 'react-dom';
import { linkFromSelection } from '../taskLinks';
import { beginImageSave, endImageSave, imageIds, visibleTaskText, withTaskImages } from '../taskImages';
import { TaskImage } from './TaskImage';
import { TaskDocuments } from './TaskDocuments';
import { taskDocuments, withDocuments, type TaskDocument } from '../taskDocuments';
import { dateTargetAt, type BoardDateTarget } from '../boardPlacement';
import { SubtasksEditor } from './SubtasksEditor';
import { newSubtask } from '../subtasks';
import { quadrants, type AppSettings, type QuadrantType, type Task } from '../types';
import { QuickQuadrantPicker } from '../redesign/QuickQuadrantPicker';

interface Props {
  source?: string;
  scheduleLabel?: string;
  onPlace?: (id: string, target: BoardDateTarget) => void;
  task: Task;
  focus: boolean;
  fontSize: AppSettings['fontSize'];
  onChange: (id: string, patch: Partial<Pick<Task, 'text' | 'completed' | 'subtasks'>>, commit?: boolean) => void;
  onDelete: (id: string) => void;
  onEnter: (quadrant: QuadrantType, afterId: string) => void;
  onMove: (id: string, quadrant: QuadrantType) => void;
  onFocusTask?: (id: string) => void;
}

export function TaskItem({ task, source, scheduleLabel, onPlace, focus, fontSize, onChange, onDelete, onEnter, onMove, onFocusTask }: Props) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const taskRef = useRef(task); taskRef.current = task;
  const imagePending = useRef(false);
  const dragStart=useRef<{x:number;y:number}|null>(null);
  const [linkError, setLinkError] = useState(false);
  const [imageError, setImageError] = useState('');
  const [addingImage, setAddingImage] = useState(false);
  const [fileDragOver, setFileDragOver] = useState(false);
  const [subtaskFocus, setSubtaskFocus] = useState<string | null>(null);
  const hoveredQuadrant = useRef<HTMLElement | null>(null);
  const clearDragPreview = (row: HTMLElement | null) => {
    row?.classList.remove('is-dragging');
    hoveredQuadrant.current?.classList.remove('drag-over');
    hoveredQuadrant.current = null;
  };
  const text = visibleTaskText(task.text);
  const ids = imageIds(task.text);
  const updateText = (value: string, images = imageIds(taskRef.current.text), documents = taskDocuments(taskRef.current.text), commit = false) => {
    const next = withDocuments(withTaskImages(value, images), documents);
    taskRef.current = { ...taskRef.current, text: next };
    onChange(task.id, { text: next }, commit);
  };
  const addImages = async (files: File[]) => {
    if (imagePending.current) { setImageError('附件正在保存，请稍候再添加。'); return; }
    imagePending.current = true; beginImageSave(); setAddingImage(true); setImageError('');
    try {
      for (const file of files) {
        const image = file.type.startsWith('image/');
        if (file.size > (image ? 10 : 20) * 1024 * 1024) throw Error('附件超过大小限制（图片 10 MB，文档 20 MB）。');
        const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
        const id = await invoke<string>(image ? 'save_task_image' : 'save_task_document', { bytes, name: file.name });
        const current = taskRef.current.text;
        flushSync(() => image ? updateText(visibleTaskText(current), [...imageIds(current), id]) :
          updateText(visibleTaskText(current), imageIds(current), [...taskDocuments(current), { id, name: file.name }], true));
      }
    } catch (error) { setImageError(typeof error === 'string' ? error : error instanceof Error ? error.message : '附件保存失败，请重试。'); }
    finally { imagePending.current = false; endImageSave(); setAddingImage(false); }
  };
  const pasteDocuments = async (command='paste_task_documents',args:Record<string,unknown>={}) => {
    if (imagePending.current) {setImageError('附件正在保存，请稍候再添加。');return;}
    imagePending.current = true; beginImageSave(); setAddingImage(true); setImageError('');
    try {
      const documents = await invoke<(TaskDocument & {kind?:string})[]>(command,args);
      if (documents.length) { const current=taskRef.current.text;
        flushSync(() => updateText(visibleTaskText(current),[...imageIds(current),...documents.filter(d=>d.kind==='image').map(d=>d.id)],
          [...taskDocuments(current),...documents.filter(d=>d.kind!=='image')],true)); }
    } catch (cause) { setImageError(typeof cause==='string'?cause:'文档粘贴失败，请重试。'); }
    finally { imagePending.current=false;endImageSave();setAddingImage(false); }
  };
  const openLink=(url:string)=>{setLinkError(false);void invoke('open_task_link',{url}).catch(()=>setLinkError(true));};
  const receiveDrop=({id,text}:{id?:string;text?:string})=>{
    if(id)void pasteDocuments('take_dropped_files',{id});
    else if(text) {const current=visibleTaskText(taskRef.current.text);updateText(`${current}${current?'\n':''}${text}`);}
  };
  const nativeImport=useRef(receiveDrop);nativeImport.current=receiveDrop;
  useLayoutEffect(()=>{
    const row=inputRef.current?.closest('.task-item');
    const receive=(event:Event)=>nativeImport.current((event as CustomEvent<{id?:string;text?:string}>).detail);
    row?.addEventListener('focus-matrix:file-drop',receive);
    return()=>row?.removeEventListener('focus-matrix:file-drop',receive);
  },[]);
  useEffect(() => { if (focus) inputRef.current?.focus(); }, [focus]);
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${input.scrollHeight}px`;
  }, [task.text, fontSize]);
  useEffect(() => {
    const input = inputRef.current;
    const row = input?.parentElement;
    if (!input || !row) return;
    let width = input.clientWidth;
    const observer = new ResizeObserver(() => {
      if (input.clientWidth === width) return;
      width = input.clientWidth;
      input.style.height = 'auto';
      input.style.height = `${input.scrollHeight}px`;
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  return <div className={`task-item${task.completed ? ' is-complete' : ''}${fileDragOver ? ' file-drag-over' : ''}`} data-task-id={task.id}>
    <span className="drag-handle" draggable={false} title={onPlace ? '拖到其他象限或右侧日程' : '拖动到其他象限'} aria-label="拖动任务"
      onPointerDown={event=>{dragStart.current={x:event.clientX,y:event.clientY};event.currentTarget.setPointerCapture(event.pointerId);}}
      onPointerMove={event=>{
        const start=dragStart.current;
        if(!start||Math.hypot(event.clientX-start.x,event.clientY-start.y)<6)return;
        const row=event.currentTarget.closest<HTMLElement>('.task-item');
        row?.classList.add('is-dragging');
        const section=document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLElement>('.quadrant');
        const target=section && section.dataset.quadrant!==task.quadrant ? section : null;
        if(hoveredQuadrant.current!==target){
          hoveredQuadrant.current?.classList.remove('drag-over');
          target?.classList.add('drag-over');
          hoveredQuadrant.current=target;
        }
      }}
      onPointerUp={event=>{
        const start=dragStart.current;dragStart.current=null;
        clearDragPreview(event.currentTarget.closest<HTMLElement>('.task-item'));
        if(!start||Math.hypot(event.clientX-start.x,event.clientY-start.y)<6)return;
        const target = document.elementFromPoint(event.clientX,event.clientY);
        const section=target?.closest<HTMLElement>('.quadrant');
        const quadrant=section?.dataset.quadrant as QuadrantType|undefined;
        if (quadrant) { onMove(task.id, quadrant); return; }
        const date = dateTargetAt(target);
        if (date) onPlace?.(task.id, date);
      }} onPointerCancel={event=>{dragStart.current=null;clearDragPreview(event.currentTarget.closest<HTMLElement>('.task-item'));}}
      onDragStart={(event) => { event.dataTransfer.setData('text/task-id', task.id); event.dataTransfer.effectAllowed = 'move'; event.currentTarget.parentElement?.classList.add('is-dragging'); }}
      onDragEnd={(event) => event.currentTarget.parentElement?.classList.remove('is-dragging')}>
      <svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor" aria-hidden="true">
        <circle cx="3" cy="2.5" r="1.1"/><circle cx="7" cy="2.5" r="1.1"/>
        <circle cx="3" cy="7" r="1.1"/><circle cx="7" cy="7" r="1.1"/>
        <circle cx="3" cy="11.5" r="1.1"/><circle cx="7" cy="11.5" r="1.1"/>
      </svg>
    </span>
    <input type="checkbox" checked={task.completed} onChange={(event) => onChange(task.id, { completed: event.target.checked })} aria-label={`完成 ${task.text || '任务'}`} />
    <div className="task-content"
      onDragOver={event => { if (!event.dataTransfer.types.includes('text/task-id') && !event.dataTransfer.types.includes('application/x-focus-matrix-plan')) { event.preventDefault(); setFileDragOver(true); } }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setFileDragOver(false); }}
      onDrop={event => {
        setFileDragOver(false);
        if (event.dataTransfer.types.includes('text/task-id') || event.dataTransfer.types.includes('application/x-focus-matrix-plan')) return;
        event.preventDefault(); event.stopPropagation();
        const files = Array.from(event.dataTransfer.files);
        if (files.length) { void addImages(files); return; }
        const value = event.dataTransfer.getData('text/uri-list').split(/\r?\n/).find(line => /^https?:\/\//i.test(line)) || event.dataTransfer.getData('text/plain');
        if (value) updateText(`${visibleTaskText(taskRef.current.text)}${visibleTaskText(taskRef.current.text) ? '\n' : ''}${value}`);
      }}><textarea ref={inputRef} className="task-text" rows={1} value={text} placeholder="输入任务，回车新增下一项…" aria-label="任务内容"
      onChange={(event) => updateText(event.target.value)}
      onClick={(event) => { const url = linkFromSelection(text, event.currentTarget); if (url) openLink(url); }}
      onPaste={event => { const files = Array.from(event.clipboardData.files);
        if (files.length) { event.preventDefault(); void addImages(files); }
        else if (!event.clipboardData.getData('text/plain') && !event.clipboardData.getData('text/html')) { event.preventDefault(); void pasteDocuments(); }
      }}
      onKeyDown={(event) => {
        if (event.altKey && !event.ctrlKey && !event.metaKey && ['1', '2', '3', '4'].includes(event.key)) {
          const target = quadrants[Number(event.key) - 1];
          if (target && target !== task.quadrant) { event.preventDefault(); onMove(task.id, target); return; }
        }
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (!imagePending.current) onEnter(task.quadrant, task.id); }
        if (event.key === 'Delete' && !task.text && !task.subtasks?.length && !imagePending.current) { event.preventDefault(); onDelete(task.id); }
      }}
      onBlur={event => {
        if (event.relatedTarget instanceof Node && event.currentTarget.closest('.task-item')?.contains(event.relatedTarget)) return;
        if (!taskRef.current.text.trim() && !taskRef.current.subtasks?.length && !imagePending.current) onDelete(task.id);
      }} />
      {scheduleLabel && <span className="task-schedule">{scheduleLabel}</span>}
      {addingImage && <span role="status" className="task-image-message">正在保存附件…</span>}
      {imageError && <span role="alert" className="task-image-message">{imageError}</span>}
      {ids.map((id, index) => <TaskImage key={`${id}-${index}`} id={id} onRemove={() => updateText(visibleTaskText(taskRef.current.text), imageIds(taskRef.current.text).filter((_, i) => i !== index))} />)}
      {linkError && <span className="task-link-error" role="alert">无法打开链接，请检查默认浏览器设置。</span>}
      {source && <details className="assistant-source"><summary>阅读来源</summary>{source}</details>}
      <TaskDocuments text={task.text} busy={addingImage}
        onRemove={index => updateText(text, ids, taskDocuments(task.text).filter((_, i) => i !== index), true)} />
      <SubtasksEditor focusId={subtaskFocus} items={task.subtasks ?? []} onChange={(update, commit) => {
        const subtasks = update(taskRef.current.subtasks ?? []);
        taskRef.current = { ...taskRef.current, subtasks }; onChange(task.id, { subtasks }, commit);
      }} />
    </div>
    <div className="task-row-actions">
      <button type="button" className="subtask-add-icon" aria-label="添加子任务" title="添加子任务" onMouseDown={event => event.preventDefault()} onClick={() => {
        const item = newSubtask(); const subtasks = [...(taskRef.current.subtasks ?? []), item];
        taskRef.current = { ...taskRef.current, subtasks }; onChange(task.id, { subtasks }); setSubtaskFocus(item.id);
      }}>
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
      </button>
      {onFocusTask && !task.completed && <button type="button" className="task-focus-button" aria-label="对此任务开启番茄钟专注" title="开启番茄钟专注"
        onMouseDown={event => event.preventDefault()} onClick={() => onFocusTask(task.id)}>
        <svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.5 3.2v9.6a.6.6 0 0 0 .92.5l7.7-4.8a.6.6 0 0 0 0-1L5.42 2.7a.6.6 0 0 0-.92.5z" /></svg>
      </button>}
      <QuickQuadrantPicker current={task.quadrant} onMove={q => onMove(task.id, q)} />
      <button type="button" className="delete-button" disabled={addingImage} onClick={() => onDelete(task.id)} aria-label="删除任务" title="删除任务">
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
      </button>
    </div>
  </div>;
}
