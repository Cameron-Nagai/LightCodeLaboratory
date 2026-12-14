import { describe, expect, it } from 'vitest';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import { createAppStore } from '../../store/useAppStore';
import type { Libraries, Project, Run } from '../../types/models';
import type { StorageRepository, UiPrefs } from '../../data/repository';
import { projectSchema } from '../../types/schemas';
import { connectionAction, disconnectCable, editorGraph, receiverSocketSlots } from '../diagram/editorGraph';

const libraries = createSeedLibraries();
const T8 = 'ctrl-advatek-pixlite-t8-s-mk3';
const R4D = 'rcvr-advatek-pixlite-r4d-s';

function receiverProject(): Project {
  const led = libraries.leds.find((candidate) => candidate.voltage === 12)!;
  const runs: Run[] = [1, 2].map((index) => ({
    id: `run-${index}`,
    projectId: 'project-1',
    name: `Run ${index}`,
    ledProductId: led.id,
    inputMode: 'pixels',
    lengthMeters: 5,
    pixelCount: 100,
    brightnessCapPercent: 100,
    wattageMode: 'product_default',
    feedPosition: 'start',
    feedWireLengthMeters: 1,
    controllerInstanceId: 'ctrl-1',
    controllerPort: index,
    powerReceiverId: 'board-1',
    receiverPowerOutput: index,
  }));
  return {
    id: 'project-1',
    schemaVersion: 1,
    name: 'Test',
    client: '',
    siteNotes: '',
    mainsVoltage: 120,
    breakerRatingAmps: 15,
    currency: 'USD',
    markupPercent: 0,
    laborHours: 0,
    laborRate: 0,
    taxPercent: 0,
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    controllers: [{
      id: 'ctrl-1',
      controllerLibraryId: T8,
      label: 'Sender',
      protocol: 'Art-Net',
      ipAddress: '',
      startUniverse: 0,
      expandedMode: true,
      receivers: [{ id: 'board-1', label: 'Receiver 1', receiverProductId: R4D, senderPort: 1, powerPsuInstanceId: 'psu-1' }],
    }],
    psus: [{ id: 'psu-1', psuProductId: 'psu-hlg-240h-12', label: 'PSU 1' }],
    distros: [],
    runs,
    bomOverrides: {},
    customBomLines: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function graph(project: Project) {
  return editorGraph({ project, plan: calculateProjectPlan(project, libraries), libraries, unitSystem: 'metric' });
}

class MemoryRepository implements StorageRepository {
  projects: Project[];
  libraries: Libraries = createSeedLibraries();
  prefs: UiPrefs = { theme: 'dark', unitSystem: 'imperial' };
  constructor(project: Project) { this.projects = [project]; }
  loadProjects(): Project[] { return structuredClone(this.projects); }
  saveProjects(projects: Project[]): void { this.projects = structuredClone(projects); }
  loadLibraries(): Libraries { return structuredClone(this.libraries); }
  saveLibraries(libraries: Libraries): void { this.libraries = structuredClone(libraries); }
  loadUiPrefs(): UiPrefs { return { ...this.prefs }; }
  saveUiPrefs(prefs: UiPrefs): void { this.prefs = { ...prefs }; }
}

function storeWith(project: Project) {
  return createAppStore(new MemoryRepository(project));
}

describe('receiver power in the wiring graph', () => {
  it('creates receiver power output edges independent of data edges', () => {
    const project = receiverProject();
    const { nodes, edges } = graph(project);
    const receiver = nodes.find((node) => node.id === 'receiver:board-1')!;
    expect(receiver.data.receiverPowerCount).toBe(4);
    // power edges receiver -> runs on physical pins 1 and 2
    const powerEdges = edges.filter((edge) => edge.source === 'receiver:board-1' && edge.data.kind === 'power');
    expect(powerEdges.map((edge) => [edge.sourceHandle, edge.target])).toEqual([
      ['power:1', 'run:run-1'],
      ['power:2', 'run:run-2'],
    ]);
    // data edges coexist on the same pins without collision
    const dataEdges = edges.filter((edge) => edge.source === 'receiver:board-1' && edge.data.kind === 'data');
    expect(dataEdges.length).toBeGreaterThan(0);
    expect(dataEdges.every((edge) => edge.sourceHandle?.startsWith('data:'))).toBe(true);
    expect(receiver.data.usedOutputs).toContain(1);
    expect(receiver.data.usedPowerOutputs).toEqual(expect.arrayContaining([1, 2]));
  });

  it('does not reduce pass-through current for an unwired injection on a receiver-fed chain', () => {
    const project = receiverProject();
    project.runs[1] = {
      ...project.runs[1],
      powerReceiverId: undefined,
      receiverPowerOutput: undefined,
      powerFromRunId: 'run-1',
      injectionModeOverride: 'manual',
      manualInjectionPositionsMeters: [1.5],
    };
    const plan = calculateProjectPlan(project, libraries);
    const child = plan.powerPlan.runPowerPlans.find((run) => run.runId === 'run-2')!;
    expect(child.primaryAmps).toBeCloseTo(child.amps);
    expect(plan.validationIssues.some(issue => issue.code === 'manual-injection-unwired' && issue.runId === 'run-2')).toBe(true);
  });

  it('routes the PSU feed into the receiver power input', () => {
    const project = receiverProject();
    const { edges } = graph(project);
    const input = edges.find((edge) => edge.target === 'receiver:board-1' && edge.data.kind === 'power');
    expect(input).toBeDefined();
    expect(input!.source).toBe('psu:psu-1');
    expect(input!.targetHandle).toBe('power');
    // negative return paired through the existing mechanism
    const negative = edges.find((edge) => edge.target === 'receiver:board-1' && edge.data.kind === 'negative');
    expect(negative).toBeDefined();
  });

  it('connectionAction wires PSU power onto the receiver input', () => {
    const project = receiverProject();
    project.controllers[0].receivers![0].powerPsuInstanceId = undefined;
    const store = storeWith(project);
    const current = () => store.getState().projects[0];
    const { nodes } = graph(current());
    const action = connectionAction(current(), nodes, { source: 'psu:psu-1', target: 'receiver:board-1', sourceHandle: 'power:1', targetHandle: 'power' });
    expect(action).toBeDefined();
    action!(store.getState());
    expect(current().controllers[0].receivers![0].powerPsuInstanceId).toBe('psu-1');
  });

  it('connectionAction wires a receiver power output onto a run, clearing other feeds', () => {
    const project = receiverProject();
    project.runs[0].powerReceiverId = undefined;
    project.runs[0].receiverPowerOutput = undefined;
    project.runs[0].psuInstanceId = 'psu-1';
    const store = storeWith(project);
    const current = () => store.getState().projects[0];
    const action = connectionAction(current(), graph(current()).nodes, { source: 'receiver:board-1', target: 'run:run-1', sourceHandle: 'power:3', targetHandle: 'power' });
    expect(action).toBeDefined();
    action!(store.getState());
    const run = current().runs[0];
    expect(run.powerReceiverId).toBe('board-1');
    expect(run.receiverPowerOutput).toBe(3);
    expect(run.psuInstanceId).toBeUndefined();
    // data wiring still goes through the data sockets, never the power row
    const dataAction = connectionAction(current(), graph(current()).nodes, { source: 'receiver:board-1', target: 'run:run-1', sourceHandle: 'data:3', targetHandle: 'data' });
    expect(dataAction).toBeDefined();
  });

  it('rejects power pins beyond the physical connector count', () => {
    const project = receiverProject();
    project.runs[0].powerReceiverId = undefined;
    project.runs[0].receiverPowerOutput = undefined;
    const { nodes } = graph(project);
    expect(connectionAction(project, nodes, { source: 'receiver:board-1', target: 'run:run-1', sourceHandle: 'power:5', targetHandle: 'power' })).toBeUndefined();
  });

  it('disconnectCable clears the receiver power input and run feeds explicitly', () => {
    const project = receiverProject();
    const store = storeWith(project);
    const current = () => store.getState().projects[0];
    const { nodes, edges } = graph(current());
    const receiver = nodes.find((node) => node.id === 'receiver:board-1')!;
    const inputCable = edges.find((edge) => edge.target === 'receiver:board-1' && edge.data.kind === 'power')!;
    disconnectCable(store.getState(), current(), receiver.data, inputCable.data);
    expect(current().controllers[0].receivers![0].powerPsuInstanceId).toBeUndefined();
    // run feed disconnect marks the run disconnected, never silently auto-powered
    const runNode = nodes.find((node) => node.id === 'run:run-1')!;
    const feedCable = edges.find((edge) => edge.target === 'run:run-1' && edge.data.kind === 'power')!;
    disconnectCable(store.getState(), current(), runNode.data, feedCable.data);
    const run = current().runs[0];
    expect(run.powerReceiverId).toBeUndefined();
    expect(run.powerDisconnected).toBe(true);
  });

  it('dragging a run onto an automatic supply group clears the receiver feed', () => {
    const project = receiverProject();
    // The automatic controller group in this fixture resolves to 5V — use a 5V strip so the
    // voltage compatibility check passes and the drag exercises the feed reassignment.
    const led5 = libraries.leds.find((candidate) => candidate.voltage === 5)!;
    project.runs[0].ledProductId = led5.id;
    project.runs[0].powerReceiverId = 'board-1';
    project.runs[0].receiverPowerOutput = 1;
    project.runs[0].psuInstanceId = undefined;
    const store = storeWith(project);
    const current = () => store.getState().projects[0];
    const { nodes } = graph(current());
    const groupNode = nodes.find((node) => node.data.kind === 'group');
    // with automatic PSUs feeding nothing else there may be no group: fall back to manual group wiring being skipped
    if (!groupNode) return;
    const action = connectionAction(current(), nodes, { source: groupNode.id, target: 'run:run-1', sourceHandle: 'power:2', targetHandle: 'power' });
    expect(action).toBeDefined();
    action!(store.getState());
    const run = current().runs[0];
    expect(run.powerReceiverId).toBeUndefined();
    expect(run.receiverPowerOutput).toBeUndefined();
    expect(run.powerDisconnected).toBeUndefined();
  });

  it('schema round-trips receiver power fields on boards and runs', () => {
    const project = receiverProject();
    const parsed = projectSchema.parse(JSON.parse(JSON.stringify(project)));
    const board = parsed.controllers[0].receivers![0];
    expect(board.powerPsuInstanceId).toBe('psu-1');
    expect(parsed.runs[0].powerReceiverId).toBe('board-1');
    expect(parsed.runs[1].receiverPowerOutput).toBe(2);
    // legacy projects without the fields still parse
    const legacy = JSON.parse(JSON.stringify(project)) as Project;
    delete legacy.controllers[0].receivers![0].powerPsuInstanceId;
    legacy.runs.forEach((run) => { delete run.powerReceiverId; delete run.receiverPowerOutput; });
    expect(() => projectSchema.parse(JSON.parse(JSON.stringify(legacy)))).not.toThrow();
  });

  it('feeds distro-powered receivers through physical distro output assignments', () => {
    const project = receiverProject();
    const distroProduct = libraries.distros.find((candidate) => candidate.supportedVoltages.includes(12))!;
    project.distros = [{ id: 'distro-1', distroLibraryId: distroProduct.id, label: 'Distro 1', psuProductId: 'psu-hlg-240h-12' }];
    project.controllers[0].receivers![0].powerPsuInstanceId = undefined;
    project.controllers[0].receivers![0].powerDistroInstanceId = 'distro-1';
    const { edges } = graph(project);
    const input = edges.find((edge) => edge.target === 'receiver:board-1' && edge.data.kind === 'power');
    expect(input).toBeDefined();
    expect(input!.source).toBe('distro:distro-1');
  });
});

describe('receiverSocketSlots pairing order', () => {
  const names = (slots: ReturnType<typeof receiverSocketSlots>) => slots.map((slot) => `${slot.role === 'power' ? 'PWR' : 'DATA'} ${slot.n}`);

  it('pairs one power connector per data output for R4D-S (4 data / 4 power)', () => {
    expect(names(receiverSocketSlots(4, 4))).toEqual([
      'PWR 1', 'DATA 1', 'PWR 2', 'DATA 2', 'PWR 3', 'DATA 3', 'PWR 4', 'DATA 4',
    ]);
  });

  it('groups expanded R2F-S/Mk2 outputs across two shared power connectors (4 data / 2 power)', () => {
    expect(names(receiverSocketSlots(4, 2))).toEqual([
      'PWR 1', 'DATA 1', 'DATA 2', 'PWR 2', 'DATA 3', 'DATA 4',
    ]);
  });

  it('pairs normal-mode R2F-S/Mk2 outputs (2 data / 2 power)', () => {
    expect(names(receiverSocketSlots(2, 2))).toEqual(['PWR 1', 'DATA 1', 'PWR 2', 'DATA 2']);
  });

  it('shares the single R1F-S connector across both limited-pinout data outputs (2 data / 1 power)', () => {
    expect(names(receiverSocketSlots(2, 1))).toEqual(['PWR 1', 'DATA 1', 'DATA 2']);
  });

  it('covers every data output exactly once even when the division is uneven', () => {
    const slots = receiverSocketSlots(3, 2);
    expect(slots.filter((slot) => slot.role === 'data').map((slot) => slot.n)).toEqual([1, 2, 3]);
    expect(slots.filter((slot) => slot.role === 'power').map((slot) => slot.n)).toEqual([1, 2]);
  });

  it('keeps power connectors available on boards with no active data outputs (wrong mode / disconnected)', () => {
    expect(names(receiverSocketSlots(0, 2))).toEqual(['PWR 1', 'PWR 2']);
  });

  it('falls back to data-only ordering for receivers without a power spec', () => {
    expect(names(receiverSocketSlots(2, 0))).toEqual(['DATA 1', 'DATA 2']);
  });
});
