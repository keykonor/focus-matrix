import { useEffect, useRef, useState } from 'react';
import { quadrantNames, quadrants, type QuadrantType } from '../types';

export const quadrantMeta: Record<QuadrantType, { tag: string; shortcut: string; hint: string }> = {
  'important-not-urgent': { tag: '深耕', shortcut: 'Alt+1', hint: '长期价值与规划' },
  'important-urgent': { tag: '聚焦', shortcut: 'Alt+2', hint: '今日核心交付' },
  'not-important-not-urgent': { tag: '随记', shortcut: 'Alt+3', hint: '灵感与琐事收纳' },
  'urgent-not-important': { tag: '速办', shortcut: 'Alt+4', hint: '快速响应与协同' },
};

export function QuickQuadrantPicker({ current, onMove }: {
  current: QuadrantType;
  onMove: (target: QuadrantType) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  return <div className="quick-move-wrap" ref={wrapRef}>
    <button type="button" className="quick-move-button" aria-label="移动到其他象限" aria-expanded={open}
      title="移至其他象限（编辑时可按 Alt+1~4）"
      onMouseDown={event => event.preventDefault()}
      onClick={() => setOpen(value => !value)}>
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 5.5h9.5M9.5 2.5l3 3-3 3M13 10.5H3.5M6.5 7.5l-3 3 3 3" />
      </svg>
    </button>
    {open && <div className="quick-move-popover" role="menu" aria-label="选择目标象限">
      {quadrants.filter(q => q !== current).map(q => <button key={q} type="button" role="menuitem"
        className={`quick-move-option q-opt-${q}`}
        onMouseDown={event => event.preventDefault()}
        onClick={() => { setOpen(false); onMove(q); }}>
        <i className="q-opt-dot" aria-hidden="true" />
        <span>{quadrantNames[q]}</span>
        <kbd>{quadrantMeta[q].shortcut}</kbd>
      </button>)}
    </div>}
  </div>;
}
