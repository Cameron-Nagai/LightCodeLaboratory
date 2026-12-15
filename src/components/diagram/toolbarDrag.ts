import type { XYPosition } from '@xyflow/react';

export interface ToolbarDragHandlers {
  move: (point: XYPosition) => void;
  drop: (point: XYPosition) => void;
  cancel: () => void;
}

export function trackToolbarDrag(target: Window, pointerId: number, handlers: ToolbarDragHandlers): () => void {
  const pointFor = (event: Event): XYPosition | undefined => {
    const pointer = event as PointerEvent;
    return pointer.pointerId === pointerId ? { x: pointer.clientX, y: pointer.clientY } : undefined;
  };
  const move = (event: Event) => {
    const point = pointFor(event);
    if (point) handlers.move(point);
  };
  const drop = (event: Event) => {
    const point = pointFor(event);
    if (point) handlers.drop(point);
  };
  const cancel = (event: Event) => {
    if (pointFor(event)) handlers.cancel();
  };
  target.addEventListener('pointermove', move, true);
  target.addEventListener('pointerup', drop, true);
  target.addEventListener('pointercancel', cancel, true);
  return () => {
    target.removeEventListener('pointermove', move, true);
    target.removeEventListener('pointerup', drop, true);
    target.removeEventListener('pointercancel', cancel, true);
  };
}
