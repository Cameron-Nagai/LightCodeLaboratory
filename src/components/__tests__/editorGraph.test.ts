import { describe, expect, it } from 'vitest';
import { createExampleProject } from '../../data/exampleProject';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { createAppStore } from '../../store/useAppStore';
import type { Project } from '../../types/models';
import { projectSchema } from '../../types/schemas';
import { connectionAction, editorGraph, nodeId } from '../diagram/editorGraph';

const libraries = createSeedLibraries();
function graph(project: Project) {
  return editorGraph({ project, plan: calculateProjectPlan(project, libraries), libraries, unitSystem: 'metric' });
}

describe('Wiring editor', () => {
  it('moves a distro run to a direct feed in the real project without duplicating its load', () => {
    const store = createAppStore();
    const id = store.getState().loadExampleProject();
    const current = () => store.getState().projects.find(p => p.id === id)!;
    const project = current();
    const before = calculateProjectPlan(project, libraries).powerPlan;
    const run = project.runs[0];
    const target = nodeId('run', run.id);
    const source = nodeId('psu', project.psus[0].id);
    const connect = connectionAction(project, graph(project).nodes, { source, target, sourceHandle: 'power', targetHandle: 'power' });
    expect(connect).toBeDefined();
    connect!(store.getState());
    expect(current().runs[0].distroInstanceId).toBeUndefined();
    const after = calculateProjectPlan(current(), libraries).powerPlan;
    expect(after.psuInstancePlans[0].directRunIds).toEqual([run.id]);
    expect(after.psuInstancePlans[0].totalWatts).toBeCloseTo(before.psuInstancePlans[0].totalWatts);
    expect(after.distroPlans[0].runIds).not.toContain(run.id);
    expect(graph(current()).edges.filter(e => e.target === target && e.targetHandle === 'power').map(e => e.source)).toEqual([source]);
  });

  it('rejects incompatible sockets and preserves an existing port when pinning a data wire', () => {
    const project = createExampleProject();
    const { nodes } = graph(project);
    const run = project.runs[1];
    const wire = { source: nodeId('controller', project.controllers[0].id), target: nodeId('run', run.id), sourceHandle: 'data', targetHandle: 'data' };
    expect(connectionAction(project, nodes, { ...wire, targetHandle: 'power' })).toBeUndefined();
    const store = createAppStore();
    store.getState().createProject(project);
    connectionAction(project, nodes, wire)!(store.getState());
    const updated = store.getState().projects.find(p => p.id === project.id)!;
    expect(updated.runs[1].controllerPort).toBe(2);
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
