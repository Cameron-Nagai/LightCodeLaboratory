import type { CalculationAssumptions, Libraries, Project, ProjectPsu, ProjectStepDown, Voltage } from '../types/models';
import { explicitPowerNodes, POWER_CAPACITY_EPSILON } from './autoPowerAllocation';
import { autoPsuScope, selectedPsuSeries } from './autoPsu';
import type { ControllerPowerPlan } from './controllerPower';
import { receiverInputLoad, type ReceiverPowerPlan } from './receiverPower';
import { sizePowerWire, voltageDropLimitVolts, type RunPowerPlan } from './powerPlan';

export const STEP_DOWN_OUTPUT_VOLTAGE = 12;
export const DEFAULT_STEP_DOWN_DROP_PERCENT = 3;
const AUTO_PREFIX = 'auto-step-down-';

export function stepDownDescription(project: Project, id: string) {
  const manual = project.stepDowns?.find(stage => stage.id === id);
  if (manual) return `${manual.label} (${manual.outputVoltage ?? STEP_DOWN_OUTPUT_VOLTAGE} V output)`;
  const settings = project.assumptions.autoStepDown;
  return id.startsWith(AUTO_PREFIX) && settings?.enabled ? `Automatic Step Down (${settings.outputVoltage} V output)` : 'Missing Step Down';
}
export const DEFAULT_AUTO_STEP_DOWN: NonNullable<CalculationAssumptions['autoStepDown']> = {
  enabled: false, inputVoltage: 48, outputVoltage: 12, shareControllers: false,
  ratedOutputWatts: 120, efficiencyPercent: 90,
};

export function isStepDownInputVoltage(voltage: Voltage | undefined): voltage is 12 | 24 | 48 {
  return voltage === 12 || voltage === 24 || voltage === 48;
}

export function sizeStepDownWire(project: Project, source: string, target: string, voltage: Voltage, amps: number) {
  const limitPercent = source.startsWith('stepDown:')
    ? voltageDropLimitVolts(voltage, project.assumptions) * 100 / voltage
    : project.assumptions.autoStepDown?.inputMaxVoltageDropPercent ?? DEFAULT_STEP_DOWN_DROP_PERCENT;
  return sizePowerWire(project, source, target, voltage, amps, limitPercent);
}

export interface StepDownPlan {
  inputWire?: ReturnType<typeof sizeStepDownWire>;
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

export function calculateStepDownPlans(project: Project, libraries: Libraries, runPowerPlans: RunPowerPlan[], receivers: ReceiverPowerPlan[] = []): StepDownPlan[] {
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
    const outputVoltage = stepDown.outputVoltage ?? STEP_DOWN_OUTPUT_VOLTAGE;
    const psu = stepDown.psuInstanceId ? psuById.get(stepDown.psuInstanceId) : undefined;
    const sourceVoltage = psu ? productById.get(psu.psuProductId)?.voltage : undefined;
    const runIds = runsByStepDown.get(stepDown.id) ?? [];
    const incompatibleRunIds: string[] = [];
    const boards = receivers.filter(load => load.receiver.powerStepDownId === stepDown.id);
    let outputWatts = boards.reduce((sum, load) => sum + receiverInputLoad(load, outputVoltage).watts, 0);
    for (const runId of runIds) {
      const load = powerByRun.get(runId);
      if (!load) continue;
      if (load.voltage === outputVoltage) outputWatts += load.watts;
      else incompatibleRunIds.push(runId);
    }
    const inputWatts = outputWatts / (stepDown.efficiencyPercent / 100);
    return {
      stepDown, sourceVoltage, outputVoltage, controllerIds: [], automatic: false,
      receiverIds: boards.map(load => load.receiver.id), deviceRunIds: boards.flatMap(load => load.runIds),
      deviceLabels: boards.map(load => `${load.controllerLabel} / ${load.receiver.label}`),
      runIds, incompatibleRunIds, outputWatts, inputWatts,
      outputAmps: outputWatts / outputVoltage,
      inputAmps: isStepDownInputVoltage(sourceVoltage) && sourceVoltage > outputVoltage
        && (sourceVoltage !== 12 || stepDown.inputVoltage === 12) ? inputWatts / sourceVoltage : undefined,
      overloaded: outputWatts > stepDown.ratedOutputWatts + POWER_CAPACITY_EPSILON,
    };
  });
}

/** Virtual hardware, rebuilt from unpinned DC inputs on each planning pass. */
export function automaticStepDowns(project: Project, libraries: Libraries, loads: ControllerPowerPlan[], receivers: ReceiverPowerPlan[], branches: ReadonlyMap<string, RunPowerPlan[][]>, runPlans: RunPowerPlan[]) {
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
  const explicit = new Map<string, RunPowerPlan[]>();
  const powerById = new Map(runPlans.map(load => [load.runId, load]));
  for (const run of project.runs) {
    const id = run.powerStepDownId;
    const load = powerById.get(run.id);
    if (!id?.startsWith(AUTO_PREFIX) || !load || run.powerDisconnected) continue;
    const feeds = explicit.get(id) ?? [];
    feeds.push(load);
    explicit.set(id, feeds);
  }
  const byId = new Map(loads.map(load => [load.controller.id, load]));
  const attach = (key: string, label: string, watts: number, runIds: string[]) => {
    const id = `${AUTO_PREFIX}${key}`;
    const feeds = explicit.get(id);
    // A manually wired output must keep its identity when automatic groups repack.
    let stage = shareControllers && !feeds ? stages.find(s => s.outputWatts + watts <= Math.min(limit, ratedOutputWatts) + POWER_CAPACITY_EPSILON) : undefined;
    if (!stage) {
      stage = {
        stepDown: { id, label: `Auto ${stages.length + 1}`, inputVoltage, outputVoltage, ratedOutputWatts, efficiencyPercent },
        outputVoltage, controllerIds: [], receiverIds: [], deviceRunIds: [], deviceLabels: [], automatic: true,
        runIds: [], incompatibleRunIds: [], outputWatts: 0, outputAmps: 0, inputWatts: 0, overloaded: false,
      };
      stages.push(stage);
      for (const feed of feeds ?? []) {
        stage.runIds.push(feed.runId);
        if (feed.voltage === outputVoltage) stage.outputWatts += feed.watts;
        else stage.incompatibleRunIds.push(feed.runId);
      }
      explicit.delete(id);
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
    if ((!board.senderPort && !load.runIds.length) || board.powerStepDownId || board.powerDistroInstanceId || board.powerPsuInstanceId
      || board.psuOutput !== undefined || board.distroOutput !== undefined || pinned.has(`receiver:${board.id}`)) continue;
    if (!load.spec.voltages.includes(outputVoltage) || load.mixedVoltage || (load.voltage && load.voltage !== outputVoltage)) continue;
    const label = `${load.controllerLabel} / ${board.label}`;
    let stage = attach(`receiver:${board.id}`, label, receiverInputLoad(load, outputVoltage).watts, load.runIds);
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
  // A strip can itself be the anchor of an overflow converter. Pinning that
  // strip removes it from automatic branch allocation, but not its converter.
  for (const id of explicit.keys()) {
    if (id.startsWith(`${AUTO_PREFIX}branch:`)) attach(id.slice(AUTO_PREFIX.length), 'Strip feeds', 0, []);
  }
  for (const stage of stages) {
    stage.outputAmps = stage.outputWatts / outputVoltage;
    stage.overloaded = stage.outputWatts > ratedOutputWatts + POWER_CAPACITY_EPSILON;
    stage.inputWatts = stage.outputWatts / (efficiencyPercent / 100);
    const id = `psu-${stage.stepDown.id}`;
    const override = project.autoPsuOverrides?.[`psu:${id}`];
    const supply = libraries.powerSupplies.find(p => p.id === override && p.voltage === inputVoltage)
      ?? supplies.find(p => p.wattage * Math.min(1, a.psuMaxLoadFactor) + POWER_CAPACITY_EPSILON >= stage.inputWatts) ?? largest;
    if (!supply) continue;
    psus.push({ id, label: `${stage.stepDown.label} · ${inputVoltage}V PSU`, psuProductId: supply.id });
    stage.stepDown.psuInstanceId = id;
    stage.sourceVoltage = inputVoltage;
    stage.inputAmps = stage.inputWatts / inputVoltage;
  }
  return result;
}
