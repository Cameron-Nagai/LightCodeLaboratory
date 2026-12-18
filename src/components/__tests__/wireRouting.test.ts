import { describe, expect, it } from 'vitest';
import { Position } from '@xyflow/react';
import { DEFAULT_ROUTING, polylineIntersectsObstacles, routeCable, routeCables, type RouteRequest, type RoutedCable, type RoutingObstacle } from '../diagram/wireRouting';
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

describe('parallel cable spacing', () => {
  const distro: RoutingObstacle = { id: 'distro', x: 0, y: 0, width: 160, height: 120 };
  const bank: RoutingObstacle = { id: 'bank', x: 340, y: 0, width: 160, height: 220 };
  const outputYs = [15, 30, 45, 60, 75, 90];
  const inputYs = [110, 122, 134, 146, 158, 170];

  function fanoutRequests(obstacles: RoutingObstacle[] = [], overrides: Partial<RouteRequest> = {}) {
    return outputYs.map((y, index) => ({
      sourceX: 160,
      sourceY: y,
      targetX: 340,
      targetY: inputYs[index],
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      sourceId: 'distro',
      targetId: 'bank',
      obstacles: [distro, bank, ...obstacles],
      edgeId: `out-${index}`,
      ...overrides,
    }));
  }

  type Segment = [{ x: number; y: number }, { x: number; y: number }];
  function segmentsOf(route: RoutedCable): Segment[] {
    return route.points.slice(1).map((point, index) => [route.points[index], point]);
  }

  function overlaps(a1: number, a2: number, b1: number, b2: number) {
    return Math.max(Math.min(a1, a2), Math.min(b1, b2)) < Math.min(Math.max(a1, a2), Math.max(b1, b2));
  }

  function expectSpaced(routes: RoutedCable[], interiorOnly = false) {
    const of = (route: RoutedCable) => {
      const segments = segmentsOf(route);
      return interiorOnly ? segments.slice(1, -1) : segments;
    };
    for (let first = 0; first < routes.length; first += 1) {
      for (let second = first + 1; second < routes.length; second += 1) {
        for (const a of of(routes[first])) {
          for (const b of of(routes[second])) {
            if (a[0].y === a[1].y && b[0].y === b[1].y && overlaps(a[0].x, a[1].x, b[0].x, b[1].x)) {
              expect(Math.abs(a[0].y - b[0].y)).toBeGreaterThanOrEqual(12);
            }
            if (a[0].x === a[1].x && b[0].x === b[1].x && overlaps(a[0].y, a[1].y, b[0].y, b[1].y)) {
              expect(Math.abs(a[0].x - b[0].x)).toBeGreaterThanOrEqual(12);
            }
          }
        }
      }
    }
  }

  it.each(['orthogonal', 'rounded'] as const)('spaces six overlapping distro outputs at least 12 units apart in %s mode', (mode) => {
    const requests = fanoutRequests();
    const routes = routeCables(requests, mode);
    expect(routes.size).toBe(6);
    for (const request of requests) {
      const route = routes.get(request.edgeId)!;
      expect(route.broken).not.toBe(true);
      expect(route.points[0]).toEqual({ x: request.sourceX, y: request.sourceY });
      expect(route.points.at(-1)).toEqual({ x: request.targetX, y: request.targetY });
      expect(orthogonal(route.points)).toBe(true);
      expect(clearRoute(route.points, [distro, bank])).toBe(true);
    }
    expectSpaced([...routes.values()]);
    if (mode === 'rounded') {
      for (const route of routes.values()) expect(route.path).toContain('Q');
    }
  });

  it.each(['orthogonal', 'rounded'] as const)('produces identical routes when the request order is reversed in %s mode', (mode) => {
    const requests = fanoutRequests();
    const forward = routeCables(requests, mode);
    const reversed = routeCables([...requests].reverse(), mode);
    for (const request of requests) {
      expect(reversed.get(request.edgeId)!.path).toBe(forward.get(request.edgeId)!.path);
    }
  });

  it('mirrors the same spacing for left-going vertical lanes', () => {
    const west: RoutingObstacle = { id: 'west', x: -340, y: 0, width: 160, height: 220 };
    const requests = outputYs.map((y, index) => ({
      sourceX: 0,
      sourceY: y,
      targetX: -180,
      targetY: inputYs[index],
      sourcePosition: Position.Left,
      targetPosition: Position.Right,
      sourceId: 'distro',
      targetId: 'west',
      obstacles: [distro, west],
      edgeId: `west-${index}`,
    }));
    const routes = routeCables(requests, 'orthogonal');
    for (const request of requests) {
      const route = routes.get(request.edgeId)!;
      expect(route.broken).not.toBe(true);
      expect(route.points[0]).toEqual({ x: 0, y: request.sourceY });
      expect(route.points.at(-1)).toEqual({ x: -180, y: request.targetY });
      expect(orthogonal(route.points)).toBe(true);
      expect(clearRoute(route.points, [distro, west])).toBe(true);
    }
    expectSpaced([...routes.values()]);
  });

  it('falls back to a valid route when lanes are too cramped to space', () => {
    const walls = [
      { id: 'wall-top', x: 170, y: 0, width: 160, height: 95 },
      { id: 'wall-bottom', x: 170, y: 125, width: 160, height: 95 },
    ];
    const routes = routeCables(fanoutRequests(walls), 'orthogonal');
    expect(routes.size).toBe(6);
    for (const request of fanoutRequests(walls)) {
      const route = routes.get(request.edgeId)!;
      expect(route.points[0]).toEqual({ x: request.sourceX, y: request.sourceY });
      expect(route.points.at(-1)).toEqual({ x: request.targetX, y: request.targetY });
      expect(clearRoute(route.points, [distro, bank, ...walls])).toBe(true);
    }
  });

  it.each(['orthogonal', 'rounded'] as const)('spaces ten bottom-to-top trunks whose socket pairs sit 9 apart in %s mode', (mode) => {
    const topCard: RoutingObstacle = { id: 'top', x: 40, y: 0, width: 240, height: 110 };
    const bottomCard: RoutingObstacle = { id: 'bottom', x: 40, y: 330, width: 240, height: 120 };
    const requests = Array.from({ length: 10 }, (_, index) => ({
      sourceX: 80 + index * 9,
      sourceY: 110,
      targetX: 170 + index * 9,
      targetY: 330,
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      sourceId: 'top',
      targetId: 'bottom',
      obstacles: [topCard, bottomCard],
      edgeId: `drop-${index}`,
    }));
    const routes = routeCables(requests, mode);
    expect(routes.size).toBe(10);
    for (const request of requests) {
      const route = routes.get(request.edgeId)!;
      expect(route.broken).not.toBe(true);
      expect(route.points[0]).toEqual({ x: request.sourceX, y: request.sourceY });
      expect(route.points.at(-1)).toEqual({ x: request.targetX, y: request.targetY });
      expect(orthogonal(route.points)).toBe(true);
      expect(clearRoute(route.points, [topCard, bottomCard])).toBe(true);
    }
    // Terminal stubs inherit the 9-unit socket pitch; interior trunks must still separate.
    expectSpaced([...routes.values()], true);
  });

  it.each(['orthogonal', 'rounded'] as const)('keeps straight and turning cables valid when they share an exact source in %s mode', (mode) => {
    const near: RoutingObstacle = { id: 'near', x: 300, y: 20, width: 160, height: 220 };
    const requests = [60, 140, 220].map((targetY, index) => ({
      sourceX: 160,
      sourceY: 60,
      targetX: 300,
      targetY,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      sourceId: 'distro',
      targetId: 'near',
      obstacles: [distro, near],
      edgeId: `shared-${index}`,
    }));
    const routes = routeCables(requests, mode);
    const straight = routes.get('shared-0')!;
    expect(straight.points).toEqual([{ x: 160, y: 60 }, { x: 300, y: 60 }]);
    for (const request of requests) {
      const route = routes.get(request.edgeId)!;
      expect(route.broken).not.toBe(true);
      expect(route.points[0]).toEqual({ x: request.sourceX, y: request.sourceY });
      expect(route.points.at(-1)).toEqual({ x: request.targetX, y: request.targetY });
      expect(orthogonal(route.points)).toBe(true);
      expect(clearRoute(route.points, [distro, near])).toBe(true);
    }
  });

  it('leaves already-clear distant runs on their standalone paths', () => {
    const requests = [
      {
        sourceX: 100, sourceY: 0, targetX: 400, targetY: 500,
        sourcePosition: Position.Bottom, targetPosition: Position.Top,
        obstacles: [] as RoutingObstacle[], edgeId: 'far-a',
      },
      {
        sourceX: 80, sourceY: 200, targetX: 380, targetY: 500,
        sourcePosition: Position.Bottom, targetPosition: Position.Top,
        obstacles: [] as RoutingObstacle[], edgeId: 'far-b',
      },
    ];
    const batched = routeCables(requests, 'orthogonal');
    for (const request of requests) {
      const standalone = routeCables([request], 'orthogonal').get(request.edgeId)!;
      expect(batched.get(request.edgeId)!.path).toBe(standalone.path);
    }
  });

  it('ignores enclosed requests without disturbing the other lanes', () => {
    const requests = fanoutRequests();
    const boxed: RouteRequest & { edgeId: string } = {
      sourceX: 80,
      sourceY: 90,
      targetX: 345,
      targetY: 260,
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      sourceId: 'source',
      targetId: 'target',
      edgeId: 'boxed',
      obstacles: [
        ...endpoints,
        { id: 'wall-top', x: -12, y: -12, width: 184, height: 12 },
        { id: 'wall-bottom', x: -12, y: 92, width: 184, height: 12 },
        { id: 'wall-left', x: -12, y: -12, width: 12, height: 116 },
        { id: 'wall-right', x: 160, y: -12, width: 12, height: 116 },
      ],
    };
    const routes = routeCables([...requests, boxed], 'orthogonal');
    expect(routes.get('boxed')!.broken).toBe(true);
    expect(routes.size).toBe(7);
    expectSpaced(requests.map((request) => routes.get(request.edgeId)!));
  });
});
