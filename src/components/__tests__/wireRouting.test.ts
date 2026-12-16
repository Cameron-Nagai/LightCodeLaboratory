import { describe, expect, it } from 'vitest';
import { Position } from '@xyflow/react';
import { DEFAULT_ROUTING, polylineIntersectsObstacles, routeCable, type RouteRequest, type RoutingObstacle } from '../diagram/wireRouting';
import { projectSchema } from '../../types/schemas';
import { testProject } from '../../engine/__tests__/helpers';

const sourceCard: RoutingObstacle = { id: 'source', x: 0, y: 0, width: 160, height: 90 };
const targetCard: RoutingObstacle = { id: 'target', x: 260, y: 260, width: 170, height: 110 };
const endpoints = [sourceCard, targetCard];

function request(obstacles: RoutingObstacle[] = [], overrides: Partial<RouteRequest> = {}): RouteRequest {
  return {
    sourceX: 80,
    sourceY: 90,
    targetX: 345,
    targetY: 260,
    sourcePosition: Position.Bottom,
    targetPosition: Position.Top,
    obstacles: [...endpoints, ...obstacles],
    sourceId: 'source',
    targetId: 'target',
    edgeId: 'edge-a',
    ...overrides,
  };
}

function clearRoute(points: { x: number; y: number }[], obstacles: RoutingObstacle[]) {
  return !polylineIntersectsObstacles(points, obstacles);
}

function orthogonal(points: { x: number; y: number }[]) {
  return points.slice(1).every((point, index) => point.x === points[index].x || point.y === points[index].y);
}

describe('wire routing', () => {
  it('routes an unobstructed orthogonal cable on socket-facing stubs', () => {
    const route = routeCable({ ...request(), mode: 'orthogonal' });
    expect(route.points[0]).toEqual({ x: 80, y: 90 });
    expect(route.points.at(-1)).toEqual({ x: 345, y: 260 });
    expect(route.points[1].x).toBe(80);
    expect(route.points[1].y).toBeGreaterThan(90);
    expect(route.points.at(-2)!.x).toBe(345);
    expect(route.points.at(-2)!.y).toBeLessThan(260);
    expect(orthogonal(route.points)).toBe(true);
    expect(clearRoute(route.points, endpoints)).toBe(true);
    expect(route.path.startsWith('M80,90')).toBe(true);
  });

  it('finds deterministic paths around multiple staggered blockers', () => {
    const blockers = [
      { id: 'left', x: 40, y: 130, width: 130, height: 70 },
      { id: 'right', x: 210, y: 100, width: 180, height: 75 },
      { id: 'lower', x: 180, y: 205, width: 120, height: 42 },
    ];
    const first = routeCable({ ...request(blockers), mode: 'orthogonal' });
    const second = routeCable({ ...request(blockers), mode: 'orthogonal' });
    expect(first.path).toBe(second.path);
    expect(first.points.length).toBeGreaterThan(3);
    expect(clearRoute(first.points, [...endpoints, ...blockers])).toBe(true);
    expect(orthogonal(first.points)).toBe(true);
  });

  it('threads a narrow gap instead of crossing either blocker', () => {
    const blockers = [
      { id: 'divider-left', x: 0, y: 110, width: 165, height: 120 },
      { id: 'divider-right', x: 181, y: 110, width: 249, height: 120 },
      { id: 'wall-left', x: -20, y: 0, width: 20, height: 400 },
      { id: 'wall-right', x: 430, y: 0, width: 20, height: 400 },
    ];
    const route = routeCable({ ...request(blockers), mode: 'orthogonal' });
    expect(clearRoute(route.points, [...endpoints, ...blockers])).toBe(true);
    expect(route.points.slice(1).some((point, index) => {
      const before = route.points[index];
      return point.x === before.x && point.x >= 165 && point.x <= 181
        && Math.min(before.y, point.y) < 230 && Math.max(before.y, point.y) > 110;
    })).toBe(true);
  });

  it('respects right-side injection targets', () => {
    const route = routeCable({
      ...request([], { targetX: 430, targetY: 315, targetPosition: Position.Right }),
      mode: 'orthogonal',
    });
    expect(route.points.at(-1)).toEqual({ x: 430, y: 315 });
    expect(route.points.at(-2)!.x).toBeGreaterThan(430);
    expect(route.points.at(-2)!.y).toBe(315);
    expect(orthogonal(route.points)).toBe(true);
    expect(clearRoute(route.points, endpoints)).toBe(true);
  });

  it('routes bottom-to-bottom ground bonds without entering either card', () => {
    const route = routeCable({
      ...request([], { targetX: 345, targetY: 370, targetPosition: Position.Bottom }),
      mode: 'orthogonal',
    });
    expect(route.points[1].y).toBeGreaterThan(90);
    expect(route.points.at(-2)!.y).toBeGreaterThan(370);
    expect(route.points.at(-2)!.x).toBe(345);
    expect(clearRoute(route.points, endpoints)).toBe(true);
  });

  it('updates when a blocker moves into the prior route', () => {
    const before = routeCable({ ...request(), mode: 'orthogonal' });
    const movedBlocker = { id: 'blocker', x: 110, y: 120, width: 120, height: 110 };
    const after = routeCable({ ...request([movedBlocker]), mode: 'orthogonal' });
    expect(after.path).not.toBe(before.path);
    expect(clearRoute(after.points, [...endpoints, movedBlocker])).toBe(true);
  });

  it('uses bounded rounded corners without entering unrelated cards', () => {
    const blocker = { id: 'blocker', x: 125, y: 120, width: 120, height: 105 };
    const route = routeCable({ ...request([blocker]), mode: 'rounded' });
    expect(route.path).toContain('Q');
    expect(orthogonal(route.points)).toBe(true);
    expect(clearRoute(route.points, [...endpoints, blocker])).toBe(true);
  });

  it('uses a close blocker without allowing a too-long endpoint stub through it', () => {
    const blocker = { id: 'close', x: 60, y: 112, width: 170, height: 105 };
    const route = routeCable({ ...request([blocker]), mode: 'orthogonal' });
    expect(route.broken).not.toBe(true);
    expect(clearRoute(route.points, [...endpoints, blocker])).toBe(true);
  });

  it('keeps paired positive and negative cables in different deterministic lanes', () => {
    const blocker = { id: 'corridor', x: 120, y: 118, width: 130, height: 110 };
    const positive = routeCable({ ...request([blocker], { edgeId: 'pair-power' }), mode: 'orthogonal' });
    const negative = routeCable({ ...request([blocker], { sourceX: 89, targetX: 354, edgeId: 'pair-power', laneBias: 1 }), mode: 'orthogonal' });
    expect(negative.path).not.toBe(positive.path);
    expect(clearRoute(positive.points, [...endpoints, blocker])).toBe(true);
    expect(clearRoute(negative.points, [...endpoints, blocker])).toBe(true);
  });

  it('returns visibly disconnected terminal stubs when a cable is truly enclosed', () => {
    const box = [
      { id: 'wall-top', x: -12, y: -12, width: 184, height: 12 },
      { id: 'wall-bottom', x: -12, y: 92, width: 184, height: 12 },
      { id: 'wall-left', x: -12, y: -12, width: 12, height: 116 },
      { id: 'wall-right', x: 160, y: -12, width: 12, height: 116 },
    ];
    const route = routeCable({ ...request(box), mode: 'orthogonal' });
    expect(route.broken).toBe(true);
    expect(route.points[0]).toEqual({ x: 80, y: 90 });
    expect(route.points.at(-1)).toEqual({ x: 345, y: 260 });
    expect(route.path.match(/M/g)).toHaveLength(2);
    expect(route.path).toContain('M80,90');
  });

  it('round-trips the project setting while legacy projects resolve to the orthogonal default', () => {
    const legacy = testProject();
    expect(legacy.diagramRouting).toBeUndefined();
    const parsedLegacy = projectSchema.parse(JSON.parse(JSON.stringify(legacy)));
    expect(parsedLegacy.diagramRouting ?? DEFAULT_ROUTING).toBe('orthogonal');
    const rounded = projectSchema.parse(JSON.parse(JSON.stringify({ ...legacy, diagramRouting: 'rounded' })));
    expect(rounded.diagramRouting).toBe('rounded');
    const classic = projectSchema.parse(JSON.parse(JSON.stringify({ ...legacy, diagramRouting: 'classic' })));
    expect(classic.diagramRouting).toBe('classic');
  });
});
