import type { Libraries, Project, ProjectStepDown, Voltage } from '../types/models';
import { POWER_CAPACITY_EPSILON } from './autoPowerAllocation';
import type { RunPowerPlan } from './powerPlan';

export const STEP_DOWN_OUTPUT_VOLTAGE = 12;

export function isStepDownInputVoltage(voltage: Voltage | undefined): voltage is 24 | 48 {
  return voltage === 24 || voltage === 48;
}

export interface StepDownPlan {
  stepDown: ProjectStepDown;
  sourceVoltage?: Voltage;
  runIds: string[];
  incompatibleRunIds: string[];
  outputWatts: number;
  outputAmps: number;
  inputWatts: number;
  inputAmps?: number;
  overloaded: boolean;
}

export function calculateStepDownPlans(project: Project, libraries: Libraries, runPowerPlans: RunPowerPlan[]): StepDownPlan[] {
  const powerByRun = new Map(runPowerPlans.map((power) => [power.runId, power]));
  const psuById = new Map(project.psus.map((psu) => [psu.id, psu]));
  const productById = new Map(libraries.powerSupplies.map((psu) => [psu.id, psu]));
  const runsByStepDown = new Map<string, string[]>();
  for (const run of project.runs) {
    if (!run.powerStepDownId || run.powerDisconnected) continue;
    const runIds = runsByStepDown.get(run.powerStepDownId) ?? [];
    runIds.push(run.id);
    runsByStepDown.set(run.powerStepDownId, runIds);
  }

  return (project.stepDowns ?? []).map((stepDown) => {
    const psu = stepDown.psuInstanceId ? psuById.get(stepDown.psuInstanceId) : undefined;
    const sourceVoltage = psu ? productById.get(psu.psuProductId)?.voltage : undefined;
    const runIds = runsByStepDown.get(stepDown.id) ?? [];
    const incompatibleRunIds: string[] = [];
    let outputWatts = 0;
    for (const runId of runIds) {
      const load = powerByRun.get(runId);
      if (!load) continue;
      if (load.voltage === STEP_DOWN_OUTPUT_VOLTAGE) outputWatts += load.watts;
      else incompatibleRunIds.push(runId);
    }
    const inputWatts = outputWatts / (stepDown.efficiencyPercent / 100);
    return {
      stepDown, sourceVoltage, runIds, incompatibleRunIds, outputWatts, inputWatts,
      outputAmps: outputWatts / STEP_DOWN_OUTPUT_VOLTAGE,
      inputAmps: isStepDownInputVoltage(sourceVoltage) ? inputWatts / sourceVoltage : undefined,
      overloaded: outputWatts > stepDown.ratedOutputWatts + POWER_CAPACITY_EPSILON,
    };
  });
}
