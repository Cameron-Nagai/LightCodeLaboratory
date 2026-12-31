import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { calculateProjectPlan } from '../../engine';
import { createSeedLibraries } from '../../data/seedLibraries';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import { createAppStore } from '../../store/useAppStore';
import type { Project, ProjectController } from '../../types/models';
import { approveSenderMode } from '../controllers/senderMode';
import { cableChoices } from '../diagram/cableChoices';
import { connectionAction, disconnectCable, editorGraph, nodeId, receiverCableWarning, type ApproveNormalMode } from '../diagram/editorGraph';
import { WiringDiagramSvg } from '../diagram/WiringDiagramSvg';
import { addDiagramHardware } from '../diagram/addHardware';
import { duplicateDiagramHardware, duplicateDiagramSelection } from '../diagram/duplicateHardware';

const libraries = createSeedLibraries();
const T8 = 'ctrl-advatek-pixlite-t8-s-mk3';
const T16X = 'ctrl-advatek-pixlite-t16x-s-mk3';
const MK2 = 'ctrl-sheet-advatek-pixlite-16-long-range-mk2';
const MK2_RX = 'rcvr-advatek-pixlite-mk2-long-range-receiver';
const ISOLATED = 'rcvr-advatek-pixlite-mk2-isolated-receiver';
const R1F = 'rcvr-advatek-pixlite-r1f-s';
const R2F = 'rcvr-advatek-pixlite-r2f-s';
const R4D = 'rcvr-advatek-pixlite-r4d-s';

function senderProject(receivers?: ProjectController['receivers']): Project {
  const controller: ProjectController = {
    id: 'ctrl-1', controllerLibraryId: T8, label: 'T8 Sender', protocol: 'Art-Net',
    ipAddress: '', startUniverse: 0,
    receivers: receivers ?? [{ id: 'board-1', label: 'Receiver 1', receiverProductId: R2F, senderPort: 1 }],
  };
  return {
    id: 'p1', schemaVersion: 1, name: 'LR Project', client: '', siteNotes: '', mainsVoltage: 120, breakerRatingAmps: 15,
    currency: 'USD', markupPercent: 0, laborHours: 0, laborRate: 0, taxPercent: 0,
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    controllers: [controller], psus: [], distros: [],
    runs: [{
      id: 'run-1', projectId: 'p1', name: 'Run 1', ledProductId: libraries.leds[0].id,
      inputMode: 'pixels', lengthMeters: 2, pixelCount: 100, brightnessCapPercent: 100,
      wattageMode: 'product_default', feedPosition: 'start', feedWireLengthMeters: 2,
      controllerInstanceId: 'ctrl-1', controllerPort: 1,
    }],
    bomOverrides: {}, customBomLines: [], createdAt: '', updatedAt: '',
  };
}

function graph(project: Project) {
  return editorGraph({ project, plan: calculateProjectPlan(project, libraries), libraries, unitSystem: 'metric' });
}

describe('T8-S mode and RJ45 dialogs', () => {
  const approve: ApproveNormalMode = request => 'receiver' in request && approveSenderMode({ ...request, libraries, expanded: false });
  afterEach(() => vi.unstubAllGlobals());

  it('names the incompatible wired receivers, not compatible boards or disconnected spares', () => {
    const controller = senderProject([
      { id: 'a', label: 'Porch', receiverProductId: R1F, senderPort: 3 },
      { id: 'b', label: 'Garage', receiverProductId: R2F, senderPort: 4 },
      { id: 'c', label: 'Spare', receiverProductId: R1F },
      { id: 'd', label: 'Roof', receiverProductId: R1F, senderPort: 8 },
    ]).controllers[0];
    const alert = vi.fn();
    vi.stubGlobal('window', { alert });
    expect(approveSenderMode({ controller, libraries, expanded: true })).toBe(false);
    expect(alert).toHaveBeenCalledTimes(1);
    const message = alert.mock.calls[0][0];
    expect(message).toContain('Cannot switch T8 Sender to Expanded Mode');
    expect(message).toContain('RJ45 3: Porch (R1F-S Receiver)');
    expect(message).toContain('RJ45 8: Roof (R1F-S Receiver)');
    expect(message).not.toMatch(/Spare|Garage|swap/);
  });

  it('asks only on drop, cancels without edits, then connects the chosen jack and switches mode in one undo step', () => {
    const project = senderProject([
      { id: 'a', label: 'Porch', receiverProductId: R1F },
      { id: 'b', label: 'Garage', receiverProductId: R2F, senderPort: 2 },
    ]);
    project.controllers[0].expandedMode = true;
    project.runs[0].controllerPort = 6; // RJ45 2, D2
    project.runs.push({ ...project.runs[0], id: 'extra', controllerPort: 7 }); // D3 is expanded-only
    const store = createAppStore();
    store.getState().createProject(project);
    store.getState().clearHistory();
    const before = store.getState().projects[0];
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('window', { confirm });
    const plan = calculateProjectPlan(before, libraries);
    expect(plan.validationIssues.some(issue => issue.code === 'receiver-incompatible')).toBe(false);
    const { nodes, edges } = graph(before);
    const choices = cableChoices(before, nodes, edges, plan.powerPlan.mains.feeds,
      { node: nodes.find(n => n.id === 'receiver:a')!, inputs: ['rj45'], outputs: [] },
      { node: nodes.find(n => n.id === 'controller:ctrl-1')!, inputs: [], outputs: ['rj45:2', 'rj45:5'] });
    expect(choices.map(choice => choice.sourceHandle)).toEqual(['rj45:5']);
    const connect = connectionAction(before, nodes, choices[0])!;
    expect(confirm).not.toHaveBeenCalled();
    expect(connect(store.getState())).toBe(false);
    expect(connect(store.getState(), approve)).toBe(false);
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/R1F-S Receiver.*requires Normal Mode[\s\S]*Expanded Mode to Normal Mode.*RJ45 5/));
    expect(store.getState().projects[0]).toBe(before);
    expect(store.getState().canUndo).toBe(false);

    connect(store.getState(), approve);
    const after = store.getState().projects[0];
    expect(after.controllers[0].expandedMode).toBeUndefined();
    expect(after.controllers[0].receivers).toMatchObject([
      { id: 'a', receiverProductId: R1F, senderPort: 5 }, { id: 'b', receiverProductId: R2F, senderPort: 2 },
    ]);
    expect(after.runs[0].controllerPort).toBe(4);
    expect(after.runs[1].dataDisconnected).toBe(true);
    expect(graph(after).edges.some(e => e.sourceHandle === 'rj45:5' && e.target === 'receiver:a')).toBe(true);
    expect(store.getState().undo()).toBe(true);
    expect(store.getState().projects[0]).toEqual(before);
  });

  it('explains why an R4D-S blocks an R1F-S connection instead of replacing either board', () => {
    const project = senderProject([
      { id: 'a', label: 'Porch', receiverProductId: R1F },
      { id: 'b', label: 'Roof', receiverProductId: R4D, senderPort: 1 },
    ]);
    project.controllers[0].expandedMode = true;
    const diagram = { project, plan: calculateProjectPlan(project, libraries), libraries, unitSystem: 'metric' as const };
    const { nodes } = editorGraph(diagram);
    const source = 'controller:ctrl-1', target = 'receiver:a';
    expect(connectionAction(project, nodes, { source, target, sourceHandle: 'rj45:4', targetHandle: 'rj45' })).toBeUndefined();
    const warning = receiverCableWarning(diagram, nodes, target, source)!;
    expect(warning.message).toMatch(/Porch requires Normal Mode[\s\S]*RJ45 1: Roof \(R4D-S Receiver\)/);
    expect(warning.ports).toEqual([2, 3, 4, 5, 6, 7, 8]);
    const store = createAppStore();
    store.getState().createProject(project);
    const before = store.getState().projects[0];
    store.getState().updateReceiver(before.id, 'ctrl-1', 'a', { senderPort: 4 }, 'ctrl-1', 'normal');
    expect(store.getState().projects[0]).toBe(before);
  });
});

describe('editorGraph long-range receivers', () => {
  it.each([
    [T8, false, [R2F, R1F]],
    [T8, true, [R4D, R2F]],
    [T16X, false, [R1F]],
    [T16X, true, [R1F, R2F]],
    [MK2, false, [MK2_RX, ISOLATED]],
    [MK2, true, [MK2_RX, ISOLATED]],
  ] as const)('agrees on saved cables, validation, drops and phone options for %s (expanded: %s)', (controllerLibraryId, expandedMode, allowed) => {
    // A stale import can contain any of the five models on this sender.
    const boards = [R1F, R2F, R4D, MK2_RX, ISOLATED].map((receiverProductId, index) => ({
      id: `board-${index}`, label: `Board ${index}`, receiverProductId, senderPort: index + 1,
    }));
    const project = senderProject(boards);
    Object.assign(project.controllers[0], { controllerLibraryId, expandedMode });
    const plan = calculateProjectPlan(project, libraries);
    const { nodes, edges } = editorGraph({ project, plan, libraries, unitSystem: 'metric' });
    const sender = nodes.find(n => n.id === 'controller:ctrl-1')!;
    for (const board of boards) {
      const receiver = nodes.find(n => n.id === nodeId('receiver', board.id))!;
      const supported = allowed.some(id => id === board.receiverProductId);
      expect(edges.some(edge => edge.target === receiver.id && edge.data.kind === 'rj45')).toBe(supported);
      expect(plan.validationIssues.some(issue => issue.code === 'receiver-incompatible' && issue.message.includes(board.label))).toBe(!supported);
      const connection = { source: sender.id, sourceHandle: 'rj45:6', target: receiver.id, targetHandle: 'rj45' };
      expect(Boolean(connectionAction(project, nodes, connection))).toBe(supported);
      const choices = cableChoices(project, nodes, edges, plan.powerPlan.mains.feeds,
        { node: sender, inputs: [], outputs: ['rj45:1', 'rj45:6'] },
        { node: receiver, inputs: ['rj45'], outputs: [] });
      expect(choices.map(choice => choice.sourceHandle)).toEqual(supported ? ['rj45:6'] : []);
    }
  });

  it('does not allow a PixLite receiver to act as a chain pass-through', () => {
    const project = senderProject([
      { id: 'a', label: 'First', receiverProductId: R2F, senderPort: 1 },
      { id: 'b', label: 'Second', receiverProductId: R1F },
    ]);
    expect(connectionAction(project, graph(project).nodes, {
      source: 'receiver:a', sourceHandle: 'rj45:1', target: 'receiver:b', targetHandle: 'rj45',
    })).toBeUndefined();
  });

  it('keeps sender LAN and differential receiver jacks independent', () => {
    const project = senderProject();
    project.lightingModules = [{ id: 'pc', label: 'Show PC', kind: 'showPc', artnetIn: 0, artnetOut: 1, inputs: [] }];
    const { nodes } = graph(project);
    const source = nodeId('showPc', 'pc');
    const sender = nodeId('controller', 'ctrl-1');
    const board = nodeId('receiver', 'board-1');
    expect(connectionAction(project, nodes, { source, sourceHandle: 'artnet:1', target: board, targetHandle: 'rj45' })).toBeUndefined();
    expect(connectionAction(project, nodes, { source, sourceHandle: 'artnet:1', target: sender, targetHandle: 'artnet:in:1' })).toBeDefined();
    project.controllers[0].ethernetInput = { source: 'pc', output: 1 };
    expect(graph(project).edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ source, target: sender, targetHandle: 'artnet:in:1' }),
      expect.objectContaining({ source: sender, target: board, targetHandle: 'rj45' }),
    ]));
  });

  it('rebuilds RJ45, data, local power and signal ground on the copied receiver', () => {
    const project = senderProject();
    Object.assign(project.runs[0], {
      powerReceiverId: 'board-1', receiverPowerOutput: 2, pixelSignalGround: { receiverId: 'board-1', port: 1 },
    });
    const store = createAppStore();
    const id = store.getState().createProject(project);
    const props = () => {
      const current = store.getState().projects.find(p => p.id === id)!;
      return { project: current, libraries, plan: calculateProjectPlan(current, libraries), unitSystem: 'metric' as const };
    };
    const { nodes } = editorGraph(props());
    const targets = nodes.filter(n => ['controller', 'receiver', 'run'].includes(n.data.kind))
      .reverse().map(node => ({ node, position: node.position }));
    const ids = duplicateDiagramSelection(store.getState, props(), targets, nodes);
    const edges = editorGraph(props()).edges.filter(e => ids.includes(e.source) || ids.includes(e.target));
    expect(edges.every(e => ids.includes(e.source) && ids.includes(e.target))).toBe(true);
    expect(edges.map(e => e.data.kind)).toEqual(expect.arrayContaining(['rj45', 'data', 'power']));
    expect(edges.find(e => e.data.kind === 'power')?.sourceHandle).toBe('power:2');
    expect(edges.find(e => e.data.pixelSignalGround)).toMatchObject({
      source: ids.find(id => id.startsWith('receiver:')), sourceHandle: 'gnd:1', target: ids.find(id => id.startsWith('run:')),
    });
  });

  it('keeps a dropped AC sender and a copied receiver off mains, RJ45 and automatic converter feeds when off', () => {
    const project = senderProject();
    project.autoConnectDroppedRuns = false;
    project.assumptions.preferredControllerId = T8;
    project.assumptions.autoStepDown = { enabled: true, inputVoltage: 48, outputVoltage: 12, ratedOutputWatts: 200, efficiencyPercent: 90, shareControllers: false };
    const store = createAppStore();
    const id = store.getState().createProject(project);
    const props = () => {
      const current = store.getState().projects.find(p => p.id === id)!;
      return { project: current, libraries, plan: calculateProjectPlan(current, libraries), unitSystem: 'metric' as const };
    };
    const sender = nodeId('controller', addDiagramHardware(store.getState(), props(), 'controller'));
    const { nodes } = editorGraph(props());
    const receiver = duplicateDiagramHardware(store.getState(), props(), nodes.find(n => n.data.kind === 'receiver')!, { x: 0, y: 0 }, nodes);
    expect(receiver).toBeTruthy();
    const after = editorGraph(props());
    expect(after.nodes.some(n => n.id === receiver)).toBe(true);
    for (const key of [sender, receiver]) expect(after.edges.filter(e => e.source === key || e.target === key)).toEqual([]);
  });

  it('creates receiver nodes wired to the sender with rj45 links', () => {
    const { nodes, edges } = graph(senderProject());
    const receiver = nodes.find((node) => node.data.kind === 'receiver');
    expect(receiver).toBeDefined();
    expect(receiver?.data.senderId).toBe('ctrl-1');
    expect(receiver?.data.receiverPorts).toEqual([1, 2]);
    const rj45 = edges.find((edge) => edge.data.kind === 'rj45');
    expect(rj45).toBeDefined();
    expect(rj45?.source).toBe(nodeId('controller', 'ctrl-1'));
    expect(rj45?.target).toBe(receiver?.id);
    expect(rj45?.data.output).toBe(1);
    expect(String(rj45?.label)).toContain('RJ45');
    expect(String(rj45?.label)).not.toContain('AWG');
  });

  it('routes run data edges from the receiver, never direct from the sender', () => {
    const { edges } = graph(senderProject());
    const data = edges.find((edge) => edge.data.kind === 'data' && edge.target === nodeId('run', 'run-1'));
    expect(data).toBeDefined();
    expect(data?.source).toBe(nodeId('receiver', 'board-1'));
    expect(data?.source).not.toBe(nodeId('controller', 'ctrl-1'));
  });

  it('blocks direct sender-to-run connections', () => {
    const project = senderProject();
    const { nodes } = graph(project);
    const action = connectionAction(project, nodes, {
      source: nodeId('controller', 'ctrl-1'), target: nodeId('run', 'run-1'),
      sourceHandle: 'data:1', targetHandle: 'data',
    });
    expect(action).toBeUndefined();
  });

  it('receiver-to-run connections translate the local pin to the sender global port', () => {
    const project = senderProject([{ id: 'board-1', label: 'Receiver 1', receiverProductId: R2F, senderPort: 3 }]);
    const disconnectedRunProject = { ...project, runs: [{ ...project.runs[0], controllerInstanceId: undefined, controllerPort: undefined }] };
    const { nodes } = graph(disconnectedRunProject);
    const action = connectionAction(disconnectedRunProject, nodes, {
      source: nodeId('receiver', 'board-1'), target: nodeId('run', 'run-1'),
      sourceHandle: 'data:2', targetHandle: 'data',
    });
    expect(action).toBeDefined();
    const store = createAppStore();
    store.getState().createProject(disconnectedRunProject);
    action!(store.getState());
    const run = store.getState().projects[0].runs[0];
    expect(run.controllerInstanceId).toBe('ctrl-1');
    // RJ45 3 local output 2 -> global (3-1)*2+2 = 6
    expect(run.controllerPort).toBe(6);
  });

  it('compatible sender-to-receiver rewiring updates the board senderPort', () => {
    const project = senderProject([{ id: 'board-1', label: 'Receiver 1', receiverProductId: R2F }]);
    const { nodes } = graph(project);
    const action = connectionAction(project, nodes, {
      source: nodeId('controller', 'ctrl-1'), target: nodeId('receiver', 'board-1'),
      sourceHandle: 'rj45:4', targetHandle: 'rj45',
    });
    expect(action).toBeDefined();
    const store = createAppStore();
    store.getState().createProject(project);
    action!(store.getState());
    expect(store.getState().projects[0].controllers[0].receivers?.[0].senderPort).toBe(4);
  });

  it('disconnecting an rj45 cable clears senderPort but keeps the board', () => {
    const project = senderProject();
    const store = createAppStore();
    store.getState().createProject(project);
    const { nodes, edges } = graph(store.getState().projects[0]);
    const rj45 = edges.find((edge) => edge.data.kind === 'rj45')!;
    const receiverNode = nodes.find((node) => node.data.kind === 'receiver')!;
    disconnectCable(store.getState(), store.getState().projects[0], receiverNode.data, rj45.data);
    const ctrl = store.getState().projects[0].controllers[0];
    expect(ctrl.receivers).toHaveLength(1);
    expect(ctrl.receivers?.[0].senderPort).toBeUndefined();
  });
});

describe('editorGraph cross-sender receiver moves', () => {
  function twoSenderProject(): Project {
    const project = senderProject();
    project.controllers = [
      { ...project.controllers[0], receivers: [{ id: 'board-1', label: 'Receiver 1', receiverProductId: R2F, senderPort: 1 }] },
      { id: 'ctrl-2', controllerLibraryId: T8, label: 'Second Sender', protocol: 'Art-Net', ipAddress: '', startUniverse: 0, receivers: [] },
    ];
    return project;
  }

  it('moving a receiver to a free RJ45 on another sender changes owner and repatches the run controller', () => {
    const project = twoSenderProject();
    const { nodes } = graph(project);
    const action = connectionAction(project, nodes, {
      source: nodeId('controller', 'ctrl-2'), target: nodeId('receiver', 'board-1'),
      sourceHandle: 'rj45:3', targetHandle: 'rj45',
    });
    expect(action).toBeDefined();
    const store = createAppStore();
    store.getState().createProject(project);
    action!(store.getState());
    const updated = store.getState().projects[0];
    expect(updated.controllers.find((c) => c.id === 'ctrl-1')?.receivers).toHaveLength(0);
    const moved = updated.controllers.find((c) => c.id === 'ctrl-2')?.receivers?.find((b) => b.id === 'board-1');
    expect(moved?.senderPort).toBe(3);
    // the manual run follows its receiver: ctrl-2 RJ45 3 output 1 -> global (3-1)*2+1 = 5
    expect(updated.runs[0].controllerInstanceId).toBe('ctrl-2');
    expect(updated.runs[0].controllerPort).toBe(5);
  });

  it('blocks moves to a full sender and incompatible receiver models', () => {
    const project = twoSenderProject();
    // fill ctrl-2 to capacity 8
    project.controllers[1].receivers = Array.from({ length: 8 }, (_, index) => ({
      id: `fill-${index}`, label: `Fill ${index}`, receiverProductId: R2F, senderPort: index + 1,
    }));
    const fullGraph = graph(project);
    const fullMove = connectionAction(project, fullGraph.nodes, {
      source: nodeId('controller', 'ctrl-2'), target: nodeId('receiver', 'board-1'),
      sourceHandle: 'rj45:2', targetHandle: 'rj45',
    });
    expect(fullMove).toBeUndefined();

    // incompatible: R4D-S board cannot wire to a normal-mode T8 sender (expanded-only model)
    const incompatible = twoSenderProject();
    incompatible.controllers[0].receivers = [{ id: 'board-1', label: 'R4D board', receiverProductId: 'rcvr-advatek-pixlite-r4d-s' }];
    const incompatibleGraph = graph(incompatible);
    const badMove = connectionAction(incompatible, incompatibleGraph.nodes, {
      source: nodeId('controller', 'ctrl-1'), target: nodeId('receiver', 'board-1'),
      sourceHandle: 'rj45:1', targetHandle: 'rj45',
    });
    expect(badMove).toBeUndefined();
  });

  it.each([R4D, R2F])('connects an expanded-compatible %s without prompting or changing mode', receiverProductId => {
    const project = senderProject([{ id: 'board-1', label: 'Compatible', receiverProductId }]);
    project.controllers[0].expandedMode = true;
    const { nodes } = graph(project);
    const action = connectionAction(project, nodes, {
      source: nodeId('controller', 'ctrl-1'), target: nodeId('receiver', 'board-1'),
      sourceHandle: 'rj45:2', targetHandle: 'rj45',
    });
    const store = createAppStore();
    store.getState().createProject(project);
    const approve = vi.fn();
    action!(store.getState(), approve);
    expect(approve).not.toHaveBeenCalled();
    expect(store.getState().projects[0].controllers[0]).toMatchObject({
      expandedMode: true, receivers: [{ receiverProductId, senderPort: 2 }],
    });
  });
});

describe('WiringDiagramSvg receiver tier', () => {
  it('separates RJ45 lanes when a sender drives multiple receiver boards', () => {
    const project = senderProject(Array.from({ length: 6 }, (_, i) => ({
      id: `board-${i}`, label: `Receiver ${i}`, receiverProductId: R2F, senderPort: i + 1,
    })));
    const plan = calculateProjectPlan(project, libraries);
    const svg = renderToStaticMarkup(<WiringDiagramSvg project={project} plan={plan} libraries={libraries} unitSystem="imperial" />);
    const levels = [...svg.matchAll(/data-rj45-link="[^"]+"><path d="M [\d.]+ [\d.]+ L [\d.]+ ([\d.]+)/g)].map(match => Number(match[1]));
    expect(new Set(levels).size).toBe(6);
  });

  it('renders receiver cards and physical RJ45 links, no fictitious sender data wires', () => {
    const project = senderProject();
    const plan = calculateProjectPlan(project, libraries);
    const svg = renderToStaticMarkup(<WiringDiagramSvg project={project} plan={plan} libraries={libraries} unitSystem="imperial" />);
    expect(svg).toContain('data-receiver-card="board-1"');
    expect(svg).toContain('data-rj45-link="ctrl-1:1"');
    expect(svg).toContain('RECEIVERS');
    expect(svg).toContain('RJ45 1');
    expect(svg).toContain('data-controller-feed="run-1"');
  });

  it('renders idle disconnected boards with room in the receiver tier', () => {
    const project = senderProject([
      { id: 'board-1', label: 'Receiver 1', receiverProductId: R2F, senderPort: 1 },
      { id: 'board-2', label: 'Idle Board', receiverProductId: R2F },
    ]);
    const plan = calculateProjectPlan(project, libraries);
    const svg = renderToStaticMarkup(<WiringDiagramSvg project={project} plan={plan} libraries={libraries} unitSystem="imperial" />);
    expect(svg).toContain('data-receiver-card="board-2"');
    expect(svg).not.toContain('data-rj45-link="ctrl-1:undefined"');
    expect(svg).toContain('no RJ45');
  });

  it('keeps many idle boards inside the view bounds without overlapping', () => {
    const project = senderProject([
      { id: 'board-1', label: 'Receiver 1', receiverProductId: R2F, senderPort: 1 },
      ...Array.from({ length: 5 }, (_, index) => ({ id: `idle-${index}`, label: `Idle ${index}`, receiverProductId: R2F })),
    ]);
    const plan = calculateProjectPlan(project, libraries);
    const svg = renderToStaticMarkup(<WiringDiagramSvg project={project} plan={plan} libraries={libraries} unitSystem="imperial" />);
    for (let index = 0; index < 5; index += 1) {
      expect(svg).toContain(`data-receiver-card="idle-${index}"`);
    }
    // every idle receiver card's left edge must lie inside the svg width without overlap.
    // idle boards have no rj45 link, so the first rect in their group is the card itself.
    const width = Number(svg.match(/viewBox="0 0 (\d+) \d+"/)?.[1]);
    const positions = [...svg.matchAll(/data-receiver-card="idle-\d"[\s\S]{0,200}?<rect x="([\d.]+)"/g)].map((match) => Number(match[1]));
    expect(positions.length).toBe(5);
    for (const x of positions) {
      expect(x).toBeGreaterThan(0);
      expect(x + 200).toBeLessThanOrEqual(width);
    }
    const sorted = positions.sort((a, b) => a - b);
    for (let index = 1; index < sorted.length; index += 1) {
      expect(sorted[index] - sorted[index - 1]).toBeGreaterThanOrEqual(200);
    }
  });

  it('direct controllers render unchanged without a receiver tier', () => {
    const project = senderProject();
    project.controllers = [{ ...project.controllers[0], controllerLibraryId: 'ctrl-advatek-pixlite-16-mkii', receivers: undefined }];
    const plan = calculateProjectPlan(project, libraries);
    const svg = renderToStaticMarkup(<WiringDiagramSvg project={project} plan={plan} libraries={libraries} unitSystem="imperial" />);
    expect(svg).not.toContain('data-receiver-card');
    expect(svg).not.toContain('RECEIVERS');
    expect(svg).toContain('data-controller-feed="run-1"');
  });
});
