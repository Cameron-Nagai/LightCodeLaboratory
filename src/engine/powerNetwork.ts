import type { Run, WireGauge, WireStandard } from '../types/models';
import { wireSpec, wireTable, type WireSpec } from './constants';
import type { FuseRecommendation, InjectionPointKey, RunPowerPlan, WireRecommendation } from './powerPlan';

export interface RunFeedEstimate {
  /** Signed along the drawn cable. A jumper can carry current back up the chain. */
  amps: number;
  lengthMeters: number;
  wire: WireRecommendation;
  fuse: FuseRecommendation;
  /** Voltage at the labeled run terminal, relative to the common feed source. */
  endVoltage: number;
}

export interface RunCircuit {
  input: RunFeedEstimate;
  injections: Record<string, RunFeedEstimate>;
  worstPositionMeters: number;
  coincidentIdealFeeds?: boolean;
}

export interface NetworkStrip {
  run: Run;
  power: RunPowerPlan;
  lengthMeters: number;
  ohmsPerMeter: number;
  includeTaps: boolean;
  unavailableTaps?: ReadonlySet<InjectionPointKey>;
}

/** Older projects had one manual AWG for the entire run. An explicit map makes each tap independent. */
export function injectionGauge(run: Run, key: InjectionPointKey): WireGauge | undefined {
  return run.injectionGaugesAwg === undefined ? run.feedWireGaugeAwg : run.injectionGaugesAwg[key];
}

export function runFeedEstimate(power: RunPowerPlan, key?: InjectionPointKey): RunFeedEstimate | undefined {
  return key === undefined ? power.circuit?.input : power.circuit?.injections[key];
}

export function runFeedWarning(power: RunPowerPlan, feed: RunFeedEstimate | undefined, feedDropBudgetRatio: number): string | undefined {
  if (power.noFeed) return 'No supply connected';
  if (power.circuitWarning) return power.circuitWarning;
  if (!feed) return 'Injection current unavailable';
  if (feed.wire.exceedsMaxGauge) return 'No listed gauge meets the load and drop limits.';
  if (Math.abs(feed.amps) > feed.wire.ampacityAmps + 1e-9) return 'Current exceeds wire rating.';
  if (feed.fuse.exceedsWireAmpacity) return 'Recommended fuse exceeds wire rating.';
  if (feed.wire.feedDropVolts > power.voltageDrop.limitVolts * feedDropBudgetRatio + 1e-9) return 'Over drop limit';
  if (feed.endVoltage < power.voltage - power.voltageDrop.limitVolts - 1e-9) return 'Low terminal voltage';
}

interface Junction {
  index: number;
  load: number;
}

interface Span {
  a: Junction;
  b: Junction;
  ohms: number;
  amps: number;
  start: number;
  end: number;
}

interface Cable {
  index: number;
  key?: InjectionPointKey;
  from?: Junction; // absent for feeds from the common supply
  to: Junction;
  length: number;
  specs: WireSpec[];
  gaugeIndex: number;
}

const resistance = (cable: Cable) => 2 * cable.length * cable.specs[cable.gaugeIndex].ohmsPerMeter;

function network(members: NetworkStrip[], standard?: WireStandard) {
  const nodes = new Set<Junction>();
  const cables: Cable[] = [];
  const junction = (): Junction => ({ index: -1, load: 0 });
  const outputs = new Map<string, { terminal: Junction; input: Cable }>();
  const strips = members.map(({ run, power, lengthMeters: length, ohmsPerMeter, includeTaps, unavailableTaps }) => {
    const parent = run.powerFromRunId ? outputs.get(run.powerFromRunId) : undefined;
    const previous = parent?.terminal;
    const reversed = run.feedPosition === 'end';
    const inputPosition = reversed ? length : run.feedPosition === 'center' ? length / 2 : 0;
    const points = includeTaps ? power.injection.pointKeys.flatMap((key, index) => {
      if (unavailableTaps?.has(key)) return [];
      const position = power.injection.positionsMeters[index];
      return { key, position: Math.abs(length - position) < 1e-9 ? length : position };
    }) : [];
    const positions = [...new Set([0, length, inputPosition, ...points.map(p => p.position)])]
      .sort((a, b) => reversed ? b - a : a - b);
    // Collapse ideal jumpers and copper instead of adding a fictitious contact resistance.
    const inputNode = previous && run.feedWireLengthMeters === 0 ? previous : junction();
    const at = new Map<number, Junction>();
    for (const x of positions) {
      const node = ohmsPerMeter === 0 || x === inputPosition || (run.feedPosition === 'both' && x === length)
        ? inputNode : junction();
      at.set(x, node);
      nodes.add(node);
    }
    const spans: Span[] = [];
    if (!length) inputNode.load += power.amps;
    for (let i = 1; i < positions.length; i++) {
      const start = positions[i - 1], end = positions[i];
      const a = at.get(start)!, b = at.get(end)!;
      const distance = Math.abs(end - start);
      const amps = power.amps * distance / length;
      // Exact terminal equivalent of a constant, uniformly distributed load.
      a.load += amps / 2;
      b.load += amps / 2;
      spans.push({ a, b, amps, ohms: distance * ohmsPerMeter, start, end });
    }
    function lead(to: Junction, meters: number, awg?: WireGauge, key?: InjectionPointKey, from?: Junction) {
      const manual = wireSpec(awg);
      const specs = awg === undefined ? wireTable(standard) : manual ? [manual] : [];
      const cable: Cable = { index: cables.length, key, from, to, length: meters, specs, gaugeIndex: 0 };
      cables.push(cable);
      return cable;
    }
    const input = lead(inputNode, run.feedWireLengthMeters, run.feedWireGaugeAwg, undefined, previous);
    const taps = points.map(({ key, position }) =>
      lead(at.get(position)!, run.injectionLengthsMeters?.[key] ?? run.feedWireLengthMeters, injectionGauge(run, key), key));
    outputs.set(run.id, { terminal: at.get(reversed ? 0 : length)!, input });
    return { power, spans, input, taps, upstream: parent?.input };
  });
  // Eliminate the branches before their common junction, avoiding a dense
  // matrix of connections between otherwise independent outgoing cables.
  const vertices = [...nodes].reverse();
  vertices.forEach((node, index) => { node.index = index; });
  return { vertices, strips, cables };
}

type Network = ReturnType<typeof network>;

/**
 * Solve for voltage lost from the source. Each junction has a load, a conductance
 * to the supply and connections to its remaining neighbors.
 * Star elimination keeps the sums positive and the solve linear in spans, not pixels.
 */
function solve({ vertices, strips, cables }: Network) {
  const rows = vertices.map(node => ({
    load: node.load, supply: 0, fixed: 0, total: 0, next: new Map<number, number>(),
  }));
  function link(a: number, b: number, conductance: number) {
    if (a === b) return;
    const edges = rows[Math.min(a, b)].next;
    const target = Math.max(a, b);
    edges.set(target, (edges.get(target) ?? 0) + conductance);
  }
  for (const { spans } of strips) {
    for (const { a, b, ohms } of spans) if (ohms) link(a.index, b.index, 1 / ohms);
  }
  for (const cable of cables) {
    const { from, to } = cable;
    const ohms = resistance(cable);
    if (from) {
      if (ohms) link(from.index, to.index, 1 / ohms);
    } else if (ohms) rows[to.index].supply += 1 / ohms;
    else rows[to.index].fixed++;
  }
  for (const row of rows) {
    row.total = row.supply;
    for (const g of row.next.values()) row.total += g;
    for (const [i, g] of row.next) {
      if (row.fixed) {
        rows[i].supply += g;
        continue;
      }
      const share = g / row.total;
      rows[i].load += share * row.load;
      rows[i].supply += share * row.supply;
      for (const [j, other] of row.next) if (i < j) link(i, j, share * other);
    }
  }
  const drops = new Float64Array(rows.length);
  const ideal = new Float64Array(rows.length);
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    let amps = row.load;
    for (const [j, g] of row.next) amps += g * drops[j];
    if (row.fixed) ideal[i] = amps / row.fixed;
    else drops[i] = amps / row.total;
  }
  const currents = new Float64Array(cables.length);
  // Recover signed jumper currents by KCL, including zero-length jumpers.
  for (let i = strips.length - 1; i >= 0; i--) {
    const { power, input, taps, upstream } = strips[i];
    let downstream = currents[input.index] + power.amps;
    for (const tap of taps) {
      const ohms = resistance(tap);
      const amps = ohms ? drops[tap.to.index] / ohms : ideal[tap.to.index];
      currents[tap.index] = amps;
      downstream -= amps;
    }
    currents[input.index] = Math.abs(downstream) < 1e-10 ? 0 : downstream;
    if (upstream) currents[upstream.index] += currents[input.index];
  }
  return { drops, currents, coincidentIdealFeeds: rows.some(row => row.fixed > 1) };
}

function stripDrop({ spans, input }: Network['strips'][number], drops: Float64Array) {
  let worst = drops[input.to.index], best = worst, position = 0;
  for (const { a, b, amps, ohms, start, end } of spans) {
    const left = drops[a.index], right = drops[b.index];
    // The worst point can be between two powered terminals, where strip current crosses zero.
    const q = amps * ohms;
    const x = q ? Math.min(1, Math.max(0, 0.5 + (right - left) / q)) : Number(right > left);
    const drop = left * (1 - x) + right * x + q * x * (1 - x) / 2;
    if (drop >= worst) {
      worst = drop;
      position = start + x * (end - start);
    }
    best = Math.min(best, left, right);
  }
  return { worst, span: worst - best, position };
}

/** Cable choices affect current sharing. Advance failing automatic wires one size at a time; never move a manual gauge. */
export function sizePowerNetwork(
  members: NetworkStrip[],
  wireBudget: number,
  fuseFor: (amps: number, awg: WireGauge) => FuseRecommendation,
  standard?: WireStandard,
): RunPowerPlan[] | undefined {
  if (!members.length || members.some(({ power, lengthMeters, ohmsPerMeter }) =>
    power.voltage !== members[0].power.voltage || !Number.isFinite(power.amps) || power.amps < 0
    || !Number.isFinite(lengthMeters) || lengthMeters < 0 || !Number.isFinite(ohmsPerMeter) || ohmsPerMeter < 0)) return undefined;
  const circuit = network(members, standard);
  const { strips, cables } = circuit;
  if (cables.some(cable => !cable.specs.length || !Number.isFinite(cable.length) || cable.length < 0)) return undefined;
  let normal: ReturnType<typeof solve>;
  let feeds: RunFeedEstimate[];
  const voltage = members[0].power.voltage;
  let resized: boolean;
  do {
    normal = solve(circuit);
    if (!normal.drops.every(Number.isFinite) || !normal.currents.every(Number.isFinite)) return undefined;
    resized = false;
    feeds = cables.map(cable => {
      const amps = normal.currents[cable.index];
      const load = Math.abs(amps);
      const { awg, ampacityAmps } = cable.specs[cable.gaugeIndex];
      // Keep roundoff at an exact fuse threshold from breaking a symmetric split.
      const fuse = fuseFor(Math.round(load * 1e10) / 1e10, awg);
      const feedDropVolts = load * resistance(cable);
      const exceedsMaxGauge = cable.specs.length > 1 && (feedDropVolts > wireBudget + 1e-10 || load > ampacityAmps || fuse.exceedsWireAmpacity);
      if (exceedsMaxGauge && cable.gaugeIndex < cable.specs.length - 1) {
        cable.gaugeIndex++;
        resized = true;
      }
      return {
        amps, lengthMeters: cable.length, fuse, endVoltage: voltage - normal.drops[cable.to.index],
        wire: { awg, ampacityAmps, feedDropVolts, exceedsMaxGauge },
      };
    });
  } while (resized);

  return strips.map((strip, i) => {
    const { power, taps } = strip;
    const input = feeds[strip.input.index];
    const injections: Record<string, RunFeedEstimate> = {};
    let primaryAmps = power.amps;
    for (const tap of taps) {
      const feed = feeds[tap.index];
      injections[tap.key!] = feed;
      primaryAmps -= feed.amps;
    }
    const { worst, span, position } = stripDrop(strip, normal.drops);
    const { limitVolts } = power.voltageDrop;
    const { feedDropVolts } = input.wire;
    return {
      ...power, primaryAmps, chainInputAmps: input.amps, recommendedWire: input.wire, fuse: input.fuse,
      injection: { ...power.injection, feedDropExceedsBudget: feedDropVolts > limitVolts },
      voltageDrop: {
        feedDropVolts, stripDropVolts: span, totalDropVolts: worst, dropPercent: 100 * worst / voltage,
        limitVolts, exceedsLimit: worst > limitVolts,
      },
      circuit: {
        input, injections, worstPositionMeters: position,
        coincidentIdealFeeds: i === 0 && normal.coincidentIdealFeeds,
      },
    };
  });
}
