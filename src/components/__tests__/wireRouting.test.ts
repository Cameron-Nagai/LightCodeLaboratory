import { describe, expect, it } from 'vitest';
import { Position } from '@xyflow/react';
import { DEFAULT_ROUTING, injectionPairOffsets, PAIR_GAP, polylineIntersectsObstacles, routeCable, routeCables, type RouteRequest, type RoutedCable, type RoutingObstacle } from '../diagram/wireRouting';
import { projectSchema } from '../../types/schemas';
import { testProject } from '../../engine/__tests__/helpers';

const sourceCard: RoutingObstacle = { id: 'source', x: 0, y: 0, width: 160, height: 90 };
const targetCard: RoutingObstacle = { id: 'target', x: 260, y: 260, width: 170, height: 110 };
const endpoints = [sourceCard, targetCard];

it('turns the inner AC lead below the outer lead on both sides of a mains card', () => {
  for (const sign of [-1, 1]) {
    const routes = routeCables([1, 2].map(i => ({
      edgeId: String(i), sourceId: 'mains:one', sourceX: sign * i * 40, sourceY: 80,
      targetX: sign * i * 240, targetY: 400, obstacles: [],
      sourcePosition: Position.Bottom, targetPosition: Position.Top,
    })), 'orthogonal');
    expect(routes.get('1')!.points[1].y).toBeGreaterThan(routes.get('2')!.points[1].y);
  }
});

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

// Check the actual paths, including overlaps and corner touches, not just crossing marks.
function expectDisjoint(routes: RoutedCable[]) {
  const segments = routes.flatMap(({ points }, wire) => points.slice(1).map((b, i) => ({ wire, a: points[i], b })));
  for (const { wire, a, b } of segments) {
    const touching = segments.filter(({ wire: other, a: c, b: d }) => other > wire
      && Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) <= Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x))
      && Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) <= Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)));
    expect(touching).toEqual([]);
  }
}

describe('PWM decoder routing', () => {
  function panelStacks(mirror: boolean) {
    const decoder = { id: 'decoder:stage', x: 340, y: 35, width: 476, height: 126 };
    const panels = [[207, 228], [199, 378], [190, 520], [190, 653],
      [715, 262], [732, 428], [732, 562], [732, 695]].map(([x, y], i) => ({
      id: `pwmLed:${i}`, x: mirror ? 2 * 578 - x - 204 : x, y: y + 7, width: 204, height: 110,
    }));
    const obstacles = [decoder, ...panels];
    return panels.map((card, i) => ({
      edgeId: `lead-${i}`, sourceId: decoder.id, sourceX: mirror ? 736 - i * 53 : 420 + i * 53, sourceY: 168,
      targetId: card.id, targetX: card.x + card.width / 2, targetY: card.y - 7, obstacles,
    }));
  }

  it.each(['orthogonal', 'rounded'] as const)('fans eight outputs around two tight panel stacks without crossings (%s)', mode => {
    for (const mirror of [false, true]) {
      const wires = panelStacks(mirror);
      const routes = routeCables(wires, mode);
      const reversed = routeCables([...wires].reverse(), mode);
      expectDisjoint([...routes.values()]);
      for (const { edgeId, sourceX, sourceY, targetX, targetY, obstacles } of wires) {
        const route = routes.get(edgeId)!;
        expect(route.broken).not.toBe(true);
        expect(route.path).toBe(reversed.get(edgeId)!.path);
        expect(route.points[0]).toEqual({ x: sourceX, y: sourceY });
        expect(route.points.at(-1)).toEqual({ x: targetX, y: targetY });
        expect(orthogonal(route.points)).toBe(true);
        expect(clearRoute(route.points, obstacles)).toBe(true);
        expect(route.points.length).toBeLessThanOrEqual(6);
        const { x, y } = route.badge;
        expect(obstacles.some(card => x + 23 > card.x && x - 23 < card.x + card.width
          && y + 13 > card.y && y - 13 < card.y + card.height)).toBe(false);
        for (const [id, other] of routes) {
          if (id !== edgeId) expect(clearRoute(other.points, [{ id: edgeId, x: x - 23, y: y - 13, width: 46, height: 26 }])).toBe(true);
        }
      }
    }
  });

  it('falls back around an obstacle in the outside lane without losing any leads', () => {
    const blocker = { id: 'neighbor', x: 945, y: 320, width: 110, height: 85 };
    const wires = panelStacks(false).map(w => ({ ...w, obstacles: [...w.obstacles, blocker] }));
    for (const route of routeCables(wires, 'orthogonal').values()) {
      expect(route.broken).not.toBe(true);
      expect(clearRoute(route.points, wires[0].obstacles)).toBe(true);
    }
  });
});

describe('DMX decoder chains', () => {
  it.each(['orthogonal', 'rounded'] as const)('keeps the row return out of the PWM bundles and clears the intervening DMX links (%s)', mode => {
    const obstacles: RoutingObstacle[] = [];
    const wires: (RouteRequest & { edgeId: string })[] = [];
    const boards = Array.from({ length: 8 }, (_, i) => ({
      id: `decoder:${i}`, x: 190 + i % 4 * 700, y: 265 + Math.floor(i / 4) * 1050 - i % 4 * 7, width: 570, height: 160,
    }));
    for (const [i, board] of boards.entries()) {
      obstacles.push(board);
      for (let pin = 0; pin < 8; pin++) {
        const id = `pwmLed:${i}-${pin}`;
        const x = board.x + (pin < 4 ? 0 : 285);
        const y = board.y + 250 + pin % 4 * 173;
        obstacles.push({ id, x, y, width: 244, height: 140 });
        wires.push({ edgeId: id, sourceId: board.id, targetId: id, obstacles,
          sourceX: board.x + 95 + pin * 63, sourceY: board.y + 166, targetX: x + 122, targetY: y - 7 });
      }
      if (!i) continue;
      const previous = boards[i - 1];
      wires.push({ edgeId: `dmx:${i}`, sourceId: previous.id, targetId: board.id, obstacles, isData: true, isDmx: true,
        sourceX: previous.x + 33, sourceY: previous.y + 166, targetX: board.x + 428, targetY: board.y - 7 });
    }
    const routes = routeCables(wires, mode);
    const back = routes.get('dmx:4')!;
    expect(back.broken).not.toBe(true);
    expect(clearRoute(back.points, obstacles)).toBe(true);
    expect(back.points.length).toBeLessThanOrEqual(6);
    for (const [id, route] of routes) {
      // The next lead doubles back over its own decoder. Allow that one
      // signal crossing, but never cut through the eight PWM outputs.
      if (id !== 'dmx:4' && id !== 'dmx:5') expectDisjoint([back, route]);
      if (id.startsWith('pwmLed:')) expectDisjoint([routes.get('dmx:5')!, route]);
    }
    expect(routeCables(wires.reverse(), mode).get('dmx:4')!.path).toBe(back.path);
    const trunk = back.points[2];
    obstacles.push({ id: 'blocker', x: trunk.x - 30, y: 615, width: 60, height: 80 });
    const detour = routeCables(wires, mode).get('dmx:4')!;
    expect(detour.broken).not.toBe(true);
    expect(clearRoute(detour.points, obstacles)).toBe(true);
  });
});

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

  it.each(['orthogonal', 'rounded'] as const)('keeps the AC fan nested when a controller blocks a lower PSU (%s)', mode => {
    for (const sign of [-1, 1]) {
      const main = { id: 'mains:one', x: -122, y: 0, width: 244, height: 142 };
      const load = (id: string, x: number, y: number) => ({ id, x: sign * x - 122, y, width: 244, height: 158 });
      const supplies = [load('psu:1', -230, 643), load('psu:2', 231, 682), load('psu:3', 721, 792)];
      const controllers = [load('controller:a', 561, 322), load('controller:b', 831, 311)];
      const obstacles = [main, ...supplies, ...controllers];
      // During a drag the old sockets can still be in use until the editor reorders the taps.
      for (const taps of [[...supplies, ...controllers], [supplies[0], supplies[1], controllers[0], supplies[2], controllers[1]]]) {
        const wires = taps.map((card, i) => ({
          edgeId: card.id, sourceId: main.id, targetId: card.id, obstacles,
          sourceX: sign * (i - 2.5) * 37, sourceY: 149, targetX: card.x + 122, targetY: card.y - 7,
        }));
        const routes = routeCables(wires, mode);
        const reversed = routeCables([...wires].reverse(), mode);
        const fan = wires.map(({ edgeId, sourceX, sourceY, targetX, targetY }) => {
          const route = routes.get(edgeId)!;
          expect(route.broken).not.toBe(true);
          expect(route.path).toEqual(reversed.get(edgeId)!.path);
          expect(route.points[0]).toEqual({ x: sourceX, y: sourceY });
          expect(route.points.at(-1)).toEqual({ x: targetX, y: targetY });
          expect(orthogonal(route.points)).toBe(true);
          expect(clearRoute(route.points, obstacles)).toBe(true);
          expect(targetY - route.points.at(-2)!.y).toBeGreaterThanOrEqual(48);
          return route;
        });
        expectDisjoint(fan);
        expectSpaced(fan);
        expect(routes.get('psu:3')!.points).toHaveLength(6);
        const bends = fan.slice(1).map(route => route.points[1].y);
        expect(bends[0]).toBeLessThan(controllers[1].y);
        expect(bends.slice(1).map((y, i) => bends[i] - y)).toEqual([12, 12, 12]);
      }
    }
  });

  it.each(['orthogonal', 'rounded'] as const)('keeps multi-row AC drops in separate aisles without displacing the local wiring (%s)', mode => {
    const obstacles = [0, 1, 2].flatMap(row => [
      { id: `psu:${row}`, x: 300 - row * 20, y: 500 + row * 1200, width: 244, height: 142 },
      { id: `decoder:${row}`, x: 220 - row * 20, y: 740 + row * 1200, width: 572, height: 160 },
      { id: `pwmLed:${row}`, x: 200 - row * 20, y: 960 + row * 1200, width: 244, height: 600 },
    ]);
    const feeds = [2, 1, 0].map((row, i) => ({
      sourceId: 'mains:one', sourceX: 20 + i * 32, sourceY: 100,
      edgeId: `ac:${row}`, targetId: `psu:${row}`, targetX: 422 - row * 20, targetY: 493 + row * 1200, obstacles,
    }));
    const local = { edgeId: 'local', sourceId: 'decoder:0', sourceX: 322, sourceY: 907,
      targetId: 'pwmLed:0', targetX: 322, targetY: 953, obstacles };
    const routes = routeCables([...feeds, local], mode);
    const reversed = routeCables([local, ...feeds.reverse()], mode);
    expect(routes.get('local')).toEqual(routeCables([local], mode).get('local'));
    const paths = feeds.map(({ edgeId, targetY }) => {
      const route = routes.get(edgeId)!;
      expect(route.broken).not.toBe(true);
      expect(route.path).toEqual(reversed.get(edgeId)!.path);
      expect(clearRoute(route.points, obstacles)).toBe(true);
      expect(route.points[1].y).toBeLessThan(200);
      expect(targetY - route.points.at(-2)!.y).toBeGreaterThanOrEqual(48);
      return route;
    });
    expectSpaced(paths);
    expectDisjoint(paths);
  });

  it('keeps a clear AC drop simple and falls back safely if the turn into the PSU is blocked', () => {
    const wire = { sourceId: 'mains:one', edgeId: 'ac', sourceX: 100, sourceY: 100, targetX: 480, targetY: 560 };
    const controller = { id: 'controller:one', x: 490, y: 225, width: 225, height: 150 };
    const clear = routeCables([{ ...wire, obstacles: [controller] }], 'orthogonal').get('ac')!;
    expect(clear.points).toHaveLength(4);
    expect(clear.points[1].y).toBeLessThan(controller.y);

    const obstacles = [{ ...controller, x: 340 }, { id: 'wall', x: 300, y: 380, width: 40, height: 145 }];
    const fallback = routeCables([{ ...wire, obstacles }], 'rounded').get('ac')!;
    expect(fallback.broken).not.toBe(true);
    expect(orthogonal(fallback.points)).toBe(true);
    expect(clearRoute(fallback.points, obstacles)).toBe(true);
    expect(fallback.points.at(-1)).toEqual({ x: wire.targetX, y: wire.targetY });
  });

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

describe('injection pair routing', () => {
  function injectionPair(id: string, base: Partial<RouteRequest> & { sourceX: number; sourceY: number; targetX: number; targetY: number }) {
    const sourcePosition = base.sourcePosition ?? Position.Bottom;
    const targetPosition = base.targetPosition ?? Position.Right;
    const offsets = injectionPairOffsets(sourcePosition, targetPosition);
    const shared = { obstacles: [] as RoutingObstacle[], sourcePosition, targetPosition, ...base };
    const key = `pair:${id}`;
    const positive: RouteRequest & { edgeId: string } = {
      ...shared, edgeId: `${id}+`, injectionPairKey: key, injectionPairRole: 'positive',
    };
    const negative: RouteRequest & { edgeId: string } = {
      ...shared, edgeId: `${id}-`, injectionPairKey: key, injectionPairRole: 'negative',
      sourceX: base.sourceX + offsets.source.x, sourceY: base.sourceY + offsets.source.y,
      targetX: base.targetX + offsets.target.x, targetY: base.targetY + offsets.target.y,
    };
    return { positive, negative };
  }

  // Every negative segment is its positive counterpart shifted PAIR_GAP along the
  // right normal (dy,-dx) of the segment's direction.
  function expectPairOffset(positive: { x: number; y: number }[], negative: { x: number; y: number }[]) {
    expect(negative.length).toBe(positive.length);
    for (let index = 0; index < positive.length - 1; index += 1) {
      const a = positive[index];
      const b = positive[index + 1];
      if (a.y === b.y && a.x !== b.x) {
        const delta = -Math.sign(b.x - a.x) * PAIR_GAP;
        expect(negative[index].y - a.y).toBe(delta);
        expect(negative[index + 1].y - b.y).toBe(delta);
      } else if (a.x === b.x && a.y !== b.y) {
        const delta = Math.sign(b.y - a.y) * PAIR_GAP;
        expect(negative[index].x - a.x).toBe(delta);
        expect(negative[index + 1].x - b.x).toBe(delta);
      } else {
        throw new Error('non-orthogonal positive segment');
      }
    }
  }

  // 12-unit clearance between parallel overlapping segments of different pairs.
  function overlaps(a1: number, a2: number, b1: number, b2: number) {
    return Math.max(Math.min(a1, a2), Math.min(b1, b2)) < Math.min(Math.max(a1, a2), Math.max(b1, b2));
  }

  function expectCrossPairGap(first: { x: number; y: number }[], second: { x: number; y: number }[]) {
    for (let a = 0; a < first.length - 1; a += 1) {
      for (let b = 0; b < second.length - 1; b += 1) {
        const a1 = first[a];
        const a2 = first[a + 1];
        const b1 = second[b];
        const b2 = second[b + 1];
        if (a1.y === a2.y && b1.y === b2.y && a1.x !== a2.x && b1.x !== b2.x) {
          if (overlaps(a1.x, a2.x, b1.x, b2.x)) expect(Math.abs(a1.y - b1.y)).toBeGreaterThanOrEqual(12);
        }
        if (a1.x === a2.x && b1.x === b2.x && a1.y !== a2.y && b1.y !== b2.y) {
          if (overlaps(a1.y, a2.y, b1.y, b2.y)) expect(Math.abs(a1.x - b1.x)).toBeGreaterThanOrEqual(12);
        }
      }
    }
  }

  it.each(['orthogonal', 'rounded'] as const)('routes alternating receiver power and data to four strips without crossings (%s)', mode => {
    const receiver = { id: 'receiver:1', x: 300, y: 0, width: 344, height: 140 };
    const strips = [40, 352, 633, 914].map((x, i) => ({ id: `run:${i}`, x, y: 490, width: 244, height: 160 }));
    const obstacles = [receiver, ...strips];
    const requests = strips.flatMap((strip, i) => {
      const base = { sourceId: receiver.id, targetId: strip.id, sourceX: 334 + i * 79, sourceY: 140,
        targetX: strip.x + 65, targetY: strip.y, targetPosition: Position.Top, obstacles };
      const pair = injectionPair(`p${i}`, base);
      return [pair.positive, pair.negative, { ...base, edgeId: `d${i}`, isData: true, sourceX: base.sourceX + 40, targetX: strip.x + 179 }];
    });
    const routes = routeCables(requests, mode);
    const reverse = routeCables([...requests].reverse(), mode);
    for (const { edgeId } of requests) {
      const route = routes.get(edgeId)!;
      expect(route.broken).not.toBe(true);
      expect(route.path).toBe(reverse.get(edgeId)!.path);
      expect(route.crossings ?? []).toEqual([]);
      expect(route.points.at(-1)!.y - route.points.at(-2)!.y).toBeGreaterThanOrEqual(48);
    }
    for (let i = 0; i < 4; i++) {
      const positive = routes.get(`p${i}+`)!.points;
      const negative = routes.get(`p${i}-`)!.points;
      expectPairOffset(positive, negative);
      expectCrossPairGap(positive, routes.get(`d${i}`)!.points);
      expectCrossPairGap(negative, routes.get(`d${i}`)!.points);
    }
    const blocker = { id: 'other', x: 780, y: 153, width: 55, height: 90 };
    const detour = routeCables(requests.map(r => ({ ...r, obstacles: [...obstacles, blocker] })), mode);
    for (const { edgeId } of requests) {
      const path = detour.get(edgeId)!;
      expect(path.broken).not.toBe(true);
      expect(clearRoute(path.points, [blocker])).toBe(true);
    }
  });

  function stackedPanels(reverse = false) {
    const board = { id: reverse ? 'controller:1' : 'receiver:1', x: 0, y: 0, width: 344, height: 160 };
    const panels = [0, 80, 150, 250].map((x, i) => ({
      id: `run:${i}`, x: reverse ? 100 - x : x, y: 330 + 320 * i, width: 244, height: 216,
    }));
    const obstacles = [board, ...panels];
    return panels.flatMap((panel, i) => {
      const base = {
        sourceId: board.id, targetId: panel.id, sourceX: 34 + (reverse ? 3 - i : i) * 79, sourceY: board.height + 7,
        targetX: panel.x + 65, targetY: panel.y - 7, targetPosition: Position.Top, obstacles,
      };
      const pair = injectionPair(`p${i}`, base);
      return [pair.positive, pair.negative, { ...base, edgeId: `d${i}`, isData: true, sourceX: base.sourceX + 40, targetX: panel.x + 179 }];
    });
  }

  it.each(['orthogonal', 'rounded'] as const)('keeps power pairs and data in socket order around staggered panels (%s)', mode => {
    for (const reverse of [false, true]) {
      const requests = stackedPanels(reverse);
      const routes = routeCables(requests, mode);
      const reversed = routeCables([...requests].reverse(), mode);
      for (const { edgeId, sourceX, sourceY, targetX, targetY, obstacles } of requests) {
        const route = routes.get(edgeId)!;
        expect(route.broken).not.toBe(true);
        expect(route.path).toBe(reversed.get(edgeId)!.path);
        expect(route.points[0]).toEqual({ x: sourceX, y: sourceY });
        expect(route.points.at(-1)).toEqual({ x: targetX, y: targetY });
        expect(targetY - route.points.at(-2)!.y).toBeGreaterThanOrEqual(32);
        expect(orthogonal(route.points)).toBe(true);
        expect(clearRoute(route.points, obstacles)).toBe(true);
      }
      for (let i = 0; i < 4; i++) expectPairOffset(routes.get(`p${i}+`)!.points, routes.get(`p${i}-`)!.points);
      expectDisjoint([...routes.values()]);
    }
  });

  it('reroutes a stack when another card blocks its side lanes', () => {
    const blocker = { id: 'other', x: 250, y: 390, width: 70, height: 100 };
    const requests = stackedPanels().map(r => ({ ...r, obstacles: [...r.obstacles, blocker] }));
    const routes = routeCables(requests, 'orthogonal');
    for (const { edgeId, obstacles } of requests) {
      const route = routes.get(edgeId)!;
      expect(route.broken).not.toBe(true);
      expect(clearRoute(route.points, obstacles)).toBe(true);
    }
  });

  it.each(['orthogonal', 'rounded'] as const)('nests dense distro feeds without crossing output 3 over later outputs (%s)', (mode) => {
    const board = { id: 'distro:2', x: 0, y: 0, width: 250, height: 140 };
    const targets = [-320, 26, 355, 685, 1015, 1345, 1675, 2005];
    const cards = targets.map((x, i) => ({ id: `run:${i}`, x: x - 60, y: 740, width: 240, height: 200 }));
    const pairs = targets.map((targetX, i) => injectionPair(`output-${i + 1}`, {
      sourceX: 20 + i * 18, sourceY: 140, sourceId: board.id,
      targetX, targetY: 740, targetId: cards[i].id, targetPosition: Position.Top,
      obstacles: [board, ...cards],
    }));
    const requests = pairs.flatMap(({ positive, negative }) => [positive, negative]);
    const routes = routeCables(requests, mode);
    const bends = pairs.map(({ positive, negative }) => {
      const pos = routes.get(positive.edgeId)!.points;
      const neg = routes.get(negative.edgeId)!.points;
      expectPairOffset(pos, neg);
      expect(pos).toHaveLength(4);
      return [pos[1].y, neg[1].y];
    });
    // Outward sockets turn first, leaving both leads clear of the next vertical drop.
    expect(bends[1][0] - bends[0][1]).toBeGreaterThanOrEqual(12);
    for (let i = 2; i < pairs.length - 1; i++) {
      expect(bends[i][1] - bends[i + 1][0]).toBeGreaterThanOrEqual(12);
    }
  });

  it.each(['orthogonal', 'rounded'] as const)('offsets the paired negative perpendicular at both ends for bottom-to-right routes (%s)', (mode) => {
    const { positive, negative } = injectionPair('inj', {
      sourceX: 100, sourceY: 40, sourceId: 'psu',
      targetX: 320, targetY: 120, targetId: 'run',
      sourcePosition: Position.Bottom, targetPosition: Position.Right,
    });
    const routes = routeCables([positive, negative], mode);
    const pos = routes.get('inj+')!;
    const neg = routes.get('inj-')!;
    expect(pos.broken).not.toBe(true);
    expect(neg.broken).not.toBe(true);
    // Negative anchors sit on the right normal of the outgoing source direction
    // (Bottom -> x+9) and of the incoming target direction (Right -> y+9).
    expect(neg.points[0]).toEqual({ x: 109, y: 40 });
    expect(neg.points.at(-1)).toEqual({ x: 320, y: 129 });
    expect(pos.points[0]).toEqual({ x: 100, y: 40 });
    expect(pos.points.at(-1)).toEqual({ x: 320, y: 120 });
    expect(orthogonal(neg.points)).toBe(true);
    expectPairOffset(pos.points, neg.points);
  });

  it.each(['orthogonal', 'rounded'] as const)('keeps adjacent pairs parallel and spaced around a blocker (%s)', (mode) => {
    const psu: RoutingObstacle = { id: 'psu', x: 0, y: 0, width: 180, height: 40 };
    const run1: RoutingObstacle = { id: 'run-1', x: 300, y: 100, width: 120, height: 60 };
    const run2: RoutingObstacle = { id: 'run-2', x: 210, y: 230, width: 120, height: 60 };
    const blocker: RoutingObstacle = { id: 'blocker', x: 160, y: 80, width: 70, height: 90 };
    const obstacles = [psu, run1, run2, blocker];
    const pairA = injectionPair('a', {
      sourceX: 100, sourceY: 40, sourceId: 'psu', targetX: 420, targetY: 130, targetId: 'run-1',
      obstacles,
    });
    const pairB = injectionPair('b', {
      sourceX: 124, sourceY: 40, sourceId: 'psu', targetX: 330, targetY: 260, targetId: 'run-2',
      obstacles,
    });
    const solo: RouteRequest & { edgeId: string } = {
      sourceX: 60, sourceY: 40, sourceId: 'psu', targetX: 470, targetY: 60, targetId: 'other',
      sourcePosition: Position.Bottom, targetPosition: Position.Top, obstacles, edgeId: 'solo',
    };
    const routes = routeCables([pairA.positive, pairA.negative, pairB.positive, pairB.negative, solo], mode);
    const ids = ['a+', 'a-', 'b+', 'b-', 'solo'];
    for (const id of ids) {
      const route = routes.get(id)!;
      expect(route.broken).not.toBe(true);
      expect(orthogonal(route.points)).toBe(true);
      expect(clearRoute(route.points, [blocker, ...(id.startsWith('a') ? [run2] : [run1])])).toBe(true);
    }
    // Pair members stay a coherent 9-unit offset of each other.
    expectPairOffset(routes.get('a+')!.points, routes.get('a-')!.points);
    expectPairOffset(routes.get('b+')!.points, routes.get('b-')!.points);
    // Different pairs keep the 12-unit lane gap where their trunks overlap.
    expectCrossPairGap(routes.get('a+')!.points, routes.get('b-')!.points);
    expectCrossPairGap(routes.get('a-')!.points, routes.get('b+')!.points);
    expectCrossPairGap(routes.get('a+')!.points, routes.get('b+')!.points);
    expectCrossPairGap(routes.get('a-')!.points, routes.get('b-')!.points);
    expect(routes.get('solo')!.points[0]).toEqual({ x: 60, y: 40 });
    expect(routes.get('solo')!.points.at(-1)).toEqual({ x: 470, y: 60 });
  });

  it.each(['orthogonal', 'rounded'] as const)('separates tight 18-pitch fractional pairs to interior trunks at least 12 apart (%s)', (mode) => {
    const psu: RoutingObstacle = { id: 'psu', x: 0, y: 0, width: 180, height: 40 };
    const run1: RoutingObstacle = { id: 'run-1', x: 300, y: 100, width: 120, height: 60 };
    const run2: RoutingObstacle = { id: 'run-2', x: 210, y: 230, width: 120, height: 60 };
    const obstacles = [psu, run1, run2];
    // Outputs on an 18-unit pitch: adjacent terminal stubs of different pairs sit
    // only 9 apart and are pinned, but interior trunks must still separate.
    const pairA = injectionPair('a', {
      sourceX: 100.5, sourceY: 40, sourceId: 'psu', targetX: 420.5, targetY: 130.5, targetId: 'run-1',
      obstacles,
    });
    const pairB = injectionPair('b', {
      sourceX: 118.5, sourceY: 40, sourceId: 'psu', targetX: 330.25, targetY: 262.75, targetId: 'run-2',
      obstacles,
    });
    const routes = routeCables([pairA.positive, pairA.negative, pairB.positive, pairB.negative], mode);
    for (const id of ['a+', 'a-', 'b+', 'b-']) {
      const route = routes.get(id)!;
      expect(route.broken).not.toBe(true);
      expect(orthogonal(route.points)).toBe(true);
      expect(clearRoute(route.points, [id.startsWith('a') ? run2 : run1])).toBe(true);
    }
    expect(routes.get('a-')!.points[0]).toEqual({ x: 109.5, y: 40 });
    expect(routes.get('a-')!.points.at(-1)).toEqual({ x: 420.5, y: 139.5 });
    expectPairOffset(routes.get('a+')!.points, routes.get('a-')!.points);
    expectPairOffset(routes.get('b+')!.points, routes.get('b-')!.points);
    // Interior segments only — pinned terminal stubs may sit 9 apart across pairs.
    const interior = (points: { x: number; y: number }[]) => points.slice(1, -1);
    for (const a of ['a+', 'a-']) {
      for (const b of ['b+', 'b-']) {
        expectCrossPairGap(interior(routes.get(a)!.points), interior(routes.get(b)!.points));
      }
    }
  });

  it.each(['orthogonal', 'rounded'] as const)('produces the same pair routes regardless of registration order (%s)', (mode) => {
    const { positive, negative } = injectionPair('inj', {
      sourceX: 100, sourceY: 40, sourceId: 'psu', targetX: 320, targetY: 120, targetId: 'run',
      sourcePosition: Position.Bottom, targetPosition: Position.Right,
    });
    const forward = routeCables([positive, negative], mode);
    const reversed = routeCables([negative, positive], mode);
    expect(reversed.get('inj+')!.path).toBe(forward.get('inj+')!.path);
    expect(reversed.get('inj-')!.path).toBe(forward.get('inj-')!.path);
  });

  it.each(['orthogonal', 'rounded'] as const)('routes unpaired injection leads and custom returns independently (%s)', (mode) => {
    const { positive } = injectionPair('lone', {
      sourceX: 100, sourceY: 40, sourceId: 'psu', targetX: 320, targetY: 120, targetId: 'run',
      sourcePosition: Position.Bottom, targetPosition: Position.Right,
    });
    const custom: RouteRequest & { edgeId: string } = {
      sourceX: 100, sourceY: 40, sourceId: 'psu', targetX: 200, targetY: 260, targetId: 'other',
      sourcePosition: Position.Bottom, targetPosition: Position.Top, obstacles: [], edgeId: 'custom',
    };
    const routes = routeCables([positive, custom], mode);
    expect(routes.get('lone+')!.broken).not.toBe(true);
    expect(routes.get('custom')!.broken).not.toBe(true);
    // A positive without a registered negative twin is not treated as a pair.
    const taggedSolo = routeCables([positive], mode);
    const untaggedSolo = routeCables([{ ...positive, injectionPairKey: undefined, injectionPairRole: undefined }], mode);
    expect(taggedSolo.get('lone+')!.path).toBe(untaggedSolo.get('lone+')!.path);
    expect(routes.get('custom')!.points[0]).toEqual({ x: 100, y: 40 });
    expect(routes.get('custom')!.points.at(-1)).toEqual({ x: 200, y: 260 });
  });
});

describe('step-down receiver leads', () => {
  it.each(['orthogonal', 'rounded'] as const)('separates bends at nearly aligned inner terminals (%s)', mode => {
    const shared = { sourceId: 'stepDown:auto', targetId: 'receiver:rx', sourceY: 166, targetY: 253, obstacles: [] };
    const routes = routeCables([
      { ...shared, edgeId: '+', sourceX: -80, targetX: 13 },
      { ...shared, edgeId: '-', sourceX: 16, targetX: 95 },
    ], mode);
    expect(routes.get('+')!.points[1].y - routes.get('-')!.points[1].y).toBeGreaterThanOrEqual(12);
  });
});

describe('data vs power separation', () => {
  type Pt = { x: number; y: number };
  const segments = (points: Pt[]) => points.slice(0, -1).map((a, i) => [a, points[i + 1]] as [Pt, Pt]);

  // No data segment may run parallel to a power segment within 12 units, except
  // overlap confined to the first/last ~8 units of socket proximity.
  function expectDataSeparated(data: Pt[], ...power: Pt[][]) {
    for (const [index, [a, b]] of segments(data).entries()) {
      for (const powerPoints of power) {
        for (const [p, q] of segments(powerPoints)) {
          if (a.y === b.y && p.y === q.y && a.x !== b.x && p.x !== q.x) {
            const lo = Math.max(Math.min(a.x, b.x), Math.min(p.x, q.x));
            const hi = Math.min(Math.max(a.x, b.x), Math.max(p.x, q.x));
            if (lo < hi && Math.abs(a.y - p.y) < 12) {
              const nearStart = index === 0 && hi <= a.x + 8 && lo >= a.x - 8;
              const nearEnd = index === data.length - 2 && hi <= b.x + 8 && lo >= b.x - 8;
              expect(nearStart || nearEnd || Math.abs(a.y - p.y) >= 12).toBe(true);
            }
          }
          if (a.x === b.x && p.x === q.x && a.y !== b.y && p.y !== q.y) {
            const lo = Math.max(Math.min(a.y, b.y), Math.min(p.y, q.y));
            const hi = Math.min(Math.max(a.y, b.y), Math.max(p.y, q.y));
            if (lo < hi && Math.abs(a.x - p.x) < 12) {
              const nearStart = index === 0 && hi <= a.y + 8 && lo >= a.y - 8;
              const nearEnd = index === data.length - 2 && hi <= b.y + 8 && lo >= b.y - 8;
              expect(nearStart || nearEnd || Math.abs(a.x - p.x) >= 12).toBe(true);
            }
          }
        }
      }
    }
  }

  it.each(['orthogonal', 'rounded'] as const)('keeps long data fan-outs ordered below a power bundle in both directions (%s)', (mode) => {
    for (const sign of [-1, 1]) {
      const controller = { id: 'controller:1', x: -300, y: 0, width: 600, height: 100 };
      const data = Array.from({ length: 8 }, (_, i) => ({
        sourceId: controller.id, sourceX: sign * (250 - i * 24), sourceY: 100,
        targetX: sign * (2400 - i * 260), targetY: 460 - i % 2 * 12,
        obstacles: [controller], isData: true, edgeId: `port-${i}`,
      }));
      const power = [0, 1, 2].map(i => ({
        sourceX: sign * (420 + i * 30), sourceY: 110, targetX: sign * (2800 - i * 30),
        targetY: 460, obstacles: [controller], edgeId: `power-${i}`,
      }));
      const requests = [...power, ...data];
      const routes = routeCables(requests, mode);
      const reversed = routeCables([...requests].reverse(), mode);
      const trunks = power.map(({ edgeId }) => routes.get(edgeId)!.points);
      let previous = Math.max(...trunks.map(points => points[1].y));
      for (const { edgeId, targetY } of data) {
        const route = routes.get(edgeId)!;
        expect(route.path).toBe(reversed.get(edgeId)!.path);
        expect(route.points).toHaveLength(4);
        expect(route.points[1].y - previous).toBeGreaterThanOrEqual(12);
        expect(targetY - route.points[1].y).toBeGreaterThanOrEqual(48);
        expectDataSeparated(route.points, ...trunks);
        previous = route.points[1].y;
      }
    }
  });

  it.each(['orthogonal', 'rounded'] as const)('separates long neighboring data drops even when their sockets almost align (%s)', mode => {
    const shared = { sourceId: 'controller:pixlite', sourceY: 100, isData: true, obstacles: [] };
    const requests = [
      { ...shared, edgeId: 'data-13', sourceX: 260, targetX: 200, targetY: 1100 },
      { ...shared, edgeId: 'data-14', sourceX: 320, targetX: 206, targetY: 900 },
    ];
    const routes = routeCables(requests, mode);
    const reversed = routeCables([...requests].reverse(), mode);
    const first = routes.get('data-13')!;
    const second = routes.get('data-14')!;
    expectDataSeparated(second.points, first.points);
    expect(second.crossings).toBeUndefined();
    for (const request of requests) {
      const route = routes.get(request.edgeId)!;
      expect(route.path).toBe(reversed.get(request.edgeId)!.path);
      expect(route.points[0]).toEqual({ x: request.sourceX, y: request.sourceY });
      expect(route.points.at(-1)).toEqual({ x: request.targetX, y: request.targetY });
      expect(orthogonal(route.points)).toBe(true);
    }
  });

  it('marks an unavoidable data crossing on just one of the two cables', () => {
    const shared = { sourceId: 'controller', sourceY: 100, targetY: 400, obstacles: [], isData: true };
    const routes = routeCables([
      { ...shared, edgeId: 'outer', sourceX: 160, targetX: 320 },
      { ...shared, edgeId: 'inner', sourceX: 120, targetX: 460 },
    ], 'orthogonal');
    expect(routes.get('outer')!.crossings).toBeUndefined();
    const inner = routes.get('inner')!;
    expect(inner.crossings).toEqual([{ x: 320, y: inner.points[1].y }]);
  });

  it.each(['orthogonal', 'rounded'] as const)('slides a data bend below a separate power feed to avoid crossing it (%s)', mode => {
    const power = { edgeId: 'power', sourceX: 120, sourceY: 80, targetX: 480, targetY: 400, obstacles: [] };
    const data = { edgeId: 'data', isData: true, sourceX: 20, sourceY: 0, targetX: 300, targetY: 400, obstacles: [] };
    const routes = routeCables([power, data], mode);
    const signal = routes.get('data')!;
    const feed = routes.get('power')!;
    expect(signal.points).toHaveLength(4);
    expect(signal.points[1].y).toBeGreaterThan(feed.points[1].y);
    expect(signal.crossings).toBeUndefined();
    expectDataSeparated(signal.points, feed.points);

    const obstacles = [{ id: 'blocker', x: 0, y: 60, width: 50, height: 120 }];
    const blocked = routeCables([{ ...power, obstacles }, { ...data, obstacles }], mode).get('data')!;
    expect(clearRoute(blocked.points, obstacles)).toBe(true);
    expect(blocked.crossings).toHaveLength(1);
  });

  it.each(['orthogonal', 'rounded'] as const)('doglegs a data cable pinned parallel to a straight power trunk (%s)', (mode) => {
    const vertical = {
      sourceX: 200, sourceY: 0, targetX: 200, targetY: 500,
      sourcePosition: Position.Bottom, targetPosition: Position.Top,
      obstacles: [] as RoutingObstacle[], edgeId: 'pwr-v',
    };
    const data = {
      sourceX: 208, sourceY: 40, targetX: 208, targetY: 460,
      sourcePosition: Position.Bottom, targetPosition: Position.Top,
      obstacles: [] as RoutingObstacle[], edgeId: 'data-v', isData: true,
    };
    const routes = routeCables([vertical, data], mode);
    const pwr = routes.get('pwr-v')!;
    const dat = routes.get('data-v')!;
    expect(dat.broken).not.toBe(true);
    expect(orthogonal(dat.points)).toBe(true);
    expect(dat.points[0]).toEqual({ x: 208, y: 40 });
    expect(dat.points.at(-1)).toEqual({ x: 208, y: 460 });
    expectDataSeparated(dat.points, pwr.points);
    // The data trunk must actually detour — it can't sit at x=208 through the middle.
    const trunk = dat.points.filter((point) => point.x === 208);
    expect(trunk.length).toBeLessThan(dat.points.length);

    const horizontal = {
      sourceX: 0, sourceY: 200, targetX: 500, targetY: 200,
      sourcePosition: Position.Right, targetPosition: Position.Left,
      obstacles: [] as RoutingObstacle[], edgeId: 'pwr-h',
    };
    const dataH = {
      sourceX: 40, sourceY: 208, targetX: 460, targetY: 208,
      sourcePosition: Position.Right, targetPosition: Position.Left,
      obstacles: [] as RoutingObstacle[], edgeId: 'data-h', isData: true,
    };
    const hRoutes = routeCables([horizontal, dataH], mode);
    const hp = hRoutes.get('pwr-h')!;
    const hd = hRoutes.get('data-h')!;
    expect(hd.broken).not.toBe(true);
    expect(orthogonal(hd.points)).toBe(true);
    expectDataSeparated(hd.points, hp.points);
  });

  it.each(['orthogonal', 'rounded'] as const)('never pulls a data trunk toward distant power lanes (%s)', (mode) => {
    // x=5000 sorts first (rightmost source) yet must not attract the detour.
    const farPower = {
      sourceX: 5000, sourceY: 0, targetX: 5000, targetY: 500,
      sourcePosition: Position.Bottom, targetPosition: Position.Top,
      obstacles: [] as RoutingObstacle[], edgeId: 'pwr-far',
    };
    const power = {
      sourceX: 200, sourceY: 0, targetX: 200, targetY: 500,
      sourcePosition: Position.Bottom, targetPosition: Position.Top,
      obstacles: [] as RoutingObstacle[], edgeId: 'pwr',
    };
    const data = {
      sourceX: 208, sourceY: 40, targetX: 208, targetY: 460,
      sourcePosition: Position.Bottom, targetPosition: Position.Top,
      obstacles: [] as RoutingObstacle[], edgeId: 'data', isData: true,
    };
    const routes = routeCables([farPower, power, data], mode);
    const dat = routes.get('data')!;
    expect(dat.broken).not.toBe(true);
    for (const point of dat.points) {
      expect(Math.abs(point.x - 208)).toBeLessThanOrEqual(24);
    }
    expectDataSeparated(dat.points, routes.get('pwr')!.points);
  });

  it.each(['orthogonal', 'rounded'] as const)('marks a clean perpendicular crossing without detouring (%s)', (mode) => {
    const power = {
      sourceX: 100, sourceY: 0, targetX: 400, targetY: 500,
      sourcePosition: Position.Bottom, targetPosition: Position.Top,
      obstacles: [] as RoutingObstacle[], edgeId: 'pwr',
    };
    const data = {
      sourceX: 250, sourceY: -40, targetX: 250, targetY: 460,
      sourcePosition: Position.Bottom, targetPosition: Position.Top,
      obstacles: [] as RoutingObstacle[], edgeId: 'data', isData: true,
    };
    const routes = routeCables([power, data], mode);
    const pwr = routes.get('pwr')!;
    const dat = routes.get('data')!;
    expect(dat.broken).not.toBe(true);
    // The data cable stays on its straight vertical route and only crosses the
    // power trunk horizontally -> exactly one marked crossing.
    expect(dat.points).toEqual([{ x: 250, y: -40 }, { x: 250, y: 460 }]);
    expect(dat.crossings?.length).toBe(1);
    const crossing = dat.crossings![0];
    expect(crossing.x).toBe(250);
    const trunk = segments(pwr.points).find(([a, b]) => a.y === b.y)!;
    expect(crossing.y).toBe(trunk[0].y);
  });

  it.each(['orthogonal', 'rounded'] as const)('separates data through a dense pair fanout deterministically (%s)', (mode) => {
    const psu: RoutingObstacle = { id: 'psu', x: 0, y: 0, width: 180, height: 40 };
    const run1: RoutingObstacle = { id: 'run-1', x: 300, y: 100, width: 120, height: 60 };
    const run2: RoutingObstacle = { id: 'run-2', x: 210, y: 230, width: 120, height: 60 };
    const blocker: RoutingObstacle = { id: 'blocker', x: 160, y: 80, width: 70, height: 90 };
    const obstacles = [psu, run1, run2, blocker];
    const key = 'pair:dense';
    const shared = { obstacles, sourcePosition: Position.Bottom, targetPosition: Position.Right };
    const power: (RouteRequest & { edgeId: string })[] = [
      { ...shared, sourceX: 100, sourceY: 40, sourceId: 'psu', targetX: 420, targetY: 130, targetId: 'run-1', edgeId: 'a+', injectionPairKey: key, injectionPairRole: 'positive' },
      { ...shared, sourceX: 109, sourceY: 40, sourceId: 'psu', targetX: 420, targetY: 139, targetId: 'run-1', edgeId: 'a-', injectionPairKey: key, injectionPairRole: 'negative' },
      { ...shared, sourceX: 124, sourceY: 40, sourceId: 'psu', targetX: 330, targetY: 260, targetId: 'run-2', edgeId: 'solo-power' },
    ];
    // The data cable's straight route would hug the solo power trunk at x=348.
    const data: RouteRequest & { edgeId: string } = {
      sourceX: 356, sourceY: 180, sourceId: 'other', targetX: 356, targetY: 380, targetId: 'other',
      sourcePosition: Position.Bottom, targetPosition: Position.Top, obstacles, edgeId: 'data', isData: true,
    };
    const combined = routeCables([...power, data], mode);
    const reversed = routeCables([data, ...power.slice().reverse()], mode);
    for (const edge of power) {
      const route = combined.get(edge.edgeId)!;
      expect(route.broken).not.toBe(true);
      expect(reversed.get(edge.edgeId)!.path).toBe(route.path);
    }
    // Power paths are identical with or without the data cable present.
    const powerOnly = routeCables(power, mode);
    for (const edge of power) {
      expect(combined.get(edge.edgeId)!.path).toBe(powerOnly.get(edge.edgeId)!.path);
    }
    const dat = combined.get('data')!;
    expect(dat.broken).not.toBe(true);
    expect(orthogonal(dat.points)).toBe(true);
    expect(reversed.get('data')!.path).toBe(dat.path);
    expectDataSeparated(dat.points, ...power.map((edge) => combined.get(edge.edgeId)!.points));
  });

  it.each(['orthogonal', 'rounded'] as const)('detours inside a tight corridor at a reduced gap (%s)', (mode) => {
    // Both endpoints sit inside a walled corridor; a 12-unit detour lane cannot fit,
    // so the router must fall back to a reduced (>=5) gap instead of overlapping.
    const leftWall: RoutingObstacle = { id: 'wl', x: 170, y: -20, width: 22, height: 640 };
    const rightWall: RoutingObstacle = { id: 'wr', x: 210, y: -20, width: 22, height: 640 };
    const obstacles = [leftWall, rightWall];
    const power: RouteRequest & { edgeId: string } = {
      sourceX: 200, sourceY: 0, targetX: 200, targetY: 500,
      sourcePosition: Position.Bottom, targetPosition: Position.Top,
      obstacles, edgeId: 'pwr',
    };
    // Long exact coincidence: the data cable's own route starts on the power lane.
    const data: RouteRequest & { edgeId: string } = {
      sourceX: 200, sourceY: 40, sourceId: 'ctrl', targetX: 200, targetY: 460, targetId: 'run',
      sourcePosition: Position.Bottom, targetPosition: Position.Top,
      obstacles, edgeId: 'data', isData: true,
    };
    const routes = routeCables([power, data], mode);
    const dat = routes.get('data')!;
    expect(dat.broken).not.toBe(true);
    expect(dat.points[0]).toEqual({ x: 200, y: 40 });
    expect(dat.points.at(-1)).toEqual({ x: 200, y: 460 });
    expect(orthogonal(dat.points)).toBe(true);
    expect(clearRoute(dat.points, obstacles)).toBe(true);
    // Interior vertical trunks must detour at least 5 units off the power lane.
    const interiorTrunks = segments(dat.points).filter(([a, b]) => a.x === b.x && Math.max(a.y, b.y) > 100 && Math.min(a.y, b.y) < 400);
    expect(interiorTrunks.length).toBeGreaterThan(0);
    expect(interiorTrunks.every(([a]) => Math.abs(a.x - 200) >= 5)).toBe(true);

    // A second signal sharing the same narrow channel should also get its own lane.
    const signals = routeCables([{ ...power, edgeId: 'data-1', isData: true }, { ...data, edgeId: 'data-2' }], mode);
    const detour = signals.get('data-2')!;
    expect(detour.broken).not.toBe(true);
    expect(clearRoute(detour.points, obstacles)).toBe(true);
    const middle = segments(detour.points).find(([a, b]) => a.x === b.x && a.y < 250 && b.y > 250);
    expect(Math.abs(middle![0].x - 200)).toBeGreaterThanOrEqual(5);
  });
});
