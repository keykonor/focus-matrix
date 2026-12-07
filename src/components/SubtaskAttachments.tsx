import { useId, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { taskAttachmentTypes } from '../taskAttachments';
import { taskDocuments } from '../taskDocuments';
import { imageIds, visibleTaskText } from '../taskImages';
import { findTaskLinks } from '../taskLinks';
import { TaskDocuments } from './TaskDocuments';
import { TaskImage } from './TaskImage';

interface AttachmentActions {
  addFiles: (files: File[]) => void;
  addLink: (url: string) => void;
  removeDocument: (index: number) => void;
  removeImage: (index: number) => void;
}

export function SubtaskAttachments({ text, actions, busy = false, error = '' }: {
  text: string; actions?: AttachmentActions; busy?: boolean; error?: string;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState('');
  const [linkError, setLinkError] = useState('');
  const images = imageIds(text);
  const documents = taskDocuments(text);
  const links = findTaskLinks(visibleTaskText(text));
  const count = images.length + documents.length + links.length;
  const label = count ? `子任务附件，${count} 项` : '添加子任务附件';
  if (!actions && !count) return null;

  return <>
    <button type="button" className="subtask-attachments-button" aria-haspopup="dialog" aria-label={error ? `${label}，${error}` : label}
      title={error || (busy ? '正在保存附件…' : label)} aria-busy={busy} data-error={Boolean(error) || undefined}
      onClick={() => { dialog.current?.showModal(); setOpen(true); }}>
      <span aria-hidden="true">📎</span>{count ? <span aria-hidden="true">{count}</span> : null}
    </button>
    <dialog ref={dialog} className="settings-modal subtask-attachments-dialog" aria-labelledby={titleId}
      onKeyDown={event => event.stopPropagation()}
      onClose={() => { setOpen(false); setLink(''); setLinkError(''); }}>
      {open && <>
        <header className="modal-header">
          <h2 id={titleId}>子任务附件</h2>
          <button type="button" className="subtask-attachments-close" aria-label="关闭子任务附件" autoFocus onClick={() => dialog.current?.close()}>×</button>
        </header>
        {actions && <>
          <button type="button" className="memo-add-file" disabled={busy} onClick={() => picker.current?.click()}>添加文件或图片</button>
          <input ref={picker} type="file" hidden multiple accept={taskAttachmentTypes} onChange={event => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            if (files.length) actions.addFiles(files);
          }} />
          <form className="subtask-link-form" onSubmit={event => {
            event.preventDefault();
            const url = link.trim();
            if (findTaskLinks(url)[0]?.url !== url) { setLinkError('请输入有效的 HTTP 或 HTTPS 链接。'); return; }
            if (!links.some(item => item.url === url)) actions.addLink(url);
            setLink('');
            setLinkError('');
          }}>
            <input type="url" aria-label="子任务链接" placeholder="https://…" value={link} required
              onChange={event => setLink(event.target.value)} />
            <button type="submit" className="memo-add-file">添加链接</button>
          </form>
        </>}
        {busy && <span role="status" className="task-image-message">正在保存附件…</span>}
        {error && <span role="alert" className="task-link-error">{error}</span>}
        {linkError && <span role="alert" className="task-link-error">{linkError}</span>}
        {documents.length > 0 && <TaskDocuments text={text} busy={busy} onRemove={actions?.removeDocument} />}
        {images.map((id, index) => <TaskImage key={`${id}-${index}`} id={id}
          onRemove={actions && !busy ? () => actions.removeImage(index) : undefined} />)}
        {links.map(({ url }) => <button type="button" key={url} className="document-open subtask-link-open" title={url}
          onClick={() => {
            setLinkError('');
            void invoke('open_task_link', { url }).catch(() => setLinkError('无法打开链接，请检查默认浏览器设置。'));
          }}>{url}</button>)}
      </>}
    </dialog>
  </>;
}
