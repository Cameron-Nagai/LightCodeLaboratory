import { describe, expect, it } from 'vitest';
import { createExampleProject } from '../../data/exampleProject';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { createAppStore } from '../../store/useAppStore';
import type { Project } from '../../types/models';
import { projectSchema } from '../../types/schemas';
import { connectionAction, disconnectCable, editorGraph, nodeId } from '../diagram/editorGraph';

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
    expect(plan.powerPlan.psuGroups).toHaveLength(0);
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
});
