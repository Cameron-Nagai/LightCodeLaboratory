import type { Libraries, PowerSupplyProduct, Project, ValidationIssue } from '../types/models';
import { calculateBom, type BomResult } from './bom';
import { rateBusBars } from './busBar';
import { calculateControllerPlan, type ControllerPlan } from './controllerPlan';
import { calculateDataPlan, type DataPlan } from './dataPlan';
import { calculateRunLoad, resolveEffectiveLedProduct, type RunLoad } from './load';
import { withDecoderVoltages } from './lighting';
import { calculateMainsPlan, type MainsPlan } from './mains';
import { applyPowerChainSizing, calculateCommonGroundPlan, calculateDistroPlans, calculatePsuInstancePlans, calculateRunPowerPlan, distroInputSource, hasPairedReturn, planAutomaticPower, sizeDistroInputWire, type CommonGroundPlan, type DistroPlan, type InjectionPointKey, type PsuGroupPlan, type PsuInstancePlan, type RunPowerPlan } from './powerPlan';
import { distroOutputLoads, POWER_CAPACITY_EPSILON, type AutoDistroFallback } from './autoPowerAllocation';
import { calculateControllerPowerPlans, pixelGroundPortCount, type ControllerPowerPlan } from './controllerPower';
import { calculateReceiverPowerPlans, receiverInputLoad, withReceiverFeeds, type ReceiverPowerPlan } from './receiverPower';
import { validUpstreamId } from './runChains';
import { automaticStepDowns, calculateStepDownPlans, sizeStepDownWire, type StepDownPlan } from './stepDown';
import { validateProjectPlan } from './validation';
import { assignOutputs, heldPowerAllocation, outputKey } from './autoOutputPins';

export interface PowerPlan {
  lightingModules: NonNullable<Project['lightingModules']>;
  runPowerPlans: RunPowerPlan[];
  receiverPlans: (ReceiverPowerPlan & { input: ReturnType<typeof receiverInputLoad> })[];
  controllerPlans: ControllerPowerPlan[];
  controllerGroundPorts: Record<string, number>;
  receiverGroundPorts: Record<string, number>;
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

/** Includes converter supplies, automatic groups and legacy dedicated distro supplies. */
export function countPowerSupplies(power: PowerPlan) {
  return power.psuInstancePlans.length + power.psuGroups.reduce((sum, group) => sum + group.count, 0)
    + power.distroPlans.filter(board => board.distro.psuProductId && !board.distro.psuInstanceId).length;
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
  // Saved designs and library edits may not have passed through the wiring editor.
  project = withDecoderVoltages(project, libraries);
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
  // Size candidate leads before allocating hardware. Pixel outputs on a receiver
  // or controller are not an independent supply for extra injection cables.
  const injectionFeedRunIds = new Set(powerProject.runs.filter(run => !run.powerDisconnected
    && !run.powerControllerId && !run.powerReceiverId && (run.powerStepDownId || run.psuInstanceId
      || run.distroInstanceId || project.assumptions.autoPsuEnabled !== false)).map(run => run.id));
  const sizeChains = (plans: RunPowerPlan[], unavailableTaps?: Map<string, Set<InjectionPointKey>>) => applyPowerChainSizing(
    plans,
    project.runs,
    (run) => ledById.get(run.ledProductId),
    project.assumptions,
    injectionFeedRunIds,
    loadByRun,
    project.dcReturns,
    unavailableTaps,
  );
  const runPowerPlans = sizeChains(baseRunPowerPlans);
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
    if (run.distroInstanceId || run.psuInstanceId) return [run.id];
    // Converter-fed runs are committed even when the converter reference is stale;
    // validation reports the missing module rather than falling back to automatic power.
    if (run.powerStepDownId) return [run.id];
    // Receiver-fed runs are committed to the receiver power path even when the board's
    // own DC input is missing or the reference is stale — validation reports those.
    if (run.powerReceiverId || run.powerControllerId) return [run.id];
    return [];
  }));
  for (const stage of automatic.stages) for (const id of stage.runIds) instancePoweredRunIds.add(id);
  const powerByRun = new Map(runPowerPlans.map(run => [run.runId, run]));
  const { psuGroups, distroSplits, generatedDistros, autoDistroFallbacks, controllerDistroFeeds } = project.powerOverride
    ? heldPowerAllocation(supplyProject, libraries, instancePoweredRunIds, powerByRun, rootByRun)
    : planAutomaticPower(runPowerPlans, libraries, project.assumptions, powerProject.runs, instancePoweredRunIds, {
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
  if (project.powerOverride) {
    for (const group of psuGroups) {
      const direct = group.runIds.map(id => powerByRun.get(id)!);
      const boards = partPlans.filter(board => group.fedDistroIds.includes(board.distro.id));
      const controllers = effectiveControllerPlans.filter(c => group.poweredControllerIds.includes(c.controller.id));
      const loads = [...boards, ...controllers];
      group.groupWatts = direct.reduce((sum, run) => sum + run.watts, 0) + loads.reduce((sum, load) => sum + load.totalWatts, 0);
      group.mixedVoltage = [...direct, ...loads].some(load => load.voltage !== undefined && load.voltage !== group.powerSupply?.voltage)
        || loads.some(load => load.mixedVoltage);
      group.loadPercent = group.powerSupply ? group.groupWatts / group.powerSupply.wattage * 100 : 0;
      group.overloaded = group.loadPercent > project.assumptions.psuMaxLoadFactor * 100 + POWER_CAPACITY_EPSILON;
    }
  }
  const autoPsuByDistro = new Map(psuGroups.flatMap((group) => group.fedDistroIds.map((id) => [id, group] as const)));
  const distroPlans = partPlans.map((plan) => {
    const pins = project.autoOutputPins?.[`distro:${plan.distro.id}`];
    if (pins && plan.product && (generatedIds.has(plan.distro.id) || splitById.has(plan.distro.id))) {
      assignOutputs(plan.outputAssignments, pins, plan.product.outputCount,
        feed => outputKey(feed.runId ? `run:${feed.runId}` : feed.controllerId ? `controller:${feed.controllerId}` : `receiver:${feed.receiverId}`, feed.injectionKey),
        feed => feed.output, (feed, output) => { feed.output = output; });
      plan.outputAssignments.sort((a, b) => a.output - b.output);
    }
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
  const psuInstancePlans = calculatePsuInstancePlans(runPowerPlans, distroPlans, allocatedPowerProject, libraries, receiverPlans, effectiveControllerPlans, stepDownPlans);
  // Finalize receiver input state against the actual resolved source: a PSU instance must
  // exist, and a distro must itself be fed — directly (product or upstream instance) or by
  // an automatic group. The distro's load voltage is NOT its supply voltage.
  const resolveReceiver = (plan: ReceiverPowerPlan): ReceiverPowerPlan => {
    const receiver = plan.receiver;
    const stage = stageByReceiver.get(receiver.id);
    if (stage) return { ...plan, inputVoltage: stage.outputVoltage, powered: stagePowered(stage), stepDownId: stage.stepDown.id };
    if (receiver.powerPsuInstanceId) {
      const instance = project.psus.find((psu) => psu.id === receiver.powerPsuInstanceId);
      const product = instance ? libraries.powerSupplies.find((psuProduct) => psuProduct.id === instance.psuProductId) : undefined;
      const powered = Boolean(product && liveMains.has(`instance:${receiver.powerPsuInstanceId}`)
        && hasPairedReturn(project, `psu:${receiver.powerPsuInstanceId}`, `receiver:${receiver.id}`));
      return { ...plan, powered, inputVoltage: product?.voltage };
    }
    if (receiver.powerDistroInstanceId) {
      const distroPlan = distroPlans.find((candidate) => candidate.distro.id === receiver.powerDistroInstanceId);
      if (!distroPlan) return { ...plan, powered: false, inputVoltage: undefined };
      const supply = distroPlan.powerSupply ?? distroPlan.autoPsu?.powerSupply;
      return { ...plan, powered: liveDistroDevices.has(`receiver:${receiver.id}`), inputVoltage: supply?.voltage };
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
      acWatts: product.acInput.estimatedWatts,
      runIds: plan?.runIds ?? [],
    }];
  }));
  const liveMains = new Set(mains.feeds.filter(feed => feed.mainId).map(feed => feed.key));
  const liveDistroDevices = new Set<string>();
  const liveRoots = new Set<string>();
  const unavailableTaps = new Map<string, Set<InjectionPointKey>>();
  for (const board of distroPlans) {
    const input = distroInputSource(project, board);
    const live = input && liveMains.has(input.mainsKey);
    if (!live) board.inputWire = undefined;
    for (const output of board.outputAssignments) {
      const physical = output.output <= (board.product?.outputCount ?? 0);
      if (output.runId) {
        if (live && physical && output.kind === 'primary') liveRoots.add(output.runId);
        if (live && !physical && output.injectionKey !== undefined) {
          const keys = unavailableTaps.get(output.runId) ?? new Set<InjectionPointKey>();
          keys.add(output.injectionKey);
          unavailableTaps.set(output.runId, keys);
        }
        continue;
      }
      const target = output.receiverId ? `receiver:${output.receiverId}` : `controller:${output.controllerId}`;
      if (live && physical && hasPairedReturn(project, `distro:${board.distro.id}`, target)) {
        liveDistroDevices.add(target);
      } else {
        output.unverified = true;
        output.amps = 0;
      }
    }
  }
  // A reservation beyond the board's physical sockets is not an injection source.
  // Re-solve just the affected chains, keeping the reservations visible for repair.
  const resized = new Map<string, RunPowerPlan>();
  if (unavailableTaps.size) {
    const roots = new Set([...unavailableTaps.keys()].map(id => rootByRun.get(id)));
    const affected = baseRunPowerPlans.filter(p => roots.has(rootByRun.get(p.runId)));
    for (const power of sizeChains(affected, unavailableTaps)) resized.set(power.runId, power);
  }
  for (const stage of stepDownPlans) {
    const { psuInstanceId, id, inputVoltage } = stage.stepDown;
    if (!psuInstanceId || stage.inputAmps === undefined || !stage.sourceVoltage || stage.sourceVoltage <= stage.outputVoltage
      || (inputVoltage && inputVoltage !== stage.sourceVoltage) || !liveMains.has(`instance:${psuInstanceId}`)) continue;
    stage.inputWire = sizeStepDownWire(project, `psu:${psuInstanceId}`, `stepDown:${id}`,
      stage.sourceVoltage, stage.inputAmps);
  }
  const stagePowered = (stage: StepDownPlan) => stage.inputWire !== undefined;
  const finalizedReceiverPlans = receiverPlans.map(board => {
    const plan = resolveReceiver(board);
    const input = receiverInputLoad(plan);
    const stepDownWire = plan.powered && plan.stepDownId && plan.inputVoltage
      ? sizeStepDownWire(project, `stepDown:${plan.stepDownId}`, `receiver:${plan.receiver.id}`, plan.inputVoltage, input.amps)
      : undefined;
    return { ...plan, input, stepDownWire, overloaded: input.amps > plan.spec.maxAmps + POWER_CAPACITY_EPSILON };
  });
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
    const fromSupply = (supply: PowerSupplyProduct | undefined, mainsKey: string | undefined, source: string) => ({
      ...plan,
      powered: Boolean(supply && mainsKey && liveMains.has(mainsKey) && hasPairedReturn(project, source, `controller:${controller.id}`)),
      inputVoltage: supply?.voltage,
    });
    const distroPlan = controller.powerDistroInstanceId
      ? distroPlans.find((candidate) => candidate.distro.id === controller.powerDistroInstanceId)
      : undefined;
    if (distroPlan) {
      const supply = distroPlan.powerSupply ?? distroPlan.autoPsu?.powerSupply;
      return { ...plan, powered: liveDistroDevices.has(`controller:${controller.id}`), inputVoltage: supply?.voltage };
    }
    if (controller.powerPsuInstanceId) {
      const instance = project.psus.find((psu) => psu.id === controller.powerPsuInstanceId);
      const supply = instance ? libraries.powerSupplies.find((psuProduct) => psuProduct.id === instance.psuProductId) : undefined;
      return fromSupply(supply, `instance:${controller.powerPsuInstanceId}`, `psu:${controller.powerPsuInstanceId}`);
    }
    const group = psuGroups.find((candidate) => candidate.poweredControllerIds.includes(controller.id));
    return fromSupply(group?.powerSupply, group?.groupId, `group:${group?.groupId}`);
  });
  // Only a compatible, connected path in the allocated layout can supply a run.
  // Keep LED demand and output reservations visible even on unpowered hardware.
  const supplied = new Set<string>();
  const supplyRuns = (ids: string[], voltage?: number) => {
    if (voltage === undefined) return;
    for (const id of ids) if (voltageByRun.get(id) === voltage) supplied.add(id);
  };
  for (const group of psuGroups) if (liveMains.has(group.groupId)) supplyRuns(group.runIds, group.powerSupply?.voltage);
  for (const plan of psuInstancePlans) if (liveMains.has(`instance:${plan.psu.id}`)) supplyRuns(plan.directRunIds, plan.product?.voltage);
  for (const board of distroPlans) supplyRuns(board.runIds.filter(id => liveRoots.has(rootByRun.get(id) ?? id)), board.voltage);
  for (const stage of stepDownPlans) if (stagePowered(stage)) supplyRuns(stage.runIds, stage.outputVoltage);
  for (const board of [...finalizedControllerPlans, ...finalizedReceiverPlans]) {
    if (!board.powered || board.mixedVoltage) continue;
    for (const output of board.outputs) {
      if (output.output >= 1 && output.output <= board.spec.outputs) supplyRuns(output.runIds, board.inputVoltage);
    }
  }
  for (const run of powerProject.runs) if (run.powerDisconnected) supplied.delete(run.id);
  const finalizedRuns = runPowerPlans.map((power, i) => supplied.has(power.runId)
    ? resized.get(power.runId) ?? power : { ...baseRunPowerPlans[i], noFeed: true });
  for (const board of distroPlans) {
    for (const output of board.outputAssignments) {
      if (!output.runId) continue;
      if (!supplied.has(output.runId) || output.output > (board.product?.outputCount ?? 0)) {
        output.unverified = true;
        output.amps = 0;
      } else {
        const power = resized.get(output.runId);
        if (!power) continue;
        const feed = output.injectionKey === undefined ? power.circuit?.input : power.circuit?.injections[output.injectionKey];
        output.amps = feed?.amps ?? (output.kind === 'primary' ? power.chainInputAmps ?? power.amps : 0);
        output.unverified = !feed;
      }
    }
    board.maxEstimatedOutputAmps = Math.max(0, ...distroOutputLoads(board.outputAssignments).values());
    board.outputOverloaded = !!board.product && board.maxEstimatedOutputAmps > board.product.outputMaxAmps + POWER_CAPACITY_EPSILON;
  }
  const controllerGroundPorts = Object.fromEntries(project.controllers.map(c => [
    c.id, pixelGroundPortCount(libraries.controllers.find(p => p.id === c.controllerLibraryId)),
  ]));
  const receiverGroundPorts = Object.fromEntries(project.controllers.flatMap(c => (c.receivers ?? []).map(board => [
    board.id, pixelGroundPortCount(libraries.receivers.find(p => p.id === board.receiverProductId)),
  ])));
  const powerPlan = {
    lightingModules: project.lightingModules ?? [], runPowerPlans: finalizedRuns, receiverPlans: finalizedReceiverPlans,
    controllerPlans: finalizedControllerPlans, controllerGroundPorts, receiverGroundPorts, psuGroups, distroPlans,
    psuInstancePlans, stepDownPlans, mains, autoDistroFallbacks, skippedStepDownControllerIds: automatic.skipped,
  };
  rateBusBars(project, powerPlan);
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
  const bom = calculateBom(project, libraries, { runLoads, runPowerPlans: finalizedRuns, psuGroups, distroPlans, psuInstancePlans, controllerPlan, stepDownPlans });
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
