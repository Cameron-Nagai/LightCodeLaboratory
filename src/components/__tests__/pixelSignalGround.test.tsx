import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { createAppStore } from '../../store/useAppStore';
import type { CableEdge } from '../diagram/editorGraph';
import { cardWidth, connectionAction, disconnectCable, editorGraph } from '../diagram/editorGraph';
import { cableGrabAtSocket, reconnectCable } from '../diagram/reconnectCable';
import { WiringDiagramSvg } from '../diagram/WiringDiagramSvg';
import { pixelGroundPortCount, resolvePixelSignalGround } from '../diagram/pixelSignalGround';
import { RUN_GROUND_INPUT } from '../diagram/dcReturns';
import { testProject, testRun } from '../../engine/__tests__/helpers';
import { projectSchema, runSchema } from '../../types/schemas';
import type { Project } from '../../types/models';

const libraries = createSeedLibraries();
const E4 = 'ctrl-advatek-pixlite-e4-s-mk3';
const E16 = 'ctrl-advatek-pixlite-e16-s-mk3';
const A4 = 'ctrl-advatek-pixlite-a4-s-mk3';
const T8 = 'ctrl-advatek-pixlite-t8-s-mk3';
const T16X = 'ctrl-advatek-pixlite-t16x-s-mk3';

function product(id: string) {
  return libraries.controllers.find((candidate) => candidate.id === id);
}

function project(productId = E4, overrides: Partial<Project> = {}): Project {
  const led = libraries.leds.find((candidate) => candidate.voltage === 12)!;
  const psu = libraries.powerSupplies.find((candidate) => candidate.voltage === 12)!;
  return testProject({
    controllers: [{
      id: 'ctrl-1',
      controllerLibraryId: productId,
      label: 'PixLite',
      protocol: 'sACN',
      ipAddress: '',
      startUniverse: 0,
      ...productId === E16 ? { expandedMode: true } : {},
    }],
    psus: [{ id: 'psu-1', psuProductId: psu.id, label: 'PSU 1', outputCount: 4 }],
    runs: [
      testRun({
        id: 'run-1',
        name: 'Run 1',
        ledProductId: led.id,
        psuInstanceId: 'psu-1',
        psuOutput: 1,
      }),
      testRun({
        id: 'run-2',
        name: 'Run 2',
        ledProductId: led.id,
        psuInstanceId: 'psu-1',
        psuOutput: 2,
      }),
    ],
    ...overrides,
  });
}

function graph(current: Project) {
  return editorGraph({ project: current, plan: calculateProjectPlan(current, libraries), libraries, unitSystem: 'metric' });
}

function boundProject(port = 2) {
  const current = project();
  current.runs[0].pixelSignalGround = { controllerId: 'ctrl-1', port };
  return current;
}

function signalEdge(current: Project): CableEdge {
  return graph(current).edges.find((edge) => edge.data.pixelSignalGround === true)!;
}

function reconnectInput(current: Project, edge: CableEdge, connection: { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }) {
  const currentGraph = graph(current);
  return {
    project: current,
    libraries,
    unitSystem: 'metric' as const,
    nodes: currentGraph.nodes,
    edges: currentGraph.edges,
    edgeId: edge.id,
    connection: {
      source: connection.source,
      target: connection.target,
      sourceHandle: connection.sourceHandle ?? null,
      targetHandle: connection.targetHandle ?? null,
    },
    mainsFeeds: currentGraph.edges.length ? calculateProjectPlan(current, libraries).powerPlan.mains.feeds : [],
  };
}

describe('pixel signal ground', () => {
  it('exposes physical PixLite local GND counts, including expanded E16, but not long-range transmitters', () => {
    expect(pixelGroundPortCount(product(A4))).toBe(4);
    expect(pixelGroundPortCount(product(E4))).toBe(4);
    expect(pixelGroundPortCount(product(E16))).toBe(16);
    expect(pixelGroundPortCount(product(T8))).toBe(0);
    expect(pixelGroundPortCount(product(T16X))).toBe(0);
    expect(pixelGroundPortCount(undefined)).toBe(0);

    const expanded = project(E16);
    const controller = graph(expanded).nodes.find((node) => node.id === 'controller:ctrl-1')!;
    expect(controller.data.pixelGroundPortCount).toBe(16);
    expect(controller.data.outputCount).toBe(32);

    // 92% usable card width must leave a ~48px pitch per socket so the 42px
    // DATA/GND labels on the expanded E16 do not overlap (2px border allowance).
    const sockets = (controller.data.outputCount ?? 0) + (controller.data.pixelGroundPortCount ?? 0) + (controller.data.controllerPowerCount ?? 0);
    expect(sockets).toBe(48);
    expect((cardWidth(controller.data) - 2) * 0.92 / sockets).toBeGreaterThanOrEqual(48);
  });

  it('round trips the run binding and resolves only valid project-controller ports', () => {
    const current = boundProject(3);
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(current)));
    expect(runSchema.parse(JSON.parse(JSON.stringify(current.runs[0]))).pixelSignalGround).toEqual({ controllerId: 'ctrl-1', port: 3 });
    expect(saved.runs[0].pixelSignalGround).toEqual({ controllerId: 'ctrl-1', port: 3 });
    expect(resolvePixelSignalGround(saved.runs[0], saved.controllers, libraries.controllers)).toEqual({ controllerId: 'ctrl-1', port: 3 });

    saved.runs[0].pixelSignalGround = { controllerId: 'ctrl-1', port: 5 };
    expect(resolvePixelSignalGround(saved.runs[0], saved.controllers, libraries.controllers)).toBeUndefined();
    saved.runs[0].pixelSignalGround = { controllerId: 'missing', port: 1 };
    expect(resolvePixelSignalGround(saved.runs[0], saved.controllers, libraries.controllers)).toBeUndefined();
    expect(graph(saved).edges.some((edge) => edge.data.pixelSignalGround)).toBe(false);
  });

  it('renders a distinct dashed GND edge without replacing the normal power return', () => {
    const current = boundProject(2);
    const edge = signalEdge(current);
    expect(edge).toMatchObject({
      source: 'controller:ctrl-1',
      target: 'run:run-1',
      sourceHandle: 'gnd:2',
      targetHandle: RUN_GROUND_INPUT,
      data: { kind: 'negative', output: 2, pixelSignalGround: true },
    });
    expect(edge.style?.strokeDasharray).toBeDefined();
    const edges = graph(current).edges;
    expect(edges.some((candidate) => candidate.data.kind === 'power' && candidate.source === 'psu:psu-1' && candidate.target === 'run:run-1')).toBe(true);
    expect(edges.some((candidate) => candidate.data.kind === 'negative' && candidate.source === 'psu:psu-1' && candidate.target === 'run:run-1' && candidate.data.pairedSource === 'psu:psu-1')).toBe(true);
    expect(graph(current).nodes.find((node) => node.id === 'controller:ctrl-1')?.data.usedPixelGroundOutputs).toEqual([2]);
    expect(cableGrabAtSocket(edges, 'run:run-1', RUN_GROUND_INPUT, 'target')?.edgeId).toBe(edge.id);
  });

  it('connects a valid E4 GND socket and rejects spoofed or incompatible drops', () => {
    const current = project();
    const nodes = graph(current).nodes;
    const connection = { source: 'controller:ctrl-1', target: 'run:run-1', sourceHandle: 'gnd:3', targetHandle: RUN_GROUND_INPUT };
    const action = connectionAction(current, nodes, connection);
    expect(action).toBeDefined();
    const store = createAppStore();
    store.getState().createProject(current);
    action!(store.getState());
    expect(store.getState().projects[0].runs[0].pixelSignalGround).toEqual({ controllerId: 'ctrl-1', port: 3 });

    expect(connectionAction(current, nodes, { ...connection, sourceHandle: 'gnd:5' })).toBeUndefined();
    expect(connectionAction(current, nodes, { ...connection, targetHandle: 'power' })).toBeUndefined();
    expect(connectionAction(current, nodes, { ...connection, targetHandle: 'gnd' })).toBeUndefined();
    expect(connectionAction(current, nodes, { ...connection, source: 'controller:fake' })).toBeUndefined();

    const bound = boundProject(3);
    expect(connectionAction(bound, graph(bound).nodes, connection)).toBeUndefined();

    const longRange = project(T8);
    expect(connectionAction(longRange, graph(longRange).nodes, { ...connection, sourceHandle: 'gnd:1' })).toBeUndefined();
  });

  it('disconnects only the signal lead and clears copied/deleted controller references', () => {
    const current = boundProject(2);
    const { nodes } = graph(current);
    const edge = signalEdge(current);
    const store = createAppStore();
    store.getState().createProject(current);
    disconnectCable(store.getState(), current, nodes.find((node) => node.id === 'run:run-1')!.data, edge.data);
    const afterDisconnect = store.getState().projects[0].runs[0];
    expect(afterDisconnect.pixelSignalGround).toBeUndefined();
    expect(afterDisconnect.psuInstanceId).toBe('psu-1');
    expect(afterDisconnect.powerDisconnected).toBeUndefined();

    store.getState().updateRun(current.id, 'run-2', { pixelSignalGround: { controllerId: 'ctrl-1', port: 1 } });
    const duplicateId = store.getState().duplicateRun(current.id, 'run-2');
    expect(store.getState().projects[0].runs.find((run) => run.id === duplicateId)?.pixelSignalGround).toBeUndefined();

    store.getState().deleteProjectController(current.id, 'ctrl-1');
    expect(store.getState().projects[0].runs.find((run) => run.id === 'run-2')?.pixelSignalGround).toBeUndefined();
  });

  it('replugs source and target without letting an ordinary power return occupy run GND', () => {
    const current = boundProject(2);
    const edge = signalEdge(current);
    const sourceMove = reconnectCable(reconnectInput(current, edge, {
      source: 'controller:ctrl-1',
      target: 'run:run-1',
      sourceHandle: 'gnd:4',
      targetHandle: RUN_GROUND_INPUT,
    }));
    expect(sourceMove).toBeDefined();
    const movedSource = { ...current, ...sourceMove!.patch };
    expect(movedSource.runs[0].pixelSignalGround).toEqual({ controllerId: 'ctrl-1', port: 4 });
    expect(signalEdge(movedSource).sourceHandle).toBe('gnd:4');

    const targetInput = reconnectInput(current, edge, {
      source: 'controller:ctrl-1',
      target: 'run:run-2',
      sourceHandle: 'gnd:2',
      targetHandle: RUN_GROUND_INPUT,
    });
    targetInput.edges.push({
      id: JSON.stringify(['stepDown:step-1', 'run:run-2', 'negative', null]),
      source: 'stepDown:step-1',
      target: 'run:run-2',
      type: 'cable',
      sourceHandle: 'gnd',
      targetHandle: RUN_GROUND_INPUT,
      data: { kind: 'negative', output: 1, pairedStepDown: true },
    });
    const targetMove = reconnectCable(targetInput);
    expect(targetMove).toBeDefined();
    const movedTarget = { ...current, ...targetMove!.patch };
    expect(movedTarget.runs[0].pixelSignalGround).toBeUndefined();
    expect(movedTarget.runs[1].pixelSignalGround).toEqual({ controllerId: 'ctrl-1', port: 2 });
    expect(signalEdge(movedTarget).target).toBe('run:run-2');
  });

  it('annotates the exported schematic at run GND as a signal reference', () => {
    const current = boundProject(2);
    const plan = calculateProjectPlan(current, libraries);
    const markup = renderToStaticMarkup(<WiringDiagramSvg project={current} plan={plan} libraries={libraries} unitSystem="metric" />);
    expect(markup).toContain('data-pixel-signal-ground="run-1"');
    expect(markup).toContain('SIG GND');
    expect(markup).toContain('PixLite GND 2');
    expect(markup).toContain('reference only');
  });
});
