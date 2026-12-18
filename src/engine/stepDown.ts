import type { CalculationAssumptions, Libraries, Project, ProjectPsu, ProjectStepDown, Voltage } from '../types/models';
import { explicitPowerNodes, POWER_CAPACITY_EPSILON } from './autoPowerAllocation';
import { autoPsuScope, selectedPsuSeries } from './autoPsu';
import type { ControllerPowerPlan } from './controllerPower';
import type { ReceiverPowerPlan } from './receiverPower';
import { recommendWireGauge, type RunPowerPlan } from './powerPlan';
import { WIRE_SPECS } from './constants';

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

export function isStepDownInputVoltage(voltage: Voltage | undefined): voltage is 24 | 48 {
  return voltage === 24 || voltage === 48;
}

export function sizeStepDownWire(project: Project, source: string, target: string, voltage: Voltage, amps: number, limitPercent = DEFAULT_STEP_DOWN_DROP_PERCENT) {
  const cableId = JSON.stringify([source, target, 'power', null]);
  const length = project.cableLengthsMeters?.[cableId];
  const manual = project.cableGauges?.[cableId];
  const budget = voltage * limitPercent / 100;
  const recommendation = length !== undefined && amps > 0 ? recommendWireGauge(amps, length, voltage, budget) : undefined;
  const autoAwg = recommendation?.exceedsMaxGauge ? undefined : recommendation?.awg;
  const awg = manual ?? autoAwg;
  const spec = WIRE_SPECS.find(w => w.awg === awg);
  const drop = spec && length !== undefined && amps > 0 ? 2 * length * amps * spec.ohmsPerMeter : undefined;
  const warning = manual && !spec ? 'Manual gauge is outside the wire table; verify its rating.'
    : spec && amps > spec.ampacityAmps ? 'Current exceeds the selected wire rating.'
    : drop !== undefined && drop > budget ? 'Voltage drop exceeds the project limit.'
    : !manual && recommendation?.exceedsMaxGauge ? 'No listed gauge meets both limits, including 8 AWG.' : undefined;
  return { awg, autoAwg, amps, limitPercent, drop, dropPercent: drop === undefined ? undefined : drop * 100 / voltage, warning };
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
    const outputVoltage = stepDown.outputVoltage ?? STEP_DOWN_OUTPUT_VOLTAGE;
    const psu = stepDown.psuInstanceId ? psuById.get(stepDown.psuInstanceId) : undefined;
    const sourceVoltage = psu ? productById.get(psu.psuProductId)?.voltage : undefined;
    const runIds = runsByStepDown.get(stepDown.id) ?? [];
    const incompatibleRunIds: string[] = [];
    let outputWatts = 0;
    for (const runId of runIds) {
      const load = powerByRun.get(runId);
      if (!load) continue;
      if (load.voltage === outputVoltage) outputWatts += load.watts;
      else incompatibleRunIds.push(runId);
    }
    const inputWatts = outputWatts / (stepDown.efficiencyPercent / 100);
    return {
      stepDown, sourceVoltage, outputVoltage, controllerIds: [], receiverIds: [], deviceRunIds: [], deviceLabels: [], automatic: false,
      runIds, incompatibleRunIds, outputWatts, inputWatts,
      outputAmps: outputWatts / outputVoltage,
      inputAmps: isStepDownInputVoltage(sourceVoltage) ? inputWatts / sourceVoltage : undefined,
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
  // A strip can itself be the anchor of an overflow converter. Pinning that
  // strip removes it from automatic branch allocation, but not its converter.
  for (const id of explicit.keys()) {
    if (id.startsWith(`${AUTO_PREFIX}branch:`)) attach(id.slice(AUTO_PREFIX.length), 'Strip feeds', 0, []);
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
