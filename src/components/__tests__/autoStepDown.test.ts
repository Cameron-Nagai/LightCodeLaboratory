import { describe, expect, it } from 'vitest';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan, DEFAULT_AUTO_STEP_DOWN } from '../../engine';
import { testProject, testRun } from '../../engine/__tests__/helpers';
import { calculationAssumptionsSchema } from '../../types/schemas';
import { editorGraph } from '../diagram/editorGraph';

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
