import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { memoryRepository } from '../../data/repository';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { testLibraries, testProject, testRun } from '../../engine/__tests__/helpers';
import { barDefaults, negativeBar, positiveBar } from '../../engine/busBar';
import { createAppStore } from '../../store/useAppStore';
import { projectSchema } from '../../types/schemas';
import { cableChoices } from '../diagram/cableChoices';
import { connectionAction, disconnectCable, editorGraph } from '../diagram/editorGraph';
import { cableGrabAtSocket, connectionForCableSocketGrab, reconnectCable } from '../diagram/reconnectCable';
import { WiringDiagramSvg } from '../diagram/WiringDiagramSvg';
import { buildCableSchedule } from '../power/buildCableSchedule';

function setup(libraries = testLibraries()) {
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
  it('connects unpowered Distro 4 to spare bar terminals without disturbing the controller on -8', () => {
    const libraries = testLibraries();
    libraries.controllers[0].pixelPower = { outputs: 4 };
    const { wire, store, current, props, graph } = setup(libraries);
    store.getState().updateProject(current().id, {
      controllers: [{ ...testProject().controllers[0], id: 'c', powerDisconnected: true }],
      distros: [current().distros[0], { ...current().distros[1], busBar: { ...barDefaults, returnPsuId: 's' } },
        { id: 'd', label: 'Distro 4', distroLibraryId: 'distro-1' }],
    });
    expect(wire('controller:c', 'gnd:1', 'distro:n', 'gnd:8')).toBe(true);
    const before = current();
    const { nodes, edges } = graph();
    const board = nodes.find(n => n.id === 'distro:d')!;
    const bar = nodes.find(n => n.id === 'distro:n')!;
    const choices = cableChoices(current(), nodes, edges, props().plan.powerPlan.mains.feeds,
      { node: board, outputs: ['power:1', 'gnd:1', 'gnd'], inputs: ['power'] },
      { node: bar, outputs: ['gnd:7', 'gnd:8'], inputs: ['gnd'] });
    expect(choices.filter(c => c.type === 'Ground only').map(c => [c.sourceHandle, c.targetHandle]))
      .toEqual([['gnd:7', 'gnd'], ['gnd:7', 'gnd:1']]);
    expect(wire(board.id, 'gnd:1', bar.id, 'gnd:8')).toBe(false);
    expect(wire(board.id, 'gnd:1', bar.id, 'gnd:7')).toBe(true);
    expect(wire(bar.id, 'gnd:6', board.id, 'gnd')).toBe(true);
    expect(wire(bar.id, 'gnd:7', board.id, 'gnd:1')).toBe(false);
    expect(wire(bar.id, 'gnd:5', board.id, 'gnd:1')).toBe(false);
    expect(wire(bar.id, 'gnd:5', board.id, 'gnd:999')).toBe(false);
    expect(wire(bar.id, 'gnd:5', 'distro:p', 'gnd:1')).toBe(false);
    expect(current().distros).toEqual(before.distros);
    expect(current().dcReturns).toEqual(before.dcReturns);
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(current())));
    const plan = calculateProjectPlan(saved, libraries);
    const savedProps = { ...props(), plan, project: saved };
    expect(plan.powerPlan.distroPlans[1]).toMatchObject({ totalAmps: 0, outputCountRequired: 3 });
    expect(plan.validationIssues.some(i => i.code === 'invalid-bus-return')).toBe(false);
    expect(buildCableSchedule(savedProps).filter(row => row.edge.data.groundLink).map(row => row.detail))
      .toEqual(['GND 7 to GND 1', 'GND 6 to GND']);
    expect(renderToStaticMarkup(<WiringDiagramSvg {...savedProps} />)).toContain('Minus GND 7 - Distro 4 GND 1');
    const wired = editorGraph(savedProps);
    const edge = wired.edges.find(e => e.data.groundLink && e.sourceHandle === 'gnd:7')!;
    const moved = reconnectCable({ ...savedProps, ...wired, edgeId: edge.id,
      connection: { source: bar.id, sourceHandle: 'gnd:4', target: board.id, targetHandle: 'gnd:1' } });
    expect(moved?.patch.groundLinks).toContainEqual(expect.objectContaining({ sourceHandle: 'gnd:4', targetHandle: 'gnd:1' }));
    disconnectCable(store.getState(), current(), board.data, edge.data);
    expect(wire(bar.id, 'gnd:7', board.id, 'gnd:1')).toBe(true);
    store.getState().deleteProjectDistro(current().id, 'd');
    expect(current().groundLinks).toBeUndefined();
    expect(graph().edges.some(e => e.data.controllerGroundPort === 1)).toBe(true);
  });

  it('connects only the physical PixLite output ground, independently of power and data', () => {
    const libraries = createSeedLibraries();
    const { wire, current, store, props, graph } = setup(libraries);
    const controller = { ...testProject().controllers[0], id: 'c', label: 'PixLite', expandedMode: true,
      controllerLibraryId: 'ctrl-advatek-pixlite-16-mkii', powerPsuInstanceId: 's' };
    store.getState().updateProject(current().id, { controllers: [controller], runs: [] });
    const before = props().plan.powerPlan.psuInstancePlans[0].totalWatts;
    const { nodes, edges } = graph();
    const device = nodes.find(n => n.id === 'controller:c')!;
    const bar = nodes.find(n => n.id === 'distro:n')!;
    expect(device.data).toMatchObject({ outputCount: 32, pixelGroundPortCount: 16 });
    const choices = cableChoices(current(), nodes, edges, props().plan.powerPlan.mains.feeds,
      { node: device, outputs: ['power:16', 'gnd:16', 'data:16'], inputs: ['gnd', 'power'] },
      { node: bar, outputs: ['gnd:1', 'gnd:2'], inputs: ['gnd'] });
    expect(choices.map(c => [c.type, c.input, c.output])).toEqual([
      ['Ground only', 'GND 16', 'Negative 1'], ['Ground only', 'GND 16', 'Negative 2'],
    ]);
    expect(wire(device.id, 'power:16', bar.id, 'gnd:1')).toBe(false);
    expect(wire(device.id, 'gnd:17', bar.id, 'gnd:1')).toBe(false);
    expect(wire(device.id, 'gnd:16', bar.id, 'gnd:1')).toBe(true);
    expect(wire(device.id, 'gnd:16', bar.id, 'gnd:2')).toBe(false);
    expect(wire(bar.id, 'gnd:1', device.id, 'gnd:2')).toBe(false);
    expect(wire('psu:s', 'gnd', bar.id, 'gnd')).toBe(true);
    expect(wire(bar.id, 'gnd:2', device.id, 'gnd:2')).toBe(true);
    const grounds = graph().edges.filter(e => e.data.controllerGroundPort);
    expect(grounds.map(e => [e.sourceHandle, e.targetHandle])).toEqual([['gnd:1', 'gnd:16'], ['gnd:2', 'gnd:2']]);
    expect(new Set(grounds.map(e => e.id)).size).toBe(2);
    expect(graph().edges.some(e => e.source === 'psu:s' && e.target === device.id && e.data.kind === 'negative')).toBe(true);
    expect(current().controllers[0]).toEqual(controller);
    expect(props().plan.powerPlan.psuInstancePlans[0].totalWatts).toBe(before);
    expect(props().plan.powerPlan.distroPlans[1]).toMatchObject({ totalAmps: 0, outputCountRequired: 2 });
    expect(props().plan.validationIssues.some(i => i.code === 'invalid-bus-return')).toBe(false);
    expect(projectSchema.parse(JSON.parse(JSON.stringify(current()))).distros).toEqual(current().distros);
    expect(buildCableSchedule(props()).some(row => row.type === 'Ground' && row.detail === 'Negative 1 to GND 16')).toBe(true);
    expect(renderToStaticMarkup(<WiringDiagramSvg {...props()} />)).toContain('Negative 1 to PixLite GND 16');

    store.getState().updateProjectController(current().id, 'c', { controllerLibraryId: 'ctrl-advatek-pixlite-4-rugged' });
    expect(graph().edges.filter(e => e.data.controllerGroundPort).map(e => e.targetHandle)).toEqual(['gnd:2']);
    expect(wire(bar.id, 'gnd:1', device.id, 'gnd:3')).toBe(true);
    store.getState().deleteProjectController(current().id, 'c');
    expect(current().distros[1].busBar?.returns).toEqual({});
  });

  it('moves and removes an output ground without disconnecting the bar or its other returns', () => {
    const libraries = testLibraries();
    libraries.controllers[0].pixelPower = { outputs: 4 };
    const { wire, current, store, graph } = setup(libraries);
    store.getState().updateProject(current().id, { controllers: [{ ...testProject().controllers[0], id: 'c' }] });
    expect(wire('psu:s', 'gnd', 'distro:n', 'gnd')).toBe(true);
    expect(wire('distro:n', 'gnd:1', 'run:r', 'gnd-in')).toBe(true);
    expect(wire('controller:c', 'gnd:1', 'distro:n', 'gnd:2')).toBe(true);
    const { nodes, edges } = graph();
    const grab = cableGrabAtSocket(edges, 'controller:c', 'gnd:1', 'source')!;
    const connection = connectionForCableSocketGrab(edges, grab, {
      source: 'controller:c', sourceHandle: 'gnd:1', target: 'controller:c', targetHandle: 'gnd:4',
    })!;
    const moved = reconnectCable({ project: current(), libraries, unitSystem: 'metric', nodes, edges, edgeId: grab.edgeId, connection });
    expect(moved).toBeDefined();
    store.getState().updateProject(current().id, moved!.patch);
    const edge = graph().edges.find(e => e.id === moved!.edgeId)!;
    expect(edge.targetHandle).toBe('gnd:4');
    disconnectCable(store.getState(), current(), nodes.find(n => n.id === edge.target)!.data, edge.data);
    expect(current().distros[1].busBar).toMatchObject({ returnPsuId: 's', returns: { 1: JSON.stringify(['run:r', null]) } });
    expect(graph().edges.some(e => e.data.controllerGroundPort)).toBe(false);
  });

  it('routes a direct controller input through its own PSU bar, not a different PSU or invalid pin', () => {
    const libraries = testLibraries();
    libraries.controllers[0].pixelPower = { outputs: 4 };
    const { wire, current, store, props, graph } = setup(libraries);
    const controller = { ...testProject().controllers[0], id: 'c', powerPsuInstanceId: 's' };
    store.getState().updateProject(current().id, {
      controllers: [controller],
      psus: [...current().psus, { ...current().psus[0], id: 'other' }],
      runs: [testRun({ lengthMeters: 1, powerControllerId: 'c', controllerPowerOutput: 1 })],
    });
    expect(wire('psu:other', 'gnd', 'distro:n', 'gnd')).toBe(true);
    expect(wire('distro:n', 'gnd:1', 'controller:c', 'gnd')).toBe(false);
    expect(wire('psu:s', 'gnd', 'distro:n', 'gnd')).toBe(true);
    expect(wire('distro:n', 'gnd:1', 'controller:c', 'gnd:5')).toBe(false);
    expect(wire('distro:n', 'gnd:1', 'controller:c', 'gnd')).toBe(true);
    expect(wire('distro:n', 'gnd:2', 'controller:c', 'gnd')).toBe(false);
    expect(graph().edges.filter(e => e.target === 'controller:c' && e.data.kind === 'negative')).toMatchObject([
      { source: 'distro:n', sourceHandle: 'gnd:1', targetHandle: 'gnd' },
    ]);
    expect(props().plan.powerPlan.psuInstancePlans[0].totalWatts).toBeCloseTo(18);
    expect(props().plan.powerPlan.distroPlans[1].totalAmps).toBeCloseTo(3.6);
    expect(projectSchema.parse(JSON.parse(JSON.stringify(current()))).distros[1].busBar?.returns)
      .toEqual({ 1: JSON.stringify(['controller:c', null]) });
  });

  it('supports a directly powered receiver and decoder, including the return on the schematic', () => {
    const libraries = createSeedLibraries();
    const { wire, current, store, props, graph } = setup(libraries);
    const supply = libraries.powerSupplies.find(p => p.voltage === 12)!;
    store.getState().updateProject(current().id, {
      psus: [{ id: 's', label: 'PSU', psuProductId: supply.id }],
      controllers: [{ ...testProject().controllers[0], controllerLibraryId: 'ctrl-advatek-pixlite-t8-s-mk3', expandedMode: true,
        receivers: [{ id: 'rx', label: 'Receiver', receiverProductId: 'rcvr-advatek-pixlite-r4d-s', senderPort: 1, powerPsuInstanceId: 's' }] }],
      runs: [],
      lightingModules: [
        { id: 'd', kind: 'decoder', label: 'Decoder', voltage: 12, psuInstanceId: 's', artnetIn: 0, artnetOut: 0, dmxIn: 1, dmxOut: 1, pwmOut: 4, inputs: [] },
        { id: 'l', kind: 'pwmLed', label: 'PWM', sizing: 'count', ledCount: 60, lengthMeters: 1, ledsPerMeter: 60, wattsPerLed: 0.2, brightness: 100,
          inputs: [{ signal: 'pwm', source: 'd', output: 1, input: 1 }] },
      ],
    });
    expect(wire('psu:s', 'gnd', 'distro:n', 'gnd')).toBe(true);
    expect(wire('receiver:rx', 'gnd', 'distro:n', 'gnd:1')).toBe(true);
    expect(wire('distro:n', 'gnd:2', 'decoder:d', 'gnd')).toBe(true);
    expect(graph().edges.filter(e => e.source === 'distro:n').map(e => e.targetHandle)).toEqual(['gnd', 'gnd']);
    expect(buildCableSchedule(props()).find(row => row.from === 'Minus' && row.to === 'Decoder')?.amps).toBeCloseTo(1);
    expect(props().plan.powerPlan.psuInstancePlans[0].totalWatts).toBeCloseTo(12);
    const svg = renderToStaticMarkup(<WiringDiagramSvg {...props()} />);
    expect(svg).toContain('DC return → Minus');
    expect(svg).toContain('data-alt-return="true"');
  });

  it('routes only the input side of a step-down and restores the original pair on disconnect', () => {
    const libraries = testLibraries();
    libraries.powerSupplies[0].voltage = 24;
    const { wire, current, store, props, graph } = setup(libraries);
    store.getState().updateProject(current().id, {
      stepDowns: [{ id: 'sd', label: 'Converter', psuInstanceId: 's', ratedOutputWatts: 120, efficiencyPercent: 90 }],
      runs: [testRun({ lengthMeters: 1, powerStepDownId: 'sd', voltageOverride: 12 })],
    });
    expect(wire('psu:s', 'gnd', 'distro:n', 'gnd')).toBe(true);
    expect(wire('distro:n', 'gnd:1', 'stepDown:sd', 'gnd')).toBe(false);
    expect(wire('distro:n', 'gnd:1', 'stepDown:sd', 'dc-in-negative')).toBe(true);
    expect(wire('distro:n', 'gnd:2', 'run:run-1', 'gnd-in')).toBe(false);
    expect(props().plan.powerPlan.distroPlans[1].totalAmps).toBeCloseTo(18 / 0.9 / 24);
    const edge = graph().edges.find(e => e.source === 'distro:n')!;
    expect(edge.targetHandle).toBe('dc-in-negative');
    disconnectCable(store.getState(), current(), graph().nodes.find(n => n.id === edge.target)!.data, edge.data);
    expect(graph().edges.find(e => e.target === edge.target && e.data.kind === 'negative')).toMatchObject({
      source: 'psu:s', targetHandle: 'dc-in-negative', data: { pairedStepDown: true },
    });
  });

  it('accepts the strip negative socket when the primary feed is at the far end', () => {
    const { wire, current, store, graph } = setup();
    store.getState().updateProject(current().id, { runs: [{ ...current().runs[0], feedPosition: 'end', powerInputAtInjection: true }] });
    expect(wire('psu:s', 'gnd', 'distro:n', 'gnd')).toBe(true);
    expect(wire('distro:n', 'gnd:1', 'run:r', 'gnd-in')).toBe(true);
    expect(graph().edges.find(e => e.source === 'distro:n')).toMatchObject({ targetHandle: 'gnd-in', data: { primaryInjection: true } });
    const { nodes, edges } = graph();
    const edge = edges.find(e => e.source === 'distro:n')!;
    const moved = reconnectCable({
      project: current(), libraries: store.getState().libraries, unitSystem: 'metric', nodes, edges, edgeId: edge.id,
      connection: { source: 'distro:n', sourceHandle: 'gnd:2', target: 'run:r', targetHandle: 'gnd-in' },
    });
    expect(moved?.patch.distros?.[1].busBar?.returns).toEqual({ 2: JSON.stringify(['run:r', null]) });
    expect(moved?.patch.runs).toBeUndefined();
  });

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

  it('bonds a separately powered board without redirecting its return, and rates a matching return', () => {
    const { wire, current, store, graph, props } = setup();
    store.getState().updateProjectDistro(current().id, 'p', {
      distroLibraryId: 'distro-1', busBar: undefined, psuProductId: props().libraries.powerSupplies[0].id,
    });
    expect(wire('psu:s', 'gnd', 'distro:n', 'gnd')).toBe(true);
    expect(wire('distro:n', 'gnd:1', 'distro:p', 'gnd')).toBe(true);
    const { nodes, edges } = graph();
    expect(edges.some(e => e.source === 'dedicated:p' && e.target === 'distro:p' && e.data.kind === 'negative')).toBe(true);
    expect(props().plan.powerPlan.distroPlans[1].totalAmps).toBe(0);
    disconnectCable(store.getState(), current(), nodes.find(n => n.id === 'distro:p')!.data, edges.find(e => e.data.groundLink)!.data);
    expect(wire('dedicated:p', 'gnd', 'distro:n', 'gnd')).toBe(true);
    expect(wire('distro:n', 'gnd:1', 'distro:p', 'gnd')).toBe(true);
    expect(props().plan.powerPlan.distroPlans[1].totalAmps).toBeCloseTo(3.6);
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
