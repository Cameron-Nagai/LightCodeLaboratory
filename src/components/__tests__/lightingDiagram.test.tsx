import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { memoryRepository } from '../../data/repository';
import { calculateProjectPlan } from '../../engine';
import { psuProduct, testLibraries, testProject } from '../../engine/__tests__/helpers';
import { calculateDecoderDmxPlan, pruneLightingInputs, pwmLoad } from '../../engine/lighting';
import { editMains, projectMains } from '../../engine/mains';
import { createAppStore } from '../../store/useAppStore';
import type { LightingModule } from '../../types/lighting';
import { projectSchema } from '../../types/schemas';
import { addDiagramHardware } from '../diagram/addHardware';
import { bulkModulePatch } from '../diagram/bulkModules';
import { hardwareRemoval } from '../diagram/deleteHardware';
import { duplicateDiagramSelection } from '../diagram/duplicateHardware';
import { connectionAction, disconnectCable, editorGraph, nodeId } from '../diagram/editorGraph';
import { reconnectCable } from '../diagram/reconnectCable';
import { WiringDiagramSvg } from '../diagram/WiringDiagramSvg';
import { buildCableSchedule } from '../power/buildCableSchedule';
import { DataPlanView } from '../views/DataPlanView';

function setup() {
  const supply = psuProduct({ voltage: 12 });
  const libraries = testLibraries({ powerSupplies: [supply, psuProduct({ id: 'supply-24', voltage: 24 })] });
  const project = testProject({
    runs: [], controllers: [], psus: [{ id: 'dc', label: 'Supply', psuProductId: supply.id, outputCount: 2 }],
  });
  const store = createAppStore(memoryRepository({ projects: [project], libraries }));
  const current = () => store.getState().projects[0];
  const props = () => ({ project: current(), plan: calculateProjectPlan(current(), libraries), libraries, unitSystem: 'metric' as const });
  const add = (kind: LightingModule['kind']) => nodeId(kind, addDiagramHardware(store.getState(), props(), kind));
  const connect = (source: string, sourceHandle: string, target: string, targetHandle: string) => {
    const action = connectionAction(current(), editorGraph(props()).nodes, { source, sourceHandle, target, targetHandle });
    action?.(store.getState());
    return !!action;
  };
  return { store, current, props, add, connect };
}

describe('generic lighting hardware', () => {
  it('routes one controller LAN input directly or through a switch without reusing Ethernet outputs', () => {
    const { add, connect, current, props, store } = setup();
    const pc = add('showPc');
    const sw = add('networkSwitch');
    const gateway = add('gateway');
    const id = store.getState().addProjectController(current().id, { ethernetEnabled: true, label: 'Pixel rack' });
    const target = nodeId('controller', id);
    const lan = 'artnet:in:1';
    expect(connect(pc, 'artnet:1', target, 'rj45')).toBe(false);
    expect(connect(pc, 'artnet:1', target, lan)).toBe(true);
    expect(connect(pc, 'artnet:1', sw, lan)).toBe(false);
    expect(connect(gateway, 'dmx:1', target, lan)).toBe(false);
    const graph = editorGraph(props());
    const edge = graph.edges.find(e => e.target === target && e.data.kind === 'artnet')!;
    const moved = reconnectCable({ ...props(), ...graph, edgeId: edge.id,
      connection: { source: sw, sourceHandle: 'artnet:3', target, targetHandle: lan } });
    expect(moved).toBeDefined();
    store.getState().updateProject(current().id, moved!.patch);
    expect(connect(pc, 'artnet:1', sw, lan)).toBe(true);
    expect(connect(pc, 'artnet:1', target, lan)).toBe(false);
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(current())));
    expect(saved.controllers[0].ethernetInput).toEqual({ source: sw.split(':')[1], output: 3 });
    expect(buildCableSchedule(props()).find(row => row.type === 'Ethernet')).toMatchObject({
      from: 'Network switch 1', to: 'Pixel rack', detail: 'Eth 3 → Eth',
    });
    expect(renderToStaticMarkup(<WiringDiagramSvg {...props()} />)).toContain('Network switch 1 Eth 3 → Eth');
    const switches = () => editorGraph(props()).nodes.filter(n => n.data.kind === 'networkSwitch');
    add('networkSwitch');
    const fields = new FormData();
    fields.set('artnetOut', '2');
    expect(() => bulkModulePatch(props(), switches(), fields)).toThrow(/disconnect/);
    hardwareRemoval(store, current().id, [switches()[0].data])!.apply();
    expect(current().controllers[0].ethernetInput).toBeUndefined();
    expect(connect(pc, 'artnet:1', target, lan)).toBe(true);
    store.getState().updateProjectController(current().id, id, { ethernetEnabled: false });
    expect(current().controllers[0].ethernetInput).toBeUndefined();
    expect(connect(pc, 'artnet:1', target, lan)).toBe(false);
  });

  it('starts a Show PC with one Ethernet port and keeps AC and network wiring independent', () => {
    const { add, connect, current, props, store } = setup();
    const pc = add('showPc');
    const network = add('networkSwitch');
    const gateway = add('gateway');
    const computer = () => editorGraph(props()).nodes.find(n => n.id === pc)!;
    expect(computer().data.lighting).toMatchObject({ label: 'Show PC 1', artnetOut: 1 });
    expect(connect(pc, 'artnet:1', network, 'artnet:in:1')).toBe(true);
    expect(connect(pc, 'artnet:2', gateway, 'artnet:in:1')).toBe(false);
    expect(connect('psu:dc', 'power:1', pc, 'ac')).toBe(false);
    expect(connect('mains:ac', 'ac:2', pc, 'ac')).toBe(true);
    expect(props().plan.validationIssues.some(i => i.code === 'missing-show-pc-watts')).toBe(true);
    expect(renderToStaticMarkup(<WiringDiagramSvg {...props()} />)).toContain('120 V AC · Power: — W');
    add('showPc');
    const computers = () => editorGraph(props()).nodes.filter(n => n.data.kind === 'showPc');
    const fields = new FormData();
    fields.set('artnetOut', '2');
    fields.set('acWatts', '275');
    store.getState().updateProject(current().id, bulkModulePatch(props(), computers(), fields));
    expect(connect(pc, 'artnet:2', gateway, 'dmx:in:1')).toBe(false);
    expect(connect(pc, 'artnet:2', gateway, 'artnet:in:1')).toBe(true);
    fields.set('artnetOut', '1');
    expect(() => bulkModulePatch(props(), computers(), fields)).toThrow(/disconnect/);
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(current())));
    expect(saved.mainsAssignments?.[pc]).toBe('ac');
    expect(saved.lightingModules?.[0]).toMatchObject({ acWatts: 275 });
    expect(renderToStaticMarkup(<WiringDiagramSvg {...props()} />)).toContain('120 V AC · 275 W');
    expect(saved.lightingModules).toEqual(current().lightingModules);
    expect(props().plan.bom.lines.some(line => line.item === 'Show PC 1')).toBe(true);
    expect(buildCableSchedule(props()).find(row => row.edge.target === pc)?.amps).toBeCloseTo(275 / 120);
    expect(props().plan.powerPlan.mains.acWatts).toBe(275);
    expect(renderToStaticMarkup(<WiringDiagramSvg {...props()} />)).toContain('Show PC · 2 Eth (Art-Net)');
    const ac = editorGraph(props()).edges.find(e => e.target === pc)!;
    disconnectCable(store.getState(), current(), computer().data, ac.data);
    expect(props().plan.powerPlan.mains.acWatts).toBe(0);
    expect(editorGraph(props()).edges.filter(e => e.source === pc)).toHaveLength(2);
    hardwareRemoval(store, current().id, [computer().data])!.apply();
    expect(current().lightingModules?.every(m => !m.inputs.length)).toBe(true);
  });

  it('auto-connects Show PC to mains and identifies it as the source of a direct Art-Net decoder feed', () => {
    const { add, connect, current, props, store } = setup();
    store.getState().updateProject(current().id, { autoConnectDroppedRuns: true });
    const pc = add('showPc');
    const decoder = add('decoder');
    expect(props().plan.powerPlan.mains.feeds.find(feed => feed.key === pc)?.mainId).toBe('ac');
    store.getState().updateProject(current().id, {
      lightingModules: current().lightingModules?.map(m => m.kind === 'decoder' ? { ...m, artnetIn: 1 } : m),
    });
    expect(connect(pc, 'artnet:1', decoder, 'artnet:in:1')).toBe(true);
    expect(calculateDecoderDmxPlan(current().lightingModules)[0].sourceLabel).toBe('Show PC 1 · Eth 1');
  });

  it('wires switch uplinks and downstream devices independently of rated mains power', () => {
    const { add, connect, current, props, store } = setup();
    const upstream = add('gateway');
    const network = add('networkSwitch');
    const downstream = add('gateway');
    const switches = () => editorGraph(props()).nodes.filter(n => n.data.kind === 'networkSwitch');
    const fields = new FormData();
    fields.set('artnetIn', '2');
    fields.set('artnetOut', '6');
    fields.set('acWatts', '36');
    fields.set('mains', 'ac');
    add('networkSwitch');
    store.getState().updateProject(current().id, bulkModulePatch(props(), switches(), fields));
    expect(connect(upstream, 'artnet:1', network, 'artnet:in:2')).toBe(true);
    expect(connect(network, 'artnet:6', downstream, 'artnet:in:1')).toBe(true);
    expect(connect(network, 'artnet:7', downstream, 'artnet:in:1')).toBe(false);
    expect(connect(network, 'dmx:1', downstream, 'dmx:in:1')).toBe(false);
    expect(connect(downstream, 'artnet:1', network, 'artnet:in:1')).toBe(false);
    fields.set('artnetIn', '1');
    expect(() => bulkModulePatch(props(), switches(), fields)).toThrow(/disconnect/);
    expect(projectSchema.parse(JSON.parse(JSON.stringify(current()))).lightingModules).toEqual(current().lightingModules);
    expect(props().plan.powerPlan.mains.circuits[0].acWatts).toBe(72);
    const svg = renderToStaticMarkup(<WiringDiagramSvg {...props()} />);
    expect(svg).toContain('Network switch · Eth 2 in / 6 out');
    expect(svg).toContain('120 V AC · 36 W');
    const ac = editorGraph(props()).edges.find(e => e.target === network && e.data.kind === 'ac')!;
    disconnectCable(store.getState(), current(), switches()[0].data, ac.data);
    expect(props().plan.powerPlan.mains.circuits[0].acWatts).toBe(36);
    expect(editorGraph(props()).edges.filter(e => e.data.kind === 'artnet')).toHaveLength(2);
    expect(connect('mains:ac', 'ac:3', network, 'ac')).toBe(true);
    hardwareRemoval(store, current().id, [switches()[0].data])!.apply();
    expect(current().mainsAssignments?.[network]).toBeUndefined();
    expect(editorGraph(props()).edges.filter(e => e.data.kind === 'artnet')).toHaveLength(0);
  });

  it('pastes the copied DMX and PWM ports and lead settings without bringing along external inputs', () => {
    const { add, connect, current, props, store } = setup();
    const external = add('gateway');
    const gateway = add('gateway');
    const decoder = add('decoder');
    const panel = add('pwmLed');
    expect(connect(external, 'artnet:1', gateway, 'artnet:in:1')).toBe(true);
    expect(connect(gateway, 'dmx:2', decoder, 'dmx:in:1')).toBe(true);
    expect(connect('psu:dc', 'power:2', decoder, 'power')).toBe(true);
    expect(connect(decoder, 'pwm:3', panel, 'pwm:in:1')).toBe(true);
    const lead = editorGraph(props()).edges.find(e => e.target === panel)!;
    store.getState().updateProject(current().id, { cableLengthsMeters: { [lead.id]: 7 }, cableGauges: { [lead.id]: 16 } });
    const original = props();
    const nodes = editorGraph(original).nodes;
    const targets = [panel, gateway, decoder].map(id => ({ node: nodes.find(n => n.id === id)!, position: { x: 200, y: 300 } }));
    disconnectCable(store.getState(), current(), targets[0].node.data, lead.data);
    const ids = duplicateDiagramSelection(store.getState, props(), targets, editorGraph(props()).nodes, original);
    const edges = editorGraph(props()).edges.filter(e => ids.includes(e.source) || ids.includes(e.target));
    expect(edges).toHaveLength(2);
    expect(edges).toContainEqual(expect.objectContaining({ source: ids[1], target: ids[2], sourceHandle: 'dmx:2' }));
    const pwm = edges.find(e => e.target === ids[0])!;
    expect(pwm).toMatchObject({ source: ids[2], sourceHandle: 'pwm:3', targetHandle: 'pwm:in:1' });
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(current())));
    expect(saved.cableLengthsMeters?.[pwm.id]).toBe(7);
    expect(saved.cableGauges?.[pwm.id]).toBe(16);
  });

  it('uses saved watts first and preserves a legacy-only breaker allowance without double counting', () => {
    const { add, connect, current, props } = setup();
    const pc = add('showPc');
    const gateway = add('gateway');
    expect(connect('mains:ac', 'ac:2', pc, 'ac')).toBe(true);
    expect(connect('mains:ac', 'ac:3', gateway, 'ac')).toBe(true);
    const project = projectSchema.parse({
      ...current(),
      lightingModules: current().lightingModules?.map(m => m.kind === 'showPc'
        ? { ...m, acWatts: 10, acVa: 15 } : { ...m, acVa: 5 }),
    });
    expect(project.lightingModules).toMatchObject([{ acWatts: 10 }, { acWatts: 5 }]);
    expect(JSON.stringify(project)).not.toContain('acVa');
    const plan = calculateProjectPlan(project, props().libraries);
    expect(plan.powerPlan.mains.circuits[0]).toMatchObject({ acWatts: 15, mainsAmps: 0.125 });
    expect(plan.validationIssues.some(i => i.code.endsWith('-watts'))).toBe(false);
    expect(renderToStaticMarkup(<WiringDiagramSvg {...props()} project={project} plan={plan} />)).not.toMatch(/\bVA\b/);
  });

  it('plugs a gateway into a spare AC socket, meters watts once and keeps data connected when unplugged', () => {
    const { add, connect, current, props, store } = setup();
    const gateway = add('gateway');
    const decoder = add('decoder');
    expect(connect(gateway, 'dmx:1', decoder, 'dmx:in:1')).toBe(true);
    expect(editorGraph(props()).edges.some(e => e.target === gateway)).toBe(false);
    expect(connect('mains:ac', 'ac:1', gateway, 'ac')).toBe(false);
    expect(connect('mains:ac', 'ac:2', gateway, 'dmx:in:1')).toBe(false);
    expect(connect('psu:dc', 'power:1', gateway, 'ac')).toBe(false);
    expect(connect('mains:ac', 'ac:2', decoder, 'ac')).toBe(false);
    expect(connect('mains:ac', 'ac:2', gateway, 'ac')).toBe(true);
    expect(props().plan.validationIssues.some(i => i.code === 'missing-gateway-watts')).toBe(true);
    store.getState().updateProject(current().id, {
      lightingModules: current().lightingModules?.map(m => m.kind === 'gateway' ? { ...m, acWatts: 60 } : m),
    });
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(current())));
    expect(saved.mainsAssignments?.[gateway]).toBe('ac');
    expect(saved.lightingModules?.[0]).toMatchObject({ acWatts: 60 });
    expect(props().plan.powerPlan.mains.circuits[0]).toMatchObject({ acWatts: 60, mainsAmps: 0.5 });
    expect(buildCableSchedule(props()).find(row => row.edge.target === gateway)).toMatchObject({ amps: 0.5, voltage: 120 });
    expect(renderToStaticMarkup(<WiringDiagramSvg {...props()} />)).toContain('120 V AC · 60 W');
    const graph = editorGraph(props());
    const target = graph.nodes.find(n => n.id === gateway)!;
    disconnectCable(store.getState(), current(), target.data, graph.edges.find(e => e.target === gateway)!.data);
    expect(props().plan.powerPlan.mains.acWatts).toBe(0);
    expect(editorGraph(props()).edges.some(e => e.source === gateway && e.target === decoder)).toBe(true);
    hardwareRemoval(store, current().id, [target.data])!.apply();
    expect(current().disconnectedMains ?? []).not.toContain(gateway);
  });

  it('supports automatic and bulk AC assignment, breaker warnings and changing circuits', () => {
    const { add, props, current, store } = setup();
    store.getState().updateProject(current().id, { autoConnectDroppedRuns: true });
    const first = add('gateway');
    add('gateway');
    const gateways = editorGraph(props()).nodes.filter(n => n.data.kind === 'gateway');
    expect(props().plan.powerPlan.mains.feeds.find(f => f.key === first)?.mainId).toBe('ac');
    const fields = new FormData();
    fields.set('mains', 'ac');
    fields.set('acWatts', '1000');
    store.getState().updateProject(current().id, bulkModulePatch(props(), gateways, fields));
    expect(props().plan.powerPlan.mains.circuits[0]).toMatchObject({ acWatts: 2000, overloaded: true });
    store.getState().updateProject(current().id, editMains(current(), [
      ...projectMains(current()), { id: 'other', name: 'Stage', voltage: 240, breakerRatingAmps: 20 },
    ]));
    const graph = editorGraph(props());
    const spare = graph.nodes.find(n => n.id === 'mains:other')!.data.outputCount;
    const moved = reconnectCable({ ...props(), ...graph, edgeId: graph.edges.find(e => e.target === first)!.id,
      connection: { source: 'mains:other', sourceHandle: `ac:${spare}`, target: first, targetHandle: 'ac' } });
    expect(moved).toBeDefined();
    store.getState().updateProject(current().id, moved!.patch);
    expect(props().plan.powerPlan.mains.circuits.map(c => c.acWatts)).toEqual([1000, 1000]);
    expect(props().plan.powerPlan.mains.circuits[1].mainsAmps).toBeCloseTo(1000 / 240);
  });

  it('routes Art-Net through DMX and PWM without allocating pixel data or counting a load on the upstream decoder', () => {
    const { add, connect, current, props, store } = setup();
    const network = add('gateway');
    const gateway = add('gateway');
    const first = add('decoder');
    const second = add('decoder');
    const strip = add('pwmLed');
    expect(connect(network, 'artnet:1', gateway, 'artnet:in:1')).toBe(true);
    expect(connect(gateway, 'dmx:2', first, 'dmx:in:1')).toBe(true);
    expect(connect(first, 'dmx:1', second, 'dmx:in:1')).toBe(true);
    expect(connect('psu:dc', 'power:2', second, 'power')).toBe(true);
    expect(connect(second, 'pwm:3', strip, 'pwm:in:1')).toBe(true);
    const { project, plan } = props();
    expect(projectSchema.parse(JSON.parse(JSON.stringify(project))).lightingModules).toEqual(project.lightingModules);
    expect(plan.runLoads).toHaveLength(0);
    expect(plan.powerPlan.psuInstancePlans[0]).toMatchObject({ totalWatts: 72, totalAmps: 6 });
    expect(plan.powerPlan.mains.feeds.find(feed => feed.key === 'instance:dc')?.dcWatts).toBe(72);
    expect(plan.bom.lines.some(line => line.item === 'PWM LED 1' && line.quantity === 5)).toBe(true);
    const schedule = buildCableSchedule(props());
    expect(schedule.filter(row => row.type === 'DMX')).toHaveLength(2);
    expect(schedule.find(row => row.type === 'PWM')).toMatchObject({ amps: 6, voltage: 12 });
    expect(renderToStaticMarkup(<WiringDiagramSvg {...props()} />)).toContain('PWM decoder 2 PWM 3');
    const graph = editorGraph(props());
    const cable = graph.edges.find(e => e.target === strip)!;
    const moved = reconnectCable({ ...props(), ...graph, edgeId: cable.id,
      connection: { source: first, sourceHandle: 'pwm:1', target: strip, targetHandle: 'pwm:in:1' } });
    expect(moved).toBeDefined();
    store.getState().updateProject(project.id, moved!.patch);
    expect(props().plan.powerPlan.psuInstancePlans[0].totalWatts).toBe(0);
    const next = editorGraph(props());
    disconnectCable(store.getState(), current(), next.nodes.find(n => n.id === strip)!.data, next.edges.find(e => e.target === strip)!.data);
    expect(editorGraph(props()).edges.some(e => e.target === strip)).toBe(false);
  });

  it('rejects incompatible ports, duplicate outputs and cycles, and clears links when ports or boards disappear', () => {
    const { add, connect, current, store, props } = setup();
    const a = add('gateway');
    const b = add('decoder');
    const c = add('decoder');
    const strip = add('pwmLed');
    expect(connect(a, 'dmx:1', strip, 'pwm:in:1')).toBe(false);
    expect(connect(a, 'artnet:1', b, 'artnet:in:1')).toBe(false);
    expect(connect(a, 'dmx:3', b, 'dmx:in:1')).toBe(false);
    expect(connect(a, 'dmx:2', b, 'dmx:in:1')).toBe(true);
    expect(connect(a, 'dmx:2', c, 'dmx:in:1')).toBe(false);
    expect(connect(b, 'dmx:1', c, 'dmx:in:1')).toBe(true);
    expect(connect(c, 'dmx:1', a, 'dmx:in:1')).toBe(false);
    const modules = pruneLightingInputs(current().lightingModules!.map(m => m.kind === 'gateway' ? { ...m, dmxOut: 1 } : m));
    expect(modules[1].inputs).toHaveLength(0);
    expect(modules[2].inputs).toHaveLength(1);
    const board = editorGraph(props()).nodes.find(n => n.id === b)!;
    hardwareRemoval(store, current().id, [board.data])!.apply();
    expect(current().lightingModules!.flatMap(m => m.inputs)).toHaveLength(0);
  });

  it('tracks the connected supply when a 12 V PSU becomes 24 V, including older saved decoders', () => {
    const { add, connect, current, props, store } = setup();
    const decoder = add('decoder');
    const strip = add('pwmLed');
    expect(connect('psu:dc', 'power:1', decoder, 'power')).toBe(true);
    expect(connect(decoder, 'pwm:1', strip, 'pwm:in:1')).toBe(true);
    const project = current();
    expect(buildCableSchedule(props()).find(r => r.type === 'PWM')).toMatchObject({ voltage: 12, amps: 6 });
    store.getState().updateProjectPsu(project.id, 'dc', { psuProductId: 'supply-24' });
    expect(current().lightingModules?.[0]).toMatchObject({ voltage: 24, autoInputVoltage: true });
    expect(props().plan.powerPlan.psuInstancePlans[0]).toMatchObject({ voltageMismatch: false, totalAmps: 3, totalWatts: 72 });
    expect(buildCableSchedule(props()).find(r => r.type === 'PWM')).toMatchObject({ voltage: 24, amps: 3 });
    expect(renderToStaticMarkup(<WiringDiagramSvg {...props()} />)).toContain('24 V in · 4 PWM @ 24 V');
    const legacy = projectSchema.parse({ ...project, psus: current().psus });
    const board = legacy.lightingModules![0];
    if (board.kind !== 'decoder') throw new Error('Missing decoder');
    delete board.autoInputVoltage;
    const plan = calculateProjectPlan(legacy, props().libraries);
    const graph = editorGraph({ ...props(), project: legacy, plan });
    expect(graph.nodes.find(n => n.id === decoder)?.data.voltage).toBe(24);
    expect(graph.edges.find(e => e.target === strip)?.data.inputWire?.voltage).toBe(24);
    expect(board.voltage).toBe(12);
    store.getState().undo();
    expect(buildCableSchedule(props()).find(r => r.type === 'PWM')).toMatchObject({ voltage: 12, amps: 6 });
  });

  it('uses the same voltage on both sides after loading a legacy PWM override or moving the power cable', () => {
    const { add, connect, current, props, store } = setup();
    const decoder = add('decoder');
    const strip = add('pwmLed');
    const state = store.getState();
    const id = current().id;
    const other = state.addProjectPsu(id, { psuProductId: 'supply-24', outputCount: 2 });
    expect(connect(`psu:${other}`, 'power:1', decoder, 'power')).toBe(true);
    expect(connect(decoder, 'pwm:1', strip, 'pwm:in:1')).toBe(true);
    expect(current().lightingModules?.[0]).toMatchObject({ voltage: 24 });
    const legacy = projectSchema.parse({
      ...current(),
      lightingModules: current().lightingModules?.map(m => m.kind === 'decoder' ? { ...m, outputVoltage: 12 } : m),
    });
    expect(legacy.lightingModules?.[0]).not.toHaveProperty('outputVoltage');
    state.updateProject(id, { lightingModules: legacy.lightingModules });
    expect(buildCableSchedule(props()).find(r => r.type === 'PWM')).toMatchObject({ voltage: 24, amps: 3 });
    const graph = editorGraph(props());
    const moved = reconnectCable({ ...props(), ...graph, edgeId: graph.edges.find(e => e.target === decoder && e.data.kind === 'power')!.id,
      connection: { source: 'psu:dc', sourceHandle: 'power:2', target: decoder, targetHandle: 'power' } });
    state.updateProject(id, moved!.patch);
    expect(current().lightingModules?.[0]).toMatchObject({ voltage: 12, psuInstanceId: 'dc' });
    expect(buildCableSchedule(props()).find(r => r.type === 'PWM')).toMatchObject({ voltage: 12, amps: 6 });
    state.updateProject(id, { lightingModules: current().lightingModules?.map(m => m.kind === 'decoder' ? { ...m, autoInputVoltage: false } : m) });
    expect(connect(`psu:${other}`, 'power:1', decoder, 'power')).toBe(false);
    state.updateProjectPsu(id, 'dc', { psuProductId: 'supply-24' });
    expect(props().plan.powerPlan.psuInstancePlans[0].voltageMismatch).toBe(true);
    expect(projectSchema.parse(current()).lightingModules?.[0]).toMatchObject({ voltage: 12, autoInputVoltage: false });
    expect(buildCableSchedule(props()).find(r => r.type === 'PWM')).toMatchObject({ voltage: 12, amps: 6 });
  });

  it('chains PWM strips in wiring order with a shared cap, downstream currents and cumulative cable drop', () => {
    const { add, connect, current, store, props } = setup();
    const tail = add('pwmLed');
    const first = add('pwmLed');
    const middle = add('pwmLed');
    const decoder = add('decoder');
    expect(connect(middle, 'pwm:1', tail, 'pwm:in:1')).toBe(true);
    expect(connect(first, 'pwm:1', middle, 'pwm:in:1')).toBe(true);
    expect(connect(tail, 'pwm:1', first, 'pwm:in:1')).toBe(false);
    expect(connect(first, 'pwm:1', tail, 'pwm:in:1')).toBe(false);
    expect(props().plan.validationIssues.filter(i => i.code === 'missing-pwm-feed')).toHaveLength(3);
    expect(connect('psu:dc', 'power:1', decoder, 'power')).toBe(true);
    expect(connect(decoder, 'pwm:2', first, 'pwm:in:1')).toBe(true);
    const project = current();
    const graph = editorGraph(props());
    const cable = (target: string) => graph.edges.find(e => e.target === target)!;
    const fields = new FormData();
    fields.set('feedLength', '3');
    const patch = bulkModulePatch(props(), graph.nodes.filter(n => n.data.kind === 'pwmLed'), fields);
    store.getState().updateProject(project.id, {
      ...patch,
      lightingModules: project.lightingModules?.map(m => nodeId(m.kind, m.id) === first ? { ...m, brightness: 50 } : m),
      cableGauges: Object.fromEntries([first, middle, tail].map(id => [cable(id).id, 12])),
    });
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(current())));
    expect(saved.lightingModules).toEqual(current().lightingModules);
    expect(props().plan.powerPlan.psuInstancePlans[0]).toMatchObject({ totalWatts: 108, totalAmps: 9 });
    expect(props().plan.validationIssues.some(i => i.code === 'missing-pwm-feed')).toBe(false);
    const rows = buildCableSchedule(props());
    const row = (id: string) => rows.find(r => r.edge.target === id)!;
    expect([first, middle, tail].map(id => row(id).amps)).toEqual([18, 12, 6]);
    const totalDrop = row(first).drop! + row(middle).drop! + row(tail).drop!;
    expect(row(tail).endVoltage).toBeCloseTo(12 - totalDrop, 6);
    expect(row(first).warning).toBeUndefined();
    expect(row(tail).warning).toContain('Combined PWM cable drop');
    expect(renderToStaticMarkup(<WiringDiagramSvg {...props()} />)).toContain('PWM LED 3 PWM OUT');
    store.getState().updateProject(project.id, { cableLengthsMeters: { [cable(tail).id]: 1 } });
    const last = buildCableSchedule(props()).find(r => r.edge.target === tail)!;
    expect(last.drop).toBeGreaterThan(0);
    expect(last.endVoltage).toBeUndefined();
    disconnectCable(store.getState(), current(), graph.nodes.find(n => n.id === middle)!.data, cable(middle).data);
    expect(props().plan.powerPlan.psuInstancePlans[0].totalWatts).toBe(36);
    expect(props().plan.validationIssues.filter(i => i.code === 'missing-pwm-feed')).toHaveLength(2);
    expect(connect(decoder, 'pwm:3', middle, 'pwm:in:1')).toBe(true);
    expect(props().plan.powerPlan.psuInstancePlans[0].totalWatts).toBe(180);
  });

  it('sizes each PWM lead from its own on-pulse watts, output voltage and one-way cable length', () => {
    const { add, connect, current, store, props } = setup();
    const decoder = add('decoder');
    const strip = add('pwmLed');
    const other = add('pwmLed');
    connect('psu:dc', 'power:1', decoder, 'power');
    connect(decoder, 'pwm:1', strip, 'pwm:in:1');
    connect(decoder, 'pwm:2', other, 'pwm:in:1');
    const edge = editorGraph(props()).edges.find(e => e.target === strip)!;
    expect(edge.data.inputWire?.voltage).toBe(12);
    expect(edge.data.inputWire?.drop).toBeUndefined();
    const project = current();
    store.getState().updateProject(project.id, {
      lightingModules: project.lightingModules?.map(m => m.kind === 'pwmLed' ? { ...m, brightness: 50 } : m),
      cableLengthsMeters: { [edge.id]: 3 },
      cableGauges: { [edge.id]: 18 },
    });
    const rows = buildCableSchedule(props());
    const row = rows.find(r => r.edge.target === strip)!;
    // 300 LEDs x 0.24 W / 12 V, using 6.385 ohms per 1000 ft for 18 AWG.
    const drop = 6 * 6 * 6.385 / 304.8;
    expect(row.voltage).toBe(12);
    expect(row.amps).toBeCloseTo(6);
    expect(row.drop).toBeCloseTo(drop, 6);
    expect(row.endVoltage).toBeCloseTo(12 - drop, 6);
    expect(row.warning).toBeTruthy();
    expect(rows.find(r => r.edge.target === other)?.drop).toBeUndefined();
    expect(props().plan.powerPlan.psuInstancePlans[0].totalAmps).toBeCloseTo(6);
    store.getState().updateProject(project.id, { cableGauges: {} });
    const auto = buildCableSchedule(props()).find(r => r.edge.target === strip)!;
    expect(auto.gauge).toBe(16);
    expect(auto.drop).toBeLessThan(drop);
    expect(auto.warning).toBeUndefined();
    store.getState().setWireStandard(project.id, 'metric');
    const metric = buildCableSchedule(props()).find(r => r.edge.target === strip)!;
    expect(metric.gauge).toBe('mm2:1.5');
    expect(metric.drop).toBeCloseTo(6 * 6 * 0.0133, 6);
    store.getState().undo();
    expect(buildCableSchedule(props()).find(r => r.edge.target === strip)?.gauge).toBe(16);
  });

  it('sizes non-addressable strips from physical LEDs, density and brightness', () => {
    const { add, current } = setup();
    add('pwmLed');
    const strip = current().lightingModules![0];
    if (strip.kind !== 'pwmLed') throw new Error('Missing PWM strip');
    const load = pwmLoad({ ...strip, sizing: 'count', ledCount: 150, ledsPerMeter: 60, wattsPerLed: 0.2, brightness: 50 });
    expect(load).toEqual({ meters: 2.5, count: 150, watts: 15, fullWatts: 30 });
    expect(pwmLoad({ ...strip, lengthMeters: 2.51 }).count).toBe(151);
    expect(projectSchema.safeParse({ ...current(), lightingModules: [{ ...strip, ledsPerMeter: 0 }] }).success).toBe(false);
  });

  it('assigns sequential DMX offsets for 3ch and 4ch decoders, detects overlap/overflow, and renders in Data Plan', () => {
    const { add, connect, current, props, store } = setup();
    const gw = add('gateway');
    const d1 = add('decoder');
    const d2 = add('decoder');
    const d3 = add('decoder');
    const d4 = add('decoder');
    expect(connect(gw, 'dmx:1', d1, 'dmx:in:1')).toBe(true);
    expect(connect(d1, 'dmx:1', d2, 'dmx:in:1')).toBe(true);
    expect(connect(d2, 'dmx:1', d3, 'dmx:in:1')).toBe(true);
    expect(connect(gw, 'dmx:2', d4, 'dmx:in:1')).toBe(true);

    // Set d2 to 4ch; d1 and d3 default to 3ch.
    store.getState().updateProject(current().id, {
      lightingModules: current().lightingModules?.map((m) =>
        m.id === d2.slice('decoder:'.length) && m.kind === 'decoder' ? { ...m, dmxChannels: 4 } : m,
      ),
    });

    const patches = calculateDecoderDmxPlan(current().lightingModules, 0, 'zero_based');
    const byId = new Map(patches.map((p) => [`decoder:${p.decoderId}`, p]));
    expect(byId.get(d1)).toMatchObject({ universe: 0, startChannel: 1, endChannel: 3, channels: 3, chainIndex: 1, overlap: false, overflow: false });
    expect(byId.get(d2)).toMatchObject({ universe: 0, startChannel: 4, endChannel: 7, channels: 4, chainIndex: 2, overlap: false, overflow: false });
    expect(byId.get(d3)).toMatchObject({ universe: 0, startChannel: 8, endChannel: 10, channels: 3, chainIndex: 3, overlap: false, overflow: false });
    expect(byId.get(d4)).toMatchObject({ universe: 1, startChannel: 1, endChannel: 3, channels: 3, chainIndex: 1, overlap: false, overflow: false });

    // Decoder diagram card displays address and channel mode.
    const graph = editorGraph(props());
    expect(graph.nodes.find((n) => n.id === d2)?.data.model).toContain('U0 Ch 4–7 (4ch)');

    // Data Plan renders DMX / PWM Decoders section and total channels (3 + 4 + 3 + 3 = 13).
    const html = renderToStaticMarkup(<DataPlanView {...props()} />);
    expect(html).toContain('DMX / PWM Decoders');
    expect(html).toContain('13 ch total');
    expect(html).toContain('Ch 4–7');
    expect(html).toContain('3 ch (RGB)');
    expect(html).toContain('4 ch (RGBW)');

    // Manual override causing overlap on d2 and overflow on d3.
    store.getState().updateProject(current().id, {
      lightingModules: current().lightingModules?.map((m) => {
        if (m.id === d2.slice('decoder:'.length) && m.kind === 'decoder') return { ...m, dmxStartChannel: 2 };
        if (m.id === d3.slice('decoder:'.length) && m.kind === 'decoder') return { ...m, dmxStartChannel: 511 };
        return m;
      }),
    });
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(current())));
    expect(saved.lightingModules?.find((m) => m.id === d2.slice('decoder:'.length))).toMatchObject({ dmxChannels: 4, dmxStartChannel: 2 });
    const warnings = props().plan.validationIssues.filter((i) => i.code === 'dmx-address-overlap' || i.code === 'dmx-address-overflow');
    expect(warnings.some((i) => i.code === 'dmx-address-overlap')).toBe(true);
    expect(warnings.some((i) => i.code === 'dmx-address-overflow')).toBe(true);
  });

  it('groups an unlinked decoder chain onto one sequential DMX universe', () => {
    const { add, connect, current } = setup();
    const d1 = add('decoder');
    const d2 = add('decoder');
    expect(connect(d1, 'dmx:1', d2, 'dmx:in:1')).toBe(true);
    const patches = calculateDecoderDmxPlan(current().lightingModules, 2, 'zero_based');
    expect(patches).toHaveLength(2);
    expect(patches[0]).toMatchObject({ universe: 2, startChannel: 1, endChannel: 3, chainIndex: 1 });
    expect(patches[1]).toMatchObject({ universe: 2, startChannel: 4, endChannel: 6, chainIndex: 2 });
    expect(patches[0].chainId).toBe(patches[1].chainId);
  });
});
