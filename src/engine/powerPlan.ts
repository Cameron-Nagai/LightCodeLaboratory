import type { CalculationAssumptions, DcGroundNodeId, DcGroundTopology, DistroProduct, LedProduct, Libraries, PowerSupplyProduct, Project, ProjectController, ProjectDistro, ProjectPsu, Run, RunInjectionMode, Voltage, AutoSupplyBinding } from '../types/models';
import { planDcGroundBonds, type DcGroundBond } from './dcGround';
import type { DataPlan } from './dataPlan';
import { STANDARD_FUSE_RATINGS, WIRE_SPECS, type WireSpec } from './constants';
import { resolveEffectiveLedProduct, type RunLoad } from './load';
import { chainRoot, structuralUpstreamId, validDownstreamRun, validUpstreamId } from './runChains';
import { allocateAutoPsuCircuits, POWER_CAPACITY_EPSILON } from './autoPowerAllocation';
import { autoPsuScope, parsePreferredGroupKey, preferredGroupKey, selectedPsuSeries } from './autoPsu';
import type { ReceiverPowerPlan } from './receiverPower';

export interface VoltageDropResult {
  feedDropVolts: number;
  stripDropVolts: number;
  totalDropVolts: number;
  dropPercent: number;
  limitVolts: number;
  exceedsLimit: boolean;
}

export interface WireRecommendation {
  awg: number;
  feedDropVolts: number;
  ampacityAmps: number;
  exceedsMaxGauge: boolean;
}

export interface FuseRecommendation {
  recommendedAmps: number;
  exactRequiredAmps: number;
  exceedsWireAmpacity: boolean;
}

export type InjectionPointKey = number | `manual:${number}`;

export interface InjectionPlan {
  modeUsed: RunInjectionMode;
  injectionCount: number;
  intervalMeters: number;
  intervalPixels: number;
  positionsMeters: number[];
  pixelPositions: number[];
  pointKeys: InjectionPointKey[];
  feedDropExceedsBudget: boolean;
}

export interface RunPowerPlan {
  runId: string;
  voltage: Voltage;
  watts: number;
  amps: number;
  voltageDrop: VoltageDropResult;
  recommendedWire: WireRecommendation;
  fuse: FuseRecommendation;
  injection: InjectionPlan;
  /** Own-load current assigned to the primary feed when power-chain sizing is active. */
  primaryAmps?: number;
  /** Cumulative current entering this run's primary input, including downstream chain primary loads. */
  chainInputAmps?: number;
}

export interface PsuGroupPlan {
  groupId: string;
  /** Logical group and ordinal when sizing produced multiple physical supplies. */
  module?: { groupId: string; index: number; total: number };
  voltage?: Voltage;
  runIds: string[];
  poweredControllerIds: string[];
  fedDistroIds: string[];
  groupWatts: number;
  mixedVoltage: boolean;
  powerSupply?: PowerSupplyProduct;
  count: number;
  loadPercent: number;
  overloaded: boolean;
  reason?: string;
}

export interface DistroOutputAssignment {
  output: number;
  runId?: string;
  controllerId?: string;
  receiverId?: string;
  feedIndex: number;
  kind: 'primary' | 'injection' | 'controller' | 'receiver';
  amps: number;
  pixelPosition?: number;
  injectionKey?: InjectionPointKey;
  positionMeters?: number;
}

export interface DistroPlan {
  distro: ProjectDistro;
  /** Original project board when this is a calculated additional board. */
  autoSplitFrom?: string;
  /** Physical automatic supply feeding this board. */
  autoPsu?: PsuGroupPlan;
  product?: DistroProduct;
  powerSupply?: PowerSupplyProduct;
  voltage?: Voltage;
  runIds: string[];
  totalWatts: number;
  totalAmps: number;
  outputAssignments: DistroOutputAssignment[];
  poweredControllerIds: string[];
  outputCountRequired: number;
  maxEstimatedOutputAmps: number;
  inputLimitAmps: number;
  inputLoadPercent: number;
  inputOverloaded: boolean;
  outputCountExceeded: boolean;
  outputOverloaded: boolean;
  psuLoadPercent: number;
  psuOverloaded: boolean;
  mixedVoltage: boolean;
  unsupportedVoltage: boolean;
  psuVoltageMismatch: boolean;
}

export interface PsuInstancePlan {
  psu: ProjectPsu;
  product?: PowerSupplyProduct;
  /** Runs wired directly to this supply (distro-fed runs are never counted here). */
  directRunIds: string[];
  fedDistroIds: string[];
  fedReceiverIds?: string[];
  poweredControllerIds: string[];
  directWatts: number;
  distroWatts: number;
  totalWatts: number;
  totalAmps: number;
  voltage?: Voltage;
  mixedVoltage: boolean;
  voltageMismatch: boolean;
  loadPercent: number;
  overloaded: boolean;
}

export interface MainsSummary {
  acWatts: number;
  mainsAmps: number;
  breakerRatingAmps: number;
  breakerLimitAmps: number;
  loadPercent: number;
  circuitsNeeded: number;
  overloaded: boolean;
}

function wireSpec(awg: number | undefined): WireSpec | undefined {
  return WIRE_SPECS.find((spec) => spec.awg === awg);
}

export function voltageDropLimitVolts(nominalVoltage: Voltage, assumptions: Pick<CalculationAssumptions, 'voltageDropLimit5V' | 'voltageDropLimitPercent'>): number {
  return nominalVoltage === 5 ? assumptions.voltageDropLimit5V : nominalVoltage * (assumptions.voltageDropLimitPercent / 100);
}

/**
 * Lumped voltage-drop estimate. Feed cable drop is I × 2L × Rwire (round trip).
 * Strip current is treated as uniformly distributed: an end-fed run has triangular
 * current and worst drop I×Rstrip/2; center or dual-end feeding reduces the worst
 * drop to I×Rstrip/8. stripResistanceOhmsPerMeter is the loop resistance per metre.
 */
export function calculateVoltageDrop(
  amps: number,
  feedWireLengthMeters: number,
  feedAwg: number,
  runLengthMeters: number,
  stripOhmsPerMeter: number,
  feedPosition: Run['feedPosition'],
  nominalVoltage: Voltage,
): VoltageDropResult {
  const spec = wireSpec(feedAwg);
  const wireOhmsPerMeter = spec?.ohmsPerMeter ?? Number.POSITIVE_INFINITY;
  const feedDropVolts = amps * 2 * feedWireLengthMeters * wireOhmsPerMeter;
  const stripFactor = feedPosition === 'center' || feedPosition === 'both' ? 0.125 : 0.5;
  const stripDropVolts = amps * stripOhmsPerMeter * runLengthMeters * stripFactor;
  const totalDropVolts = feedDropVolts + stripDropVolts;
  const limitVolts = nominalVoltage === 5 ? 0.5 : nominalVoltage * 0.05;
  return {
    feedDropVolts,
    stripDropVolts,
    totalDropVolts,
    dropPercent: (totalDropVolts / nominalVoltage) * 100,
    limitVolts,
    exceedsLimit: totalDropVolts > limitVolts,
  };
}

/**
 * Selects the highest-AWG-number (smallest conductor) wire that satisfies both
 * ampacity and the one-way-feed round-trip voltage-drop budget. If none satisfies
 * both, returns 8 AWG with exceedsMaxGauge rather than pretending it is adequate.
 */
export function recommendWireGauge(
  amps: number,
  feedWireLengthMeters: number,
  _nominalVoltage: Voltage,
  feedDropBudgetVolts: number,
): WireRecommendation {
  const candidates = [...WIRE_SPECS].sort((a, b) => b.awg - a.awg);
  for (const spec of candidates) {
    const drop = amps * 2 * feedWireLengthMeters * spec.ohmsPerMeter;
    if (spec.ampacityAmps >= amps && drop <= feedDropBudgetVolts) {
      return { awg: spec.awg, feedDropVolts: drop, ampacityAmps: spec.ampacityAmps, exceedsMaxGauge: false };
    }
  }
  const largest = WIRE_SPECS[WIRE_SPECS.length - 1];
  return {
    awg: largest.awg,
    feedDropVolts: amps * 2 * feedWireLengthMeters * largest.ohmsPerMeter,
    ampacityAmps: largest.ampacityAmps,
    exceedsMaxGauge: true,
  };
}

/** Sizes a fuse at fuseMultiplier times load, choosing the next standard rating; flags ratings above wire ampacity. */
export function recommendFuse(amps: number, fuseMultiplier: number, feedWireAwg: number): FuseRecommendation {
  const exactRequiredAmps = amps * fuseMultiplier;
  const standard = STANDARD_FUSE_RATINGS.find((rating) => rating >= exactRequiredAmps);
  const recommendedAmps = standard ?? exactRequiredAmps;
  const ampacity = wireSpec(feedWireAwg)?.ampacityAmps ?? 0;
  return {
    recommendedAmps,
    exactRequiredAmps,
    exceedsWireAmpacity: recommendedAmps > ampacity,
  };
}

/** Maps a measured position to a pixel using the actual length and pixel count of this run. */
export function manualInjectionPixel(positionMeters: number, load: Pick<RunLoad, 'lengthMeters' | 'pixels'>): number | undefined {
  if (!Number.isFinite(positionMeters) || positionMeters <= 0 || positionMeters > load.lengthMeters + 1e-9 || load.lengthMeters <= 0 || load.pixels < 1) return undefined;
  return Math.max(1, Math.min(load.pixels, Math.ceil(positionMeters / load.lengthMeters * load.pixels - 1e-9)));
}

/**
 * Determines additional power-injection points (not counting the initial feed).
 * Auto mode solves uniform end-fed strip drop I(L)R(L)/2 <= remaining budget:
 * Lmax = sqrt(2·Vbudget·Vnominal / (wattsPerMeter·ohmPerMeter)), then applies the
 * product's maximum run length cap. Common mode uses voltage-specific pixel rules;
 * custom mode uses a run/assumption pixel or metre interval.
 */
export function calculateInjectionPoints(
  run: Run,
  baseProduct: LedProduct,
  load: RunLoad,
  assumptions: CalculationAssumptions,
  feedDropVolts: number,
): InjectionPlan {
  const product = resolveEffectiveLedProduct(run, baseProduct);
  const modeUsed = run.injectionModeOverride ?? assumptions.injectionMode;
  let intervalPixels = 0;
  let intervalMeters = 0;

  if (modeUsed === 'common_rule') {
    intervalPixels = product.voltage === 5
      ? assumptions.commonInjectionPixels5V
      : product.voltage === 12
        ? assumptions.commonInjectionPixels12V
        : assumptions.commonInjectionPixels24V;
    intervalMeters = intervalPixels / load.pixelsPerMeter;
  } else if (modeUsed === 'custom_interval') {
    const pixelsInterval = run.customInjectionIntervalPixels ?? assumptions.customInjectionIntervalPixels;
    const metersInterval = run.customInjectionIntervalMeters ?? assumptions.customInjectionIntervalMeters;
    if (pixelsInterval !== undefined) {
      intervalPixels = pixelsInterval;
      intervalMeters = intervalPixels / load.pixelsPerMeter;
    } else if (metersInterval !== undefined) {
      intervalMeters = metersInterval;
      intervalPixels = intervalMeters * load.pixelsPerMeter;
    } else {
      intervalPixels = 0;
      intervalMeters = 0;
    }
  } else if (modeUsed === 'auto_voltage_drop') {
    const totalBudget = voltageDropLimitVolts(product.voltage, assumptions);
    const remainingStripBudget = totalBudget - feedDropVolts;
    const denominator = load.wattsPerMeter * product.stripResistanceOhmsPerMeter;
    const electricalMax = remainingStripBudget > 0 && denominator > 0
      ? Math.sqrt((2 * remainingStripBudget * product.voltage) / denominator)
      : remainingStripBudget > 0 && denominator === 0
        ? Number.POSITIVE_INFINITY
        : 0;
    intervalMeters = Math.min(electricalMax, product.maxRunLengthBeforeInjectionMeters);
    intervalPixels = intervalMeters * load.pixelsPerMeter;
  }

  if (!Number.isFinite(intervalMeters)) intervalMeters = Math.max(load.lengthMeters, product.maxRunLengthBeforeInjectionMeters);
  const byKey = new Map<InjectionPointKey, { pixel: number; positionMeters: number }>();
  const automaticKeysByActualPixel = new Map<number, number[]>();
  const omitted = new Set(run.omittedInjectionPixels);
  for (let position = intervalMeters; intervalMeters > 0 && position < load.lengthMeters - 1e-9; position += intervalMeters) {
    const key = Math.ceil(position * load.pixelsPerMeter);
    if (omitted.has(key) || byKey.has(key)) continue;
    byKey.set(key, { pixel: key, positionMeters: position });
    const actualPixel = manualInjectionPixel(position, load);
    if (actualPixel !== undefined) {
      const keys = automaticKeysByActualPixel.get(actualPixel) ?? [];
      keys.push(key);
      automaticKeysByActualPixel.set(actualPixel, keys);
    }
  }
  const manualPixels = new Set<number>();
  for (const position of run.manualInjectionPositionsMeters ?? []) {
    const pixel = manualInjectionPixel(position, load);
    if (pixel === undefined || manualPixels.has(pixel)) continue;
    manualPixels.add(pixel);
    const automaticKeys = automaticKeysByActualPixel.get(pixel);
    automaticKeys?.forEach(key => byKey.delete(key));
    const key: InjectionPointKey = automaticKeys?.[0] ?? `manual:${position}`;
    byKey.set(key, { pixel, positionMeters: position });
  }
  const points = [...byKey].sort((a, b) => a[1].positionMeters - b[1].positionMeters);
  const positionsMeters = points.map(([, point]) => point.positionMeters);
  const pixelPositions = points.map(([, point]) => point.pixel);

  return {
    modeUsed,
    injectionCount: positionsMeters.length,
    intervalMeters,
    intervalPixels,
    positionsMeters,
    pixelPositions,
    pointKeys: points.map(([key]) => key),
    feedDropExceedsBudget: feedDropVolts > voltageDropLimitVolts(product.voltage, assumptions),
  };
}

/** Builds per-run power plans using an explicitly selected or recommended feed-wire gauge. */
export function calculateRunPowerPlan(run: Run, baseProduct: LedProduct, load: RunLoad, assumptions: CalculationAssumptions): RunPowerPlan {
  const product = resolveEffectiveLedProduct(run, baseProduct);
  const totalBudget = voltageDropLimitVolts(product.voltage, assumptions);
  const feedBudget = totalBudget * assumptions.feedDropBudgetRatio;
  const recommended = run.feedWireGaugeAwg !== undefined
    ? (() => {
        const spec = wireSpec(run.feedWireGaugeAwg);
        const drop = ampsDrop(load.amps, run.feedWireLengthMeters, spec);
        return {
          awg: run.feedWireGaugeAwg,
          feedDropVolts: drop,
          ampacityAmps: spec?.ampacityAmps ?? 0,
          exceedsMaxGauge: spec === undefined,
        };
      })()
    : recommendWireGauge(load.amps, run.feedWireLengthMeters, product.voltage, feedBudget);
  const voltageDrop = calculateVoltageDrop(
    load.amps,
    run.feedWireLengthMeters,
    recommended.awg,
    load.lengthMeters,
    product.stripResistanceOhmsPerMeter,
    run.feedPosition,
    product.voltage,
  );
  voltageDrop.limitVolts = totalBudget;
  voltageDrop.exceedsLimit = voltageDrop.totalDropVolts > totalBudget;
  const fuse = recommendFuse(load.amps, assumptions.fuseMultiplier, recommended.awg);
  const injection = calculateInjectionPoints(run, product, load, assumptions, voltageDrop.feedDropVolts);
  return { runId: run.id, voltage: product.voltage, watts: load.watts, amps: load.amps, voltageDrop, recommendedWire: recommended, fuse, injection };
}

function ampsDrop(amps: number, length: number, spec: WireSpec | undefined): number {
  return amps * 2 * length * (spec?.ohmsPerMeter ?? Number.POSITIVE_INFINITY);
}

/**
 * Applies pass-through chain loading without merging the strips themselves: watts,
 * amps, and injection positions remain per-run, while each incoming primary cable,
 * fuse, and feed-drop estimate carries the primary current of its downstream chain.
 */
export function applyPowerChainSizing(
  runPowerPlans: RunPowerPlan[],
  runs: Run[],
  baseProductForRun: (run: Run) => LedProduct | undefined,
  assumptions: CalculationAssumptions,
  injectionFeedRunIds: ReadonlySet<string>,
): RunPowerPlan[] {
  const planByRun = new Map(runPowerPlans.map((plan) => [plan.runId, plan]));
  const upstreamFor = (run: Run): string | undefined => {
    const upstreamId = validUpstreamId(runs, run, 'powerFromRunId');
    if (!upstreamId) return undefined;
    const upstreamPlan = planByRun.get(upstreamId);
    const plan = planByRun.get(run.id);
    return upstreamPlan && plan && upstreamPlan.voltage === plan.voltage ? upstreamId : undefined;
  };
  const downstreamFor = (run: Run): Run | undefined => {
    const downstream = validDownstreamRun(runs, run.id, 'powerFromRunId');
    if (!downstream) return undefined;
    const downstreamPlan = planByRun.get(downstream.id);
    const plan = planByRun.get(run.id);
    return downstreamPlan && plan && downstreamPlan.voltage === plan.voltage ? downstream : undefined;
  };
  const participants = new Set<string>();
  for (const run of runs) {
    if (upstreamFor(run) || downstreamFor(run)) participants.add(run.id);
  }
  if (participants.size === 0) return runPowerPlans;

  const replacements = new Map<string, RunPowerPlan>();
  for (const run of runs) {
    if (!participants.has(run.id)) continue;
    const plan = planByRun.get(run.id);
    const baseProduct = baseProductForRun(run);
    if (!plan || !baseProduct) continue;
    const product = resolveEffectiveLedProduct(run, baseProduct);
    const primaryOf = (candidate: Run) => {
      const candidatePlan = planByRun.get(candidate.id);
      return candidatePlan ? candidatePlan.amps / (1 + (injectionFeedRunIds.has(candidate.id) ? candidatePlan.injection.injectionCount : 0)) : 0;
    };
    let downstreamAmps = 0;
    let downstream = downstreamFor(run);
    const seen = new Set<string>([run.id]);
    while (downstream && !seen.has(downstream.id)) {
      seen.add(downstream.id);
      downstreamAmps += primaryOf(downstream);
      downstream = downstreamFor(downstream);
    }
    const primaryAmps = primaryOf(run);
    const chainInputAmps = primaryAmps + downstreamAmps;
    const totalBudget = voltageDropLimitVolts(product.voltage, assumptions);
    const feedBudget = totalBudget * assumptions.feedDropBudgetRatio;
    const recommended = run.feedWireGaugeAwg !== undefined
      ? (() => {
          const spec = wireSpec(run.feedWireGaugeAwg);
          const drop = ampsDrop(chainInputAmps, run.feedWireLengthMeters, spec);
          return {
            awg: run.feedWireGaugeAwg,
            feedDropVolts: drop,
            ampacityAmps: spec?.ampacityAmps ?? 0,
            exceedsMaxGauge: spec === undefined,
          };
        })()
      : recommendWireGauge(chainInputAmps, run.feedWireLengthMeters, product.voltage, feedBudget);
    const feedDropVolts = chainInputAmps * 2 * run.feedWireLengthMeters * (wireSpec(recommended.awg)?.ohmsPerMeter ?? Number.POSITIVE_INFINITY);
    const stripDropVolts = plan.voltageDrop.stripDropVolts;
    const totalDropVolts = feedDropVolts + stripDropVolts;
    replacements.set(run.id, {
      ...plan,
      voltageDrop: {
        feedDropVolts,
        stripDropVolts,
        totalDropVolts,
        dropPercent: (totalDropVolts / product.voltage) * 100,
        limitVolts: totalBudget,
        exceedsLimit: totalDropVolts > totalBudget,
      },
      recommendedWire: recommended,
      fuse: recommendFuse(chainInputAmps, assumptions.fuseMultiplier, recommended.awg),
      primaryAmps,
      chainInputAmps,
    });
  }
  return runPowerPlans.map((plan) => replacements.get(plan.runId) ?? plan);
}

/**
 * Calculates loading for physical power-distribution board instances. Each primary
 * feed and each injection feed is allocated one fused output in project run order;
 * run current is distributed evenly across its feeds as a planning estimate.
 */
export function calculateDistroPlans(runPowerPlans: RunPowerPlan[], project: Project, libraries: Libraries, receiverPlans: ReceiverPowerPlan[] = []): DistroPlan[] {
  const powerByRun = new Map(runPowerPlans.map((plan) => [plan.runId, plan]));
  const distroProducts = new Map(libraries.distros.map((product) => [product.id, product]));
  const powerSupplies = new Map(libraries.powerSupplies.map((product) => [product.id, product]));

  return project.distros.map((distro) => {
    const product = distroProducts.get(distro.distroLibraryId);
    const feedingInstance = distro.psuInstanceId ? project.psus.find((candidate) => candidate.id === distro.psuInstanceId) : undefined;
    const powerSupply = distro.psuInstanceId
      ? (feedingInstance ? powerSupplies.get(feedingInstance.psuProductId) : undefined)
      : distro.psuProductId ? powerSupplies.get(distro.psuProductId) : undefined;
    const assignedRuns = project.runs.filter((run) => run.distroInstanceId === distro.id);
    const plans = assignedRuns.flatMap((run) => {
      const plan = powerByRun.get(run.id);
      return plan ? [plan] : [];
    });
    // Receiver boards fed from this distro draw their full run load through one fused output each.
    const fedReceiverPlans = receiverPlans.filter((plan) => plan.receiver.powerDistroInstanceId === distro.id);
    const voltages = new Set(plans.map((plan) => plan.voltage));
    for (const receiverPlan of fedReceiverPlans) {
      if (receiverPlan.voltage !== undefined) voltages.add(receiverPlan.voltage);
    }
    // A board-internal mix (e.g. first board idle, second carrying two voltages) must not
    // be masked by the distro-level union landing on a single voltage.
    const mixedVoltage = voltages.size > 1 || fedReceiverPlans.some((plan) => plan.mixedVoltage);
    const voltage = mixedVoltage ? undefined : [...voltages][0];
    const totalWatts = plans.reduce((sum, plan) => sum + plan.watts, 0) + fedReceiverPlans.reduce((sum, plan) => sum + plan.totalWatts, 0);
    const totalAmps = plans.reduce((sum, plan) => sum + plan.amps, 0) + fedReceiverPlans.reduce((sum, plan) => sum + plan.totalAmps, 0);
    const outputAssignments: DistroOutputAssignment[] = [];

    for (const plan of plans) {
      const run = assignedRuns.find((candidate) => candidate.id === plan.runId);
      const upstreamId = run ? structuralUpstreamId(project.runs, run, 'powerFromRunId') : undefined;
      const upstreamPlan = upstreamId ? powerByRun.get(upstreamId) : undefined;
      const chainedPrimary = upstreamPlan !== undefined && upstreamPlan.voltage === plan.voltage;
      const chainSized = plan.chainInputAmps !== undefined;
      const feedCount = 1 + plan.injection.injectionCount;
      const ampsPerFeed = feedCount > 0 ? plan.amps / feedCount : plan.amps;
      for (let feedIndex = chainedPrimary ? 1 : 0; feedIndex < feedCount; feedIndex += 1) {
        outputAssignments.push({
          output: outputAssignments.length + 1,
          runId: plan.runId,
          feedIndex,
          kind: feedIndex === 0 ? 'primary' : 'injection',
          amps: feedIndex === 0 && chainSized ? plan.chainInputAmps ?? ampsPerFeed : chainSized ? plan.primaryAmps ?? ampsPerFeed : ampsPerFeed,
          pixelPosition: feedIndex === 0 ? undefined : plan.injection.pixelPositions[feedIndex - 1],
          injectionKey: plan.injection.pointKeys[feedIndex - 1],
          positionMeters: plan.injection.positionsMeters[feedIndex - 1],
        });
      }
    }

    const poweredControllerIds = project.controllers
      .filter((controller) => controller.powerDistroInstanceId === distro.id)
      .map((controller) => controller.id);
    for (const controllerId of poweredControllerIds) {
      outputAssignments.push({
        output: outputAssignments.length + 1,
        controllerId,
        feedIndex: 0,
        kind: 'controller',
        amps: 0,
      });
    }
    for (const receiverPlan of fedReceiverPlans) {
      outputAssignments.push({
        output: outputAssignments.length + 1,
        receiverId: receiverPlan.receiver.id,
        feedIndex: 0,
        kind: 'receiver',
        amps: receiverPlan.totalAmps,
      });
    }

    // Reserve explicitly wired outputs first, then fill unused sockets in run order.
    const reserved = new Set<number>();
    const automatic: DistroOutputAssignment[] = [];
    for (const assignment of outputAssignments) {
      const pin = assignment.kind === 'primary' ? assignedRuns.find(r => r.id === assignment.runId)?.distroOutput
        : assignment.kind === 'controller' ? project.controllers.find(c => c.id === assignment.controllerId)?.distroOutput
        : assignment.kind === 'receiver' ? fedReceiverPlans.find((rp) => rp.receiver.id === assignment.receiverId)?.receiver.distroOutput
        : undefined;
      if (pin && product && pin <= product.outputCount && !reserved.has(pin)) {
        assignment.output = pin;
        reserved.add(pin);
      } else automatic.push(assignment);
    }
    let nextOutput = 1;
    for (const assignment of automatic) {
      while (reserved.has(nextOutput)) nextOutput++;
      assignment.output = nextOutput++;
    }
    outputAssignments.sort((a, b) => a.output - b.output);

    const inputLimitAmps = product ? Math.min(product.continuousAmps, product.inputCount * product.inputMaxAmps) : 0;
    const inputLoadPercent = inputLimitAmps > 0 ? (totalAmps / inputLimitAmps) * 100 : 0;
    const maxEstimatedOutputAmps = outputAssignments.reduce((max, output) => Math.max(max, output.amps), 0);
    const psuLoadPercent = powerSupply ? (totalWatts / powerSupply.wattage) * 100 : 0;

    return {
      distro,
      product,
      powerSupply,
      voltage,
      runIds: plans.map((plan) => plan.runId),
      totalWatts,
      totalAmps,
      outputAssignments,
      poweredControllerIds,
      outputCountRequired: outputAssignments.length,
      maxEstimatedOutputAmps,
      inputLimitAmps,
      inputLoadPercent,
      inputOverloaded: product ? totalAmps > inputLimitAmps : false,
      outputCountExceeded: product ? outputAssignments.length > product.outputCount : false,
      outputOverloaded: product ? maxEstimatedOutputAmps > product.outputMaxAmps : false,
      psuLoadPercent,
      psuOverloaded: powerSupply ? psuLoadPercent > project.assumptions.psuMaxLoadFactor * 100 : false,
      mixedVoltage,
      unsupportedVoltage: product !== undefined && voltage !== undefined && !product.supportedVoltages.includes(voltage),
      psuVoltageMismatch: powerSupply !== undefined && voltage !== undefined && powerSupply.voltage !== voltage,
    };
  });
}

/**
 * Calculates loading for physical power-supply instances. A supply's load is its
 * directly wired runs plus every distro fed by it; a run assigned to both a valid
 * distro and a supply counts toward the distro only. Voltage mismatch/mixed-voltage
 * states are reported rather than silently combined.
 */
export function calculatePsuInstancePlans(runPowerPlans: RunPowerPlan[], distroPlans: DistroPlan[], project: Project, libraries: Libraries, receiverPlans: ReceiverPowerPlan[] = []): PsuInstancePlan[] {
  const powerByRun = new Map(runPowerPlans.map((plan) => [plan.runId, plan]));
  const distroPlanById = new Map(distroPlans.map((plan) => [plan.distro.id, plan]));
  const distroIds = new Set(project.distros.map((distro) => distro.id));
  const powerSupplies = new Map(libraries.powerSupplies.map((product) => [product.id, product]));

  return project.psus.map((psu) => {
    const product = powerSupplies.get(psu.psuProductId);
    const directRuns = project.runs.filter((run) => run.psuInstanceId === psu.id && !(run.distroInstanceId && distroIds.has(run.distroInstanceId)));
    const directPlans = directRuns.flatMap((run) => {
      const plan = powerByRun.get(run.id);
      return plan ? [plan] : [];
    });
    const fedDistros = project.distros.filter((distro) => distro.psuInstanceId === psu.id);
    const fedDistroPlans = fedDistros.flatMap((distro) => {
      const plan = distroPlanById.get(distro.id);
      return plan ? [plan] : [];
    });

    const poweredControllerIds = project.controllers
      .filter((controller) => controller.powerPsuInstanceId === psu.id && !(controller.powerDistroInstanceId && distroIds.has(controller.powerDistroInstanceId)))
      .map((controller) => controller.id);
    // Direct-fed receiver boards add their full connector load here (never in directRunIds).
    const fedReceivers = receiverPlans.filter((plan) => plan.receiver.powerPsuInstanceId === psu.id);
    const receiverWatts = fedReceivers.reduce((sum, plan) => sum + plan.totalWatts, 0);
    const receiverAmps = fedReceivers.reduce((sum, plan) => sum + plan.totalAmps, 0);
    const directWatts = directPlans.reduce((sum, plan) => sum + plan.watts, 0);
    const distroWatts = fedDistroPlans.reduce((sum, plan) => sum + plan.totalWatts, 0);
    const totalWatts = directWatts + distroWatts + receiverWatts;
    const totalAmps = directPlans.reduce((sum, plan) => sum + plan.amps, 0) + fedDistroPlans.reduce((sum, plan) => sum + plan.totalAmps, 0) + receiverAmps;
    const voltages = new Set<Voltage>();
    let fedDistroMixed = false;
    for (const plan of directPlans) voltages.add(plan.voltage);
    for (const receiverPlan of fedReceivers) {
      if (receiverPlan.voltage !== undefined) voltages.add(receiverPlan.voltage);
      if (receiverPlan.mixedVoltage) fedDistroMixed = true;
    }
    for (const plan of fedDistroPlans) {
      if (plan.voltage !== undefined) voltages.add(plan.voltage);
      if (plan.mixedVoltage) fedDistroMixed = true;
    }
    const mixedVoltage = voltages.size > 1 || fedDistroMixed;
    const voltage = mixedVoltage ? undefined : [...voltages][0];
    const loadPercent = product ? (totalWatts / product.wattage) * 100 : 0;

    return {
      psu,
      product,
      directRunIds: directPlans.map((plan) => plan.runId),
      fedDistroIds: fedDistros.map((distro) => distro.id),
      fedReceiverIds: fedReceivers.map((plan) => plan.receiver.id),
      poweredControllerIds,
      directWatts,
      distroWatts,
      totalWatts,
      totalAmps,
      voltage,
      mixedVoltage,
      voltageMismatch: product !== undefined && voltage !== undefined && product.voltage !== voltage,
      loadPercent,
      overloaded: product ? loadPercent > project.assumptions.psuMaxLoadFactor * 100 : false,
    };
  });
}

export interface AutomaticPowerAllocation {
  psuGroups: PsuGroupPlan[];
  distroSplits: { distro: ProjectDistro; fromDistroId: string; runIds: string[] }[];
}

/** Sizes independent DC circuits within each voltage/model preference group. */
export function planAutomaticPower(
  runPowerPlans: RunPowerPlan[],
  libraries: Libraries,
  assumptions: CalculationAssumptions,
  runs: Run[] = [],
  excludedRunIds: ReadonlySet<string> = new Set(),
  context?: { project: Project; distroPlans: DistroPlan[]; dataPlan: DataPlan; rootByRun?: ReadonlyMap<string, string> },
): AutomaticPowerAllocation {
  const result: AutomaticPowerAllocation = { psuGroups: [], distroSplits: [] };
  // Automatic sizing fully off: no groups, no automatic BOM/mains/diagram supply nodes.
  // Manual instances, distro feeds, and all stored preferences are untouched.
  if (assumptions.autoPsuEnabled === false) return result;
  const powerByRun = new Map(runPowerPlans.map((plan) => [plan.runId, plan]));
  const runById = new Map(runs.map((run) => [run.id, run]));
  const rootOf = (runId: string) => context?.rootByRun?.get(runId) ?? chainRoot(runs, runId, 'powerFromRunId')?.id ?? runId;
  const scope = assumptions.autoPsuScope ?? (context ? autoPsuScope(context.project) : 'perRun');
  const globalProduct = scope === 'global' && assumptions.preferredPsuId
    ? libraries.powerSupplies.find((psu) => psu.id === assumptions.preferredPsuId)
    : undefined;
  interface GroupBucket {
    plans: RunPowerPlan[];
    controllers: ProjectController[];
    distros: DistroPlan[];
    requestedVoltage?: Voltage;
  }
  const groups = new Map<string, GroupBucket>();
  const bucketFor = (key: string, requestedVoltage?: Voltage): GroupBucket => {
    let bucket = groups.get(key);
    if (!bucket) {
      bucket = { plans: [], controllers: [], distros: [], requestedVoltage };
      groups.set(key, bucket);
    } else if (bucket.requestedVoltage === undefined) {
      bucket.requestedVoltage = requestedVoltage;
    }
    return bucket;
  };
  const voltageOfBucket = (key: string, bucket: GroupBucket): Voltage | undefined => {
    const voltages = new Set<Voltage>();
    for (const plan of bucket.plans) voltages.add(plan.voltage);
    for (const distro of bucket.distros) {
      const voltage = distro.distro.autoSupply?.voltage ?? distro.voltage;
      if (voltage !== undefined) voltages.add(voltage);
    }
    if (voltages.size === 1) return [...voltages][0];
    if (voltages.size > 1) return undefined;
    if (bucket.requestedVoltage !== undefined) return bucket.requestedVoltage;
    if (key.startsWith('voltage:')) {
      const voltage = Number(key.slice(8));
      if (voltage === 5 || voltage === 12 || voltage === 24 || voltage === 48) return voltage;
    }
    return undefined;
  };
  const matchingSupplies = (voltage: Voltage, preferredPsuId?: string): PowerSupplyProduct[] => {
    let candidates = libraries.powerSupplies.filter((psu) => psu.voltage === voltage);
    if (preferredPsuId) {
      candidates = candidates.filter((psu) => psu.id === preferredPsuId);
    } else {
      // By-series scope filters to the selected series; other scopes use the legacy series
      // preference so leaving series mode never stays constrained by it.
      const series = scope === 'series' ? selectedPsuSeries(assumptions) : assumptions.preferredPsuSeries;
      if (series && series !== 'any') {
        candidates = candidates.filter((psu) => psu.series === series);
      }
      if (assumptions.preferredPsuIpRating && assumptions.preferredPsuIpRating !== 'any') {
        candidates = candidates.filter((psu) => psu.ipRating === assumptions.preferredPsuIpRating);
      }
    }
    return candidates;
  };

  for (const plan of runPowerPlans) {
    if (excludedRunIds.has(plan.runId) || runById.get(plan.runId)?.powerDisconnected) continue;
    const run = runById.get(plan.runId);
    const manualGroup = run?.psuGroupId;
    let key = manualGroup ? `manual:${manualGroup}` : `voltage:${plan.voltage}`;
    // Per-run scope: automatic runs sharing the same preferred model group together by
    // voltage AND model, even when the model is missing or mismatched (surfaced as a
    // group reason). Global scope intentionally ignores per-run preferences here.
    if (!manualGroup && scope === 'perRun' && run?.preferredPsuId) {
      key = preferredGroupKey(plan.voltage, run.preferredPsuId);
    }
    bucketFor(key).plans.push(plan);
  }

  if (context) {
    // Explicit controller/distro auto-supply bindings may reference groups that no longer
    // exist after scope switches or model changes. Redirect unpinned stale bindings onto the
    // single matching run group (or the plain voltage group in global scope) so they don't
    // spawn phantom duplicate supply groups. Manual bindings, explicit per-group model
    // overrides, and groups with saved mains wiring always keep their own identity.
    const runGroupKeys = [...groups.keys()];
    const bindingKey = ({ groupId, voltage }: AutoSupplyBinding): string => {
      if (groupId.startsWith('manual:') || runGroupKeys.includes(groupId)) return groupId;
      const pinned = Boolean(context.project.autoSupplyModels?.[groupId])
        || Boolean(context.project.mainsAssignments?.[groupId])
        || Boolean(context.project.disconnectedMains?.includes(groupId));
      if (!pinned) {
        const candidates = runGroupKeys.filter((key) => key === `voltage:${voltage}` || parsePreferredGroupKey(key)?.voltage === voltage);
        if (candidates.length === 1) return candidates[0];
        if ((scope === 'global' || scope === 'series') && parsePreferredGroupKey(groupId)) return `voltage:${voltage}`;
      }
      return groupId;
    };
    const controllerProducts = new Map(libraries.controllers.map((product) => [product.id, product]));
    const controllerEligible = (controller: ProjectController) => !controller.powerPsuInstanceId && !controller.powerDistroInstanceId && !controller.powerDisconnected;

    for (const distro of context.project.distros) {
      if (!distro.autoSupply || distro.psuInstanceId || distro.psuProductId) continue;
      const plan = context.distroPlans.find((candidate) => candidate.distro.id === distro.id);
      const voltage = distro.autoSupply.voltage;
      // Leave an incompatible board unfed without blocking other loads in the group.
      if (!plan?.product || plan.mixedVoltage || (plan.voltage !== undefined && plan.voltage !== voltage)
        || !plan.product.supportedVoltages.includes(voltage)) continue;
      bucketFor(bindingKey(distro.autoSupply), voltage).distros.push(plan);
    }

    for (const controller of context.project.controllers) {
      if (!controller.autoSupply || !controllerEligible(controller)) continue;
      bucketFor(bindingKey(controller.autoSupply), controller.autoSupply.voltage).controllers.push(controller);
    }

    for (const controller of context.project.controllers) {
      if (!controllerEligible(controller) || controller.autoSupply) continue;
      const product = controllerProducts.get(controller.controllerLibraryId);
      if (!product?.outputVoltages.length) continue;
      const supportedVoltages: Voltage[] = product.outputVoltages;
      // Flexible controllers can use the project preference without changing any pixel load voltage.
      const preferredVoltage = globalProduct?.voltage;
      const controllerVoltage = preferredVoltage !== undefined && supportedVoltages.includes(preferredVoltage) ? preferredVoltage : undefined;
      const patchedRunIds = new Set(context.dataPlan.patchTable.filter((patch) => patch.controllerId === controller.id).map((patch) => patch.runId));
      const entries = [...groups.entries()];
      const compatible = ([key, bucket]: [string, GroupBucket]) => {
        const voltage = voltageOfBucket(key, bucket);
        return voltage !== undefined && supportedVoltages.includes(voltage) && (controllerVoltage === undefined || voltage === controllerVoltage);
      };
      let chosen = entries.find(([key, bucket]) => compatible([key, bucket]) && (bucket.plans.some((plan) => patchedRunIds.has(plan.runId)) || bucket.distros.some((distro) => distro.runIds.some((runId) => patchedRunIds.has(runId)))));
      if (!chosen) chosen = entries.find(([key, bucket]) => key.startsWith('voltage:') && compatible([key, bucket]));
      if (!chosen && supportedVoltages.length > 0) {
        const voltage = controllerVoltage ?? supportedVoltages.find((candidate) => matchingSupplies(candidate).length > 0) ?? supportedVoltages[0];
        const key = `voltage:${voltage}`;
        chosen = [key, bucketFor(key, voltage)];
      }
      if (chosen) chosen[1].controllers.push(controller);
    }
  }

  const supplyIds = new Set(groups.keys());
  const distroIds = new Set((context?.project.distros ?? []).map((distro) => distro.id));
  const claimId = (ids: Set<string>, base: string) => {
    let id = base;
    while (ids.has(id)) id += ':';
    ids.add(id);
    return id;
  };
  for (const [key, bucket] of groups) {
    const plans = bucket.plans;
    const voltages = new Set<Voltage>();
    for (const plan of plans) voltages.add(plan.voltage);
    for (const distro of bucket.distros) {
      const distroVoltage = distro.distro.autoSupply?.voltage ?? distro.voltage;
      if (distroVoltage !== undefined) voltages.add(distroVoltage);
    }
    const mixedVoltage = voltages.size > 1;
    const voltage = mixedVoltage ? undefined : [...voltages][0] ?? bucket.requestedVoltage ?? (key.startsWith('voltage:') ? Number(key.slice(8)) as Voltage : undefined);
    const groupWatts = plans.reduce((sum, plan) => sum + plan.watts, 0) + bucket.distros.reduce((sum, distro) => sum + distro.totalWatts, 0);

    // Resolve the effective preferred model for this group by scope.
    let preferredPsuId: string | undefined;
    let conflictReason: string | undefined;
    let preferredProblem: string | undefined;
    if (scope === 'series') {
      // By-series scope: exact model choices (per-run, project-wide, legacy per-group) are
      // inactive everywhere but never erased — sizing picks within the series automatically.
      preferredPsuId = undefined;
    } else if (scope === 'global') {
      // Global scope: the project-wide model applies to groups matching its voltage;
      // per-run and legacy per-group choices are retained but ignored.
      if (globalProduct && voltage !== undefined && globalProduct.voltage === voltage) preferredPsuId = globalProduct.id;
    } else if (key.startsWith('manual:')) {
      const prefs = new Set(plans.map((plan) => runById.get(plan.runId)?.preferredPsuId).filter((id): id is string => Boolean(id)));
      if (prefs.size > 1) conflictReason = 'Conflicting preferred PSUs in manual group';
      else preferredPsuId = [...prefs][0] ?? context?.project.autoSupplyModels?.[key];
    } else {
      const preferredKey = parsePreferredGroupKey(key);
      if (preferredKey) {
        // Run-free preferred groups (controller/distro-only bindings) take the explicit
        // group-only override when present — the parsed key alone may be a stale phantom.
        preferredPsuId = (plans.length === 0 ? context?.project.autoSupplyModels?.[key] : undefined) ?? preferredKey.modelId;
        const product = libraries.powerSupplies.find((psu) => psu.id === preferredPsuId);
        if (!product) preferredProblem = 'Preferred power supply is missing from the library — pick another model or clear the run preference';
        else if (voltage !== undefined && product.voltage !== voltage) preferredProblem = `Preferred PSU ${product.modelNumber} is ${product.voltage}V and cannot supply this ${voltage}V group — choose a ${voltage}V model`;
      } else {
        // Legacy per-group overrides keep applying to voltage/manual groups; they never
        // resurrect cleared run preferences because preferred runs group by their own key.
        preferredPsuId = context?.project.autoSupplyModels?.[key];
      }
    }
    const candidates = voltage !== undefined && !conflictReason ? matchingSupplies(voltage, preferredPsuId) : [];

    let best: { psu: PowerSupplyProduct; allocation: ReturnType<typeof allocateAutoPsuCircuits>; cost: number; limitWatts: number } | undefined;
    for (const psu of candidates) {
      const limitWatts = psu.wattage * Math.min(1, assumptions.psuMaxLoadFactor);
      if (!(limitWatts > 0) || !Number.isFinite(limitWatts)) continue;
      const allocation = allocateAutoPsuCircuits({
        limitWatts,
        directRuns: plans,
        distros: bucket.distros,
        controllers: bucket.controllers.map((controller) => ({ id: controller.id, watts: 0 })),
        powerByRun, runById, rootOf,
        pins: context?.project.autoSupplyPins?.[key],
      });
      const cost = allocation.circuits.length * psu.price + allocation.extraBoardCost;
      if (!best || allocation.excessWatts < best.allocation.excessWatts
        || (allocation.excessWatts === best.allocation.excessWatts && (cost < best.cost
          || (cost === best.cost && (allocation.circuits.length < best.allocation.circuits.length
            || (allocation.circuits.length === best.allocation.circuits.length && psu.wattage < best.psu.wattage)))))) {
        best = { psu, allocation, cost, limitWatts };
      }
    }

    if (!best) {
      const noMatch = (() => {
        if (scope === 'series' && voltage !== undefined) {
          const series = selectedPsuSeries(assumptions);
          if (series !== 'any') {
            const ipSet = Boolean(assumptions.preferredPsuIpRating && assumptions.preferredPsuIpRating !== 'any');
            return `No ${series} power supply matches ${voltage} V${ipSet ? ' and the selected IP rating' : ''}`;
          }
        }
        return 'No matching power supply in library';
      })();
      result.psuGroups.push({
        groupId: key,
        voltage,
        runIds: plans.map((plan) => plan.runId),
        poweredControllerIds: bucket.controllers.map((controller) => controller.id),
        fedDistroIds: bucket.distros.map((distro) => distro.distro.id),
        groupWatts,
        mixedVoltage,
        count: 0,
        loadPercent: 0,
        overloaded: true,
        reason: conflictReason ?? (mixedVoltage ? 'Manual PSU group contains mixed voltages' : preferredProblem ?? noMatch),
      });
      continue;
    }

    const { psu, allocation, limitWatts } = best;
    for (const [i, circuit] of allocation.circuits.entries()) {
      const groupId = i === 0 ? key : claimId(supplyIds, `auto-unit:${encodeURIComponent(key)}:${i + 1}`);
      const fedDistroIds: string[] = [];
      for (const { board } of circuit.loads) {
        if (!board) continue;
        if (board.index === 1) {
          fedDistroIds.push(board.distro.id);
          continue;
        }
        const id = claimId(distroIds, `auto-split:${encodeURIComponent(board.distro.id)}:${board.index}`);
        result.distroSplits.push({
          distro: { id, distroLibraryId: board.distro.distroLibraryId, label: `${board.distro.label} (Auto split ${board.index})`, autoSupply: board.distro.autoSupply },
          fromDistroId: board.distro.id,
          runIds: board.runIds,
        });
        fedDistroIds.push(id);
      }
      const circuitRunIds = new Set(circuit.loads.flatMap((load) => load.runIds ?? []));
      const overloaded = circuit.watts > limitWatts + POWER_CAPACITY_EPSILON;
      result.psuGroups.push({
        groupId,
        voltage,
        mixedVoltage,
        fedDistroIds,
        overloaded,
        ...(allocation.circuits.length > 1 ? { module: { groupId: key, index: i + 1, total: allocation.circuits.length } } : {}),
        groupWatts: circuit.watts,
        powerSupply: psu,
        count: 1,
        loadPercent: circuit.watts / psu.wattage * 100,
        runIds: plans.filter((plan) => circuitRunIds.has(plan.runId)).map((plan) => plan.runId),
        poweredControllerIds: circuit.loads.flatMap((load) => load.controllerId ? [load.controllerId] : []),
        reason: overloaded ? `This circuit needs ${circuit.watts.toFixed(1)} W; one ${psu.modelNumber} can supply ${limitWatts.toFixed(1)} W at the configured limit.` : undefined,
      });
    }
  }
  return result;
}

export function sizePowerSupplies(...args: Parameters<typeof planAutomaticPower>): PsuGroupPlan[] {
  return planAutomaticPower(...args).psuGroups;
}

export interface CommonGroundGroup {
  controllerId: string;
  controllerLabel: string;
  psuSourceIds: string[];
  distroIds: string[];
}

export interface CommonGroundPlan {
  topology: DcGroundTopology;
  required: boolean;
  groups: CommonGroundGroup[];
  participatingPsuIds: string[];
  participatingDistroIds: string[];
  insufficientDistros: boolean;
  insufficientPsus: boolean;
  dcGroundNodes: DcGroundNodeId[];
  bonds: DcGroundBond[];
  unbondedGroups: CommonGroundGroup[];
}

interface PowerPlanForGrounding {
  psuGroups: PsuGroupPlan[];
  distroPlans: DistroPlan[];
  psuInstancePlans: PsuInstancePlan[];
}

/** Analyzes whether any controller's data outputs span multiple DC supply domains. */
export function calculateCommonGroundPlan(project: Project, powerPlan: PowerPlanForGrounding, dataPlan: DataPlan, libraries?: Libraries): CommonGroundPlan {
  const distroById = new Map(project.distros.map((distro) => [distro.id, distro]));
  const psuIds = new Set(project.psus.map((psu) => psu.id));
  const projectControllerById = new Map(project.controllers.map((controller) => [controller.id, controller]));
  const patchLabelByController = new Map(dataPlan.patchTable.flatMap((patch) => patch.controllerId && patch.controllerLabel ? [[patch.controllerId, patch.controllerLabel]] : []));

  const resolveDistroSource = (distro: ProjectDistro): { sourceId?: string; distroId: string } => {
    if (distro.psuInstanceId && psuIds.has(distro.psuInstanceId)) return { sourceId: `instance:${distro.psuInstanceId}`, distroId: distro.id };
    const autoGroup = powerPlan.psuGroups.find((group) => group.fedDistroIds.includes(distro.id));
    if (autoGroup) return { sourceId: autoGroup.groupId, distroId: distro.id };
    return distro.psuProductId ? { sourceId: `distro:${distro.id}`, distroId: distro.id } : { distroId: distro.id };
  };
  const receiverOwnerById = new Map(project.controllers.flatMap((controller) => (controller.receivers ?? []).map((receiver) => [receiver.id, receiver])));
  const resolveRunSource = (runId: string): { sourceId?: string; distroId?: string } => {
    const run = project.runs.find((candidate) => candidate.id === runId);
    if (!run) return {};
    // Receiver-fed runs share the DC domain of the board's own upstream supply.
    if (run.powerReceiverId) {
      const board = receiverOwnerById.get(run.powerReceiverId);
      if (board?.powerDistroInstanceId) {
        const boardDistro = distroById.get(board.powerDistroInstanceId);
        if (boardDistro) return resolveDistroSource(boardDistro);
      }
      if (board?.powerPsuInstanceId && psuIds.has(board.powerPsuInstanceId)) return { sourceId: `instance:${board.powerPsuInstanceId}` };
      return {};
    }
    const distro = run.distroInstanceId ? distroById.get(run.distroInstanceId) : undefined;
    if (distro) return resolveDistroSource(distro);
    if (run.psuInstanceId && psuIds.has(run.psuInstanceId)) return { sourceId: `instance:${run.psuInstanceId}` };
    const group = powerPlan.psuGroups.find((candidate) => candidate.runIds.includes(runId));
    return { sourceId: group?.groupId };
  };

  const controllerIds = new Set<string>([
    ...project.controllers.map((controller) => controller.id),
    ...dataPlan.portUsage.map((usage) => usage.controllerId),
  ]);
  const groups: CommonGroundGroup[] = [];
  for (const controllerId of controllerIds) {
    const sourceIds = new Set<string>();
    const distroIds = new Set<string>();
    for (const usage of dataPlan.portUsage.filter((candidate) => candidate.controllerId === controllerId)) {
      for (const runId of usage.runIds) {
        const resolved = resolveRunSource(runId);
        if (resolved.sourceId) sourceIds.add(resolved.sourceId);
        if (resolved.distroId) distroIds.add(resolved.distroId);
      }
    }
    const controller = projectControllerById.get(controllerId);
    const controllerProduct = controller ? libraries?.controllers.find((product) => product.id === controller.controllerLibraryId) : undefined;
    const acPowered = Boolean(controllerProduct && 'acInput' in controllerProduct && controllerProduct.acInput);
    if (!acPowered && controller?.powerPsuInstanceId && psuIds.has(controller.powerPsuInstanceId)) {
      sourceIds.add(`instance:${controller.powerPsuInstanceId}`);
    }
    if (!acPowered && controller?.powerDistroInstanceId) {
      const distro = distroById.get(controller.powerDistroInstanceId);
      if (distro) {
        const resolved = resolveDistroSource(distro);
        if (resolved.sourceId) sourceIds.add(resolved.sourceId);
        distroIds.add(distro.id);
      }
    }
    const autoGroup = powerPlan.psuGroups.find((candidate) => candidate.poweredControllerIds.includes(controllerId));
    if (!acPowered && autoGroup?.powerSupply) sourceIds.add(autoGroup.groupId);
    if (sourceIds.size >= 2) {
      groups.push({
        controllerId,
        controllerLabel: controller?.label ?? patchLabelByController.get(controllerId) ?? controllerId,
        psuSourceIds: [...sourceIds].sort(),
        distroIds: [...distroIds].sort(),
      });
    }
  }

  const topology = project.dcGroundTopology ?? 'none';
  const availablePsuIds = [
    ...powerPlan.psuGroups.map((group) => group.groupId),
    ...powerPlan.psuInstancePlans.map((instance) => `instance:${instance.psu.id}`),
    ...powerPlan.distroPlans.filter((distro) => !distro.distro.psuInstanceId && distro.powerSupply).map((distro) => `distro:${distro.distro.id}`),
  ];
  const allDistroIds = powerPlan.distroPlans.map((distro) => distro.distro.id);
  const required = groups.length > 0;
  const participatingPsuIds = required
    ? [...new Set(groups.flatMap((group) => group.psuSourceIds))].sort()
    : topology === 'bridge_psu' || topology === 'busbar_psu' ? [...new Set(availablePsuIds)].sort() : [];
  const participatingDistroIds = required
    ? [...new Set(groups.flatMap((group) => group.distroIds))].sort()
    : topology === 'bridge_distro' || topology === 'busbar_distro' ? allDistroIds : [];
  const groundBonds = planDcGroundBonds(
    project, powerPlan, topology, groups, participatingPsuIds, participatingDistroIds,
  );
  return {
    topology,
    required,
    groups,
    insufficientDistros: (topology === 'bridge_distro' || topology === 'busbar_distro') && groundBonds.participatingDistroIds.length < 2,
    insufficientPsus: (topology === 'bridge_psu' || topology === 'busbar_psu') && groundBonds.participatingPsuIds.length < 2,
    ...groundBonds,
  };
}

/** Converts DC load to AC input using psuEfficiency, then applies the configured breaker continuous-load factor. */
export function calculateMainsSummary(totalDcWatts: number, project: Project): MainsSummary {
  const acWatts = totalDcWatts / project.assumptions.psuEfficiency;
  const mainsAmps = acWatts / project.mainsVoltage;
  const breakerLimitAmps = project.breakerRatingAmps * project.assumptions.breakerMaxLoadFactor;
  const loadPercent = (mainsAmps / breakerLimitAmps) * 100;
  return {
    acWatts,
    mainsAmps,
    breakerRatingAmps: project.breakerRatingAmps,
    breakerLimitAmps,
    loadPercent,
    circuitsNeeded: Math.ceil(mainsAmps / breakerLimitAmps),
    overloaded: mainsAmps > breakerLimitAmps,
  };
}
