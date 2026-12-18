import type { LedProduct, Run } from '../types/models';
import { resolveEffectiveLedProduct, type RunLoad } from './load';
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
  feedWireAwg: number;
  feedWireManual: boolean;
  feedWireExceedsMaxGauge: boolean;
  fuse: FuseRecommendation;
  feedDropVolts: number;
  seriesStripDropVolts: number;
  totalDropVolts: number;
  limitVolts: number;
  exceedsLimit: boolean;
  tapCount: number;
}

export interface PowerChainGroup {
  members: PowerChainMember[];
  summary?: PowerChainSummary;
}

/** Length of strip a pass-through current traverses when feeding downstream runs. */
function passthroughLengthMeters(run: Run, load: RunLoad | undefined): number {
  const length = load?.lengthMeters ?? run.lengthMeters;
  if (run.feedPosition === 'both') return 0;
  if (run.feedPosition === 'center') return length / 2;
  return length;
}

/**
 * Orders per-run power rows for display: runs linked by valid same-voltage
 * powerFromRunId chains are grouped in upstream order (emitted at the position
 * of the chain's earliest member) and carry a chain subtotal summary;
 * everything else stays a singleton row.
 */
export function buildPowerChainGroups(
  runs: Run[],
  runPowerPlans: RunPowerPlan[],
  runLoads: RunLoad[],
  leds: LedProduct[],
): PowerChainGroup[] {
  const runById = new Map(runs.map((run) => [run.id, run]));
  const planByRun = new Map(runPowerPlans.map((power) => [power.runId, power]));
  const loadByRun = new Map(runLoads.map((load) => [load.runId, load]));
  const ledById = new Map(leds.map((led) => [led.id, led]));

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

  const groups: PowerChainGroup[] = [];
  const emitted = new Set<string>();
  for (const power of runPowerPlans) {
    if (emitted.has(power.runId)) continue;
    const chain = chainByRun.get(power.runId);
    const members: PowerChainMember[] = (chain ?? [runById.get(power.runId)])
      .flatMap((run) => (run ? [{ run, power: planByRun.get(run.id)! }] : []));
    for (const member of members) emitted.add(member.run.id);
    if (members.length === 0) continue;
    groups.push({ members, summary: members.length > 1 ? summarize(members, loadByRun, ledById) : undefined });
  }
  return groups;
}

function summarize(
  members: PowerChainMember[],
  loadByRun: Map<string, RunLoad>,
  ledById: Map<string, LedProduct>,
): PowerChainSummary {
  const root = members[0];
  const voltage = root.power.voltage;
  let watts = 0;
  let amps = 0;
  let feedDropVolts = 0;
  let seriesStripDropVolts = 0;
  let tapCount = 0;
  for (const { run, power } of members) {
    watts += power.watts;
    amps += power.amps;
    feedDropVolts += power.voltageDrop.feedDropVolts;
    tapCount += power.injection.injectionCount;
    const downstreamPrimaryAmps = (power.chainInputAmps ?? power.amps) - (power.primaryAmps ?? power.amps);
    const baseProduct = ledById.get(run.ledProductId);
    const stripOhms = baseProduct ? resolveEffectiveLedProduct(run, baseProduct).stripResistanceOhmsPerMeter : 0;
    seriesStripDropVolts += power.voltageDrop.stripDropVolts
      + downstreamPrimaryAmps * stripOhms * passthroughLengthMeters(run, loadByRun.get(run.id));
  }
  const totalDropVolts = feedDropVolts + seriesStripDropVolts;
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
  };
}
