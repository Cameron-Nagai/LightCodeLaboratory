import type { Dimensions, Rect, Viewport, XYPosition } from '@xyflow/react';

const CLEARANCE = 20;
const MIN_ZOOM = 0.05;
const INSET = 16;

function snap(value: number, step: number, method: 'round' | 'floor' | 'ceil' = 'round'): number {
  const scaled = value / step;
  const snapped = (method === 'floor' ? Math.floor(scaled) : method === 'ceil' ? Math.ceil(scaled) : Math.round(scaled)) * step;
  return snapped === 0 ? 0 : snapped;
}

function overlapsWithGap(x: number, y: number, size: Dimensions, rect: Rect, gap = CLEARANCE): boolean {
  return x < rect.x + rect.width + gap
    && x + size.width + gap > rect.x
    && y < rect.y + rect.height + gap
    && y + size.height + gap > rect.y;
}

function verticallyOverlapsWithGap(y: number, height: number, rect: Rect, gap = CLEARANCE): boolean {
  return y < rect.y + rect.height + gap && y + height + gap > rect.y;
}

/** Finds the nearest snapped free card origin to a dropped center point without moving existing hardware. */
export function placeDrop(center: XYPosition, size: Dimensions, occupied: Rect[], step: number): XYPosition {
  const grid = step > 0 ? step : 1;
  const ideal = {
    x: snap(center.x - size.width / 2, grid),
    y: snap(center.y - size.height / 2, grid),
  };
  const clear = (point: XYPosition) => !occupied.some((rect) => overlapsWithGap(point.x, point.y, size, rect));
  if (clear(ideal)) return ideal;

  const horizontallyOverlapping = (x: number, rect: Rect) => x < rect.x + rect.width + CLEARANCE && x + size.width + CLEARANCE > rect.x;
  const byTop = [...occupied].sort((a, b) => a.y - b.y || a.x - b.x || a.height - b.height || a.width - b.width);
  const byBottomDescending = [...occupied].sort((a, b) => (b.y + b.height) - (a.y + a.height) || a.x - b.x || a.height - b.height || a.width - b.width);
  const xCandidates = new Set<number>([ideal.x]);
  for (const rect of byTop) {
    xCandidates.add(snap(rect.x - CLEARANCE - size.width, grid, 'floor'));
    xCandidates.add(snap(rect.x + rect.width + CLEARANCE, grid, 'ceil'));
  }

  let best: (XYPosition & { score: number }) | undefined;
  for (const x of [...xCandidates].sort((a, b) => a - b)) {
    const horizontal = byTop.filter((rect) => horizontallyOverlapping(x, rect));

    let below = ideal.y;
    for (const rect of horizontal) {
      if (verticallyOverlapsWithGap(below, size.height, rect)) below = snap(rect.y + rect.height + CLEARANCE, grid, 'ceil');
    }

    let above = ideal.y;
    const descending = byBottomDescending.filter((rect) => horizontallyOverlapping(x, rect));
    for (const rect of descending) {
      if (verticallyOverlapsWithGap(above, size.height, rect)) above = snap(rect.y - CLEARANCE - size.height, grid, 'floor');
    }

    for (const y of new Set([below, above])) {
      const point = { x, y };
      if (!clear(point)) continue;
      const score = (x - ideal.x) ** 2 + (y - ideal.y) ** 2;
      if (!best || score < best.score) best = { ...point, score };
    }
  }
  return best ? { x: best.x, y: best.y } : ideal;
}

function fitZoom(rect: Rect, pane: Dimensions): number {
  return Math.min(
    rect.width > 0 ? (pane.width - INSET * 2) / rect.width : Number.POSITIVE_INFINITY,
    rect.height > 0 ? (pane.height - INSET * 2) / rect.height : Number.POSITIVE_INFINITY,
  );
}

/** A tap has no drop point to preserve. Center the configured card, or show its
 * header if fitting every socket would shrink it below a finger-sized target. */
export function focusPhoneAddition(rect: Rect, pane: Dimensions, view: Viewport): Viewport {
  const zoom = Math.max(0.4, Math.min(view.zoom, fitZoom(rect, pane)));
  return {
    x: Math.max(INSET, (pane.width - rect.width * zoom) / 2) - rect.x * zoom,
    y: Math.max(INSET, (pane.height - rect.height * zoom) / 2) - rect.y * zoom,
    zoom,
  };
}

/** Pans and, only when necessary, zooms out enough to reveal a flow-space rectangle. */
export function revealDrop(rect: Rect, pane: Dimensions, view: Viewport): Viewport {
  const zoom = Math.min(view.zoom, Math.max(MIN_ZOOM, fitZoom(rect, pane)));
  const axis = (start: number, size: number, offset: number, available: number) => {
    const center = offset + (start + size / 2) * view.zoom;
    const half = size * zoom / 2;
    const min = INSET + half;
    const max = available - INSET - half;
    const desired = min <= max ? Math.max(min, Math.min(max, center)) : available / 2;
    return desired - (start + size / 2) * zoom;
  };
  return {
    x: axis(rect.x, rect.width, view.x, pane.width),
    y: axis(rect.y, rect.height, view.y, pane.height),
    zoom,
  };
}
