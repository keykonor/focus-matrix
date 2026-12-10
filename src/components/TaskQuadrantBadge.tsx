import { quadrantNames, type QuadrantType } from '../types';

export function TaskQuadrantBadge({ quadrant }: { quadrant?: QuadrantType }) {
  return quadrant && <small className="task-quadrant-badge" data-task-quadrant={quadrant}>{quadrantNames[quadrant]}</small>;
}
