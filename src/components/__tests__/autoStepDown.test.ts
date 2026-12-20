import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createSeedLibraries } from '../../data/seedLibraries';
import { memoryRepository } from '../../data/repository';
import { calculateProjectPlan, DEFAULT_AUTO_STEP_DOWN } from '../../engine';
import { testProject, testRun } from '../../engine/__tests__/helpers';
import { createAppStore } from '../../store/useAppStore';
import { calculationAssumptionsSchema, projectSchema } from '../../types/schemas';
import { duplicateDiagramHardware } from '../diagram/duplicateHardware';
import { HardwareInspector } from '../diagram/HardwareInspector';
import { CableInspector } from '../diagram/Cable';
import { AutoStepDownSection } from '../power/AutoDistroSettings';
import { buildCableSchedule } from '../power/buildCableSchedule';
import { ProjectPowerSupplies } from '../ProjectPowerSupplies';
import { connectionAction, disconnectCable, editorGraph } from '../diagram/editorGraph';
import { cableGrabAtSocket } from '../diagram/reconnectCable';
import { WiringDiagramSvg } from '../diagram/WiringDiagramSvg';

const libraries = createSeedLibraries();

function fixture() {
  const project = testProject();
  const controller = { ...project.controllers[0], controllerLibraryId: 'ctrl-advatek-pixlite-a4-s-mk3' };
  project.assumptions.autoDistroEnabled = true;
  project.assumptions.autoStepDown = { ...DEFAULT_AUTO_STEP_DOWN, enabled: true };
  project.controllers = ['a', 'b'].map(id => ({ ...controller, id, label: id }));
  project.runs = project.controllers.map(({ id }) => testRun({
    id: `run-${id}`, ledProductId: libraries.leds.find(led => led.voltage === 12)!.id,
    inputMode: 'pixels', pixelCount: 150, wattageMode: 'custom', customWattsPerPixel: 0.3,
    powerControllerId: id, controllerPowerOutput: 1,
  }));
  project.controllers.push({ ...controller, id: 'sender', controllerLibraryId: 'ctrl-advatek-pixlite-t8-s-mk3' });
  return project;
}

describe('automatic controller step downs', () => {
  it('keeps a single converter PSU override across project serialization', () => {
    const project = fixture();
    const supplies = calculateProjectPlan(project, libraries).powerPlan.psuInstancePlans;
    const first = supplies[0];
    const alternate = libraries.powerSupplies.find(p => p.voltage === first.product?.voltage && p.id !== first.product?.id)!;
    project.autoPsuOverrides = { [`psu:${first.psu.id}`]: alternate.id };
    const result = calculateProjectPlan(projectSchema.parse(project), libraries).powerPlan.psuInstancePlans;
    expect(result[0].product?.id).toBe(alternate.id);
    expect(result.slice(1).map(p => p.product?.id)).toEqual(supplies.slice(1).map(p => p.product?.id));
  });

  it('sizes a 40 ft PSU lead from the converter input load and independent drop budget', () => {
    const project = fixture();
    project.controllers = [];
    project.assumptions.autoStepDown!.maxVoltageDropPercent = 1;
    project.psus = [{ id: 'supply', label: '48 V', psuProductId: libraries.powerSupplies.find(p => p.voltage === 48)!.id }];
    project.stepDowns = [{ id: 'stage', psuInstanceId: 'supply', label: 'Stage', ratedOutputWatts: 400, efficiencyPercent: 90 }];
    project.runs = project.runs.map(run => ({ ...run, powerControllerId: undefined, controllerPowerOutput: undefined,
      powerStepDownId: 'stage', pixelCount: 150, customWattsPerPixel: 0.8223 }));
    const plan = () => calculateProjectPlan(project, libraries);
    const feed = () => editorGraph({ project, libraries, plan: plan(), unitSystem: 'imperial' }).edges
      .find(e => e.target === 'stepDown:stage' && e.data.kind === 'power')!;
    const id = feed().id;
    expect(feed().data.gauge).toBeUndefined();
    project.cableLengthsMeters = { [id]: 12.192 };
    expect(feed().data.inputWire?.amps).toBeCloseTo(5.71);
    expect(feed().label).toBe('14 AWG');
    expect(feed().data.inputWire?.drop).toBeCloseTo(1.154, 3);
    const inputRow = () => buildCableSchedule({ project, libraries, plan: plan(), unitSystem: 'imperial' }).find(row => row.edge.id === id)!;
    expect(inputRow()).toMatchObject({ voltage: 48, gauge: 14, limit: 3, length: 12.192 });
    expect(inputRow().drop).toBeCloseTo(1.154, 3);
    expect(inputRow().percent).toBeCloseTo(2.40, 2);
    project.assumptions.autoStepDown!.inputMaxVoltageDropPercent = 2;
    expect(projectSchema.parse(project).assumptions.autoStepDown?.inputMaxVoltageDropPercent).toBe(2);
    expect(feed().label).toBe('12 AWG');
    project.cableGauges = { [id]: 16 };
    expect(feed().label).toBe('16 AWG');
    expect(inputRow().warning).toMatch(/drop/i);
    expect(plan().validationIssues.some(issue => issue.code === 'step-down-input-wire')).toBe(true);
  });

  it('updates existing converter supplies and keeps manual copies on their original model', () => {
    const project = fixture();
    const original = libraries.powerSupplies.find(p => p.voltage === 48)!;
    const replacement = { ...original, id: 'replacement', modelNumber: 'Replacement-48', wattage: 500 };
    const alternate = { ...replacement, id: 'alternate', modelNumber: 'Alternate-24', voltage: 24 as const };
    const products = { ...libraries, powerSupplies: [original, replacement, alternate] };
    project.controllers = project.controllers.slice(0, 2);
    project.assumptions.preferredPsuId = original.id;
    project.psus = [{ id: 'manual', label: 'Manual', psuProductId: original.id }];
    const store = createAppStore(memoryRepository({ projects: [project], libraries: products }));
    const current = () => store.getState().projects[0];
    const plan = () => calculateProjectPlan(current(), products);
    const automatic = () => plan().powerPlan.psuInstancePlans.filter(p => p.psu.id !== 'manual');
    const setup = () => renderToStaticMarkup(createElement(ProjectPowerSupplies, { project: current(), libraries: products, plan: plan() }));
    const before = automatic().map(p => p.psu.id);
    expect(before).toHaveLength(2);
    store.getState().updateProject(project.id, { assumptions: { ...current().assumptions, autoPsuScope: 'global', preferredPsuId: replacement.id } });
    expect(automatic().map(p => p.psu.id)).toEqual(before);
    expect(automatic().map(p => p.product?.id)).toEqual([replacement.id, replacement.id]);
    expect(setup().match(/Replacement-48 \(500 W\)/g)).toHaveLength(2);
    expect(current().psus).toEqual(project.psus);
    store.getState().updateProject(project.id, { assumptions: { ...current().assumptions, preferredPsuId: alternate.id } });
    expect(setup()).toContain('Switch all automatic step-down inputs to 24 V');
    expect(automatic().every(p => p.product?.voltage === 48)).toBe(true);
    store.getState().updateProject(project.id, { assumptions: { ...current().assumptions, autoStepDown: { ...project.assumptions.autoStepDown!, inputVoltage: 24 } } });
    expect(automatic().map(p => p.product?.id)).toEqual([alternate.id, alternate.id]);
    store.getState().undo();
    expect(automatic().every(p => p.product?.voltage === 48)).toBe(true);
  });

  it('sizes each receiver cable for round-trip drop, not the shared converter total', () => {
    const project = fixture();
    project.assumptions.voltageDropLimitPercent = 3;
    project.assumptions.autoStepDown!.inputMaxVoltageDropPercent = 1;
    project.assumptions.autoStepDown!.shareControllers = true;
    project.controllers = [{ ...project.controllers[2], receivers: [1, 2].map(senderPort => ({
      id: `rx${senderPort}`, label: `Receiver ${senderPort}`, senderPort, receiverProductId: 'rcvr-advatek-pixlite-r2f-s',
    })) }];
    project.runs = project.runs.map((run, index) => ({
      ...run, powerControllerId: undefined, controllerPowerOutput: undefined, powerReceiverId: `rx${index + 1}`,
      receiverPowerOutput: 1, pixelCount: 100, customWattsPerPixel: index ? 0.3 : 0.6168,
    }));
    const graph = () => editorGraph({ project, libraries, plan: calculateProjectPlan(project, libraries), unitSystem: 'imperial' });
    const feed = () => graph().edges.find(e => e.target === 'receiver:rx1' && e.data.kind === 'power')!;
    const id = feed().id;
    expect(feed().data.gauge).toBeUndefined();
    project.cableLengthsMeters = { [id]: 12.192 };
    expect(feed().label).toBe('8 AWG');
    expect(feed().data.inputWire?.drop).toBeCloseTo(0.25824, 4);
    const schedule = buildCableSchedule({ project, libraries, plan: calculateProjectPlan(project, libraries), unitSystem: 'metric' });
    expect(schedule.find(row => row.edge.id === id)?.amps).toBeCloseTo(5.14);
    expect(schedule.filter(row => row.type === 'RJ45')).toHaveLength(2);
    project.assumptions.autoStepDown!.maxVoltageDropPercent = 4;
    expect(projectSchema.parse(project).assumptions.autoStepDown?.maxVoltageDropPercent).toBe(4);
    expect(feed().label).toBe('8 AWG');
    project.assumptions.voltageDropLimitPercent = 4;
    expect(feed().label).toBe('10 AWG');
    const { nodes } = graph();
    const edge = feed();
    const html = renderToStaticMarkup(createElement(CableInspector, {
      project, edge, nodes, unitSystem: 'imperial', source: nodes.find(n => n.id === edge.source)!.data,
      target: nodes.find(n => n.id === edge.target)!.data, close: () => undefined, remove: () => undefined,
    }));
    expect(html).toContain('Auto · 10 AWG');
    expect(html).toContain('0.411 V drop');
    project.cableGauges = { [id]: 14 };
    const plan = calculateProjectPlan(project, libraries);
    expect(feed().label).toBe('14 AWG');
    expect(plan.validationIssues.some(i => i.code === 'receiver-step-down-wire')).toBe(true);
    expect(renderToStaticMarkup(createElement(AutoStepDownSection, { project, powerPlan: plan.powerPlan }))).toContain('Outputs use project limits');
    project.cableGauges = {};
    project.assumptions.voltageDropLimitPercent = 1;
    expect(feed().data.gauge).toBeUndefined();
    expect(feed().data.inputWire?.warning).toContain('No listed gauge');
    project.runs = [];
    expect(feed().data.gauge).toBeUndefined();
    expect(feed().data.inputWire?.warning).toBeUndefined();
  });

  it('keeps independent generated labels through project reload without changing wiring', () => {
    const project = fixture();
    const props = { project, plan: calculateProjectPlan(project, libraries), libraries, unitSystem: 'metric' as const };
    const original = editorGraph(props);
    const converter = original.nodes.find(n => n.data.kind === 'stepDown')!;
    const supply = original.nodes.find(n => n.data.kind === 'psu')!;
    const saved = projectSchema.parse({ ...project, diagramLabels: { [converter.id]: 'West canopy', [supply.id]: 'Rack B' } });
    const restored = { ...props, project: saved, plan: calculateProjectPlan(saved, libraries) };
    const graph = editorGraph(restored);
    const item = graph.nodes.find(n => n.id === converter.id)!.data;
    expect(item.label).toBe('West canopy');
    expect(graph.nodes.find(n => n.id === supply.id)?.data.label).toBe('Rack B');
    expect(graph.edges.map(e => e.id)).toEqual(original.edges.map(e => e.id));
    expect(renderToStaticMarkup(createElement(HardwareInspector, { ...restored, item, close: () => undefined }))).toContain('value="West canopy"');
    const svg = renderToStaticMarkup(createElement(WiringDiagramSvg, { ...restored, forPrint: true }));
    expect(svg).toContain('West canopy');
    expect(svg).toContain('Rack B');
  });

  it('copies planned hardware without wiring and adds independent branches to either output', () => {
    const project = fixture();
    project.controllers = project.controllers.slice(0, 1);
    project.assumptions.autoStepDown = { ...DEFAULT_AUTO_STEP_DOWN, enabled: true, inputVoltage: 24, outputVoltage: 5, ratedOutputWatts: 80, efficiencyPercent: 95 };
    project.runs = project.runs.map(run => ({ ...run, voltageOverride: 5, powerControllerId: undefined, controllerPowerOutput: undefined, powerDisconnected: true }));
    const store = createAppStore(memoryRepository({ projects: [project], libraries }));
    const current = () => store.getState().projects.find(p => p.id === project.id)!;
    const props = () => ({ project: current(), plan: calculateProjectPlan(current(), libraries), libraries, unitSystem: 'metric' as const });
    const graph = () => editorGraph(props());
    const original = graph().nodes.find(n => n.data.kind === 'stepDown')!;
    const supply = graph().nodes.find(n => n.data.kind === 'psu')!;
    const copy = (node: typeof original) => duplicateDiagramHardware(store.getState(), props(), node, { x: 30, y: 50 }, graph().nodes);
    expect(copy(supply)).toMatch(/^psu:/);
    expect(current().psus[0].psuProductId).toBe(props().plan.powerPlan.psuInstancePlans.find(p => p.psu.id === supply.data.key)?.psu.psuProductId);
    expect(store.getState().undo()).toBe(true);
    expect(current().psus).toHaveLength(0);
    const manual = copy(original)!;
    expect(manual).toMatch(/^stepDown:/);
    const saved = projectSchema.parse(current()).stepDowns![0];
    expect(saved).toMatchObject({ inputVoltage: 24, outputVoltage: 5, ratedOutputWatts: 80, efficiencyPercent: 95 });
    expect(saved.psuInstanceId).toBeUndefined();
    for (const source of [original.id, manual]) {
      for (const run of project.runs) {
        const { nodes, edges } = graph();
        expect(cableGrabAtSocket(edges, source, 'power:1', 'source')).toBeUndefined();
        const connect = connectionAction(current(), nodes, { source, sourceHandle: 'power:1', target: `run:${run.id}`, targetHandle: 'power' });
        expect(connect).toBeDefined();
        connect!(store.getState());
      }
      const stage = props().plan.powerPlan.stepDownPlans.find(s => `stepDown:${s.stepDown.id}` === source)!;
      expect(stage).toMatchObject({ outputWatts: 90, overloaded: true, runIds: ['run-a', 'run-b'] });
      expect(props().plan.validationIssues.some(issue => issue.code === 'missing-step-down')).toBe(false);
      const { nodes, edges } = graph();
      const primary = edges.filter(e => e.source === source && e.target.startsWith('run:') && e.data.kind === 'power' && e.data.injectionKey === undefined);
      expect(edges.some(e => e.source === original.id && e.target === 'controller:a' && e.data.kind === 'power')).toBe(true);
      expect(primary).toHaveLength(2);
      disconnectCable(store.getState(), current(), nodes.find(n => n.id === primary[0].target)!.data, primary[0].data);
      expect(props().plan.powerPlan.stepDownPlans.find(s => `stepDown:${s.stepDown.id}` === source)).toMatchObject({ outputWatts: 45, overloaded: false });
    }
  });

  it('keeps six 90 W strips and their injection taps on two 400 W step downs without overloading 6 A receiver outputs', () => {
    const project = fixture();
    project.controllers = [{ ...project.controllers[2], expandedMode: true, receivers: [1, 2].map(senderPort => ({
      id: `rx-${senderPort}`, label: `Receiver ${senderPort}`, senderPort, receiverProductId: 'rcvr-advatek-pixlite-r4d-s',
    })) }];
    project.assumptions.autoControllerPortMode = 'onePerOutput';
    project.assumptions.autoStepDown!.ratedOutputWatts = 400;
    project.assumptions.autoDistroEnabled = false;
    project.runs = Array.from({ length: 6 }, (_, i) => testRun({
      id: `strip-${i}`, ledProductId: 'led-sk6809-12v-60-rgb-strip',
      injectionModeOverride: 'custom_interval', customInjectionIntervalMeters: 2.5, customInjectionIntervalPixels: 150,
    }));
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.powerPlan.psuGroups).toHaveLength(0);
    expect(plan.powerPlan.stepDownPlans).toMatchObject([
      { receiverIds: ['rx-1'], outputWatts: 360, inputWatts: 400 },
      { receiverIds: ['rx-2'], outputWatts: 180, inputWatts: 200 },
    ]);
    expect(plan.powerPlan.psuInstancePlans.map(p => p.totalWatts)).toEqual([400, 200]);
    expect(plan.powerPlan.receiverPlans.every(board => board.powered && !board.outputOverloaded)).toBe(true);
    const { edges } = editorGraph({ project, plan, libraries, unitSystem: 'metric' });
    project.runs.forEach((run, i) => {
      const stage = plan.powerPlan.stepDownPlans[i < 4 ? 0 : 1];
      const feeds = edges.filter(edge => edge.target === `run:${run.id}` && edge.data.kind === 'power');
      expect(feeds.length).toBeGreaterThan(1);
      expect(feeds.every(edge => edge.source === `stepDown:${stage.stepDown.id}`)).toBe(true);
    });
    const svg = renderToStaticMarkup(createElement(WiringDiagramSvg, { project, plan, libraries, unitSystem: 'metric', forPrint: true }));
    expect(svg.match(/data-step-down-output=/g)).toHaveLength(6);
    expect(svg.match(/data-step-down-injection=/g)).toHaveLength(6);

    project.assumptions.autoStepDown!.ratedOutputWatts = 180;
    project.assumptions.autoDistroEnabled = true;
    const smaller = calculateProjectPlan(project, libraries).powerPlan;
    expect(smaller.stepDownPlans.map(stage => stage.outputWatts)).toEqual([180, 180, 180]);
    expect(smaller.psuGroups).toHaveLength(0);
    expect(smaller.distroPlans).toHaveLength(0);
  });

  it('feeds a 72 W GS8208 strip from the matching expanded R4D-S power output, not a direct PSU', () => {
    const project = fixture();
    const board = { id: 'rx', label: 'Receiver 1', senderPort: 1, receiverProductId: 'rcvr-advatek-pixlite-r4d-s' };
    project.controllers = [{ ...project.controllers[2], expandedMode: true, receivers: [board] }];
    project.assumptions.autoControllerPortMode = 'onePerOutput';
    project.assumptions.autoStepDown!.ratedOutputWatts = 400;
    project.runs = [testRun({ ledProductId: 'led-gs8208-12v-60-dual-data-strip' })];
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.powerPlan.receiverPlans[0].outputs).toMatchObject([{ output: 1, watts: 72, amps: 6 }]);
    expect(plan.powerPlan.stepDownPlans).toMatchObject([{ outputWatts: 72, inputWatts: 80 }]);
    expect(plan.powerPlan.psuGroups).toEqual([]);
    expect(plan.powerPlan.psuInstancePlans).toMatchObject([{ totalWatts: 80, directRunIds: [] }]);
    const { edges } = editorGraph({ project, plan, libraries, unitSystem: 'imperial' });
    expect(edges.filter(e => e.target === 'run:run-1' && e.data.kind === 'power')).toMatchObject([{ source: 'receiver:rx', sourceHandle: 'power:1' }]);
    expect(edges.find(e => e.target === 'receiver:rx' && e.data.kind === 'negative')?.targetHandle).toBe('gnd');
    expect(edges.find(e => e.target === 'receiver:rx' && e.data.kind === 'power')?.targetHandle).toBe('power');
    const svg = renderToStaticMarkup(createElement(WiringDiagramSvg, { project, plan, libraries, unitSystem: 'imperial', forPrint: true }));
    expect(svg).toContain('data-receiver-power-output="rx:1"');
    expect(project.runs[0].powerReceiverId).toBeUndefined();

    project.runs.push({ ...project.runs[0], id: 'second' });
    expect(calculateProjectPlan(project, libraries).powerPlan.receiverPlans[0].outputs.map(o => o.output)).toEqual([1, 2]);
    project.runs[0].lengthMeters = 5.1;
    project.runs[1].powerDisconnected = true;
    const overLimit = calculateProjectPlan(project, libraries).powerPlan;
    expect(overLimit.receiverPlans[0].outputs).toEqual([]);
    expect(overLimit.stepDownPlans[0].runIds).toEqual(['run-1']);
    expect(overLimit.psuGroups).toEqual([]);
    project.runs[0].lengthMeters = 5;
    project.runs[0].psuInstanceId = 'manual';
    const manual = calculateProjectPlan(project, libraries).powerPlan;
    expect(manual.receiverPlans[0].outputs).toEqual([]);
    expect(manual.stepDownPlans[0].runIds).toEqual([]);
  });

  it('connects the T8-S directly to mains and powers its receiver through a separate converter', () => {
    const project = fixture();
    const sender = project.controllers[2];
    const board = { id: 'rx', label: 'Receiver 1', senderPort: 1, receiverProductId: 'rcvr-advatek-pixlite-r2f-s' };
    project.controllers = [{ ...sender, receivers: [board] }];
    project.runs = [{ ...project.runs[0], powerControllerId: undefined, controllerPowerOutput: undefined, powerReceiverId: board.id, receiverPowerOutput: 1 }];
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.powerPlan.stepDownPlans).toMatchObject([{ controllerIds: [], receiverIds: ['rx'], outputWatts: 45, inputWatts: 50 }]);
    expect(plan.powerPlan.receiverPlans).toMatchObject([{ powered: true, inputVoltage: 12 }]);
    expect(plan.powerPlan.psuInstancePlans).toMatchObject([{ totalWatts: 50, stepDownRunIds: ['run-a'] }]);
    expect(plan.bom.lines.find(line => line.item === 'DC step-down converter')?.quantity).toBe(1);
    expect(plan.validationIssues.some(issue => issue.code === 'receiver-power-missing')).toBe(false);
    const { nodes, edges } = editorGraph({ project, plan, libraries, unitSystem: 'metric' });
    const mains = nodes.find(node => node.data.kind === 'mains')!;
    const ac = edges.find(edge => edge.target === 'controller:sender' && edge.data.kind === 'ac')!;
    expect(ac.source).toBe(mains.id);
    expect(mains.data.outputCount).toBeGreaterThanOrEqual(ac.data.output!);
    const converter = `stepDown:${plan.powerPlan.stepDownPlans[0].stepDown.id}`;
    expect(edges.filter(edge => edge.source === converter && edge.target === 'receiver:rx').map(edge => edge.data.kind).sort()).toEqual(['negative', 'power']);
    const svg = renderToStaticMarkup(createElement(WiringDiagramSvg, { project, plan, libraries, unitSystem: 'metric', forPrint: true }));
    expect(svg).toContain('data-receiver-power="rx"');
    expect(svg).toContain('data-controller-ac="sender"');
    expect(svg).not.toContain('data-controller-power="sender"');
    project.disconnectedMains = ['controller:sender'];
    expect(calculateProjectPlan(project, libraries).powerPlan.mains.feeds.find(feed => feed.key === 'controller:sender')?.mainId).toBeUndefined();
  });

  it('shares with a data-only receiver but skips manual, disconnected and voltage-incompatible boards', () => {
    const project = fixture();
    const board = { id: 'rx', label: 'Receiver 1', senderPort: 1, receiverProductId: 'rcvr-advatek-pixlite-r2f-s' };
    project.controllers[2].receivers = [board, { ...board, id: 'manual', senderPort: 2, powerPsuInstanceId: 'pinned' },
      { ...board, id: 'spare', senderPort: undefined }];
    project.assumptions.autoStepDown!.shareControllers = true;
    const power = calculateProjectPlan(project, libraries).powerPlan;
    expect(power.stepDownPlans).toMatchObject([{ receiverIds: ['rx'], controllerIds: ['a', 'b'], outputWatts: 90 }]);
    expect(power.receiverPlans[0].powered).toBe(true);
    project.assumptions.autoStepDown!.outputVoltage = 5;
    project.runs[0] = { ...project.runs[0], powerControllerId: undefined, controllerPowerOutput: undefined, powerReceiverId: board.id, receiverPowerOutput: 1 };
    const incompatible = calculateProjectPlan(project, libraries).powerPlan;
    expect(incompatible.stepDownPlans.flatMap(stage => stage.receiverIds)).toEqual([]);
    expect(incompatible.receiverPlans[0].powered).toBe(false);
  });

  it('plans one converter per controller, leaving the T8-S on AC and no duplicate DC feeds', () => {
    const project = fixture();
    project.assumptions = calculationAssumptionsSchema.parse(project.assumptions);
    const plan = calculateProjectPlan(project, libraries);
    const power = plan.powerPlan;
    expect(power.stepDownPlans.map(stage => stage.controllerIds)).toEqual([['a'], ['b']]);
    expect(power.psuInstancePlans).toHaveLength(2);
    expect(power.mains.feeds.find(feed => feed.key === 'controller:sender')?.mainId).toBeTruthy();
    expect(power.psuGroups).toHaveLength(0);
    expect(power.controllerPlans).toMatchObject([{ powered: true, inputVoltage: 12 }, { powered: true, inputVoltage: 12 }]);
    expect(plan.bom.lines.find(line => line.item === 'DC step-down converter')?.quantity).toBe(2);
    const { edges } = editorGraph({ project, plan, libraries, unitSystem: 'metric' });
    const dc = edges.filter(edge => edge.data.kind === 'power');
    for (const stage of power.stepDownPlans) {
      const converter = `stepDown:${stage.stepDown.id}`;
      expect(dc.filter(edge => edge.target === converter).map(edge => edge.source)).toEqual([`psu:${stage.stepDown.psuInstanceId}`]);
      expect(dc.filter(edge => edge.target === `controller:${stage.controllerIds[0]}`).map(edge => edge.source)).toEqual([converter]);
    }
    expect(project.psus).toEqual([]);
    project.assumptions.autoDistroEnabled = false;
    expect(calculateProjectPlan(project, libraries).powerPlan.stepDownPlans.map(stage => stage.controllerIds)).toEqual([['a'], ['b']]);
    project.assumptions.autoPsuEnabled = false;
    expect(calculateProjectPlan(project, libraries).powerPlan.stepDownPlans).toHaveLength(0);
  });

  it('shares within capacity and accounts for losses once at the PSU and mains', () => {
    const project = fixture();
    project.assumptions.autoPsuScope = 'series';
    project.assumptions.autoPsuSeries = 'HLG';
    project.assumptions.psuMaxLoadFactor = 0.8;
    const settings = project.assumptions.autoStepDown!;
    settings.shareControllers = true;
    const power = calculateProjectPlan(project, libraries).powerPlan;
    expect(power.stepDownPlans).toMatchObject([{ sourceVoltage: 48, outputVoltage: 12, outputWatts: 90, controllerIds: ['a', 'b'] }]);
    expect(power.psuInstancePlans).toMatchObject([{ totalWatts: 100, product: { voltage: 48, modelNumber: 'HLG-150H-48', wattage: 153.6 } }]);
    expect(power.mains.feeds.find(feed => feed.key.startsWith('instance:'))?.dcWatts).toBeCloseTo(100);
    settings.ratedOutputWatts = 80;
    expect(calculateProjectPlan(project, libraries).powerPlan.stepDownPlans).toHaveLength(2);
  });

  it('respects manual power, incompatible loads and missing input supplies', () => {
    const project = fixture();
    project.controllers[0].powerDisconnected = true;
    const settings = project.assumptions.autoStepDown!;
    settings.inputVoltage = 24;
    settings.outputVoltage = 5;
    expect(calculateProjectPlan(project, libraries).powerPlan.skippedStepDownControllerIds).toEqual(['b']);
    project.runs[1].voltageOverride = 5;
    expect(calculateProjectPlan(project, libraries).powerPlan.stepDownPlans).toMatchObject([{ sourceVoltage: 24, outputVoltage: 5, outputAmps: 9 }]);
    const missing = calculateProjectPlan(project, { ...libraries, powerSupplies: [] });
    expect(missing.validationIssues.some(issue => issue.code === 'step-down-input-missing')).toBe(true);
    expect(missing.powerPlan.controllerPlans[1].powered).toBe(false);
  });
});
