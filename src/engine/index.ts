import type { Libraries, Project, ValidationIssue } from '../types/models';
import { calculateBom, type BomResult } from './bom';
import { calculateControllerPlan, type ControllerPlan } from './controllerPlan';
import { calculateDataPlan, type DataPlan } from './dataPlan';
import { calculateRunLoad, resolveEffectiveLedProduct, type RunLoad } from './load';
import { calculateMainsPlan, type MainsPlan } from './mains';
import { applyPowerChainSizing, calculateCommonGroundPlan, calculateDistroPlans, calculatePsuInstancePlans, calculateRunPowerPlan, sizePowerSupplies, type CommonGroundPlan, type DistroPlan, type PsuGroupPlan, type PsuInstancePlan, type RunPowerPlan } from './powerPlan';
import { validUpstreamId } from './runChains';
import { validateProjectPlan } from './validation';

export interface PowerPlan {
  runPowerPlans: RunPowerPlan[];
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
  const runPowerPlans = applyPowerChainSizing(
    baseRunPowerPlans,
    project.runs,
    (run) => ledById.get(run.ledProductId),
    project.assumptions,
  );
  const voltageByRun = new Map(runLoads.map((load) => [load.runId, load.voltage]));
  const powerProject = withInheritedPowerChains(project, voltageByRun);
  const distroPlans = calculateDistroPlans(runPowerPlans, powerProject, libraries);
  const psuInstancePlans = calculatePsuInstancePlans(runPowerPlans, distroPlans, powerProject, libraries);
  const distroIds = new Set(project.distros.map((distro) => distro.id));
  const psuInstanceIds = new Set(project.psus.map((psu) => psu.id));
  const instancePoweredRunIds = new Set(powerProject.runs.flatMap((run) => {
    if (run.distroInstanceId && distroIds.has(run.distroInstanceId)) return [run.id];
    if (run.psuInstanceId && psuInstanceIds.has(run.psuInstanceId)) return [run.id];
    return [];
  }));
  const psuGroups = sizePowerSupplies(runPowerPlans, libraries, project.assumptions, powerProject.runs, instancePoweredRunIds, { project: powerProject, distroPlans, dataPlan });
  const mains = calculateMainsPlan(project, psuGroups, psuInstancePlans, distroPlans);
  const powerPlan = { runPowerPlans, psuGroups, distroPlans, psuInstancePlans, mains };
  const commonGround = calculateCommonGroundPlan(powerProject, powerPlan, dataPlan);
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
