import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { memoryRepository } from '../../data/repository';
import { calculateProjectPlan } from '../../engine';
import { testLibraries, testProject, testRun } from '../../engine/__tests__/helpers';
import { barDefaults, negativeBar, positiveBar } from '../../engine/busBar';
import { createAppStore } from '../../store/useAppStore';
import { projectSchema } from '../../types/schemas';
import { cableChoices } from '../diagram/cableChoices';
import { connectionAction, disconnectCable, editorGraph } from '../diagram/editorGraph';
import { WiringDiagramSvg } from '../diagram/WiringDiagramSvg';
import { buildCableSchedule } from '../power/buildCableSchedule';

function setup() {
  const libraries = testLibraries();
  const project = testProject({
    controllers: [],
    psus: [{ id: 's', label: 'Supply', psuProductId: libraries.powerSupplies[0].id }],
    distros: [
      { id: 'p', label: 'Plus', distroLibraryId: positiveBar, psuInstanceId: 's', busBar: { ...barDefaults, terminals: 5 } },
      { id: 'n', label: 'Minus', distroLibraryId: negativeBar, busBar: { ...barDefaults, terminals: 3 } },
    ],
    runs: [testRun({ id: 'r', lengthMeters: 1, distroInstanceId: 'p', injectionModeOverride: 'manual', manualInjectionPositionsMeters: [] })],
  });
  const store = createAppStore(memoryRepository({ projects: [project], libraries }));
  const current = () => store.getState().projects[0];
  const props = () => ({ project: current(), libraries, plan: calculateProjectPlan(current(), libraries), unitSystem: 'metric' as const });
  const graph = () => editorGraph(props());
  const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) => {
    const action = connectionAction(current(), graph().nodes, { source, sourceHandle, target, targetHandle });
    action?.(store.getState());
    return !!action;
  };
  return { props, graph, wire, current, store };
}

describe('single-polarity bus bars', () => {
  it('routes a board return to the selected negative terminal in either drag direction', () => {
    const { wire, store, current, graph, props } = setup();
    const project = current();
    const key = JSON.stringify(['distro:p', null]);
    store.getState().updateProjectDistro(project.id, 'p', { distroLibraryId: 'distro-1', busBar: undefined });
    expect(wire('psu:s', 'gnd', 'distro:n', 'gnd')).toBe(true);
    const { nodes, edges } = graph();
    const choices = cableChoices(current(), nodes, edges, props().plan.powerPlan.mains.feeds,
      { node: nodes.find(n => n.id === 'distro:p')!, outputs: ['gnd', 'power:1'], inputs: ['power'] },
      { node: nodes.find(n => n.id === 'distro:n')!, outputs: ['gnd:1', 'gnd:2'], inputs: ['gnd'] });
    expect(choices.map(c => [c.sourceHandle, c.targetHandle])).toEqual([['gnd:1', 'gnd'], ['gnd:2', 'gnd']]);
    store.getState().updateProject(project.id, { dcReturns: { [key]: null } });
    expect(wire('distro:p', 'gnd', 'distro:n', 'gnd:2')).toBe(true);
    expect(current().dcReturns?.[key]).toBeUndefined();
    const returns = graph().edges.filter(e => e.target === 'distro:p' && e.data.kind === 'negative');
    expect(returns).toHaveLength(1);
    expect(returns[0]).toMatchObject({ source: 'distro:n', sourceHandle: 'gnd:2', targetHandle: 'gnd' });
    expect(props().plan.powerPlan.psuInstancePlans[0].totalWatts).toBeCloseTo(18);
    expect(buildCableSchedule(props()).find(row => row.from === 'Minus')?.amps).toBeCloseTo(3.6);
    expect(renderToStaticMarkup(<WiringDiagramSvg {...props()} />)).toContain('data-board-return="p"');
    disconnectCable(store.getState(), current(), nodes.find(n => n.id === 'distro:p')!.data, returns[0].data);
    expect(wire('distro:n', 'gnd:1', 'distro:p', 'gnd')).toBe(true);
    expect(current().distros[1].busBar?.returns).toEqual({ 1: key });
  });

  it('retains the actual distribution board as the upstream negative, not its PSU', () => {
    const { wire, current, store, graph, props } = setup();
    expect(wire('distro:p', 'gnd', 'distro:n', 'gnd')).toBe(false);
    store.getState().updateProjectDistro(current().id, 'p', { distroLibraryId: 'distro-1', busBar: undefined });
    expect(wire('distro:p', 'gnd', 'distro:n', 'gnd')).toBe(true);
    expect(wire('distro:n', 'gnd:1', 'run:r', 'gnd-in')).toBe(true);
    expect(wire('psu:s', 'gnd', 'distro:n', 'gnd')).toBe(false);
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(current())));
    expect(saved.distros[1].busBar?.returnSource).toBe('distro:p');
    expect(graph().edges.find(e => e.target === 'distro:n')).toMatchObject({
      source: 'distro:p', sourceHandle: 'gnd', targetHandle: 'gnd', data: { kind: 'negative' },
    });
    expect(props().plan.powerPlan.distroPlans[1]).toMatchObject({ voltage: 5, totalAmps: 3.6 });
    expect(renderToStaticMarkup(<WiringDiagramSvg {...props()} />)).toContain('data-board-return="n"');
    store.getState().deleteProjectDistro(current().id, 'p');
    expect(current().distros[0].busBar?.returnSource).toBeUndefined();
    expect(current().distros[0].busBar?.returns).toBeUndefined();
  });

  it('accepts a dedicated power supply and only offers boards using that supply', () => {
    const { wire, current, store, graph, props } = setup();
    store.getState().updateProjectDistro(current().id, 'p', {
      distroLibraryId: 'distro-1', busBar: undefined, psuProductId: props().libraries.powerSupplies[0].id,
    });
    expect(wire('psu:s', 'gnd', 'distro:n', 'gnd')).toBe(true);
    expect(wire('distro:n', 'gnd:1', 'distro:p', 'gnd')).toBe(false);
    expect(wire('dedicated:p', 'gnd', 'distro:n', 'gnd')).toBe(true);
    expect(wire('distro:n', 'gnd:1', 'distro:p', 'gnd')).toBe(true);
    expect(graph().edges.find(e => e.target === 'distro:n')?.source).toBe('dedicated:p');
  });

  it('keeps an automatic supply connected to its own strip through the bar', () => {
    const { wire, current, store, graph, props } = setup();
    const project = current();
    store.getState().updateProject(project.id, {
      runs: [{ ...project.runs[0], distroInstanceId: undefined }],
      assumptions: { ...project.assumptions, autoPsuEnabled: true, autoDistroEnabled: false },
    });
    const source = graph().edges.find(e => e.target === 'run:r' && e.data.kind === 'power')!.source;
    expect(source).toMatch(/^group:/);
    expect(wire(source, 'gnd', 'distro:n', 'gnd')).toBe(true);
    expect(wire('distro:n', 'gnd:2', 'run:r', 'gnd-in')).toBe(true);
    expect(graph().edges.find(e => e.target === 'distro:n')?.source).toBe(source);
    expect(renderToStaticMarkup(<WiringDiagramSvg {...props()} />)).toContain('data-psu-dc-to="n"');
  });

  it('routes returns through numbered negative terminals without duplicating the positive load', () => {
    const { props, graph, wire, current, store } = setup();
    expect(graph().edges.some(e => e.data.kind === 'negative' && (e.source === 'distro:p' || e.target === 'distro:p'))).toBe(false);
    expect(wire('psu:s', 'power:2', 'distro:n', 'power')).toBe(false);
    expect(wire('psu:s', 'gnd', 'distro:n', 'gnd')).toBe(true);
    expect(wire('distro:n', 'gnd:3', 'run:r', 'gnd-in')).toBe(false);
    expect(wire('distro:n', 'gnd:2', 'run:r', 'gnd-in')).toBe(true);
    expect(wire('distro:n', 'gnd:1', 'run:r', 'gnd-in')).toBe(false);
    const { powerPlan, bom } = props().plan;
    expect(powerPlan.psuInstancePlans[0].totalWatts).toBeCloseTo(18);
    expect(powerPlan.distroPlans.map(d => d.product?.outputCount)).toEqual([4, 2]);
    expect(powerPlan.distroPlans[1].totalAmps).toBeCloseTo(3.6);
    expect(bom.lines.filter(l => l.id.startsWith('bus:'))).toHaveLength(2);
    expect(projectSchema.parse(JSON.parse(JSON.stringify(current()))).distros).toEqual(current().distros);
    expect(buildCableSchedule(props()).find(row => row.from === 'Minus')?.amps).toBeCloseTo(3.6);
    const svg = renderToStaticMarkup(<WiringDiagramSvg {...props()} />);
    expect(svg).toContain('+ UNFUSED');
    expect(svg).toContain('- UNFUSED');
    const edge = graph().edges.find(e => e.source === 'distro:n')!;
    expect(edge.sourceHandle).toBe('gnd:2');
    disconnectCable(store.getState(), current(), graph().nodes.find(n => n.id === 'run:r')!.data, edge.data);
    expect(graph().edges.some(e => e.source === 'psu:s' && e.target === 'run:r' && e.data.kind === 'negative')).toBe(true);
  });

  it('checks independent watt and branch limits and flags missing external fuses', () => {
    const { store, current, props } = setup();
    store.getState().updateProjectDistro(current().id, 'p', { busBar: { ...barDefaults, ratedWatts: 10, terminalAmps: 2 } });
    expect(props().plan.validationIssues.map(i => i.code)).toEqual(expect.arrayContaining([
      'unfused-bus', 'distro-input-overload', 'distro-output-overload', 'negative-bus-source',
    ]));
  });
});
