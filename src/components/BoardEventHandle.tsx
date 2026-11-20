import { useRef } from 'react';
import { quadrants, type QuadrantType } from '../types';

export type EventToQuadrant = (id: string, quadrant: QuadrantType) => void;

export function BoardEventHandle({ id, onMove }: { id: string; onMove: EventToQuadrant }) {
  const start = useRef<{ x: number; y: number } | undefined>(undefined);
  return <button type="button" className="board-event-handle" title="拖到四宫格" aria-label="拖动日程到四宫格"
    onPointerDown={event => {
      if (event.button !== 0) return;
      start.current = { x: event.clientX, y: event.clientY };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerCancel={() => { start.current = undefined; }}
    onPointerUp={event => {
      const point = start.current;
      start.current = undefined;
      if (!point || Math.hypot(event.clientX - point.x, event.clientY - point.y) < 6) return;
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.quadrant')?.dataset.quadrant;
      const quadrant = quadrants.find(value => value === target);
      if (quadrant) onMove(id, quadrant);
    }}>⋮⋮</button>;
}
