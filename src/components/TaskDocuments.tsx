import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { taskDocuments, type TaskDocument } from '../taskDocuments';

export function TaskDocuments({ text, onRemove, busy }: {
  text: string; onRemove?: (index: number) => void; busy?: boolean;
}) {
  const [error, setError] = useState('');
  const open = async (doc: TaskDocument) => {
    setError('');
    try { await invoke('open_task_document', { id: doc.id }); }
    catch (cause) { setError(typeof cause === 'string' ? cause : '无法打开文档，请检查文件及默认应用。'); }
  };
  return <div className="task-documents">
    {taskDocuments(text).map((doc,index) => {
      const ext = doc.name.includes('.') ? doc.name.split('.').pop()?.slice(0, 4).toUpperCase() : 'FILE';
      return <div className="document-row" key={`${doc.id}-${index}`}>
        <span className="document-ext" aria-hidden="true">{ext}</span>
        <button type="button" className="document-open" title={`打开只读副本：${doc.name}`} onClick={() => void open(doc)}>{doc.name}</button>
        {onRemove && <button type="button" className="subtask-delete" disabled={busy} aria-label="移除文档" onClick={() => onRemove(index)}>
          <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>}
      </div>;
    })}
    {error && <span role="alert" className="task-link-error">{error}</span>}
  </div>;
}
