import type { LedProduct, Run, WireGauge } from '../types/models';
import type { RunLoad } from './load';
import type { FuseRecommendation, RunPowerPlan } from './powerPlan';
import { linkedRunGroups } from './runChains';

export interface PowerChainMember {
  run: Run;
  power: RunPowerPlan;
}

export interface PowerChainSummary {
  voltage: number;
  watts: number;
  amps: number;
  /** Primary current entering the most upstream run, including downstream loads. */
  inputAmps: number;
  stripCount: number;
  feedWireLengthMeters: number;
  feedWireAwg: WireGauge;
  feedWireManual: boolean;
  feedWireExceedsMaxGauge: boolean;
  fuse: FuseRecommendation;
  feedDropVolts: number;
  seriesStripDropVolts: number;
  totalDropVolts: number;
  limitVolts: number;
  exceedsLimit: boolean;
  tapCount: number;
  multiFeed: boolean;
  branched: boolean;
  worstRunName: string;
  worstPositionMeters?: number;
}

export interface PowerChainGroup {
  members: PowerChainMember[];
  summary?: PowerChainSummary;
}

/**
 * Groups valid same-voltage power chains in upstream order, emitted at the
 * position of their earliest member. Everything else stays a singleton.
 */
export function powerChainMembers(runs: Run[], runPowerPlans: RunPowerPlan[]): PowerChainMember[][] {
  const runById = new Map(runs.map((run) => [run.id, run]));
  const planByRun = new Map(runPowerPlans.map((power) => [power.runId, power]));

  const chainByRun = new Map<string, Run[]>();
  const sameVoltage = (source: string, target: string) =>
    planByRun.has(source) && planByRun.get(source)!.voltage === planByRun.get(target)?.voltage;
  for (const members of linkedRunGroups(runs, 'powerFromRunId', sameVoltage)) {
    for (const member of members) chainByRun.set(member.id, members);
  }

  const groups: PowerChainMember[][] = [];
  const emitted = new Set<string>();
  for (const power of runPowerPlans) {
    if (emitted.has(power.runId)) continue;
    const chain = chainByRun.get(power.runId);
    const members: PowerChainMember[] = (chain ?? [runById.get(power.runId)])
      .flatMap((run) => (run ? [{ run, power: planByRun.get(run.id)! }] : []));
    for (const member of members) emitted.add(member.run.id);
    if (members.length === 0) continue;
    groups.push(members);
  }
  return groups;
}

export function buildPowerChainGroups(
  runs: Run[],
  runPowerPlans: RunPowerPlan[],
  _runLoads?: RunLoad[],
  _leds?: LedProduct[],
): PowerChainGroup[] {
  return powerChainMembers(runs, runPowerPlans).map((members) => ({ members, summary: members.length > 1 ? summarize(members) : undefined }));
}

function summarize(members: PowerChainMember[]): PowerChainSummary {
  const root = members[0];
  const voltage = root.power.voltage;
  let watts = 0;
  let amps = 0;
  let tapCount = 0;
  for (const { power } of members) {
    watts += power.watts;
    amps += power.amps;
    tapCount += power.injection.injectionCount;
  }
  const lowest = members.reduce((a, b) => b.power.voltageDrop.totalDropVolts > a.power.voltageDrop.totalDropVolts ? b : a);
  const totalDropVolts = lowest.power.voltageDrop.totalDropVolts;
  const multiFeed = members.some(({ power }) => power.circuit && Object.keys(power.circuit.injections).length > 0);
  // A sibling's jumper is not in series with the worst-voltage strip.
  const pathDrops = new Map<string, number>();
  const parents = new Set<string>();
  for (const { run, power } of members) {
    if (run.powerFromRunId && run !== root.run) parents.add(run.powerFromRunId);
    pathDrops.set(run.id, (pathDrops.get(run.powerFromRunId ?? '') ?? 0) + power.voltageDrop.feedDropVolts);
  }
  const feedDropVolts = multiFeed ? members.reduce((max, { power }) =>
    Object.values(power.circuit?.injections ?? {}).reduce((peak, feed) => Math.max(peak, feed.wire.feedDropVolts),
      Math.max(max, power.voltageDrop.feedDropVolts)), 0) : pathDrops.get(lowest.run.id)!;
  const seriesStripDropVolts = multiFeed
    ? members.reduce((max, { power }) => Math.max(max, power.voltageDrop.stripDropVolts), 0)
    : Math.max(0, totalDropVolts - feedDropVolts);
  const limitVolts = root.power.voltageDrop.limitVolts;
  return {
    voltage,
    watts,
    amps,
    inputAmps: root.power.chainInputAmps ?? root.power.amps,
    stripCount: members.length,
    feedWireLengthMeters: root.run.feedWireLengthMeters,
    feedWireAwg: root.power.recommendedWire.awg,
    feedWireManual: root.run.feedWireGaugeAwg !== undefined,
    feedWireExceedsMaxGauge: root.power.recommendedWire.exceedsMaxGauge,
    fuse: root.power.fuse,
    feedDropVolts,
    seriesStripDropVolts,
    totalDropVolts,
    limitVolts,
    exceedsLimit: totalDropVolts > limitVolts,
    tapCount,
    multiFeed,
    branched: parents.size < members.length - 1,
    worstRunName: lowest.run.name,
    worstPositionMeters: lowest.power.circuit?.worstPositionMeters,
  };
}
