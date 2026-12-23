import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { memoryRepository } from '../../data/repository';
import { calculateProjectPlan } from '../../engine';
import { psuProduct, testLibraries, testProject } from '../../engine/__tests__/helpers';
import { pruneLightingInputs, pwmLoad } from '../../engine/lighting';
import { createAppStore } from '../../store/useAppStore';
import type { LightingModule } from '../../types/lighting';
import { projectSchema } from '../../types/schemas';
import { addDiagramHardware } from '../diagram/addHardware';
import { hardwareRemoval } from '../diagram/deleteHardware';
import { connectionAction, disconnectCable, editorGraph, nodeId } from '../diagram/editorGraph';
import { reconnectCable } from '../diagram/reconnectCable';
import { WiringDiagramSvg } from '../diagram/WiringDiagramSvg';
import { buildCableSchedule } from '../power/buildCableSchedule';

function setup() {
  const supply = psuProduct({ voltage: 12 });
  const libraries = testLibraries({ powerSupplies: [supply] });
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
      lightingModules: project.lightingModules?.map(m => {
        if (m.kind === 'decoder') return { ...m, outputVoltage: 10 };
        if (m.kind === 'pwmLed') return { ...m, brightness: 50 };
        return m;
      }),
      cableLengthsMeters: { [edge.id]: 2 },
      cableGauges: { [edge.id]: 18 },
    });
    const rows = buildCableSchedule(props());
    const row = rows.find(r => r.edge.target === strip)!;
    // 300 LEDs x 0.24 W / 10 V, using 6.385 ohms per 1000 ft for 18 AWG.
    const drop = 7.2 * 4 * 6.385 / 304.8;
    expect(row.voltage).toBe(10);
    expect(row.amps).toBeCloseTo(7.2);
    expect(row.drop).toBeCloseTo(drop, 6);
    expect(row.endVoltage).toBeCloseTo(10 - drop, 6);
    expect(row.warning).toBeTruthy();
    expect(rows.find(r => r.edge.target === other)?.drop).toBeUndefined();
    expect(props().plan.powerPlan.psuInstancePlans[0].totalAmps).toBeCloseTo(6);
    expect(projectSchema.parse(current()).lightingModules?.[0]).toMatchObject({ outputVoltage: 10 });
    store.getState().updateProject(project.id, { cableGauges: {} });
    const auto = buildCableSchedule(props()).find(r => r.edge.target === strip)!;
    expect(auto.gauge).toBe(16);
    expect(auto.drop).toBeLessThan(drop);
    expect(auto.warning).toBeUndefined();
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
});
