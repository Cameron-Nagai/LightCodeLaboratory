import { isBusBar } from './busBar';
import type { Libraries, Project, Run, Voltage } from '../types/models';
import { calculateProjectPlan, type PowerPlan } from './index';
import { distroRunFeeds, explicitPowerNodes, POWER_CAPACITY_EPSILON } from './autoPowerAllocation';
import { autoPsuScope } from './autoPsu';
import { configuredMainSource } from './mains';
import { calculateRunLoad, resolveEffectiveLedProduct } from './load';
import { applyPowerChainSizing } from './powerPlan';
import { receiverPowerSpec } from './receiverPower';

function poweredBoards(project: Project, power: PowerPlan) {
  const existingDistroIds = new Set(project.distros.map(({ id }) => id));
  const feedByKey = new Map(power.mains.feeds.map((feed) => [feed.key, feed]));
  const instanceById = new Map(power.psuInstancePlans.map((instance) => [instance.psu.id, instance]));
  return power.distroPlans.flatMap((board) => {
    const { distro, product, autoPsu } = board;
    if (isBusBar(distro.distroLibraryId)) return [];
    const supply = board.powerSupply ?? autoPsu?.powerSupply;
    if (board.outputAssignments.some((feed) => feed.unverified)) return [];
    if (!supply || !product || !existingDistroIds.has(board.autoSplitFrom ?? distro.id)
      || board.mixedVoltage || board.unsupportedVoltage || board.psuVoltageMismatch || board.psuOverloaded
      || board.inputOverloaded || board.outputOverloaded || board.outputCountExceeded) return [];
    if (Number(Boolean(distro.psuInstanceId)) + Number(Boolean(distro.psuProductId)) + Number(Boolean(distro.autoSupply)) !== 1) return [];
    if ((board.voltage !== undefined && board.voltage !== supply.voltage) || !product.supportedVoltages.includes(supply.voltage)) return [];
    const instance = distro.psuInstanceId ? instanceById.get(distro.psuInstanceId) : undefined;
    if (instance?.mixedVoltage || instance?.voltageMismatch) return [];
    const sourceKey = distro.psuInstanceId ? `instance:${distro.psuInstanceId}` : autoPsu?.groupId ?? `distro:${distro.id}`;
    const feed = feedByKey.get(sourceKey);
    const limitWatts = supply.wattage * Math.min(1, project.assumptions.psuMaxLoadFactor);
    if (!feed?.mainId || feed.dcWatts > limitWatts + POWER_CAPACITY_EPSILON) return [];
    return [{ id: distro.id, voltage: supply.voltage, sourceKey, limitWatts, amps: board.totalAmps, inputLimit: board.inputLimitAmps,
      outputLimit: product.outputMaxAmps, freeOutputs: product.outputCount - board.outputCountRequired, usedWatts: feed.dcWatts, plan: board }];
  });
}

function existingPoweredBoards(project: Project, power: PowerPlan) {
  const splitBoardIds = new Set(power.distroPlans.flatMap(({ autoSplitFrom }) => autoSplitFrom ? [autoSplitFrom] : []));
  return poweredBoards(project, power).filter(({ id, plan: { distro, autoPsu, autoSplitFrom } }) => !autoSplitFrom && !splitBoardIds.has(id)
    && (!autoPsu || (autoPsu.module?.groupId ?? autoPsu.groupId) === distro.autoSupply?.groupId));
}

function automaticFeedsByNode(power: PowerPlan) {
  const feeds = new Map(power.mains.feeds.map((feed) => [feed.key, feed]));
  return new Map(power.psuGroups.flatMap((group) => {
    const feed = feeds.get(group.groupId);
    if (!feed) return [];
    return [
      `group:${group.groupId}`,
      ...feed.runIds.map((id) => `run:${id}`),
      ...group.fedDistroIds.map((id) => `distro:${id}`),
      ...group.poweredControllerIds.map((id) => `controller:${id}`),
    ].map((node) => [node, feed] as const);
  }));
}

function changesAutomaticWiring(project: Project, currentFeeds: ReturnType<typeof automaticFeedsByNode>, nextPower: PowerPlan, explicitNodes: ReadonlySet<string>, movedRunIds?: ReadonlySet<string>): boolean {
  const nextFeeds = automaticFeedsByNode(nextPower);
  return [...currentFeeds].some(([node, feed]) => {
    const fixed = explicitNodes.has(node);
    if ((node.startsWith('run:') && movedRunIds?.has(node.slice(4))) || (node.startsWith('group:') && !fixed)) return false;
    const next = nextFeeds.get(node);
    return Boolean(feed.mainId) !== Boolean(next?.mainId)
      || (fixed && feed.key !== next?.key)
      || (configuredMainSource(project, feed) !== 'auto' && feed.mainId !== next?.mainId);
  });
}

function hasFixedRunPower(run: Run, useRunPreference: boolean): boolean {
  return Boolean(run.powerDisconnected || run.powerFromRunId || run.psuInstanceId || run.distroInstanceId || run.powerControllerId || run.powerStepDownId
    || run.powerReceiverId || run.psuGroupId || (useRunPreference && run.preferredPsuId))
    || run.distroOutput !== undefined || run.psuOutput !== undefined || run.receiverPowerOutput !== undefined || run.controllerPowerOutput !== undefined;
}

export function defaultAutoDistro(project: Project) {
  return project.assumptions.autoDistroEnabled === undefined && project.autoAssignDistroEnabled === true
    ? project.distros.find(({ id, distroLibraryId }) => id === project.autoAssignDistroId && !isBusBar(distroLibraryId))
    : undefined;
}

function acceptsDistroVoltage(project: Project, libraries: Libraries, distroId: string, voltage: Voltage): boolean {
  return project.controllers.every((controller) => {
    if (controller.powerDistroInstanceId === distroId && !controller.powerDisconnected) {
      const product = libraries.controllers.find(({ id }) => id === controller.controllerLibraryId);
      if (!product?.acInput && (controller.powerPsuInstanceId || !product?.outputVoltages.includes(voltage))) return false;
    }
    return (controller.receivers ?? []).every((receiver) => receiver.powerDistroInstanceId !== distroId
      || (!receiver.powerPsuInstanceId && receiverPowerSpec(receiver.receiverProductId)?.voltages.includes(voltage)));
  });
}

export function withDefaultDistroForNewRun(project: Project, runs: Run[], runId: string, libraries: Libraries): Project {
  const added = { ...project, runs };
  const distro = defaultAutoDistro(project);
  if (!distro) return added;
  const run = runs.find(({ id }) => id === runId);
  if (!run || hasFixedRunPower(run, autoPsuScope(added) === 'perRun') || runs.some((candidate) => candidate.powerFromRunId === runId)) return added;
  const led = libraries.leds.find(({ id }) => id === run.ledProductId);
  if (!led) return added;
  const voltage = resolveEffectiveLedProduct(run, led).voltage;
  const needsSupply = !distro.psuInstanceId && !distro.psuProductId && !distro.autoSupply;
  if ((needsSupply && project.assumptions.autoPsuEnabled === false) || !acceptsDistroVoltage(project, libraries, distro.id, voltage)) return added;
  const explicitNodes = explicitPowerNodes(project);
  if (explicitNodes.has(`run:${runId}`)) return added;

  // Try both connections together; never keep a binding from a failed assignment.
  const proposal: Project = {
    ...added,
    distros: needsSupply ? project.distros.map((board) => board === distro
      ? { ...board, autoSupply: { groupId: `voltage:${voltage}`, voltage } } : board) : project.distros,
    runs: runs.map((candidate) => candidate === run ? { ...candidate, distroInstanceId: distro.id } : candidate),
  };
  const nextPower = calculateProjectPlan(proposal, libraries).powerPlan;
  if (nextPower.runPowerPlans.some((plan) => plan.runId === runId && plan.circuitWarning)) return added;
  const family = nextPower.distroPlans.filter((board) => board.distro.id === distro.id || board.autoSplitFrom === distro.id);
  const powered = new Map(poweredBoards(proposal, nextPower).map(({ id, voltage }) => [id, voltage]));
  // Custom negative inputs are diagram overrides; their return path is not capacity-checked.
  if (!family.some((board) => board.runIds.includes(runId)) || family.some(({ distro: board }) => powered.get(board.id) !== voltage
    || project.dcReturns?.[JSON.stringify([`distro:${board.id}`, null])] !== undefined)) return added;

  const before = calculateProjectPlan(project, libraries).powerPlan;
  if (changesAutomaticWiring(project, automaticFeedsByNode(before), nextPower, explicitNodes)) return added;
  const nextBoardByRun = new Map(family.flatMap((board) => board.runIds.map((id) => [id, board.distro.id] as const)));
  if (before.distroPlans.some((board) => (board.distro.id === distro.id || board.autoSplitFrom === distro.id)
    && board.runIds.some((id) => explicitNodes.has(`run:${id}`) && nextBoardByRun.get(id) !== board.distro.id))) return added;
  return proposal;
}

export function planAutoDistroAssignments(project: Project, power: PowerPlan, libraries: Libraries): { distroByRun: Map<string, string>; eligibleRunCount: number; layoutBlocked?: boolean } {
  const explicitNodes = explicitPowerNodes(project);
  const chainRunIds = new Set(project.runs.flatMap(({ id, powerFromRunId }) => powerFromRunId ? [id, powerFromRunId] : []));
  const useRunPreference = autoPsuScope(project) === 'perRun';
  const runById = new Map(project.runs.map((run) => [run.id, run]));
  const currentFeeds = automaticFeedsByNode(power);
  const runs = power.runPowerPlans.filter(({ runId, circuitWarning }) => {
    const run = runById.get(runId);
    const node = `run:${runId}`;
    const feed = currentFeeds.get(node);
    return run && !circuitWarning && (!feed || Boolean(feed.mainId))
      && !chainRunIds.has(runId) && !explicitNodes.has(node)
      && !hasFixedRunPower(run, useRunPreference);
  }).sort((a, b) => b.watts - a.watts || b.injection.injectionCount - a.injection.injectionCount);

  const boards = existingPoweredBoards(project, power);
  const supplyLoads = new Map(boards.map(({ sourceKey, usedWatts }) => [sourceKey, usedWatts]));

  const distroByRun = new Map<string, string>();
  for (const run of runs) {
    const node = `run:${run.runId}`;
    const previous = currentFeeds.get(node)?.key;
    let preview = run;
    if ((run.noFeed || run.injection.injectionCount) && !currentFeeds.has(node)) {
      const candidate = runById.get(run.runId);
      const led = libraries.leds.find(({ id }) => id === candidate?.ledProductId);
      if (candidate && led) {
        preview = applyPowerChainSizing([{ ...run, noFeed: undefined }], [candidate], () => led, project.assumptions,
          new Set([run.runId]), new Map([[run.runId, calculateRunLoad(candidate, led)]]), project.dcReturns)[0];
      }
    }
    if (preview.circuitWarning) continue;
    const feeds = 1 + run.injection.injectionCount;
    const peakAmps = distroRunFeeds(preview, false).reduce((max, feed) => Math.max(max, feed.amps), 0);
    const fits = (board: typeof boards[number]) => board.voltage === run.voltage && feeds <= board.freeOutputs
      && board.amps + run.amps <= board.inputLimit + POWER_CAPACITY_EPSILON
      && peakAmps <= board.outputLimit + POWER_CAPACITY_EPSILON
      && (supplyLoads.get(board.sourceKey) ?? 0) + (board.sourceKey === previous ? 0 : run.watts) <= board.limitWatts + POWER_CAPACITY_EPSILON;
    const board = boards.find((candidate) => candidate.sourceKey === previous && fits(candidate)) ?? boards.find(fits);
    if (!board) continue;
    distroByRun.set(run.runId, board.id);
    board.amps += run.amps;
    board.freeOutputs -= feeds;
    if (board.sourceKey !== previous) {
      supplyLoads.set(board.sourceKey, (supplyLoads.get(board.sourceKey) ?? 0) + run.watts);
      if (previous && supplyLoads.has(previous)) supplyLoads.set(previous, (supplyLoads.get(previous) ?? 0) - run.watts);
    }
  }

  // Automatic modules may repack after the runs are committed to boards.
  if (distroByRun.size > 0) {
    const nextProject = { ...project, runs: applyDistroAssignments(project.runs, distroByRun) };
    const nextPower = calculateProjectPlan(nextProject, libraries).powerPlan;
    const safeDistroIds = new Set(existingPoweredBoards(nextProject, nextPower).map(({ id }) => id));
    const wiringChanged = changesAutomaticWiring(project, currentFeeds, nextPower, explicitNodes, new Set(distroByRun.keys()));
    if (wiringChanged || [...distroByRun.values()].some((id) => !safeDistroIds.has(id))) {
      return { distroByRun: new Map(), eligibleRunCount: runs.length, layoutBlocked: true };
    }
  }
  return { distroByRun, eligibleRunCount: runs.length };
}

export function applyDistroAssignments(runs: Run[], distroByRun: ReadonlyMap<string, string>): Run[] {
  return runs.map((run) => {
    const distroInstanceId = distroByRun.get(run.id);
    return distroInstanceId ? { ...run, distroInstanceId } : run;
  });
}
