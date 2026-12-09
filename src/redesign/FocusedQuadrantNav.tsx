import { quadrantNames, quadrants, type QuadrantType, type Task } from '../types';

export function FocusedQuadrantNav({ active, tasks, showCompleted, onSelect, onExit }: {
  active: QuadrantType;
  tasks: Task[];
  showCompleted: boolean;
  onSelect: (quadrant: QuadrantType) => void;
  onExit: () => void;
}) {
  return <nav className="focused-quadrant-nav" aria-label="单象限专注导航">
    <div className="focused-quadrant-tabs">
      {quadrants.map(q => {
        const count = tasks.filter(t => t.quadrant === q && (showCompleted || !t.completed)).length;
        return <button key={q} type="button" className={`focused-q-tab q-opt-${q}`}
          aria-pressed={active === q} onClick={() => onSelect(q)}>
          <i className="q-opt-dot" aria-hidden="true" />
          <span>{quadrantNames[q]}</span>
          <small>{count}</small>
        </button>;
      })}
    </div>
    <button type="button" className="focused-exit-button" onClick={onExit} title="按 Esc 也可返回四宫格">
      <span>返回四宫格</span>
      <kbd>Esc</kbd>
    </button>
  </nav>;
}
