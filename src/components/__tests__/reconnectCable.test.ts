import { describe, expect, it } from 'vitest';
import { createSeedLibraries } from '../../data/seedLibraries';
import { memoryRepository } from '../../data/repository';
import { calculateProjectPlan } from '../../engine';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import { projectSchema } from '../../types/schemas';
import { testLibraries, testProject, testRun } from '../../engine/__tests__/helpers';
import { createAppStore } from '../../store/useAppStore';
import type { Libraries, Project, ProjectController } from '../../types/models';
import { editorGraph, nodeId, type CableEdge } from '../diagram/editorGraph';
import { RUN_GROUND_INPUT } from '../diagram/dcReturns';
import { cableGrabAtSocket, canReconnectCable, connectionForCableSocketGrab, reconnectCable, validateCableReconnect } from '../diagram/reconnectCable';

const libraries = testLibraries();

describe('automatic output overrides', () => {
  function automatic(autoDistroEnabled: boolean, lengths: number[]) {
    return testProject({ controllers: [], assumptions: { ...DEFAULT_ASSUMPTIONS, autoPsuEnabled: true, autoDistroEnabled },
      runs: lengths.map((lengthMeters, i) => testRun({ id: `r${i}`, lengthMeters, injectionModeOverride: 'manual' })) });
  }

  it.each([true, false])('moves and swaps primary and injection outputs without changing load grouping (boards %s)', boards => {
    const project = automatic(boards, [1, 1]);
    project.runs[0].manualInjectionPositionsMeters = [0.5];
    const power = graph(project).edges.filter(e => e.data.kind === 'power' && e.target === 'run:r0');
    const main = power.find(e => e.data.injectionKey === undefined)!;
    const tap = power.find(e => e.data.injectionKey !== undefined)!;
    const swap = reconnectCable(inputFor(project, main, { ...main, sourceHandle: tap.sourceHandle }));
    expect(swap).toBeDefined();
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(patched(project, swap!.patch))));
    const after = graph(saved);
    expect(after.edges.find(e => e.id === main.id)?.sourceHandle).toBe(tap.sourceHandle);
    expect(after.edges.find(e => e.id === tap.id)?.sourceHandle).toBe(main.sourceHandle);
    expect(after.edges.find(e => e.data.kind === 'negative' && e.target === tap.target && e.data.injectionKey !== undefined)?.sourceHandle).toBe(main.sourceHandle);
    if (boards) expect(after.plan.powerPlan.distroPlans[0].outputAssignments.find(a => a.kind === 'injection')?.output).toBe(main.data.output);
    const move = reconnectCable(inputFor(saved, tap, { ...tap, sourceHandle: 'power:4' }))!;
    expect(graph(patched(saved, move.patch)).edges.find(e => e.id === tap.id)?.data.output).toBe(4);
    expect(reconnectCable(inputFor(saved, tap, { ...tap, sourceHandle: 'power:99' }))).toBeUndefined();
    expect(saved.runs.map(r => r.distroInstanceId)).toEqual([undefined, undefined]);
  });

  it.each([true, false])('swaps single feeds between sibling modules and rechecks wattage (boards %s)', boards => {
    const project = automatic(boards, [2, 1, 2]);
    const before = graph(project);
    const first = before.edges.find(e => e.data.kind === 'power' && e.target === 'run:r1')!;
    const last = before.edges.find(e => e.data.kind === 'power' && e.target === 'run:r2')!;
    expect(first.source).not.toBe(last.source);
    const result = reconnectCable(inputFor(project, first, { ...first, source: last.source, sourceHandle: last.sourceHandle }))!;
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(patched(project, result.patch))));
    const after = graph(saved);
    expect(after.plan.powerPlan.psuGroups.map(g => g.groupWatts)).toEqual(boards ? [72, 18] : [54, 36]);
    expect(after.edges.find(e => e.id === result.edgeId)?.source).toBe(last.source);
    expect(after.edges.find(e => e.data.kind === 'power' && e.target === last.target)?.source).toBe(first.source);
  });

  it.each([true, false])('keeps a manual overload and reports it after reload (boards %s)', boards => {
    const project = automatic(boards, [2, 1, 2]);
    const before = graph(project);
    const feeds = before.edges.filter(e => e.data.kind === 'power' && e.target.startsWith('run:'));
    const dest = feeds.find(e => e.target === 'run:r0')!.source;
    const cable = feeds.find(e => e.source !== dest)!;
    const moved = reconnectCable(inputFor(project, cable, { ...cable, source: dest, sourceHandle: 'power:3' }))!;
    const after = graph(projectSchema.parse(JSON.parse(JSON.stringify(patched(project, moved.patch)))));
    expect(after.edges.find(e => e.id === moved.edgeId)?.source).toBe(dest);
    expect(after.plan.powerPlan.psuGroups.some(group => group.overloaded)).toBe(true);
    expect(after.plan.validationIssues.some(issue => issue.code === 'power-supply-overload')).toBe(true);
  });

  it('swaps PSU leads feeding generated boards with cable lengths following each board', () => {
    const project = automatic(true, [2, 1, 2]);
    const [a, b] = graph(project).edges.filter(e => e.data.kind === 'power' && e.target.startsWith('distro:'));
    project.cableLengthsMeters = { [a.id]: 2, [b.id]: 5 };
    const result = reconnectCable(inputFor(project, a, { ...a, source: b.source, sourceHandle: b.sourceHandle }))!;
    const after = graph(patched(project, result.patch));
    expect(after.plan.powerPlan.psuGroups.map(g => g.groupWatts)).toEqual([36, 54]);
    expect(after.edges.find(e => e.id === result.edgeId)?.data.lengthMeters).toBe(2);
    expect(after.edges.find(e => e.data.kind === 'power' && e.target === b.target)?.data.lengthMeters).toBe(5);
  });

  it('holds the wiring through load changes and reload, then resumes sizing on demand', () => {
    const project = automatic(true, [1, 1]);
    project.assumptions.autoMainsEnabled = true;
    const before = graph(project);
    const a = before.edges.find(e => e.data.kind === 'power' && e.target === 'run:r0')!;
    const result = reconnectCable(inputFor(project, a, { ...a, sourceHandle: 'power:2' }))!;
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(patched(project, result.patch))));
    expect(saved.powerOverride).toBeDefined();
    const store = createAppStore(memoryRepository({ projects: [saved], libraries }));
    const current = () => store.getState().projects[0];
    store.getState().bulkUpdateRuns(project.id, ['r0', 'r1'], { lengthMeters: 2.5 });
    const held = graph(current());
    expect(held.plan.powerPlan.psuGroups).toHaveLength(1);
    expect(held.plan.powerPlan.psuGroups[0]).toMatchObject({ groupWatts: 90, overloaded: true });
    expect(held.edges.find(e => e.id === a.id)?.sourceHandle).toBe('power:2');
    expect(held.plan.powerPlan.mains.feeds[0].mainId).toBe(before.plan.powerPlan.mains.feeds[0].mainId);
    store.getState().recalculateAutoPower(project.id, { enableAll: false, releasePins: false, reassignCables: true, includeLegacyMains: false });
    expect(current().powerOverride).toBeUndefined();
    expect(graph(current()).plan.powerPlan.psuGroups).toHaveLength(2);
    store.getState().undo();
    expect(graph(current()).plan.powerPlan.psuGroups).toHaveLength(1);
  });

  it('preserves overrides on recalculation, releases them on request, and restores them with undo', () => {
    const project = automatic(true, [2, 1, 2]);
    const store = createAppStore(memoryRepository({ projects: [project], libraries }));
    const current = () => store.getState().projects[0];
    const feeds = graph(current()).edges.filter(e => e.data.kind === 'power' && e.target.startsWith('run:'));
    const a = feeds.find(e => e.target === 'run:r1')!;
    const b = feeds.find(e => e.target === 'run:r2')!;
    const result = reconnectCable(inputFor(current(), a, { ...a, source: b.source, sourceHandle: b.sourceHandle }))!;
    store.getState().updateProject(project.id, result.patch);
    const options = { enableAll: false, includeLegacyMains: false, releasePins: false };
    store.getState().recalculateAutoPower(project.id, options);
    expect(current().autoFeedSources?.[a.target]).toBe(b.source);
    expect(current().autoOutputPins).toEqual(result.patch.autoOutputPins);
    store.getState().updateProject(project.id, {
      autoPsuOverrides: { 'group:voltage:5': 'psu-100-5' }, mainsAssignments: { 'voltage:5': 'ac' },
    });
    store.getState().recalculateAutoPower(project.id, { ...options, reassignCables: true });
    expect(current().autoFeedSources).toBeUndefined();
    expect(current().autoOutputPins).toBeUndefined();
    expect(current().autoPsuOverrides).toEqual({ 'group:voltage:5': 'psu-100-5' });
    expect(current().mainsAssignments).toEqual({ 'voltage:5': 'ac' });
    store.getState().undo();
    store.getState().recalculateAutoPower(project.id, { ...options, releasePins: true });
    expect(current().autoFeedSources).toBeUndefined();
    expect(current().autoOutputPins).toBeUndefined();
    store.getState().undo();
    expect(current().autoOutputPins).toEqual(result.patch.autoOutputPins);
    expect(current().autoFeedSources).toEqual(result.patch.autoFeedSources);
  });
});

function graph(project: Project, libs: Libraries = libraries) {
  const plan = calculateProjectPlan(project, libs);
  return { plan, ...editorGraph({ project, plan, libraries: libs, unitSystem: 'metric' }) };
}

function inputFor(project: Project, edge: CableEdge, connection: { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }, libs: Libraries = libraries) {
  const current = graph(project, libs);
  return {
    project,
    libraries: libs,
    unitSystem: 'metric' as const,
    nodes: current.nodes,
    edges: current.edges,
    edgeId: edge.id,
    connection: {
      source: connection.source,
      target: connection.target,
      sourceHandle: connection.sourceHandle ?? null,
      targetHandle: connection.targetHandle ?? null,
    },
    mainsFeeds: current.plan.powerPlan.mains.feeds,
  };
}

function patched(project: Project, patch: Partial<Project>): Project {
  return { ...project, ...patch };
}

function psu(id: string) {
  return { id, psuProductId: 'psu-100-5', label: id.toUpperCase(), outputCount: 4 };
}

function powerProject(overrides: Partial<Project> = {}): Project {
  return testProject({
    controllers: [{
      id: 'controller-instance-1', controllerLibraryId: 'controller-1', label: 'Controller A',
      protocol: 'Art-Net', ipAddress: '', startUniverse: 0,
    }],
    psus: [psu('psu-a'), psu('psu-b')],
    distros: [],
    runs: [
      testRun({ id: 'run-a', name: 'Run A', psuInstanceId: 'psu-a', psuOutput: 1, controllerInstanceId: 'controller-instance-1', controllerPort: 1 }),
      testRun({ id: 'run-b', name: 'Run B', powerDisconnected: true, dataDisconnected: true }),
      testRun({ id: 'run-c', name: 'Run C', psuInstanceId: 'psu-b', psuOutput: 1, controllerInstanceId: 'controller-instance-1', controllerPort: 2 }),
    ],
    ...overrides,
  });
}

function powerEdge(project: Project, runId = 'run-a') {
  return graph(project).edges.find(edge => edge.data.kind === 'power' && edge.target === nodeId('run', runId) && edge.data.injectionKey === undefined)!;
}

function injectionProject(overrides: Partial<Project> = {}): Project {
  return testProject({
    controllers: [],
    psus: [psu('psu-a'), psu('psu-b')],
    distros: [],
    runs: [
      testRun({
        id: 'run-a', psuInstanceId: 'psu-a', psuOutput: 1, dataDisconnected: true,
        manualInjectionPositionsMeters: [5], injectionModeOverride: 'manual',
        injectionOutputs: { 'manual:5': { source: nodeId('psu', 'psu-a'), output: 2 } },
      }),
      testRun({ id: 'run-b', lengthMeters: 2, pixelCount: 120, psuInstanceId: 'psu-a', psuOutput: 3, dataDisconnected: true }),
    ],
    ...overrides,
  });
}

function injectionEdge(project: Project, kind: 'power' | 'negative', key: string | number = 'manual:5') {
  return graph(project).edges.find(edge => edge.data.kind === kind && edge.data.injectionKey === key)!;
}

describe('reconnectCable power moves', () => {
  it('moves a PSU feed target to a disconnected run while reusing its own occupied output', () => {
    const project = powerProject();
    const originalRuns = project.runs;
    const edge = powerEdge(project);
    const result = reconnectCable(inputFor(project, edge, {
      source: edge.source,
      target: nodeId('run', 'run-b'),
      sourceHandle: edge.sourceHandle,
      targetHandle: 'power',
    }));
    expect(result).toBeDefined();
    expect(project.runs).toBe(originalRuns);
    expect(project.runs.find(run => run.id === 'run-b')?.psuInstanceId).toBeUndefined();
    const next = patched(project, result!.patch);
    expect(next.runs.find(run => run.id === 'run-a')).toMatchObject({ powerDisconnected: true, psuInstanceId: undefined });
    expect(next.runs.find(run => run.id === 'run-b')).toMatchObject({ psuInstanceId: 'psu-a', psuOutput: 1 });
    expect(next.runs.find(run => run.id === 'run-b')).not.toHaveProperty('powerDisconnected');
    const edges = graph(next).edges;
    expect(edges.some(candidate => candidate.data.kind === 'power' && candidate.target === nodeId('run', 'run-a') && candidate.targetHandle === 'power')).toBe(false);
    expect(edges.find(candidate => candidate.id === result!.edgeId)).toMatchObject({ source: edge.source, target: nodeId('run', 'run-b'), sourceHandle: edge.sourceHandle });
  });

  it('moves a PSU feed source to a free output without disconnecting the destination input', () => {
    const project = powerProject();
    const edge = powerEdge(project);
    const result = reconnectCable(inputFor(project, edge, {
      source: nodeId('psu', 'psu-b'),
      target: edge.target,
      sourceHandle: 'power:3',
      targetHandle: edge.targetHandle,
    }));
    expect(result).toBeDefined();
    const run = patched(project, result!.patch).runs.find(candidate => candidate.id === 'run-a')!;
    expect(run).toMatchObject({ psuInstanceId: 'psu-b', psuOutput: 3 });
  });

  it('restores primary end-injection metadata when moving its feeding source', () => {
    const project = powerProject({
      runs: [
        testRun({ id: 'run-a', name: 'Run A', psuInstanceId: 'psu-a', psuOutput: 1, controllerInstanceId: 'controller-instance-1', controllerPort: 1, feedPosition: 'end', powerInputAtInjection: true }),
        testRun({ id: 'run-b', name: 'Run B', powerDisconnected: true, dataDisconnected: true }),
        testRun({ id: 'run-c', name: 'Run C', psuInstanceId: 'psu-b', psuOutput: 1, controllerInstanceId: 'controller-instance-1', controllerPort: 2 }),
      ],
    });
    const edge = powerEdge(project);
    expect(edge.targetHandle).toBe('injection:primary');
    const result = reconnectCable(inputFor(project, edge, {
      source: nodeId('psu', 'psu-b'),
      target: edge.target,
      sourceHandle: 'power:3',
      targetHandle: edge.targetHandle,
    }));
    expect(result).toBeDefined();
    const run = patched(project, result!.patch).runs.find(candidate => candidate.id === 'run-a')!;
    expect(run).toMatchObject({ psuInstanceId: 'psu-b', psuOutput: 3, feedPosition: 'end', powerInputAtInjection: true });
    expect(graph(patched(project, result!.patch)).edges.find(candidate => candidate.id === result!.edgeId)?.targetHandle).toBe('injection:primary');
  });

  it('moves a primary end-injection target onto another run through its ordinary power input', () => {
    const project = powerProject({
      runs: [
        testRun({ id: 'run-a', name: 'Run A', psuInstanceId: 'psu-a', psuOutput: 1, controllerInstanceId: 'controller-instance-1', controllerPort: 1, feedPosition: 'end', powerInputAtInjection: true }),
        testRun({ id: 'run-b', name: 'Run B', powerDisconnected: true, dataDisconnected: true }),
        testRun({ id: 'run-c', name: 'Run C', psuInstanceId: 'psu-b', psuOutput: 1, controllerInstanceId: 'controller-instance-1', controllerPort: 2 }),
      ],
    });
    const edge = powerEdge(project);
    expect(edge.targetHandle).toBe('injection:primary');
    const result = reconnectCable(inputFor(project, edge, {
      source: edge.source,
      target: nodeId('run', 'run-b'),
      sourceHandle: edge.sourceHandle,
      targetHandle: 'power',
    }));
    expect(result).toBeDefined();
    const next = patched(project, result!.patch);
    expect(next.runs.find(run => run.id === 'run-a')).toMatchObject({ powerDisconnected: true, psuInstanceId: undefined });
    expect(next.runs.find(run => run.id === 'run-a')?.powerInputAtInjection).toBeUndefined();
    expect(next.runs.find(run => run.id === 'run-b')).toMatchObject({ psuInstanceId: 'psu-a', psuOutput: 1 });
    expect(next.runs.find(run => run.id === 'run-b')?.powerInputAtInjection).toBeUndefined();
    expect(graph(next).edges.find(candidate => candidate.id === result!.edgeId)).toMatchObject({ target: nodeId('run', 'run-b'), targetHandle: 'power' });
  });

  it('canonicalizes an existing end tap when moving a cable target to first-feed injection', () => {
    const project = powerProject({
      runs: [
        testRun({ id: 'run-a', name: 'Run A', psuInstanceId: 'psu-a', psuOutput: 1, controllerInstanceId: 'controller-instance-1', controllerPort: 1 }),
        testRun({ id: 'run-b', name: 'Run B', powerDisconnected: true, dataDisconnected: true, manualInjectionPositionsMeters: [5], injectionModeOverride: 'manual' }),
        testRun({ id: 'run-c', name: 'Run C', psuInstanceId: 'psu-b', psuOutput: 1, controllerInstanceId: 'controller-instance-1', controllerPort: 2 }),
      ],
    });
    expect(graph(project).nodes.find(node => node.id === nodeId('run', 'run-b'))?.data.injectionTaps).toEqual([
      expect.objectContaining({ key: 'manual:5', end: true }),
    ]);
    const edge = powerEdge(project);
    const result = reconnectCable(inputFor(project, edge, {
      source: edge.source,
      target: nodeId('run', 'run-b'),
      sourceHandle: edge.sourceHandle,
      targetHandle: 'injection:manual:5',
    }));
    expect(result).toBeDefined();
    const next = patched(project, result!.patch);
    expect(next.runs.find(run => run.id === 'run-b')).toMatchObject({
      psuInstanceId: 'psu-a', psuOutput: 1, feedPosition: 'end', powerInputAtInjection: true,
    });
    expect(graph(next).edges.find(candidate => candidate.id === result!.edgeId)?.targetHandle).toBe('injection:primary');
  });

  it('materializes injection:add as the canonical primary injection target', () => {
    const project = powerProject();
    const edge = powerEdge(project);
    const result = reconnectCable(inputFor(project, edge, {
      source: edge.source,
      target: nodeId('run', 'run-b'),
      sourceHandle: edge.sourceHandle,
      targetHandle: 'injection:add',
    }));
    expect(result).toBeDefined();
    const next = patched(project, result!.patch);
    expect(next.runs.find(run => run.id === 'run-b')).toMatchObject({
      psuInstanceId: 'psu-a', psuOutput: 1, feedPosition: 'end', powerInputAtInjection: true,
    });
    expect(next.runs.find(run => run.id === 'run-b')).not.toHaveProperty('powerDisconnected');
    expect(graph(next).edges.find(candidate => candidate.id === result!.edgeId)?.targetHandle).toBe('injection:primary');
  });

  it('can join a used PSU output and move one branch without stealing the other strip feed', () => {
    const project = powerProject();
    const edge = powerEdge(project);
    const occupied = inputFor(project, edge, {
      source: nodeId('psu', 'psu-b'),
      target: edge.target,
      sourceHandle: 'power:1',
      targetHandle: edge.targetHandle,
    });
    expect(validateCableReconnect(occupied)).toBe(true);
    const split = patched(project, reconnectCable(occupied)!.patch);
    for (const id of ['run-a', 'run-c']) {
      expect(powerEdge(split, id)).toMatchObject({ source: 'psu:psu-b', sourceHandle: 'power:1' });
    }
    expect(cableGrabAtSocket(graph(split).edges, 'psu:psu-b', 'power:1', 'source')).toBeUndefined();
    const branch = powerEdge(split);
    const result = reconnectCable(inputFor(split, branch, { ...branch, target: 'run:run-b' }))!;
    const moved = patched(split, result.patch);
    expect(moved.runs[0].powerDisconnected).toBe(true);
    expect(powerEdge(moved, 'run-b')).toMatchObject({ source: 'psu:psu-b', sourceHandle: 'power:1' });
    expect(powerEdge(moved, 'run-c')).toMatchObject({ source: 'psu:psu-b', sourceHandle: 'power:1' });
  });

  it('rejects incompatible and unchanged drops as no-ops', () => {
    const project = powerProject();
    const before = project.runs;
    const edge = powerEdge(project);
    const incompatible = inputFor(project, edge, {
      source: edge.source,
      target: edge.target,
      sourceHandle: 'data:1',
      targetHandle: edge.targetHandle,
    });
    expect(validateCableReconnect(incompatible)).toBe(false);
    expect(reconnectCable(incompatible)).toBeUndefined();
    const unchanged = inputFor(project, edge, {
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle,
      targetHandle: edge.targetHandle,
    });
    expect(validateCableReconnect(unchanged)).toBe(false);
    expect(reconnectCable(unchanged)).toBeUndefined();
    expect(project.runs).toBe(before);
  });

  it('rejects moving onto a different destination input that already carries the same kind', () => {
    const project = powerProject();
    const edge = powerEdge(project);
    const occupiedTarget = inputFor(project, edge, {
      source: edge.source,
      target: nodeId('run', 'run-c'),
      sourceHandle: edge.sourceHandle,
      targetHandle: 'power',
    });
    expect(validateCableReconnect(occupiedTarget)).toBe(false);
    expect(reconnectCable(occupiedTarget)).toBeUndefined();
  });

  it('treats the strip-end primary input as occupied when dropping on PWR IN', () => {
    const project = powerProject({
      runs: [
        testRun({ id: 'run-a', name: 'Run A', psuInstanceId: 'psu-a', psuOutput: 1, controllerInstanceId: 'controller-instance-1', controllerPort: 1 }),
        testRun({ id: 'run-b', name: 'Run B', powerDisconnected: true, dataDisconnected: true }),
        testRun({ id: 'run-c', name: 'Run C', psuInstanceId: 'psu-b', psuOutput: 1, controllerInstanceId: 'controller-instance-1', controllerPort: 2, feedPosition: 'end', powerInputAtInjection: true }),
      ],
    });
    const edge = powerEdge(project);
    const occupiedTarget = inputFor(project, edge, {
      source: edge.source,
      target: nodeId('run', 'run-c'),
      sourceHandle: edge.sourceHandle,
      targetHandle: 'power',
    });
    expect(validateCableReconnect(occupiedTarget)).toBe(false);
    expect(reconnectCable(occupiedTarget)).toBeUndefined();
  });

  it('commits one undo step that restores the original wiring', () => {
    const project = powerProject();
    const edge = powerEdge(project);
    const result = reconnectCable(inputFor(project, edge, {
      source: edge.source,
      target: nodeId('run', 'run-b'),
      sourceHandle: edge.sourceHandle,
      targetHandle: 'power',
    }));
    expect(result).toBeDefined();
    expect(result!.patch.assumptions).toBeUndefined();
    const store = createAppStore(memoryRepository({ projects: [project], libraries }));
    store.getState().clearHistory();
    store.getState().updateProject(project.id, result!.patch);
    expect(store.getState().projects[0].runs.find(run => run.id === 'run-b')?.psuInstanceId).toBe('psu-a');
    store.getState().undo();
    expect(store.getState().projects[0].runs).toEqual(project.runs);
    expect(store.getState().canRedo).toBe(true);
  });
});

describe('paired power injection moves', () => {
  it('moves the positive injection with a dragged negative target', () => {
    const project = injectionProject();
    const negative = injectionEdge(project, 'negative');
    const result = reconnectCable(inputFor(project, negative, {
      source: negative.source,
      target: nodeId('run', 'run-b'),
      sourceHandle: negative.sourceHandle,
      targetHandle: 'injection:add',
    }));
    expect(result).toBeDefined();
    const next = patched(project, result!.patch);
    expect(next.runs.find(run => run.id === 'run-a')?.injectionOutputs).toBeUndefined();
    expect(next.runs.find(run => run.id === 'run-b')?.injectionOutputs).toEqual({
      'manual:2': { source: nodeId('psu', 'psu-a'), output: 2 },
    });
    const edges = graph(next).edges;
    const positive = edges.find(candidate => candidate.data.kind === 'power' && candidate.data.injectionKey === 'manual:2')!;
    const movedNegative = edges.find(candidate => candidate.id === result!.edgeId)!;
    expect(positive).toMatchObject({ source: negative.source, sourceHandle: 'power:2', target: nodeId('run', 'run-b') });
    expect(movedNegative).toMatchObject({ source: positive.source, sourceHandle: positive.sourceHandle, target: positive.target, targetHandle: positive.targetHandle });
    expect(movedNegative.data.kind).toBe('negative');
  });

  it('moves the positive injection output when dragging the negative output', () => {
    const project = injectionProject();
    const negative = injectionEdge(project, 'negative');
    const result = reconnectCable(inputFor(project, negative, {
      source: negative.source,
      target: negative.target,
      sourceHandle: 'power:4',
      targetHandle: negative.targetHandle,
    }));
    expect(result).toBeDefined();
    const next = patched(project, result!.patch);
    expect(next.runs.find(run => run.id === 'run-a')?.injectionOutputs?.['manual:5']).toEqual({ source: nodeId('psu', 'psu-a'), output: 4 });
    const edges = graph(next).edges;
    expect(edges.find(candidate => candidate.data.kind === 'power' && candidate.data.injectionKey === 'manual:5')).toMatchObject({ sourceHandle: 'power:4' });
    expect(edges.find(candidate => candidate.id === result!.edgeId)).toMatchObject({ sourceHandle: 'power:4' });
  });

  it('moves primary end-injection pairs from the negative output', () => {
    const project = injectionProject({
      runs: [
        testRun({ id: 'run-a', psuInstanceId: 'psu-a', psuOutput: 1, dataDisconnected: true, feedPosition: 'end', powerInputAtInjection: true }),
        testRun({ id: 'run-b', lengthMeters: 2, pixelCount: 120, powerDisconnected: true, dataDisconnected: true }),
      ],
    });
    const negative = graph(project).edges.find(candidate => candidate.data.kind === 'negative' && candidate.data.primaryInjection)!;
    expect(negative.sourceHandle).toBe('power:1');
    const result = reconnectCable(inputFor(project, negative, {
      source: nodeId('psu', 'psu-b'),
      target: negative.target,
      sourceHandle: 'power:3',
      targetHandle: negative.targetHandle,
    }));
    expect(result).toBeDefined();
    const next = patched(project, result!.patch);
    expect(next.runs.find(run => run.id === 'run-a')).toMatchObject({ psuInstanceId: 'psu-b', psuOutput: 3, powerInputAtInjection: true });
    const edges = graph(next).edges;
    expect(edges.find(candidate => candidate.data.kind === 'power' && candidate.data.primaryInjection)).toMatchObject({ source: nodeId('psu', 'psu-b'), sourceHandle: 'power:3', targetHandle: 'injection:primary' });
    expect(edges.find(candidate => candidate.id === result!.edgeId)).toMatchObject({ source: nodeId('psu', 'psu-b'), sourceHandle: 'power:3', targetHandle: 'injection:primary' });
  });

  it('re-pairs a custom negative return when the positive injection output moves', () => {
    const key = JSON.stringify([nodeId('run', 'run-a'), 'manual:5']);
    const project = injectionProject({ dcReturns: { [key]: nodeId('psu', 'psu-b') } });
    const positive = injectionEdge(project, 'power');
    expect(injectionEdge(project, 'negative').source).toBe(nodeId('psu', 'psu-b'));
    const result = reconnectCable(inputFor(project, positive, {
      source: positive.source,
      target: positive.target,
      sourceHandle: 'power:4',
      targetHandle: positive.targetHandle,
    }));
    expect(result).toBeDefined();
    const next = patched(project, result!.patch);
    expect(next.dcReturns?.[key]).toBeUndefined();
    expect(graph(next).edges.find(candidate => candidate.data.kind === 'negative' && candidate.data.injectionKey === 'manual:5')).toMatchObject({
      source: nodeId('psu', 'psu-a'),
      sourceHandle: 'power:4',
    });
  });

  it('still allows an explicit GND drop to reroute only the negative return', () => {
    const project = injectionProject();
    const negative = injectionEdge(project, 'negative');
    const result = reconnectCable(inputFor(project, negative, {
      source: nodeId('psu', 'psu-b'),
      target: negative.target,
      sourceHandle: 'gnd',
      targetHandle: negative.targetHandle,
    }));
    expect(result).toBeDefined();
    const next = patched(project, result!.patch);
    expect(next.runs.find(run => run.id === 'run-a')?.injectionOutputs?.['manual:5']).toEqual({ source: nodeId('psu', 'psu-a'), output: 2 });
    expect(next.dcReturns?.[negative.data.returnKey!]).toBe(nodeId('psu', 'psu-b'));
  });
});

describe('direct socket cable grabs', () => {
  it('translates a target-socket drag into moving that cable input', () => {
    const project = powerProject();
    const edge = graph(project).edges.find(candidate => candidate.data.kind === 'data' && candidate.target === nodeId('run', 'run-a'))!;
    const grab = cableGrabAtSocket(graph(project).edges, edge.target, edge.targetHandle ?? null, 'target');
    expect(grab?.edgeId).toBe(edge.id);
    const raw = {
      source: nodeId('run', 'run-b'), sourceHandle: 'data',
      target: edge.target, targetHandle: edge.targetHandle ?? null,
    };
    const moved = connectionForCableSocketGrab(graph(project).edges, grab!, raw);
    expect(moved).toEqual({
      source: edge.source, sourceHandle: edge.sourceHandle ?? null,
      target: nodeId('run', 'run-b'), targetHandle: 'data',
    });
    expect(validateCableReconnect(inputFor(project, edge, moved!))).toBe(true);
  });

  it('translates a source-socket drag into moving that cable output', () => {
    const project = powerProject();
    const edge = powerEdge(project);
    const grab = cableGrabAtSocket(graph(project).edges, edge.source, edge.sourceHandle ?? null, 'source');
    expect(grab?.edgeId).toBe(edge.id);
    const raw = {
      source: edge.source, sourceHandle: edge.sourceHandle ?? null,
      target: edge.source, targetHandle: 'power:3',
    };
    const moved = connectionForCableSocketGrab(graph(project).edges, grab!, raw);
    expect(moved).toEqual({
      source: edge.source, sourceHandle: 'power:3',
      target: edge.target, targetHandle: edge.targetHandle ?? null,
    });
    const input = inputFor(project, edge, moved!);
    expect(validateCableReconnect(input)).toBe(true);
    const result = reconnectCable(input);
    expect(result).toBeDefined();
    expect(patched(project, result!.patch).runs.find(run => run.id === 'run-a')?.psuOutput).toBe(3);
  });

  it('prefers the positive feed when its negative return shares a socket', () => {
    const project = powerProject();
    const current = graph(project);
    const positive = powerEdge(project);
    const negative = current.edges.find(candidate => candidate.data.kind === 'negative' && candidate.target === positive.target)!;
    expect(negative).toBeDefined();
    expect(cableGrabAtSocket(current.edges, positive.target, positive.targetHandle ?? null, 'target')?.edgeId).toBe(positive.id);
    expect(cableGrabAtSocket(current.edges, positive.source, positive.sourceHandle ?? null, 'source')?.edgeId).toBe(positive.id);
  });
});

describe('reconnectCable AC mains moves', () => {
  function acProject(): Project {
    return powerProject({
      psus: [...powerProject().psus, psu('psu-c')],
      acMains: [
        { id: 'main-1', name: 'Main 1', voltage: 120, breakerRatingAmps: 15 },
        { id: 'main-2', name: 'Main 2', voltage: 120, breakerRatingAmps: 15 },
      ],
      mainsAssignments: {
        'instance:psu-a': 'main-1',
        'instance:psu-b': 'main-2',
        'instance:psu-c': 'main-1',
      },
      disconnectedMains: ['instance:psu-c'],
    });
  }

  function acEdge(project: Project) {
    return graph(project).edges.find(edge => edge.data.kind === 'ac' && edge.target === nodeId('psu', 'psu-a'))!;
  }

  it('moves an AC target to a disconnected PSU and merges disconnections/assignments', () => {
    const base = acProject();
    const edge = acEdge(base);
    const project: Project = {
      ...base,
      cableGauges: { [edge.id]: 18 },
      cableLengthsMeters: { [edge.id]: 3 },
    };
    const result = reconnectCable(inputFor(project, edge, {
      source: edge.source,
      target: nodeId('psu', 'psu-c'),
      sourceHandle: edge.sourceHandle,
      targetHandle: 'ac',
    }));
    expect(result).toBeDefined();
    const next = patched(project, result!.patch);
    expect(next.disconnectedMains).toContain('instance:psu-a');
    expect(next.disconnectedMains).not.toContain('instance:psu-c');
    expect(next.mainsAssignments?.['instance:psu-c']).toBe('main-1');
    expect(result!.patch.cableGauges?.[result!.edgeId]).toBe(18);
    expect(result!.patch.cableLengthsMeters?.[result!.edgeId]).toBe(3);
    expect(result!.patch.cableGauges?.[edge.id]).toBeUndefined();
    expect(graph(next).edges.some(candidate => candidate.data.kind === 'ac' && candidate.target === nodeId('psu', 'psu-a'))).toBe(false);
  });

  it('moves AC source assignment to another mains but rejects pin-to-pin moves on the same mains', () => {
    const project = acProject();
    const edge = acEdge(project);
    const result = reconnectCable(inputFor(project, edge, {
      source: nodeId('mains', 'main-2'),
      target: edge.target,
      sourceHandle: 'ac:2',
      targetHandle: edge.targetHandle,
    }));
    expect(result).toBeDefined();
    expect(patched(project, result!.patch).mainsAssignments?.['instance:psu-a']).toBe('main-2');
    const sameMains = inputFor(project, edge, {
      source: edge.source,
      target: edge.target,
      sourceHandle: 'ac:2',
      targetHandle: edge.targetHandle,
    });
    expect(validateCableReconnect(sameMains)).toBe(false);
    expect(reconnectCable(sameMains)).toBeUndefined();
  });
});

describe('reconnectCable data, RJ45, and negative returns', () => {
  it('moves a controller lead onto a used data socket, moves one target, then separates the outputs again', () => {
    const project = powerProject();
    const lead = (p: Project, id: string) => graph(p).edges.find(e => e.data.kind === 'data' && e.target === `run:${id}`)!;
    const a = lead(project, 'run-a');
    const c = lead(project, 'run-c');
    const grab = cableGrabAtSocket(graph(project).edges, a.source, 'data:1', 'source')!;
    expect(connectionForCableSocketGrab(graph(project).edges, grab, {
      source: a.source, sourceHandle: 'data:1', target: 'run:run-b', targetHandle: 'data',
    })).toBeUndefined();
    const split = patched(project, reconnectCable(inputFor(project, c, { ...c, sourceHandle: 'data:1' }))!.patch);
    expect(lead(split, 'run-a').id).toBe(a.id);
    expect(lead(split, 'run-c').sourceHandle).toBe('data:1');
    expect(cableGrabAtSocket(graph(split).edges, a.source, 'data:1', 'source')).toBeUndefined();
    const branch = lead(split, 'run-c');
    const moved = patched(split, reconnectCable(inputFor(split, branch, { ...branch, target: 'run:run-b' }))!.patch);
    expect(moved.runs[2].dataDisconnected).toBe(true);
    expect(moved.runs[2].dataDirect).toBeUndefined();
    expect(lead(moved, 'run-a').data.feedWarning).toContain('noise');
    const b = lead(moved, 'run-b');
    expect(b).toMatchObject({ source: a.source, sourceHandle: 'data:1' });
    const separate = patched(moved, reconnectCable(inputFor(moved, b, { ...b, sourceHandle: 'data:2' }))!.patch);
    expect(lead(separate, 'run-a').id).toBe(a.id);
    expect(lead(separate, 'run-b').sourceHandle).toBe('data:2');
    expect(graph(separate).plan.validationIssues.some(i => i.code === 'split-data-output')).toBe(false);
  });

  it('validates a chained data target move after freeing the moving cable output', () => {
    const project = powerProject({
      runs: [
        testRun({ id: 'run-a', name: 'Run A', controllerInstanceId: 'controller-instance-1', controllerPort: 1 }),
        testRun({ id: 'run-b', name: 'Run B', dataFromRunId: 'run-a' }),
        testRun({ id: 'run-c', name: 'Run C', powerDisconnected: true, dataDisconnected: true }),
      ],
    });
    const edge = graph(project).edges.find(candidate => candidate.data.kind === 'data'
      && candidate.source === nodeId('run', 'run-a') && candidate.target === nodeId('run', 'run-b'))!;
    const input = inputFor(project, edge, {
      source: edge.source,
      target: nodeId('run', 'run-c'),
      sourceHandle: edge.sourceHandle,
      targetHandle: 'data',
    });
    expect(validateCableReconnect(input)).toBe(true);
    const result = reconnectCable(input);
    expect(result).toBeDefined();
    const next = patched(project, result!.patch);
    expect(next.runs.find(run => run.id === 'run-b')).toMatchObject({ dataDisconnected: true, dataFromRunId: undefined });
    expect(next.runs.find(run => run.id === 'run-c')).toMatchObject({ dataFromRunId: 'run-a' });
    expect(next.runs.find(run => run.id === 'run-c')).not.toHaveProperty('dataDisconnected');
  });

  it('moves a data target to a disconnected run', () => {
    const project = powerProject();
    const edge = graph(project).edges.find(candidate => candidate.data.kind === 'data' && candidate.target === nodeId('run', 'run-a'))!;
    const result = reconnectCable(inputFor(project, edge, {
      source: edge.source,
      target: nodeId('run', 'run-b'),
      sourceHandle: edge.sourceHandle,
      targetHandle: 'data',
    }));
    expect(result).toBeDefined();
    const next = patched(project, result!.patch);
    expect(next.runs.find(run => run.id === 'run-a')).toMatchObject({ dataDisconnected: true, controllerInstanceId: undefined });
    expect(next.runs.find(run => run.id === 'run-b')).toMatchObject({ controllerInstanceId: 'controller-instance-1', controllerPort: 1 });
    expect(next.runs.find(run => run.id === 'run-b')).not.toHaveProperty('dataDisconnected');
  });

  it('moves a negative return source to another supply GND without disconnecting the input', () => {
    const project = powerProject();
    const edge = graph(project).edges.find(candidate => candidate.data.kind === 'negative' && candidate.target === nodeId('run', 'run-a') && candidate.data.returnKey)!;
    expect(edge.sourceHandle).toBe('power:1');
    const result = reconnectCable(inputFor(project, edge, {
      source: nodeId('psu', 'psu-b'),
      target: edge.target,
      sourceHandle: 'gnd',
      targetHandle: edge.targetHandle,
    }));
    expect(result).toBeDefined();
    const next = patched(project, result!.patch);
    expect(next.dcReturns?.[edge.data.returnKey!]).toBe(nodeId('psu', 'psu-b'));
    expect(graph(next).edges.find(candidate => candidate.id === result!.edgeId)).toMatchObject({ source: nodeId('psu', 'psu-b'), sourceHandle: 'gnd' });
  });

  it('normalizes a follow-the-positive source when moving a negative return target', () => {
    const openRunCReturn = JSON.stringify([nodeId('run', 'run-c'), null]);
    const project = powerProject({ dcReturns: { [openRunCReturn]: null } });
    const edge = graph(project).edges.find(candidate => candidate.data.kind === 'negative' && candidate.target === nodeId('run', 'run-a') && candidate.data.returnKey)!;
    expect(edge.sourceHandle).toBe('power:1');
    const result = reconnectCable(inputFor(project, edge, {
      source: edge.source,
      target: nodeId('run', 'run-c'),
      sourceHandle: edge.sourceHandle,
      targetHandle: 'power',
    }));
    expect(result).toBeDefined();
    const next = patched(project, result!.patch);
    expect(next.dcReturns?.[edge.data.returnKey!]).toBeNull();
    expect(next.dcReturns?.[openRunCReturn]).toBe(nodeId('psu', 'psu-a'));
    expect(graph(next).edges.find(candidate => candidate.id === result!.edgeId)).toMatchObject({
      source: nodeId('psu', 'psu-a'), sourceHandle: 'gnd', target: nodeId('run', 'run-c'), targetHandle: 'power',
    });
  });

  it('moves a controller signal ground between PSU and run GND handles', () => {
    const project = powerProject({
      controllers: [{
        id: 'controller-instance-1', controllerLibraryId: 'controller-1', label: 'Controller A',
        protocol: 'Art-Net', ipAddress: '', startUniverse: 0, signalGround: nodeId('psu', 'psu-a'),
      }],
    });
    const signalEdge = (current: Project) => graph(current).edges.find(candidate => candidate.data.groundControllerId === 'controller-instance-1')!;

    const toRun = reconnectCable(inputFor(project, signalEdge(project), {
      source: nodeId('controller', 'controller-instance-1'),
      target: nodeId('run', 'run-b'),
      sourceHandle: 'gnd',
      targetHandle: RUN_GROUND_INPUT,
    }));
    expect(toRun).toBeDefined();
    const onRun = patched(project, toRun!.patch);
    expect(onRun.controllers[0].signalGround).toBe(nodeId('run', 'run-b'));
    expect(signalEdge(onRun).targetHandle).toBe(RUN_GROUND_INPUT);

    const toPsu = reconnectCable(inputFor(onRun, signalEdge(onRun), {
      source: nodeId('controller', 'controller-instance-1'),
      target: nodeId('psu', 'psu-b'),
      sourceHandle: 'gnd',
      targetHandle: 'gnd',
    }));
    expect(toPsu).toBeDefined();
    const onPsu = patched(onRun, toPsu!.patch);
    expect(onPsu.controllers[0].signalGround).toBe(nodeId('psu', 'psu-b'));
    expect(signalEdge(onPsu)).toMatchObject({ target: nodeId('psu', 'psu-b'), targetHandle: 'gnd' });
  });
});

describe('reconnectCable RJ45 and locked plan cables', () => {
  it('keeps a dedicated distro supply input locked', () => {
    const project = testProject({
      controllers: [],
      psus: [],
      distros: [{ id: 'distro-a', distroLibraryId: 'distro-1', label: 'Dedicated board', psuProductId: 'psu-100-5' }],
      runs: [testRun({ id: 'run-a', distroInstanceId: 'distro-a', dataDisconnected: true })],
    });
    const current = graph(project);
    const edge = current.edges.find(candidate => candidate.data.kind === 'power'
      && candidate.source === nodeId('dedicated', 'distro-a') && candidate.target === nodeId('distro', 'distro-a'))!;
    expect(edge).toBeDefined();
    expect(canReconnectCable(edge, current.nodes)).toBe(false);
  });

  const seed = createSeedLibraries();
  const T8 = 'ctrl-advatek-pixlite-t8-s-mk3';
  const R2F = 'rcvr-advatek-pixlite-r2f-s';

  function senderProject(): Project {
    const controller: ProjectController = {
      id: 'ctrl-1', controllerLibraryId: T8, label: 'T8 Sender', protocol: 'Art-Net',
      ipAddress: '', startUniverse: 0,
      receivers: [{ id: 'board-1', label: 'Receiver 1', receiverProductId: R2F, senderPort: 1 }],
    };
    return {
      id: 'project-1', schemaVersion: 1, name: 'LR Project', client: '', siteNotes: '', mainsVoltage: 120, breakerRatingAmps: 15,
      currency: 'USD', markupPercent: 0, laborHours: 0, laborRate: 0, taxPercent: 0,
      assumptions: { ...DEFAULT_ASSUMPTIONS },
      controllers: [controller], psus: [], distros: [],
      runs: [],
      bomOverrides: {}, customBomLines: [], createdAt: '', updatedAt: '',
    };
  }

  it('moves an RJ45 source port on the same sender', () => {
    const project = senderProject();
    const edge = graph(project, seed).edges.find(candidate => candidate.data.kind === 'rj45')!;
    const result = reconnectCable(inputFor(project, edge, {
      source: edge.source,
      target: edge.target,
      sourceHandle: 'rj45:3',
      targetHandle: edge.targetHandle,
    }, seed));
    expect(result).toBeDefined();
    expect(patched(project, result!.patch).controllers[0].receivers?.[0].senderPort).toBe(3);
  });

  it('preserves the original R1F-S lead until a move to an expanded T8-S is confirmed', () => {
    const project = senderProject();
    const board = project.controllers[0].receivers![0];
    board.receiverProductId = 'rcvr-advatek-pixlite-r1f-s';
    project.controllers.push({ ...project.controllers[0], id: 'second', expandedMode: true, receivers: [] });
    const edge = graph(project, seed).edges.find(candidate => candidate.data.kind === 'rj45')!;
    const move = inputFor(project, edge, { ...edge, source: 'controller:second', sourceHandle: 'rj45:7' }, seed);
    const before = structuredClone(project);
    expect(validateCableReconnect(move)).toBe(true);
    expect(reconnectCable(move, () => false)).toBeUndefined();
    expect(project).toEqual(before);
    const result = reconnectCable(move, request => 'receiver' in request &&
      request.controller.id === 'second' && request.receiver.id === board.id && request.port === 7);
    const moved = patched(project, result!.patch);
    expect(moved.controllers[0].receivers).toEqual([]);
    expect(moved.controllers[1].expandedMode).toBeUndefined();
    expect(moved.controllers[1].receivers).toEqual([{ ...board, senderPort: 7 }]);
  });

  it('keeps an R2F-S on its original T8-S when the target T16X-S is not in expanded mode', () => {
    const project = senderProject();
    project.controllers.push({ ...project.controllers[0], id: 'second', controllerLibraryId: 'ctrl-advatek-pixlite-t16x-s-mk3', receivers: [] });
    const move = () => {
      const edge = graph(project, seed).edges.find(candidate => candidate.data.kind === 'rj45')!;
      return inputFor(project, edge, { source: 'controller:second', sourceHandle: 'rj45:16', target: edge.target, targetHandle: 'rj45' }, seed);
    };
    expect(validateCableReconnect(move())).toBe(false);
    expect(reconnectCable(move())).toBeUndefined();
    expect(project.controllers[0].receivers?.[0].senderPort).toBe(1);
    project.controllers[1].expandedMode = true;
    expect(validateCableReconnect(move())).toBe(true);
    const moved = patched(project, reconnectCable(move())!.patch);
    expect(moved.controllers[0].receivers).toEqual([]);
    expect(moved.controllers[1].receivers).toMatchObject([{ id: 'board-1', receiverProductId: R2F, senderPort: 16 }]);
  });

  it('removes a manual DC ground bond before applying its moved pair', () => {
    const project = testProject({
      controllers: [],
      psus: [psu('psu-a'), psu('psu-b'), psu('psu-c')],
      distros: [],
      runs: [],
      dcGroundBonds: [['psu:psu-a', 'psu:psu-b']],
    });
    const current = graph(project);
    const edge = current.edges.find(candidate => candidate.data.dcGroundBond && !candidate.data.dcGroundBond.automatic)!;
    expect(edge).toBeDefined();
    const result = reconnectCable({
      project, libraries, unitSystem: 'metric', nodes: current.nodes, edges: current.edges, edgeId: edge.id,
      connection: { source: edge.source, target: nodeId('psu', 'psu-c'), sourceHandle: 'gnd', targetHandle: 'gnd' },
      mainsFeeds: current.plan.powerPlan.mains.feeds,
    });
    expect(result).toBeDefined();
    const bonds = patched(project, result!.patch).dcGroundBonds ?? [];
    expect(bonds).toHaveLength(1);
    expect(bonds[0]).toEqual(expect.arrayContaining([edge.source, nodeId('psu', 'psu-c')]));
    expect(bonds[0]).not.toEqual(expect.arrayContaining([nodeId('psu', edge.source === 'psu:psu-a' ? 'psu-b' : 'psu-a')]));
  });

  it('keeps automatic DC ground bridges locked', () => {
    const project = testProject({
      controllers: [{
        id: 'controller-instance-1', controllerLibraryId: 'controller-1', label: 'Controller A',
        protocol: 'Art-Net', ipAddress: '', startUniverse: 0, powerPsuInstanceId: 'psu-a',
      }],
      psus: [psu('psu-a'), psu('psu-b')],
      distros: [
        { id: 'distro-a', distroLibraryId: 'distro-1', label: 'Distro A', psuInstanceId: 'psu-a' },
        { id: 'distro-b', distroLibraryId: 'distro-1', label: 'Distro B', psuInstanceId: 'psu-b' },
      ],
      runs: [
        testRun({ id: 'run-a', distroInstanceId: 'distro-a', controllerInstanceId: 'controller-instance-1', controllerPort: 1 }),
        testRun({ id: 'run-b', distroInstanceId: 'distro-b', controllerInstanceId: 'controller-instance-1', controllerPort: 2 }),
      ],
      dcGroundTopology: 'bridge_psu',
    });
    const current = graph(project);
    const edge = current.edges.find(candidate => candidate.data.dcGroundBond?.automatic)!;
    expect(edge).toBeDefined();
    expect(canReconnectCable(edge, current.nodes)).toBe(false);
    expect(reconnectCable({
      project, libraries, unitSystem: 'metric', nodes: current.nodes, edges: current.edges, edgeId: edge.id,
      connection: { source: edge.source, target: nodeId('distro', 'distro-a'), sourceHandle: 'gnd', targetHandle: 'gnd' },
      mainsFeeds: current.plan.powerPlan.mains.feeds,
    })).toBeUndefined();
  });
});
