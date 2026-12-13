import { describe, expect, it } from 'vitest';
import { createExampleProject } from '../../data/exampleProject';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { createAppStore } from '../../store/useAppStore';
import type { Project } from '../../types/models';
import { projectSchema } from '../../types/schemas';
import { connectionAction, disconnectCable, droppedRunSettings, editorGraph, nodeId, recordDrop } from '../diagram/editorGraph';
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
    expect(graph(current()).edges.filter(e => e.target === target && e.targetHandle === 'power').map(e => e.source)).toEqual([source]);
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
    store.getState().loadExampleProject();
    const project = store.getState().projects[0];
    const { nodes, edges } = graph(project);
    const source = nodeId('distro', project.distros[0].id);
    const feeds = edges.filter(e => e.source === source);
    expect(feeds.length).toBeGreaterThan(project.runs.length);
    expect(new Set(feeds.map(e => e.sourceHandle)).size).toBe(feeds.length);
    expect(edges.every(e => String(e.label).endsWith(' AWG'))).toBe(true);
    const target = nodeId('run', project.runs[0].id);
    const wire = { source, target, sourceHandle: 'power:12', targetHandle: 'power' };
    expect(connectionAction(project, nodes, { ...wire, sourceHandle: 'power:1' })).toBeUndefined();
    connectionAction(project, nodes, wire)!(store.getState());
    const current = store.getState().projects[0];
    expect(graph(current).edges.find(e => e.target === target && e.targetHandle === 'power')?.sourceHandle).toBe('power:12');
    const injection = graph(current).edges.find(e => e.data.injectionPixel !== undefined)!;
    disconnectCable(store.getState(), current, nodes.find(n => n.id === injection.target)!.data, injection.data);
    const after = graph(store.getState().projects[0]).edges.filter(e => e.source === source);
    expect(after).toHaveLength(feeds.length - 1);
    expect(after.some(e => e.id === injection.id)).toBe(false);
    expect(after.some(e => e.sourceHandle === 'power:12')).toBe(true);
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
    expect(connectionAction(current(), localGraph(current()).nodes, wire('run-a', 'run-c', 'power'))).toBeUndefined();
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
    const powerTo = (runId: string) => edges.filter((edge) => edge.target === nodeId('run', runId) && edge.targetHandle === 'power');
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
    const restored = localGraph(current()).edges.filter((edge) => edge.target === nodeId('run', 'run-b') && edge.targetHandle === 'power');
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


  it('reassigns used automatic supply outputs to a run, controller and distro while keeping prior consumers fed', () => {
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
    expect(handleFor('run', 'run-a')).toBe('power:4');
    expect(new Set(wired.map((edge) => edge.sourceHandle)).size).toBe(wired.length);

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

});
