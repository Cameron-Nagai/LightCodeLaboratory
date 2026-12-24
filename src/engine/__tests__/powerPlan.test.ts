import { describe, expect, it } from 'vitest';
import { DEFAULT_ASSUMPTIONS, WIRE_SPECS } from '../constants';
import { calculateProjectPlan } from '../index';
import { calculateDataPlan } from '../dataPlan';
import { calculateRunLoad } from '../load';
import { calculateDistroPlans, calculateInjectionPoints, calculateMainsSummary, calculatePsuInstancePlans, calculateVoltageDrop, recommendFuse, recommendWireGauge, sizePowerSupplies, type RunPowerPlan } from '../powerPlan';
import { controllerProduct, distroProduct, ledProduct, psuProduct, testLibraries, testProject, testRun } from './helpers';

function powerStub(runId: string, voltage: 5 | 12 | 24, watts: number): RunPowerPlan {
  return {
    runId,
    voltage,
    watts,
    amps: watts / voltage,
    voltageDrop: { feedDropVolts: 0, stripDropVolts: 0, totalDropVolts: 0, dropPercent: 0, limitVolts: 1, exceedsLimit: false },
    recommendedWire: { awg: 18, feedDropVolts: 0, ampacityAmps: 10, exceedsMaxGauge: false },
    fuse: { recommendedAmps: 5, exactRequiredAmps: 5, exceedsWireAmpacity: false },
    injection: { modeUsed: 'common_rule', injectionCount: 0, intervalMeters: 1, intervalPixels: 1, positionsMeters: [], pixelPositions: [], pointKeys: [], feedDropExceedsBudget: false },
  };
}

describe('calculateVoltageDrop', () => {
  it('calculates round-trip feed drop plus triangular end-fed strip drop', () => {
    const result = calculateVoltageDrop(2, 10, 18, 10, 0.02, 'start', 12);
    expect(result.feedDropVolts).toBeCloseTo(0.8379, 4);
    expect(result.stripDropVolts).toBeCloseTo(0.2, 4);
    expect(result.totalDropVolts).toBeCloseTo(1.0379, 4);
  });

  it('treats start and end feed equivalently', () => {
    const start = calculateVoltageDrop(2, 10, 18, 10, 0.02, 'start', 12);
    const end = calculateVoltageDrop(2, 10, 18, 10, 0.02, 'end', 12);
    expect(end.totalDropVolts).toBeCloseTo(start.totalDropVolts);
  });

  it('reduces worst strip drop for center and both-end feeding', () => {
    const start = calculateVoltageDrop(2, 10, 18, 10, 0.02, 'start', 12);
    const center = calculateVoltageDrop(2, 10, 18, 10, 0.02, 'center', 12);
    const both = calculateVoltageDrop(2, 10, 18, 10, 0.02, 'both', 12);
    expect(center.stripDropVolts).toBeCloseTo(start.stripDropVolts / 4);
    expect(both.stripDropVolts).toBeCloseTo(start.stripDropVolts / 4);
  });

  it('uses a fixed 0.5V budget for 5V and 5% for 12V/24V', () => {
    expect(calculateVoltageDrop(0, 0, 18, 0, 0, 'start', 5).limitVolts).toBeCloseTo(0.5);
    expect(calculateVoltageDrop(0, 0, 18, 0, 0, 'start', 12).limitVolts).toBeCloseTo(0.6);
    expect(calculateVoltageDrop(0, 0, 18, 0, 0, 'start', 24).limitVolts).toBeCloseTo(1.2);
  });
});

describe('recommendWireGauge and recommendFuse', () => {
  it('uses metric copper resistance, one-way length, and fuse limits independently of AWG', () => {
    // 5 A on 10 m of 2.5 mm² flexible copper: 20 m loop at 7.98 ohms/km.
    const choice = recommendWireGauge(5, 10, 24, 0.8, 0, 'metric');
    expect(choice.awg).toBe('mm2:2.5');
    expect(choice.feedDropVolts).toBeCloseTo(0.798, 8);
    expect(recommendWireGauge(5, 10, 24, 0.79, 0, 'metric').awg).toBe('mm2:4');
    expect(recommendWireGauge(5, 10, 24, 0.8, 20, 'metric').awg).toBe('mm2:4');
    expect(recommendFuse(5, 4, 'mm2:2.5').exceedsWireAmpacity).toBe(true);
    expect(recommendWireGauge(5, 1000, 24, 0.1, 0, 'metric')).toMatchObject({ awg: 'mm2:50', exceedsMaxGauge: true });
    expect(calculateVoltageDrop(5, 10, 'mm2:10', 0, 0, 'start', 24).feedDropVolts).toBeCloseTo(0.191);
    expect(calculateVoltageDrop(5, 10, 10, 0, 0, 'start', 24).feedDropVolts).toBeCloseTo(0.328);
  });

  it('sizes a standalone feed for the configured fuse and flags fuses beyond the wire table', () => {
    const project = testProject({ runs: [testRun({
      inputMode: 'pixels', pixelCount: 100, wattageMode: 'custom', customWattsPerPixel: 0.84, feedWireLengthMeters: 0.1,
      injectionModeOverride: 'manual',
    })] });
    const libraries = testLibraries({ leds: [ledProduct({ voltage: 12 })] });
    const feed = () => calculateProjectPlan(project, libraries).powerPlan.runPowerPlans[0];
    project.assumptions.fuseMultiplier = 1.5;
    expect(feed()).toMatchObject({ recommendedWire: { awg: 14 }, fuse: { recommendedAmps: 15, exceedsWireAmpacity: false } });
    project.runs[0].pixelCount = 400;
    expect(feed()).toMatchObject({ recommendedWire: { awg: 8, exceedsMaxGauge: true }, fuse: { recommendedAmps: 50, exceedsWireAmpacity: true } });
  });

  it('selects the smallest conductor satisfying both ampacity and drop', () => {
    const result = recommendWireGauge(4, 1, 12, 0.25);
    expect(result.awg).toBe(18);
    expect(result.exceedsMaxGauge).toBe(false);
  });

  it('respects ampacity even when voltage drop would allow smaller wire', () => {
    expect(recommendWireGauge(11, 0.1, 12, 1).awg).toBe(16);
  });

  it('upsizes wire for long feeds and flags loads beyond 8 AWG', () => {
    expect(recommendWireGauge(5, 20, 12, 0.5).awg).toBe(8);
    const impossible = recommendWireGauge(45, 1, 12, 1);
    expect(impossible.awg).toBe(8);
    expect(impossible.exceedsMaxGauge).toBe(true);
  });

  it('uses exact NEC Chapter 9 resistance ordering data', () => {
    expect(WIRE_SPECS.map((spec) => [spec.awg, spec.ohmsPer1000Ft])).toEqual([
      [22, 16.14], [20, 10.15], [18, 6.385], [16, 4.016], [14, 2.525], [12, 1.588], [10, 0.999], [8, 0.628],
    ]);
  });

  it('rounds fuse size up to the next standard rating', () => {
    expect(recommendFuse(4, 1.25, 18)).toMatchObject({ exactRequiredAmps: 5, recommendedAmps: 5, exceedsWireAmpacity: false });
    expect(recommendFuse(4.1, 1.25, 18).recommendedAmps).toBe(7.5);
  });

  it('flags a fuse that does not protect the feed wire', () => {
    expect(recommendFuse(9, 1.25, 18)).toMatchObject({ recommendedAmps: 15, exceedsWireAmpacity: true });
  });
});

describe('calculateInjectionPoints', () => {
  const assumptions = { ...DEFAULT_ASSUMPTIONS };

  it('auto mode uses remaining voltage-drop budget and strip electrical limits', () => {
    const product = ledProduct();
    const run = testRun({ inputMode: 'pixels', pixelCount: 480, lengthMeters: 8 });
    const load = calculateRunLoad(run, product);
    const result = calculateInjectionPoints(run, product, load, assumptions, 0.1);
    expect(result.modeUsed).toBe('auto_voltage_drop');
    expect(result.intervalMeters).toBeCloseTo(3.3333, 3);
    expect(result.positionsMeters).toHaveLength(2);
    expect(result.positionsMeters[1]).toBeCloseTo(6.6667, 3);
  });

  it('auto mode caps intervals at product maximum run length', () => {
    const product = ledProduct({ maxRunLengthBeforeInjectionMeters: 2 });
    const run = testRun({ inputMode: 'pixels', pixelCount: 480, lengthMeters: 8 });
    const result = calculateInjectionPoints(run, product, calculateRunLoad(run, product), assumptions, 0.1);
    expect(result.intervalMeters).toBe(2);
    expect(result.injectionCount).toBe(3);
    expect(result.positionsMeters).toEqual([2, 4, 6]);
  });

  it('common rule uses 50/100/200 pixel intervals by voltage', () => {
    const product5 = ledProduct({ voltage: 5 });
    const product12 = ledProduct({ voltage: 12 });
    const product24 = ledProduct({ voltage: 24 });
    const run = testRun({ injectionModeOverride: 'common_rule', inputMode: 'pixels', pixelCount: 300, lengthMeters: 5 });
    expect(calculateInjectionPoints(run, product5, calculateRunLoad(run, product5), assumptions, 0).intervalPixels).toBe(50);
    expect(calculateInjectionPoints(run, product12, calculateRunLoad(run, product12), assumptions, 0).intervalPixels).toBe(100);
    expect(calculateInjectionPoints(run, product24, calculateRunLoad(run, product24), assumptions, 0).intervalPixels).toBe(200);
  });

  it('custom interval supports pixels', () => {
    const product = ledProduct();
    const run = testRun({ injectionModeOverride: 'custom_interval', customInjectionIntervalPixels: 30, inputMode: 'pixels', pixelCount: 300, lengthMeters: 5 });
    const result = calculateInjectionPoints(run, product, calculateRunLoad(run, product), assumptions, 0);
    expect(result.intervalPixels).toBe(30);
    expect(result.intervalMeters).toBeCloseTo(0.5);
    expect(result.injectionCount).toBe(9);
  });

  it('custom interval supports metres from project assumptions', () => {
    const product = ledProduct();
    const run = testRun({ injectionModeOverride: 'custom_interval', inputMode: 'pixels', pixelCount: 300, lengthMeters: 5 });
    const result = calculateInjectionPoints(run, product, calculateRunLoad(run, product), { ...assumptions, customInjectionIntervalMeters: 1 }, 0);
    expect(result.intervalMeters).toBe(1);
    expect(result.intervalPixels).toBe(60);
    expect(result.injectionCount).toBe(4);
  });

  it('merges measured taps with interval suggestions without doubling the same pixel', () => {
    const product = ledProduct();
    const run = testRun({ injectionModeOverride: 'custom_interval', customInjectionIntervalMeters: 2, manualInjectionPositionsMeters: [5, 2, 0.5, 6], omittedInjectionPixels: [120] });
    const result = calculateInjectionPoints(run, product, calculateRunLoad(run, product), assumptions, 0);
    expect(result.positionsMeters).toEqual([0.5, 2, 4, 5]);
    expect(result.pixelPositions).toEqual([30, 120, 240, 300]);
    expect(result.pointKeys).toEqual(['manual:0.5', 'manual:2', 240, 'manual:5']);
  });

  it('suppresses only the duplicate end tap while primary power enters through end injection', () => {
    const product = ledProduct();
    const run = testRun({
      injectionModeOverride: 'custom_interval', customInjectionIntervalMeters: 2,
      manualInjectionPositionsMeters: [5, 1], feedPosition: 'end', powerInputAtInjection: true,
    });
    const result = calculateInjectionPoints(run, product, calculateRunLoad(run, product), assumptions, 0);
    expect(result.positionsMeters).toEqual([1, 2, 4]);
    expect(result.pointKeys).toEqual(['manual:1', 120, 240]);
    expect(run.manualInjectionPositionsMeters).toEqual([5, 1]);
  });

  it('suppresses an automatic tap whose physical pixel is the end pixel even when its nominal key differs', () => {
    const product = ledProduct({ pixelsPerUnit: 50 });
    const run = testRun({
      inputMode: 'pixels', pixelCount: 10, lengthMeters: 12,
      injectionModeOverride: 'custom_interval', customInjectionIntervalMeters: 1,
      feedPosition: 'end', powerInputAtInjection: true,
    });
    const result = calculateInjectionPoints(run, product, calculateRunLoad(run, product), assumptions, 0);
    expect(result.positionsMeters).toContain(10);
    expect(result.positionsMeters).not.toContain(11);
  });

  it('retains explicit taps even when auto sizing cannot find a positive interval, or when manual-only is selected', () => {
    const product = ledProduct();
    const run = testRun({ manualInjectionPositionsMeters: [1.5, 3.25] });
    const load = calculateRunLoad(run, product);
    expect(calculateInjectionPoints(run, product, load, assumptions, 1)).toMatchObject({ positionsMeters: [1.5, 3.25], feedDropExceedsBudget: true });
    expect(calculateInjectionPoints({ ...run, injectionModeOverride: 'manual' }, product, load, assumptions, 0)).toMatchObject({ modeUsed: 'manual', positionsMeters: [1.5, 3.25], feedDropExceedsBudget: false });
  });
  it('separates physical tap distances when explicit length differs from nominal pixel density', () => {
    const product = ledProduct({ pixelsPerUnit: 50 });
    const run = testRun({ inputMode: 'pixels', pixelCount: 120, lengthMeters: 12, injectionModeOverride: 'custom_interval', customInjectionIntervalMeters: 5, manualInjectionPositionsMeters: [2.4384, 5.02, 9.144] });
    const result = calculateInjectionPoints(run, product, calculateRunLoad(run, product), assumptions, 0);
    expect(result.positionsMeters).toEqual([2.4384, 5, 5.02, 9.144, 10]);
    expect(result.pointKeys).toEqual(['manual:2.4384', 250, 'manual:5.02', 'manual:9.144', 500]);
    run.manualInjectionPositionsMeters = [4.99];
    const overlap = calculateInjectionPoints(run, product, calculateRunLoad(run, product), assumptions, 0);
    expect(overlap.positionsMeters).toEqual([4.99, 10]);
    expect(overlap.pointKeys).toEqual([250, 500]);
  });
});

describe('sizePowerSupplies', () => {
  const supplies = [
    psuProduct({ id: 'psu-100', wattage: 100, price: 20 }),
    psuProduct({ id: 'psu-200', wattage: 200, price: 35, modelNumber: 'LRS-200-5' }),
  ];
  const libraries = { leds: [], controllers: [], powerSupplies: supplies, distros: [], receivers: [], accessories: [] };

  it('selects the cheapest supply combination respecting the 80% load factor', () => {
    const groups = sizePowerSupplies([powerStub('run-a', 5, 150)], libraries, DEFAULT_ASSUMPTIONS);
    expect(groups[0].powerSupply?.id).toBe('psu-200');
    expect(groups[0].count).toBe(1);
    expect(groups[0].loadPercent).toBeCloseTo(75);
    expect(groups[0].overloaded).toBe(false);
  });

  it('uses multiple supplies when one cannot stay below the continuous-load factor', () => {
    const groups = sizePowerSupplies([powerStub('run-a', 5, 70), powerStub('run-b', 5, 60), powerStub('run-c', 5, 40)], libraries, DEFAULT_ASSUMPTIONS);
    expect(groups).toHaveLength(3);
    expect(groups.every((group) => group.powerSupply?.id === 'psu-100' && group.count === 1 && !group.overloaded)).toBe(true);
    expect(groups.map((group) => group.runIds)).toEqual([['run-a'], ['run-b'], ['run-c']]);
  });

  it('detects mixed voltages in a manual PSU group', () => {
    const runs = [testRun({ id: 'run-a', psuGroupId: 'shared' }), testRun({ id: 'run-b', psuGroupId: 'shared' })];
    const groups = sizePowerSupplies([powerStub('run-a', 5, 20), powerStub('run-b', 12, 20)], libraries, DEFAULT_ASSUMPTIONS, runs);
    expect(groups).toHaveLength(1);
    expect(groups[0].mixedVoltage).toBe(true);
    expect(groups[0].reason).toMatch(/mixed voltages/i);
  });

  it('honors series and IP preferences when candidates exist', () => {
    const preferredLibraries = {
      ...libraries,
      powerSupplies: [
        ...supplies,
        psuProduct({ id: 'psu-hlg', series: 'HLG', ipRating: 'IP67', wattage: 240, price: 80 }),
      ],
    };
    const groups = sizePowerSupplies([powerStub('run-a', 5, 100)], preferredLibraries, { ...DEFAULT_ASSUMPTIONS, preferredPsuSeries: 'HLG', preferredPsuIpRating: 'IP67' });
    expect(groups[0].powerSupply?.id).toBe('psu-hlg');
  });

  it('excludes distro-powered runs so their load is not double-counted', () => {
    const runs = [testRun({ id: 'run-a' }), testRun({ id: 'run-b' })];
    const groups = sizePowerSupplies([powerStub('run-a', 5, 100), powerStub('run-b', 5, 50)], libraries, DEFAULT_ASSUMPTIONS, runs, new Set(['run-a']));
    expect(groups).toHaveLength(1);
    expect(groups[0].runIds).toEqual(['run-b']);
    expect(groups[0].groupWatts).toBe(50);
  });
});

describe('calculateDistroPlans', () => {
  const psu = psuProduct({ id: 'psu-300-5', voltage: 5, wattage: 300 });
  const distro = distroProduct();
  const libraries = testLibraries({ powerSupplies: [psu], distros: [distro] });

  function projectWithDistro(runs: ReturnType<typeof testRun>[], distroOverrides: Record<string, unknown> = {}) {
    return testProject({
      distros: [{ id: 'distro-instance-1', distroLibraryId: distro.id, label: 'Distro A', psuProductId: psu.id, ...distroOverrides }],
      runs,
    });
  }

  function injectedPower(runId: string, voltage: 5 | 12 | 24, watts: number, injectionCount: number): RunPowerPlan {
    const stub = powerStub(runId, voltage, watts);
    return {
      ...stub,
      injection: { ...stub.injection, injectionCount, pixelPositions: Array.from({ length: injectionCount }, (_, index) => (index + 1) * 100) },
    };
  }

  it('reserves injection outputs without assuming a current split on an unsolved plan', () => {
    const runs = [testRun({ id: 'run-a', distroInstanceId: 'distro-instance-1' })];
    const project = projectWithDistro(runs);
    const [plan] = calculateDistroPlans([injectedPower('run-a', 5, 45, 2)], project, libraries);
    expect(plan.outputAssignments).toHaveLength(3);
    expect(plan.outputAssignments.map((output) => [output.output, output.kind])).toEqual([[1, 'primary'], [2, 'injection'], [3, 'injection']]);
    expect(plan.outputAssignments.map((output) => output.amps)).toEqual([9, 0, 0]);
    expect(plan.outputAssignments.every((output) => output.unverified)).toBe(true);
    expect(plan.outputCountRequired).toBe(3);
    expect(plan.outputCountExceeded).toBe(false);
  });

  it('ignores runs assigned to other distros or no distro', () => {
    const runs = [
      testRun({ id: 'run-a', distroInstanceId: 'distro-instance-1' }),
      testRun({ id: 'run-b' }),
      testRun({ id: 'run-c', distroInstanceId: 'other-distro' }),
    ];
    const project = projectWithDistro(runs);
    const [plan] = calculateDistroPlans([powerStub('run-a', 5, 25), powerStub('run-b', 5, 25), powerStub('run-c', 5, 25)], project, libraries);
    expect(plan.runIds).toEqual(['run-a']);
    expect(plan.totalWatts).toBe(25);
  });

  it('uses the lower of continuous board amps and combined input terminal ratings', () => {
    const runs = [testRun({ id: 'run-a', distroInstanceId: 'distro-instance-1' })];
    const project = projectWithDistro(runs);
    const [plan] = calculateDistroPlans([powerStub('run-a', 5, 25)], project, libraries);
    expect(plan.inputLimitAmps).toBe(50);
    const limitedLibraries = testLibraries({ powerSupplies: [psu], distros: [distroProduct({ inputCount: 1, inputMaxAmps: 20 })] });
    const [limited] = calculateDistroPlans([powerStub('run-a', 5, 25)], project, limitedLibraries);
    expect(limited.inputLimitAmps).toBe(20);
  });

  it('flags input overload beyond the continuous board rating', () => {
    const runs = [testRun({ id: 'run-a', distroInstanceId: 'distro-instance-1' })];
    const project = projectWithDistro(runs);
    const [plan] = calculateDistroPlans([injectedPower('run-a', 5, 300, 5)], project, libraries);
    expect(plan.totalAmps).toBeCloseTo(60);
    expect(plan.inputOverloaded).toBe(true);
    expect(plan.inputLoadPercent).toBeCloseTo(120);
  });

  it('flags outputs exceeding count and per-output current ratings', () => {
    const runs = [testRun({ id: 'run-a', distroInstanceId: 'distro-instance-1' })];
    const project = projectWithDistro(runs);
    const smallLibraries = testLibraries({ powerSupplies: [psu], distros: [distroProduct({ outputCount: 2 })] });
    const [counted] = calculateDistroPlans([injectedPower('run-a', 5, 15, 2)], project, smallLibraries);
    expect(counted.outputCountRequired).toBe(3);
    expect(counted.outputCountExceeded).toBe(true);

    const [overAmped] = calculateDistroPlans([powerStub('run-a', 5, 60)], project, libraries);
    expect(overAmped.maxEstimatedOutputAmps).toBeCloseTo(12);
    expect(overAmped.outputOverloaded).toBe(true);
  });

  it('computes feeding PSU load and flags overload beyond the continuous-load factor', () => {
    const runs = [testRun({ id: 'run-a', distroInstanceId: 'distro-instance-1' })];
    const project = projectWithDistro(runs);
    const [ok] = calculateDistroPlans([powerStub('run-a', 5, 200)], project, libraries);
    expect(ok.psuLoadPercent).toBeCloseTo(66.667, 2);
    expect(ok.psuOverloaded).toBe(false);
    const [over] = calculateDistroPlans([powerStub('run-a', 5, 270)], project, libraries);
    expect(over.psuLoadPercent).toBeCloseTo(90);
    expect(over.psuOverloaded).toBe(true);
  });

  it('detects mixed voltages, unsupported voltages, and PSU voltage mismatches', () => {
    const runs = [
      testRun({ id: 'run-a', distroInstanceId: 'distro-instance-1' }),
      testRun({ id: 'run-b', distroInstanceId: 'distro-instance-1' }),
    ];
    const project = projectWithDistro(runs);
    const [mixed] = calculateDistroPlans([powerStub('run-a', 5, 25), powerStub('run-b', 12, 25)], project, libraries);
    expect(mixed.mixedVoltage).toBe(true);
    expect(mixed.voltage).toBeUndefined();

    const fiveOnlyLibraries = testLibraries({ powerSupplies: [psu], distros: [distroProduct({ supportedVoltages: [5] })] });
    const runs12 = [testRun({ id: 'run-a', distroInstanceId: 'distro-instance-1' })];
    const [unsupported] = calculateDistroPlans([powerStub('run-a', 12, 25)], projectWithDistro(runs12), fiveOnlyLibraries);
    expect(unsupported.unsupportedVoltage).toBe(true);

    const mismatchedLibraries = testLibraries({ powerSupplies: [psuProduct({ id: 'psu-300-5', voltage: 12, wattage: 300 })], distros: [distroProduct()] });
    const [mismatch] = calculateDistroPlans([powerStub('run-a', 5, 25)], projectWithDistro(runs12), mismatchedLibraries);
    expect(mismatch.psuVoltageMismatch).toBe(true);
  });

  it('handles missing library products and unassigned PSUs without crashing', () => {
    const runs = [testRun({ id: 'run-a', distroInstanceId: 'distro-instance-1' })];
    const project = projectWithDistro(runs, { psuProductId: undefined });
    const [plan] = calculateDistroPlans([powerStub('run-a', 5, 25)], project, libraries);
    expect(plan.powerSupply).toBeUndefined();
    expect(plan.psuLoadPercent).toBe(0);
    expect(plan.psuOverloaded).toBe(false);

    const emptyLibraries = testLibraries({ powerSupplies: [], distros: [] });
    const [missing] = calculateDistroPlans([powerStub('run-a', 5, 25)], project, emptyLibraries);
    expect(missing.product).toBeUndefined();
    expect(missing.inputOverloaded).toBe(false);
    expect(missing.outputCountExceeded).toBe(false);
  });
});

describe('calculateMainsSummary', () => {
  it('accounts for PSU efficiency and the 80% breaker continuous-load limit at 120V', () => {
    const result = calculateMainsSummary(1056, testProject());
    expect(result.acWatts).toBeCloseTo(1200);
    expect(result.mainsAmps).toBeCloseTo(10);
    expect(result.breakerLimitAmps).toBeCloseTo(12);
    expect(result.loadPercent).toBeCloseTo(66.667, 2);
    expect(result.circuitsNeeded).toBe(1);
    expect(result.overloaded).toBe(false);
  });

  it('halves current at 240V for the same power', () => {
    const result = calculateMainsSummary(1056, testProject({ mainsVoltage: 240 }));
    expect(result.mainsAmps).toBeCloseTo(5);
  });

  it('uses the configured 20A breaker rating and identifies when multiple circuits are needed', () => {
    const project = testProject({ breakerRatingAmps: 20 });
    const result = calculateMainsSummary(2600, project);
    expect(result.breakerLimitAmps).toBeCloseTo(16);
    expect(result.mainsAmps).toBeGreaterThan(16);
    expect(result.circuitsNeeded).toBe(2);
    expect(result.overloaded).toBe(true);
  });
});

describe('calculatePsuInstancePlans', () => {
  const psu = psuProduct({ id: 'psu-300-5', voltage: 5, wattage: 300 });
  const distro = distroProduct();
  const libraries = testLibraries({ powerSupplies: [psu], distros: [distro] });

  function projectWithPsu(runs: ReturnType<typeof testRun>[], distros: { id: string; distroLibraryId: string; label: string; psuInstanceId?: string }[] = []) {
    return testProject({
      psus: [{ id: 'inst-1', psuProductId: psu.id, label: 'Main Supply' }],
      distros,
      runs,
    });
  }

  function distroPlansFor(project: ReturnType<typeof testProject>, plans: RunPowerPlan[]) {
    return calculateDistroPlans(plans, project, libraries);
  }

  it('aggregates direct runs and distro-fed loads onto one supply', () => {
    const runs = [
      testRun({ id: 'run-a', psuInstanceId: 'inst-1' }),
      testRun({ id: 'run-b', distroInstanceId: 'distro-1' }),
    ];
    const project = projectWithPsu(runs, [{ id: 'distro-1', distroLibraryId: distro.id, label: 'D', psuInstanceId: 'inst-1' }]);
    const power = [powerStub('run-a', 5, 100), powerStub('run-b', 5, 150)];
    const distroPlans = distroPlansFor(project, power);
    const [plan] = calculatePsuInstancePlans(power, distroPlans, project, libraries);
    expect(plan.directRunIds).toEqual(['run-a']);
    expect(plan.fedDistroIds).toEqual(['distro-1']);
    expect(plan.directWatts).toBe(100);
    expect(plan.distroWatts).toBe(150);
    expect(plan.totalWatts).toBe(250);
    expect(plan.loadPercent).toBeCloseTo(83.333, 2);
    expect(plan.overloaded).toBe(true);
    expect(plan.voltage).toBe(5);
    expect(plan.voltageMismatch).toBe(false);
  });

  it('does not count a conflicting run toward both the supply and the distro', () => {
    const runs = [testRun({ id: 'run-a', psuInstanceId: 'inst-1', distroInstanceId: 'distro-1' })];
    const project = projectWithPsu(runs, [{ id: 'distro-1', distroLibraryId: distro.id, label: 'D' }]);
    const power = [powerStub('run-a', 5, 100)];
    const distroPlans = distroPlansFor(project, power);
    const [plan] = calculatePsuInstancePlans(power, distroPlans, project, libraries);
    expect(plan.directRunIds).toEqual([]);
    expect(distroPlans[0].runIds).toEqual(['run-a']);
  });

  it('detects voltage mismatch and mixed voltages', () => {
    const mismatchProject = projectWithPsu([testRun({ id: 'run-a', psuInstanceId: 'inst-1' })]);
    const [mismatch] = calculatePsuInstancePlans([powerStub('run-a', 12, 50)], [], mismatchProject, libraries);
    expect(mismatch.voltageMismatch).toBe(true);

    const mixedProject = projectWithPsu([
      testRun({ id: 'run-a', psuInstanceId: 'inst-1' }),
      testRun({ id: 'run-b', psuInstanceId: 'inst-1' }),
    ]);
    const [mixed] = calculatePsuInstancePlans([powerStub('run-a', 5, 50), powerStub('run-b', 12, 50)], [], mixedProject, libraries);
    expect(mixed.mixedVoltage).toBe(true);
    expect(mixed.voltage).toBeUndefined();
    expect(mixed.voltageMismatch).toBe(false);
  });

  it('resolves a distro feed through the instance and stays under load when combined load is small', () => {
    const runs = [testRun({ id: 'run-a', distroInstanceId: 'distro-1' })];
    const project = projectWithPsu(runs, [{ id: 'distro-1', distroLibraryId: distro.id, label: 'D', psuInstanceId: 'inst-1' }]);
    const power = [powerStub('run-a', 5, 100)];
    const distroPlans = distroPlansFor(project, power);
    expect(distroPlans[0].powerSupply?.id).toBe('psu-300-5');
    const [plan] = calculatePsuInstancePlans(power, distroPlans, project, libraries);
    expect(plan.totalWatts).toBe(100);
    expect(plan.overloaded).toBe(false);
  });

  it('handles missing products and empty supplies without crashing', () => {
    const emptyProject = projectWithPsu([]);
    const [empty] = calculatePsuInstancePlans([], [], emptyProject, libraries);
    expect(empty.totalWatts).toBe(0);
    expect(empty.loadPercent).toBe(0);
    expect(empty.overloaded).toBe(false);

    const missingLibraries = testLibraries({ powerSupplies: [], distros: [distro] });
    const [missing] = calculatePsuInstancePlans([], [], emptyProject, missingLibraries);
    expect(missing.product).toBeUndefined();
    expect(missing.loadPercent).toBe(0);
  });
});


describe('automatic controller and distro supply grouping', () => {
  it('assigns an automatic controller to the compatible group feeding its patched runs', () => {
    const controller = testProject().controllers[0];
    const project = testProject({
      controllers: [controller],
      runs: [testRun({ id: 'run-a', controllerInstanceId: controller.id, controllerPort: 1 })],
    });
    const plan = calculateProjectPlan(project, testLibraries());
    const group = plan.powerPlan.psuGroups.find((candidate) => candidate.groupId === 'voltage:5');
    expect(group?.runIds).toEqual(['run-a']);
    expect(group?.poweredControllerIds).toEqual([controller.id]);
  });

  it('creates a one-supply controller-only group using a supported voltage with library candidates', () => {
    const libraries = testLibraries({
      controllers: [controllerProduct({ outputVoltages: [12] })],
      powerSupplies: [psuProduct({ id: 'psu-100-12', modelNumber: 'LRS-100-12', voltage: 12, wattage: 100 })],
    });
    const project = testProject({ runs: [] });
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.powerPlan.psuGroups).toHaveLength(1);
    expect(plan.powerPlan.psuGroups[0]).toMatchObject({
      groupId: 'voltage:12',
      voltage: 12,
      runIds: [],
      poweredControllerIds: ['controller-instance-1'],
      count: 1,
      groupWatts: 0,
    });
    expect(plan.powerPlan.psuGroups[0].powerSupply?.id).toBe('psu-100-12');
  });

  const preferredPsu = psuProduct({ id: 'psu-drj-300-12', modelNumber: 'LED-DRJ-300-12', voltage: 12, wattage: 300, series: 'Custom' });
  const otherPsu = psuProduct();
  const globalPreference = { ...DEFAULT_ASSUMPTIONS, autoPsuScope: 'global' as const, preferredPsuId: preferredPsu.id };

  it.each([false, true])('uses the preferred voltage for a flexible controller (5 V data-only run: %s)', (withRun) => {
    const libraries = testLibraries({ powerSupplies: [otherPsu, preferredPsu] });
    const controller = testProject().controllers[0];
    const project = testProject({
      assumptions: globalPreference,
      runs: withRun ? [testRun({ lengthMeters: 1, controllerInstanceId: controller.id, controllerPort: 1 })] : [],
    });
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.powerPlan.psuGroups).toHaveLength(withRun ? 2 : 1);
    expect(plan.powerPlan.psuGroups.find((group) => group.poweredControllerIds.includes(controller.id))).toMatchObject({
      groupId: 'voltage:12', voltage: 12, powerSupply: { id: preferredPsu.id }, runIds: [],
    });
    expect(plan.powerPlan.mains.feeds).toContainEqual(expect.objectContaining({ key: 'voltage:12', model: preferredPsu.modelNumber }));
    expect(plan.bom.lines).toContainEqual(expect.objectContaining({ id: `psu:${preferredPsu.id}`, quantity: 1 }));
    const fallback = plan.validationIssues.find(({ code }) => code === 'preferred-psu-voltage-mismatch');
    if (withRun) {
      expect(plan.powerPlan.psuGroups.find((group) => group.groupId === 'voltage:5')).toMatchObject({
        powerSupply: { id: otherPsu.id }, runIds: [project.runs[0].id], poweredControllerIds: [],
      });
      expect(fallback).toMatchObject({ severity: 'warning', message: expect.stringContaining(`${otherPsu.modelNumber} (5 V)`) });
    } else {
      expect(fallback).toBeUndefined();
    }
  });

  it.each([false, true])('keeps the controller at 5 V when its power voltage is fixed (explicit feed: %s)', (explicit) => {
    const libraries = testLibraries({
      controllers: [controllerProduct({ pixelPower: { outputs: 4, maxAmpsPerOutput: 5 } })],
      powerSupplies: [otherPsu, preferredPsu],
    });
    const controller = testProject().controllers[0];
    const project = testProject({
      assumptions: globalPreference,
      controllers: explicit ? [{ ...controller, autoSupply: { groupId: 'voltage:5', voltage: 5 } }] : [controller],
      runs: explicit ? [] : [testRun({ lengthMeters: 1, powerControllerId: controller.id, controllerPowerOutput: 1 })],
    });
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.powerPlan.psuGroups).toMatchObject([{
      groupId: 'voltage:5', voltage: 5, powerSupply: { id: otherPsu.id }, poweredControllerIds: [controller.id],
    }]);
  });

  it('does not create a default automatic group for a controller with unknown input voltages', () => {
    const libraries = testLibraries({ controllers: [controllerProduct({ outputVoltages: [] })] });
    const project = testProject({ runs: [] });
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.powerPlan.psuGroups).toHaveLength(0);
    expect(plan.validationIssues.some((issue) => issue.code === 'controller-power-voltages-unknown' && issue.severity === 'warning')).toBe(true);
  });

  it('excludes directly powered and disconnected controllers from automatic groups', () => {
    const base = testProject().controllers[0];
    const project = testProject({
      psus: [{ id: 'psu-a', psuProductId: 'psu-100-5', label: 'PSU A' }],
      runs: [],
      controllers: [
        { ...base, id: 'controller-auto', label: 'Auto' },
        { ...base, id: 'controller-direct', label: 'Direct', powerPsuInstanceId: 'psu-a' },
        { ...base, id: 'controller-off', label: 'Off', powerDisconnected: true },
      ],
    });
    const plan = calculateProjectPlan(project, testLibraries());
    const grouped = plan.powerPlan.psuGroups.flatMap((group) => group.poweredControllerIds);
    expect(grouped).toEqual(['controller-auto']);
  });

  it('counts an explicitly auto-fed distro load once without inventing a dedicated distro PSU', () => {
    const project = testProject({
      distros: [{
        id: 'distro-a',
        distroLibraryId: 'distro-1',
        label: 'Distro A',
        autoSupply: { groupId: 'voltage:5', voltage: 5 },
      }],
      runs: [testRun({ id: 'run-a', distroInstanceId: 'distro-a' })],
    });
    const plan = calculateProjectPlan(project, testLibraries());
    const group = plan.powerPlan.psuGroups.find((candidate) => candidate.groupId === 'voltage:5');
    const distroPlan = plan.powerPlan.distroPlans[0];
    expect(group?.fedDistroIds).toEqual(['distro-a']);
    expect(group?.runIds).toEqual([]);
    expect(group?.groupWatts).toBeCloseTo(distroPlan.totalWatts);
    expect(group?.groupWatts).toBeCloseTo(plan.powerPlan.runPowerPlans[0].watts);
    expect(distroPlan.powerSupply).toBeUndefined();
    expect(plan.validationIssues.some((issue) => issue.code === 'missing-distro-psu')).toBe(false);
  });

  it('keeps a controller-only group preference in autoSupplyModels', () => {
    const libraries = testLibraries({
      controllers: [controllerProduct({ outputVoltages: [12] })],
      powerSupplies: [
        psuProduct({ id: 'psu-small-12', modelNumber: 'LRS-100-12', voltage: 12, wattage: 100, price: 20 }),
        psuProduct({ id: 'psu-large-12', modelNumber: 'LRS-350-12', voltage: 12, wattage: 350, price: 45 }),
      ],
    });
    const project = testProject({ runs: [], autoSupplyModels: { 'voltage:12': 'psu-large-12' } });
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.powerPlan.psuGroups[0].powerSupply?.id).toBe('psu-large-12');
  });
});

describe('controller power and common DC grounding', () => {
  it('allocates one zero-amp fused distro output to a distro-powered controller', () => {
    const project = testProject({
      psus: [{ id: 'psu-a', psuProductId: 'psu-100-5', label: 'PSU A' }],
      distros: [{ id: 'distro-a', distroLibraryId: 'distro-1', label: 'Distro A', psuInstanceId: 'psu-a' }],
      controllers: [{ ...testProject().controllers[0], powerDistroInstanceId: 'distro-a' }],
      runs: [testRun({ distroInstanceId: 'distro-a' })],
    });
    const libraries = testLibraries();
    const plans = calculateDistroPlans([powerStub('run-1', 5, 25)], project, libraries);
    const plan = plans.find((candidate) => candidate.distro.id === 'distro-a');
    expect(plan?.poweredControllerIds).toEqual(['controller-instance-1']);
    expect(plan?.outputAssignments.some((output) => output.kind === 'controller' && output.controllerId === 'controller-instance-1' && output.amps === 0)).toBe(true);
    expect(plan?.outputCountRequired).toBe((plan?.outputAssignments.filter((output) => output.kind !== 'controller').length ?? 0) + 1);
  });

  it('detects a controller whose data outputs span multiple PSU domains', () => {
    const base = testProject();
    const controller = base.controllers[0];
    const project = testProject({
      psus: [
        { id: 'psu-a', psuProductId: 'psu-100-5', label: 'PSU A' },
        { id: 'psu-b', psuProductId: 'psu-100-5', label: 'PSU B' },
      ],
      controllers: [{ ...controller, powerPsuInstanceId: 'psu-a' }],
      runs: [
        testRun({ id: 'run-a', psuInstanceId: 'psu-a', controllerInstanceId: controller.id, controllerPort: 1 }),
        testRun({ id: 'run-b', psuInstanceId: 'psu-b', controllerInstanceId: controller.id, controllerPort: 2 }),
      ],
    });
    const plan = calculateProjectPlan(project, testLibraries());
    expect(plan.commonGround.required).toBe(true);
    expect(plan.commonGround.groups).toHaveLength(1);
    expect(plan.commonGround.groups[0].psuSourceIds).toEqual(['instance:psu-a', 'instance:psu-b']);
    expect(plan.commonGround.participatingPsuIds).toEqual(['instance:psu-a', 'instance:psu-b']);
  });
});

describe('auto PSU scope grouping', () => {
  const supplies = [
    psuProduct({ id: 'psu-100', wattage: 100, price: 20 }),
    psuProduct({ id: 'psu-200', wattage: 200, price: 35, modelNumber: 'LRS-200-5' }),
    psuProduct({ id: 'psu-12v', wattage: 150, price: 30, voltage: 12, modelNumber: 'LRS-150-12' }),
  ];
  const libraries = { leds: [], controllers: [], powerSupplies: supplies, distros: [], receivers: [], accessories: [] };
  const sizeWith = (stubs: RunPowerPlan[], runs: ReturnType<typeof testRun>[], assumptions = DEFAULT_ASSUMPTIONS) =>
    sizePowerSupplies(stubs, libraries, assumptions, runs);

  it('groups same-voltage runs by their distinct preferred models in per-run scope', () => {
    const runs = [
      testRun({ id: 'run-a', preferredPsuId: 'psu-100' }),
      testRun({ id: 'run-b', preferredPsuId: 'psu-200' }),
      testRun({ id: 'run-c' }),
    ];
    const groups = sizeWith([powerStub('run-a', 5, 40), powerStub('run-b', 5, 40), powerStub('run-c', 5, 40)], runs);
    expect(groups).toHaveLength(3);
    const byId = new Map(groups.map((group) => [group.groupId, group]));
    expect(byId.get('preferred:5:psu-100')).toMatchObject({ powerSupply: expect.objectContaining({ id: 'psu-100' }), runIds: ['run-a'] });
    expect(byId.get('preferred:5:psu-200')).toMatchObject({ powerSupply: expect.objectContaining({ id: 'psu-200' }), runIds: ['run-b'] });
    expect(byId.get('voltage:5')).toMatchObject({ runIds: ['run-c'] });
    expect(byId.get('voltage:5')?.powerSupply).toBeDefined();
  });

  it('shares one preferred group for runs choosing the same model', () => {
    const runs = [testRun({ id: 'run-a', preferredPsuId: 'psu-100' }), testRun({ id: 'run-b', preferredPsuId: 'psu-100' })];
    const groups = sizeWith([powerStub('run-a', 5, 40), powerStub('run-b', 5, 40)], runs);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ groupId: 'preferred:5:psu-100', runIds: ['run-a', 'run-b'], groupWatts: 80 });
  });

  it('applies the project-wide model to matching voltage groups in global scope and ignores per-run choices', () => {
    const assumptions = { ...DEFAULT_ASSUMPTIONS, autoPsuScope: 'global' as const, preferredPsuId: 'psu-200' };
    const runs = [testRun({ id: 'run-a', preferredPsuId: 'psu-100' }), testRun({ id: 'run-b' })];
    const groups = sizeWith([powerStub('run-a', 5, 40), powerStub('run-b', 5, 40)], runs, assumptions);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ groupId: 'voltage:5', powerSupply: expect.objectContaining({ id: 'psu-200' }) });
    // Per-run preferences are retained on the runs themselves, not erased.
    expect(runs[0].preferredPsuId).toBe('psu-100');
  });

  it('uses automatic series/IP sizing for voltages not matching the global preferred model', () => {
    const assumptions = { ...DEFAULT_ASSUMPTIONS, autoPsuScope: 'global' as const, preferredPsuId: 'psu-12v' };
    const groups = sizeWith([powerStub('run-a', 5, 150)], [testRun({ id: 'run-a' })], assumptions);
    expect(groups[0].powerSupply?.id).toBe('psu-200');
  });

  it('treats a missing global preferred model as automatic fallback rather than failure', () => {
    const assumptions = { ...DEFAULT_ASSUMPTIONS, autoPsuScope: 'global' as const, preferredPsuId: 'psu-gone' };
    const groups = sizeWith([powerStub('run-a', 5, 150)], [testRun({ id: 'run-a' })], assumptions);
    expect(groups[0].powerSupply?.id).toBe('psu-200');
  });

  it('reports conflicting preferred models in a manual group instead of picking the first', () => {
    const runs = [
      testRun({ id: 'run-a', psuGroupId: 'shared', preferredPsuId: 'psu-100' }),
      testRun({ id: 'run-b', psuGroupId: 'shared', preferredPsuId: 'psu-200' }),
    ];
    const groups = sizeWith([powerStub('run-a', 5, 40), powerStub('run-b', 5, 40)], runs);
    expect(groups).toHaveLength(1);
    expect(groups[0].reason).toBe('Conflicting preferred PSUs in manual group');
    expect(groups[0].powerSupply).toBeUndefined();
  });

  it('never supplies the wrong voltage for a mismatched or missing per-run preferred model', () => {
    const runs = [testRun({ id: 'run-a', preferredPsuId: 'psu-12v' }), testRun({ id: 'run-b', preferredPsuId: 'psu-gone' })];
    const groups = sizeWith([powerStub('run-a', 5, 40), powerStub('run-b', 5, 40)], runs);
    const mismatch = groups.find((group) => group.groupId === 'preferred:5:psu-12v');
    expect(mismatch?.powerSupply).toBeUndefined();
    expect(mismatch?.reason).toMatch(/cannot supply/);
    const missing = groups.find((group) => group.groupId === 'preferred:5:psu-gone');
    expect(missing?.powerSupply).toBeUndefined();
    expect(missing?.reason).toMatch(/missing/);
  });

  it('restores per-run choices when switching back from global scope without erasing values', () => {
    const runs = [testRun({ id: 'run-a', preferredPsuId: 'psu-100' })];
    const globalGroups = sizeWith([powerStub('run-a', 5, 40)], runs, { ...DEFAULT_ASSUMPTIONS, autoPsuScope: 'global' as const, preferredPsuId: 'psu-200' });
    expect(globalGroups[0].powerSupply?.id).toBe('psu-200');
    const perRunGroups = sizeWith([powerStub('run-a', 5, 40)], runs, { ...DEFAULT_ASSUMPTIONS, autoPsuScope: 'perRun' as const });
    expect(perRunGroups[0]).toMatchObject({ groupId: 'preferred:5:psu-100', powerSupply: expect.objectContaining({ id: 'psu-100' }) });
  });

  it('applies legacy per-group overrides in per-run scope without resurrecting cleared run preferences', () => {
    const project = testProject({
      autoSupplyModels: { 'voltage:5': 'psu-200' },
      runs: [testRun({ id: 'run-a' }), testRun({ id: 'run-b', preferredPsuId: 'psu-100' })],
    });
    const groups = sizePowerSupplies(
      [powerStub('run-a', 5, 40), powerStub('run-b', 5, 40)],
      libraries,
      { ...DEFAULT_ASSUMPTIONS, autoPsuScope: 'perRun' as const },
      project.runs,
      new Set(),
      { project, distroPlans: [], dataPlan: calculateDataPlan(project, libraries, []) },
    );
    expect(groups.find((group) => group.groupId === 'voltage:5')?.powerSupply?.id).toBe('psu-200');
    expect(groups.find((group) => group.groupId === 'preferred:5:psu-100')).toBeDefined();
  });

  it('chains inherit their root feed preference and direct or disconnected runs stay out of automatic groups', () => {
    const led = ledProduct();
    const localLibraries = testLibraries({ powerSupplies: supplies });
    const project = testProject({
      assumptions: { ...DEFAULT_ASSUMPTIONS, autoPsuScope: 'perRun' as const },
      runs: [
        testRun({ id: 'run-a', ledProductId: led.id, lengthMeters: 1, pixelCount: 60, preferredPsuId: 'psu-100' }),
        testRun({ id: 'run-b', ledProductId: led.id, lengthMeters: 1, pixelCount: 60, powerFromRunId: 'run-a' }),
        testRun({ id: 'run-c', ledProductId: led.id, lengthMeters: 1, pixelCount: 60, powerDisconnected: true }),
      ],
    });
    void localLibraries;
    const groups = sizePowerSupplies(
      [powerStub('run-a', 5, 40), powerStub('run-b', 5, 20), powerStub('run-c', 5, 20)],
      libraries,
      project.assumptions,
      project.runs.map((run) => run.id === 'run-b' ? { ...run, preferredPsuId: 'psu-100' } : run),
    );
    const preferred = groups.find((group) => group.groupId === 'preferred:5:psu-100');
    expect(preferred?.runIds.sort()).toEqual(['run-a', 'run-b']);
    expect(groups.every((group) => !group.runIds.includes('run-c'))).toBe(true);
  });

  it('model quantity scales with load within a preferred group', () => {
    const runs = [
      testRun({ id: 'run-a', preferredPsuId: 'psu-100' }),
      testRun({ id: 'run-b', preferredPsuId: 'psu-100' }),
      testRun({ id: 'run-c', preferredPsuId: 'psu-100' }),
    ];
    const groups = sizeWith([powerStub('run-a', 5, 70), powerStub('run-b', 5, 60), powerStub('run-c', 5, 40)], runs);
    expect(groups.map(({ powerSupply, count }) => [powerSupply?.id, count])).toEqual([['psu-100', 1], ['psu-100', 1], ['psu-100', 1]]);
  });
});

describe('stale auto-supply binding redirection', () => {
  const supplies = [
    psuProduct({ id: 'psu-100', wattage: 100, price: 20 }),
    psuProduct({ id: 'psu-200', wattage: 200, price: 35, modelNumber: 'LRS-200-5' }),
  ];
  const libraries = testLibraries({ powerSupplies: supplies });
  const controller = { id: 'ctrl-1', controllerLibraryId: 'controller-1', label: 'C1', protocol: 'Art-Net' as const, ipAddress: '', startUniverse: 0 };

  function planFor(projectOverrides: Partial<ReturnType<typeof testProject>>) {
    const project = testProject({ controllers: [], ...projectOverrides });
    return calculateProjectPlan(project, libraries).powerPlan.psuGroups;
  }

  it('a controller bound to a preferred group follows the run group when switching to global scope — no phantom duplicate', () => {
    const run = testRun({ id: 'run-a', lengthMeters: 1, pixelCount: 60, preferredPsuId: 'psu-100' });
    const bound = { ...controller, autoSupply: { groupId: 'preferred:5:psu-100', voltage: 5 as const } };
    const perRunGroups = planFor({
      assumptions: { ...DEFAULT_ASSUMPTIONS, autoPsuScope: 'perRun' as const },
      controllers: [bound],
      runs: [run],
    });
    const perRunPreferred = perRunGroups.filter((group) => group.groupId === 'preferred:5:psu-100');
    expect(perRunPreferred).toHaveLength(1);
    expect(perRunPreferred[0].poweredControllerIds).toEqual(['ctrl-1']);
    expect(perRunPreferred[0].powerSupply?.id).toBe('psu-100');

    // Same project after the user switches to global scope: the stale preferred binding
    // must not spawn a phantom second group.
    const globalGroups = planFor({
      assumptions: { ...DEFAULT_ASSUMPTIONS, autoPsuScope: 'global' as const },
      controllers: [bound],
      runs: [run],
    });
    expect(globalGroups).toHaveLength(1);
    expect(globalGroups[0].groupId).toBe('voltage:5');
    expect(globalGroups[0].poweredControllerIds).toEqual(['ctrl-1']);
    expect(globalGroups[0].powerSupply).toBeDefined();
  });

  it('a controller bound to a since-changed model joins the sole surviving run group instead of duplicating it', () => {
    const run = testRun({ id: 'run-a', lengthMeters: 1, pixelCount: 60, preferredPsuId: 'psu-100' });
    // Binding still points at psu-200 from before the run preference changed to psu-100.
    const bound = { ...controller, autoSupply: { groupId: 'preferred:5:psu-200', voltage: 5 as const } };
    const groups = planFor({
      assumptions: { ...DEFAULT_ASSUMPTIONS, autoPsuScope: 'perRun' as const },
      controllers: [bound],
      runs: [run],
    });
    expect(groups).toHaveLength(1);
    expect(groups[0].groupId).toBe('preferred:5:psu-100');
    expect(groups[0].poweredControllerIds).toEqual(['ctrl-1']);
    expect(groups[0].powerSupply?.id).toBe('psu-100');
  });

  it('pinned bindings keep their own group identity', () => {
    const run = testRun({ id: 'run-a', lengthMeters: 1, pixelCount: 60, preferredPsuId: 'psu-100' });
    const bound = { ...controller, autoSupply: { groupId: 'preferred:5:psu-200', voltage: 5 as const } };
    const groups = planFor({
      assumptions: { ...DEFAULT_ASSUMPTIONS, autoPsuScope: 'perRun' as const },
      controllers: [bound],
      runs: [run],
      autoSupplyModels: { 'preferred:5:psu-200': 'psu-200' },
    });
    expect(groups).toHaveLength(2);
    const pinned = groups.find((group) => group.groupId === 'preferred:5:psu-200');
    expect(pinned?.poweredControllerIds).toEqual(['ctrl-1']);
    expect(pinned?.powerSupply?.id).toBe('psu-200');
  });
});

describe('by-series scope', () => {
  const supplies = [
    psuProduct({ id: 'lrs-5', wattage: 100, price: 10, voltage: 5, series: 'LRS', modelNumber: 'LRS-100-5' }),
    psuProduct({ id: 'hlg-5', wattage: 100, price: 50, voltage: 5, series: 'HLG', modelNumber: 'HLG-100-5', ipRating: 'IP67' }),
    psuProduct({ id: 'lrs-12', wattage: 350, price: 20, voltage: 12, series: 'LRS', modelNumber: 'LRS-350-12' }),
    psuProduct({ id: 'hlg-12', wattage: 240, price: 80, voltage: 12, series: 'HLG', modelNumber: 'HLG-240-12', ipRating: 'IP67' }),
  ];
  const libraries = { leds: [], controllers: [], powerSupplies: supplies, distros: [], receivers: [], accessories: [] };
  const seriesAssumptions = (series: 'HLG' | 'LRS' | 'any' = 'HLG') => ({ ...DEFAULT_ASSUMPTIONS, autoPsuScope: 'series' as const, autoPsuSeries: series });

  it('sizes each voltage group within the selected series, ignoring cheaper families and all stale exact-model preferences', () => {
    const project = testProject({
      assumptions: { ...seriesAssumptions(), preferredPsuId: 'lrs-5' },
      autoSupplyModels: { 'voltage:5': 'lrs-5', 'voltage:12': 'lrs-12' },
      runs: [
        testRun({ id: 'run-a', preferredPsuId: 'lrs-5' }),
        testRun({ id: 'run-b', preferredPsuId: 'lrs-12' }),
      ],
    });
    const groups = sizePowerSupplies(
      [powerStub('run-a', 5, 40), powerStub('run-b', 12, 100)],
      libraries,
      project.assumptions,
      project.runs,
      new Set(),
      { project, distroPlans: [], dataPlan: calculateDataPlan(project, libraries, []) },
    );
    // Voltage grouping like global scope — no preferred: keys despite per-run preferences.
    expect(groups.map((group) => group.groupId).sort()).toEqual(['voltage:12', 'voltage:5']);
    // HLG chosen even though LRS is cheaper in both voltages.
    expect(groups.find((group) => group.groupId === 'voltage:5')?.powerSupply?.id).toBe('hlg-5');
    expect(groups.find((group) => group.groupId === 'voltage:12')?.powerSupply?.id).toBe('hlg-12');
  });

  it('scales quantity with the continuous load limit inside the series', () => {
    const runs = [testRun({ id: 'run-a' }), testRun({ id: 'run-b' }), testRun({ id: 'run-c' })];
    const groups = sizePowerSupplies([powerStub('run-a', 5, 70), powerStub('run-b', 5, 60), powerStub('run-c', 5, 40)], libraries, seriesAssumptions(), runs);
    expect(groups.map(({ powerSupply, count }) => [powerSupply?.id, count])).toEqual([['hlg-5', 1], ['hlg-5', 1], ['hlg-5', 1]]);
    const light = sizePowerSupplies([powerStub('run-a', 5, 50)], libraries, seriesAssumptions(), [testRun({ id: 'run-a' })]);
    expect(light[0].count).toBe(1);
  });

  it('reports a series-specific reason with voltage and IP when nothing matches', () => {
    const no5vHlg = { ...libraries, powerSupplies: supplies.filter((psu) => psu.id !== 'hlg-5') };
    const groups = sizePowerSupplies([powerStub('run-a', 5, 40)], no5vHlg, seriesAssumptions(), [testRun({ id: 'run-a' })]);
    expect(groups[0].powerSupply).toBeUndefined();
    expect(groups[0].reason).toBe('No HLG power supply matches 5 V');
    const withIp = sizePowerSupplies([powerStub('run-a', 5, 40)], libraries, { ...seriesAssumptions(), preferredPsuIpRating: 'IP20' }, [testRun({ id: 'run-a' })]);
    // HLG units are IP67 here, so the IP20 filter excludes them.
    expect(withIp[0].powerSupply).toBeUndefined();
    expect(withIp[0].reason).toBe('No HLG power supply matches 5 V and the selected IP rating');
  });

  it('leaving series scope restores the other scopes without constraint or lost values', () => {
    const runs = [testRun({ id: 'run-a', preferredPsuId: 'lrs-5' })];
    const seriesGroups = sizePowerSupplies([powerStub('run-a', 5, 40)], libraries, seriesAssumptions(), runs);
    expect(seriesGroups[0].powerSupply?.id).toBe('hlg-5');
    // Back to per-run: the retained exact preference applies again.
    const perRun = sizePowerSupplies([powerStub('run-a', 5, 40)], libraries, { ...DEFAULT_ASSUMPTIONS, autoPsuScope: 'perRun' as const }, runs);
    expect(perRun[0]).toMatchObject({ groupId: 'preferred:5:lrs-5', powerSupply: expect.objectContaining({ id: 'lrs-5' }) });
    // Back to global: the project-wide model applies, unconstrained by the series choice.
    const global = sizePowerSupplies([powerStub('run-a', 5, 40)], libraries, { ...DEFAULT_ASSUMPTIONS, autoPsuScope: 'global' as const, autoPsuSeries: 'HLG', preferredPsuId: 'lrs-12' }, runs);
    expect(global[0].powerSupply?.id).not.toBe('hlg-5');
    expect(global[0].groupId).toBe('voltage:5');
  });
});

describe('automatic PSUs off', () => {
  const supplies = [
    psuProduct({ id: 'psu-100', wattage: 100, price: 20 }),
    psuProduct({ id: 'psu-200', wattage: 200, price: 35, modelNumber: 'LRS-200-5' }),
  ];
  const libraries = testLibraries({ powerSupplies: supplies });

  it('produces no automatic groups in any scope, including manual group IDs', () => {
    const runs = [
      testRun({ id: 'run-a', preferredPsuId: 'psu-100' }),
      testRun({ id: 'run-b', psuGroupId: 'shared' }),
    ];
    for (const scope of ['global', 'perRun', 'series'] as const) {
      const assumptions = { ...DEFAULT_ASSUMPTIONS, autoPsuScope: scope, autoPsuEnabled: false, preferredPsuId: 'psu-100' };
      expect(sizePowerSupplies([powerStub('run-a', 5, 40), powerStub('run-b', 5, 40)], libraries, assumptions, runs)).toEqual([]);
    }
  });

  it('project plan has no auto BOM/mains/grouping but preserves manual direct chains and stored preferences', () => {
    const project = testProject({
      assumptions: { ...DEFAULT_ASSUMPTIONS, autoPsuEnabled: false, autoPsuScope: 'perRun' as const },
      psus: [{ id: 'psu-instance-1', psuProductId: 'psu-100', label: 'Bench PSU' }],
      controllers: [{
        id: 'controller-instance-1', controllerLibraryId: 'controller-1', label: 'C1', protocol: 'Art-Net', ipAddress: '', startUniverse: 0,
        autoSupply: { groupId: 'voltage:5', voltage: 5 },
      }],
      distros: [{
        id: 'distro-instance-1', distroLibraryId: 'distro-1', label: 'D1',
        autoSupply: { groupId: 'voltage:5', voltage: 5 },
      }],
      runs: [
        testRun({ id: 'run-a', lengthMeters: 1, pixelCount: 60, psuInstanceId: 'psu-instance-1', preferredPsuId: 'psu-100' }),
        testRun({ id: 'run-b', lengthMeters: 1, pixelCount: 60, powerFromRunId: 'run-a' }),
        testRun({ id: 'run-c', lengthMeters: 1, pixelCount: 60 }),
      ],
    });
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.powerPlan.psuGroups).toEqual([]);
    // Manual direct feed and its chain still compute.
    expect(plan.powerPlan.psuInstancePlans).toHaveLength(1);
    expect(plan.powerPlan.psuInstancePlans[0].directRunIds).toEqual(['run-a', 'run-b']);
    expect(plan.powerPlan.psuInstancePlans[0].totalWatts).toBeGreaterThan(0);
    // No automatic PSU BOM quantities: only the single manual instance appears, once.
    const psuLines = plan.bom.lines.filter((line) => line.category === 'power_supply' && !line.hidden);
    expect(psuLines).toHaveLength(1);
    expect(psuLines[0].quantity).toBe(1);
    expect(psuLines[0].spec).toContain('LRS-100-5');
    // No automatic mains feeds for groups.
    expect(plan.powerPlan.mains.feeds.every((feed) => !feed.key.startsWith('voltage:') && !feed.key.startsWith('preferred:'))).toBe(true);
    // Validation: unassigned root error for run-c only — not chained run-b or manual run-a.
    const powerIssues = plan.validationIssues.filter((issue) => issue.code === 'unassigned-run-power');
    expect(powerIssues).toHaveLength(1);
    expect(powerIssues[0].runId).toBe('run-c');
    expect(powerIssues[0].severity).toBe('error');
    expect(powerIssues[0].suggestedFix).toMatch(/enable automatic PSUs/);
    // Auto-bound controller gets the actionable warning, no duplicate unknown-voltage warning.
    const ctrlWarnings = plan.validationIssues.filter((issue) => issue.code === 'controller-power-unassigned');
    expect(ctrlWarnings).toHaveLength(1);
    expect(plan.validationIssues.filter((issue) => issue.code === 'controller-power-voltages-unknown')).toHaveLength(0);
    // Stored bindings and preferences are not mutated by planning.
    expect(project.controllers[0].autoSupply).toBeDefined();
    expect(project.runs[0].preferredPsuId).toBe('psu-100');
  });

  it('turning automatic sizing back on restores previous preferences exactly', () => {
    const base = {
      assumptions: { ...DEFAULT_ASSUMPTIONS, autoPsuScope: 'perRun' as const },
      runs: [testRun({ id: 'run-a', preferredPsuId: 'psu-100' }), testRun({ id: 'run-b' })],
    };
    const off = calculateProjectPlan(testProject({ ...base, assumptions: { ...base.assumptions, autoPsuEnabled: false } }), libraries);
    expect(off.powerPlan.psuGroups).toEqual([]);
    const on = calculateProjectPlan(testProject({ ...base, assumptions: { ...base.assumptions, autoPsuEnabled: true } }), libraries);
    expect(on.powerPlan.psuGroups.find((group) => group.groupId === 'preferred:5:psu-100')?.powerSupply?.id).toBe('psu-100');
    expect(on.powerPlan.psuGroups.find((group) => group.groupId === 'voltage:5')).toBeDefined();
    // Legacy projects without the flag default to on.
    const legacy = calculateProjectPlan(testProject(base), libraries);
    expect(legacy.powerPlan.psuGroups.length).toBeGreaterThan(0);
  });
});
