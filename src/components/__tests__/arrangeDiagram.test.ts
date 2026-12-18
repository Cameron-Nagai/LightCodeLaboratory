import { describe, expect, it } from 'vitest';
import type { Dimensions, XYPosition } from '@xyflow/react';
import { arrangeDiagram } from '../diagram/arrangeDiagram';
import { cardWidth, nodeId, type CableEdge, type HardwareNode, type Kind } from '../diagram/editorGraph';
import { projectSchema } from '../../types/schemas';
import { testProject } from '../../engine/__tests__/helpers';

function card(kind: Kind, key: string, data: Partial<HardwareNode['data']> = {}, position: XYPosition = { x: 9999, y: 9999 }): HardwareNode {
  return {
    id: nodeId(kind, key),
    type: 'hardware',
    position,
    data: {
      kind,
      key,
      label: key,
      model: '',
      detail: '',
      caption: '',
      stats: '',
      showPorts: true,
      outputCount: kind === 'run' ? 1 : 4,
      ...data,
    },
  };
}

function cable(source: string, target: string, kind: CableEdge['data']['kind'], output = 1, data: Partial<CableEdge['data']> = {}): CableEdge {
  return {
    id: JSON.stringify([source, target, kind, data.injectionKey ?? null]),
    source,
    target,
    type: 'cable',
    sourceHandle: kind === 'negative' ? 'gnd' : `${kind}:${output}`,
    targetHandle: kind === 'negative' ? 'gnd' : kind,
    data: { kind, output, ...data },
  };
}

function fixture() {
  const nodes = [
    card('mains', 'main-a', {}, { x: -500, y: -500 }),
    card('mains', 'main-b'),
    card('psu', 'psu-a'),
    card('psu', 'psu-b'),
    card('psu', 'psu-c'),
    card('psu', 'psu-shared'),
    card('distro', 'distro-a'),
    card('distro', 'distro-b'),
    card('stepDown', 'step-a'),
    card('controller', 'ctrl-a'),
    card('controller', 'ctrl-b'),
    card('controller', 'ctrl-c'),
    card('receiver', 'rx-a', { senderId: 'ctrl-a' }),
    card('run', 'run-a1'),
    card('run', 'run-a2'),
    card('run', 'run-a3'),
    card('run', 'run-b1'),
    card('run', 'run-c1'),
    card('run', 'run-orphan'),
  ];
  const edges = [
    cable('mains:main-a', 'psu:psu-a', 'ac', 1),
    cable('mains:main-a', 'psu:psu-b', 'ac', 2),
    cable('mains:main-b', 'psu:psu-c', 'ac', 1),
    cable('mains:main-a', 'psu:psu-shared', 'ac', 3),
    cable('psu:psu-a', 'distro:distro-a', 'power', 1),
    cable('psu:psu-a', 'controller:ctrl-a', 'power', 2),
    cable('psu:psu-b', 'distro:distro-b', 'power', 1),
    cable('distro:distro-a', 'stepDown:step-a', 'power', 1),
    cable('stepDown:step-a', 'run:run-a1', 'power', 1),
    cable('distro:distro-a', 'run:run-a2', 'power', 2),
    cable('distro:distro-a', 'run:run-a3', 'power', 3),
    cable('distro:distro-b', 'run:run-b1', 'power', 1),
    cable('psu:psu-c', 'run:run-c1', 'power', 1),
    cable('psu:psu-shared', 'run:run-orphan', 'power', 1),
    cable('controller:ctrl-a', 'receiver:rx-a', 'rj45', 2),
    cable('controller:ctrl-a', 'run:run-a1', 'data', 1),
    cable('run:run-a1', 'run:run-a2', 'data', 1),
    cable('receiver:rx-a', 'run:run-a3', 'data', 3),
    cable('controller:ctrl-b', 'run:run-b1', 'data', 1),
    cable('controller:ctrl-c', 'run:run-c1', 'data', 1),
    // Negative returns/bonds must not affect bank or stack membership.
    cable('psu:psu-a', 'run:run-c1', 'negative', 1),
    cable('psu:psu-c', 'run:run-a1', 'negative', 1),
  ];
  const sizes: Record<string, Dimensions> = {
    'run:run-a2': { width: 420, height: 210 },
    'controller:ctrl-b': { width: 390, height: 185 },
  };
  return { nodes, edges, sizes };
}

function rectangles(nodes: HardwareNode[], positions: Record<string, XYPosition>, sizes: Record<string, Dimensions>) {
  return nodes.map(node => ({
    id: node.id,
    x: positions[node.id].x,
    y: positions[node.id].y,
    width: sizes[node.id]?.width ?? cardWidth(node.data),
    height: sizes[node.id]?.height ?? (node.data.kind === 'run' ? 124 : 142),
  }));
}

function overlaps(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

describe('arrangeDiagram', () => {
  it('lays controller banks side by side inside separate AC circuit sections', () => {
    const { nodes, edges, sizes } = fixture();
    const positions = arrangeDiagram(nodes, edges, sizes, 'circuit');
    expect(Object.keys(positions).sort()).toEqual(nodes.map(node => node.id).sort());

    expect(positions['mains:main-a'].y).toBeLessThan(positions['controller:ctrl-a'].y);
    expect(positions['controller:ctrl-a'].y).toBe(positions['controller:ctrl-b'].y);
    expect(positions['controller:ctrl-a'].x).toBeLessThan(positions['controller:ctrl-b'].x);
    expect(positions['mains:main-b'].y).toBeGreaterThan(positions['run:run-a3'].y);
    expect(positions['controller:ctrl-c'].y).toBeGreaterThan(positions['controller:ctrl-b'].y);

    const psuA = positions['psu:psu-a'];
    const distroA = positions['distro:distro-a'];
    const psuWidth = sizes['psu:psu-a']?.width ?? 244;
    const distroWidth = sizes['distro:distro-a']?.width ?? 244;
    expect(psuA.x + psuWidth / 2).toBeCloseTo(distroA.x + distroWidth / 2);
    expect(distroA.y).toBeGreaterThan(psuA.y);
    expect(positions['controller:ctrl-a'].x).toBeGreaterThan(distroA.x);
    expect(positions['stepDown:step-a'].y).toBeGreaterThan(distroA.y);

    expect(positions['run:run-a1'].x).toBeLessThan(positions['run:run-a2'].x);
    expect(positions['run:run-a2'].x).toBeLessThan(positions['run:run-a3'].x);
    expect(positions['run:run-orphan']).toBeDefined();

    const upperIds = ['psu:psu-a', 'distro:distro-a', 'stepDown:step-a', 'controller:ctrl-a', 'receiver:rx-a'];
    const upperLeft = Math.min(...upperIds.map(id => positions[id].x));
    const upperRight = Math.max(...upperIds.map(id => positions[id].x + (sizes[id]?.width ?? cardWidth(nodes.find(node => node.id === id)!.data))));
    const runLeft = positions['run:run-a1'].x;
    const runRight = positions['run:run-a3'].x + (sizes['run:run-a3']?.width ?? 244);
    expect((runLeft + runRight) / 2).toBeCloseTo((upperLeft + upperRight) / 2);

    const rects = rectangles(nodes, positions, sizes);
    for (const first of rects) {
      for (const second of rects) {
        if (first.id !== second.id) expect(overlaps(first, second), `${first.id} overlaps ${second.id}`).toBe(false);
      }
    }
  });

  it('stacks each controller vertically with power hardware in left columns', () => {
    const { nodes, edges, sizes } = fixture();
    const positions = arrangeDiagram(nodes, edges, sizes, 'controller');
    expect(Object.keys(positions).sort()).toEqual(nodes.map(node => node.id).sort());
    expect(positions['mains:main-a'].y).toBe(positions['mains:main-b'].y);
    expect(positions['controller:ctrl-a'].y).toBeLessThan(positions['controller:ctrl-b'].y);
    expect(positions['controller:ctrl-b'].y).toBeLessThan(positions['controller:ctrl-c'].y);
    expect(positions['psu:psu-a'].x).toBeLessThan(positions['controller:ctrl-a'].x);
    expect(positions['receiver:rx-a'].y).toBeGreaterThan(positions['controller:ctrl-a'].y);
    expect(positions['run:run-a1'].x).toBeLessThan(positions['run:run-a2'].x);
    expect(positions['run:run-a2'].x).toBeLessThan(positions['run:run-a3'].x);
    const rects = rectangles(nodes, positions, sizes);
    for (const first of rects) {
      for (const second of rects) {
        if (first.id !== second.id) expect(overlaps(first, second), `${first.id} overlaps ${second.id}`).toBe(false);
      }
    }
  });

  it('splits one controller bank by actual AC mains without duplicating hardware', () => {
    const nodes = [
      card('mains', 'main-a'),
      card('mains', 'main-b'),
      card('psu', 'psu-a'),
      card('psu', 'psu-b'),
      card('controller', 'ctrl-shared'),
      card('run', 'run-main-a'),
      card('run', 'run-main-b'),
    ];
    const edges = [
      cable('mains:main-a', 'psu:psu-a', 'ac', 1),
      cable('mains:main-b', 'psu:psu-b', 'ac', 1),
      cable('psu:psu-a', 'controller:ctrl-shared', 'power', 1),
      cable('psu:psu-a', 'run:run-main-a', 'power', 2),
      cable('psu:psu-b', 'run:run-main-b', 'power', 1),
      cable('controller:ctrl-shared', 'run:run-main-a', 'data', 1),
      cable('controller:ctrl-shared', 'run:run-main-b', 'data', 2),
    ];
    const positions = arrangeDiagram(nodes, edges, {}, 'circuit');
    expect(Object.keys(positions).sort()).toEqual(nodes.map(node => node.id).sort());
    const sectionBoundary = positions['mains:main-b'].y;
    for (const id of ['psu:psu-a', 'controller:ctrl-shared', 'run:run-main-a']) {
      expect(positions[id].y, id).toBeLessThan(sectionBoundary);
    }
    for (const id of ['psu:psu-b', 'run:run-main-b']) {
      expect(positions[id].y, id).toBeGreaterThan(sectionBoundary);
    }
  });

  it('is deterministic, ignores old positions, and keeps orphans without duplicates', () => {
    const { nodes, edges, sizes } = fixture();
    const moved = nodes.map((node, index) => ({ ...node, position: { x: index * -17, y: 4321 } }));
    const first = arrangeDiagram(moved, edges, sizes, 'circuit');
    const second = arrangeDiagram(nodes, [...edges].reverse(), sizes, 'circuit');
    expect(first).toEqual(second);
    expect(first['psu:psu-shared']).toBeDefined();
    expect(first['run:run-orphan']).toBeDefined();
    expect(Object.keys(first)).toHaveLength(nodes.length);
  });

  it('survives cycles and empty diagrams', () => {
    const nodes = [card('run', 'cycle-a'), card('run', 'cycle-b'), card('psu', 'orphan-psu')];
    const edges = [
      cable('run:cycle-a', 'run:cycle-b', 'power', 1),
      cable('run:cycle-b', 'run:cycle-a', 'power', 1),
      cable('run:cycle-a', 'run:cycle-b', 'data', 1),
      cable('run:cycle-b', 'run:cycle-a', 'data', 1),
    ];
    const positions = arrangeDiagram(nodes, edges, {}, 'controller');
    expect(Object.keys(positions).sort()).toEqual(nodes.map(node => node.id).sort());
    expect(arrangeDiagram([], [], {}, 'circuit')).toEqual({});
  });

  it('round-trips the layout setting while legacy projects default to classic', () => {
    const legacy = testProject();
    expect(legacy.diagramLayout).toBeUndefined();
    expect(projectSchema.parse(JSON.parse(JSON.stringify(legacy))).diagramLayout).toBeUndefined();
    expect(projectSchema.parse(JSON.parse(JSON.stringify({ ...legacy, diagramLayout: 'controller' }))).diagramLayout).toBe('controller');
  });
});
