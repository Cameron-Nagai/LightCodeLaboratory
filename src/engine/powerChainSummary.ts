import type { LedProduct, Run, WireGauge } from '../types/models';
import type { RunLoad } from './load';
import type { FuseRecommendation, RunPowerPlan } from './powerPlan';
import { validDownstreamRun, validUpstreamId } from './runChains';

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

  const linkable = (runId: string | undefined): runId is string => runId !== undefined && planByRun.has(runId);
  const upstreamFor = (run: Run): string | undefined => {
    const upstreamId = validUpstreamId(runs, run, 'powerFromRunId');
    if (!linkable(upstreamId) || !planByRun.has(run.id)) return undefined;
    return planByRun.get(upstreamId)!.voltage === planByRun.get(run.id)!.voltage ? upstreamId : undefined;
  };
  const downstreamFor = (run: Run): Run | undefined => {
    const downstream = validDownstreamRun(runs, run.id, 'powerFromRunId');
    if (!downstream || !linkable(downstream.id) || !planByRun.has(run.id)) return undefined;
    return planByRun.get(downstream.id)!.voltage === planByRun.get(run.id)!.voltage ? downstream : undefined;
  };

  const chainByRun = new Map<string, Run[]>();
  for (const run of runs) {
    if (chainByRun.has(run.id) || upstreamFor(run)) continue;
    const members: Run[] = [];
    const seen = new Set<string>();
    let current: Run | undefined = run;
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      members.push(current);
      current = downstreamFor(current);
    }
    if (members.length > 1 && members.every((member) => planByRun.has(member.id))) {
      for (const member of members) chainByRun.set(member.id, members);
    }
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
  const feedDropVolts = members.reduce((sum, { power }) => multiFeed
    ? Object.values(power.circuit?.injections ?? {}).reduce((max, feed) => Math.max(max, feed.wire.feedDropVolts), Math.max(sum, power.voltageDrop.feedDropVolts))
    : sum + power.voltageDrop.feedDropVolts, 0);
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
    worstRunName: lowest.run.name,
    worstPositionMeters: lowest.power.circuit?.worstPositionMeters,
  };
}
