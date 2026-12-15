import type { Libraries, Project, ValidationIssue } from '../types/models';
import { calculateBom, type BomResult } from './bom';
import { calculateControllerPlan, type ControllerPlan } from './controllerPlan';
import { calculateDataPlan, type DataPlan } from './dataPlan';
import { calculateRunLoad, resolveEffectiveLedProduct, type RunLoad } from './load';
import { calculateMainsPlan, type MainsPlan } from './mains';
import { applyPowerChainSizing, calculateCommonGroundPlan, calculateDistroPlans, calculatePsuInstancePlans, calculateRunPowerPlan, planAutomaticPower, type CommonGroundPlan, type DistroPlan, type PsuGroupPlan, type PsuInstancePlan, type RunPowerPlan } from './powerPlan';
import { calculateReceiverPowerPlans, type ReceiverPowerPlan } from './receiverPower';
import { validUpstreamId } from './runChains';
import { POWER_CAPACITY_EPSILON } from './autoPowerAllocation';
import { validateProjectPlan } from './validation';

export interface PowerPlan {
  runPowerPlans: RunPowerPlan[];
  receiverPlans: ReceiverPowerPlan[];
  psuGroups: PsuGroupPlan[];
  distroPlans: DistroPlan[];
  psuInstancePlans: PsuInstancePlan[];
  mains: MainsPlan;
}

export interface ProjectPlan {
  runLoads: RunLoad[];
  dataPlan: DataPlan;
  powerPlan: PowerPlan;
  commonGround: CommonGroundPlan;
  controllerPlan: ControllerPlan;
  bom: BomResult;
  validationIssues: ValidationIssue[];
}

function powerChainRootId(project: Project, runId: string, voltageByRun: ReadonlyMap<string, number>): string {
  let current = project.runs.find((run) => run.id === runId);
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    const upstreamId = validUpstreamId(project.runs, current, 'powerFromRunId');
    if (!upstreamId) return current.id;
    const upstream = project.runs.find((run) => run.id === upstreamId);
    if (!upstream) return current.id;
    const currentVoltage = voltageByRun.get(current.id);
    const upstreamVoltage = voltageByRun.get(upstream.id);
    if (currentVoltage !== undefined && upstreamVoltage !== undefined && currentVoltage !== upstreamVoltage) return current.id;
    current = upstream;
  }
  return runId;
}

function withInheritedPowerChains(project: Project, voltageByRun: ReadonlyMap<string, number>): Project {
  return {
    ...project,
    runs: project.runs.map((run) => {
      const rootId = powerChainRootId(project, run.id, voltageByRun);
      if (rootId === run.id) return run;
      const root = project.runs.find((candidate) => candidate.id === rootId);
      if (!root) return run;
      return {
        ...run,
        psuInstanceId: root.psuInstanceId,
        distroInstanceId: root.distroInstanceId,
        psuGroupId: root.psuGroupId,
        preferredPsuId: root.preferredPsuId,
        powerReceiverId: root.powerReceiverId,
        receiverPowerOutput: root.receiverPowerOutput,
        powerDisconnected: root.powerDisconnected,
        distroOutput: undefined,
      };
    }),
  };
}

/** Orchestrates the pure calculation pipeline: load → controllers/data → power → BOM → validation. */
export function calculateProjectPlan(project: Project, libraries: Libraries): ProjectPlan {
  const ledById = new Map(libraries.leds.map((led) => [led.id, led]));
  const validPairs = project.runs.flatMap((run) => {
    const led = ledById.get(run.ledProductId);
    return led ? [{ run, led: resolveEffectiveLedProduct(run, led) }] : [];
  });
  const runLoads = validPairs.map(({ run, led }) => calculateRunLoad(run, led));
  const dataPlan = calculateDataPlan(project, libraries, runLoads);
  const controllerPlan = calculateControllerPlan(project, libraries, dataPlan, runLoads);
  const loadByRun = new Map(runLoads.map((load) => [load.runId, load]));
  const baseRunPowerPlans = validPairs.map(({ run, led }) => calculateRunPowerPlan(run, led, loadByRun.get(run.id) ?? calculateRunLoad(run, led), project.assumptions));
  const voltageByRun = new Map(runLoads.map((load) => [load.runId, load.voltage]));
  const rootByRun = new Map(project.runs.map((run) => [run.id, powerChainRootId(project, run.id, voltageByRun)]));
  const powerProject = withInheritedPowerChains(project, voltageByRun);
  const distroIds = new Set(project.distros.map((distro) => distro.id));
  const psuInstanceIds = new Set(project.psus.map((psu) => psu.id));
  const injectionFeedRunIds = new Set(powerProject.runs.filter((run) =>
    !run.powerDisconnected && !run.powerReceiverId && (
      distroIds.has(run.distroInstanceId ?? '') || psuInstanceIds.has(run.psuInstanceId ?? '') || project.assumptions.autoPsuEnabled !== false
    )
  ).map((run) => run.id));
  const runPowerPlans = applyPowerChainSizing(
    baseRunPowerPlans,
    project.runs,
    (run) => ledById.get(run.ledProductId),
    project.assumptions,
    injectionFeedRunIds,
  );
  const receiverPlans = calculateReceiverPowerPlans(powerProject, libraries, runPowerPlans);
  const baseDistroPlans = calculateDistroPlans(runPowerPlans, powerProject, libraries, receiverPlans);
  const instancePoweredRunIds = new Set(powerProject.runs.flatMap((run) => {
    if (run.distroInstanceId && distroIds.has(run.distroInstanceId)) return [run.id];
    if (run.psuInstanceId && psuInstanceIds.has(run.psuInstanceId)) return [run.id];
    // Receiver-fed runs are committed to the receiver power path even when the board's
    // own DC input is missing or the reference is stale — validation reports those.
    if (run.powerReceiverId) return [run.id];
    return [];
  }));
  const { psuGroups, distroSplits } = planAutomaticPower(runPowerPlans, libraries, project.assumptions, powerProject.runs, instancePoweredRunIds, {
    project: powerProject, distroPlans: baseDistroPlans, dataPlan, rootByRun,
  });
  const splitById = new Map(distroSplits.map((split) => [split.distro.id, split]));
  const splitDistroByRun = new Map(distroSplits.flatMap((split) => split.runIds.map((runId) => [runId, split.distro.id] as const)));
  const allocatedPowerProject = distroSplits.length === 0 ? powerProject : {
    ...powerProject,
    distros: [...powerProject.distros, ...distroSplits.map((split) => split.distro)],
    runs: powerProject.runs.map((run) => {
      const distroInstanceId = splitDistroByRun.get(run.id);
      return distroInstanceId ? { ...run, distroInstanceId, distroOutput: undefined } : run;
    }),
  };
  const partPlans = distroSplits.length === 0 ? baseDistroPlans : calculateDistroPlans(runPowerPlans, allocatedPowerProject, libraries, receiverPlans);
  const autoPsuByDistro = new Map(psuGroups.flatMap((group) => group.fedDistroIds.map((id) => [id, group] as const)));
  const distroPlans = partPlans.map((plan) => {
    const autoPsu = autoPsuByDistro.get(plan.distro.id);
    const psu = autoPsu?.powerSupply;
    return {
      ...plan,
      autoSplitFrom: splitById.get(plan.distro.id)?.fromDistroId,
      autoPsu,
      psuLoadPercent: psu ? plan.totalWatts / psu.wattage * 100 : plan.psuLoadPercent,
      psuOverloaded: psu ? plan.totalWatts > psu.wattage * Math.min(1, project.assumptions.psuMaxLoadFactor) + POWER_CAPACITY_EPSILON : plan.psuOverloaded,
    };
  });
  const psuInstancePlans = calculatePsuInstancePlans(runPowerPlans, distroPlans, allocatedPowerProject, libraries, receiverPlans);
  // Finalize receiver input state against the actual resolved source: a PSU instance must
  // exist, and a distro must itself be fed — directly (product or upstream instance) or by
  // an automatic group. The distro's load voltage is NOT its supply voltage.
  const finalizedReceiverPlans = receiverPlans.map((plan) => {
    const receiver = plan.receiver;
    if (receiver.powerPsuInstanceId) {
      const instance = project.psus.find((psu) => psu.id === receiver.powerPsuInstanceId);
      const product = instance ? libraries.powerSupplies.find((psuProduct) => psuProduct.id === instance.psuProductId) : undefined;
      return { ...plan, powered: Boolean(product), inputVoltage: product?.voltage };
    }
    if (receiver.powerDistroInstanceId) {
      const distroPlan = distroPlans.find((candidate) => candidate.distro.id === receiver.powerDistroInstanceId);
      if (!distroPlan) return { ...plan, powered: false, inputVoltage: undefined };
      const supply = distroPlan.powerSupply ?? psuGroups.find((group) => group.fedDistroIds.includes(distroPlan.distro.id))?.powerSupply;
      return { ...plan, powered: Boolean(supply), inputVoltage: supply?.voltage };
    }
    return { ...plan, powered: false, inputVoltage: undefined };
  });
  const mains = calculateMainsPlan(project, psuGroups, psuInstancePlans, distroPlans);
  const powerPlan = { runPowerPlans, receiverPlans: finalizedReceiverPlans, psuGroups, distroPlans, psuInstancePlans, mains };
  const commonGround = calculateCommonGroundPlan(allocatedPowerProject, powerPlan, dataPlan, libraries);
  const preValidationPlan = {
    runLoads,
    dataPlan,
    powerPlan,
    commonGround,
    controllerPlan,
    bom: { lines: [], summary: { partsSubtotal: 0, markupAmount: 0, laborCost: 0, taxableSubtotal: 0, taxAmount: 0, grandTotal: 0, depositAmount: 0 } },
    validationIssues: [],
  } satisfies ProjectPlan;
  const bom = calculateBom(project, libraries, { runLoads, runPowerPlans, psuGroups, distroPlans, psuInstancePlans, controllerPlan });
  const plan: ProjectPlan = { ...preValidationPlan, bom };
  return { ...plan, validationIssues: validateProjectPlan(project, libraries, plan) };
}

export * from './bom';
export * from './constants';
export * from './controllerPlan';
export * from './dataPlan';
export * from './load';
export * from './mains';
export * from './powerPlan';
export * from './runChains';
export * from './units';
export * from './validation';
