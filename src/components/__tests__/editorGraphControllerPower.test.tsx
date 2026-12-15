import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import { createAppStore } from '../../store/useAppStore';
import type { Libraries, Project, Run } from '../../types/models';
import type { StorageRepository, UiPrefs } from '../../data/repository';
import { connectionAction, disconnectCable, editorGraph } from '../diagram/editorGraph';
import { WiringDiagramSvg } from '../diagram/WiringDiagramSvg';
import { returnKey } from '../diagram/dcReturns';

const libraries = createSeedLibraries();
const RUGGED = 'ctrl-advatek-pixlite-4-rugged';
const T8 = 'ctrl-advatek-pixlite-t8-s-mk3';

function controllerProject(expandedMode = true): Project {
  const led = libraries.leds.find((candidate) => candidate.voltage === 12)!;
  const runs: Run[] = [1, 2].map((index) => ({
    id: `run-${index}`,
    projectId: 'project-1',
    name: `Run ${index}`,
    ledProductId: led.id,
    inputMode: 'pixels',
    lengthMeters: 2,
    pixelCount: 80,
    brightnessCapPercent: 100,
    wattageMode: 'product_default',
    feedPosition: 'start',
    feedWireLengthMeters: 1,
    controllerInstanceId: 'ctrl-1',
    controllerPort: index,
    powerControllerId: 'ctrl-1',
    controllerPowerOutput: index,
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
      controllerLibraryId: RUGGED,
      label: 'Rugged',
      protocol: 'Art-Net',
      ipAddress: '',
      startUniverse: 0,
      expandedMode,
    }],
    psus: [],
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

describe('controller power in the wiring graph', () => {
  it('creates purpose-specific controller power sockets and paired positive/negative output wires', () => {
    const { nodes, edges } = graph(controllerProject());
    const controller = nodes.find((node) => node.id === 'controller:ctrl-1')!;
    expect(controller.data.controllerPowerCount).toBe(4);
    expect(controller.data.usedPowerOutputs).toEqual(expect.arrayContaining([1, 2]));
    const powerEdges = edges.filter((edge) => edge.source === 'controller:ctrl-1' && edge.data.kind === 'power');
    expect(powerEdges.map((edge) => [edge.sourceHandle, edge.target])).toEqual([
      ['power:1', 'run:run-1'],
      ['power:2', 'run:run-2'],
    ]);
    const dataEdges = edges.filter((edge) => edge.source === 'controller:ctrl-1' && edge.data.kind === 'data');
    expect(dataEdges.length).toBeGreaterThan(0);
    expect(dataEdges.every((edge) => edge.sourceHandle?.startsWith('data:'))).toBe(true);
    for (const positive of powerEdges) {
      const negative = edges.find((edge) => edge.data.kind === 'negative' && edge.target === positive.target && edge.source === positive.source);
      expect(negative, `paired negative for ${positive.target}`).toBeDefined();
      expect(negative?.data.output).toBe(positive.data.output);
    }
  });

  it('keeps exactly four physical power pins when expanded DATA mode changes', () => {
    for (const expanded of [false, true]) {
      const { nodes } = graph(controllerProject(expanded));
      const controller = nodes.find((node) => node.id === 'controller:ctrl-1')!;
      expect(controller.data.controllerPowerCount).toBe(4);
      expect(controller.data.outputCount).toBe(expanded ? 8 : 4);
    }
  });

  it('connects several runs deliberately to one valid fused output and clears other power sources', () => {
    const project = controllerProject();
    project.runs[0].powerControllerId = undefined;
    project.runs[0].controllerPowerOutput = undefined;
    project.runs[0].psuInstanceId = 'psu-1';
    project.psus = [{ id: 'psu-1', psuProductId: 'psu-lrs-350-12', label: 'PSU 1' }];
    project.runs[1].controllerPowerOutput = 3;
    const store = storeWith(project);
    const current = () => store.getState().projects[0];
    const action = connectionAction(current(), graph(current()).nodes, { source: 'controller:ctrl-1', target: 'run:run-1', sourceHandle: 'power:3', targetHandle: 'power' });
    expect(action).toBeDefined();
    action!(store.getState());
    const run = current().runs[0];
    expect(run.powerControllerId).toBe('ctrl-1');
    expect(run.controllerPowerOutput).toBe(3);
    expect(run.psuInstanceId).toBeUndefined();
    // sharing the fused output with run-2 is deliberate, not blocked as a duplicate occupancy
    const powerEdges = graph(current()).edges.filter((edge) => edge.source === 'controller:ctrl-1' && edge.sourceHandle === 'power:3' && edge.data.kind === 'power');
    expect(powerEdges.map((edge) => edge.target).sort()).toEqual(['run:run-1', 'run:run-2']);
  });

  it('blocks power outputs on transmitter-only/data-only controllers and pins beyond the physical count', () => {
    const transmitterProject = controllerProject();
    transmitterProject.controllers[0].controllerLibraryId = T8;
    transmitterProject.controllers[0].receivers = [];
    const { nodes } = graph(transmitterProject);
    expect(nodes.find((node) => node.id === 'controller:ctrl-1')?.data.controllerPowerCount).toBeUndefined();
    expect(connectionAction(transmitterProject, nodes, { source: 'controller:ctrl-1', target: 'run:run-1', sourceHandle: 'power:1', targetHandle: 'power' })).toBeUndefined();

    const rugged = controllerProject();
    expect(connectionAction(rugged, graph(rugged).nodes, { source: 'controller:ctrl-1', target: 'run:run-1', sourceHandle: 'power:5', targetHandle: 'power' })).toBeUndefined();
  });

  it('disconnecting controller power preserves the independent DATA connection', () => {
    const project = controllerProject();
    const store = storeWith(project);
    const current = () => store.getState().projects[0];
    const { nodes, edges } = graph(current());
    const runNode = nodes.find((node) => node.id === 'run:run-1')!;
    const powerCable = edges.find((edge) => edge.target === 'run:run-1' && edge.data.kind === 'power')!;
    disconnectCable(store.getState(), current(), runNode.data, powerCable.data);
    const run = current().runs[0];
    expect(run.powerControllerId).toBeUndefined();
    expect(run.controllerPowerOutput).toBeUndefined();
    expect(run.powerDisconnected).toBe(true);
    expect(run.controllerInstanceId).toBe('ctrl-1');
    expect(run.controllerPort).toBe(1);
  });

  it('disconnects a disappearing expanded data output while preserving physical power', () => {
    const project = controllerProject();
    project.runs[0].controllerPort = 8;
    const store = storeWith(project);
    store.getState().updateProjectController(project.id, 'ctrl-1', { expandedMode: undefined });
    const current = store.getState().projects[0];
    expect(current.runs[0]).toMatchObject({ dataDisconnected: true, powerControllerId: 'ctrl-1', controllerPowerOutput: 1 });
    expect(current.runs[0].controllerInstanceId).toBeUndefined();
    expect(current.runs[0].controllerPort).toBeUndefined();
    expect(graph(current).edges.some((edge) => edge.target === 'run:run-1' && edge.data.kind === 'data')).toBe(false);
  });

  it('keeps AC plug-and-play controllers on mains and rejects obsolete DC supply wiring', () => {
    const project = controllerProject();
    project.controllers[0].controllerLibraryId = 'ctrl-sheet-advatek-pixlite-16-plug-and-play-mk2';
    project.controllers[0].internalSupplyVoltage = 12;
    project.psus = [{ id: 'psu-1', psuProductId: 'psu-lrs-350-12', label: 'PSU 1' }];
    const { nodes, edges } = graph(project);
    const controller = nodes.find((node) => node.id === 'controller:ctrl-1')!;
    expect(controller.data.mainsKey).toBe('controller:ctrl-1');
    expect(edges.some((edge) => edge.data.kind === 'ac' && edge.target === 'controller:ctrl-1')).toBe(true);
    expect(connectionAction(project, nodes, { source: 'psu:psu-1', target: 'controller:ctrl-1', sourceHandle: 'power:1', targetHandle: 'power' })).toBeUndefined();
  });

  it('disconnects a controller-powered run when a model change removes its physical output', () => {
    const project = controllerProject(false);
    project.runs[0].controllerPowerOutput = 4;
    const store = storeWith(project);
    store.getState().updateProjectController(project.id, 'ctrl-1', { controllerLibraryId: 'ctrl-advatek-pixlite-e4-s-mk3' });
    const run = store.getState().projects[0].runs[0];
    expect(run.powerControllerId).toBeUndefined();
    expect(run.controllerPowerOutput).toBeUndefined();
    expect(run.powerDisconnected).toBe(true);
    expect(run.controllerInstanceId).toBe('ctrl-1');
  });

  it('exports a controller power-output route marker in the static SVG', () => {
    const project = controllerProject();
    const plan = calculateProjectPlan(project, libraries);
    const markup = renderToStaticMarkup(<WiringDiagramSvg project={project} plan={plan} libraries={libraries} unitSystem="metric" />);
    expect(markup).toContain('data-controller-power-output="ctrl-1:1"');
    expect(markup).toContain('data-controller-power-output="ctrl-1:2"');
    expect(markup).toContain('Rugged PWR 1');
    expect(markup).toContain('PWR1');
    const start = markup.indexOf('data-controller-power-output="ctrl-1:1"');
    const end = markup.indexOf('data-controller-power-output="ctrl-1:2"', start);
    const paths = Array.from(markup.slice(start, end).matchAll(/<path d="([^"]+)"/g), (match) => match[1]);
    expect(paths).toHaveLength(2);
    const [positive, negative] = paths.map((path) => path.split(' ').slice(-2).map(Number));
    expect(positive[0]).toBe(negative[0]); // Both power wires reach the left edge of the run.
    expect(positive[1]).toBeLessThan(negative[1]);
  });

  it('suppresses the paired controller-output negative and marks an open custom DC return', () => {
    const project = controllerProject();
    project.dcReturns = { [returnKey('run:run-1')]: null };
    const plan = calculateProjectPlan(project, libraries);
    const markup = renderToStaticMarkup(<WiringDiagramSvg project={project} plan={plan} libraries={libraries} unitSystem="metric" />);
    expect(markup).toContain('data-open-return="true"');
    const start = markup.indexOf('data-controller-power-output="ctrl-1:1"');
    const end = markup.indexOf('data-controller-power-output="ctrl-1:2"', start);
    expect((markup.slice(start, end).match(/<path/g) ?? []).length).toBe(1);
  });
});
