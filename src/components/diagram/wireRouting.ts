import { Position } from '@xyflow/react';
import { createContext } from 'react';
import type { Project } from '../../types/models';
import { acDropColumns } from './acRouting';

export type DiagramRouting = NonNullable<Project['diagramRouting']>;
export const DEFAULT_ROUTING: DiagramRouting = 'orthogonal';

export interface RoutingObstacle {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RoutingScene {
  mode: DiagramRouting;
  fastEdit?: boolean;
  obstacles: RoutingObstacle[];
  routes?: Map<string, RoutedCable>;
  register?: (request: CableEndpoints) => () => void;
}

export const RoutingSceneContext = createContext<RoutingScene>({ mode: DEFAULT_ROUTING, obstacles: [] });
export const ROUTING_BLOCKED_MESSAGE = 'Cable routing is blocked. Separate overlapping cards to restore the connection path.';

export interface RouteRequest {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourcePosition?: Position;
  targetPosition?: Position;
  sourceId?: string;
  targetId?: string;
  obstacles: RoutingObstacle[];
  edgeId?: string;
  laneBias?: number;
  /** Shared identifier joining a distro feed or injection with its negative return. */
  injectionPairKey?: string;
  injectionPairRole?: 'positive' | 'negative';
  /** Data/RJ45 cables route after power so they can be separated or marked at crossings. */
  isData?: boolean;
  isDmx?: boolean;
}

export type CableEndpoints = Omit<RouteRequest, 'obstacles'> & { edgeId: string };
type SceneWire = RouteRequest & { edgeId: string };

export interface RoutedCable {
  points: { x: number; y: number }[];
  path: string;
  badge: { x: number; y: number };
  broken?: boolean;
  /** Interior crossings with previously routed cables (small visual breaks). */
  crossings?: { x: number; y: number }[];
}

type Point = { x: number; y: number };
type Axis = 'h' | 'v';
const BADGE_INSET = 32;
const BADGE_WIDTH = 46;
const INPUT_TAIL = 48;

const OUTWARD: Record<Position, Point> = {
  [Position.Top]: { x: 0, y: -1 },
  [Position.Bottom]: { x: 0, y: 1 },
  [Position.Left]: { x: -1, y: 0 },
  [Position.Right]: { x: 1, y: 0 },
};

const fmt = (value: number) => Number(value.toFixed(2));
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
const axisOf = (point: Point) => point.x !== 0 ? 'h' : 'v';
const inflate = (rect: RoutingObstacle, padding: number): RoutingObstacle => ({
  ...rect,
  x: rect.x - padding,
  y: rect.y - padding,
  width: rect.width + padding * 2,
  height: rect.height + padding * 2,
});
const stableLane = (id = '') => {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) | 0;
  return Math.abs(hash) % 5 * 4 - 8;
};

function segmentBlocked(a: Point, b: Point, obstacles: RoutingObstacle[], ignoreId?: string) {
  if (same(a, b)) return false;
  const horizontal = a.y === b.y;
  const vertical = a.x === b.x;
  if (!horizontal && !vertical) return true;
  return obstacles.some((rect) => {
    if (rect.id === ignoreId) return false;
    const left = rect.x;
    const right = rect.x + rect.width;
    const top = rect.y;
    const bottom = rect.y + rect.height;
    if (horizontal) {
      return a.y > top && a.y < bottom && Math.max(Math.min(a.x, b.x), left) < Math.min(Math.max(a.x, b.x), right);
    }
    return a.x > left && a.x < right && Math.max(Math.min(a.y, b.y), top) < Math.min(Math.max(a.y, b.y), bottom);
  });
}

function pointInside(point: Point, obstacles: RoutingObstacle[]) {
  return obstacles.some((rect) => point.x > rect.x && point.x < rect.x + rect.width && point.y > rect.y && point.y < rect.y + rect.height);
}

export function polylineIntersectsObstacles(points: Point[], obstacles: RoutingObstacle[], padding = 0) {
  const expanded = padding === 0 ? obstacles : obstacles.map((obstacle) => inflate(obstacle, padding));
  for (let i = 1; i < points.length; i++) {
    if (segmentBlocked(points[i - 1], points[i], expanded)) return true;
  }
  return false;
}

function simplify(points: Point[]) {
  const result: Point[] = [];
  for (const point of points) {
    if (result.length && same(result[result.length - 1], point)) continue;
    while (result.length >= 2) {
      const a = result[result.length - 2];
      const b = result[result.length - 1];
      if (!((a.x === b.x && b.x === point.x) || (a.y === b.y && b.y === point.y))) break;
      result.pop();
    }
    result.push(point);
  }
  return result;
}

function axes(obstacles: RoutingObstacle[], extra: Point[]) {
  const xs = new Set<number>();
  const ys = new Set<number>();
  for (const point of extra) {
    xs.add(point.x);
    ys.add(point.y);
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const rect of obstacles) {
    xs.add(rect.x);
    xs.add(rect.x + rect.width);
    ys.add(rect.y);
    ys.add(rect.y + rect.height);
    minX = Math.min(minX, rect.x);
    minY = Math.min(minY, rect.y);
    maxX = Math.max(maxX, rect.x + rect.width);
    maxY = Math.max(maxY, rect.y + rect.height);
  }
  for (const point of extra) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  xs.add(minX - 40);
  xs.add(maxX + 40);
  ys.add(minY - 40);
  ys.add(maxY + 40);
  return { xs, ys };
}

interface SearchState {
  key: number;
  x: number;
  y: number;
  axis: Axis;
  cost: number;
  estimate: number;
  parent?: SearchState;
}

class MinHeap {
  private items: SearchState[] = [];

  get size() {
    return this.items.length;
  }

  push(item: SearchState) {
    this.items.push(item);
    for (let index = this.items.length - 1; index > 0;) {
      const parent = Math.floor((index - 1) / 2);
      if (!this.before(this.items[index], this.items[parent])) break;
      [this.items[index], this.items[parent]] = [this.items[parent], this.items[index]];
      index = parent;
    }
  }

  pop() {
    const first = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length) {
      this.items[0] = last;
      for (let index = 0;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < this.items.length && this.before(this.items[left], this.items[smallest])) smallest = left;
        if (right < this.items.length && this.before(this.items[right], this.items[smallest])) smallest = right;
        if (smallest === index) break;
        [this.items[index], this.items[smallest]] = [this.items[smallest], this.items[index]];
        index = smallest;
      }
    }
    return first;
  }

  private before(a: SearchState, b: SearchState) {
    return a.estimate !== b.estimate ? a.estimate < b.estimate : a.cost > b.cost;
  }
}

interface LaneConstraints {
  h: ReservedSegment[];
  v: ReservedSegment[];
  gap: number;
}

// Build blocked intervals only for grid lines visited by this search. Adjacent
// moves on the same line share the scan, including parallel lane clearances.
function blockedIntervals(axis: Axis, coord: number, obstacles: RoutingObstacle[], lanes?: LaneConstraints) {
  const spans: number[] = [];
  const horizontal = axis === 'h';
  for (const rect of obstacles) {
    if (horizontal) {
      if (coord > rect.y && coord < rect.y + rect.height) spans.push(rect.x, rect.x + rect.width);
    } else if (coord > rect.x && coord < rect.x + rect.width) spans.push(rect.y, rect.y + rect.height);
  }
  if (lanes) {
    for (const { a, b } of lanes[axis]) {
      if (Math.abs(coord - (horizontal ? a.y : a.x)) >= lanes.gap) continue;
      const start = horizontal ? a.x : a.y;
      const end = horizontal ? b.x : b.y;
      spans.push(Math.min(start, end), Math.max(start, end));
    }
  }
  return spans;
}

function shortestOrthogonal(start: Point, startAxis: Axis, end: Point, obstacles: RoutingObstacle[], lane: number, axisCoords?: { xs?: number[]; ys?: number[] }, lanes?: LaneConstraints) {
  if (pointInside(start, obstacles) || pointInside(end, obstacles)) return undefined;
  const middle: Point = {
    x: (start.x + end.x) / 2 + (startAxis === 'v' ? lane : 0),
    y: (start.y + end.y) / 2 + (startAxis === 'h' ? lane : 0),
  };
  const base = axes(obstacles, [start, end, middle]);
  for (const x of axisCoords?.xs ?? []) base.xs.add(x);
  for (const y of axisCoords?.ys ?? []) base.ys.add(y);
  const xs = [...base.xs].sort((a, b) => a - b);
  const ys = [...base.ys].sort((a, b) => a - b);
  const rows: number[][] = [];
  const columns: number[][] = [];
  const xIndex = new Map(xs.map((x, index) => [x, index]));
  const yIndex = new Map(ys.map((y, index) => [y, index]));
  const heuristic = (x: number, y: number) => Math.abs(end.x - x) + Math.abs(end.y - y);
  const keyOf = (xi: number, yi: number, axis: Axis) => (yi * xs.length + xi) * 2 + (axis === 'v' ? 1 : 0);
  const initial: SearchState = { ...start, key: keyOf(xIndex.get(start.x)!, yIndex.get(start.y)!, startAxis), axis: startAxis, cost: 0, estimate: heuristic(start.x, start.y) };
  const queue = new MinHeap();
  queue.push(initial);
  const best = new Map([[initial.key, 0]]);
  while (queue.size) {
    const state = queue.pop();
    if (state.cost !== best.get(state.key)) continue;
    if (state.x === end.x && state.y === end.y) {
      const path: Point[] = [];
      for (let current: SearchState | undefined = state; current; current = current.parent) path.push({ x: current.x, y: current.y });
      return simplify(path.reverse());
    }
    const move = (xi: number, yi: number, axis: Axis) => {
      const x = xs[xi];
      const y = ys[yi];
      const cost = state.cost + Math.abs(x - state.x) + Math.abs(y - state.y) + (axis === state.axis ? 0 : 22);
      const key = keyOf(xi, yi, axis);
      if (cost >= (best.get(key) ?? Infinity)) return;
      const spans = axis === 'h'
        ? rows[yi] ??= blockedIntervals(axis, y, obstacles, lanes)
        : columns[xi] ??= blockedIntervals(axis, x, obstacles, lanes);
      const lo = axis === 'h' ? Math.min(state.x, x) : Math.min(state.y, y);
      const hi = axis === 'h' ? Math.max(state.x, x) : Math.max(state.y, y);
      for (let i = 0; i < spans.length; i += 2) {
        if (Math.max(lo, spans[i]) < Math.min(hi, spans[i + 1])) return;
      }
      best.set(key, cost);
      queue.push({ key, x, y, axis, cost, estimate: cost + heuristic(x, y), parent: state });
    };
    const xi = xIndex.get(state.x);
    const yi = yIndex.get(state.y);
    if (xi === undefined || yi === undefined) continue;
    if (xi > 0) move(xi - 1, yi, 'h');
    if (xi + 1 < xs.length) move(xi + 1, yi, 'h');
    if (yi > 0) move(xi, yi - 1, 'v');
    if (yi + 1 < ys.length) move(xi, yi + 1, 'v');
  }
  return undefined;
}

function validEndStubs(source: Point, sourceStub: Point, targetStub: Point, target: Point, request: RouteRequest) {
  return !segmentBlocked(source, sourceStub, request.obstacles, request.sourceId)
    && !segmentBlocked(targetStub, target, request.obstacles, request.targetId);
}

function direct(points: Point[], obstacles: RoutingObstacle[]) {
  const middle = points.slice(1, -1);
  return !polylineIntersectsObstacles(middle, obstacles) ? simplify(points) : undefined;
}

function routeLength(points: Point[]) {
  return points.slice(1).reduce((sum, point, index) => sum + Math.abs(point.x - points[index].x) + Math.abs(point.y - points[index].y), 0);
}

// All cables in a scene normally share the same obstacles. Keep expanded
// rectangles only for this routing pass so a moved card never uses stale bounds.
function createPaddingCache() {
  const cache = new Map<RoutingObstacle[], Map<number, RoutingObstacle[]>>();
  return (obstacles: RoutingObstacle[], padding: number) => {
    let sizes = cache.get(obstacles);
    if (!sizes) {
      sizes = new Map();
      cache.set(obstacles, sizes);
    }
    let expanded = sizes.get(padding);
    if (!expanded) {
      expanded = obstacles.map(rect => inflate(rect, padding));
      sizes.set(padding, expanded);
    }
    return expanded;
  };
}

function orthogonalPoints(request: RouteRequest, padded: ReturnType<typeof createPaddingCache>) {
  const sourceDirection = OUTWARD[request.sourcePosition ?? Position.Bottom];
  const targetDirection = OUTWARD[request.targetPosition ?? Position.Top];
  const lane = stableLane(request.edgeId) + (request.laneBias ?? 0) * 5;
  const source = { x: request.sourceX, y: request.sourceY };
  const target = { x: request.targetX, y: request.targetY };
  const baseStub = Math.max(10, Math.min(36, 26 + lane));
  const stubs = [...new Set([baseStub, 18 + lane / 2, 10, 4, 2, 1].map((value) => Math.max(1, Math.min(40, Math.round(value)))))];
  const lanePadding = ((Math.abs(lane) % 3) + 1) * 1.5;
  const paddings = [...new Set([12 + lanePadding, 7 + lanePadding / 2, 3, 1, 0.5])];
  const directLength = Math.abs(target.x - source.x) + Math.abs(target.y - source.y);
  let best: Point[] | undefined;
  for (const stubLength of stubs) {
    const sourceStub = { x: source.x + sourceDirection.x * stubLength, y: source.y + sourceDirection.y * stubLength };
    const targetStub = { x: target.x + targetDirection.x * stubLength, y: target.y + targetDirection.y * stubLength };
    if (!validEndStubs(source, sourceStub, targetStub, target, request)) continue;
    for (const padding of paddings) {
      const obstacles = padded(request.obstacles, padding);
      const fast = direct([source, sourceStub, targetStub, target], obstacles)
        ?? direct([source, sourceStub, { x: targetStub.x, y: sourceStub.y }, targetStub, target], obstacles)
        ?? direct([source, sourceStub, { x: sourceStub.x, y: targetStub.y }, targetStub, target], obstacles);
      if (fast) return fast;
      const middle = shortestOrthogonal(sourceStub, axisOf(sourceDirection), targetStub, obstacles, lane);
      if (middle) {
        const candidate = simplify([source, ...middle, target]);
        if (!best || routeLength(candidate) < routeLength(best)) best = candidate;
        if (routeLength(candidate) <= Math.max(directLength * 2.5, directLength + 80)) return candidate;
      }
    }
  }
  return best;
}

function clearRadius(points: Point[], index: number, radius: number, obstacles: RoutingObstacle[]) {
  const before = points[index - 1];
  const corner = points[index];
  const after = points[index + 1];
  const dx = Math.sign(corner.x - before.x);
  const dy = Math.sign(corner.y - before.y);
  const nx = Math.sign(after.x - corner.x);
  const ny = Math.sign(after.y - corner.y);
  for (let step = 0; step <= 4; step += 1) {
    const t = step / 4;
    const point = {
      x: (1 - t) * (1 - t) * (corner.x - dx * radius) + 2 * (1 - t) * t * corner.x + t * t * (corner.x + nx * radius),
      y: (1 - t) * (1 - t) * (corner.y - dy * radius) + 2 * (1 - t) * t * corner.y + t * t * (corner.y + ny * radius),
    };
    if (pointInside(point, obstacles)) return false;
  }
  return true;
}

function roundedPath(points: Point[], obstacles: RoutingObstacle[]) {
  let path = `M${fmt(points[0].x)},${fmt(points[0].y)}`;
  for (let index = 1; index < points.length - 1; index += 1) {
    const before = points[index - 1];
    const corner = points[index];
    const after = points[index + 1];
    const incoming = Math.hypot(corner.x - before.x, corner.y - before.y);
    const outgoing = Math.hypot(after.x - corner.x, after.y - corner.y);
    let radius = Math.min(14, incoming / 2, outgoing / 2);
    while (radius > 0.5 && !clearRadius(points, index, radius, obstacles)) radius -= 1;
    if (radius <= 0.5) {
      path += ` L${fmt(corner.x)},${fmt(corner.y)}`;
      continue;
    }
    const start = {
      x: corner.x - Math.sign(corner.x - before.x) * radius,
      y: corner.y - Math.sign(corner.y - before.y) * radius,
    };
    const end = {
      x: corner.x + Math.sign(after.x - corner.x) * radius,
      y: corner.y + Math.sign(after.y - corner.y) * radius,
    };
    path += ` L${fmt(start.x)},${fmt(start.y)} Q${fmt(corner.x)},${fmt(corner.y)} ${fmt(end.x)},${fmt(end.y)}`;
  }
  const last = points[points.length - 1];
  return `${path} L${fmt(last.x)},${fmt(last.y)}`;
}

function rectBlocked(rect: { x: number; y: number; width: number; height: number }, obstacles: RoutingObstacle[]) {
  return obstacles.some((obstacle) => rect.x < obstacle.x + obstacle.width
    && rect.x + rect.width > obstacle.x
    && rect.y < obstacle.y + obstacle.height
    && rect.y + rect.height > obstacle.y);
}

function pointAtDistanceFromEnd(points: Point[], distance: number) {
  let remaining = distance;
  for (let index = points.length - 1; index > 0; index -= 1) {
    const end = points[index];
    const start = points[index - 1];
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    if (remaining <= length) {
      const ratio = remaining / length;
      return { x: end.x - (end.x - start.x) * ratio, y: end.y - (end.y - start.y) * ratio };
    }
    remaining -= length;
  }
  return points[0];
}

function badgePoint(points: Point[], obstacles: RoutingObstacle[]) {
  const total = points.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - points[index].x, point.y - points[index].y), 0);
  for (let distance = BADGE_INSET; distance < total; distance += 8) {
    const point = pointAtDistanceFromEnd(points, distance);
    if (!rectBlocked({ x: point.x - BADGE_WIDTH / 2, y: point.y - 13, width: BADGE_WIDTH, height: 26 }, obstacles)) return point;
  }
  return pointAtDistanceFromEnd(points, Math.min(BADGE_INSET, total / 2));
}

function brokenRoute(request: RouteRequest): RoutedCable {
  const sourceDirection = OUTWARD[request.sourcePosition ?? Position.Bottom];
  const targetDirection = OUTWARD[request.targetPosition ?? Position.Top];
  const source = { x: request.sourceX, y: request.sourceY };
  const target = { x: request.targetX, y: request.targetY };
  const sourceStub = { x: source.x + sourceDirection.x * 8, y: source.y + sourceDirection.y * 8 };
  const targetStub = { x: target.x + targetDirection.x * 8, y: target.y + targetDirection.y * 8 };
  return {
    points: [source, sourceStub, targetStub, target],
    path: `M${fmt(source.x)},${fmt(source.y)} L${fmt(sourceStub.x)},${fmt(sourceStub.y)} M${fmt(targetStub.x)},${fmt(targetStub.y)} L${fmt(target.x)},${fmt(target.y)}`,
    badge: targetStub,
    broken: true,
  };
}

function renderRouted(points: Point[], request: RouteRequest, mode: DiagramRouting, padded: ReturnType<typeof createPaddingCache>): RoutedCable {
  const path = mode === 'rounded'
    ? roundedPath(points, padded(request.obstacles, 4))
    : points.map((point, index) => `${index ? 'L' : 'M'}${fmt(point.x)},${fmt(point.y)}`).join(' ');
  return { points, path, badge: badgePoint(points, request.obstacles) };
}

export function routeCable(request: RouteRequest & { mode: DiagramRouting }): RoutedCable {
  const padded = createPaddingCache();
  const points = orthogonalPoints(request, padded);
  if (!points) return brokenRoute(request);
  return renderRouted(points, request, request.mode, padded);
}

const LANE_GAP = 12;
const FANOUT_STUB = 20;
export const PAIR_GAP = 9;

// The negative return of an injection pair rides 9 units to the right of the positive
// cable's travel direction: perpendicular (dy,-dx) of the outgoing source direction at
// the source socket and of the incoming direction at the target socket.
export function injectionPairOffsets(sourcePosition?: Position, targetPosition?: Position) {
  const source = OUTWARD[sourcePosition ?? Position.Bottom];
  const target = OUTWARD[targetPosition ?? Position.Top];
  return {
    source: { x: source.y * PAIR_GAP, y: -source.x * PAIR_GAP },
    target: { x: -target.y * PAIR_GAP, y: target.x * PAIR_GAP },
  };
}

interface ReservedSegment {
  a: Point;
  b: Point;
  axis: Axis;
  anchor?: Point;
}

function segmentAxis(a: Point, b: Point): Axis | undefined {
  if (a.y === b.y && a.x !== b.x) return 'h';
  if (a.x === b.x && a.y !== b.y) return 'v';
  return undefined;
}

function spansOverlap(a1: number, a2: number, b1: number, b2: number) {
  return Math.max(Math.min(a1, a2), Math.min(b1, b2)) < Math.min(Math.max(a1, a2), Math.max(b1, b2));
}

// Parallel segments sharing a socket anchor (common fan-out stub) cannot be separated,
// so they are exempt; every other overlapping pair needs at least LANE_GAP between lanes.
function laneConflict(a: Point, b: Point, other: ReservedSegment, anchor?: Point) {
  const axis = segmentAxis(a, b);
  if (!axis || axis !== other.axis) return false;
  if (anchor && other.anchor && same(anchor, other.anchor)) return false;
  if (axis === 'h') {
    if (Math.abs(a.y - other.a.y) >= LANE_GAP) return false;
    return spansOverlap(a.x, b.x, other.a.x, other.b.x);
  }
  if (Math.abs(a.x - other.a.x) >= LANE_GAP) return false;
  return spansOverlap(a.y, b.y, other.a.y, other.b.y);
}

// Parallel conflicts can only occur in the same or an adjacent clearance band.
// Keep insertion order separately for candidate tie-breaking and crossing marks.
class ReservedLanes {
  readonly all: ReservedSegment[] = [];
  private bands = { h: new Map<number, ReservedSegment[]>(), v: new Map<number, ReservedSegment[]>() };

  addPath(points: Point[]) {
    for (let index = 0; index < points.length - 1; index += 1) {
      const axis = segmentAxis(points[index], points[index + 1]);
      if (!axis) continue;
      const anchor = index === 0 ? points[0] : index === points.length - 2 ? points[points.length - 1] : undefined;
      this.add({ a: points[index], b: points[index + 1], axis, anchor });
    }
  }

  private add(segment: ReservedSegment) {
    this.all.push(segment);
    const { axis, a } = segment;
    const band = Math.floor((axis === 'h' ? a.y : a.x) / LANE_GAP);
    const lanes = this.bands[axis].get(band);
    if (lanes) lanes.push(segment);
    else this.bands[axis].set(band, [segment]);
  }

  conflicts(a: Point, b: Point, anchor?: Point, priorA?: Point, priorB?: Point) {
    const axis = segmentAxis(a, b);
    if (!axis) return false;
    const band = Math.floor((axis === 'h' ? a.y : a.x) / LANE_GAP);
    for (const key of [band, band - 1, band + 1]) {
      const lanes = this.bands[axis].get(key);
      if (!lanes) continue;
      for (const lane of lanes) {
        if (laneConflict(a, b, lane, anchor) && !(priorA && priorB && laneConflict(priorA, priorB, lane, anchor))) return true;
      }
    }
    return false;
  }
}

// A shifted corner must not pass its fixed neighbor, or the segment doubles back.
function keepsDirection(fixed: Point, original: Point, moved: Point) {
  return Math.sign(moved.x - fixed.x) === Math.sign(original.x - fixed.x)
    && Math.sign(moved.y - fixed.y) === Math.sign(original.y - fixed.y);
}

// Derives the paired negative polyline by shifting every segment along its right
// normal (dy,-dx)*sign*PAIR_GAP; interior vertices are the intersections of the two
// adjacent offset lines. Returns undefined when the offset collapses or reverses a segment.
function offsetPairPath(points: Point[], sign: 1 | -1): Point[] | undefined {
  const count = points.length;
  if (count < 2) return undefined;
  const normals: Point[] = [];
  for (let index = 0; index < count - 1; index += 1) {
    const dx = Math.sign(points[index + 1].x - points[index].x);
    const dy = Math.sign(points[index + 1].y - points[index].y);
    if ((!dx && !dy) || (dx && dy)) return undefined;
    normals.push({ x: dy * PAIR_GAP * sign, y: -dx * PAIR_GAP * sign });
  }
  const result: Point[] = [{ x: points[0].x + normals[0].x, y: points[0].y + normals[0].y }];
  // For orthogonal corners the intersection of the two offset lines is simply the
  // corner pushed by both adjacent normals.
  for (let index = 1; index < count - 1; index += 1) {
    result.push({
      x: points[index].x + normals[index - 1].x + normals[index].x,
      y: points[index].y + normals[index - 1].y + normals[index].y,
    });
  }
  result.push({ x: points[count - 1].x + normals[count - 2].x, y: points[count - 1].y + normals[count - 2].y });
  for (let index = 0; index < count - 1; index += 1) {
    const dx = Math.sign(result[index + 1].x - result[index].x);
    const dy = Math.sign(result[index + 1].y - result[index].y);
    if ((!dx && !dy) || dx !== Math.sign(points[index + 1].x - points[index].x) || dy !== Math.sign(points[index + 1].y - points[index].y)) return undefined;
  }
  return result;
}

// Inclusive bounding-box intersection: counts perpendicular touching/crossing and
// same-lane parallel overlap alike — only strictly separated segments don't meet.
function segmentsCross(a1: Point, a2: Point, b1: Point, b2: Point) {
  return Math.max(Math.min(a1.x, a2.x), Math.min(b1.x, b2.x)) <= Math.min(Math.max(a1.x, a2.x), Math.max(b1.x, b2.x))
    && Math.max(Math.min(a1.y, a2.y), Math.min(b1.y, b2.y)) <= Math.min(Math.max(a1.y, a2.y), Math.max(b1.y, b2.y));
}

function polylinesCross(first: Point[], second: Point[]) {
  for (let a = 0; a < first.length - 1; a += 1) {
    for (let b = 0; b < second.length - 1; b += 1) {
      if (segmentsCross(first[a], first[a + 1], second[b], second[b + 1])) return true;
    }
  }
  return false;
}

// A derived pair member must anchor on its own sockets, keep its shape (no collapsed
// or reversed segments), not cross the base polyline, and stay clear of cards except
// its own at the corresponding stub.
function validPairPath(derived: Point[] | undefined, base: Point[], request: RouteRequest): derived is Point[] {
  if (!derived || derived.length !== base.length) return false;
  if (!same(derived[0], { x: request.sourceX, y: request.sourceY })) return false;
  if (!same(derived[derived.length - 1], { x: request.targetX, y: request.targetY })) return false;
  if (polylinesCross(derived, base)) return false;
  for (let index = 0; index < derived.length - 1; index += 1) {
    const ignore = index === 0 ? request.sourceId : index === derived.length - 2 ? request.targetId : undefined;
    if (segmentBlocked(derived[index], derived[index + 1], request.obstacles, ignore)) return false;
  }
  return true;
}

interface PairCompanion {
  sign: 1 | -1;
  request: RouteRequest;
}

// The companion derived from `moved` must stay anchored/orthogonal/clear. On top of
// that, only conflicts the shift *introduces* relative to the previously derived
// companion count — pinned pre-existing conflicts (e.g. 9-apart tight-pitch stubs)
// must not veto every lane shift.
function companionClear(moved: Point[], original: Point[], index: number, pair: PairCompanion, reserved: ReservedLanes) {
  const derived = offsetPairPath(moved, pair.sign);
  if (!validPairPath(derived, moved, pair.request)) return false;
  // The shifted companion segment itself must land fully clear — a pre-existing
  // conflict there must still be resolved, not accepted.
  if (reserved.conflicts(derived[index], derived[index + 1])) return false;
  const prior = offsetPairPath(original, pair.sign);
  if (!prior || prior.length !== derived.length) return true;
  for (let i = 0; i < derived.length - 1; i += 1) {
    if (i === index || (same(derived[i], prior[i]) && same(derived[i + 1], prior[i + 1]))) continue;
    if (reserved.conflicts(derived[i], derived[i + 1], undefined, prior[i], prior[i + 1])) return false;
  }
  return true;
}

function shiftedLane(points: Point[], index: number, delta: number, request: RouteRequest, reserved: ReservedLanes, pair?: PairCompanion) {
  const axis = segmentAxis(points[index], points[index + 1]);
  if (!axis) return undefined;
  const moved = points.slice();
  if (axis === 'v') {
    moved[index] = { ...moved[index], x: moved[index].x + delta };
    moved[index + 1] = { ...moved[index + 1], x: moved[index + 1].x + delta };
  } else {
    moved[index] = { ...moved[index], y: moved[index].y + delta };
    moved[index + 1] = { ...moved[index + 1], y: moved[index + 1].y + delta };
  }
  if (pointInside(moved[index], request.obstacles) || pointInside(moved[index + 1], request.obstacles)) return undefined;
  const before = moved[index - 1];
  const after = moved[index + 2];
  if (!keepsDirection(before, points[index], moved[index])) return undefined;
  if (!keepsDirection(after, points[index + 1], moved[index + 1])) return undefined;
  // Terminal stubs keep a usable tail; interior neighbors may shrink but not reverse.
  if (index - 1 === 0 && Math.hypot(moved[1].x - moved[0].x, moved[1].y - moved[0].y) < 8) return undefined;
  if (index + 2 === moved.length - 1 && Math.hypot(moved[moved.length - 1].x - moved[moved.length - 2].x, moved[moved.length - 1].y - moved[moved.length - 2].y) < 8) return undefined;
  if (segmentBlocked(before, moved[index], request.obstacles, index === 1 ? request.sourceId : undefined)
    || segmentBlocked(moved[index], moved[index + 1], request.obstacles)
    || segmentBlocked(moved[index + 1], after, request.obstacles, index + 3 === moved.length ? request.targetId : undefined)) return undefined;
  // The shifted segment itself must land fully clear; its stretched neighbors only
  // rule a lane out when they introduce a conflict the pinned original did not have
  // (e.g. negative-cable stubs already sit ~9 units apart and can never satisfy the gap).
  const neighbors: [Point, Point, Point, Point, Point?][] = [
    [points[index - 1], points[index], moved[index - 1], moved[index], index - 1 === 0 ? moved[0] : undefined],
    [points[index + 1], points[index + 2], moved[index + 1], moved[index + 2], index + 2 === moved.length - 1 ? moved[moved.length - 1] : undefined],
  ];
  for (const [originalA, originalB, movedA, movedB, anchor] of neighbors) {
    if (reserved.conflicts(movedA, movedB, anchor, originalA, originalB)) return undefined;
  }
  if (reserved.conflicts(moved[index], moved[index + 1])) return undefined;
  if (pair && !companionClear(moved, points, index, pair, reserved)) return undefined;
  return moved;
}

function laneCandidates(a: Point, b: Point, axis: Axis, request: RouteRequest, reserved: ReservedSegment[], pairOffset = 0) {
  const coord = axis === 'v' ? a.x : a.y;
  const mid = axis === 'v' ? (request.sourceX + request.targetX) / 2 : (request.sourceY + request.targetY) / 2;
  const candidates = new Set<number>();
  for (const other of reserved) {
    if (other.axis !== axis) continue;
    const overlapsSpan = axis === 'h'
      ? spansOverlap(a.x, b.x, other.a.x, other.b.x)
      : spansOverlap(a.y, b.y, other.a.y, other.b.y);
    if (!overlapsSpan) continue;
    const lane = axis === 'v' ? other.a.x : other.a.y;
    candidates.add(lane + LANE_GAP);
    candidates.add(lane - LANE_GAP);
    // Lanes where the pair companion (offset by pairOffset) would also clear this lane.
    if (pairOffset) {
      candidates.add(lane + LANE_GAP - pairOffset);
      candidates.add(lane - LANE_GAP - pairOffset);
    }
  }
  // Nearest clear lane first; on ties prefer the side farther from the endpoint corridor.
  return [...candidates].sort((first, second) =>
    Math.abs(first - coord) - Math.abs(second - coord)
    || Math.abs(second - mid) - Math.abs(first - mid));
}

function spaceRoute(points: Point[], request: RouteRequest, reserved: ReservedLanes, pair?: PairCompanion) {
  let current = points;
  for (let pass = 0; pass < 4; pass += 1) {
    let moved = false;
    for (let index = 1; index <= current.length - 3; index += 1) {
      const axis = segmentAxis(current[index], current[index + 1]);
      if (!axis) continue;
      // Both pair members must stay clear of reserved lanes: a conflict on either
      // the segment or its companion forces a move.
      if (!reserved.conflicts(current[index], current[index + 1])
        && !(pair && companionSegmentConflict(current, index, pair, reserved))) continue;
      const segment = current[index + 1];
      const dx = Math.sign(segment.x - current[index].x);
      const dy = Math.sign(segment.y - current[index].y);
      const pairOffset = pair ? pair.sign * PAIR_GAP * (axis === 'v' ? dy : -dx) : 0;
      const candidates = laneCandidates(current[index], current[index + 1], axis, request, reserved.all, pairOffset);
      if (!candidates.length) continue;
      for (const lane of candidates) {
        const coord = axis === 'v' ? current[index].x : current[index].y;
        const candidate = shiftedLane(current, index, lane - coord, request, reserved, pair);
        if (candidate) {
          current = candidate;
          moved = true;
          break;
        }
      }
    }
    if (!moved) break;
  }
  return current;
}

// The companion segment corresponding to segment `index` conflicts with a reserved lane.
function companionSegmentConflict(points: Point[], index: number, pair: PairCompanion, reserved: ReservedLanes) {
  const a = points[index];
  const b = points[index + 1];
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (!length) return false;
  const n = { x: (b.y - a.y) / length * PAIR_GAP * pair.sign, y: -(b.x - a.x) / length * PAIR_GAP * pair.sign };
  return reserved.conflicts({ x: a.x + n.x, y: a.y + n.y }, { x: b.x + n.x, y: b.y + n.y });
}

// A simple four-point route keeps a shared ~20 unit starting stub by nudging its single
// interior segment, but only when the original bend already sits close to the source.
function commonSourceStub(points: Point[], request: RouteRequest, reserved: ReservedLanes) {
  if (points.length !== 4) return points;
  const stubLength = Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y);
  if (stubLength > 40) return points;
  const direction = OUTWARD[request.sourcePosition ?? Position.Bottom];
  const axis = segmentAxis(points[1], points[2]);
  if (!axis) return points;
  const lane = axis === 'v' ? points[0].x + direction.x * FANOUT_STUB : points[0].y + direction.y * FANOUT_STUB;
  const coord = axis === 'v' ? points[1].x : points[1].y;
  if (lane === coord) return points;
  return shiftedLane(points, 1, lane - coord, request, reserved) ?? points;
}

// A data route conflicts with an earlier cable when a segment runs parallel to it
// inside `gap` — except overlap confined to the first/last ~8 units, which is
// unavoidable socket proximity.
function parallelLaneConflict(points: Point[], reservations: ReservedSegment[], gap = LANE_GAP) {
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index];
    const b = points[index + 1];
    const axis = segmentAxis(a, b);
    if (!axis) continue;
    const lo = axis === 'h' ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
    const hi = axis === 'h' ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
    for (const other of reservations) {
      if (other.axis !== axis) continue;
      const distance = axis === 'h' ? Math.abs(a.y - other.a.y) : Math.abs(a.x - other.a.x);
      if (distance >= gap) continue;
      const oLo = axis === 'h' ? Math.min(other.a.x, other.b.x) : Math.min(other.a.y, other.b.y);
      const oHi = axis === 'h' ? Math.max(other.a.x, other.b.x) : Math.max(other.a.y, other.b.y);
      const overlapLo = Math.max(lo, oLo);
      const overlapHi = Math.min(hi, oHi);
      if (overlapLo >= overlapHi) continue;
      const endpoint = index === 0 ? (axis === 'h' ? a.x : a.y) : index === points.length - 2 ? (axis === 'h' ? b.x : b.y) : undefined;
      if (endpoint !== undefined && overlapLo >= endpoint - 8 && overlapHi <= endpoint + 8) continue;
      return true;
    }
  }
  return false;
}

// The simplified result must still exit the source socket along its outward
// direction and arrive at the target opposite its outward (socket-facing) direction.
function stubsOutward(points: Point[], sourceDirection: Point, targetDirection: Point) {
  if (points.length < 2) return false;
  const last = points.length - 1;
  return Math.sign(points[1].x - points[0].x) === sourceDirection.x
    && Math.sign(points[1].y - points[0].y) === sourceDirection.y
    && Math.sign(points[last].x - points[last - 1].x) === -targetDirection.x
    && Math.sign(points[last].y - points[last - 1].y) === -targetDirection.y;
}

// Re-searches a data route with parallel-only lane constraints: fixed outward
// stubs, card-safe padding, and lane boundary/span-end coordinates added to the
// search axes. Prefer full spacing, then try narrower lanes in tight corridors.
function rerouteData(request: RouteRequest, original: Point[], reserved: ReservedSegment[], powerReserved: ReservedSegment[], padded: ReturnType<typeof createPaddingCache>) {
  const sourceDirection = OUTWARD[request.sourcePosition ?? Position.Bottom];
  const targetDirection = OUTWARD[request.targetPosition ?? Position.Top];
  const source = { x: request.sourceX, y: request.sourceY };
  const target = { x: request.targetX, y: request.targetY };
  const stubAxis = axisOf(sourceDirection);
  const attempts = [{ reservations: reserved, gap: LANE_GAP, padding: 4, stub: 8 }];
  const powerConflict = parallelLaneConflict(original, powerReserved);
  if (reserved.length > powerReserved.length) {
    for (const gap of [8, 5]) {
      if (parallelLaneConflict(original, reserved, gap)) attempts.push({ reservations: reserved, gap, padding: 4, stub: 8 });
    }
  }
  if (powerConflict) {
    attempts.push(
      { reservations: powerReserved, gap: LANE_GAP, padding: 4, stub: 8 },
      { reservations: powerReserved, gap: 5, padding: 4, stub: 8 },
      { reservations: powerReserved, gap: 3, padding: 1, stub: 4 },
    );
  }
  for (const attempt of attempts) {
    const { reservations, gap, padding, stub } = attempt;
    const sourceStub = { x: source.x + sourceDirection.x * stub, y: source.y + sourceDirection.y * stub };
    const targetStub = { x: target.x + targetDirection.x * stub, y: target.y + targetDirection.y * stub };
    if (!validEndStubs(source, sourceStub, targetStub, target, request)) continue;
    const lanesByAxis = { h: reservations.filter((other) => other.axis === 'h'), v: reservations.filter((other) => other.axis === 'v') };
    const lanes: LaneConstraints = { ...lanesByAxis, gap };
    const obstacles = padded(request.obstacles, padding);
    const clear = (points: Point[] | undefined): points is Point[] =>
      !!points && stubsOutward(points, sourceDirection, targetDirection) && !parallelLaneConflict(points, reservations, gap)
      // Reduced data spacing must not bring the cable closer to a power bundle.
      && (gap === LANE_GAP || reservations === powerReserved || !parallelLaneConflict(points, powerReserved));
    // Cheap V-H-V / H-V-H doglegs: shift the interior trunk to a lane boundary of
    // reserved segments that actually conflict with the direct route — same axis,
    // overlapping the stub-to-stub span, within `gap` of either stub coord —
    // deduplicated and ordered by the extra distance they add.
    const stubCoord = stubAxis === 'v' ? sourceStub.x : sourceStub.y;
    const targetCoord = stubAxis === 'v' ? targetStub.x : targetStub.y;
    const spanLo = stubAxis === 'v' ? Math.min(sourceStub.y, targetStub.y) : Math.min(sourceStub.x, targetStub.x);
    const spanHi = stubAxis === 'v' ? Math.max(sourceStub.y, targetStub.y) : Math.max(sourceStub.x, targetStub.x);
    const coords = new Set<number>();
    for (const other of lanesByAxis[stubAxis]) {
      const lane = stubAxis === 'v' ? other.a.x : other.a.y;
      if (Math.abs(lane - stubCoord) >= gap && Math.abs(lane - targetCoord) >= gap) continue;
      const oLo = stubAxis === 'v' ? Math.min(other.a.y, other.b.y) : Math.min(other.a.x, other.b.x);
      const oHi = stubAxis === 'v' ? Math.max(other.a.y, other.b.y) : Math.max(other.a.x, other.b.x);
      if (oLo >= spanHi || oHi <= spanLo) continue;
      coords.add(lane + gap);
      coords.add(lane - gap);
    }
    const candidates = [...coords].sort((first, second) =>
      Math.abs(first - stubCoord) + Math.abs(first - targetCoord)
      - Math.abs(second - stubCoord) - Math.abs(second - targetCoord));
    // Keep the ordered fan-out bend and jog back to the socket only at the end.
    // Restarting every detour at the minimum stub would cut across earlier ports.
    const keepBend = original.length === 4 && segmentAxis(original[1], original[2]) !== stubAxis
      && axisOf(targetDirection) === stubAxis;
    for (const bend of keepBend ? [original[1], sourceStub] : [sourceStub]) {
      for (const coord of candidates) {
        if (bend !== sourceStub && (coord - targetCoord) * (coord - stubCoord) > 0) continue;
        const shape = stubAxis === 'v'
          ? [source, bend, { x: coord, y: bend.y }, { x: coord, y: targetStub.y }, targetStub, target]
          : [source, bend, { x: bend.x, y: coord }, { x: targetStub.x, y: coord }, targetStub, target];
        const points = direct(shape, obstacles);
        if (clear(points)) return points;
      }
    }
    // Search axes are restricted to local reservations near the endpoint corridor,
    // while collision checks still consider every reservation.
    const margin = 40;
    const box = {
      x1: Math.min(source.x, target.x) - margin, x2: Math.max(source.x, target.x) + margin,
      y1: Math.min(source.y, target.y) - margin, y2: Math.max(source.y, target.y) + margin,
    };
    const axisCoords = { xs: [] as number[], ys: [] as number[] };
    for (const other of reservations) {
      const oX1 = Math.min(other.a.x, other.b.x);
      const oX2 = Math.max(other.a.x, other.b.x);
      const oY1 = Math.min(other.a.y, other.b.y);
      const oY2 = Math.max(other.a.y, other.b.y);
      if (oX1 > box.x2 || oX2 < box.x1 || oY1 > box.y2 || oY2 < box.y1) continue;
      if (other.axis === 'h') axisCoords.ys.push(other.a.y - gap, other.a.y + gap);
      else axisCoords.xs.push(other.a.x - gap, other.a.x + gap);
      axisCoords.xs.push(oX1, oX2);
      axisCoords.ys.push(oY1, oY2);
    }
    const middle = shortestOrthogonal(sourceStub, axisOf(sourceDirection), targetStub, obstacles, 0, axisCoords, lanes);
    if (middle) {
      const candidate = simplify([source, ...middle, target]);
      if (clear(candidate)) return candidate;
    }
  }
  return undefined;
}

// Proper interior intersections between a data polyline and earlier lanes —
// strict interiors only so breaks land away from corners, stubs, and endpoints.
function cableCrossings(points: Point[], reserved: ReservedSegment[]) {
  const crossings: Point[] = [];
  const inside = (v: number, a: number, b: number) => v > Math.min(a, b) && v < Math.max(a, b);
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index];
    const b = points[index + 1];
    const axis = segmentAxis(a, b);
    if (!axis) continue;
    for (const other of reserved) {
      if (other.axis === axis) continue;
      const crossing = axis === 'h' ? { x: other.a.x, y: a.y } : { x: a.x, y: other.a.y };
      const dataInside = axis === 'h' ? inside(crossing.x, a.x, b.x) : inside(crossing.y, a.y, b.y);
      const otherInside = axis === 'h' ? inside(crossing.y, other.a.y, other.b.y) : inside(crossing.x, other.a.x, other.b.x);
      if (dataInside && otherInside) crossings.push(crossing);
    }
  }
  return crossings;
}

// DMX chains often double back across whole rows. Search the gaps between
// bundles, not just the gaps between cards, before accepting a crossing.
function tidyDmx(request: SceneWire, current: { points: Point[]; crossings: Point[] }, reserved: ReservedSegment[], power: ReservedSegment[], padded: ReturnType<typeof createPaddingCache>) {
  if (!current.crossings.length || (request.sourcePosition ?? Position.Bottom) !== Position.Bottom
    || (request.targetPosition ?? Position.Top) !== Position.Top) return current;
  const { sourceX, sourceY, targetX, targetY } = request;
  const source = { x: sourceX, y: sourceY };
  const target = { x: targetX, y: targetY };
  const start = { x: sourceX, y: sourceY + FANOUT_STUB };
  // Leave space for the short links above the next row of decoders.
  const tail = targetY - sourceY > 3 * INPUT_TAIL && request.sourceId?.startsWith('decoder:')
    ? 2 * INPUT_TAIL : FANOUT_STUB;
  const end = { x: targetX, y: targetY - tail };
  if (tail > FANOUT_STUB && segmentBlocked(end, target, request.obstacles, request.targetId)) end.y = targetY - FANOUT_STUB;
  if (!validEndStubs(source, start, end, target, request)) return current;
  const length = routeLength(current.points);
  const allowance = Math.min(320, 100 * current.crossings.length);
  const margin = (length + allowance - Math.abs(sourceX - targetX) - Math.abs(sourceY - targetY)) / 2 + LANE_GAP;
  const local = (rect: RoutingObstacle) => rect.x <= Math.max(sourceX, targetX) + margin
    && rect.x + rect.width >= Math.min(sourceX, targetX) - margin
    && rect.y <= Math.max(sourceY, targetY) + margin && rect.y + rect.height >= Math.min(sourceY, targetY) - margin;
  const cards = padded(request.obstacles, LANE_GAP).filter(local).map(card => {
    if (card.id !== request.sourceId) return card;
    return { ...card, height: Math.max(card.height, start.y - card.y) };
  });
  const barriers = reserved.map(({ a, b }) => ({
    id: 'wire', x: Math.min(a.x, b.x) - LANE_GAP, y: Math.min(a.y, b.y) - LANE_GAP,
    width: Math.abs(a.x - b.x) + 2 * LANE_GAP, height: Math.abs(a.y - b.y) + 2 * LANE_GAP,
  }));
  // A single signal crossing can be preferable to cutting through a whole PWM fan.
  let best = current;
  for (const count of new Set([reserved.length, power.length])) {
    const obstacles = cards.concat(barriers.slice(0, count).filter(local));
    const signals = reserved.slice(count).filter((_, i) => local(barriers[count + i]));
    const lanes = signals.length ? { h: signals.filter(s => s.axis === 'h'), v: signals.filter(s => s.axis === 'v'), gap: LANE_GAP } : undefined;
    const axes = lanes && {
      xs: lanes.v.flatMap(s => [s.a.x - LANE_GAP, s.a.x + LANE_GAP]),
      ys: lanes.h.flatMap(s => [s.a.y - LANE_GAP, s.a.y + LANE_GAP]),
    };
    const middle = shortestOrthogonal(start, 'v', end, obstacles, 0, axes, lanes);
    if (!middle) continue;
    const points = simplify([source, ...middle, target]);
    if (!stubsOutward(points, OUTWARD[Position.Bottom], OUTWARD[Position.Top])
      || routeLength(points) > length + allowance || points.length > current.points.length + 4
      || parallelLaneConflict(points, reserved)) continue;
    const crossings = cableCrossings(points, reserved);
    if (crossings.length < best.crossings.length) best = { points, crossings };
    if (!best.crossings.length) break;
  }
  return best;
}

// A two-bend signal can often pass on the other side of a power feed at
// exactly the same length. Prefer the nearest improvement, not a longer detour.
function tidyDataBend(points: Point[], request: RouteRequest, reserved: ReservedLanes) {
  let best = { points, crossings: cableCrossings(points, reserved.all) };
  if (!best.crossings.length || points.length !== 4) return best;
  const [source, a, b, target] = points;
  const axis = segmentAxis(a, b);
  if (!axis) return best;
  const coord = axis === 'h' ? 'y' : 'x';
  if ((a[coord] - source[coord]) * (target[coord] - b[coord]) <= 0) return best;
  const stub = Math.min(FANOUT_STUB, Math.abs(a[coord] - source[coord]));
  const tail = Math.min(INPUT_TAIL, Math.abs(target[coord] - b[coord]));
  const direction = Math.sign(target[coord] - source[coord]);
  const candidates = laneCandidates(a, b, axis, request, reserved.all)
    .filter(lane => direction * (lane - source[coord]) >= stub && direction * (target[coord] - lane) >= tail);
  for (const lane of candidates.slice(0, 12)) {
    const moved = shiftedLane(points, 1, lane - a[coord], request, reserved);
    if (!moved) continue;
    // A bend touching a socket or corner looks like a junction, not an improvement.
    if (reserved.all.some(other => (other.a[coord] === lane || other.b[coord] === lane)
      && segmentsCross(moved[1], moved[2], other.a, other.b))) continue;
    const crossings = cableCrossings(moved, reserved.all);
    if (crossings.length < best.crossings.length) best = { points: moved, crossings };
    if (!crossings.length) break;
  }
  return best;
}

// Ports are already sorted outside-in. Give each side of a device its own
// staircase, leaving the last 48 units for the cable badge and input socket.
function dataFanLanes(requests: SceneWire[], power: ReservedSegment[], padded: ReturnType<typeof createPaddingCache>) {
  type Fan = { next: number; preferred: number; bottom: number; count: number };
  const fans = new Map<string, Fan>();
  const byEdge = new Map<string, Fan>();
  for (const request of requests) {
    const { sourceId, sourceX, sourceY, targetX, targetY } = request;
    if (!sourceId || sourceX === targetX || targetY - sourceY < FANOUT_STUB + INPUT_TAIL
      || (request.sourcePosition ?? Position.Bottom) !== Position.Bottom
      || (request.targetPosition ?? Position.Top) !== Position.Top) continue;
    const key = `${sourceId}:${sourceY}:${targetX > sourceX}`;
    const top = sourceY + FANOUT_STUB;
    const fan = fans.get(key) ?? { next: top, preferred: top, bottom: targetY - INPUT_TAIL, count: 0 };
    fan.count++;
    fan.bottom = Math.min(fan.bottom, targetY - INPUT_TAIL);
    for (const lane of power) {
      if (lane.axis === 'h' && lane.a.y < fan.bottom && spansOverlap(sourceX, targetX, lane.a.x, lane.b.x)) {
        fan.preferred = Math.max(fan.preferred, lane.a.y + LANE_GAP * 2);
      }
    }
    fans.set(key, fan);
    byEdge.set(request.edgeId, fan);
  }
  for (const fan of fans.values()) {
    if (fan.preferred + (fan.count - 1) * LANE_GAP <= fan.bottom) fan.next = fan.preferred;
  }
  return (request: SceneWire, reserved: ReservedSegment[]) => {
    const fan = byEdge.get(request.edgeId);
    if (!fan || fan.count < 2) return;
    const source = { x: request.sourceX, y: request.sourceY };
    const target = { x: request.targetX, y: request.targetY };
    const obstacles = padded(request.obstacles, 6);
    // Bound the search even when cards are dragged very far apart.
    for (let i = 0; i < 32; i++) {
      const y = fan.next + i * LANE_GAP;
      if (y > target.y - INPUT_TAIL) break;
      const a = { x: source.x, y };
      const b = { x: target.x, y };
      const points = [source, a, b, target];
      if (segmentBlocked(a, b, obstacles) || !validEndStubs(source, a, b, target, request)
        || parallelLaneConflict(points, power) || reserved.some(lane => laneConflict(a, b, lane)
          || (lane.axis === 'v' && lane.a.x === target.x && laneConflict(b, target, lane, target)))) continue;
      fan.next = y + LANE_GAP;
      return points;
    }
  };
}

type RunFeed = { power: SceneWire; negative: SceneWire; data: SceneWire; card: RoutingObstacle };
type StackLane = { wire: SceneWire; negative?: SceneWire; x: number; exit: number; entry: number };

function boardToRun(wire: SceneWire): wire is SceneWire & { sourceId: string; targetId: string } {
  return !!(wire.sourceId?.startsWith('receiver:') || wire.sourceId?.startsWith('controller:'))
    && !!wire.targetId?.startsWith('run:') && (wire.sourcePosition ?? Position.Bottom) === Position.Bottom
    && (wire.targetPosition ?? Position.Top) === Position.Top;
}

// For a stack of runs, keep the socket order down the side of the cards. At
// each card the innermost three wires peel off, leaving the rest unobstructed.
function stackPaths(rows: RunFeed[]) {
  rows.sort((a, b) => a.card.y - b.card.y);
  const side = rows[0].power.sourceX < rows[1].power.sourceX ? 1 : -1;
  const sourceY = rows[0].power.sourceY;
  const lanes: StackLane[] = [];
  let previous: RoutingObstacle | undefined;
  let nextX = -Infinity;
  let nextSocket = -Infinity;
  for (const { power, negative, data, card } of rows) {
    if (previous && !spansOverlap(previous.x, previous.x + previous.width, card.x, card.x + card.width)) return;
    if (power.targetY !== data.targetY || power.targetX + PAIR_GAP + LANE_GAP > data.targetX) return;
    const available = power.targetY - (previous ? previous.y + previous.height + LANE_GAP : sourceY + FANOUT_STUB);
    const tail = Math.min(INPUT_TAIL, available - PAIR_GAP - LANE_GAP);
    if (tail < BADGE_INSET) return;
    // Measure x outwards from the stack, mirroring the order for a left-side
    // bundle. A downward return always sits to the right of its positive.
    for (const wire of side === 1 ? [power, data] : [data, power]) {
      if (wire.sourceY !== sourceY) return;
      const width = wire === power ? PAIR_GAP : 0;
      const inside = side === 1 ? 0 : width;
      const outside = width - inside;
      if (side * wire.sourceX - inside < nextSocket) return;
      nextSocket = side * wire.sourceX + outside + LANE_GAP;
      const x = Math.max(side * wire.sourceX, side * wire.targetX, nextX + inside);
      nextX = x + outside + LANE_GAP;
      const inner = side === 1 ? wire === power : wire === data;
      const entry = wire.targetY - tail - (inner ? PAIR_GAP + LANE_GAP : 0);
      lanes.push({ wire, negative: wire === power ? negative : undefined, x: side * x, exit: 0, entry });
    }
    nextX = Math.max(nextX, (side === 1 ? card.x + card.width : -card.x) + LANE_GAP);
    previous = card;
  }

  return fanStack(lanes, side, sourceY, rows[0].power.targetY - BADGE_INSET);
}

function fanStack(lanes: StackLane[], side: number, sourceY: number, lastTurn: number) {
  // Outside sockets turn first. Independent spans can reuse a bend height;
  // only tighten the fan to pair pitch if the first card is close.
  const turnOut = (stub: number, pitch: number) => {
    let nextY = sourceY + stub;
    let nextStart = Infinity;
    for (let i = lanes.length - 1; i >= 0; i--) {
      const lane = lanes[i];
      if (lane.x === lane.wire.sourceX) continue;
      const width = lane.negative ? PAIR_GAP : 0;
      const outside = side === 1 ? width : 0;
      if (side * lane.x + outside + LANE_GAP <= nextStart) nextY = sourceY + stub;
      if (nextY + width > lastTurn) return false;
      lane.exit = nextY + outside;
      nextStart = side * lane.wire.sourceX - (width - outside);
      nextY += width + pitch;
    }
    return true;
  };
  if (!turnOut(FANOUT_STUB, LANE_GAP) && !turnOut(LANE_GAP, PAIR_GAP)) return;

  const paths = new Map<string, Point[]>();
  for (const { wire, negative, x, exit, entry } of lanes) {
    const points = [{ x: wire.sourceX, y: sourceY }];
    if (x !== wire.sourceX) points.push({ x: wire.sourceX, y: exit }, { x, y: exit });
    if (x !== wire.targetX) points.push({ x, y: entry }, { x: wire.targetX, y: entry });
    points.push({ x: wire.targetX, y: wire.targetY });
    if (polylineIntersectsObstacles(points, wire.obstacles)) return;
    if (negative) {
      const companion = offsetPairPath(points, 1);
      if (!validPairPath(companion, points, negative)) return;
      paths.set(negative.edgeId, companion);
    }
    paths.set(wire.edgeId, points);
  }
  return paths;
}

type PwmRow = { wire: SceneWire; card: RoutingObstacle };

// Follow the physical order of the decoder sockets, not the nearest side of
// each panel. A reversed socket order naturally mirrors the entire bundle.
function pwmStackPaths(rows: PwmRow[]) {
  rows.sort((a, b) => a.card.y - b.card.y);
  const first = rows[0].wire;
  const side = Math.sign(rows[1].wire.sourceX - first.sourceX);
  const lanes: StackLane[] = [];
  // Leave one badge width plus a lane beside tight stacks, so a label on
  // the horizontal approach ends before the next vertical lead.
  const edge = Math.max(...rows.map(({ card }) => side > 0 ? card.x + card.width : -card.x));
  const clearance = BADGE_WIDTH + LANE_GAP;
  let outer = -Infinity;
  for (const [i, { wire }] of rows.entries()) {
    const previous = rows[i - 1];
    if (wire.sourceY !== first.sourceY || (previous && side * (wire.sourceX - previous.wire.sourceX) < LANE_GAP)) return;
    const gap = wire.targetY - (previous ? previous.card.y + previous.card.height : first.sourceY);
    if (gap < 10) return;
    const entry = wire.targetY - Math.min(INPUT_TAIL, gap / 2);
    const x = Math.max(side * wire.sourceX, side * wire.targetX, outer);
    lanes.push({ wire, x: x * side, entry, exit: 0 });
    outer = Math.max(x + LANE_GAP, edge + clearance);
  }
  const paths = fanStack(lanes, side, first.sourceY, first.targetY - LANE_GAP);
  if (!paths) return;
  const earlier: Point[][] = [];
  for (const points of paths.values()) {
    if (earlier.some(path => polylinesCross(points, path))) return;
    earlier.push(points);
  }
  return paths;
}

function stackedPwmRoutes(requests: SceneWire[], reserved: ReservedLanes, planned: Map<string, Point[]>) {
  const decoders = new Map<string, PwmRow[]>();
  for (const wire of requests) {
    if (!wire.sourceId?.startsWith('decoder:') || !wire.targetId?.startsWith('pwmLed:')
      || (wire.sourcePosition ?? Position.Bottom) !== Position.Bottom
      || (wire.targetPosition ?? Position.Top) !== Position.Top || wire.targetY <= wire.sourceY) continue;
    const card = wire.obstacles.find(rect => rect.id === wire.targetId);
    if (!card) continue;
    const rows = decoders.get(wire.sourceId) ?? [];
    rows.push({ wire, card });
    decoders.set(wire.sourceId, rows);
  }
  for (const id of [...decoders.keys()].sort()) {
    const rows = decoders.get(id)!.sort((a, b) => a.card.x - b.card.x || a.card.y - b.card.y);
    // Split staggered columns at the end of their shared horizontal span.
    for (let start = 0; start < rows.length;) {
      const card = rows[start].card;
      let end = start + 1;
      while (end < rows.length && rows[end].card.x < card.x + card.width) end++;
      const paths = end - start > 1 ? pwmStackPaths(rows.slice(start, end)) : undefined;
      start = end;
      if (!paths || [...paths.values()].some(points => parallelLaneConflict(points, reserved.all)
        || cableCrossings(points, reserved.all).length)) continue;
      for (const [edgeId, points] of paths) {
        reserved.addPath(points);
        planned.set(edgeId, points);
      }
    }
  }
}

function stackedRunRoutes(requests: SceneWire[], reserved: ReservedLanes) {
  const boards = new Map<string, Map<string, Partial<RunFeed>>>();
  for (const wire of requests) {
    if (!boardToRun(wire) || (!wire.isData && !wire.injectionPairRole)) continue;
    const { sourceId, targetId } = wire;
    const runs = boards.get(sourceId) ?? new Map<string, Partial<RunFeed>>();
    const feed = runs.get(targetId) ?? { card: wire.obstacles.find(card => card.id === targetId) };
    if (wire.isData) feed.data = wire;
    else if (wire.injectionPairRole === 'positive') feed.power = wire;
    else feed.negative = wire;
    runs.set(targetId, feed);
    boards.set(sourceId, runs);
  }
  const planned = new Map<string, Point[]>();
  for (const id of [...boards.keys()].sort()) {
    const runs = boards.get(id)!;
    const rows = [...runs.values()].filter((row): row is RunFeed =>
      !!row.card && !!row.power && !!row.negative && !!row.data && !!row.power.injectionPairKey
      && row.power.injectionPairKey === row.negative.injectionPairKey);
    if (rows.length < 2 || rows.length !== runs.size) continue;
    // Never commit a partial bundle. A blocked or out-of-order stack uses
    // the general obstacle router for all of its wires.
    const paths = stackPaths(rows);
    if (!paths || [...paths.values()].some(points => parallelLaneConflict(points, reserved.all))) continue;
    for (const [edgeId, points] of paths) {
      reserved.addPath(points);
      planned.set(edgeId, points);
    }
  }
  return planned;
}

// A blocked drop needs two independent bends: one in the fan just below
// the main, then a short turn back to the input below the obstructing card.
function acBypass(request: SceneWire, y: number, reserved: ReservedLanes, padded: ReturnType<typeof createPaddingCache>) {
  const { sourceX, sourceY, targetX, targetY, obstacles } = request;
  const entry = targetY - INPUT_TAIL;
  if (entry <= y) return;
  const cards = obstacles.filter(card => card.y < entry && card.y + card.height > y);
  const source = { x: sourceX, y: sourceY };
  const start = { x: sourceX, y };
  const end = { x: targetX, y: entry };
  const target = { x: targetX, y: targetY };
  if (!validEndStubs(source, start, end, target, request)) return;
  for (const x of acDropColumns(sourceX, targetX, cards, LANE_GAP)) {
    const path = [source, start, { x, y }, { x, y: entry }, end, target];
    if (polylineIntersectsObstacles(path.slice(1, -1), padded(obstacles, 6)) || parallelLaneConflict(path, reserved.all)) continue;
    if (path.slice(1).some((b, i) => reserved.all.some(lane => segmentsCross(path[i], b, lane.a, lane.b)))) continue;
    return path;
  }
}

// In multi-row PSU banks a clear vertical aisle can still cross a signal
// between rows. Prefer that crossing to running sideways through a whole bank.
function bankDrop(request: SceneWire, first: number, reserved: ReservedLanes, padded: ReturnType<typeof createPaddingCache>) {
  const { sourceX, sourceY, targetX, targetY, obstacles } = request;
  const source = { x: sourceX, y: sourceY };
  const target = { x: targetX, y: targetY };
  const cards = padded(obstacles, LANE_GAP);
  const entry = targetY - INPUT_TAIL;
  if (entry <= first) return;
  const columns = new Set([targetX]);
  for (const card of cards) {
    if (card.y >= entry || card.y + card.height <= first) continue;
    columns.add(card.x);
    columns.add(card.x + card.width);
  }
  for (const lane of reserved.all) {
    if (lane.axis !== 'v' || !spansOverlap(first, entry, lane.a.y, lane.b.y)) continue;
    columns.add(lane.a.x - LANE_GAP);
    columns.add(lane.a.x + LANE_GAP);
  }
  let best: Point[] | undefined;
  let score = Infinity;
  const distance = (x: number) => Math.abs(x - targetX);
  const ordered = [...columns].sort((a, b) => distance(a) - distance(b) || a - b);
  for (const x of ordered) {
    // Search one bank either side; beyond that use the general router.
    if (distance(x) >= score || distance(x) > 640) break;
    const trunk = { x, y: entry };
    if (segmentBlocked({ x, y: first }, trunk, cards) || reserved.conflicts({ x, y: first }, trunk)) continue;
    for (let y = first; y < entry && y <= first + 12 * LANE_GAP; y += LANE_GAP) {
      const start = { x: sourceX, y };
      const turn = { x, y };
      if (reserved.conflicts(start, turn) || segmentBlocked(start, turn, cards)) continue;
      for (const tail of [INPUT_TAIL, INPUT_TAIL + LANE_GAP, INPUT_TAIL - LANE_GAP, FANOUT_STUB]) {
        const end = { x: targetX, y: targetY - tail };
        if (end.y <= y || !validEndStubs(source, start, end, target, request)) continue;
        const path = simplify([source, start, turn, { x, y: end.y }, end, target]);
        if (polylineIntersectsObstacles(path.slice(1, -1), cards) || parallelLaneConflict(path, reserved.all)) continue;
        const extra = Math.abs(x - sourceX) + distance(x) - Math.abs(targetX - sourceX);
        const cost = distance(x) + extra + 180 * cableCrossings(path, reserved.all).length;
        if (cost < score) {
          score = cost;
          best = path;
        }
        break;
      }
      break;
    }
  }
  return best;
}

export function routeCables(requests: SceneWire[], mode: DiagramRouting): Map<string, RoutedCable> {
  const result = new Map<string, RoutedCable>();
  const padded = createPaddingCache();
  const reserved = new ReservedLanes();
  const stacked = stackedRunRoutes(requests, reserved);
  stackedPwmRoutes(requests, reserved, stacked);
  const ac = requests.filter(r => r.sourceId?.startsWith('mains:')
    && (r.sourcePosition ?? Position.Bottom) === Position.Bottom && (r.targetPosition ?? Position.Top) === Position.Top
    && r.targetY > r.sourceY);
  const hasBank = ac.some(r => r.obstacles.some(card => card.id.startsWith('psu:')
    && card.y > r.sourceY && card.y + card.height < r.targetY - INPUT_TAIL
    && card.x <= r.targetX && r.targetX <= card.x + card.width));
  const bank = new Set(hasBank ? ac : []);
  type Entry = { request: SceneWire; points: Point[] };
  const routed = requests
    .filter(request => !stacked.has(request.edgeId) && !bank.has(request))
    .map((request) => ({ request, points: orthogonalPoints(request, padded) }))
    .filter((entry): entry is Entry => !!entry.points);
  // Right-going fan-outs claim lanes rightmost-source first so outer cables stay short;
  // left-going mirrors that; edge IDs keep the order deterministic on ties.
  const rightgoing = routed.filter((entry) => entry.request.targetX - entry.request.sourceX >= 0)
    .sort((a, b) => b.request.sourceX - a.request.sourceX || a.request.edgeId.localeCompare(b.request.edgeId));
  const leftgoing = routed.filter((entry) => entry.request.targetX - entry.request.sourceX < 0)
    .sort((a, b) => a.request.sourceX - b.request.sourceX || a.request.edgeId.localeCompare(b.request.edgeId));
  // Paired cables (a power edge and its tagged negative return) are routed
  // as one unit at the positive's sort slot: the negative path is the positive
  // polyline offset by PAIR_GAP along each segment's right normal.
  const pairGroups = new Map<string, Entry[]>();
  for (const entry of routed) {
    const key = entry.request.injectionPairKey;
    if (!key) continue;
    const list = pairGroups.get(key) ?? [];
    list.push(entry);
    pairGroups.set(key, list);
  }
  const pairs = new Map<string, { positive: Entry; negative: Entry }>();
  const pairedNegative = new Set<string>();
  for (const list of pairGroups.values()) {
    if (list.length !== 2) continue;
    const positive = list.find((entry) => entry.request.injectionPairRole === 'positive');
    const negative = list.find((entry) => entry.request.injectionPairRole === 'negative');
    if (!positive || !negative) continue;
    pairs.set(positive.request.edgeId, { positive, negative });
    pairedNegative.add(negative.request.edgeId);
  }
  const ordered = [...rightgoing, ...leftgoing].filter((entry) => !pairedNegative.has(entry.request.edgeId));
  // Powered board sockets alternate PWR and DATA. When the destination sockets
  // follow that order, nest both kinds together rather than crossing every
  // outer data lead with the power pairs that turn inside it.
  const receiverFans = new Map<string, Entry[]>();
  for (const entry of ordered) {
    const { request: r } = entry;
    if (!boardToRun(r) || (!r.isData && !pairs.has(r.edgeId)) || r.targetX === r.sourceX) continue;
    const key = `${r.sourceId}:${r.sourceY}:${r.targetX > r.sourceX}`;
    const fan = receiverFans.get(key) ?? [];
    fan.push(entry);
    receiverFans.set(key, fan);
  }
  const receiverLanes = new Map<string, number>();
  for (const fan of receiverFans.values()) {
    if (!fan.some(e => e.request.isData) || !fan.some(e => pairs.has(e.request.edgeId))) continue;
    const first = fan[0].request;
    const right = first.targetX > first.sourceX;
    let y = first.sourceY + FANOUT_STUB;
    let previousX = right ? Infinity : -Infinity;
    const lanes = new Map<string, number>();
    for (const { request: r, points } of fan) {
      const width = r.isData ? 0 : PAIR_GAP;
      if (points.length !== 4 || points[1].y !== points[2].y || y + width > r.targetY - INPUT_TAIL
        || (right ? previousX - r.targetX - width : r.targetX - previousX) < LANE_GAP) break;
      lanes.set(r.edgeId, y + (right ? width : 0));
      previousX = r.targetX + (right ? 0 : width);
      y += width + LANE_GAP;
    }
    if (lanes.size === fan.length) lanes.forEach((lane, id) => receiverLanes.set(id, lane));
  }
  // Power/AC and intact injection pairs claim their lanes before data cables.
  const powerEntries = ordered.filter((entry) => !entry.request.isData);
  const dataEntries = ordered.filter((entry) => entry.request.isData);
  const nextBend = new Map<string, number>();
  const converterBends = new Map<string, number>();
  for (const { request, points: base } of powerEntries) {
    const pair = pairs.get(request.edgeId);
    if (pair) {
      const positiveBase = commonSourceStub(pair.positive.points, pair.positive.request, reserved);
      const negativeBase = commonSourceStub(pair.negative.points, pair.negative.request, reserved);
      const companion: PairCompanion = { sign: 1, request: pair.negative.request };
      // The outermost output turns first. Never tuck an inner pair above it just
      // because the shorter horizontal lane happens to be free.
      const right = request.targetX > request.sourceX;
      const fan = request.sourceId?.startsWith('distro:') && positiveBase.length === 4
        && (request.sourcePosition ?? Position.Bottom) === Position.Bottom
        && (request.targetPosition ?? Position.Top) === Position.Top
        && request.targetY > request.sourceY && positiveBase[1].y === positiveBase[2].y
        ? `${request.sourceId}:${right}` : undefined;
      const lane = receiverLanes.get(request.edgeId);
      let positive = lane === undefined ? undefined : shiftedLane(positiveBase, 1, lane - positiveBase[1].y, request, reserved, companion);
      if (fan) {
        const first = nextBend.get(fan) ?? request.sourceY + FANOUT_STUB;
        for (let y = first + (right ? PAIR_GAP : 0); y + (right ? 0 : PAIR_GAP) <= request.targetY - 8; y += LANE_GAP) {
          positive = shiftedLane(positiveBase, 1, y - positiveBase[1].y, request, reserved, companion);
          if (positive) break;
        }
      }
      positive ??= spaceRoute(positiveBase, request, reserved, companion);
      let negative = offsetPairPath(positive, 1);
      if (!validPairPath(negative, positive, pair.negative.request)) {
        // Deriving from the negative's own spaced route instead: the inverse offset
        // is a valid positive path only when the pair stays coherent that way.
        const negativeSpaced = spaceRoute(negativeBase, pair.negative.request, reserved, { sign: -1, request: pair.positive.request });
        const inverse = offsetPairPath(negativeSpaced, -1);
        if (validPairPath(inverse, negativeSpaced, pair.positive.request)) {
          positive = inverse;
          negative = negativeSpaced;
        } else {
          // Independent fallback: reserve the positive before spacing the negative
          // so the two can't collapse onto the same lane.
          positive = spaceRoute(positiveBase, pair.positive.request, reserved);
          reserved.addPath(positive);
          negative = spaceRoute(negativeBase, pair.negative.request, reserved);
          reserved.addPath(negative);
          result.set(pair.positive.request.edgeId, renderRouted(positive, pair.positive.request, mode, padded));
          result.set(pair.negative.request.edgeId, renderRouted(negative, pair.negative.request, mode, padded));
          continue;
        }
      }
      if (fan && positive.length === 4) {
        nextBend.set(fan, Math.max(nextBend.get(fan) ?? -Infinity, Math.max(positive[1].y, negative[1].y) + LANE_GAP));
      }
      reserved.addPath(positive);
      reserved.addPath(negative);
      result.set(pair.positive.request.edgeId, renderRouted(positive, pair.positive.request, mode, padded));
      result.set(pair.negative.request.edgeId, renderRouted(negative, pair.negative.request, mode, padded));
      continue;
    }
    let points: Point[] | undefined;
    // Outer AC taps turn first. Nest shorter spans below them rather than
    // crossing a longer lead's vertical drop. Keep the obstacle-aware fallback.
    if (request.sourceId?.startsWith('mains:') && request.sourceX !== request.targetX
      && (request.sourcePosition ?? Position.Bottom) === Position.Bottom
      && (request.targetPosition ?? Position.Top) === Position.Top && request.targetY > request.sourceY) {
      const fan = `${request.sourceId}:${request.targetX > request.sourceX}`;
      const first = nextBend.get(fan) ?? request.sourceY + FANOUT_STUB;
      points = acBypass(request, first, reserved, padded);
      if (!points && base.length === 4 && base[1].y === base[2].y) {
        for (let y = first; y <= Math.min(request.targetY - FANOUT_STUB, first + 12 * LANE_GAP); y += LANE_GAP) {
          points = shiftedLane(base, 1, y - base[1].y, request, reserved);
          if (points) break;
        }
      }
      // Never let an independent fallback near the target pull the rest of the fan down.
      nextBend.set(fan, (points?.[1].y ?? first) + LANE_GAP);
    }
    points ??= spaceRoute(commonSourceStub(base, request, reserved), request, reserved);
    // Converter leads use distinct terminals, so fixed-offset pairing cannot
    // apply. Stagger even nearly touching bends where the two spans don't overlap.
    if ((request.sourceId?.startsWith('stepDown:') || request.targetId?.startsWith('stepDown:'))
      && points.length === 4 && points[1].y === points[2].y && request.targetY > request.sourceY) {
      const key = JSON.stringify([request.sourceId, request.targetId, request.targetX > request.sourceX]);
      const first = converterBends.get(key);
      if (first !== undefined && points[1].y < first + LANE_GAP) {
        points = shiftedLane(points, 1, first + LANE_GAP - points[1].y, request, reserved) ?? points;
      }
      converterBends.set(key, points[1].y);
    }
    reserved.addPath(points);
    result.set(request.edgeId, renderRouted(points, request, mode, padded));
  }
  // Power and complete stacks are fixed before routing the remaining data cables.
  const powerReserved = reserved.all.slice();
  for (const request of requests) {
    const points = stacked.get(request.edgeId);
    if (!points) continue;
    const route = renderRouted(points, request, mode, padded);
    const crossings = request.isData ? cableCrossings(points, powerReserved) : [];
    result.set(request.edgeId, crossings.length ? { ...route, crossings } : route);
  }
  const fanRoute = dataFanLanes(dataEntries.map(entry => entry.request), powerReserved, padded);
  // Reserve row-to-row DMX drops before short links take the space above their inputs.
  const rowLink = ({ request: r }: Entry) => r.isDmx && r.targetY - r.sourceY > INPUT_TAIL + FANOUT_STUB;
  const dataOrder = [...dataEntries.filter(rowLink), ...dataEntries.filter(entry => !rowLink(entry))];
  for (const { request, points: base } of dataOrder) {
    const lane = receiverLanes.get(request.edgeId);
    const nested = lane === undefined ? undefined : shiftedLane(base, 1, lane - base[1].y, request, reserved);
    const clearNested = nested && !cableCrossings(nested, reserved.all).length ? nested : undefined;
    let points = clearNested ?? fanRoute(request, reserved.all) ?? spaceRoute(commonSourceStub(base, request, reserved), request, reserved);
    if (parallelLaneConflict(points, reserved.all)) {
      points = rerouteData(request, points, reserved.all, powerReserved, padded) ?? points;
    }
    const bend = points === clearNested ? { points, crossings: [] } : tidyDataBend(points, request, reserved);
    const tidy = request.isDmx ? tidyDmx(request, bend, reserved.all, powerReserved, padded) : bend;
    const routed = renderRouted(tidy.points, request, mode, padded);
    reserved.addPath(tidy.points);
    result.set(request.edgeId, tidy.crossings.length ? { ...routed, crossings: tidy.crossings } : routed);
  }
  // Route bank AC last so its long drops cannot displace local DC or signal wires.
  const tapOrder = (r: SceneWire) => r.targetX > r.sourceX ? -r.sourceX : r.sourceX;
  const bankOrder = [...bank].sort((a, b) => b.sourceY - a.sourceY
    || tapOrder(a) - tapOrder(b) || a.edgeId.localeCompare(b.edgeId));
  for (const request of bankOrder) {
    const fan = `${request.sourceId}:${request.targetX > request.sourceX}`;
    const first = nextBend.get(fan) ?? request.sourceY + FANOUT_STUB;
    let points = bankDrop(request, first, reserved, padded);
    if (points) nextBend.set(fan, (points.length > 2 ? points[1].y : first) + LANE_GAP);
    else {
      const base = orthogonalPoints(request, padded);
      if (!base) continue;
      points = spaceRoute(commonSourceStub(base, request, reserved), request, reserved);
    }
    const route = renderRouted(points, request, mode, padded);
    const crossings = cableCrossings(points, reserved.all);
    result.set(request.edgeId, crossings.length ? { ...route, crossings } : route);
    reserved.addPath(points);
  }
  for (const request of requests) {
    if (!result.has(request.edgeId)) result.set(request.edgeId, brokenRoute(request));
  }
  return result;
}
