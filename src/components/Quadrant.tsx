import type { BoardDateTarget } from '../boardPlacement';
import type { EventToQuadrant } from './BoardEventHandle';
import { useState } from 'react';
import { quadrantNames, type AppSettings, type QuadrantType, type Task } from '../types';
import { quadrantMeta } from '../redesign/QuickQuadrantPicker';
import { TaskItem } from './TaskItem';

interface Props {
  onPlace?: (id: string, target: BoardDateTarget) => void;
  onPlaceEvent?: EventToQuadrant;
  sources?: ReadonlyMap<string,string>;
  scheduleByTask?: ReadonlyMap<string, string>;
  quadrant: QuadrantType;
  tasks: Task[];
  focusId: string | null;
  fontSize: AppSettings['fontSize'];
  isFocused?: boolean;
  hiddenByFocus?: boolean;
  onToggleFocus?: () => void;
  onAdd: (quadrant: QuadrantType, afterId?: string) => void;
  onChange: (id: string, patch: Partial<Pick<Task, 'text' | 'completed' | 'subtasks'>>, commit?: boolean) => void;
  onDelete: (id: string) => void;
  onMove: (id: string, quadrant: QuadrantType) => void;
  onFocusTask?: (id: string) => void;
}

export function Quadrant({ quadrant, sources, scheduleByTask, onPlace, onPlaceEvent, tasks, focusId, fontSize, isFocused, hiddenByFocus, onToggleFocus, onAdd, onChange, onDelete, onMove, onFocusTask }: Props) {
  const [dragOver, setDragOver] = useState(false);
  const pendingCount = tasks.filter(t => !t.completed).length;
  const countLabel = pendingCount === tasks.length ? `${tasks.length}` : `${pendingCount}/${tasks.length}`;
  return <section data-quadrant={quadrant}
    data-quadrant-label={quadrantNames[quadrant]}
    className={`quadrant quadrant-${quadrant}${dragOver ? ' drag-over' : ''}${isFocused ? ' is-focused-quadrant' : ''}${hiddenByFocus ? ' is-hidden-by-focus' : ''}`}
    onClick={(event) => { if (event.target === event.currentTarget) onAdd(quadrant); }}
    onDragOver={(event) => { if ((event.dataTransfer.types.includes('text/task-id') || event.dataTransfer.types.includes('application/x-focus-matrix-plan'))) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setDragOver(true); } }}
    onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragOver(false); }}
    onDrop={(event) => { event.preventDefault(); setDragOver(false); const id = event.dataTransfer.getData('text/task-id'); if (id) onMove(id, quadrant); else { const scheduled = event.dataTransfer.getData('application/x-focus-matrix-plan'); if (scheduled) onPlaceEvent?.(scheduled, quadrant); } }}>
    <div className="quadrant-heading" onDoubleClick={(event) => {
      if ((event.target as HTMLElement).closest('button')) return;
      onToggleFocus?.();
    }}>
      <div className="quadrant-title-group">
        <span className="quadrant-dot" aria-hidden="true" />
        <h2>{quadrantNames[quadrant]}</h2>
        <span className="quadrant-count" title={quadrantMeta[quadrant].hint} aria-label={`${tasks.length} 项`}>
          <em className="quadrant-tag" aria-hidden="true">{quadrantMeta[quadrant].tag}</em>
          <span>{countLabel}</span>
        </span>
      </div>
      <div className="quadrant-heading-actions">
        <button className="add-task" type="button" onClick={() => onAdd(quadrant)}>
          <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
          <span>添加任务</span>
        </button>
        {onToggleFocus && <button type="button" className="quadrant-focus-button" aria-pressed={Boolean(isFocused)}
          aria-label={isFocused ? '恢复四宫格' : `专注查看${quadrantNames[quadrant]}`}
          title={isFocused ? '恢复四宫格 (Esc)' : '专注展开此象限（双击标题也可切换）'}
          onClick={onToggleFocus}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {isFocused ? <path d="M6 2.5v3.5H2.5M10 13.5V10h3.5M13.5 6H10V2.5M2.5 10H6v3.5" />
              : <path d="M10 2.5h3.5V6M6 13.5H2.5V10M2.5 6V2.5H6M13.5 10v3.5H10" />}
          </svg>
        </button>}
      </div>
    </div>
    <div className="task-list">{tasks.map((task) => <TaskItem key={task.id} task={task} onPlace={onPlace} source={sources?.get(task.id)}
      scheduleLabel={scheduleByTask?.get(task.id)} focus={focusId === task.id} fontSize={fontSize} onChange={onChange} onDelete={onDelete} onEnter={onAdd} onMove={onMove} onFocusTask={onFocusTask} />)}</div>
    {tasks.length === 0 && <div className="empty-hint" onClick={() => onAdd(quadrant)}>点击这里，记下第一件事</div>}
  </section>;
}
