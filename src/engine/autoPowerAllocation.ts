import { isBusBar } from './busBar';
import type { CalculationAssumptions, DistroProduct, Project, ProjectDistro, Run } from '../types/models';
import type { DistroOutputAssignment, DistroPlan, RunPowerPlan } from './powerPlan';
import { runFeedEstimate } from './powerNetwork';

export const POWER_CAPACITY_EPSILON = 1e-8;

/** Cable currents stay separate for wire sizing, but the fuse sees their sum. */
export function distroOutputLoads(feeds: DistroOutputAssignment[]) {
  const loads = new Map<number, number>();
  for (const feed of feeds) loads.set(feed.output, (loads.get(feed.output) ?? 0) + feed.amps);
  return loads;
}

export function usesAutomaticDistros(assumptions: CalculationAssumptions): boolean {
  return assumptions.autoDistroEnabled === true && assumptions.autoPsuEnabled !== false;
}

/** Diagram pins, negative-return overrides (including open returns), and signal grounds fix power wiring in place. */
export function explicitPowerNodes(project: Project): Set<string> {
  const nodes = new Set(Object.values(project.autoSupplyPins ?? {}).flatMap((pins) => Object.keys(pins)));
  for (const [key, source] of Object.entries(project.dcReturns ?? {})) {
    if (source) nodes.add(source);
    try {
      const target: unknown = JSON.parse(key);
      if (Array.isArray(target) && typeof target[0] === 'string') nodes.add(target[0]);
    } catch {
      // Invalid saved return keys do not describe a diagram cable.
    }
  }
  for (const controller of project.controllers) {
    if (controller.signalGround) nodes.add(controller.signalGround);
  }
  return nodes;
}

interface BoardPart {
  distro: ProjectDistro;
  index: number;
  runIds: string[];
}

interface Load {
  watts: number;
  pinned: boolean;
  runIds?: string[];
  controllerId?: string;
  board?: BoardPart;
}

interface Circuit {
  watts: number;
  limit: number;
  loads: Load[];
}

interface FeedLoad {
  watts: number;
  amps: number;
  feeds: number;
  peakAmps: number;
  runIds: string[];
}

export interface AllocationInput {
  optimize?: boolean;
  moduleLimit?: (index: number) => number;
  boardCount?: (loads: Load[]) => number;
  limitWatts: number;
  directRuns: RunPowerPlan[];
  controllers: { id: string; watts: number }[];
  distros: DistroPlan[];
  powerByRun: ReadonlyMap<string, RunPowerPlan>;
  runById: ReadonlyMap<string, Run>;
  rootOf: (runId: string) => string;
  orderedRunStarts?: ReadonlySet<string>;
  pins?: Readonly<Record<string, number>>;
}

const emptyFeed = (): FeedLoad => ({ watts: 0, amps: 0, feeds: 0, peakAmps: 0, runIds: [] });

function addFeeds(a: FeedLoad, b: FeedLoad): FeedLoad {
  return {
    watts: a.watts + b.watts,
    amps: a.amps + b.amps,
    feeds: a.feeds + b.feeds,
    peakAmps: Math.max(a.peakAmps, b.peakAmps),
    runIds: [...a.runIds, ...b.runIds],
  };
}

function runBundles(plans: RunPowerPlan[], rootOf: AllocationInput['rootOf']): RunPowerPlan[][] {
  const byRoot = new Map<string, RunPowerPlan[]>();
  for (const plan of plans) {
    const id = rootOf(plan.runId);
    const members = byRoot.get(id) ?? [];
    members.push(plan);
    byRoot.set(id, members);
  }
  return [...byRoot.values()];
}

function splitBoard(plan: DistroPlan, { limitWatts, powerByRun, runById, rootOf, optimize }: AllocationInput): { watts: number; board: BoardPart }[] {
  const { distro, product } = plan;
  const original = [{ watts: plan.totalWatts, board: { distro, index: 1, runIds: plan.runIds } }];
  if (isBusBar(distro.distroLibraryId)) return original;
  if (plan.outputAssignments.some((feed) => feed.unverified)) return original;
  if (!product || !distro.autoSupply || plan.mixedVoltage || plan.unsupportedVoltage || plan.voltage !== distro.autoSupply.voltage) return original;
  if (plan.totalWatts <= limitWatts + POWER_CAPACITY_EPSILON && !plan.inputOverloaded && !plan.outputCountExceeded && !plan.outputOverloaded) return original;

  const fits = (load: FeedLoad) => load.watts <= limitWatts + POWER_CAPACITY_EPSILON && load.amps <= plan.inputLimitAmps + POWER_CAPACITY_EPSILON
    && load.feeds <= product.outputCount && load.peakAmps <= product.outputMaxAmps + POWER_CAPACITY_EPSILON;
  const runPlans = plan.runIds.flatMap((id) => {
    const power = powerByRun.get(id);
    return power ? [power] : [];
  });
  const fixedOutputs = plan.outputAssignments.filter((feed) => feed.runId === undefined);
  let fixed: FeedLoad = {
    ...emptyFeed(),
    watts: Math.max(0, plan.totalWatts - runPlans.reduce((sum, power) => sum + power.watts, 0)),
    amps: Math.max(0, plan.totalAmps - runPlans.reduce((sum, power) => sum + power.amps, 0)),
  };
  const movable: FeedLoad[] = [];
  for (const members of runBundles(runPlans, rootOf)) {
    const runIds = members.map((power) => power.runId);
    const ids = new Set(runIds);
    const outputs = plan.outputAssignments.filter((feed) => feed.runId !== undefined && ids.has(feed.runId));
    const load: FeedLoad = {
      runIds,
      watts: members.reduce((sum, power) => sum + power.watts, 0),
      amps: members.reduce((sum, power) => sum + power.amps, 0),
      feeds: outputs.length,
      peakAmps: outputs.reduce((max, feed) => Math.max(max, feed.amps), 0),
    };
    const locked = runIds.some((id) => {
      const run = runById.get(id);
      return run?.distroOutput !== undefined || Boolean(run?.powerDisconnected || run?.psuInstanceId || run?.powerReceiverId || run?.powerControllerId);
    });
    if (locked) {
      fixed = addFeeds(fixed, load);
      fixedOutputs.push(...outputs);
    }
    else movable.push(load);
  }
  const pinnedLoads = distroOutputLoads(fixedOutputs);
  fixed.feeds = pinnedLoads.size;
  fixed.peakAmps = Math.max(0, ...pinnedLoads.values());
  // Don't propose a partial split that leaves an unsplittable board or chain overloaded.
  if (!fits(fixed) || movable.some((load) => !fits(load))) return original;

  const parts = packBoards(movable, fits, optimize, fixed);
  if (parts.length <= 1) return original;
  return parts.map((part, index) => ({ watts: part.watts, board: { distro, index: index + 1, runIds: part.runIds } }));
}

export function allocateAutoPsuCircuits(input: AllocationInput) {
  const { directRuns, controllers, distros, limitWatts, orderedRunStarts, pins, rootOf } = input;
  const emptyCircuit = (index: number): Circuit => ({ watts: 0, loads: [], limit: input.moduleLimit?.(index) ?? limitWatts });
  const circuits: Circuit[] = [emptyCircuit(0)];
  const loads: Load[] = [];
  const orderedSequences: Load[][] = [];
  let extraBoardCost = 0;
  const pinned = (kind: string, id: string) => Boolean(pins?.[`${kind}:${id}`]);
  for (const plan of distros) {
    const parts = splitBoard(plan, input);
    extraBoardCost += (parts.length - 1) * (plan.product?.price ?? 0);
    const orderedParts: Load[] = [];
    for (const part of parts) {
      const load = { ...part, pinned: part.board.index === 1 && pinned('distro', plan.distro.id) };
      if (!input.optimize && parts.length > 1 && !load.pinned) orderedParts.push(load);
      else loads.push(load);
    }
    if (orderedParts.length) orderedSequences.push(orderedParts);
  }
  for (const controller of controllers) {
    loads.push({ watts: controller.watts, controllerId: controller.id, pinned: pinned('controller', controller.id) });
  }
  const orderedRuns: Load[] = [];
  for (const members of runBundles(directRuns, rootOf)) {
    const runIds = members.map((power) => power.runId);
    const load = { watts: members.reduce((sum, power) => sum + power.watts, 0), runIds, pinned: runIds.some((id) => pinned('run', id)) };
    if (!input.optimize && !load.pinned && orderedRunStarts?.has(runIds[0])) orderedRuns.push(load);
    else loads.push(load);
  }
  const add = (circuit: Circuit, load: Load) => {
    circuit.watts += load.watts;
    circuit.loads.push(load);
  };
  for (const load of loads.filter((candidate) => candidate.pinned)) add(circuits[0], load);
  // An oversized, indivisible load must stay on ONE supply and be flagged.
  // Zero-watt loads don't consume the capacity of an otherwise empty supply.
  const fits = (circuit: Circuit, load: Load) => (circuit.watts === 0 || circuit.watts + load.watts <= circuit.limit + POWER_CAPACITY_EPSILON
    || load.watts <= POWER_CAPACITY_EPSILON)
    && (!load.board || !circuit.loads.some((other) => other.board?.distro.id === load.board?.distro.id));
  const movable = loads.filter(candidate => !candidate.pinned).sort((a, b) => b.watts - a.watts);
  for (const load of movable) {
    const circuit = circuits.find((candidate) => fits(candidate, load));
    if (circuit) add(circuit, load);
    else {
      const next = emptyCircuit(circuits.length);
      add(next, load);
      circuits.push(next);
    }
  }
  // Reserve the other wiring first, then advance through circuits without backfilling a sequence.
  for (const sequence of [...orderedSequences, orderedRuns]) {
    let index = 0;
    for (const load of sequence) {
      while (index < circuits.length && !fits(circuits[index], load)) index++;
      if (index === circuits.length) circuits.push(emptyCircuit(index));
      add(circuits[index], load);
    }
  }
  const score = (bins: Circuit[]) => ({
    circuits: bins,
    excessWatts: bins.reduce((sum, circuit) => sum + Math.max(0, circuit.watts - circuit.limit - POWER_CAPACITY_EPSILON), 0),
    boardCount: bins.reduce((sum, circuit) => sum + (input.boardCount?.(circuit.loads) ?? 0), 0),
    extraBoardCost,
  });
  const packed = score(circuits);
  if (!input.optimize || circuits.length < 2) return packed;
  // Repack into the same number of modules, leaving pinned loads on the first.
  const balanced = circuits.map((_, index) => emptyCircuit(index));
  for (const load of loads) if (load.pinned) add(balanced[0], load);
  for (const load of movable) {
    let target: Circuit | undefined;
    for (const bin of balanced) {
      if ((!target || (bin.watts + load.watts) / bin.limit < (target.watts + load.watts) / target.limit) && fits(bin, load)) target = bin;
    }
    if (!target) return packed;
    add(target, load);
  }
  const result = score(balanced.filter(bin => bin.loads.length));
  if (result.circuits.length !== circuits.length) return packed;
  return result.excessWatts <= packed.excessWatts && result.boardCount <= packed.boardCount ? result : packed;
}

export function distroRunFeeds(plan: RunPowerPlan, chainedPrimary: boolean): Omit<DistroOutputAssignment, 'output'>[] {
  const feedCount = 1 + plan.injection.injectionCount;
  const feeds: Omit<DistroOutputAssignment, 'output'>[] = [];
  for (let feedIndex = chainedPrimary ? 1 : 0; feedIndex < feedCount; feedIndex += 1) {
    const key = plan.injection.pointKeys[feedIndex - 1];
    const estimate = feedIndex === 0 || key !== undefined ? runFeedEstimate(plan, key) : undefined;
    feeds.push({
      runId: plan.runId,
      feedIndex,
      kind: feedIndex === 0 ? 'primary' : 'injection',
      amps: estimate?.amps ?? (feedIndex === 0 ? plan.chainInputAmps ?? plan.amps : 0),
      ...(!estimate && (plan.circuitWarning || plan.injection.injectionCount) ? { unverified: true } : {}),
      pixelPosition: feedIndex === 0 ? undefined : plan.injection.pixelPositions[feedIndex - 1],
      injectionKey: key,
      positionMeters: plan.injection.positionsMeters[feedIndex - 1],
    });
  }
  return feeds;
}

export function distroInputLimitAmps(product: DistroProduct): number {
  return Math.min(product.continuousAmps, product.inputCount * product.inputMaxAmps);
}

export interface AutoDistroFallback {
  runId: string;
  reason: 'no-compatible-model' | 'board-capacity';
}

/** Select whole, board-compatible runs/chains in project order. */
export function planAutoDistroLoads(
  plans: RunPowerPlan[],
  product: DistroProduct | undefined,
  rootOf: AllocationInput['rootOf'],
  keepDirect: ReadonlySet<string>,
): { loads: FeedLoad[]; fallbacks: AutoDistroFallback[] } {
  const loads: FeedLoad[] = [];
  const fallbacks: AutoDistroFallback[] = [];
  for (const members of runBundles(plans, rootOf)) {
    const rootId = rootOf(members[0].runId);
    const runIds = members.map(({ runId }) => runId);
    if (!runIds.includes(rootId) || members.some((plan) => plan.circuitWarning || keepDirect.has(plan.runId))) continue;
    if (!product) {
      fallbacks.push({ runId: rootId, reason: 'no-compatible-model' });
      continue;
    }
    const feeds = members.flatMap((plan) => distroRunFeeds(plan, plan.runId !== rootId));
    if (feeds.some((feed) => feed.unverified)) continue;
    const load: FeedLoad = {
      runIds,
      watts: members.reduce((sum, plan) => sum + plan.watts, 0),
      amps: members.reduce((sum, plan) => sum + plan.amps, 0),
      feeds: feeds.length,
      peakAmps: feeds.reduce((peak, feed) => Math.max(peak, feed.amps), 0),
    };
    const inputLimit = distroInputLimitAmps(product);
    if (load.amps > inputLimit + POWER_CAPACITY_EPSILON || load.feeds > product.outputCount
      || load.peakAmps > product.outputMaxAmps + POWER_CAPACITY_EPSILON) {
      fallbacks.push({ runId: rootId, reason: 'board-capacity' });
      continue;
    }
    loads.push(load);
  }
  return { loads, fallbacks };
}

/** Pack eligible runs/chains in order into independent boards behind one PSU. */
export function packAutoDistros(loads: FeedLoad[], product: DistroProduct, optimize = false): FeedLoad[] {
  const inputLimit = distroInputLimitAmps(product);
  return packBoards(loads, board => board.feeds <= product.outputCount && board.amps <= inputLimit + POWER_CAPACITY_EPSILON, optimize);
}

function packBoards(loads: FeedLoad[], fits: (combined: FeedLoad) => boolean, optimize = false, fixed?: FeedLoad): FeedLoad[] {
  const boards = fixed ? [fixed] : [];
  const ordered = optimize ? [...loads].sort((a, b) => b.watts - a.watts || b.feeds - a.feeds) : loads;
  for (const load of ordered) {
    const index = optimize ? boards.findIndex(board => fits(addFeeds(board, load))) : boards.length - 1;
    if (index >= 0 && fits(addFeeds(boards[index], load))) boards[index] = addFeeds(boards[index], load);
    else boards.push(load);
  }
  if (!optimize || boards.length < 2) return boards;
  const balanced = boards.map((_, i) => i === 0 && fixed ? fixed : emptyFeed());
  for (const load of ordered) {
    let target = -1;
    balanced.forEach((board, i) => {
      if ((target < 0 || board.watts < balanced[target].watts) && fits(addFeeds(board, load))) target = i;
    });
    if (target < 0) return boards;
    balanced[target] = addFeeds(balanced[target], load);
  }
  return balanced;
}
