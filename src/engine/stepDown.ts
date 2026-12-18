import type { CalculationAssumptions, Libraries, Project, ProjectPsu, ProjectStepDown, Voltage } from '../types/models';
import { explicitPowerNodes, POWER_CAPACITY_EPSILON } from './autoPowerAllocation';
import { autoPsuScope, selectedPsuSeries } from './autoPsu';
import type { ControllerPowerPlan } from './controllerPower';
import type { ReceiverPowerPlan } from './receiverPower';
import type { RunPowerPlan } from './powerPlan';

export const STEP_DOWN_OUTPUT_VOLTAGE = 12;
export const DEFAULT_AUTO_STEP_DOWN: NonNullable<CalculationAssumptions['autoStepDown']> = {
  enabled: false, inputVoltage: 48, outputVoltage: 12, shareControllers: false,
  ratedOutputWatts: 120, efficiencyPercent: 90,
};

export function isStepDownInputVoltage(voltage: Voltage | undefined): voltage is 24 | 48 {
  return voltage === 24 || voltage === 48;
}

export interface StepDownPlan {
  stepDown: ProjectStepDown;
  outputVoltage: Voltage;
  controllerIds: string[];
  receiverIds: string[];
  deviceRunIds: string[];
  deviceLabels: string[];
  automatic: boolean;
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
      stepDown, sourceVoltage, outputVoltage: STEP_DOWN_OUTPUT_VOLTAGE, controllerIds: [], receiverIds: [], deviceRunIds: [], deviceLabels: [], automatic: false,
      runIds, incompatibleRunIds, outputWatts, inputWatts,
      outputAmps: outputWatts / STEP_DOWN_OUTPUT_VOLTAGE,
      inputAmps: isStepDownInputVoltage(sourceVoltage) ? inputWatts / sourceVoltage : undefined,
      overloaded: outputWatts > stepDown.ratedOutputWatts + POWER_CAPACITY_EPSILON,
    };
  });
}

/** Virtual hardware, rebuilt from unpinned DC inputs on each planning pass. */
export function automaticStepDowns(project: Project, libraries: Libraries, loads: ControllerPowerPlan[], receivers: ReceiverPowerPlan[], branches: ReadonlyMap<string, RunPowerPlan[][]> = new Map()) {
  const a = project.assumptions;
  const settings = a.autoStepDown;
  const psus: ProjectPsu[] = [];
  const stages: StepDownPlan[] = [];
  const skipped: string[] = [];
  const result = { psus, stages, skipped };
  if (!settings?.enabled || a.autoPsuEnabled === false) return result;
  const { inputVoltage, outputVoltage, ratedOutputWatts, efficiencyPercent, shareControllers } = settings;
  const scope = autoPsuScope(project);
  const series = scope === 'series' ? selectedPsuSeries(a) : a.preferredPsuSeries;
  const preferred = scope === 'global' && libraries.powerSupplies.find(p => p.id === a.preferredPsuId && p.voltage === inputVoltage);
  const supplies = preferred ? [preferred] : libraries.powerSupplies.filter(p => p.voltage === inputVoltage
    && (!series || series === 'any' || p.series === series)
    && (!a.preferredPsuIpRating || a.preferredPsuIpRating === 'any' || p.ipRating === a.preferredPsuIpRating))
    .sort((x, y) => x.wattage - y.wattage);
  const largest = supplies[supplies.length - 1];
  const limit = (largest?.wattage ?? 0) * Math.min(1, a.psuMaxLoadFactor) * efficiencyPercent / 100;
  const pinned = explicitPowerNodes(project);
  const byId = new Map(loads.map(load => [load.controller.id, load]));
  const attach = (key: string, label: string, watts: number, runIds: string[]) => {
    let stage = shareControllers ? stages.find(s => s.outputWatts + watts <= Math.min(limit, ratedOutputWatts) + POWER_CAPACITY_EPSILON) : undefined;
    if (!stage) {
      stage = {
        stepDown: { id: `auto-step-down-${key}`, label: `Auto ${stages.length + 1}`, ratedOutputWatts, efficiencyPercent },
        outputVoltage, controllerIds: [], receiverIds: [], deviceRunIds: [], deviceLabels: [], automatic: true,
        runIds: [], incompatibleRunIds: [], outputWatts: 0, outputAmps: 0, inputWatts: 0, overloaded: false,
      };
      stages.push(stage);
    }
    stage.deviceLabels.push(label);
    stage.deviceRunIds.push(...runIds);
    stage.outputWatts += watts;
    return stage;
  };
  for (const c of project.controllers) {
    if (c.powerDisconnected || c.powerDistroInstanceId || c.powerPsuInstanceId || c.autoSupply
      || c.psuOutput !== undefined || c.distroOutput !== undefined || pinned.has(`controller:${c.id}`)) continue;
    if (a.autoControllerScope === 'global' && a.preferredControllerId && c.controllerLibraryId !== a.preferredControllerId) continue;
    const product = libraries.controllers.find(p => p.id === c.controllerLibraryId);
    if (!product || product.acInput || product.longRange) continue;
    const load = byId.get(c.id);
    if (!product.outputVoltages.includes(outputVoltage) || load?.mixedVoltage || (load?.voltage && load.voltage !== outputVoltage)) {
      skipped.push(c.id);
      continue;
    }
    attach(c.id, c.label, load?.totalWatts ?? 0, load?.runIds ?? []).controllerIds.push(c.id);
  }
  for (const load of receivers) {
    const board = load.receiver;
    if ((!board.senderPort && !load.runIds.length) || board.powerDistroInstanceId || board.powerPsuInstanceId
      || board.psuOutput !== undefined || board.distroOutput !== undefined || pinned.has(`receiver:${board.id}`)) continue;
    if (!load.spec.voltages.includes(outputVoltage) || load.mixedVoltage || (load.voltage && load.voltage !== outputVoltage)) continue;
    const label = `${load.controllerLabel} / ${board.label}`;
    let stage = attach(`receiver:${board.id}`, label, load.totalWatts, load.runIds);
    stage.receiverIds.push(board.id);
    for (const chain of branches.get(board.id) ?? []) {
      const watts = chain.reduce((sum, run) => sum + run.watts, 0);
      // Never split a continuous power chain across converter outputs.
      if (stage.outputWatts > 0 && stage.outputWatts + watts > Math.min(limit, ratedOutputWatts) + POWER_CAPACITY_EPSILON) {
        stage = attach(`branch:${chain[0].runId}`, `${label} strip feeds`, watts, []);
      } else {
        stage.outputWatts += watts;
      }
      stage.runIds.push(...chain.map(run => run.runId));
    }
  }
  for (const stage of stages) {
    stage.outputAmps = stage.outputWatts / outputVoltage;
    stage.overloaded = stage.outputWatts > ratedOutputWatts + POWER_CAPACITY_EPSILON;
    stage.inputWatts = stage.outputWatts / (efficiencyPercent / 100);
    const supply = supplies.find(p => p.wattage * Math.min(1, a.psuMaxLoadFactor) + POWER_CAPACITY_EPSILON >= stage.inputWatts) ?? largest;
    if (!supply) continue;
    const id = `psu-${stage.stepDown.id}`;
    psus.push({ id, label: `${stage.stepDown.label} · ${inputVoltage}V PSU`, psuProductId: supply.id });
    stage.stepDown.psuInstanceId = id;
    stage.sourceVoltage = inputVoltage;
    stage.inputAmps = stage.inputWatts / inputVoltage;
  }
  return result;
}
