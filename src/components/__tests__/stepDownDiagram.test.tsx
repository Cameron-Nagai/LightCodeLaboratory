import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { calculateProjectPlan } from '../../engine';
import { ledProduct, psuProduct, testLibraries, testProject, testRun } from '../../engine/__tests__/helpers';
import { memoryRepository } from '../../data/repository';
import { createAppStore } from '../../store/useAppStore';
import type { Project } from '../../types/models';
import { projectSchema } from '../../types/schemas';
import { connectionAction, editorGraph, nodeId } from '../diagram/editorGraph';
import { addDiagramHardware } from '../diagram/addHardware';
import { WiringDiagramSvg } from '../diagram/WiringDiagramSvg';

const led12 = ledProduct({ voltage: 12 });
const psu24 = psuProduct({ id: 'psu-24', voltage: 24, wattage: 240 });
const psu12 = psuProduct({ id: 'psu-12', voltage: 12, wattage: 240 });
const psu5 = psuProduct({ id: 'psu-5', voltage: 5, wattage: 240 });
const libraries = testLibraries({ leds: [led12], powerSupplies: [psu24, psu12, psu5], controllers: [] });

function projectWithHardware(overrides: Partial<Project> = {}): Project {
  return testProject({
    controllers: [],
    psus: [
      { id: 'psu-good', psuProductId: psu24.id, label: '24 V PSU', outputCount: 2 },
      { id: 'psu-wrong', psuProductId: psu12.id, label: '12 V PSU', outputCount: 2 },
      { id: 'psu-five', psuProductId: psu5.id, label: '5 V PSU', outputCount: 2 },
    ],
    runs: [
      testRun({ id: 'run-12', name: '12 V Run', inputMode: 'pixels', pixelCount: 100 }),
      testRun({ id: 'run-24', name: '24 V Run', inputMode: 'pixels', pixelCount: 100, voltageOverride: 24 }),
    ],
    ...overrides,
  });
}

function setup(project = projectWithHardware()) {
  const store = createAppStore(memoryRepository({ projects: [project], libraries }));
  const current = () => store.getState().projects.find(candidate => candidate.id === project.id)!;
  const props = (candidate = current()) => ({ project: candidate, plan: calculateProjectPlan(candidate, libraries), libraries, unitSystem: 'metric' as const });
  return { store, current, props };
}

describe('step-down diagram hardware', () => {
  it('adds a converter, connects only valid input/output pairs, and renders paired positive and negative edges', () => {
    const { store, current, props } = setup();
    const stepDownId = addDiagramHardware(store.getState(), props(), 'stepDown');
    expect(stepDownId).toBeTruthy();
    expect(current().stepDowns?.[0]).toMatchObject({ label: 'Step Down 1', ratedOutputWatts: 120, efficiencyPercent: 90 });

    let project = current();
    let graph = editorGraph(props(project));
    const stepDown = nodeId('stepDown', stepDownId);
    expect(graph.nodes.find(node => node.id === stepDown)?.data).toMatchObject({ kind: 'stepDown', voltage: 12, outputCount: 1 });
    expect(connectionAction(project, graph.nodes, { source: nodeId('psu', 'psu-wrong'), target: stepDown, sourceHandle: 'power:1', targetHandle: 'power' })).toBeUndefined();
    expect(connectionAction(project, graph.nodes, { source: nodeId('psu', 'psu-five'), target: stepDown, sourceHandle: 'power:1', targetHandle: 'power' })).toBeUndefined();
    expect(connectionAction(project, graph.nodes, { source: stepDown, target: nodeId('run', 'run-24'), sourceHandle: 'power:1', targetHandle: 'power' })).toBeUndefined();

    const connectInput = connectionAction(project, graph.nodes, { source: nodeId('psu', 'psu-good'), target: stepDown, sourceHandle: 'power:1', targetHandle: 'power' });
    expect(connectInput).toBeTypeOf('function');
    connectInput!(store.getState());
    expect(current().stepDowns?.[0]).toMatchObject({ psuInstanceId: 'psu-good', psuOutput: 1 });

    project = current();
    graph = editorGraph(props(project));
    const inputPositive = graph.edges.find(edge => edge.source === nodeId('psu', 'psu-good') && edge.target === stepDown && edge.data.kind === 'power');
    const inputNegative = graph.edges.find(edge => edge.source === nodeId('psu', 'psu-good') && edge.target === stepDown && edge.data.kind === 'negative');
    expect(inputPositive).toMatchObject({ sourceHandle: 'power:1', targetHandle: 'power' });
    expect(inputNegative).toMatchObject({ sourceHandle: 'gnd', targetHandle: 'dc-in-negative' });
    expect(inputNegative?.data.pairedStepDown).toBe(true);

    const connectOutput = connectionAction(project, graph.nodes, { source: stepDown, target: nodeId('run', 'run-12'), sourceHandle: 'power:1', targetHandle: 'power' });
    expect(connectOutput).toBeTypeOf('function');
    connectOutput!(store.getState());
    expect(current().runs.find(run => run.id === 'run-12')?.powerStepDownId).toBe(stepDownId);

    project = current();
    graph = editorGraph(props(project));
    const outputPositive = graph.edges.find(edge => edge.source === stepDown && edge.target === nodeId('run', 'run-12') && edge.data.kind === 'power');
    const outputNegative = graph.edges.find(edge => edge.source === stepDown && edge.target === nodeId('run', 'run-12') && edge.data.kind === 'negative');
    expect(outputPositive).toMatchObject({ sourceHandle: 'power:1', targetHandle: 'power' });
    expect(outputNegative).toMatchObject({ sourceHandle: 'gnd', targetHandle: 'gnd-in' });
    expect(outputNegative?.data.pairedStepDown).toBe(true);
    expect(graph.nodes.find(node => node.id === stepDown)?.data.usedOutputs).toEqual([1]);
    expect(graph.edges.some(edge => edge.source === nodeId('psu', 'psu-good') && edge.target === nodeId('run', 'run-12'))).toBe(false);
  });

  it('renders static schematic converter card and paired input/output wiring', () => {
    const project = projectWithHardware({
      stepDowns: [{ id: 'sd-1', label: 'Step Down 1', ratedOutputWatts: 120, efficiencyPercent: 90, psuInstanceId: 'psu-good', psuOutput: 1 }],
      runs: [testRun({ id: 'run-12', inputMode: 'pixels', pixelCount: 100, powerStepDownId: 'sd-1' })],
    });
    const plan = calculateProjectPlan(project, libraries);
    const markup = renderToStaticMarkup(<WiringDiagramSvg project={project} plan={plan} libraries={libraries} unitSystem="metric" />);
    expect(markup).toContain('data-step-down-card="sd-1"');
    expect(markup).toContain('data-step-down-input="sd-1"');
    expect(markup).toContain('data-step-down-output="run-12"');
    expect(markup).toContain('24 V IN → 12 V OUT');
  });

  it('clears converter source when its PSU is deleted and disconnects runs when the converter is deleted', () => {
    const initial = projectWithHardware({
      stepDowns: [{ id: 'sd-1', label: 'Step Down 1', ratedOutputWatts: 120, efficiencyPercent: 90, psuInstanceId: 'psu-good', psuOutput: 1 }],
      runs: [testRun({ id: 'run-12', inputMode: 'pixels', pixelCount: 100, powerStepDownId: 'sd-1' })],
    });
    const { store, current } = setup(initial);
    store.getState().deleteProjectPsu(initial.id, 'psu-good');
    expect(current().stepDowns?.[0]).toMatchObject({ psuInstanceId: undefined, psuOutput: undefined });
    expect(current().runs[0].powerStepDownId).toBe('sd-1');

    store.getState().deleteProjectStepDown(initial.id, 'sd-1');
    expect(current().stepDowns).toEqual([]);
    expect(current().runs[0]).toMatchObject({ powerStepDownId: undefined, powerDisconnected: true });
  });

  it('schema round-trips converter fields while older projects without them still parse', () => {
    const project = projectWithHardware({
      stepDowns: [{ id: 'sd-1', label: 'Step Down 1', ratedOutputWatts: 120, efficiencyPercent: 90, psuInstanceId: 'psu-good', psuOutput: 1 }],
      runs: [testRun({ id: 'run-12', powerStepDownId: 'sd-1' })],
    });
    const parsed = projectSchema.parse(JSON.parse(JSON.stringify(project)));
    expect(parsed.stepDowns?.[0]).toMatchObject({ id: 'sd-1', ratedOutputWatts: 120, efficiencyPercent: 90, psuInstanceId: 'psu-good' });
    expect(parsed.runs[0].powerStepDownId).toBe('sd-1');
    const legacy = JSON.parse(JSON.stringify(project));
    delete legacy.stepDowns;
    delete legacy.runs[0].powerStepDownId;
    expect(projectSchema.parse(legacy).stepDowns).toBeUndefined();
  });
});
