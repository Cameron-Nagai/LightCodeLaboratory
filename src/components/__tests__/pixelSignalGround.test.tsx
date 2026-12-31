import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { barDefaults, negativeBar } from '../../engine/busBar';
import { createAppStore } from '../../store/useAppStore';
import type { CableEdge } from '../diagram/editorGraph';
import { cardWidth, connectionAction, disconnectCable, editorGraph } from '../diagram/editorGraph';
import { cableGrabAtSocket, reconnectCable } from '../diagram/reconnectCable';
import { WiringDiagramSvg } from '../diagram/WiringDiagramSvg';
import { pixelGroundPortCount, resolvePixelSignalGround } from '../diagram/pixelSignalGround';
import { RUN_GROUND_INPUT } from '../diagram/dcReturns';
import { cableChoices } from '../diagram/cableChoices';
import { buildCableSchedule } from '../power/buildCableSchedule';
import { testProject, testRun } from '../../engine/__tests__/helpers';
import { projectSchema, runSchema } from '../../types/schemas';
import type { Project } from '../../types/models';

const libraries = createSeedLibraries();
const E4 = 'ctrl-advatek-pixlite-e4-s-mk3';
const E16 = 'ctrl-advatek-pixlite-e16-s-mk3';
const A4 = 'ctrl-advatek-pixlite-a4-s-mk3';
const T8 = 'ctrl-advatek-pixlite-t8-s-mk3';
const T16X = 'ctrl-advatek-pixlite-t16x-s-mk3';
const MK2 = 'ctrl-sheet-advatek-pixlite-16-long-range-mk2';
const R1F = 'rcvr-advatek-pixlite-r1f-s';
const R2F = 'rcvr-advatek-pixlite-r2f-s';
const R4D = 'rcvr-advatek-pixlite-r4d-s';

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

function receiverProject(sender: string, receiverProductId: string, expandedMode: boolean) {
  const current = project(sender);
  current.controllers[0].expandedMode = expandedMode;
  current.controllers[0].receivers = [{ id: 'rx', label: 'Garden Rx', receiverProductId, senderPort: 1, powerPsuInstanceId: 'psu-1' }];
  return current;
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
  it.each([A4, E4, E16])('wires %s to common and numbered distro negatives independently of loads', productId => {
    const store = createAppStore();
    const original = project(productId, {
      distros: [
        { id: 'd', label: 'Distribution', distroLibraryId: libraries.distros[0].id, psuInstanceId: 'psu-1' },
        { id: 'n', label: 'Negative', distroLibraryId: negativeBar, busBar: { ...barDefaults, returnPsuId: 'psu-1' } },
      ],
    });
    original.controllers[0].powerDisconnected = true;
    original.runs[0] = { ...original.runs[0], psuInstanceId: undefined, psuOutput: undefined, distroInstanceId: 'd', distroOutput: 2 };
    store.getState().createProject(original);
    const current = () => store.getState().projects.find(p => p.id === original.id)!;
    const { nodes, edges } = graph(current());
    const board = nodes.find(n => n.id === 'distro:d')!;
    const controller = nodes.find(n => n.id === 'controller:ctrl-1')!;
    const before = calculateProjectPlan(current(), libraries).powerPlan;
    const choices = cableChoices(current(), nodes, edges, before.mains.feeds,
      { node: controller, outputs: ['gnd:1', 'gnd:2'], inputs: ['gnd'] },
      { node: board, outputs: ['gnd', 'gnd:2'], inputs: ['power'] });
    expect(choices.filter(c => c.type === 'Ground only')).toHaveLength(4);
    const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) => {
      const action = connectionAction(current(), graph(current()).nodes, { source, target, sourceHandle, targetHandle });
      action?.(store.getState());
      return Boolean(action);
    };
    expect(wire(controller.id, 'gnd:1', board.id, 'power:2')).toBe(false);
    expect(wire(controller.id, 'gnd:1', board.id, 'gnd:999')).toBe(false);
    expect(wire(controller.id, 'gnd:1', board.id, 'gnd:2')).toBe(true);
    expect(wire(board.id, 'gnd:2', controller.id, 'gnd:2')).toBe(false);
    expect(wire(board.id, 'gnd', controller.id, 'gnd:2')).toBe(true);
    expect(wire(controller.id, 'gnd:1', 'distro:n', 'gnd:1')).toBe(false);
    expect(wire(controller.id, 'gnd:3', 'distro:n', 'gnd:1')).toBe(true);
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(current())));
    const plan = calculateProjectPlan(saved, libraries);
    expect(plan.powerPlan.distroPlans[0].outputAssignments).toEqual(before.distroPlans[0].outputAssignments);
    expect(plan.powerPlan.psuInstancePlans[0].totalWatts).toBe(before.psuInstancePlans[0].totalWatts);
    expect(plan.validationIssues.some(issue => issue.code === 'invalid-bus-return')).toBe(false);
    expect(saved.controllers[0].powerDisconnected).toBe(true);
    expect(saved.controllers[0].signalGround).toBeUndefined();
    const props = { project: saved, plan, libraries, unitSystem: 'metric' as const };
    expect(buildCableSchedule(props).filter(row => row.edge.data.controllerGroundPort).map(row => row.detail)).toEqual(
      expect.arrayContaining(['Common GND to GND 2', 'Negative 2 to GND 1', 'Negative 1 to GND 3']));
    expect(renderToStaticMarkup(<WiringDiagramSvg {...props} />)).toContain('Negative 2 to PixLite GND 1');
    const edge = graph(saved).edges.find(e => e.data.controllerGroundPort === 1)!;
    const moved = reconnectCable(reconnectInput(saved, edge, {
      source: board.id, sourceHandle: 'gnd:3', target: controller.id, targetHandle: 'gnd:1',
    }));
    expect(moved?.patch.controllers?.[0].distroGrounds?.[1].output).toBe(3);
    disconnectCable(store.getState(), current(), controller.data, edge.data);
    expect(current().controllers[0].distroGrounds).toEqual({ 2: { distroId: 'd' } });
    store.getState().deleteProjectDistro(original.id, 'd');
    expect(current().controllers[0].distroGrounds).toBeUndefined();
    expect(graph(current()).edges.some(e => e.data.controllerGroundPort === 3)).toBe(true);
  });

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
    const { powerPlan } = calculateProjectPlan(saved, libraries);
    expect(resolvePixelSignalGround(saved.runs[0], powerPlan)).toEqual({ controllerId: 'ctrl-1', port: 3 });

    saved.runs[0].pixelSignalGround = { controllerId: 'ctrl-1', port: 5 };
    expect(resolvePixelSignalGround(saved.runs[0], powerPlan)).toBeUndefined();
    saved.runs[0].pixelSignalGround = { controllerId: 'missing', port: 1 };
    expect(resolvePixelSignalGround(saved.runs[0], powerPlan)).toBeUndefined();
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

describe('local receiver pixel grounds', () => {
  it.each([
    [MK2, 'rcvr-advatek-pixlite-mk2-isolated-receiver', true, 4, 2],
    [MK2, 'rcvr-advatek-pixlite-mk2-long-range-receiver', true, 4, 2],
    [T16X, R1F, false, 1, 1],
    [T16X, R1F, true, 2, 1],
    [T8, R1F, false, 2, 1],
    [T8, R2F, false, 2, 2],
    [T8, R2F, true, 4, 2],
    [T8, R4D, true, 4, 4],
  ] as const)('%s with %s expanded=%s: %i data lines, %i local grounds', (sender, model, expanded, data, grounds) => {
    const current = receiverProject(sender, model, expanded);
    const { nodes } = graph(current);
    const rx = nodes.find(n => n.id === 'receiver:rx')!;
    expect(rx.data).toMatchObject({ pixelGroundPortCount: grounds, outputCount: data, receiverPowerCount: grounds });
    expect(nodes.find(n => n.id === 'controller:ctrl-1')?.data.pixelGroundPortCount).toBeUndefined();
    const lead = { source: rx.id, sourceHandle: `gnd:${grounds}`, target: 'run:run-1', targetHandle: RUN_GROUND_INPUT };
    expect(connectionAction(current, nodes, lead)).toBeDefined();
    expect(connectionAction(current, nodes, { ...lead, sourceHandle: `gnd:${grounds + 1}` })).toBeUndefined();
    expect(connectionAction(current, nodes, { ...lead, targetHandle: 'power' })).toBeUndefined();
    expect(connectionAction(current, nodes, { ...lead, targetHandle: 'data' })).toBeUndefined();
    current.runs[0].pixelSignalGround = { receiverId: 'rx', port: grounds + 1 };
    current.runs[1].pixelSignalGround = { receiverId: 'removed', port: 1 };
    expect(graph(current).edges.some(e => e.data.pixelSignalGround)).toBe(false);
  });

  it('round-trips a receiver reference, re-plugs it and removes it without touching strip power or data', () => {
    const original = receiverProject(T8, R2F, true);
    Object.assign(original.runs[0], { controllerInstanceId: 'ctrl-1', controllerPort: 4 });
    const store = createAppStore();
    store.getState().createProject(original);
    const { nodes, edges } = graph(original);
    const choices = cableChoices(original, nodes, edges, calculateProjectPlan(original, libraries).powerPlan.mains.feeds,
      { node: nodes.find(n => n.id === 'receiver:rx')!, outputs: ['gnd:1', 'gnd:2'], inputs: ['power', 'gnd', 'rj45'] },
      { node: nodes.find(n => n.id === 'run:run-1')!, outputs: [], inputs: [RUN_GROUND_INPUT] });
    expect(choices.map(c => c.output)).toEqual(['GND 1', 'GND 2']);
    connectionAction(original, nodes, choices[1])!(store.getState());
    const restored = createAppStore();
    expect(restored.getState().importProjectJson(store.getState().exportProjectJson(original.id)!, true).success).toBe(true);
    const saved = restored.getState().projects[0];
    expect(saved.runs[0].pixelSignalGround).toEqual({ receiverId: 'rx', port: 2 });
    const edge = signalEdge(saved);
    expect(edge).toMatchObject({ source: 'receiver:rx', sourceHandle: 'gnd:2', target: 'run:run-1', targetHandle: RUN_GROUND_INPUT });
    const props = { project: saved, libraries, plan: calculateProjectPlan(saved, libraries), unitSystem: 'metric' as const };
    expect(buildCableSchedule(props).find(row => row.edge.data.pixelSignalGround)).toMatchObject({
      from: 'Garden Rx', detail: 'GND 2 to strip GND', amps: undefined,
    });
    const svg = renderToStaticMarkup(<WiringDiagramSvg {...props} />);
    expect(svg.match(/data-receiver-ground="rx:/g)).toHaveLength(2);
    expect(svg).toContain('reference only from Garden Rx GND 2');
    const moved = reconnectCable(reconnectInput(saved, edge, {
      source: 'receiver:rx', sourceHandle: 'gnd:1', target: edge.target, targetHandle: RUN_GROUND_INPUT,
    }));
    expect(moved?.patch.runs?.[0].pixelSignalGround).toEqual({ receiverId: 'rx', port: 1 });
    disconnectCable(restored.getState(), saved, nodes.find(n => n.id === edge.target)!.data, edge.data);
    const after = restored.getState().projects[0];
    expect(after.runs[0].pixelSignalGround).toBeUndefined();
    expect(after.runs[0]).toMatchObject({ controllerPort: 4, psuInstanceId: 'psu-1', psuOutput: 1 });
    const stripCables = (cables: CableEdge[]) => cables.filter(e => e.target === edge.target).map(e => e.id).sort();
    expect(stripCables(graph(after).edges)).toEqual(stripCables(edges));
  });

  it('keeps grounds local across an RJ45 move and releases only lost pins on a model change or deletion', () => {
    const original = receiverProject(T8, R4D, true);
    original.controllers.push({ ...original.controllers[0], id: 'ctrl-2', receivers: [] });
    original.distros = [
      { id: 'd', label: 'Distribution', distroLibraryId: libraries.distros[0].id, psuInstanceId: 'psu-1' },
      { id: 'n', label: 'Negative', distroLibraryId: negativeBar, busBar: { ...barDefaults, returnPsuId: 'psu-1' } },
    ];
    const store = createAppStore();
    const state = store.getState();
    const id = state.createProject(original);
    const current = () => store.getState().projects[0];
    const wire = (pin: number, target: string, targetHandle: string) => {
      const action = connectionAction(current(), graph(current()).nodes, {
        source: 'receiver:rx', sourceHandle: `gnd:${pin}`, target, targetHandle,
      });
      action?.(state);
      return !!action;
    };
    expect(wire(1, 'run:run-1', RUN_GROUND_INPUT)).toBe(true);
    expect(wire(2, 'distro:d', 'gnd:2')).toBe(true);
    expect(wire(3, 'distro:d', 'gnd:2')).toBe(false);
    expect(wire(2, 'distro:n', 'gnd:1')).toBe(false);
    expect(wire(3, 'distro:n', 'gnd:1')).toBe(true);
    expect(wire(4, 'psu:psu-1', 'gnd')).toBe(true);
    state.updateReceiver(id, 'ctrl-1', 'rx', {}, 'ctrl-2');
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(current())));
    expect(saved.controllers[1].receivers?.[0].distroGrounds?.[2]).toEqual({ distroId: 'd', output: 2 });
    expect(graph(saved).edges.filter(e => e.target === 'receiver:rx' && e.data.controllerGroundPort)).toHaveLength(2);
    expect(calculateProjectPlan(saved, libraries).powerPlan.distroPlans[1]).toMatchObject({ totalAmps: 0, outputCountRequired: 1 });
    state.updateReceiver(id, 'ctrl-2', 'rx', { receiverProductId: R2F });
    expect(current().groundLinks).toBeUndefined();
    expect(current().distros[1].busBar?.returns).toEqual({});
    expect(signalEdge(current()).source).toBe('receiver:rx');
    expect(graph(current()).edges.some(e => e.data.controllerGroundPort === 2)).toBe(true);
    state.deleteProjectReceiver(id, 'ctrl-2', 'rx');
    expect(current().runs[0].pixelSignalGround).toBeUndefined();
    expect(current().runs[0].psuInstanceId).toBe('psu-1');
  });
});
