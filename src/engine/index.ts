import type { Libraries, Project, ProjectController, ValidationIssue } from '../types/models';
import { calculateBom, type BomResult } from './bom';
import { calculateControllerPlan, suggestCheapestControllers, type ControllerPlan } from './controllerPlan';
import { calculateDataPlan, type DataPlan } from './dataPlan';
import { calculateRunLoad, resolveEffectiveLedProduct, type RunLoad } from './load';
import { calculateCommonGroundPlan, calculateDistroPlans, calculateMainsSummary, calculatePsuInstancePlans, calculateRunPowerPlan, sizePowerSupplies, type CommonGroundPlan, type DistroPlan, type MainsSummary, type PsuGroupPlan, type PsuInstancePlan, type RunPowerPlan } from './powerPlan';
import { validateProjectPlan } from './validation';

export interface PowerPlan {
  runPowerPlans: RunPowerPlan[];
  psuGroups: PsuGroupPlan[];
  distroPlans: DistroPlan[];
  psuInstancePlans: PsuInstancePlan[];
  mains: MainsSummary;
}

export interface ProjectPlan {
  runLoads: RunLoad[];
  dataPlan: DataPlan;
  powerPlan: PowerPlan;
  commonGround: CommonGroundPlan;
  controllerPlan: ControllerPlan;
  bom: BomResult;
  validationIssues: ValidationIssue[];
  effectiveProject: Project;
}

function withSuggestedControllers(project: Project, libraries: Libraries, runLoads: RunLoad[]): Project {
  if (project.controllers.length > 0 || runLoads.length === 0) return project;
  const suggestion = suggestCheapestControllers(project, libraries, runLoads);
  const controllers: ProjectController[] = [];
  for (const selection of suggestion.selections) {
    for (let index = 0; index < selection.quantity; index += 1) {
      controllers.push({
        id: `suggested-${selection.controller.id}-${index + 1}`,
        controllerLibraryId: selection.controller.id,
        label: `${selection.controller.name} ${index + 1}`,
        protocol: selection.controller.protocolsSupported[0] ?? 'Art-Net',
        ipAddress: '',
        startUniverse: project.assumptions.defaultStartUniverse,
      });
    }
  }
  return { ...project, controllers };
}

/** Orchestrates the pure calculation pipeline: load → controllers/data → power → BOM → validation. */
export function calculateProjectPlan(project: Project, libraries: Libraries): ProjectPlan {
  const ledById = new Map(libraries.leds.map((led) => [led.id, led]));
  const validPairs = project.runs.flatMap((run) => {
    const led = ledById.get(run.ledProductId);
    return led ? [{ run, led: resolveEffectiveLedProduct(run, led) }] : [];
  });
  const runLoads = validPairs.map(({ run, led }) => calculateRunLoad(run, led));
  const effectiveProject = withSuggestedControllers(project, libraries, runLoads);
  const dataPlan = calculateDataPlan(effectiveProject, libraries, runLoads);
  const controllerPlan = calculateControllerPlan(effectiveProject, libraries, dataPlan, runLoads);
  const runPowerPlans = validPairs.map(({ run, led }) => calculateRunPowerPlan(run, led, calculateRunLoad(run, led), project.assumptions));
  const distroPlans = calculateDistroPlans(runPowerPlans, project, libraries);
  const psuInstancePlans = calculatePsuInstancePlans(runPowerPlans, distroPlans, project, libraries);
  const distroIds = new Set(project.distros.map((distro) => distro.id));
  const psuInstanceIds = new Set(project.psus.map((psu) => psu.id));
  const instancePoweredRunIds = new Set(project.runs.flatMap((run) => {
    if (run.distroInstanceId && distroIds.has(run.distroInstanceId)) return [run.id];
    if (run.psuInstanceId && psuInstanceIds.has(run.psuInstanceId)) return [run.id];
    return [];
  }));
  const psuGroups = sizePowerSupplies(runPowerPlans, libraries, project.assumptions, project.runs, instancePoweredRunIds);
  const mains = calculateMainsSummary(runPowerPlans.reduce((sum, plan) => sum + plan.watts, 0), project);
  const powerPlan = { runPowerPlans, psuGroups, distroPlans, psuInstancePlans, mains };
  const commonGround = calculateCommonGroundPlan(project, powerPlan, dataPlan);
  const preValidationPlan = {
    runLoads,
    dataPlan,
    powerPlan,
    commonGround,
    controllerPlan,
    bom: { lines: [], summary: { partsSubtotal: 0, markupAmount: 0, laborCost: 0, taxableSubtotal: 0, taxAmount: 0, grandTotal: 0, depositAmount: 0 } },
    validationIssues: [],
    effectiveProject,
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
export * from './powerPlan';
export * from './units';
export * from './validation';
