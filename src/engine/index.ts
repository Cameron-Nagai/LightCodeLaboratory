import type { Libraries, PowerSupplyProduct, Project, ValidationIssue } from '../types/models';
import { calculateBom, type BomResult } from './bom';
import { calculateControllerPlan, type ControllerPlan } from './controllerPlan';
import { calculateDataPlan, type DataPlan } from './dataPlan';
import { calculateRunLoad, resolveEffectiveLedProduct, type RunLoad } from './load';
import { calculateMainsPlan, type MainsPlan } from './mains';
import { applyPowerChainSizing, calculateCommonGroundPlan, calculateDistroPlans, calculatePsuInstancePlans, calculateRunPowerPlan, planAutomaticPower, sizeDistroInputWire, type CommonGroundPlan, type DistroPlan, type PsuGroupPlan, type PsuInstancePlan, type RunPowerPlan } from './powerPlan';
import { POWER_CAPACITY_EPSILON, type AutoDistroFallback } from './autoPowerAllocation';
import { calculateControllerPowerPlans, type ControllerPowerPlan } from './controllerPower';
import { calculateReceiverPowerPlans, withReceiverFeeds, type ReceiverPowerPlan } from './receiverPower';
import { validUpstreamId } from './runChains';
import { automaticStepDowns, calculateStepDownPlans, sizeStepDownWire, STEP_DOWN_OUTPUT_VOLTAGE, type StepDownPlan } from './stepDown';
import { validateProjectPlan } from './validation';

export interface PowerPlan {
  runPowerPlans: RunPowerPlan[];
  receiverPlans: ReceiverPowerPlan[];
  controllerPlans: ControllerPowerPlan[];
  psuGroups: PsuGroupPlan[];
  distroPlans: DistroPlan[];
  psuInstancePlans: PsuInstancePlan[];
  stepDownPlans: StepDownPlan[];
  skippedStepDownControllerIds?: string[];
  mains: MainsPlan;
  autoDistroFallbacks: AutoDistroFallback[];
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

function withInheritedPowerChains(project: Project, rootByRun: ReadonlyMap<string, string>): Project {
  return {
    ...project,
    runs: project.runs.map((run) => {
      const rootId = rootByRun.get(run.id) ?? run.id;
      const inherited = rootId === run.id ? run : (() => {
        const root = project.runs.find((candidate) => candidate.id === rootId);
        return root ? {
          ...run,
          psuInstanceId: root.psuInstanceId,
          distroInstanceId: root.distroInstanceId,
          psuGroupId: root.psuGroupId,
          preferredPsuId: root.preferredPsuId,
          powerReceiverId: root.powerReceiverId,
          receiverPowerOutput: root.receiverPowerOutput,
          powerControllerId: root.powerControllerId,
          controllerPowerOutput: root.controllerPowerOutput,
          powerStepDownId: root.powerStepDownId,
          powerDisconnected: root.powerDisconnected,
          distroOutput: undefined,
        } : run;
      })();
      if (inherited.powerStepDownId) return {
        ...inherited,
        psuInstanceId: undefined,
        psuOutput: undefined,
        distroInstanceId: undefined,
        distroOutput: undefined,
        psuGroupId: undefined,
        preferredPsuId: undefined,
        powerReceiverId: undefined,
        receiverPowerOutput: undefined,
        powerControllerId: undefined,
        controllerPowerOutput: undefined,
      };
      // A controller pixel-power feed is an explicit physical source. Malformed legacy
      // combinations are reported against the original project, but calculation must not
      // also count the same load through a stale supply/distro/receiver binding.
      if (!inherited.powerControllerId) return inherited;
      return {
        ...inherited,
        psuInstanceId: undefined,
        distroInstanceId: undefined,
        psuGroupId: undefined,
        preferredPsuId: undefined,
        powerReceiverId: undefined,
        receiverPowerOutput: undefined,
        powerDisconnected: undefined,
        distroOutput: undefined,
        psuOutput: undefined,
      };
    }),
  };
}

/** Orchestrates the pure calculation pipeline: load → controllers/data → power → BOM → validation. */
export function calculateProjectPlan(project: Project, libraries: Libraries): ProjectPlan {
  const ledById = new Map(libraries.leds.map((led) => [led.id, led]));
  const validPairs = project.runs.flatMap((run) => {
    const led = ledById.get(run.ledProductId);
    return led ? [{ run, led: resolveEffectiveLedProduct(run, led), rawLed: led }] : [];
  });
  // Load sizing needs the raw library product: the legacy watts-per-pixel fallback
  // divides the unchanged library W/m by the original library density, not the override.
  const runLoads = validPairs.map(({ run, rawLed }) => calculateRunLoad(run, rawLed));
  const dataPlan = calculateDataPlan(project, libraries, runLoads);
  const controllerPlan = calculateControllerPlan(project, libraries, dataPlan, runLoads);
  const loadByRun = new Map(runLoads.map((load) => [load.runId, load]));
  const baseRunPowerPlans = validPairs.map(({ run, led, rawLed }) => calculateRunPowerPlan(run, led, loadByRun.get(run.id) ?? calculateRunLoad(run, rawLed), project.assumptions));
  const voltageByRun = new Map(runLoads.map((load) => [load.runId, load.voltage]));
  const rootByRun = new Map(project.runs.map((run) => [run.id, powerChainRootId(project, run.id, voltageByRun)]));
  const { project: powerProject, branches } = withReceiverFeeds(withInheritedPowerChains(project, rootByRun), libraries, dataPlan, baseRunPowerPlans, rootByRun);
  const distroIds = new Set(project.distros.map((distro) => distro.id));
  const psuInstanceIds = new Set(project.psus.map((psu) => psu.id));
  const stepDownVoltages = new Map(project.stepDowns?.map(stage => [stage.id, stage.outputVoltage ?? STEP_DOWN_OUTPUT_VOLTAGE]));
  const injectionFeedRunIds = new Set(powerProject.runs.filter((run) => {
    if (run.powerStepDownId) {
      const voltage = stepDownVoltages.get(run.powerStepDownId) ?? (project.assumptions.autoStepDown?.enabled && run.powerStepDownId.startsWith('auto-step-down-') ? project.assumptions.autoStepDown.outputVoltage : undefined);
      return !run.powerDisconnected && voltage !== undefined && voltageByRun.get(run.id) === voltage;
    }
    return !run.powerDisconnected && !run.powerControllerId && !run.powerReceiverId && (
      distroIds.has(run.distroInstanceId ?? '') || psuInstanceIds.has(run.psuInstanceId ?? '') || project.assumptions.autoPsuEnabled !== false
    );
  }).map((run) => run.id));
  const runPowerPlans = applyPowerChainSizing(
    baseRunPowerPlans,
    project.runs,
    (run) => ledById.get(run.ledProductId),
    project.assumptions,
    injectionFeedRunIds,
  );
  const receiverPlans = calculateReceiverPowerPlans(powerProject, libraries, runPowerPlans);
  const controllerPlans = calculateControllerPowerPlans(powerProject, libraries, runPowerPlans);
  const automatic = automaticStepDowns(powerProject, libraries, controllerPlans, receiverPlans, branches, runPowerPlans);
  const stageByController = new Map(automatic.stages.flatMap(stage => stage.controllerIds.map(id => [id, stage] as const)));
  const supplyProject = automatic.stages.length ? {
    ...powerProject,
    psus: [...powerProject.psus, ...automatic.psus],
    stepDowns: [...(powerProject.stepDowns ?? []), ...automatic.stages.map(stage => stage.stepDown)],
  } : powerProject;
  const baseDistroPlans = calculateDistroPlans(runPowerPlans, powerProject, libraries, receiverPlans, controllerPlans);
  const instancePoweredRunIds = new Set(powerProject.runs.flatMap((run) => {
    if (run.distroInstanceId && distroIds.has(run.distroInstanceId)) return [run.id];
    if (run.psuInstanceId && psuInstanceIds.has(run.psuInstanceId)) return [run.id];
    // Converter-fed runs are committed even when the converter reference is stale;
    // validation reports the missing module rather than falling back to automatic power.
    if (run.powerStepDownId) return [run.id];
    // Receiver-fed runs are committed to the receiver power path even when the board's
    // own DC input is missing or the reference is stale — validation reports those.
    if (run.powerReceiverId || run.powerControllerId) return [run.id];
    return [];
  }));
  for (const stage of automatic.stages) for (const id of stage.runIds) instancePoweredRunIds.add(id);
  const { psuGroups, distroSplits, generatedDistros, autoDistroFallbacks, controllerDistroFeeds } = planAutomaticPower(runPowerPlans, libraries, project.assumptions, powerProject.runs, instancePoweredRunIds, {
    project: supplyProject, distroPlans: baseDistroPlans, dataPlan, controllerPlans, rootByRun, stageByController,
  });
  const splitById = new Map(distroSplits.map((split) => [split.distro.id, split]));
  const generatedIds = new Set(generatedDistros.map(({ distro }) => distro.id));
  const plannedDistros = [...distroSplits, ...generatedDistros];
  const plannedDistroByRun = new Map(plannedDistros.flatMap((split) => split.runIds.map((runId) => [runId, split.distro.id] as const)));
  const controllerFeedById = new Map(controllerDistroFeeds.map((feed) => [feed.controllerId, feed.distroId] as const));
  const virtualLayout = plannedDistros.length > 0 || controllerDistroFeeds.length > 0;
  // Automatic controller distro feeds are virtual like generated boards: the stored project
  // keeps the controller in automatic mode, while planning sees the fused-output feed.
  const allocatedPowerProject = !virtualLayout ? supplyProject : {
    ...supplyProject,
    distros: [...powerProject.distros, ...plannedDistros.map((split) => split.distro)],
    runs: powerProject.runs.map((run) => {
      const distroInstanceId = plannedDistroByRun.get(run.id);
      return distroInstanceId ? { ...run, distroInstanceId, distroOutput: undefined } : run;
    }),
    controllers: powerProject.controllers.map((controller) => {
      const distroId = controllerFeedById.get(controller.id);
      return distroId ? { ...controller, powerDistroInstanceId: distroId } : controller;
    }),
  };
  const effectiveControllerPlans = !virtualLayout ? controllerPlans : calculateControllerPowerPlans(allocatedPowerProject, libraries, runPowerPlans);
  const partPlans = !virtualLayout ? baseDistroPlans : calculateDistroPlans(runPowerPlans, allocatedPowerProject, libraries, receiverPlans, effectiveControllerPlans);
  const autoPsuByDistro = new Map(psuGroups.flatMap((group) => group.fedDistroIds.map((id) => [id, group] as const)));
  const distroPlans = partPlans.map((plan) => {
    const autoPsu = autoPsuByDistro.get(plan.distro.id);
    const psu = autoPsu?.powerSupply;
    return {
      ...plan, autoSplitFrom: splitById.get(plan.distro.id)?.fromDistroId, autoGenerated: generatedIds.has(plan.distro.id) || undefined, autoPsu,
      inputWire: sizeDistroInputWire(project, plan, autoPsu),
      psuLoadPercent: psu ? plan.totalWatts / psu.wattage * 100 : plan.psuLoadPercent,
      psuOverloaded: psu ? plan.totalWatts > psu.wattage * Math.min(1, project.assumptions.psuMaxLoadFactor) + POWER_CAPACITY_EPSILON : plan.psuOverloaded,
    };
  });
  const stepDownPlans = [...calculateStepDownPlans(powerProject, libraries, runPowerPlans, receiverPlans), ...automatic.stages];
  const stageByReceiver = new Map(stepDownPlans.flatMap(stage => stage.receiverIds.map(id => [id, stage] as const)));
  for (const stage of stepDownPlans) {
    const { psuInstanceId, id } = stage.stepDown;
    if (!psuInstanceId || !stage.sourceVoltage || stage.inputAmps === undefined) continue;
    stage.inputWire = sizeStepDownWire(project, `psu:${psuInstanceId}`, `stepDown:${id}`,
      stage.sourceVoltage, stage.inputAmps, project.assumptions.autoStepDown?.inputMaxVoltageDropPercent);
  }
  const psuInstancePlans = calculatePsuInstancePlans(runPowerPlans, distroPlans, allocatedPowerProject, libraries, receiverPlans, effectiveControllerPlans, stepDownPlans);
  // Finalize receiver input state against the actual resolved source: a PSU instance must
  // exist, and a distro must itself be fed — directly (product or upstream instance) or by
  // an automatic group. The distro's load voltage is NOT its supply voltage.
  const resolveReceiver = (plan: ReceiverPowerPlan): ReceiverPowerPlan => {
    const receiver = plan.receiver;
    const stage = stageByReceiver.get(receiver.id);
    if (stage) return {
      ...plan, inputVoltage: stage.outputVoltage, powered: stagePowered(stage), stepDownId: stage.stepDown.id,
      stepDownWire: sizeStepDownWire(project, `stepDown:${stage.stepDown.id}`, `receiver:${receiver.id}`,
        stage.outputVoltage, plan.totalAmps, project.assumptions.autoStepDown?.maxVoltageDropPercent),
    };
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
  };
  const controllerProducts = new Map(libraries.controllers.map((product) => [product.id, product]));
  const controllerPlanById = new Map(effectiveControllerPlans.map((plan) => [plan.controller.id, plan]));
  const mains = calculateMainsPlan(project, psuGroups, psuInstancePlans, distroPlans, project.controllers.flatMap((controller) => {
    const product = controllerProducts.get(controller.controllerLibraryId);
    if (!product?.acInput) return [];
    const plan = controllerPlanById.get(controller.id);
    return [{
      key: `controller:${controller.id}`,
      label: controller.label,
      model: product.name,
      dcWatts: plan?.totalWatts ?? 0,
      acVa: product.acInput.maxVa,
      runIds: plan?.runIds ?? [],
    }];
  }));
  const stagePowered = (stage: StepDownPlan) => Boolean(stage.stepDown.psuInstanceId
    && mains.feeds.some(feed => feed.key === `instance:${stage.stepDown.psuInstanceId}` && feed.mainId));
  const finalizedReceiverPlans = receiverPlans.map(resolveReceiver);
  const finalizedControllerPlans = effectiveControllerPlans.map((plan) => {
    const controller = plan.controller;
    const product = controllerProducts.get(controller.controllerLibraryId);
    if (product?.acInput) {
      const feed = mains.feeds.find((candidate) => candidate.key === `controller:${controller.id}`);
      const builtIn = controller.internalSupplyVoltage !== undefined
        ? plan.spec.builtInSupply?.find((variant) => variant.voltage === controller.internalSupplyVoltage)
        : undefined;
      return { ...plan, powered: Boolean(feed?.mainId && builtIn), inputVoltage: builtIn?.voltage };
    }
    if (controller.powerDisconnected) return plan;
    const stage = stageByController.get(controller.id);
    if (stage) return {
      ...plan, inputVoltage: stage.outputVoltage,
      powered: stagePowered(stage),
    };
    const fromSupply = (supply: PowerSupplyProduct | undefined, mainsKey: string | undefined) => ({
      ...plan,
      powered: Boolean(supply && mainsKey && mains.feeds.some((feed) => feed.key === mainsKey && feed.mainId)),
      inputVoltage: supply?.voltage,
    });
    const distroPlan = controller.powerDistroInstanceId
      ? distroPlans.find((candidate) => candidate.distro.id === controller.powerDistroInstanceId)
      : undefined;
    if (distroPlan) {
      if (distroPlan.distro.psuInstanceId) {
        const instance = project.psus.find((psu) => psu.id === distroPlan.distro.psuInstanceId);
        const supply = instance ? libraries.powerSupplies.find((psuProduct) => psuProduct.id === instance.psuProductId) : undefined;
        return fromSupply(supply, `instance:${distroPlan.distro.psuInstanceId}`);
      }
      if (distroPlan.distro.psuProductId) return fromSupply(distroPlan.powerSupply, `distro:${distroPlan.distro.id}`);
      const group = psuGroups.find((candidate) => candidate.fedDistroIds.includes(distroPlan.distro.id));
      return fromSupply(group?.powerSupply, group?.groupId);
    }
    if (controller.powerPsuInstanceId) {
      const instance = project.psus.find((psu) => psu.id === controller.powerPsuInstanceId);
      const supply = instance ? libraries.powerSupplies.find((psuProduct) => psuProduct.id === instance.psuProductId) : undefined;
      return fromSupply(supply, `instance:${controller.powerPsuInstanceId}`);
    }
    const group = psuGroups.find((candidate) => candidate.poweredControllerIds.includes(controller.id));
    return fromSupply(group?.powerSupply, group?.groupId);
  });
  const powerPlan = { runPowerPlans, receiverPlans: finalizedReceiverPlans, controllerPlans: finalizedControllerPlans, psuGroups, distroPlans, psuInstancePlans, stepDownPlans, mains, autoDistroFallbacks, skippedStepDownControllerIds: automatic.skipped };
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
  const bom = calculateBom(project, libraries, { runLoads, runPowerPlans, psuGroups, distroPlans, psuInstancePlans, controllerPlan, stepDownPlans });
  const plan: ProjectPlan = { ...preValidationPlan, bom };
  return { ...plan, validationIssues: validateProjectPlan(project, libraries, plan) };
}

export * from './bom';
export * from './constants';
export * from './controllerPlan';
export * from './controllerPower';
export * from './dataPlan';
export * from './load';
export * from './mains';
export * from './powerPlan';
export * from './runChains';
export * from './stepDown';
export * from './units';
export * from './validation';
