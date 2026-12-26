import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { memoryRepository } from '../../data/repository';
import { calculateProjectPlan } from '../../engine';
import { testLibraries, testProject, testRun } from '../../engine/__tests__/helpers';
import { barDefaults, negativeBar, positiveBar } from '../../engine/busBar';
import { createAppStore } from '../../store/useAppStore';
import { projectSchema } from '../../types/schemas';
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
