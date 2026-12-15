import type { ProjectDistro, Run } from '../types/models';
import type { DistroPlan, RunPowerPlan } from './powerPlan';

export const POWER_CAPACITY_EPSILON = 1e-8;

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
  loads: Load[];
}

interface FeedLoad {
  watts: number;
  amps: number;
  feeds: number;
  peakAmps: number;
  runIds: string[];
}

interface AllocationInput {
  limitWatts: number;
  directRuns: RunPowerPlan[];
  controllers: { id: string; watts: number }[];
  distros: DistroPlan[];
  powerByRun: ReadonlyMap<string, RunPowerPlan>;
  runById: ReadonlyMap<string, Run>;
  rootOf: (runId: string) => string;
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

function splitBoard(plan: DistroPlan, { limitWatts, powerByRun, runById, rootOf }: AllocationInput): { watts: number; board: BoardPart }[] {
  const { distro, product } = plan;
  const original = [{ watts: plan.totalWatts, board: { distro, index: 1, runIds: plan.runIds } }];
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
    feeds: fixedOutputs.length,
    peakAmps: fixedOutputs.reduce((max, feed) => Math.max(max, feed.amps), 0),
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
      return run?.distroOutput !== undefined || Boolean(run?.powerDisconnected || run?.psuInstanceId || run?.powerReceiverId);
    });
    if (locked) fixed = addFeeds(fixed, load);
    else movable.push(load);
  }
  // Don't propose a partial split that leaves an unsplittable board or chain overloaded.
  if (!fits(fixed) || movable.some((load) => !fits(load))) return original;

  const parts = [fixed];
  for (const load of movable.sort((a, b) => b.watts - a.watts || b.feeds - a.feeds)) {
    const index = parts.findIndex((part) => fits(addFeeds(part, load)));
    if (index === -1) parts.push(load);
    else parts[index] = addFeeds(parts[index], load);
  }
  if (parts.length <= 1) return original;
  return parts.map((part, index) => ({ watts: part.watts, board: { distro, index: index + 1, runIds: part.runIds } }));
}

export function allocateAutoPsuCircuits(input: AllocationInput) {
  const { directRuns, controllers, distros, limitWatts, pins, rootOf } = input;
  const circuits: Circuit[] = [{ watts: 0, loads: [] }];
  const loads: Load[] = [];
  let extraBoardCost = 0;
  const pinned = (kind: string, id: string) => Boolean(pins?.[`${kind}:${id}`]);
  for (const plan of distros) {
    const parts = splitBoard(plan, input);
    extraBoardCost += (parts.length - 1) * (plan.product?.price ?? 0);
    for (const part of parts) loads.push({ ...part, pinned: part.board.index === 1 && pinned('distro', plan.distro.id) });
  }
  for (const controller of controllers) {
    loads.push({ watts: controller.watts, controllerId: controller.id, pinned: pinned('controller', controller.id) });
  }
  for (const members of runBundles(directRuns, rootOf)) {
    const runIds = members.map((power) => power.runId);
    loads.push({ watts: members.reduce((sum, power) => sum + power.watts, 0), runIds, pinned: runIds.some((id) => pinned('run', id)) });
  }
  const add = (circuit: Circuit, load: Load) => {
    circuit.watts += load.watts;
    circuit.loads.push(load);
  };
  for (const load of loads.filter((candidate) => candidate.pinned)) add(circuits[0], load);
  for (const load of loads.filter((candidate) => !candidate.pinned).sort((a, b) => b.watts - a.watts)) {
    // An oversized, indivisible load must stay on ONE supply and be flagged.
    const circuit = circuits.find((candidate) => (candidate.loads.length === 0 || candidate.watts + load.watts <= limitWatts + POWER_CAPACITY_EPSILON
      || Math.max(0, candidate.watts + load.watts - limitWatts) <= Math.max(0, candidate.watts - limitWatts) + POWER_CAPACITY_EPSILON)
      && (!load.board || !candidate.loads.some((other) => other.board?.distro.id === load.board?.distro.id)));
    if (circuit) add(circuit, load);
    else circuits.push({ watts: load.watts, loads: [load] });
  }
  const excessWatts = circuits.reduce((sum, circuit) => sum + Math.max(0, circuit.watts - limitWatts - POWER_CAPACITY_EPSILON), 0);
  return { circuits, excessWatts, extraBoardCost };
}
