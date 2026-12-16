import { Position } from '@xyflow/react';
import { createContext } from 'react';
import type { Project } from '../../types/models';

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
  obstacles: RoutingObstacle[];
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
}

export interface RoutedCable {
  points: { x: number; y: number }[];
  path: string;
  badge: { x: number; y: number };
  broken?: boolean;
}

type Point = { x: number; y: number };
type Axis = 'h' | 'v';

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

function segmentBlocked(a: Point, b: Point, obstacles: RoutingObstacle[]) {
  if (same(a, b)) return false;
  const horizontal = a.y === b.y;
  const vertical = a.x === b.x;
  if (!horizontal && !vertical) return true;
  return obstacles.some((rect) => {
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
  const expanded = obstacles.map((obstacle) => inflate(obstacle, padding));
  return points.slice(1).some((point, index) => segmentBlocked(points[index], point, expanded));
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
  return { xs: [...xs].sort((a, b) => a - b), ys: [...ys].sort((a, b) => a - b) };
}

interface SearchState {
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

function shortestOrthogonal(start: Point, startAxis: Axis, end: Point, obstacles: RoutingObstacle[], lane: number) {
  if (pointInside(start, obstacles) || pointInside(end, obstacles)) return undefined;
  const middle: Point = {
    x: (start.x + end.x) / 2 + (startAxis === 'v' ? lane : 0),
    y: (start.y + end.y) / 2 + (startAxis === 'h' ? lane : 0),
  };
  const { xs, ys } = axes(obstacles, [start, end, middle]);
  const xIndex = new Map(xs.map((x, index) => [x, index]));
  const yIndex = new Map(ys.map((y, index) => [y, index]));
  const heuristic = (x: number, y: number) => Math.abs(end.x - x) + Math.abs(end.y - y);
  const initial: SearchState = { ...start, axis: startAxis, cost: 0, estimate: heuristic(start.x, start.y) };
  const queue = new MinHeap();
  queue.push(initial);
  const keyOf = (x: number, y: number, axis: Axis) => `${x},${y},${axis}`;
  const best = new Map([[keyOf(start.x, start.y, startAxis), 0]]);
  while (queue.size) {
    const state = queue.pop();
    if (state.cost !== best.get(keyOf(state.x, state.y, state.axis))) continue;
    if (state.x === end.x && state.y === end.y) {
      const path: Point[] = [];
      for (let current: SearchState | undefined = state; current; current = current.parent) path.push({ x: current.x, y: current.y });
      return simplify(path.reverse());
    }
    const move = (x: number, y: number, axis: Axis) => {
      if (x === state.x && y === state.y) return;
      if (segmentBlocked(state, { x, y }, obstacles)) return;
      const cost = state.cost + Math.abs(x - state.x) + Math.abs(y - state.y) + (axis === state.axis ? 0 : 22);
      const key = keyOf(x, y, axis);
      if (cost >= (best.get(key) ?? Infinity)) return;
      best.set(key, cost);
      queue.push({ x, y, axis, cost, estimate: cost + heuristic(x, y), parent: state });
    };
    const xi = xIndex.get(state.x);
    const yi = yIndex.get(state.y);
    if (xi === undefined || yi === undefined) continue;
    if (xi > 0) move(xs[xi - 1], state.y, 'h');
    if (xi + 1 < xs.length) move(xs[xi + 1], state.y, 'h');
    if (yi > 0) move(state.x, ys[yi - 1], 'v');
    if (yi + 1 < ys.length) move(state.x, ys[yi + 1], 'v');
  }
  return undefined;
}

function validEndStubs(source: Point, sourceStub: Point, targetStub: Point, target: Point, request: RouteRequest) {
  const sourceObstacles = request.obstacles.filter((obstacle) => obstacle.id !== request.sourceId);
  const targetObstacles = request.obstacles.filter((obstacle) => obstacle.id !== request.targetId);
  return !segmentBlocked(source, sourceStub, sourceObstacles)
    && !segmentBlocked(targetStub, target, targetObstacles);
}

function direct(points: Point[], obstacles: RoutingObstacle[]) {
  const middle = points.slice(1, -1);
  return !polylineIntersectsObstacles(middle, obstacles) ? simplify(points) : undefined;
}

function routeLength(points: Point[]) {
  return points.slice(1).reduce((sum, point, index) => sum + Math.abs(point.x - points[index].x) + Math.abs(point.y - points[index].y), 0);
}

function orthogonalPoints(request: RouteRequest) {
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
      const obstacles = request.obstacles.map((obstacle) => inflate(obstacle, padding));
      const fast = [
        [source, sourceStub, targetStub, target],
        [source, sourceStub, { x: targetStub.x, y: sourceStub.y }, targetStub, target],
        [source, sourceStub, { x: sourceStub.x, y: targetStub.y }, targetStub, target],
      ].map((points) => direct(points, obstacles)).find(Boolean);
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
  for (let distance = 32; distance < total; distance += 8) {
    const point = pointAtDistanceFromEnd(points, distance);
    if (!rectBlocked({ x: point.x - 23, y: point.y - 13, width: 46, height: 26 }, obstacles)) return point;
  }
  return pointAtDistanceFromEnd(points, Math.min(32, total / 2));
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

export function routeCable(request: RouteRequest & { mode: DiagramRouting }): RoutedCable {
  const points = orthogonalPoints(request);
  if (!points) return brokenRoute(request);
  const path = request.mode === 'rounded'
    ? roundedPath(points, request.obstacles.map((obstacle) => inflate(obstacle, 4)))
    : points.map((point, index) => `${index ? 'L' : 'M'}${fmt(point.x)},${fmt(point.y)}`).join(' ');
  return { points, path, badge: badgePoint(points, request.obstacles) };
}
