import { describe, expect, it } from 'vitest';
import type { Run } from '../../types/models';
import { projectSchema } from '../../types/schemas';
import { calculateProjectPlan } from '../index';
import { calculateRunLoad } from '../load';
import { sizePowerNetwork } from '../powerNetwork';
import { calculateRunPowerPlan, recommendFuse } from '../powerPlan';
import { ledProduct, psuProduct, testLibraries, testProject, testRun } from './helpers';

const led = ledProduct({ voltage: 12, stripResistanceOhmsPerMeter: 0.02 });
const supply = psuProduct({ id: 'supply', voltage: 12, wattage: 500 });
const libraries = testLibraries({ leds: [led], powerSupplies: [supply] });
const tap = 'manual:1.524';

function rings(injected: boolean, gauges?: number[]) {
  return [0, 1, 2].map(i => testRun({
    id: `ring-${i + 1}`, name: `Ring ${i + 1}`, powerFromRunId: i ? `ring-${i}` : undefined,
    distroInstanceId: i ? undefined : 'board',
    inputMode: 'pixels', pixelCount: 153, lengthMeters: 1.524, feedWireLengthMeters: 1.524,
    wattageMode: 'custom', customWattsPerPixel: 40.9 / 153, feedWireGaugeAwg: gauges?.[i],
    injectionModeOverride: 'manual', manualInjectionPositionsMeters: i === 2 && injected ? [1.524] : undefined,
  }));
}

function planFor(runs: Run[]) {
  return calculateProjectPlan(testProject({
    controllers: [], runs, bomIncludedCategories: ['wire', 'fuse'],
    distros: [{ id: 'board', label: 'Board', distroLibraryId: 'distro-1', psuProductId: supply.id }],
  }), libraries);
}

describe('distributed DC rail and separately fused feeds', () => {
  it('keeps a reserved tap beyond the physical board unpowered, sizing the connected input alone', () => {
    const project = testProject({ controllers: [], runs: rings(true), bomIncludedCategories: ['wire', 'fuse'],
      distros: [{ id: 'board', label: 'Board', distroLibraryId: 'distro-1', psuProductId: supply.id }] });
    const plan = calculateProjectPlan(project, { ...libraries, distros: [{ ...libraries.distros[0], outputCount: 1 }] });
    const board = plan.powerPlan.distroPlans[0];
    expect(board.outputAssignments).toHaveLength(2);
    expect(board.outputAssignments[0].amps).toBeCloseTo(10.225, 6);
    expect(board.outputAssignments[1]).toMatchObject({ output: 2, kind: 'injection', amps: 0, unverified: true });
    expect(board.outputOverloaded).toBe(true);
    expect(plan.powerPlan.runPowerPlans[0].circuit?.input.wire.awg).toBe(14);
    expect(plan.powerPlan.runPowerPlans[2].circuit?.injections[tap]).toBeUndefined();
    expect(plan.bom.lines.filter(line => line.category === 'fuse').reduce((sum, line) => sum + line.quantity, 0)).toBe(3);
    expect(plan.validationIssues.some(issue => issue.code === 'distro-output-count-exceeded')).toBe(true);
  });

  it('keeps distro pins for repair without crediting an unavailable supply or return', () => {
    const board = { id: 'board', label: 'Board', distroLibraryId: 'distro-1' };
    const project = testProject({ controllers: [], runs: rings(true), bomIncludedCategories: ['wire', 'fuse'], distros: [board] });
    const withSupply = { ...board, psuProductId: supply.id };
    for (const wiring of [
      {},
      { distros: [{ ...board, psuProductId: 'missing' }] },
      { distros: [{ ...board, autoSupply: { groupId: 'voltage:5', voltage: 5 as const } }] },
      { distros: [withSupply], disconnectedMains: ['distro:board'] },
      { distros: [withSupply], dcReturns: { [JSON.stringify(['distro:board', null])]: null } },
    ]) {
      const plan = calculateProjectPlan({ ...project, ...wiring }, libraries);
      expect(plan.powerPlan.runPowerPlans.every(p => p.noFeed && !p.circuit)).toBe(true);
      const boardPlan = plan.powerPlan.distroPlans[0];
      expect(boardPlan.outputAssignments).toHaveLength(2);
      expect(boardPlan.outputAssignments.every(output => output.unverified && !output.amps)).toBe(true);
      expect(boardPlan.totalWatts).toBeCloseTo(122.7);
      expect(plan.validationIssues).toContainEqual(expect.objectContaining({ code: 'manual-injection-unwired', runId: 'ring-3' }));
      expect(plan.bom.lines.some(l => l.category === 'wire' || l.category === 'fuse')).toBe(false);
    }
    const wrong = calculateProjectPlan({ ...project, distros: [withSupply] }, { ...libraries, powerSupplies: [{ ...supply, voltage: 5 }] });
    expect(wrong.powerPlan.runPowerPlans[2].circuit).toBeUndefined();
    expect(wrong.validationIssues.some(i => i.code === 'distro-psu-voltage-mismatch')).toBe(true);
  });

  it('requires a real, powered and voltage-matched source for direct and converter-fed taps', () => {
    const runs = rings(true);
    runs[0].distroInstanceId = undefined;
    runs[0].psuInstanceId = 's';
    const project = testProject({ controllers: [], runs, psus: [{ id: 's', label: 'Source', psuProductId: supply.id }] });
    const tail = (voltage: 5 | 12 | 24 | 48) => calculateProjectPlan(project, {
      ...libraries, powerSupplies: [{ ...supply, voltage }],
    }).powerPlan.runPowerPlans[2];
    expect(tail(12).circuit?.injections[tap].amps).toBeCloseTo(5.1125);
    expect(tail(5).noFeed).toBe(true);
    project.disconnectedMains = ['instance:s'];
    expect(tail(12).noFeed).toBe(true);
    project.disconnectedMains = undefined;
    runs[0].psuInstanceId = undefined;
    runs[0].powerStepDownId = 'sd';
    project.stepDowns = [{ id: 'sd', label: 'Step Down', inputVoltage: 48, outputVoltage: 12, ratedOutputWatts: 200, efficiencyPercent: 90 }];
    expect(tail(48).noFeed).toBe(true);
    project.stepDowns[0].psuInstanceId = 's';
    expect(tail(24).noFeed).toBe(true);
    expect(tail(48).circuit?.injections[tap].amps).toBeCloseTo(5.1125);
    project.disconnectedMains = ['instance:s'];
    expect(tail(48).noFeed).toBe(true);
  });

  it('matches a two-end loop balance at fixed gauges, including reverse flow and voltage recovery', () => {
    const runs = rings(true, [14, 20, 22]);
    const { powerPlan, bom } = planFor(runs);
    const [head, middle, tail] = powerPlan.runPowerPlans;
    const end = tail.circuit!.injections[tap];
    // Sum I*R around the loop. Each strip carries its entering current minus half
    // a ring on average; each jumper sees one additional whole ring deducted.
    const i = 40.9 / 12, r = 0.02 * 1.524;
    const main = i * (4.5 * r + 0.1015 + 2 * 0.1614 + 3 * 0.1614)
      / (0.02525 + 3 * r + 0.1015 + 0.1614 + 0.1614);
    expect(head.chainInputAmps).toBeCloseTo(main, 8);
    expect(middle.chainInputAmps).toBeCloseTo(main - i, 8);
    expect(tail.chainInputAmps).toBeCloseTo(main - 2 * i, 8);
    expect(tail.chainInputAmps).toBeLessThan(0);
    expect(end.amps).toBeCloseTo(3 * i - main, 8);
    expect(end.endVoltage).toBeCloseTo(11.412963, 6);
    expect(tail.circuit!.input.endVoltage).toBeCloseTo(11.354046, 6);
    expect(middle.circuit!.worstPositionMeters).toBeCloseTo(1.421684, 6);
    expect(middle.voltageDrop.totalDropVolts).toBeCloseTo(0.683121, 6);
    expect(tail.voltageDrop.totalDropVolts).toBeLessThan(middle.voltageDrop.totalDropVolts);
    expect(head.fuse.recommendedAmps).toBe(10);
    expect(end.fuse.recommendedAmps).toBe(5);
    const [board] = powerPlan.distroPlans;
    expect(board.outputAssignments).toHaveLength(2);
    expect(board.outputAssignments[0].amps).toBeCloseTo(main, 8);
    expect(board.outputAssignments[1].amps).toBeCloseTo(3 * i - main, 8);
    expect(board.totalAmps).toBeCloseTo(3 * i, 8);
    expect(bom.lines.find(line => line.id === 'wire:22')?.quantity).toBe(4);
    expect(bom.lines.find(line => line.id === 'fuse:5')?.quantity).toBe(2);
    expect(bom.lines.find(line => line.id === 'fuse:1')?.quantity).toBe(1);

    runs[2].injectionLengthsMeters = { [tap]: 6.096 };
    const longer = planFor(runs).powerPlan.runPowerPlans;
    expect(longer[0].chainInputAmps).toBeGreaterThan(main);
    expect(longer[2].circuit!.injections[tap].amps).toBeLessThan(end.amps);
  });

  it('sizes the two inputs independently at normal load and the default 5% limit', () => {
    const one = planFor(rings(false)).powerPlan.runPowerPlans[0];
    expect(one.chainInputAmps).toBeCloseTo(10.225, 8);
    expect(one.recommendedWire.awg).toBe(14);
    expect(one.fuse.recommendedAmps).toBe(15);
    const plan = planFor(rings(true));
    const [head, middle, tail] = plan.powerPlan.runPowerPlans;
    for (const feed of [head.circuit!.input, tail.circuit!.injections[tap]]) {
      expect(feed.amps).toBeCloseTo(5.1125, 8);
      expect(feed.wire.awg).toBe(16);
      expect(feed.fuse.recommendedAmps).toBe(7.5);
      expect(feed.wire.ampacityAmps).toBeGreaterThanOrEqual(feed.fuse.recommendedAmps);
    }
    expect(middle.circuit!.worstPositionMeters).toBeCloseTo(0.762, 8);
    expect(middle.voltageDrop.totalDropVolts).toBeCloseTo(0.59724225, 8);
    expect(plan.validationIssues.some(issue => issue.code === 'voltage-drop')).toBe(false);
    expect(plan.powerPlan.distroPlans[0].outputOverloaded).toBe(false);
    expect(plan.validationIssues.some(issue => issue.code.startsWith('power-feed-loss'))).toBe(false);
  });

  it('handles zero-length cables and multiple ideal taps without adding resistance', () => {
    const [power] = planFor([testRun({
      inputMode: 'pixels', pixelCount: 100, lengthMeters: 4, wattageMode: 'custom', customWattsPerPixel: 0.96,
      injectionModeOverride: 'manual', manualInjectionPositionsMeters: [2, 4], feedWireLengthMeters: 0,
    })]).powerPlan.runPowerPlans;
    expect(power.chainInputAmps).toBeCloseTo(2, 8);
    expect(power.circuit!.injections['manual:2'].amps).toBeCloseTo(4, 8);
    expect(power.circuit!.injections['manual:4'].amps).toBeCloseTo(2, 8);
    expect(power.voltageDrop.totalDropVolts).toBeCloseTo(0.02, 8);
  });

  it.each([
    ['start', 0.5, 4], ['end', 0.5, 0], ['center', 0.125, 4], ['both', 0.125, 2],
  ] as const)('agrees with the uniform-load solution for %s feeding', (feedPosition, factor, lowPoint) => {
    const run = testRun({
      lengthMeters: 4, feedPosition, feedWireLengthMeters: 0, injectionModeOverride: 'manual',
      powerInputAtInjection: feedPosition === 'end', manualInjectionPositionsMeters: feedPosition === 'end' ? [4] : [],
    });
    const load = calculateRunLoad(run, led);
    const power = calculateRunPowerPlan(run, led, load, testProject().assumptions);
    const [result] = sizePowerNetwork([{ run, power, lengthMeters: 4, ohmsPerMeter: 0.02, includeTaps: true }],
      0.3, (amps, awg) => recommendFuse(amps, 1.25, awg))!;
    expect(result.voltageDrop.totalDropVolts).toBeCloseTo(load.amps * 4 * 0.02 * factor, 8);
    expect(result.circuit!.worstPositionMeters).toBeCloseTo(lowPoint, 8);
    expect(result.circuit!.injections).toEqual({});
  });

  it('round-trips independent gauges and keeps a legacy manual override until explicitly changed', () => {
    const runs = rings(true, [14, 20, 22]);
    expect(planFor(runs).powerPlan.runPowerPlans[2].circuit!.injections[tap].wire.awg).toBe(22);
    runs[2].injectionGaugesAwg = { [tap]: 18 };
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(testProject({ runs }))));
    const tail = planFor(saved.runs).powerPlan.runPowerPlans[2];
    expect(tail.circuit!.input.wire.awg).toBe(22);
    expect(tail.circuit!.injections[tap].wire.awg).toBe(18);
    expect(tail.circuit!.injections[tap].amps).toBeGreaterThan(3.64);
    expect(runs[2].feedWireGaugeAwg).toBe(22);
  });

  it('does not credit or purchase taps without a matching source', () => {
    const run = testRun({
      inputMode: 'pixels', pixelCount: 100, wattageMode: 'custom', customWattsPerPixel: 1.44,
      feedWireLengthMeters: 1, injectionModeOverride: 'manual', manualInjectionPositionsMeters: [5],
    });
    const project = testProject({ controllers: [], runs: [run], bomIncludedCategories: ['wire', 'fuse'] });
    const plan = calculateProjectPlan(project, { ...libraries, powerSupplies: [] });
    const [power] = plan.powerPlan.runPowerPlans;
    expect(power).toMatchObject({ noFeed: true, amps: 12, fuse: { recommendedAmps: 15 } });
    expect(power.circuit).toBeUndefined();
    expect(plan.validationIssues.some(i => i.code === 'manual-injection-unwired')).toBe(true);
    expect(plan.bom.lines.some(l => l.category === 'wire' || l.category === 'fuse')).toBe(false);
  });

  it('does not treat a downstream run on an unwired chain as independently fed', () => {
    const runs = rings(true);
    runs[0].powerDisconnected = true;
    runs[0].distroInstanceId = undefined;
    const plan = planFor(runs);
    expect(plan.powerPlan.runPowerPlans.every(p => p.noFeed && !p.circuit)).toBe(true);
    expect(plan.bom.lines.some(l => l.category === 'wire' || l.category === 'fuse')).toBe(false);
  });
});
