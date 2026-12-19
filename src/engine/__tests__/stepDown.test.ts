import { describe, expect, it } from 'vitest';
import { calculateProjectPlan } from '../index';
import { ledProduct, psuProduct, testLibraries, testProject, testRun } from './helpers';

function fixture(sourceVoltage: 12 | 24 | 48) {
  const led = ledProduct({ voltage: 12 });
  const supply = psuProduct({ id: `psu-${sourceVoltage}`, voltage: sourceVoltage, wattage: 170, modelNumber: `LRS-170-${sourceVoltage}` });
  const libraries = testLibraries({ leds: [led], powerSupplies: [supply], controllers: [] });
  const root = testRun({
    id: 'run-a', name: 'Converter A', inputMode: 'pixels', pixelCount: 240,
    wattageMode: 'custom', customWattsPerPixel: 0.3, powerStepDownId: 'sd-1',
  });
  const chained = testRun({
    id: 'run-b', name: 'Converter B', inputMode: 'pixels', pixelCount: 120,
    wattageMode: 'custom', customWattsPerPixel: 0.3, powerFromRunId: 'run-a',
  });
  const direct = testRun({
    id: 'run-direct', name: 'Direct', inputMode: 'pixels', pixelCount: 80,
    voltageOverride: sourceVoltage, wattageMode: 'custom', customWattsPerPixel: 0.3,
    psuInstanceId: 'psu-instance-1',
  });
  const project = testProject({
    controllers: [],
    psus: [{ id: 'psu-instance-1', psuProductId: supply.id, label: 'Source PSU' }],
    stepDowns: [{ id: 'sd-1', label: 'Step Down 1', ratedOutputWatts: 100, efficiencyPercent: 90, psuInstanceId: 'psu-instance-1', psuOutput: 1 }],
    runs: [root, chained, direct],
  });
  return { project, libraries, supply };
}

describe('step-down converter power planning', () => {
  it('sizes a 12 V to 5 V converter including conversion losses', () => {
    const { project, libraries } = fixture(12);
    Object.assign(project.stepDowns![0], { inputVoltage: 12, outputVoltage: 5 });
    libraries.leds[0].voltage = 5;
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.powerPlan.stepDownPlans[0].inputAmps).toBeCloseTo(10);
    expect(plan.validationIssues.some(issue => issue.code === 'step-down-input-voltage')).toBe(false);
  });
  it.each([24, 48] as const)('counts chained 12V output once and input load on a %dV PSU', (voltage) => {
    const { project, libraries } = fixture(voltage);
    const plan = calculateProjectPlan(project, libraries);
    const stage = plan.powerPlan.stepDownPlans[0];
    expect(stage).toMatchObject({ sourceVoltage: voltage, outputWatts: 108, outputAmps: 9, inputWatts: 120, overloaded: true });
    expect(stage.inputAmps).toBeCloseTo(voltage === 24 ? 5 : 2.5);
    expect(stage.incompatibleRunIds).toEqual([]);

    const instance = plan.powerPlan.psuInstancePlans[0];
    expect(instance.directRunIds).toEqual(['run-direct']);
    expect(instance.fedStepDownIds).toEqual(['sd-1']);
    expect(instance.stepDownRunIds).toEqual(['run-a', 'run-b']);
    expect(instance.totalWatts).toBeCloseTo(144);
    expect(instance.totalAmps).toBeCloseTo(voltage === 24 ? 6 : 3);
    expect(instance.overloaded).toBe(true);
    expect(instance.voltageMismatch).toBe(false);
    expect(instance.mixedVoltage).toBe(false);
    expect(plan.powerPlan.psuGroups).toEqual([]);

    const feed = plan.powerPlan.mains.feeds.find((candidate) => candidate.key === 'instance:psu-instance-1');
    expect(feed?.dcWatts).toBeCloseTo(144);
    expect(feed?.runIds).toEqual(expect.arrayContaining(['run-a', 'run-b', 'run-direct']));
    expect(plan.validationIssues.some((issue) => issue.code === 'step-down-overload' && issue.stepDownId === 'sd-1')).toBe(true);
  });

  it('flags a valid converter input whose feeding PSU has no AC mains feed', () => {
    const { project, libraries } = fixture(24);
    const unpowered = { ...project, disconnectedMains: ['instance:psu-instance-1'] };
    const plan = calculateProjectPlan(unpowered, libraries);
    expect(plan.validationIssues.some((issue) => issue.code === 'step-down-input-unpowered' && issue.stepDownId === 'sd-1')).toBe(true);
  });

  it('rejects unsupported input voltage and incompatible output runs without inventing input current', () => {
    const led = ledProduct({ voltage: 12 });
    const supply = psuProduct({ id: 'psu-12', voltage: 12, wattage: 170 });
    const libraries = testLibraries({ leds: [led], powerSupplies: [supply], controllers: [] });
    const incompatible = testRun({
      id: 'run-24', inputMode: 'pixels', pixelCount: 80, voltageOverride: 24,
      wattageMode: 'custom', customWattsPerPixel: 0.3, powerStepDownId: 'sd-1',
    });
    const project = testProject({
      controllers: [],
      psus: [{ id: 'psu-instance-1', psuProductId: supply.id, label: 'Wrong PSU' }],
      stepDowns: [{ id: 'sd-1', label: 'Step Down 1', ratedOutputWatts: 100, efficiencyPercent: 90, psuInstanceId: 'psu-instance-1' }],
      runs: [incompatible],
    });
    const plan = calculateProjectPlan(project, libraries);
    const stage = plan.powerPlan.stepDownPlans[0];
    expect(stage.sourceVoltage).toBe(12);
    expect(stage.inputAmps).toBeUndefined();
    expect(stage.incompatibleRunIds).toEqual(['run-24']);
    expect(plan.powerPlan.psuInstancePlans[0].totalWatts).toBe(0);
    expect(plan.validationIssues.some((issue) => issue.code === 'step-down-input-voltage')).toBe(true);
    expect(plan.validationIssues.some((issue) => issue.code === 'step-down-output-voltage' && issue.runId === 'run-24')).toBe(true);
  });

  it('reports a missing converter input when runs are connected', () => {
    const { project, libraries } = fixture(24);
    const missing = {
      ...project,
      stepDowns: project.stepDowns?.map((stage) => ({ ...stage, psuInstanceId: undefined, psuOutput: undefined })),
    };
    const plan = calculateProjectPlan(missing, libraries);
    expect(plan.powerPlan.stepDownPlans[0].inputAmps).toBeUndefined();
    expect(plan.validationIssues.some((issue) => issue.code === 'step-down-input-missing' && issue.stepDownId === 'sd-1')).toBe(true);
  });
});
