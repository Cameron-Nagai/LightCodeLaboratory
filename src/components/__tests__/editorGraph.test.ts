import { describe, expect, it } from 'vitest';
import { createExampleProject } from '../../data/exampleProject';
import { memoryRepository } from '../../data/repository';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { setMainSource } from '../../engine/mains';
import { manualInjectionPixel } from '../../engine/powerPlan';
import { createAppStore } from '../../store/useAppStore';
import type { Project } from '../../types/models';
import { projectSchema } from '../../types/schemas';
import { connectionAction, disconnectCable, droppedRunSettings, editorGraph, nodeId, recordDrop, type HardwareNode } from '../diagram/editorGraph';
import { addDiagramHardware } from '../diagram/addHardware';
import { RUN_GROUND_INPUT } from '../diagram/dcReturns';
import { distroProduct, ledProduct, psuProduct, testLibraries, testProject, testRun } from '../../engine/__tests__/helpers';

const libraries = createSeedLibraries();
function graph(project: Project) {
  return editorGraph({ project, plan: calculateProjectPlan(project, libraries), libraries, unitSystem: 'metric' });
}

describe('Wiring editor', () => {
  it('keeps cable measurements independent of visibility, units and feed defaults', () => {
    const project = createExampleProject();
    const run = project.runs[0];
    const before = graph(project);
    const injection = before.edges.find(e => e.data.runFeed === run.id && e.data.injectionPixel !== undefined)!;
    const ac = before.edges.find(e => e.data.kind === 'ac')!;
    expect(injection.data.lengthMeters).toBe(run.feedWireLengthMeters);
    run.injectionLengthsMeters = { [injection.data.injectionPixel!]: 0.6096 };
    run.dataWireLengthMeters = 0;
    project.cableLengthsMeters = { [ac.id]: 3.048 };
    project.hiddenDiagramDetails = ['gauge', 'watts', 'pixelType'];
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
    const { edges, nodes } = editorGraph({ project: saved, plan: calculateProjectPlan(saved, libraries), libraries, unitSystem: 'imperial' });
    expect(edges.find(e => e.id === injection.id)?.data.lengthLabel).toBe('2 ft');
    expect(edges.find(e => e.id === ac.id)?.data.lengthLabel).toBe('10 ft');
    expect(edges.find(e => e.target === injection.target && e.data.kind === 'data')?.data.lengthLabel).toBe('0 ft');
    expect(edges.every(e => !e.label)).toBe(true);
    const card = nodes.find(n => n.id === injection.target)!.data;
    expect(card.caption).not.toContain('WS2811');
    expect(card.stats).not.toMatch(/AWG| W/);
    expect(card.detail).toContain('AWG');
    saved.hiddenDiagramDetails = ['length'];
    expect(graph(saved).edges.find(e => e.id === injection.id)?.data).toMatchObject({ lengthMeters: 0.6096, lengthLabel: undefined });
  });

  it('round trips measured taps and gives each its own side input and paired distro cable', () => {
    const project = createExampleProject();
    const run = project.runs[0];
    run.injectionModeOverride = 'manual';
    run.manualInjectionPositionsMeters = [2.4384, 9.144];
    run.injectionLengthsMeters = { 'manual:2.4384': 0.6096 };
    run.injectionGaugesAwg = { 'manual:2.4384': 16, 'manual:9.144': 12 };
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
    const plan = calculateProjectPlan(saved, libraries);
    const { nodes, edges } = editorGraph({ project: saved, plan, libraries, unitSystem: 'imperial' });
    const target = nodes.find(n => n.id === nodeId('run', run.id))!;
    expect(target.data.injectionTaps?.map(tap => [tap.distance, tap.connected])).toEqual([['8 ft', true], ['30 ft', true]]);
    for (const tap of target.data.injectionTaps ?? []) {
      const wires = edges.filter(edge => edge.target === target.id && edge.targetHandle === `injection:${tap.key}`);
      expect(wires.map(edge => edge.data.kind)).toEqual(['power', 'negative']);
      expect(wires.every(edge => edge.source === nodeId('distro', run.distroInstanceId!))).toBe(true);
    }
    expect(edges.some(edge => edge.target === target.id && edge.targetHandle === 'power' && edge.data.kind === 'power')).toBe(true);
    const store = createAppStore();
    store.getState().createProject(saved);
    const cable = edges.find(edge => edge.target === target.id && edge.data.kind === 'power' && edge.data.injectionPixel !== undefined)!;
    expect(cable.data.lengthLabel).toBe('2 ft');
    expect(cable.data.currentLabel).toMatch(/ A$/);
    expect(cable.data.injectionKey).toBe('manual:2.4384');
    expect(graph({ ...saved, hiddenDiagramDetails: ['amps'] }).edges.find(edge => edge.id === cable.id)?.data.currentLabel).toBeUndefined();
    disconnectCable(store.getState(), saved, target.data, cable.data);
    expect(store.getState().projects.find(candidate => candidate.id === project.id)?.runs[0].manualInjectionPositionsMeters).toEqual([9.144]);
    expect(store.getState().projects.find(candidate => candidate.id === project.id)?.runs[0].injectionGaugesAwg).toEqual({ 'manual:9.144': 12 });
    expect(store.getState().projects.find(candidate => candidate.id === project.id)?.runs[0].injectionLengthsMeters).toBeUndefined();

    saved.runs[0] = { ...saved.runs[0], powerDisconnected: true, distroInstanceId: undefined };
    const unwiredPlan = calculateProjectPlan(saved, libraries);
    const unwired = editorGraph({ project: saved, plan: unwiredPlan, libraries, unitSystem: 'imperial' });
    const unwiredTarget = unwired.nodes.find(n => n.id === nodeId('run', run.id))!;
    expect(unwiredTarget.data.injectionTaps?.every(tap => !tap.connected)).toBe(true);
    expect(unwiredPlan.validationIssues.some(issue => issue.code === 'manual-injection-unwired' && issue.runId === run.id)).toBe(true);
  });

  it('moves a distro run to a direct feed in the real project without duplicating its load', () => {
    const store = createAppStore();
    const id = store.getState().loadExampleProject();
    const current = () => store.getState().projects.find(p => p.id === id)!;
    const project = current();
    const before = calculateProjectPlan(project, libraries).powerPlan;
    const run = project.runs[0];
    const target = nodeId('run', run.id);
    const source = nodeId('psu', project.psus[0].id);
    const connect = connectionAction(project, graph(project).nodes, { source, target, sourceHandle: 'power:2', targetHandle: 'power' });
    expect(connect).toBeDefined();
    connect!(store.getState());
    expect(current().runs[0].distroInstanceId).toBeUndefined();
    const after = calculateProjectPlan(current(), libraries).powerPlan;
    expect(after.psuInstancePlans[0].directRunIds).toEqual([run.id]);
    expect(after.psuInstancePlans[0].totalWatts).toBeCloseTo(before.psuInstancePlans[0].totalWatts);
    expect(after.distroPlans[0].runIds).not.toContain(run.id);
    expect(graph(current()).edges.filter(e => e.target === target && e.targetHandle === 'power' && e.data.kind === 'power').map(e => e.source)).toEqual([source]);
  });

  it('rejects incompatible sockets and assigns the exact selected data output', () => {
    const project = createExampleProject();
    const { nodes } = graph(project);
    const run = project.runs[1];
    const wire = { source: nodeId('controller', project.controllers[0].id), target: nodeId('run', run.id), sourceHandle: 'data:4', targetHandle: 'data' };
    expect(connectionAction(project, nodes, { ...wire, targetHandle: 'power' })).toBeUndefined();
    const store = createAppStore();
    store.getState().createProject(project);
    connectionAction(project, nodes, wire)!(store.getState());
    const updated = store.getState().projects.find(p => p.id === project.id)!;
    expect(updated.runs[1].controllerPort).toBe(4);
  });

  it('shows fused outputs and injections as separate cables and honors the selected free fuse', () => {
    const store = createAppStore();
    const example = createExampleProject();
    // The calibrated example uses all 12 Power-5 outputs. Leave spare fuses for rewiring.
    example.distros[0].distroLibraryId = 'distro-quinled-dig-octa-power-7';
    store.getState().createProject(example);
    const project = store.getState().projects[0];
    const { nodes, edges } = graph(project);
    const source = nodeId('distro', project.distros[0].id);
    const feeds = edges.filter(e => e.source === source && e.data.kind !== 'negative');
    expect(feeds.length).toBeGreaterThan(project.runs.length);
    expect(new Set(feeds.map(e => e.sourceHandle)).size).toBe(feeds.length);
    expect(edges.filter(e => e.data.kind !== 'negative').every(e => String(e.label).endsWith(' AWG'))).toBe(true);
    const target = nodeId('run', project.runs[0].id);
    const wire = { source, target, sourceHandle: 'power:16', targetHandle: 'power' };
    expect(connectionAction(project, nodes, { ...wire, sourceHandle: 'power:1' })).toBeUndefined();
    const connect = connectionAction(project, nodes, wire);
    expect(connect).toBeDefined();
    connect!(store.getState());
    const current = store.getState().projects[0];
    expect(graph(current).edges.find(e => e.data.kind === 'power' && e.target === target && e.targetHandle === 'power')?.sourceHandle).toBe(wire.sourceHandle);
    const injection = graph(current).edges.find(e => e.data.injectionPixel !== undefined)!;
    disconnectCable(store.getState(), current, nodes.find(n => n.id === injection.target)!.data, injection.data);
    const after = graph(store.getState().projects[0]).edges.filter(e => e.source === source && e.data.kind !== 'negative');
    expect(after).toHaveLength(feeds.length - 1);
    expect(after.some(e => e.id === injection.id)).toBe(false);
    expect(after.some(e => e.sourceHandle === wire.sourceHandle)).toBe(true);
  });

  it('keeps deleted run cables disconnected after reload instead of auto-assigning replacements', () => {
    const store = createAppStore();
    store.getState().loadExampleProject();
    const project = store.getState().projects[0];
    const { nodes, edges } = graph(project);
    const run = project.runs[0];
    const target = nodes.find(n => n.id === nodeId('run', run.id))!;
    for (const handle of ['data', 'power']) {
      const cable = edges.find(e => e.target === target.id && e.targetHandle === handle)!;
      disconnectCable(store.getState(), store.getState().projects[0], target.data, cable.data);
    }
    const saved = projectSchema.parse(JSON.parse(store.getState().exportProjectJson(project.id)!));
    const plan = calculateProjectPlan(saved, libraries);
    expect(graph(saved).edges.some(e => e.target === target.id)).toBe(false);
    expect(plan.dataPlan.unassignedRunIds).toContain(run.id);
    expect(plan.powerPlan.psuGroups.flatMap((group) => group.runIds)).not.toContain(run.id);
    expect(plan.validationIssues.some(v => v.code === 'disconnected-power' && v.runId === run.id)).toBe(true);
    store.getState().updateRun(project.id, run.id, { controllerInstanceId: undefined, powerDisconnected: undefined });
    const restored = graph(store.getState().projects[0]);
    expect(restored.edges.some(e => e.target === target.id && e.data.kind === 'data')).toBe(true);
    expect(restored.edges.some(e => e.target === target.id && e.data.kind === 'power')).toBe(true);
  });

  it('restores layout by hardware identity after reordering and avoids placing new hardware on a moved card', () => {
    const project = createExampleProject();
    const runId = nodeId('run', project.runs[0].id);
    project.diagramPositions = { [runId]: { x: 0, y: 480 } };
    project.runs.reverse();
    const { nodes } = graph(projectSchema.parse(JSON.parse(JSON.stringify(project))));
    expect(nodes.find(n => n.id === runId)?.position).toEqual({ x: 0, y: 480 });
    expect(new Set(nodes.map(n => JSON.stringify(n.position))).size).toEqual(nodes.length);
  });

  it('connects independent run-to-run power and data chains and rejects invalid power topology', () => {
    const localLibraries = testLibraries();
    const project = testProject({
      runs: [
        testRun({ id: 'run-a', name: 'A' }),
        testRun({ id: 'run-b', name: 'B' }),
        testRun({ id: 'run-c', name: 'C' }),
      ],
    });
    const localGraph = (candidate: Project) => editorGraph({ project: candidate, plan: calculateProjectPlan(candidate, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const store = createAppStore();
    store.getState().createProject(project);
    const current = () => store.getState().projects.find((candidate) => candidate.id === project.id)!;
    const wire = (sourceRun: string, targetRun: string, kind: 'power' | 'data') => ({
      source: nodeId('run', sourceRun),
      target: nodeId('run', targetRun),
      sourceHandle: `${kind}:1`,
      targetHandle: kind,
    });

    connectionAction(project, localGraph(project).nodes, wire('run-a', 'run-b', 'power'))!(store.getState());
    const linkedB = current().runs.find((run) => run.id === 'run-b')!;
    expect(linkedB.powerFromRunId).toBe('run-a');
    expect(linkedB.psuInstanceId).toBeUndefined();
    expect(linkedB.distroInstanceId).toBeUndefined();
    expect(linkedB.distroOutput).toBeUndefined();

    connectionAction(current(), localGraph(current()).nodes, wire('run-b', 'run-c', 'power'))!(store.getState());
    connectionAction(current(), localGraph(current()).nodes, wire('run-b', 'run-a', 'data'))!(store.getState());
    const linkedA = current().runs.find((run) => run.id === 'run-a')!;
    expect(linkedA.dataFromRunId).toBe('run-b');
    expect(linkedA.controllerInstanceId).toBeUndefined();
    expect(linkedA.controllerPort).toBeUndefined();

    expect(connectionAction(current(), localGraph(current()).nodes, wire('run-c', 'run-a', 'power'))).toBeUndefined();
    expect(connectionAction(current(), localGraph(current()).nodes, wire('run-a', 'run-a', 'power'))).toBeUndefined();
    connectionAction(current(), localGraph(current()).nodes, wire('run-a', 'run-c', 'power'))!(store.getState());
    expect(localGraph(current()).edges.filter(edge => edge.source === 'run:run-a' && edge.data.kind === 'power')
      .map(edge => edge.target).sort()).toEqual(['run:run-b', 'run:run-c']);
  });

  it('splits an automatically assigned data port without moving the first cable or its daisy chain', () => {
    const local = testLibraries();
    const original = testProject({ runs: [
      testRun({ id: 'head', inputMode: 'pixels', pixelCount: 40 }),
      testRun({ id: 'tail', inputMode: 'pixels', pixelCount: 30 }),
      testRun({ id: 'mirror', inputMode: 'pixels', pixelCount: 120, dataDisconnected: true }),
    ] });
    const store = createAppStore(memoryRepository({ projects: [original], libraries: local }));
    const current = () => store.getState().projects[0];
    const draw = (project: Project) => editorGraph({ project, plan: calculateProjectPlan(project, local), libraries: local, unitSystem: 'metric' });
    const source = 'controller:controller-instance-1';
    connectionAction(current(), draw(current()).nodes, {
      source, sourceHandle: 'data:1', target: 'run:mirror', targetHandle: 'data',
    })!(store.getState());
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(current())));
    saved.runs.reverse();
    const { edges, nodes } = draw(saved);
    const data = edges.filter(edge => edge.data.kind === 'data');
    expect(data).toHaveLength(3);
    expect(data.filter(edge => edge.source === source && edge.sourceHandle === 'data:1')
      .map(edge => edge.target).sort()).toEqual(['run:head', 'run:mirror']);
    expect(data.filter(edge => edge.data.feedWarning?.includes('noise'))).toHaveLength(2);
    expect(data.find(edge => edge.target === 'run:tail')).toMatchObject({ source: 'run:head', data: { feedWarning: undefined } });
    const { dataPlan } = calculateProjectPlan(saved, local);
    expect(dataPlan.portUsage[0]).toMatchObject({ pixelCount: 120, channels: 360, branched: true });
    expect(dataPlan.patchTable.find(p => p.runId === 'tail')).toMatchObject({ pixelStart: 41, pixelEnd: 70 });

    const branch = data.find(edge => edge.target === 'run:mirror')!;
    disconnectCable(store.getState(), current(), nodes.find(n => n.id === branch.target)!.data, branch.data);
    expect(draw(current()).edges.filter(e => e.data.kind === 'data').map(e => e.id).sort())
      .toEqual(draw(original).edges.filter(e => e.data.kind === 'data').map(e => e.id).sort());
    expect(calculateProjectPlan(current(), local).dataPlan.splitOutputs).toEqual([]);
  });

  it('keeps separate strip leads and returns on one distro fuse and checks the combined current', () => {
    const local = testLibraries({ distros: [distroProduct({ outputCount: 1, outputMaxAmps: 5 })] });
    const original = testProject({
      distros: [{ id: 'd', distroLibraryId: 'distro-1', label: 'Distro', psuProductId: 'psu-100-5' }],
      runs: [
        testRun({ id: 'a', lengthMeters: 1, distroInstanceId: 'd', injectionModeOverride: 'manual' }),
        testRun({ id: 'b', lengthMeters: 1, powerDisconnected: true, injectionModeOverride: 'manual' }),
      ],
    });
    const store = createAppStore(memoryRepository({ projects: [original], libraries: local }));
    const draw = (project: Project) => editorGraph({ project, plan: calculateProjectPlan(project, local), libraries: local, unitSystem: 'metric' });
    connectionAction(original, draw(original).nodes, {
      source: 'distro:d', sourceHandle: 'power:1', target: 'run:b', targetHandle: 'power',
    })!(store.getState());
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(store.getState().projects[0])));
    expect(saved.runs.map(r => r.distroOutput)).toEqual([1, 1]);
    const { powerPlan, validationIssues } = calculateProjectPlan(saved, local);
    expect(powerPlan.distroPlans[0]).toMatchObject({ outputCountRequired: 1, outputCountExceeded: false, outputOverloaded: true });
    expect(powerPlan.distroPlans[0].maxEstimatedOutputAmps).toBeCloseTo(7.2);
    expect(validationIssues.find(i => i.code === 'distro-output-overload')?.message).toContain('7.20A');
    expect(validationIssues.some(i => i.code === 'split-data-output')).toBe(false);
    const { nodes, edges } = draw(saved);
    for (const target of ['run:a', 'run:b']) {
      expect(edges.filter(e => e.source === 'distro:d' && e.sourceHandle === 'power:1' && e.target === target)
        .map(e => e.data.kind).sort()).toEqual(['negative', 'power']);
    }
    const cable = edges.find(e => e.target === 'run:a' && e.data.kind === 'power')!;
    disconnectCable(store.getState(), saved, nodes.find(n => n.id === cable.target)!.data, cable.data);
    const remaining = calculateProjectPlan(store.getState().projects[0], local).powerPlan.distroPlans[0];
    expect(remaining.outputOverloaded).toBe(false);
    expect(remaining.outputAssignments).toMatchObject([{ runId: 'b', output: 1, amps: 3.6 }]);
  });

  it('rejects power chaining strips with different effective voltages', () => {
    const five = ledProduct({ id: 'led-5', voltage: 5 });
    const twelve = ledProduct({ id: 'led-12', voltage: 12 });
    const localLibraries = testLibraries({ leds: [five, twelve] });
    const project = testProject({
      runs: [
        testRun({ id: 'run-a', ledProductId: five.id }),
        testRun({ id: 'run-b', ledProductId: twelve.id }),
      ],
    });
    const { nodes } = editorGraph({ project, plan: calculateProjectPlan(project, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    expect(connectionAction(project, nodes, {
      source: nodeId('run', 'run-a'), target: nodeId('run', 'run-b'), sourceHandle: 'power:1', targetHandle: 'power',
    })).toBeUndefined();
    expect(connectionAction(project, nodes, {
      source: nodeId('run', 'run-a'), target: nodeId('run', 'run-b'), sourceHandle: 'data:1', targetHandle: 'data',
    })).toBeDefined();
  });

  it('draws explicit chains without controller/direct-power heads and never duplicates downstream primary power inputs', () => {
    const psu = psuProduct({ id: 'psu-300-5', voltage: 5, wattage: 300 });
    const distro = distroProduct({ outputMaxAmps: 20 });
    const localLibraries = testLibraries({ powerSupplies: [psu], distros: [distro] });
    const project = testProject({
      distros: [{ id: 'distro-instance-1', distroLibraryId: distro.id, label: 'Distro A', psuProductId: psu.id }],
      runs: [
        testRun({ id: 'run-a', lengthMeters: 1, pixelCount: 60, distroInstanceId: 'distro-instance-1', dataDisconnected: true }),
        testRun({ id: 'run-b', lengthMeters: 1, pixelCount: 60, powerFromRunId: 'run-a', dataFromRunId: 'run-a' }),
        testRun({ id: 'run-c', lengthMeters: 1, pixelCount: 60, powerFromRunId: 'run-b' }),
      ],
    });
    const localGraph = (candidate: Project) => editorGraph({ project: candidate, plan: calculateProjectPlan(candidate, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const { nodes, edges } = localGraph(project);
    const powerTo = (runId: string) => edges.filter((edge) => edge.data.kind === 'power' && edge.target === nodeId('run', runId) && edge.targetHandle === 'power');
    expect(powerTo('run-a')).toHaveLength(1);
    expect(powerTo('run-a')[0].source).toBe(nodeId('distro', 'distro-instance-1'));
    expect(powerTo('run-b')).toHaveLength(1);
    expect(powerTo('run-b')[0]).toMatchObject({ source: nodeId('run', 'run-a'), sourceHandle: 'power:1' });
    expect(powerTo('run-b')[0].data.lengthMeters).toBe(project.runs[1].feedWireLengthMeters);
    expect(powerTo('run-b')[0].data.gauge).toBeDefined();
    expect(powerTo('run-c')).toHaveLength(1);
    expect(powerTo('run-c')[0]).toMatchObject({ source: nodeId('run', 'run-b'), sourceHandle: 'power:1' });

    const explicitData = edges.find((edge) => edge.target === nodeId('run', 'run-b') && edge.targetHandle === 'data');
    expect(explicitData).toMatchObject({ source: nodeId('run', 'run-a'), sourceHandle: 'data:1' });

    const store = createAppStore();
    store.getState().createProject(project);
    const current = () => store.getState().projects.find((candidate) => candidate.id === project.id)!;
    const targetB = nodes.find((node) => node.id === nodeId('run', 'run-b'))!;
    disconnectCable(store.getState(), current(), targetB.data, powerTo('run-b')[0].data);
    expect(current().runs.find((run) => run.id === 'run-b')).toMatchObject({ powerFromRunId: undefined, powerDisconnected: true });
    expect(localGraph(current()).edges.some((edge) => edge.target === nodeId('run', 'run-b') && edge.targetHandle === 'power')).toBe(false);

    store.getState().updateRun(project.id, 'run-b', { distroInstanceId: 'distro-instance-1', powerDisconnected: undefined });
    expect(current().runs.find((run) => run.id === 'run-b')).toMatchObject({ powerFromRunId: undefined, distroInstanceId: 'distro-instance-1' });
    const restored = localGraph(current()).edges.filter((edge) => edge.data.kind === 'power' && edge.target === nodeId('run', 'run-b') && edge.targetHandle === 'power');
    expect(restored).toHaveLength(1);
    expect(restored[0].source).toBe(nodeId('distro', 'distro-instance-1'));
  });

  it('keeps an automatic spare output on an unconfigured project PSU', () => {
    const localLibraries = testLibraries();
    const project = testProject({
      psus: [{ id: 'psu-instance-1', psuProductId: 'psu-100-5', label: 'Bench PSU' }],
      runs: [testRun({ id: 'run-a', lengthMeters: 0.5, pixelCount: 30 })],
    });
    const localGraph = (candidate: Project) => editorGraph({ project: candidate, plan: calculateProjectPlan(candidate, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const store = createAppStore();
    store.getState().createProject(project);
    const psuNode = () => nodeId('psu', 'psu-instance-1');
    const current = () => store.getState().projects.find((candidate) => candidate.id === project.id)!;

    expect(localGraph(project).nodes.find((node) => node.id === psuNode())?.data.outputCount).toBe(1);
    connectionAction(project, localGraph(project).nodes, {
      source: psuNode(), target: nodeId('run', 'run-a'), sourceHandle: 'power:1', targetHandle: 'power',
    })!(store.getState());
    const wired = localGraph(current());
    expect(wired.nodes.find((node) => node.id === psuNode())?.data.outputCount).toBe(2);
    expect(wired.edges.find((edge) => edge.target === nodeId('run', 'run-a') && edge.targetHandle === 'power')?.sourceHandle).toBe('power:1');
  });

  it('persists arbitrary project PSU output pins without collisions or changing combined load', () => {
    const distro = distroProduct();
    const localLibraries = testLibraries({
      leds: [ledProduct({ maxRunLengthBeforeInjectionMeters: 0.75 })],
      distros: [distro],
    });
    const project = testProject({
      psus: [{ id: 'psu-instance-1', psuProductId: 'psu-100-5', label: 'Bench PSU' }],
      distros: [{ id: 'distro-instance-1', distroLibraryId: distro.id, label: 'Bench board' }],
      runs: [
        testRun({ id: 'run-a', name: 'A', lengthMeters: 3, pixelCount: 180, injectionModeOverride: 'auto_voltage_drop' }),
        testRun({ id: 'run-b', name: 'B', lengthMeters: 3, pixelCount: 180, injectionModeOverride: 'auto_voltage_drop' }),
        testRun({ id: 'run-c', name: 'C', lengthMeters: 3, pixelCount: 180, injectionModeOverride: 'auto_voltage_drop' }),
      ],
    });
    const localGraph = (candidate: Project) => editorGraph({ project: candidate, plan: calculateProjectPlan(candidate, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const store = createAppStore();
    store.getState().createProject(project);
    const current = () => store.getState().projects.find((candidate) => candidate.id === project.id)!;
    const psuNode = nodeId('psu', 'psu-instance-1');
    const connect = (target: string, pin: number) => {
      const projectNow = current();
      const action = connectionAction(projectNow, localGraph(projectNow).nodes, {
        source: psuNode, target, sourceHandle: `power:${pin}`, targetHandle: 'power',
      });
      expect(action).toBeDefined();
      action!(store.getState());
    };

    store.getState().updateProjectPsu(project.id, 'psu-instance-1', { outputCount: 6 });
    connect(nodeId('controller', 'controller-instance-1'), 2);
    connect(nodeId('distro', 'distro-instance-1'), 5);
    connect(nodeId('run', 'run-a'), 6);

    expect(current().runs.find((run) => run.id === 'run-a')?.psuOutput).toBe(6);
    expect(current().controllers[0].psuOutput).toBe(2);
    expect(current().distros[0].psuOutput).toBe(5);

    store.getState().reorderRuns(project.id, 0, 2);
    let wired = localGraph(current());
    const powerEdges = () => wired.edges.filter((edge) => edge.source === psuNode && edge.data.kind === 'power');
    expect(powerEdges().find((edge) => edge.target === nodeId('run', 'run-a') && edge.targetHandle === 'power')?.sourceHandle).toBe('power:6');
    expect(powerEdges().find((edge) => edge.target === nodeId('controller', 'controller-instance-1'))?.sourceHandle).toBe('power:2');
    expect(powerEdges().find((edge) => edge.target === nodeId('distro', 'distro-instance-1'))?.sourceHandle).toBe('power:5');
    expect(powerEdges().some((edge) => edge.target === nodeId('run', 'run-a') && edge.data.injectionPixel !== undefined)).toBe(true);
    expect(new Set(powerEdges().map((edge) => edge.sourceHandle)).size).toBe(powerEdges().length);

    const pinnedWatts = calculateProjectPlan(current(), localLibraries).powerPlan.psuInstancePlans[0].totalWatts;
    const withoutPins = {
      ...current(),
      runs: current().runs.map((run) => ({ ...run, psuOutput: undefined })),
      controllers: current().controllers.map((controller) => ({ ...controller, psuOutput: undefined })),
      distros: current().distros.map((board) => ({ ...board, psuOutput: undefined })),
    };
    expect(calculateProjectPlan(withoutPins, localLibraries).powerPlan.psuInstancePlans[0].totalWatts).toBeCloseTo(pinnedWatts);

    const saved = projectSchema.parse(JSON.parse(JSON.stringify(current())));
    expect(saved.psus[0].outputCount).toBe(6);
    expect(saved.runs.find((run) => run.id === 'run-a')?.psuOutput).toBe(6);
    expect(saved.controllers[0].psuOutput).toBe(2);
    expect(saved.distros[0].psuOutput).toBe(5);
    const pathological = JSON.parse(JSON.stringify(current()));
    pathological.psus[0].outputCount = 10001;
    expect(projectSchema.safeParse(pathological).success).toBe(false);

    expect(connectionAction(current(), wired.nodes, {
      source: psuNode, target: nodeId('run', 'run-b'), sourceHandle: 'power:2', targetHandle: 'power',
    })).toBeUndefined();

    const distroEdge = wired.edges.find((edge) => edge.target === nodeId('distro', 'distro-instance-1'))!;
    const distroNode = wired.nodes.find((node) => node.id === distroEdge.target)!;
    disconnectCable(store.getState(), current(), distroNode.data, distroEdge.data);
    expect(current().distros[0].psuInstanceId).toBeUndefined();
    expect(current().distros[0].psuOutput).toBeUndefined();

    wired = localGraph(current());
    expect(wired.edges.find((edge) => edge.target === nodeId('run', 'run-a') && edge.targetHandle === 'power')?.sourceHandle).toBe('power:6');
    expect(wired.edges.find((edge) => edge.target === nodeId('controller', 'controller-instance-1'))?.sourceHandle).toBe('power:2');
    connect(nodeId('run', 'run-b'), 5);
    expect(current().runs.find((run) => run.id === 'run-b')?.psuOutput).toBe(5);
  });

  describe('dropped run automatic chaining', () => {
    it('treats undefined or false as opt-out and leaves the first enabled run normally assigned', () => {
      const libraries = testLibraries();
      const base = testProject({ runs: [] });
      expect(droppedRunSettings({ ...base, autoConnectDroppedRuns: undefined }, libraries)).toEqual({ powerDisconnected: true, dataDisconnected: true });
      expect(droppedRunSettings({ ...base, autoConnectDroppedRuns: false }, libraries)).toEqual({ powerDisconnected: true, dataDisconnected: true });
      expect(droppedRunSettings({ ...base, autoConnectDroppedRuns: true }, libraries)).toEqual({});
    });

    it('chains A to B to C in the graph even when A is disconnected', () => {
      const libraries = testLibraries();
      const runA = testRun({ id: 'run-a', name: 'A', powerDisconnected: true, dataDisconnected: true });
      const projectA = testProject({ autoConnectDroppedRuns: true, runs: [runA] });
      let sources = recordDrop({}, 'run', 'run-a');
      const settingsB = droppedRunSettings(projectA, libraries, sources);
      expect(settingsB).toEqual({ powerFromRunId: 'run-a', dataFromRunId: 'run-a' });
      const runB = testRun({ id: 'run-b', name: 'B', ...settingsB });
      const projectB = { ...projectA, runs: [runA, runB] };

      sources = recordDrop(sources, 'run', 'run-b');
      const settingsC = droppedRunSettings(projectB, libraries, sources);
      expect(settingsC).toEqual({ powerFromRunId: 'run-b', dataFromRunId: 'run-b' });
      const runC = testRun({ id: 'run-c', name: 'C', ...settingsC });
      const projectC = { ...projectB, runs: [runA, runB, runC] };
      const { edges } = editorGraph({ project: projectC, plan: calculateProjectPlan(projectC, libraries), libraries, unitSystem: 'metric' });

      for (const [source, target] of [['run-a', 'run-b'], ['run-b', 'run-c']] as const) {
        expect(edges.some((edge) => edge.source === nodeId('run', source) && edge.target === nodeId('run', target) && edge.data.kind === 'power')).toBe(true);
        expect(edges.some((edge) => edge.source === nodeId('run', source) && edge.target === nodeId('run', target) && edge.data.kind === 'data')).toBe(true);
      }
    });

    it('keeps an occupied power output intact while still chaining data', () => {
      const libraries = testLibraries();
      const runA = testRun({ id: 'run-a', name: 'A' });
      const runX = testRun({ id: 'run-x', name: 'X', powerFromRunId: 'run-a' });
      const project = testProject({ autoConnectDroppedRuns: true, runs: [runA, runX] });
      const settings = droppedRunSettings(project, libraries, recordDrop({}, 'run', 'run-a'));
      expect(settings).toEqual({ powerDisconnected: true, dataFromRunId: 'run-a' });
      const runB = testRun({ id: 'run-b', name: 'B', ...settings });
      const withB = { ...project, runs: [runA, runX, runB] };
      const { edges } = editorGraph({ project: withB, plan: calculateProjectPlan(withB, libraries), libraries, unitSystem: 'metric' });

      expect(edges.some((edge) => edge.source === nodeId('run', 'run-a') && edge.target === nodeId('run', 'run-x') && edge.data.kind === 'power')).toBe(true);
      expect(edges.some((edge) => edge.source === nodeId('run', 'run-a') && edge.target === nodeId('run', 'run-b') && edge.data.kind === 'data')).toBe(true);
      expect(edges.some((edge) => edge.target === nodeId('run', 'run-b') && edge.data.kind === 'power')).toBe(false);
    });

    it('chains only data when the previous run voltage does not match the default LED', () => {
      const five = ledProduct({ id: 'led-5', voltage: 5 });
      const twelve = ledProduct({ id: 'led-12', voltage: 12 });
      const libraries = testLibraries({ leds: [five, twelve] });
      const runA = testRun({ id: 'run-a', ledProductId: twelve.id });
      const project = testProject({ autoConnectDroppedRuns: true, runs: [runA] });
      expect(droppedRunSettings(project, libraries, recordDrop({}, 'run', 'run-a'))).toEqual({ powerDisconnected: true, dataFromRunId: 'run-a' });
    });

    it('uses a dropped PSU and controller for the first run, then chains the next run from it', () => {
      const libraries = testLibraries();
      const project = testProject({
        autoConnectDroppedRuns: true,
        runs: [],
        psus: [{ id: 'psu-instance-1', psuProductId: 'psu-100-5', label: 'Dropped PSU' }],
      });
      let sources = recordDrop({}, 'psu', 'psu-instance-1');
      sources = recordDrop(sources, 'controller', 'controller-instance-1');
      const settingsA = droppedRunSettings(project, libraries, sources);
      expect(settingsA).toEqual({ psuInstanceId: 'psu-instance-1', controllerInstanceId: 'controller-instance-1' });

      const runA = testRun({ id: 'run-a', ...settingsA });
      const withA = { ...project, runs: [runA] };
      sources = recordDrop(sources, 'run', 'run-a');
      expect(droppedRunSettings(withA, libraries, sources)).toEqual({ powerFromRunId: 'run-a', dataFromRunId: 'run-a' });
    });

    it('lets dropped PSUs and controllers supersede only their own signal after a dropped run', () => {
      const libraries = testLibraries();
      const runA = testRun({ id: 'run-a' });
      const project = testProject({
        autoConnectDroppedRuns: true,
        runs: [runA],
        psus: [{ id: 'psu-instance-1', psuProductId: 'psu-100-5', label: 'Dropped PSU' }],
      });
      const runSources = recordDrop({}, 'run', 'run-a');
      expect(droppedRunSettings(project, libraries, recordDrop(runSources, 'psu', 'psu-instance-1'))).toEqual({
        psuInstanceId: 'psu-instance-1', dataFromRunId: 'run-a',
      });
      expect(droppedRunSettings(project, libraries, recordDrop(runSources, 'controller', 'controller-instance-1'))).toEqual({
        powerFromRunId: 'run-a', controllerInstanceId: 'controller-instance-1',
      });
    });

    it('lets the switch override otherwise valid dropped sources', () => {
      const libraries = testLibraries();
      const project = testProject({
        autoConnectDroppedRuns: false,
        runs: [],
        psus: [{ id: 'psu-instance-1', psuProductId: 'psu-100-5', label: 'Dropped PSU' }],
      });
      let sources = recordDrop({}, 'psu', 'psu-instance-1');
      sources = recordDrop(sources, 'controller', 'controller-instance-1');
      expect(droppedRunSettings(project, libraries, sources)).toEqual({ powerDisconnected: true, dataDisconnected: true });
    });

    it('does not reuse deleted sources and falls back to the last project run when present', () => {
      const libraries = testLibraries();
      const runA = testRun({ id: 'run-a' });
      const project = testProject({ autoConnectDroppedRuns: true, runs: [runA] });
      const sources = {
        power: { kind: 'psu' as const, id: 'deleted-psu' },
        data: { kind: 'controller' as const, id: 'deleted-controller' },
      };
      expect(droppedRunSettings(project, libraries, sources)).toEqual({ powerFromRunId: 'run-a', dataFromRunId: 'run-a' });
      expect(droppedRunSettings({ ...project, runs: [] }, libraries, sources)).toEqual({});
    });
  });


  it('shares an automatic supply pin between strips and keeps the controller and distro on separate pins', () => {
    const localLibraries = testLibraries();
    const base = testProject();
    const controller = base.controllers[0];
    const smallRun = { inputMode: 'pixels' as const, pixelCount: 10, lengthMeters: 0.2, feedWireLengthMeters: 0 };
    const project = testProject({
      controllers: [{ ...controller, powerDisconnected: true }],
      distros: [{ id: 'distro-a', distroLibraryId: 'distro-1', label: 'Distro A' }],
      runs: [
        testRun({ ...smallRun, id: 'run-a', name: 'Run A' }),
        testRun({ ...smallRun, id: 'run-b', name: 'Run B', powerDisconnected: true }),
      ],
    });
    const localGraph = (candidate: Project) => editorGraph({ project: candidate, plan: calculateProjectPlan(candidate, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const store = createAppStore();
    store.getState().createProject(project);
    const current = () => store.getState().projects.find((candidate) => candidate.id === project.id)!;
    const groupId = 'voltage:5';
    const groupNode = nodeId('group', groupId);
    const connect = (pin: number, kind: 'run' | 'controller' | 'distro', key: string) => {
      const action = connectionAction(current(), localGraph(current()).nodes, {
        source: groupNode,
        target: nodeId(kind, key),
        sourceHandle: `power:${pin}`,
        targetHandle: 'power',
      });
      expect(action).toBeDefined();
      action!(store.getState());
    };

    connect(1, 'run', 'run-b');
    connect(2, 'controller', controller.id);
    connect(3, 'distro', 'distro-a');

    const updated = current();
    expect(updated.autoSupplyPins?.[groupId]).toMatchObject({
      'run:run-a': 1,
      'run:run-b': 1,
      [`controller:${controller.id}`]: 2,
      'distro:distro-a': 3,
    });
    expect(updated.runs.find((run) => run.id === 'run-b')?.powerDisconnected).toBeUndefined();
    expect(updated.controllers[0]).toMatchObject({ powerDisconnected: undefined, autoSupply: { groupId, voltage: 5 } });
    expect(updated.distros[0].autoSupply).toEqual({ groupId, voltage: 5 });

    const wired = localGraph(updated).edges.filter((edge) => edge.source === groupNode && edge.data.kind === 'power');
    const handleFor = (kind: 'run' | 'controller' | 'distro', key: string) => wired.find((edge) => edge.target === nodeId(kind, key))?.sourceHandle;
    expect(handleFor('run', 'run-b')).toBe('power:1');
    expect(handleFor('controller', controller.id)).toBe('power:2');
    expect(handleFor('distro', 'distro-a')).toBe('power:3');
    expect(handleFor('run', 'run-a')).toBe('power:1');
    expect(new Set(wired.map((edge) => edge.sourceHandle)).size).toBe(3);

    const roundtrip = projectSchema.parse(JSON.parse(JSON.stringify(updated)));
    expect(roundtrip.autoSupplyPins?.[groupId]?.['distro:distro-a']).toBe(3);
    expect(roundtrip.controllers[0].autoSupply).toEqual({ groupId, voltage: 5 });

    const controllerNode = localGraph(updated).nodes.find((node) => node.id === nodeId('controller', controller.id))!;
    const controllerCable = localGraph(updated).edges.find((edge) => edge.target === controllerNode.id && edge.data.kind === 'power')!;
    disconnectCable(store.getState(), updated, controllerNode.data, controllerCable.data);
    const disconnected = current();
    expect(disconnected.controllers[0].powerDisconnected).toBe(true);
    expect(disconnected.controllers[0].autoSupply).toBeUndefined();
    expect(disconnected.autoSupplyPins?.[groupId]?.[`controller:${controller.id}`]).toBeUndefined();

    store.getState().updateProjectController(project.id, controller.id, { powerDisconnected: undefined });
    const restoredPlan = calculateProjectPlan(current(), localLibraries);
    expect(restoredPlan.powerPlan.psuGroups.find((group) => group.groupId === groupId)?.poweredControllerIds).toContain(controller.id);
  });

  it('does not mark a valid auto-fed distro as missing a supply', () => {
    const localLibraries = testLibraries();
    const base = testProject();
    const project = testProject({
      controllers: [{ ...base.controllers[0], powerDisconnected: true }],
      distros: [{ id: 'distro-a', distroLibraryId: 'distro-1', label: 'Distro A', autoSupply: { groupId: 'voltage:5', voltage: 5 } }],
      runs: [testRun({ id: 'run-a', distroInstanceId: 'distro-a', inputMode: 'pixels', pixelCount: 10, lengthMeters: 0.2, feedWireLengthMeters: 0 })],
    });
    const plan = calculateProjectPlan(project, localLibraries);
    expect(plan.powerPlan.psuGroups.find((group) => group.groupId === 'voltage:5')?.powerSupply).toBeDefined();
    const distroNode = editorGraph({ project, plan, libraries: localLibraries, unitSystem: 'metric' }).nodes.find((node) => node.id === nodeId('distro', 'distro-a'));
    expect(distroNode?.data.error).toBe(false);
  });

  it('rejects automatic supply connections to incompatible hardware voltages', () => {
    const localLibraries = testLibraries({ distros: [distroProduct({ supportedVoltages: [12] })] });
    const project = testProject({
      controllers: [{ ...testProject().controllers[0], powerDisconnected: true }],
      distros: [{ id: 'distro-a', distroLibraryId: 'distro-1', label: 'Distro A' }],
      runs: [testRun({ id: 'run-a', inputMode: 'pixels', pixelCount: 10, lengthMeters: 0.2, feedWireLengthMeters: 0 })],
    });
    const graph = editorGraph({ project, plan: calculateProjectPlan(project, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    expect(connectionAction(project, graph.nodes, {
      source: nodeId('group', 'voltage:5'),
      target: nodeId('distro', 'distro-a'),
      sourceHandle: 'power:1',
      targetHandle: 'power',
    })).toBeUndefined();
  });

  it('rejects a multi-voltage distro when its loaded or mixed voltage does not match the group', () => {
    const localLibraries = testLibraries({
      leds: [ledProduct(), ledProduct({ id: 'led-12', voltage: 12 })],
      powerSupplies: [psuProduct(), psuProduct({ id: 'psu-100-12', modelNumber: 'LRS-100-12', voltage: 12 })],
    });
    const smallRun = { inputMode: 'pixels' as const, pixelCount: 10, lengthMeters: 0.2, feedWireLengthMeters: 0 };
    const project = testProject({
      controllers: [{ ...testProject().controllers[0], powerDisconnected: true }],
      distros: [{ id: 'distro-a', distroLibraryId: 'distro-1', label: 'Distro A' }],
      runs: [
        testRun({ ...smallRun, id: 'run-5-auto', ledProductId: 'led-1' }),
        testRun({ ...smallRun, id: 'run-12-board', ledProductId: 'led-12', distroInstanceId: 'distro-a' }),
      ],
    });
    const connection = (candidate: Project) => connectionAction(candidate, editorGraph({ project: candidate, plan: calculateProjectPlan(candidate, localLibraries), libraries: localLibraries, unitSystem: 'metric' }).nodes, {
      source: nodeId('group', 'voltage:5'),
      target: nodeId('distro', 'distro-a'),
      sourceHandle: 'power:1',
      targetHandle: 'power',
    });
    expect(connection(project)).toBeUndefined();

    const mixed = {
      ...project,
      runs: [...project.runs, testRun({ ...smallRun, id: 'run-5-board', ledProductId: 'led-1', distroInstanceId: 'distro-a' })],
    };
    expect(connection(mixed)).toBeUndefined();
  });

  it('drag-injects from a spare direct PSU output, round-trips, and disconnecting clears the binding', () => {
    const localLibraries = testLibraries();
    const project = testProject({
      psus: [{ id: 'psu-instance-1', psuProductId: 'psu-100-5', label: 'Bench PSU', outputCount: 4 }],
      runs: [testRun({ id: 'run-a', lengthMeters: 2, pixelCount: 120, psuInstanceId: 'psu-instance-1', dataDisconnected: true })],
    });
    const localGraph = (candidate: Project) => editorGraph({ project: candidate, plan: calculateProjectPlan(candidate, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const store = createAppStore();
    store.getState().createProject(project);
    const current = () => store.getState().projects.find((candidate) => candidate.id === project.id)!;
    const psuNode = nodeId('psu', 'psu-instance-1');
    const runNode = nodeId('run', 'run-a');
    const beforePlan = calculateProjectPlan(project, localLibraries);
    const before = localGraph(project);
    const targetBefore = before.nodes.find((node) => node.id === runNode)!;
    expect(targetBefore.data.injectionSource).toBe(psuNode);
    expect(targetBefore.data.newInjection).toMatchObject({ key: 'manual:2', positionMeters: 2 });
    expect(before.edges.some((edge) => edge.target === runNode && edge.data.injectionKey !== undefined)).toBe(false);

    const action = connectionAction(project, before.nodes, {
      source: psuNode, target: runNode, sourceHandle: 'power:3', targetHandle: 'injection:add',
    });
    expect(action).toBeDefined();
    action!(store.getState());

    const updatedRun = current().runs[0];
    expect(updatedRun.manualInjectionPositionsMeters).toEqual([2]);
    expect(updatedRun.injectionOutputs).toEqual({ 'manual:2': { source: psuNode, output: 3 } });
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(current())));
    expect(saved.runs[0].injectionOutputs).toEqual({ 'manual:2': { source: psuNode, output: 3 } });

    const wired = localGraph(current());
    const target = wired.nodes.find((node) => node.id === runNode)!;
    expect(target.data.injectionTaps).toHaveLength(1);
    expect(target.data.newInjection).toMatchObject({ key: 'manual:1', positionMeters: 1, spareOutput: true });
    expect(target.data.newInjection?.key).not.toBe('manual:2');
    const positive = wired.edges.filter((edge) => edge.target === runNode && edge.targetHandle === 'injection:manual:2' && edge.data.kind === 'power');
    expect(positive).toHaveLength(1);
    expect(positive[0]).toMatchObject({ source: psuNode, sourceHandle: 'power:3' });
    const negative = wired.edges.filter((edge) => edge.target === runNode && edge.targetHandle === 'injection:manual:2' && edge.data.kind === 'negative');
    expect(negative).toHaveLength(1);
    expect(negative[0]).toMatchObject({ source: psuNode, sourceHandle: 'power:3' });
    expect(wired.edges.find((edge) => edge.target === runNode && edge.targetHandle === 'power' && edge.data.kind === 'power')).toMatchObject({ source: psuNode, sourceHandle: 'power:1' });
    const afterPlan = calculateProjectPlan(current(), localLibraries);
    expect(afterPlan.powerPlan.psuInstancePlans[0].totalWatts).toBeCloseTo(beforePlan.powerPlan.psuInstancePlans[0].totalWatts);
    expect(afterPlan.powerPlan.runPowerPlans[0].watts).toBeCloseTo(beforePlan.powerPlan.runPowerPlans[0].watts);

    disconnectCable(store.getState(), current(), target.data, positive[0].data);
    expect(current().runs[0].manualInjectionPositionsMeters).toBeUndefined();
    expect(current().runs[0].injectionOutputs).toBeUndefined();
  });

  it('persists exact distro pins for added and existing injections without moving the primary feed', () => {
    const distro = distroProduct({ outputCount: 6 });
    const localLibraries = testLibraries({ distros: [distro] });
    const project = testProject({
      distros: [{ id: 'distro-instance-1', distroLibraryId: distro.id, label: 'Bench board', psuProductId: 'psu-100-5' }],
      runs: [testRun({ id: 'run-a', lengthMeters: 2, pixelCount: 120, distroInstanceId: 'distro-instance-1', dataDisconnected: true })],
    });
    const localGraph = (candidate: Project) => editorGraph({ project: candidate, plan: calculateProjectPlan(candidate, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const store = createAppStore();
    store.getState().createProject(project);
    const current = () => store.getState().projects.find((candidate) => candidate.id === project.id)!;
    const distroNode = nodeId('distro', 'distro-instance-1');
    const runNode = nodeId('run', 'run-a');

    const initialNodes = localGraph(project).nodes;
    expect(connectionAction(project, initialNodes, {
      source: distroNode, target: runNode, sourceHandle: 'power:7', targetHandle: 'injection:add',
    })).toBeUndefined();
    expect(connectionAction(project, initialNodes, {
      source: distroNode, target: runNode, sourceHandle: 'power:1', targetHandle: 'injection:add',
    })).toBeUndefined();
    connectionAction(project, initialNodes, {
      source: distroNode, target: runNode, sourceHandle: 'power:5', targetHandle: 'injection:add',
    })!(store.getState());
    expect(current().runs[0].injectionOutputs).toEqual({ 'manual:2': { source: distroNode, output: 5 } });
    let plan = calculateProjectPlan(current(), localLibraries);
    let boardPlan = plan.powerPlan.distroPlans[0];
    const primary = boardPlan.outputAssignments.find((assignment) => assignment.runId === 'run-a' && assignment.kind === 'primary');
    const added = boardPlan.outputAssignments.find((assignment) => assignment.runId === 'run-a' && assignment.injectionKey === 'manual:2');
    expect(primary?.output).toBe(1);
    expect(added?.output).toBe(5);
    expect(new Set(boardPlan.outputAssignments.map((assignment) => assignment.output)).size).toBe(boardPlan.outputAssignments.length);
    let wired = localGraph(current());
    expect(wired.edges.filter((edge) => edge.target === runNode && edge.targetHandle === 'injection:manual:2').map((edge) => [edge.data.kind, edge.sourceHandle])).toEqual([['power', 'power:5'], ['negative', 'power:5']]);

    store.getState().updateRun(project.id, 'run-a', {
      manualInjectionPositionsMeters: [1, 2],
      injectionOutputs: { 'manual:2': { source: distroNode, output: 5 } },
    });
    wired = localGraph(current());
    const existingPin = wired.edges.find((edge) => edge.target === runNode && edge.targetHandle === 'injection:manual:1' && edge.data.kind === 'power')?.sourceHandle;
    expect(existingPin).toBe('power:2');
    connectionAction(current(), wired.nodes, {
      source: distroNode, target: runNode, sourceHandle: 'power:4', targetHandle: 'injection:manual:1',
    })!(store.getState());
    expect(current().runs[0].manualInjectionPositionsMeters).toEqual([1, 2]);
    expect(current().runs[0].injectionOutputs?.['manual:1']).toEqual({ source: distroNode, output: 4 });
    plan = calculateProjectPlan(current(), localLibraries);
    boardPlan = plan.powerPlan.distroPlans[0];
    expect(boardPlan.outputAssignments.find((assignment) => assignment.injectionKey === 'manual:1')?.output).toBe(4);
    expect(boardPlan.outputAssignments.find((assignment) => assignment.injectionKey === 'manual:2')?.output).toBe(5);
    expect(boardPlan.outputAssignments.find((assignment) => assignment.kind === 'primary')?.output).toBe(1);
    expect(new Set(boardPlan.outputAssignments.map((assignment) => assignment.output)).size).toBe(boardPlan.outputAssignments.length);
    const roundtrip = projectSchema.parse(JSON.parse(JSON.stringify(current())));
    expect(roundtrip.runs[0].injectionOutputs?.['manual:1']).toEqual({ source: distroNode, output: 4 });
  });

  it.each([
    { sourceKind: 'psu' as const },
    { sourceKind: 'distro' as const },
  ])('routes a disconnected run\'s first $sourceKind feed through end injection and clears the marker on top reconnect', ({ sourceKind }) => {
    const distro = distroProduct({ outputCount: 6 });
    const localLibraries = testLibraries({ distros: [distro] });
    const project = testProject({
      psus: sourceKind === 'psu' ? [{ id: 'psu-instance-1', psuProductId: 'psu-100-5', label: 'Bench PSU', outputCount: 4 }] : [],
      distros: sourceKind === 'distro' ? [{ id: 'distro-instance-1', distroLibraryId: distro.id, label: 'Idle board', psuProductId: 'psu-100-5' }] : [],
      runs: [testRun({ id: 'run-a', lengthMeters: 2, pixelCount: 120, dataDisconnected: true, powerDisconnected: true })],
    });
    const localGraph = (candidate: Project) => editorGraph({ project: candidate, plan: calculateProjectPlan(candidate, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const store = createAppStore();
    store.getState().createProject(project);
    const current = () => store.getState().projects.find((candidate) => candidate.id === project.id)!;
    const sourceNode = nodeId(sourceKind, sourceKind === 'psu' ? 'psu-instance-1' : 'distro-instance-1');
    const runNode = nodeId('run', 'run-a');
    const beforePlan = calculateProjectPlan(project, localLibraries);
    const beforeWatts = beforePlan.powerPlan.runPowerPlans[0].watts;
    const before = localGraph(project);
    const targetBefore = before.nodes.find((node) => node.id === runNode)!;
    expect(targetBefore.data.newInjection).toMatchObject({ firstFeed: true, positionMeters: 2, spareOutput: true });
    expect(before.edges.some((edge) => edge.target === runNode && edge.data.kind === 'power')).toBe(false);

    connectionAction(project, before.nodes, {
      source: sourceNode, target: runNode, sourceHandle: 'power:2', targetHandle: 'injection:add',
    })!(store.getState());

    const updatedRun = current().runs[0];
    expect(updatedRun).toMatchObject({ feedPosition: 'end', powerInputAtInjection: true });
    expect(updatedRun.powerDisconnected).toBeUndefined();
    expect(updatedRun.manualInjectionPositionsMeters).toBeUndefined();
    expect(updatedRun.injectionOutputs).toBeUndefined();
    expect(sourceKind === 'psu' ? updatedRun.psuOutput : updatedRun.distroOutput).toBe(2);
    expect(projectSchema.parse(JSON.parse(JSON.stringify(current()))).runs[0].powerInputAtInjection).toBe(true);

    const wired = localGraph(current());
    const positive = wired.edges.filter((edge) => edge.target === runNode && edge.data.kind === 'power');
    expect(positive).toHaveLength(1);
    expect(positive[0]).toMatchObject({ source: sourceNode, sourceHandle: 'power:2', targetHandle: 'injection:primary' });
    expect(positive[0].data).toMatchObject({ primaryInjection: true });
    expect(positive[0].data.injectionKey).toBeUndefined();
    const negative = wired.edges.find((edge) => edge.target === runNode && edge.data.kind === 'negative' && edge.data.primaryInjection);
    expect(negative).toMatchObject({ source: sourceNode, sourceHandle: 'power:2', targetHandle: 'injection:primary' });
    expect(wired.nodes.find((node) => node.id === runNode)?.data.primaryInjection).toEqual({ distance: '2 m' });
    expect(wired.edges.some((edge) => edge.target === runNode && edge.targetHandle === 'power')).toBe(false);

    const afterPlan = calculateProjectPlan(current(), localLibraries);
    expect(afterPlan.powerPlan.runPowerPlans[0].watts).toBeCloseTo(beforeWatts);
    if (sourceKind === 'psu') {
      expect(afterPlan.powerPlan.psuInstancePlans[0].totalWatts).toBeCloseTo(beforeWatts);
    } else {
      const boardPlan = afterPlan.powerPlan.distroPlans[0];
      const assignments = boardPlan.outputAssignments.filter((assignment) => assignment.runId === 'run-a');
      expect(assignments).toHaveLength(1);
      expect(assignments[0]).toMatchObject({ kind: 'primary', output: 2 });
      expect(boardPlan.totalWatts).toBeCloseTo(beforeWatts);
    }

    connectionAction(current(), wired.nodes, {
      source: sourceNode, target: runNode, sourceHandle: 'power:3', targetHandle: 'power',
    })!(store.getState());
    expect(current().runs[0].powerInputAtInjection).toBeUndefined();
    const topWired = localGraph(current());
    const topPositive = topWired.edges.find((edge) => edge.target === runNode && edge.data.kind === 'power')!;
    expect(topPositive).toMatchObject({ sourceHandle: 'power:3', targetHandle: 'power' });
    expect(topPositive.data.primaryInjection).toBeUndefined();
    expect(topWired.nodes.find((node) => node.id === runNode)?.data.primaryInjection).toBeUndefined();
  });

  it('clears the end-primary marker when the first feed cable is deleted', () => {
    const localLibraries = testLibraries();
    const project = testProject({
      psus: [{ id: 'psu-instance-1', psuProductId: 'psu-100-5', label: 'Bench PSU', outputCount: 4 }],
      runs: [testRun({ id: 'run-a', lengthMeters: 2, pixelCount: 120, dataDisconnected: true, powerDisconnected: true })],
    });
    const localGraph = (candidate: Project) => editorGraph({ project: candidate, plan: calculateProjectPlan(candidate, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const store = createAppStore();
    store.getState().createProject(project);
    const current = () => store.getState().projects.find((candidate) => candidate.id === project.id)!;
    const psuNode = nodeId('psu', 'psu-instance-1');
    const runNode = nodeId('run', 'run-a');
    connectionAction(project, localGraph(project).nodes, {
      source: psuNode, target: runNode, sourceHandle: 'power:2', targetHandle: 'injection:add',
    })!(store.getState());
    expect(current().runs[0].powerInputAtInjection).toBe(true);

    const wired = localGraph(current());
    const positive = wired.edges.find((edge) => edge.target === runNode && edge.data.kind === 'power')!;
    disconnectCable(store.getState(), current(), wired.nodes.find((node) => node.id === runNode)!.data, positive.data);
    expect(current().runs[0]).toMatchObject({ powerDisconnected: true });
    expect(current().runs[0].powerInputAtInjection).toBeUndefined();
    expect(localGraph(current()).nodes.find((node) => node.id === runNode)?.data.newInjection).toMatchObject({ firstFeed: true, positionMeters: 2 });
  });

  it('rejects first end injection from an incompatible PSU or a distro whose loaded voltage differs from its supply', () => {
    const distro = distroProduct();
    const localLibraries = testLibraries({
      leds: [ledProduct(), ledProduct({ id: 'led-12', voltage: 12 })],
      powerSupplies: [psuProduct(), psuProduct({ id: 'psu-100-12', modelNumber: 'LRS-100-12', voltage: 12 })],
      distros: [distro],
    });
    const project = testProject({
      psus: [{ id: 'psu-12', psuProductId: 'psu-100-12', label: '12V PSU', outputCount: 4 }],
      distros: [{ id: 'distro-a', distroLibraryId: distro.id, label: 'Loaded board', psuProductId: 'psu-100-5' }],
      runs: [
        testRun({ id: 'run-existing-12', ledProductId: 'led-12', lengthMeters: 1, pixelCount: 60, distroInstanceId: 'distro-a', dataDisconnected: true }),
        testRun({ id: 'run-new-5', lengthMeters: 1, pixelCount: 60, dataDisconnected: true, powerDisconnected: true }),
      ],
    });
    const localGraph = editorGraph({ project, plan: calculateProjectPlan(project, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const runNode = nodeId('run', 'run-new-5');
    const distroNode = nodeId('distro', 'distro-a');
    expect(localGraph.nodes.find((node) => node.id === distroNode)?.data.injectionSupplyVoltage).toBeUndefined();
    expect(localGraph.nodes.find((node) => node.id === distroNode)?.data.usedOutputs).not.toContain(2);
    expect(localGraph.nodes.find((node) => node.id === nodeId('psu', 'psu-12'))?.data.usedOutputs).not.toContain(2);
    expect(localGraph.nodes.find((node) => node.id === runNode)?.data.newInjection).toMatchObject({ firstFeed: true, spareOutput: false });
    const connect = (source: string) => connectionAction(project, localGraph.nodes, {
      source, target: runNode, sourceHandle: 'power:2', targetHandle: 'injection:add',
    });
    expect(connect(nodeId('psu', 'psu-12'))).toBeUndefined();
    expect(connect(distroNode)).toBeUndefined();
  });

  it.each([
    { sourceKind: 'psu' as const },
    { sourceKind: 'distro' as const },
  ])('clears the end-primary marker for a duplicated run and when the direct $sourceKind source is deleted', ({ sourceKind }) => {
    const distro = distroProduct({ outputCount: 6 });
    const localLibraries = testLibraries({ distros: [distro] });
    const project = testProject({
      psus: sourceKind === 'psu' ? [{ id: 'psu-instance-1', psuProductId: 'psu-100-5', label: 'Bench PSU', outputCount: 4 }] : [],
      distros: sourceKind === 'distro' ? [{ id: 'distro-instance-1', distroLibraryId: distro.id, label: 'Board', psuProductId: 'psu-100-5' }] : [],
      runs: [testRun({ id: 'run-a', lengthMeters: 2, pixelCount: 120, dataDisconnected: true, powerDisconnected: true })],
    });
    const localGraph = (candidate: Project) => editorGraph({ project: candidate, plan: calculateProjectPlan(candidate, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const store = createAppStore();
    store.getState().createProject(project);
    const current = () => store.getState().projects.find((candidate) => candidate.id === project.id)!;
    const sourceNode = nodeId(sourceKind, sourceKind === 'psu' ? 'psu-instance-1' : 'distro-instance-1');
    const runNode = nodeId('run', 'run-a');
    connectionAction(project, localGraph(project).nodes, {
      source: sourceNode, target: runNode, sourceHandle: 'power:2', targetHandle: 'injection:add',
    })!(store.getState());
    expect(current().runs[0].powerInputAtInjection).toBe(true);

    const copyId = store.getState().duplicateRun(project.id, 'run-a');
    expect(current().runs.find((run) => run.id === copyId)?.powerInputAtInjection).toBeUndefined();

    if (sourceKind === 'psu') store.getState().deleteProjectPsu(project.id, 'psu-instance-1');
    else store.getState().deleteProjectDistro(project.id, 'distro-instance-1');
    expect(current().runs.find((run) => run.id === 'run-a')?.powerInputAtInjection).toBeUndefined();
    const fallback = localGraph(current());
    expect(fallback.nodes.find((node) => node.id === runNode)?.data.primaryInjection).toBeUndefined();
    expect(fallback.edges.some((edge) => edge.target === runNode && edge.targetHandle === 'injection:primary')).toBe(false);
    expect(fallback.edges.some((edge) => edge.target === runNode && edge.targetHandle === 'power' && edge.data.kind === 'power')).toBe(true);
  });

  it.each([
    { sourceKind: 'psu' as const },
    { sourceKind: 'distro' as const },
  ])('keeps the same valid add-injection target after add, removal, and re-add on a powered $sourceKind run', ({ sourceKind }) => {
    const distro = distroProduct({ outputCount: 6 });
    const localLibraries = testLibraries({ distros: [distro] });
    const project = testProject({
      psus: sourceKind === 'psu' ? [{ id: 'psu-instance-1', psuProductId: 'psu-100-5', label: 'Bench PSU', outputCount: 4 }] : [],
      distros: sourceKind === 'distro' ? [{ id: 'distro-instance-1', distroLibraryId: distro.id, label: 'Board', psuProductId: 'psu-100-5' }] : [],
      runs: [testRun({
        id: 'run-a', lengthMeters: 2, pixelCount: 120, dataDisconnected: true,
        psuInstanceId: sourceKind === 'psu' ? 'psu-instance-1' : undefined,
        distroInstanceId: sourceKind === 'distro' ? 'distro-instance-1' : undefined,
      })],
    });
    const localGraph = (candidate: Project) => editorGraph({ project: candidate, plan: calculateProjectPlan(candidate, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const store = createAppStore();
    store.getState().createProject(project);
    const current = () => store.getState().projects.find((candidate) => candidate.id === project.id)!;
    const sourceNode = nodeId(sourceKind, sourceKind === 'psu' ? 'psu-instance-1' : 'distro-instance-1');
    const runNode = nodeId('run', 'run-a');
    const connectAdd = (candidate: Project, nodes: HardwareNode[]) => connectionAction(candidate, nodes, {
      source: sourceNode, target: runNode, sourceHandle: 'power:3', targetHandle: 'injection:add',
    });

    const initial = localGraph(project);
    expect(initial.nodes.find((node) => node.id === runNode)?.data.newInjection).toMatchObject({ key: 'manual:2', positionMeters: 2, spareOutput: true });
    expect(initial.edges.filter((edge) => edge.target === runNode && edge.data.kind === 'power' && edge.data.injectionKey !== undefined)).toHaveLength(0);
    connectAdd(project, initial.nodes)!(store.getState());
    expect(current().runs[0].manualInjectionPositionsMeters).toEqual([2]);

    const wired = localGraph(current());
    const injected = wired.edges.find((edge) => edge.target === runNode && edge.targetHandle === 'injection:manual:2' && edge.data.kind === 'power')!;
    disconnectCable(store.getState(), current(), wired.nodes.find((node) => node.id === runNode)!.data, injected.data);
    expect(current().runs[0].manualInjectionPositionsMeters).toBeUndefined();
    expect(current().runs[0].injectionOutputs).toBeUndefined();

    const cleared = localGraph(current());
    expect(cleared.nodes.find((node) => node.id === runNode)?.data.newInjection).toMatchObject({ key: 'manual:2', positionMeters: 2, spareOutput: true });
    connectAdd(current(), cleared.nodes)!(store.getState());
    const rewired = localGraph(current());
    expect(current().runs[0].injectionOutputs).toEqual({ 'manual:2': { source: sourceNode, output: 3 } });
    expect(rewired.edges.filter((edge) => edge.target === runNode && edge.targetHandle === 'injection:manual:2' && edge.data.kind === 'power')).toHaveLength(1);
    expect(rewired.edges.find((edge) => edge.target === runNode && edge.targetHandle === 'power' && edge.data.kind === 'power')).toMatchObject({ source: sourceNode, sourceHandle: 'power:1' });
  });

  it('uses an existing unpowered end manual tap as the first feed and leaves only end-primary wiring', () => {
    const localLibraries = testLibraries();
    const project = testProject({
      psus: [{ id: 'psu-instance-1', psuProductId: 'psu-100-5', label: 'Bench PSU', outputCount: 4 }],
      runs: [testRun({
        id: 'run-a', lengthMeters: 2, pixelCount: 120, dataDisconnected: true, powerDisconnected: true,
        manualInjectionPositionsMeters: [2], injectionModeOverride: 'manual',
      })],
    });
    const localGraph = (candidate: Project) => editorGraph({ project: candidate, plan: calculateProjectPlan(candidate, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const store = createAppStore();
    store.getState().createProject(project);
    const current = () => store.getState().projects.find((candidate) => candidate.id === project.id)!;
    const psuNode = nodeId('psu', 'psu-instance-1');
    const runNode = nodeId('run', 'run-a');
    const before = localGraph(project);
    const target = before.nodes.find((node) => node.id === runNode)!;
    expect(target.data.newInjection).toMatchObject({ firstFeed: true, spareOutput: true });
    expect(target.data.injectionTaps).toEqual([expect.objectContaining({ key: 'manual:2', connected: false, end: true })]);

    connectionAction(project, before.nodes, {
      source: psuNode, target: runNode, sourceHandle: 'power:2', targetHandle: 'injection:manual:2',
    })!(store.getState());
    expect(current().runs[0]).toMatchObject({ psuInstanceId: 'psu-instance-1', psuOutput: 2, feedPosition: 'end', powerInputAtInjection: true });
    expect(current().runs[0].manualInjectionPositionsMeters).toEqual([2]);
    expect(current().runs[0].injectionOutputs).toBeUndefined();

    const wired = localGraph(current());
    const positive = wired.edges.filter((edge) => edge.target === runNode && edge.data.kind === 'power');
    expect(positive).toHaveLength(1);
    expect(positive[0]).toMatchObject({ source: psuNode, sourceHandle: 'power:2', targetHandle: 'injection:primary' });
    expect(positive[0].data.primaryInjection).toBe(true);
    expect(wired.edges.some((edge) => edge.target === runNode && edge.targetHandle === 'injection:manual:2')).toBe(false);
  });

  it('falls back deterministically when a persisted injection pin conflicts with an explicit primary output', () => {
    const distro = distroProduct({ outputCount: 6 });
    const localLibraries = testLibraries({ distros: [distro] });
    const project = testProject({
      distros: [{ id: 'distro-instance-1', distroLibraryId: distro.id, label: 'Bench board', psuProductId: 'psu-100-5' }],
      runs: [testRun({
        id: 'run-a', lengthMeters: 2, pixelCount: 120, distroInstanceId: 'distro-instance-1', distroOutput: 2,
        dataDisconnected: true, manualInjectionPositionsMeters: [2], injectionOutputs: { 'manual:2': { source: 'distro:distro-instance-1', output: 2 } },
      })],
    });
    const plan = calculateProjectPlan(project, localLibraries);
    const assignments = plan.powerPlan.distroPlans[0].outputAssignments;
    expect(assignments.find((assignment) => assignment.kind === 'primary')?.output).toBe(2);
    expect(assignments.find((assignment) => assignment.injectionKey === 'manual:2')?.output).toBe(1);
    expect(new Set(assignments.map((assignment) => assignment.output)).size).toBe(assignments.length);
  });

  it('rejects injection drags from occupied or out-of-range pins, wrong sources, fake taps, and data outputs', () => {
    const distro = distroProduct();
    const localLibraries = testLibraries({ distros: [distro] });
    const project = testProject({
      psus: [
        { id: 'psu-instance-1', psuProductId: 'psu-100-5', label: 'Bench PSU', outputCount: 4 },
        { id: 'psu-instance-2', psuProductId: 'psu-100-5', label: 'Other PSU', outputCount: 4 },
      ],
      distros: [{ id: 'distro-instance-1', distroLibraryId: distro.id, label: 'Other board', psuProductId: 'psu-100-5' }],
      runs: [testRun({ id: 'run-a', lengthMeters: 2, pixelCount: 120, psuInstanceId: 'psu-instance-1', dataDisconnected: true })],
    });
    const { nodes } = editorGraph({ project, plan: calculateProjectPlan(project, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const runNode = nodeId('run', 'run-a');
    const connect = (source: string, sourceHandle: string, targetHandle = 'injection:add') => connectionAction(project, nodes, {
      source, target: runNode, sourceHandle, targetHandle,
    });
    expect(connect(nodeId('psu', 'psu-instance-1'), 'power:1')).toBeUndefined();
    expect(connect(nodeId('psu', 'psu-instance-1'), 'power:5')).toBeUndefined();
    expect(connect(nodeId('psu', 'psu-instance-1'), 'power:2', 'injection:manual:9')).toBeUndefined();
    expect(connect(nodeId('psu', 'psu-instance-2'), 'power:2')).toBeUndefined();
    expect(connect(nodeId('distro', 'distro-instance-1'), 'power:2')).toBeUndefined();
    expect(connect(nodeId('controller', 'controller-instance-1'), 'data:1')).toBeUndefined();
  });

  it('offers midpoint as the next add-injection row when an end tap already exists and keeps unbound taps automatic', () => {
    const localLibraries = testLibraries();
    const project = testProject({
      psus: [{ id: 'psu-instance-1', psuProductId: 'psu-100-5', label: 'Bench PSU', outputCount: 4 }],
      runs: [testRun({ id: 'run-a', lengthMeters: 2, pixelCount: 120, psuInstanceId: 'psu-instance-1', dataDisconnected: true, manualInjectionPositionsMeters: [2] })],
    });
    const wired = editorGraph({ project, plan: calculateProjectPlan(project, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const target = wired.nodes.find((node) => node.id === nodeId('run', 'run-a'))!;
    expect(target.data.injectionTaps).toHaveLength(1);
    expect(target.data.newInjection).toMatchObject({ key: 'manual:1', positionMeters: 1, spareOutput: true });
    const automatic = wired.edges.find((edge) => edge.target === target.id && edge.data.kind === 'power' && edge.data.injectionKey === 'manual:2');
    expect(automatic).toMatchObject({ source: nodeId('psu', 'psu-instance-1'), sourceHandle: 'power:2' });
  });

  it('guards additional rows on one-pixel and no-spare runs while still offering a first end input', () => {
    const localLibraries = testLibraries();
    const localGraph = (candidate: Project) => editorGraph({ project: candidate, plan: calculateProjectPlan(candidate, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const onePixel = testProject({
      psus: [{ id: 'psu-instance-1', psuProductId: 'psu-100-5', label: 'Bench PSU', outputCount: 4 }],
      runs: [testRun({ id: 'run-a', inputMode: 'pixels', lengthMeters: 2, pixelCount: 1, psuInstanceId: 'psu-instance-1', dataDisconnected: true })],
    });
    expect(localGraph(onePixel).nodes.find((node) => node.id === nodeId('run', 'run-a'))?.data.newInjection).toBeUndefined();

    const unpoweredOnePixel = testProject({
      runs: [testRun({ id: 'run-a', inputMode: 'pixels', lengthMeters: 2, pixelCount: 1, dataDisconnected: true, powerDisconnected: true })],
    });
    expect(localGraph(unpoweredOnePixel).nodes.find((node) => node.id === nodeId('run', 'run-a'))?.data.newInjection).toMatchObject({
      firstFeed: true, positionMeters: 2, spareOutput: false,
    });

    const noSpare = testProject({
      psus: [{ id: 'psu-instance-1', psuProductId: 'psu-100-5', label: 'Bench PSU', outputCount: 1 }],
      runs: [testRun({ id: 'run-a', lengthMeters: 2, pixelCount: 120, psuInstanceId: 'psu-instance-1', dataDisconnected: true })],
    });
    expect(localGraph(noSpare).nodes.find((node) => node.id === nodeId('run', 'run-a'))?.data.newInjection).toMatchObject({
      key: 'manual:2', spareOutput: false,
    });
  });

  it('chooses the nearest free interior pixel after end and midpoint taps are occupied', () => {
    const localLibraries = testLibraries();
    const project = testProject({
      psus: [{ id: 'psu-instance-1', psuProductId: 'psu-100-5', label: 'Bench PSU', outputCount: 4 }],
      runs: [testRun({
        id: 'run-a', lengthMeters: 2, pixelCount: 120, psuInstanceId: 'psu-instance-1', dataDisconnected: true,
        manualInjectionPositionsMeters: [2, 1],
      })],
    });
    const plan = calculateProjectPlan(project, localLibraries);
    const target = editorGraph({ project, plan, libraries: localLibraries, unitSystem: 'metric' }).nodes.find((node) => node.id === nodeId('run', 'run-a'))!;
    const position = target.data.newInjection?.positionMeters;
    expect(position).toBeCloseTo(1.0083333333, 8);
    expect(target.data.newInjection?.key).not.toBe('manual:1');
    expect(target.data.newInjection?.key).not.toBe('manual:2');
    expect(manualInjectionPixel(position!, plan.runLoads[0])).toBe(61);
  });

  it('wires an additional injection from a directly connected unsplit auto PSU group at its exact pin', () => {
    const localLibraries = testLibraries();
    const project = testProject({
      runs: [testRun({ id: 'run-a', lengthMeters: 2, pixelCount: 120, dataDisconnected: true })],
    });
    const localGraph = (candidate: Project) => editorGraph({ project: candidate, plan: calculateProjectPlan(candidate, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const groupNode = nodeId('group', 'voltage:5');
    const runNode = nodeId('run', 'run-a');
    const before = localGraph(project);
    const target = before.nodes.find((node) => node.id === runNode)!;
    expect(target.data.injectionSource).toBe(groupNode);
    expect(target.data.newInjection).toMatchObject({ key: 'manual:2', spareOutput: true });

    const store = createAppStore();
    store.getState().createProject(project);
    connectionAction(project, before.nodes, {
      source: groupNode, target: runNode, sourceHandle: 'power:3', targetHandle: 'injection:add',
    })!(store.getState());
    const updated = store.getState().projects[0];
    expect(updated.runs[0].injectionOutputs).toEqual({ 'manual:2': { source: groupNode, output: 3 } });
    expect(projectSchema.parse(JSON.parse(JSON.stringify(updated))).runs[0].injectionOutputs).toEqual({ 'manual:2': { source: groupNode, output: 3 } });
    const wired = localGraph(updated);
    expect(wired.edges.filter((edge) => edge.target === runNode && edge.targetHandle === 'injection:manual:2').map((edge) => [edge.data.kind, edge.sourceHandle])).toEqual([['power', 'power:3'], ['negative', 'power:3']]);
  });

  it('offers and wires injection additions on inherited power-chain members of the same PSU', () => {
    const localLibraries = testLibraries();
    const project = testProject({
      psus: [{ id: 'psu-instance-1', psuProductId: 'psu-100-5', label: 'Bench PSU', outputCount: 4 }],
      runs: [
        testRun({ id: 'run-a', name: 'Root', lengthMeters: 2, pixelCount: 120, psuInstanceId: 'psu-instance-1', dataDisconnected: true }),
        testRun({ id: 'run-b', name: 'Child', lengthMeters: 2, pixelCount: 120, powerFromRunId: 'run-a' }),
      ],
    });
    const localGraph = (candidate: Project) => editorGraph({ project: candidate, plan: calculateProjectPlan(candidate, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const psuNode = nodeId('psu', 'psu-instance-1');
    const childNode = nodeId('run', 'run-b');
    const before = localGraph(project);
    expect(calculateProjectPlan(project, localLibraries).powerPlan.psuInstancePlans[0].directRunIds).toEqual(['run-a', 'run-b']);
    expect(before.nodes.find((node) => node.id === childNode)?.data).toMatchObject({ injectionSource: psuNode, newInjection: { key: 'manual:2', positionMeters: 2 } });

    const store = createAppStore();
    store.getState().createProject(project);
    connectionAction(project, before.nodes, {
      source: psuNode, target: childNode, sourceHandle: 'power:3', targetHandle: 'injection:add',
    })!(store.getState());
    const updated = store.getState().projects[0];
    expect(updated.runs.find((run) => run.id === 'run-b')?.injectionOutputs).toEqual({ 'manual:2': { source: psuNode, output: 3 } });
    const wired = localGraph(updated);
    expect(wired.edges.find((edge) => edge.target === childNode && edge.targetHandle === 'injection:manual:2' && edge.data.kind === 'power')).toMatchObject({ source: psuNode, sourceHandle: 'power:3' });
  });

});

describe('DC negative returns', () => {
  it('derives paired negatives for every power feed without consuming outputs', () => {
    const project = createExampleProject();
    const { edges, nodes } = graph(project);
    const power = edges.filter(e => e.data.kind === 'power');
    const negatives = edges.filter(e => e.data.kind === 'negative');
    expect(power.length).toBeGreaterThan(0);
    expect(negatives.length).toBe(power.length);
    for (const positiveEdge of power) {
      const negative = negatives.find(e => e.target === positiveEdge.target && e.data.injectionPixel === positiveEdge.data.injectionPixel);
      expect(negative, `paired negative for ${positiveEdge.id}`).toBeDefined();
      expect(negative!.source).toBe(positiveEdge.source);
      expect(negative!.sourceHandle).toBe(positiveEdge.sourceHandle);
      expect(negative!.targetHandle).toBe(positiveEdge.targetHandle);
      expect(negative!.data.returnKey).toBe(JSON.stringify([positiveEdge.target, positiveEdge.data.injectionPixel ?? null]));
    }
    // Negatives never consume output sockets: pins match positive feeds only.
    const psuNode = nodes.find(n => n.data.kind === 'psu');
    if (psuNode) {
      const positiveFeeds = power.filter(e => e.source === psuNode.id).length;
      expect(psuNode.data.usedOutputs?.length ?? 0).toBe(positiveFeeds);
    }
  });

  it('drops the negative and flags the positive feed when the return is disconnected', () => {
    const project = createExampleProject();
    const { edges } = graph(project);
    const positiveEdge = edges.find(e => e.data.kind === 'power')!;
    const key = JSON.stringify([positiveEdge.target, positiveEdge.data.injectionPixel ?? null]);
    project.dcReturns = { [key]: null };
    const after = graph(project);
    expect(after.edges.filter(e => e.data.kind === 'negative').length).toBe(edges.filter(e => e.data.kind === 'negative').length - 1);
    const flagged = after.edges.find(e => e.id === positiveEdge.id)!;
    expect(flagged.data.openReturn).toBe(true);
    expect(after.edges.some(e => e.data.kind === 'negative' && e.target === positiveEdge.target && e.data.injectionPixel === positiveEdge.data.injectionPixel)).toBe(false);
  });

  it('reroutes a return to an alternate source and restores the pair when the override is removed', () => {
    const project = createExampleProject();
    const before = graph(project);
    const positiveEdge = before.edges.find(e => e.data.kind === 'power' && e.target.startsWith('run:'))!;
    const key = JSON.stringify([positiveEdge.target, positiveEdge.data.injectionPixel ?? null]);
    const alternate = before.nodes.find(n => n.data.kind === 'psu' && n.id !== positiveEdge.source) ?? before.nodes.find(n => n.data.kind === 'distro')!;
    project.dcReturns = { [key]: alternate.id };
    const rerouted = graph(project).edges.find(e => e.data.kind === 'negative' && e.target === positiveEdge.target && e.data.injectionPixel === positiveEdge.data.injectionPixel)!;
    expect(rerouted.source).toBe(alternate.id);
    expect(rerouted.sourceHandle).toBe('gnd');
    expect(rerouted.data.pairedSource).toBe(positiveEdge.source);
    // Removing the key restores pairing.
    delete project.dcReturns[key];
    const restored = graph(project).edges.find(e => e.data.kind === 'negative' && e.target === positiveEdge.target && e.data.injectionPixel === positiveEdge.data.injectionPixel)!;
    expect(restored.source).toBe(positiveEdge.source);
  });

  it('keeps injection returns independent from the primary feed return', () => {
    const project = createExampleProject();
    const before = graph(project);
    const injection = before.edges.find(e => e.data.kind === 'power' && e.data.injectionPixel !== undefined)!;
    expect(injection).toBeDefined();
    const key = JSON.stringify([injection.target, injection.data.injectionPixel]);
    const alternate = before.nodes.find(n => n.data.kind === 'psu')!;
    project.dcReturns = { [key]: alternate.id };
    const after = graph(project);
    const injectionNegative = after.edges.find(e => e.data.kind === 'negative' && e.data.injectionPixel === injection.data.injectionPixel && e.target === injection.target)!;
    expect(injectionNegative.source).toBe(alternate.id);
    const primaryNegative = after.edges.find(e => e.data.kind === 'negative' && e.target === injection.target && e.data.injectionPixel === undefined)!;
    expect(primaryNegative.source).not.toBe(alternate.id);
  });

  it('disconnecting a negative writes null and positive deletion semantics stay unchanged', () => {
    const store = createAppStore();
    const id = store.getState().loadExampleProject();
    const current = () => store.getState().projects.find(p => p.id === id)!;
    const { edges, nodes } = graph(current());
    const negative = edges.find(e => e.data.kind === 'negative')!;
    const target = nodes.find(n => n.id === negative.target)!.data;
    disconnectCable(store.getState(), current(), target, negative.data);
    expect(current().dcReturns?.[negative.data.returnKey!]).toBeNull();
    // Positive power deletion still disconnects the run power entirely.
    const positiveEdge = graph(current()).edges.find(e => e.data.kind === 'power')!;
    const positiveTarget = nodes.find(n => n.id === positiveEdge.target)!.data;
    disconnectCable(store.getState(), current(), positiveTarget, positiveEdge.data);
    const run = current().runs.find(r => `run:${r.id}` === positiveEdge.target);
    if (run && positiveEdge.data.injectionPixel === undefined) expect(run.powerDisconnected).toBe(true);
  });

  it('supports disabled, unbonded and bonded controller signal grounds without extra ports', () => {
    const project = createExampleProject();
    const controller = project.controllers[0];
    expect(controller).toBeDefined();
    // Disabled by default: no ground edges.
    expect(graph(project).edges.filter(e => e.data.groundControllerId)).toHaveLength(0);
    // Enabled but unbonded: still no edge.
    controller.signalGround = null;
    expect(graph(project).edges.filter(e => e.data.groundControllerId)).toHaveLength(0);
    // Bonded to a PSU: dashed negative edge from controller to the bond target.
    const psuNode = graph(project).nodes.find(n => n.data.kind === 'psu')!;
    controller.signalGround = psuNode.id;
    const bonded = graph(project);
    const ground = bonded.edges.find(e => e.data.groundControllerId === controller.id);
    expect(ground).toBeDefined();
    expect(ground!.source).toBe(`controller:${controller.id}`);
    expect(ground!.target).toBe(psuNode.id);
    expect(ground!.sourceHandle).toBe('gnd');
    // No additional power outputs are consumed by ground bonding.
    const controllerNode = bonded.nodes.find(n => n.id === `controller:${controller.id}`)!;
    const baseline = graph(project).nodes.find(n => n.id === controllerNode.id)!;
    expect(controllerNode.data.outputCount).toBe(baseline.data.outputCount);
  });

  it('round-trips dcReturns and signalGround through the schema', () => {
    const project = createExampleProject();
    project.dcReturns = { [JSON.stringify(['run:x', null])]: null, [JSON.stringify(['run:y', 180])]: 'psu:z' };
    project.controllers[0].signalGround = 'psu:z';
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
    expect(saved.dcReturns).toEqual(project.dcReturns);
    expect(saved.controllers[0].signalGround).toBe('psu:z');
  });

  it('wires negative drags through connectionAction without touching mains or self', () => {
    const store = createAppStore();
    const id = store.getState().loadExampleProject();
    const current = () => store.getState().projects.find(p => p.id === id)!;
    const { nodes } = graph(current());
    const run = current().runs[0];
    const psu = current().psus[0];
    expect(run).toBeDefined();
    expect(psu).toBeDefined();
    const target = nodeId('run', run.id);
    const action = connectionAction(current(), nodes, { source: nodeId('psu', psu.id), target, sourceHandle: 'gnd', targetHandle: 'power' });
    expect(action).toBeDefined();
    action!(store.getState());
    expect(current().dcReturns?.[JSON.stringify([target, null])]).toBe(nodeId('psu', psu.id));
    // Refuses mains targets and self-connections.
    expect(connectionAction(current(), nodes, { source: nodeId('psu', psu.id), target: 'mains:ac', sourceHandle: 'gnd', targetHandle: 'power' })).toBeUndefined();
    expect(connectionAction(current(), nodes, { source: target, target, sourceHandle: 'gnd', targetHandle: 'power' })).toBeUndefined();
  });

  it('dragging a GND return onto an injection input overrides only that pixel', () => {
    const store = createAppStore();
    const id = store.getState().loadExampleProject();
    const current = () => store.getState().projects.find(p => p.id === id)!;
    const { nodes, edges } = graph(current());
    const injection = edges.find(e => e.data.kind === 'power' && e.data.injectionPixel !== undefined)!;
    expect(injection).toBeDefined();
    const psu = nodes.find(n => n.data.kind === 'psu')!;
    const action = connectionAction(current(), nodes, { source: psu.id, target: injection.target, sourceHandle: 'gnd', targetHandle: injection.targetHandle! });
    expect(action).toBeDefined();
    action!(store.getState());
    // Only the injection pixel key is written; the primary feed return is untouched.
    expect(current().dcReturns?.[JSON.stringify([injection.target, injection.data.injectionPixel])]).toBe(psu.id);
    expect(current().dcReturns?.[JSON.stringify([injection.target, null])]).toBeUndefined();
    // Bogus injection handles and unpowered targets are rejected instead of silently hitting the main feed.
    expect(connectionAction(current(), nodes, { source: psu.id, target: injection.target, sourceHandle: 'gnd', targetHandle: 'injection:99' })).toBeUndefined();
    const controller = nodes.find(n => n.data.kind === 'controller')!;
    expect(connectionAction(current(), nodes, { source: psu.id, target: controller.id, sourceHandle: 'gnd', targetHandle: 'injection:1' })).toBeUndefined();
  });

  it('deleting a positive feed clears that load’s return overrides without disturbing others', () => {
    const store = createAppStore();
    const id = store.getState().loadExampleProject();
    const current = () => store.getState().projects.find(p => p.id === id)!;
    const { nodes, edges } = graph(current());
    const injection = edges.find(e => e.data.kind === 'power' && e.data.injectionPixel !== undefined)!;
    const target = injection.target;
    const otherPower = edges.find(e => e.data.kind === 'power' && e.target !== target && e.target.startsWith('run:'))!;
    const psu = nodes.find(n => n.data.kind === 'psu')!;
    store.getState().updateProject(id, { dcReturns: {
      [JSON.stringify([target, null])]: psu.id,
      [JSON.stringify([target, injection.data.injectionPixel])]: psu.id,
      [JSON.stringify([otherPower.target, null])]: psu.id,
    } });
    const mainFeed = graph(current()).edges.find(e => e.data.kind === 'power' && e.target === target && e.data.injectionPixel === undefined)!;
    expect(mainFeed).toBeDefined();
    disconnectCable(store.getState(), current(), nodes.find(n => n.id === target)!.data, mainFeed.data);
    // Every override for the disconnected load is cleared, including its injection pixels.
    expect(current().dcReturns?.[JSON.stringify([target, null])]).toBeUndefined();
    expect(current().dcReturns?.[JSON.stringify([target, injection.data.injectionPixel])]).toBeUndefined();
    // Overrides on other loads are preserved.
    expect(current().dcReturns?.[JSON.stringify([otherPower.target, null])]).toBe(psu.id);
  });

  it('deleting an injection feed clears only that pixel’s return override', () => {
    const store = createAppStore();
    const id = store.getState().loadExampleProject();
    const current = () => store.getState().projects.find(p => p.id === id)!;
    const { nodes, edges } = graph(current());
    const injection = edges.find(e => e.data.kind === 'power' && e.data.injectionPixel !== undefined)!;
    const target = injection.target;
    const psu = nodes.find(n => n.data.kind === 'psu')!;
    store.getState().updateProject(id, { dcReturns: {
      [JSON.stringify([target, null])]: psu.id,
      [JSON.stringify([target, injection.data.injectionPixel])]: psu.id,
    } });
    disconnectCable(store.getState(), current(), nodes.find(n => n.id === target)!.data, injection.data);
    expect(current().dcReturns?.[JSON.stringify([target, injection.data.injectionPixel])]).toBeUndefined();
    expect(current().dcReturns?.[JSON.stringify([target, null])]).toBe(psu.id);
  });

  it('restricts controller GND drags to enabled signal bonds and never to power inputs', () => {
    const store = createAppStore();
    const id = store.getState().loadExampleProject();
    const current = () => store.getState().projects.find(p => p.id === id)!;
    const controller = current().controllers[0];
    const ctrlNode = nodeId('controller', controller.id);
    const psu = graph(current()).nodes.find(n => n.data.kind === 'psu')!;
    // Disabled (undefined): bonding drag is rejected.
    expect(controller.signalGround).toBeUndefined();
    let nodes = graph(current()).nodes;
    expect(connectionAction(current(), nodes, { source: ctrlNode, target: psu.id, sourceHandle: 'gnd', targetHandle: 'gnd' })).toBeUndefined();
    // Enabled: bonding to another GND terminal writes signalGround.
    store.getState().updateProjectController(id, controller.id, { signalGround: null });
    nodes = graph(current()).nodes;
    const bond = connectionAction(current(), nodes, { source: ctrlNode, target: psu.id, sourceHandle: 'gnd', targetHandle: 'gnd' });
    expect(bond).toBeDefined();
    bond!(store.getState());
    expect(current().controllers[0].signalGround).toBe(psu.id);
    const runTarget = nodes.find(n => n.data.kind === 'run')!;
    const runGround = connectionAction(current(), nodes, { source: ctrlNode, target: runTarget.id, sourceHandle: 'gnd', targetHandle: RUN_GROUND_INPUT });
    expect(runGround).toBeDefined();
    runGround!(store.getState());
    expect(current().controllers[0].signalGround).toBe(runTarget.id);
    expect(connectionAction(current(), nodes, { source: ctrlNode, target: runTarget.id, sourceHandle: 'gnd', targetHandle: 'gnd' })).toBeUndefined();
    store.getState().updateProjectController(id, controller.id, { signalGround: psu.id });
    // Even when enabled, a controller GND can never land on a power or injection input.
    expect(connectionAction(current(), nodes, { source: ctrlNode, target: runTarget.id, sourceHandle: 'gnd', targetHandle: 'power' })).toBeUndefined();
    expect(current().dcReturns ?? {}).not.toHaveProperty(JSON.stringify([runTarget.id, null]));
    // And it cannot bond to itself or to a receiver/mains node.
    expect(connectionAction(current(), nodes, { source: ctrlNode, target: ctrlNode, sourceHandle: 'gnd', targetHandle: 'gnd' })).toBeUndefined();
  });

  it('treats overrides pointing at missing or invalid sources as open returns', () => {
    const project = createExampleProject();
    const before = graph(project);
    const positiveEdge = before.edges.find(e => e.data.kind === 'power' && e.target.startsWith('run:'))!;
    const key = JSON.stringify([positiveEdge.target, positiveEdge.data.injectionPixel ?? null]);
    // Missing node id.
    project.dcReturns = { [key]: 'psu:does-not-exist' };
    let after = graph(project);
    expect(after.edges.find(e => e.id === positiveEdge.id)!.data.openReturn).toBe(true);
    expect(after.edges.some(e => e.data.kind === 'negative' && e.target === positiveEdge.target && e.data.injectionPixel === positiveEdge.data.injectionPixel)).toBe(false);
    // Controller ids are signal references, never load return sources.
    project.dcReturns = { [key]: `controller:${project.controllers[0].id}` };
    after = graph(project);
    expect(after.edges.find(e => e.id === positiveEdge.id)!.data.openReturn).toBe(true);
    // Self-references are invalid too.
    project.dcReturns = { [key]: positiveEdge.target };
    after = graph(project);
    expect(after.edges.find(e => e.id === positiveEdge.id)!.data.openReturn).toBe(true);
  });
});


describe('Multiple AC mains wiring', () => {
  it('orders virtual mains taps by saved load positions, not creation order', () => {
    const libraries = testLibraries();
    const project = testProject({
      controllers: [], runs: [],
      psus: ['right', 'left', 'middle'].map(id => ({ id, label: id, psuProductId: 'psu-100-5' })),
      diagramPositions: { 'psu:right': { x: 600, y: 300 }, 'psu:left': { x: 0, y: 300 }, 'psu:middle': { x: 300, y: 800 } },
    });
    const { nodes, edges } = editorGraph({ project, libraries, plan: calculateProjectPlan(project, libraries), unitSystem: 'metric' });
    const main = nodes.find(n => n.data.kind === 'mains')!;
    expect(main.data.acOutputTargets).toEqual({ 1: 'psu:left', 2: 'psu:middle', 3: 'psu:right' });
    expect(edges.find(e => e.target === 'psu:middle' && e.data.kind === 'ac')?.sourceHandle).toBe('ac:2');
  });

  it('orders AC taps by the free drop beside a bank of controllers without changing the circuit or cable IDs', () => {
    const project = testProject({
      runs: [],
      psus: ['near', 'behind'].map(id => ({ id, label: id, psuProductId: 'psu-hlg-600h-48' })),
      controllers: ['a', 'b'].map(id => ({
        ...testProject().controllers[0], id, controllerLibraryId: 'ctrl-advatek-pixlite-t8-s-mk3',
      })),
      diagramPositions: {
        'mains:ac': { x: -122, y: 0 }, 'psu:near': { x: 109, y: 682 }, 'psu:behind': { x: 599, y: 792 },
        'controller:a': { x: 439, y: 322 }, 'controller:b': { x: 709, y: 311 },
      },
    });
    const classic = graph({ ...project, diagramRouting: 'classic' });
    expect(classic.nodes.find(n => n.id === 'mains:ac')!.data.acOutputTargets?.[2]).toBe('controller:a');
    const { nodes, edges } = graph(project);
    const main = nodes.find(n => n.id === 'mains:ac')!;
    expect(main.data.acOutputTargets).toEqual({ 1: 'psu:near', 2: 'psu:behind', 3: 'controller:a', 4: 'controller:b' });
    expect(main.data.outputCount).toBe(5);
    expect(edges.map(e => e.id)).toEqual(classic.edges.map(e => e.id));
    for (const edge of edges.filter(e => e.data.kind === 'ac')) {
      expect(edge.source).toBe(main.id);
      expect(edge.sourceHandle).toBe(`ac:${edge.data.output}`);
      expect(main.data.acOutputTargets![edge.data.output]).toBe(edge.target);
    }
  });

  it('draws multiple mains, supports manual AC reassignment, disconnecting, and automatic restore', () => {
    const localLibraries = testLibraries();
    const project = testProject({
      controllers: [],
      acMains: [
        { id: 'main-120', name: 'Garage 120', voltage: 120, breakerRatingAmps: 15 },
        { id: 'main-240', name: 'Rack 240', voltage: 240, breakerRatingAmps: 20 },
      ],
      mainsAssignments: { 'instance:psu-a': 'main-120' },
      psus: [
        { id: 'psu-a', psuProductId: 'psu-100-5', label: 'PSU A' },
        { id: 'psu-b', psuProductId: 'psu-100-5', label: 'PSU B' },
      ],
      runs: [
        testRun({ id: 'run-a', psuInstanceId: 'psu-a', dataDisconnected: true, inputMode: 'pixels', pixelCount: 100, lengthMeters: 2, wattageMode: 'custom', customWattsPerPixel: 7 }),
        testRun({ id: 'run-b', psuInstanceId: 'psu-b', dataDisconnected: true, inputMode: 'pixels', pixelCount: 100, lengthMeters: 2, wattageMode: 'custom', customWattsPerPixel: 7 }),
      ],
    });
    const localGraph = (candidate: Project) => editorGraph({ project: candidate, plan: calculateProjectPlan(candidate, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const initial = localGraph(project);
    expect(initial.nodes.filter((node) => node.data.kind === 'mains').map((node) => node.data.label)).toEqual(['Garage 120', 'Rack 240']);
    expect(initial.edges.filter((edge) => edge.data.kind === 'ac')).toHaveLength(2);
    expect(new Set(initial.edges.filter((edge) => edge.data.kind === 'ac').map((edge) => edge.source))).toEqual(new Set(['mains:main-120', 'mains:main-240']));
    expect(initial.nodes.find((node) => node.id === 'mains:main-120')?.data.outputCount).toBe(2);
    expect(initial.nodes.find((node) => node.id === 'mains:main-240')?.data.outputCount).toBe(2);

    const occupied = connectionAction(project, initial.nodes, {
      source: nodeId('mains', 'main-120'), target: nodeId('psu', 'psu-b'), sourceHandle: 'ac:1', targetHandle: 'ac',
    });
    expect(occupied).toBeUndefined();

    const store = createAppStore();
    store.getState().createProject(project);
    const current = () => store.getState().projects.find((candidate) => candidate.id === project.id)!;
    const manual = connectionAction(project, initial.nodes, {
      source: nodeId('mains', 'main-120'), target: nodeId('psu', 'psu-b'), sourceHandle: 'ac:2', targetHandle: 'ac',
    });
    expect(manual).toBeDefined();
    manual!(store.getState());
    expect(current().mainsAssignments).toEqual({ 'instance:psu-a': 'main-120', 'instance:psu-b': 'main-120' });
    const assignedGraph = localGraph(current());
    expect(assignedGraph.edges.filter((edge) => edge.data.kind === 'ac').map((edge) => edge.source)).toEqual(['mains:main-120', 'mains:main-120']);
    expect(assignedGraph.nodes.find((node) => node.id === 'mains:main-120')?.data.outputCount).toBe(3);

    const psuB = assignedGraph.nodes.find((node) => node.id === nodeId('psu', 'psu-b'))!;
    const acCable = assignedGraph.edges.find((edge) => edge.target === psuB.id && edge.data.kind === 'ac')!;
    disconnectCable(store.getState(), current(), psuB.data, acCable.data);
    expect(current().disconnectedMains).toContain('instance:psu-b');
    expect(current().mainsAssignments?.['instance:psu-b']).toBeUndefined();
    expect(localGraph(current()).edges.some((edge) => edge.target === psuB.id && edge.data.kind === 'ac')).toBe(false);

    store.getState().updateProject(project.id, setMainSource(current(), 'instance:psu-b', 'auto'));
    expect(current().disconnectedMains).toBeUndefined();
    expect(localGraph(current()).edges.some((edge) => edge.target === psuB.id && edge.data.kind === 'ac')).toBe(true);
  });

  it('numbers sequential automatic AC outputs in feed order on each main', () => {
    const localLibraries = testLibraries();
    const wattages = [500, 600, 300, 500];
    const psuIds = ['psu-z', 'psu-m', 'psu-y', 'psu-a'];
    const project = testProject({
      controllers: [],
      acMains: [
        { id: 'main-1', name: 'Main 1', voltage: 120, breakerRatingAmps: 15 },
        { id: 'main-2', name: 'Main 2', voltage: 120, breakerRatingAmps: 15 },
      ],
      psus: wattages.map((_, index) => ({ id: psuIds[index], psuProductId: 'psu-100-5', label: `PSU ${index}` })),
      runs: wattages.map((watts, index) => testRun({
        id: `ordered-run-${index}`,
        psuInstanceId: psuIds[index],
        dataDisconnected: true,
        inputMode: 'pixels',
        pixelCount: 100,
        lengthMeters: 2,
        wattageMode: 'custom',
        customWattsPerPixel: watts / 100,
      })),
    });
    const result = editorGraph({ project, plan: calculateProjectPlan(project, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    expect(result.edges.filter((edge) => edge.data.kind === 'ac').map((edge) => [edge.source, edge.sourceHandle, edge.target])).toEqual([
      ['mains:main-1', 'ac:1', 'psu:psu-z'],
      ['mains:main-1', 'ac:2', 'psu:psu-m'],
      ['mains:main-2', 'ac:1', 'psu:psu-y'],
      ['mains:main-2', 'ac:2', 'psu:psu-a'],
    ]);
  });

  it('keeps the legacy mains:ac diagram position for the implicit single main', () => {
    const project = testProject({ controllers: [], diagramPositions: { 'mains:ac': { x: 123, y: 456 } } });
    const localGraph = editorGraph({ project, plan: calculateProjectPlan(project, testLibraries()), libraries: testLibraries(), unitSystem: 'metric' });
    expect(localGraph.nodes.find((node) => node.id === 'mains:ac')?.position).toEqual({ x: 123, y: 456 });
  });

  it('dragging a run onto a preferred auto-supply group adopts its model in per-run scope and clears it on a voltage group', () => {
    const supplies = [
      psuProduct({ id: 'psu-100', wattage: 100, price: 20 }),
      psuProduct({ id: 'psu-200', wattage: 200, price: 35, modelNumber: 'LRS-200-5' }),
    ];
    const localLibraries = testLibraries({ powerSupplies: supplies });
    const project = testProject({
      assumptions: { ...testProject().assumptions, autoPsuScope: 'perRun' as const },
      controllers: [],
      runs: [
        testRun({ id: 'run-a', lengthMeters: 1, pixelCount: 60, preferredPsuId: 'psu-100' }),
        testRun({ id: 'run-b', lengthMeters: 1, pixelCount: 60 }),
        testRun({ id: 'run-c', lengthMeters: 1, pixelCount: 60 }),
      ],
    });
    const localGraph = (candidate: Project) => editorGraph({ project: candidate, plan: calculateProjectPlan(candidate, localLibraries), libraries: localLibraries, unitSystem: 'metric' });
    const store = createAppStore();
    store.getState().createProject(project);
    const current = () => store.getState().projects.find((candidate) => candidate.id === project.id)!;

    // Both a preferred-model group and a plain voltage group exist, with a friendly label.
    const initial = localGraph(project);
    const preferredNode = initial.nodes.find((node) => node.data.kind === 'group' && node.data.key === 'preferred:5:psu-100');
    const voltageNode = initial.nodes.find((node) => node.data.kind === 'group' && node.data.key === 'voltage:5');
    expect(preferredNode?.data.label).toBe('5 V · LRS-100-5');
    expect(voltageNode).toBeDefined();

    // Dragging run-b onto the preferred group adopts psu-100.
    connectionAction(project, initial.nodes, {
      source: preferredNode!.id, target: nodeId('run', 'run-b'), sourceHandle: 'power:1', targetHandle: 'power',
    })!(store.getState());
    expect(current().runs.find((run) => run.id === 'run-b')?.preferredPsuId).toBe('psu-100');

    // Dragging it back onto the plain voltage group clears the preference.
    const wired = localGraph(current());
    const plainNode = wired.nodes.find((node) => node.data.kind === 'group' && node.data.key === 'voltage:5');
    expect(plainNode).toBeDefined();
    connectionAction(current(), wired.nodes, {
      source: plainNode!.id, target: nodeId('run', 'run-b'), sourceHandle: 'power:1', targetHandle: 'power',
    })!(store.getState());
    expect(current().runs.find((run) => run.id === 'run-b')?.preferredPsuId).toBeUndefined();
  });

});

describe('Auto-connect off diagram additions', () => {
  const propsOf = (store: ReturnType<typeof createAppStore>, id: string) => {
    const project = store.getState().projects.find(p => p.id === id)!;
    return { project, plan: calculateProjectPlan(project, libraries), libraries, unitSystem: 'metric' as const };
  };

  it('clicking add with auto-connect off wires nothing for any kind and preserves existing edges', () => {
    const store = createAppStore();
    const id = store.getState().loadExampleProject();
    const current = () => store.getState().projects.find(p => p.id === id)!;
    expect(current().autoConnectDroppedRuns).not.toBe(true);
    const baseline = graph(current()).edges.map(e => e.id).sort();
    const runId = addDiagramHardware(store.getState(), propsOf(store, id), 'run');
    const psuId = addDiagramHardware(store.getState(), propsOf(store, id), 'psu');
    const distroId = addDiagramHardware(store.getState(), propsOf(store, id), 'distro');
    const ctrlId = addDiagramHardware(store.getState(), propsOf(store, id), 'controller');
    const mainsId = addDiagramHardware(store.getState(), propsOf(store, id), 'mains');
    const { nodes, edges } = graph(current());
    const added = [nodeId('run', runId), nodeId('psu', psuId), nodeId('distro', distroId), nodeId('controller', ctrlId), nodeId('mains', mainsId)];
    for (const addedNode of added) {
      expect(nodes.some(n => n.id === addedNode), `${addedNode} should exist`).toBe(true);
      const connected = edges.filter(e => e.source === addedNode || e.target === addedNode);
      expect(connected.map(e => e.id), `${addedNode} must have no edges`).toHaveLength(0);
    }
    // Every pre-existing edge is untouched.
    for (const edgeId of baseline) expect(edges.some(e => e.id === edgeId), `preserved ${edgeId}`).toBe(true);
    // Existing mains feeds did not rebalance onto the new main.
    expect(edges.filter(e => e.data.kind === 'ac' && e.source === nodeId('mains', mainsId))).toHaveLength(0);
    // The added hardware really is flagged disconnected, not just unrouted.
    expect(current().runs.find(r => r.id === runId)).toMatchObject({ powerDisconnected: true, dataDisconnected: true });
    expect(current().controllers.find(c => c.id === ctrlId)).toMatchObject({ powerDisconnected: true });
    expect(current().disconnectedMains).toContain(`instance:${psuId}`);
  });

  it('dragging a run with auto-connect off still ignores drop sources', () => {
    const store = createAppStore();
    const id = store.getState().loadExampleProject();
    const current = () => store.getState().projects.find(p => p.id === id)!;
    const psuId = current().psus[0].id;
    const ctrlId = current().controllers[0].id;
    const runId = addDiagramHardware(store.getState(), propsOf(store, id), 'run', { power: { kind: 'psu', id: psuId }, data: { kind: 'controller', id: ctrlId } });
    const addedNode = nodeId('run', runId);
    const { nodes, edges } = graph(current());
    expect(nodes.some(n => n.id === addedNode)).toBe(true);
    expect(edges.filter(e => e.source === addedNode || e.target === addedNode)).toHaveLength(0);
  });

  it('manual power and data connections still work on disconnected additions', () => {
    const store = createAppStore();
    const id = store.getState().loadExampleProject();
    const current = () => store.getState().projects.find(p => p.id === id)!;
    const lastRunId = current().runs[current().runs.length - 1].id;
    store.getState().updateRun(id, lastRunId, { ledProductId: 'led-ws2812b-5v-60-ip65-strip', voltageOverride: 5 });
    const runId = addDiagramHardware(store.getState(), propsOf(store, id), 'run');
    const { nodes } = graph(current());
    const target = nodeId('run', runId);
    const addedRun = current().runs.find(run => run.id === runId)!;
    const inheritedVoltage = addedRun.voltageOverride ?? libraries.leds.find(product => product.id === addedRun.ledProductId)?.voltage;
    const group = nodes.find(n => n.data.kind === 'group' && n.data.voltage === inheritedVoltage) ?? nodes.find(n => n.data.kind === 'group')!;
    expect(group).toBeDefined();
    const controller = nodes.find(n => n.data.kind === 'controller')!;
    const freePowerPin = Array.from({ length: 50 }, (_, i) => i + 1).find(pin => !group.data.usedOutputs?.includes(pin))!;
    const power = connectionAction(current(), nodes, { source: group.id, target, sourceHandle: `power:${freePowerPin}`, targetHandle: 'power' });
    expect(power).toBeDefined();
    power!(store.getState());
    const freeDataPort = Array.from({ length: 50 }, (_, i) => i + 1).find(pin => !controller.data.usedOutputs?.includes(pin))!;
    const data = connectionAction(current(), nodes, { source: controller.id, target, sourceHandle: `data:${freeDataPort}`, targetHandle: 'data' });
    expect(data).toBeDefined();
    data!(store.getState());
    const after = graph(current());
    expect(after.edges.some(e => e.target === target && e.data.kind === 'power')).toBe(true);
    expect(after.edges.some(e => e.target === target && e.data.kind === 'data')).toBe(true);
    // Paired negative follows the manual power connection automatically.
    expect(after.edges.some(e => e.target === target && e.data.kind === 'negative')).toBe(true);
  });

  it('disconnected additions still have no edges after a persistence round-trip', () => {
    const store = createAppStore();
    const id = store.getState().loadExampleProject();
    const runId = addDiagramHardware(store.getState(), propsOf(store, id), 'run');
    const psuId = addDiagramHardware(store.getState(), propsOf(store, id), 'psu');
    const ctrlId = addDiagramHardware(store.getState(), propsOf(store, id), 'controller');
    // Reload: parse the exported JSON exactly as a fresh session would.
    const saved = projectSchema.parse(JSON.parse(store.getState().exportProjectJson(id)!));
    const reloaded = editorGraph({ project: saved, plan: calculateProjectPlan(saved, libraries), libraries, unitSystem: 'metric' });
    for (const addedNode of [nodeId('run', runId), nodeId('psu', psuId), nodeId('controller', ctrlId)]) {
      expect(reloaded.edges.filter(e => e.source === addedNode || e.target === addedNode), `${addedNode} after reload`).toHaveLength(0);
    }
  });

  it('switching a manual controller to long range keeps its deliberate empty receiver list', () => {
    const store = createAppStore();
    const id = store.getState().loadExampleProject();
    const current = () => store.getState().projects.find(p => p.id === id)!;
    const ctrlId = addDiagramHardware(store.getState(), propsOf(store, id), 'controller');
    expect(current().controllers.find(c => c.id === ctrlId)?.receivers).toEqual([]);
    const longRange = libraries.controllers.find(c => c.longRange)!;
    expect(longRange).toBeDefined();
    const edgeCountBefore = graph(current()).edges.length;
    store.getState().updateProjectController(id, ctrlId, { controllerLibraryId: longRange.id });
    const ctrl = current().controllers.find(c => c.id === ctrlId)!;
    expect(ctrl.receivers).toEqual([]);
    const ctrlNode = nodeId('controller', ctrlId);
    const after = graph(current());
    expect(after.edges.filter(e => e.source === ctrlNode || e.target === ctrlNode)).toHaveLength(0);
    expect(after.edges.length).toBe(edgeCountBefore);
  });

  it('auto-connect on keeps automatic wiring for clicks and drops', () => {
    const store = createAppStore();
    const id = store.getState().loadExampleProject();
    const current = () => store.getState().projects.find(p => p.id === id)!;
    store.getState().updateProject(id, { autoConnectDroppedRuns: true });
    const templateRun = current().runs[current().runs.length - 1];
    const inheritedVoltage = templateRun.voltageOverride ?? libraries.leds.find(product => product.id === templateRun.ledProductId)?.voltage;
    const mismatchedPsu = libraries.powerSupplies.find(p => p.voltage !== inheritedVoltage)!;
    const compatiblePsu = libraries.powerSupplies.find(p => p.voltage === inheritedVoltage)!;
    expect(mismatchedPsu).toBeDefined();
    expect(compatiblePsu).toBeDefined();
    const mismatchedPsuId = store.getState().addProjectPsu(id, { psuProductId: mismatchedPsu.id, label: 'Wrong voltage' });
    const ctrlId = current().controllers[0].id;
    const mismatchedRunId = addDiagramHardware(store.getState(), propsOf(store, id), 'run', { power: { kind: 'psu', id: mismatchedPsuId }, data: { kind: 'controller', id: ctrlId } });
    const mismatchedRun = nodeId('run', mismatchedRunId);
    const afterMismatch = graph(current());
    expect(afterMismatch.edges.some(e => e.target === mismatchedRun && e.data.kind === 'power')).toBe(false);
    expect(afterMismatch.edges.some(e => e.target === mismatchedRun && e.data.kind === 'data')).toBe(true);
    expect(current().runs.find(run => run.id === mismatchedRunId)?.powerDisconnected).toBe(true);

    const psuId = store.getState().addProjectPsu(id, { psuProductId: compatiblePsu.id, label: 'Matching voltage' });
    const draggedId = addDiagramHardware(store.getState(), propsOf(store, id), 'run', { power: { kind: 'psu', id: psuId }, data: { kind: 'controller', id: ctrlId } });
    const dragged = nodeId('run', draggedId);
    const afterDrop = graph(current());
    expect(afterDrop.edges.some(e => e.target === dragged && e.data.kind === 'power')).toBe(true);
    expect(afterDrop.edges.some(e => e.target === dragged && e.data.kind === 'data')).toBe(true);
    // Clicked run with no sources uses automatic assignment.
    const clickedId = addDiagramHardware(store.getState(), propsOf(store, id), 'run');
    const clicked = nodeId('run', clickedId);
    const afterClick = graph(current());
    expect(afterClick.edges.some(e => e.target === clicked && e.data.kind === 'power')).toBe(true);
    // New mains are not pinned when automatic: feeds may rebalance, and new controllers wire up.
    // A new PSU only auto-connects to AC mains when auto mains is also enabled.
    const newPsuId = addDiagramHardware(store.getState(), propsOf(store, id), 'psu');
    expect(current().disconnectedMains ?? []).toContain(`instance:${newPsuId}`);
    expect(graph(current()).edges.some(e => e.target === nodeId('psu', newPsuId) && e.data.kind === 'ac')).toBe(false);
  });

  it('connects a newly added PSU to AC mains only when both auto mains and auto-connect on drop are on', () => {
    const store = createAppStore();
    const id = store.getState().loadExampleProject();
    const current = () => store.getState().projects.find(p => p.id === id)!;
    store.getState().updateProject(id, {
      autoConnectDroppedRuns: false,
      assumptions: { ...current().assumptions, autoMainsEnabled: true },
    });
    const offDropPsuId = addDiagramHardware(store.getState(), propsOf(store, id), 'psu');
    expect(current().disconnectedMains ?? []).toContain(`instance:${offDropPsuId}`);
    expect(graph(current()).edges.some(e => e.target === nodeId('psu', offDropPsuId) && e.data.kind === 'ac')).toBe(false);

    store.getState().updateProject(id, {
      autoConnectDroppedRuns: true,
      assumptions: { ...current().assumptions, autoMainsEnabled: true },
    });
    const onPsuId = addDiagramHardware(store.getState(), propsOf(store, id), 'psu');
    expect(current().disconnectedMains ?? []).not.toContain(`instance:${onPsuId}`);
    expect(graph(current()).edges.some(e => e.target === nodeId('psu', onPsuId) && e.data.kind === 'ac')).toBe(true);
  });
});
