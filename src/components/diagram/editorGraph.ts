import { barBranches, barSettings, barSource, barSourceFields, groundOnlyReturns, isPixelGround, negativeBar, pixelGroundKey, positiveBar, returnPatch } from '../../engine/busBar';
import { defaultAutoDistro } from '../../engine/autoDistro';
import { calculateDecoderDmxPlan, decoderLoads, followsPsuVoltage, lightingPorts, lightingTitles, networkPowerLabel, pwmLoad, pwmStripPlan, signalNames, wireLighting } from '../../engine/lighting';
import { isNetworkDevice, type LightingModule, type LightingSignal } from '../../types/lighting';
import { ethernetSource, hasControllerEthernet } from '../../engine/controllerEthernet';
import { assignOutputs, outputKey } from '../../engine/autoOutputPins';
import { usesSeparateAutoOutputs } from '../../engine/autoController';
import type { Connection, Edge, Node } from '@xyflow/react';
import type { ProjectPlan } from '../../engine';
import { controllerPortCount, SPLIT_DATA_WARNING, type PixelDataCable } from '../../engine/dataPlan';
import { chainBoardsOn, chainSlotCapacity, chainSlotsUsed, compatibleReceivers, controllerOutputs, incompatibleWiredReceivers, isChainSender, localOutputCount, receiverDataLabel, senderPortNumbers } from '../../engine/receivers';
import { falconF16v4ChainPorts, falconF16v4Layout, falconF16v4LocalPorts } from '../../engine/falconF16v4';
import { receiverFedRuns as plannedReceiverRuns, receiverPowerSpec } from '../../engine/receiverPower';
import { autoPsuModuleLabel, autoPsuScope, parsePreferredGroupKey } from '../../engine/autoPsu';
import { resolveEffectiveLedProduct, type RunLoad } from '../../engine/load';
import { setMainSource, type MainsFeed } from '../../engine/mains';
import { manualInjectionPixel, pwmLeadEstimates, type InjectionPointKey, type RunPowerPlan, type sizePowerWire } from '../../engine/powerPlan';
import { injectionGauge, runFeedEstimate, runFeedWarning, type RunFeedEstimate } from '../../engine/powerNetwork';
import { usesAutomaticDistros } from '../../engine/autoPowerAllocation';
import { dcGroundPair, dcGroundPairId, type DcGroundBond } from '../../engine/dcGround';
import { groundLinkId, groundPin, pixelSignalSource, withoutGroundLink } from '../../engine/groundLinks';
import { isStepDownInputVoltage } from '../../engine/stepDown';
import { formatWireGauge, metersToFeet } from '../../engine/units';
import type { WireGauge } from '../../types/models';
import type { AppState } from '../../store/useAppStore';
import type { DcGroundNodeId, DiagramDetail, GroundLink, Libraries, Project, ProjectController, ProjectReceiver, Run, UnitSystem, Voltage } from '../../types/models';
import { canLink, linkPatch, validUpstreamId } from '../../engine/runChains';
import { applyClockEdit, clockPortIssues, receiverClockCheck, singleWireClockIssue, type ClockCheck, type ClockIssue } from '../controllers/clockedPixels';
import { modeName, senderModeWarning, shortName } from '../controllers/senderMode';
import { acDropColumns } from './acRouting';
import { bondTargetKinds, commonGroundColor, groundJumper, groundPinTaken, groundSocket, pixelGroundBoard, returnKey, returnSourceKinds, RUN_GROUND_INPUT } from './dcReturns';
import { distroGroundLinks, resolvePixelSignalGround } from './pixelSignalGround';

export interface DiagramProps {
  project: Project;
  plan: ProjectPlan;
  libraries: Libraries;
  unitSystem: UnitSystem;
}

export const titles = {
  ...lightingTitles,
  mains: 'AC mains', psu: 'Power supply', distro: 'Distribution', controller: 'Controller',
  run: 'LED strip', group: 'Auto supply', dedicated: 'Dedicated PSU', receiver: 'Receiver', stepDown: 'Step Down',
};
export type Kind = keyof typeof titles;
export type HardwareNode = Node<{
  lighting?: LightingModule;
  pwmHead?: Extract<LightingModule, { kind: 'pwmLed' }>;
  ethernetEnabled?: boolean;
  lightingAmps?: number;
  kind: Kind;
  key: string;
  label: string;
  generatedLabel?: string;
  model: string;
  detail: string;
  caption: string;
  stats: string;
  showPorts: boolean;
  verticalAc?: boolean;
  error?: boolean;
  outputCount?: number;
  usedOutputs?: number[];
  /** Actual strip inputs, including connections chosen by the automatic planners. */
  pixelInput?: PixelDataCable;
  primaryFeed?: { source: string; output: number };
  dataOnly?: boolean;
  requiresClock?: boolean;
  /** Shared by the sender and its boards, keyed by logical port (which can be sparse). */
  clockIssues?: ReadonlyMap<number, ClockIssue>;
  acOutputTargets?: Record<number, string>;
  injectionTaps?: { key: InjectionPointKey; distance: string; connected: boolean; end?: boolean; stats?: string }[];
  /** Opens this run's manual-injection editor; populated by the live diagram editor only. */
  onAddInjection?: () => void;
  /** Eligible physical PSU/distro node for injection feeds to this run. */
  injectionSource?: string;
  /** Pending injection row that creates a manual tap, or the first end primary feed on an unpowered run. */
  newInjection?: { key?: InjectionPointKey; positionMeters: number; distance: string; spareOutput?: boolean; firstFeed?: true };
  /** Fixed physical output count, separate from spare/overflow rendering. */
  injectionOutputLimit?: number;
  /** Voltage this physical PSU/distro can supply to a currently unpowered run through an end injection. */
  injectionSupplyVoltage?: Voltage;
  /** Present when the primary power feed physically enters through the end injection socket. */
  primaryInjection?: { distance: string };
  powerDisconnected?: boolean;
  mainsKey?: string;
  voltage?: Voltage;
  supportedVoltages?: Voltage[];
  /** Owning sender controller id for receiver nodes. */
  senderId?: string;
  /** Receiver local output index (1-based) to global controller port mapping. */
  receiverPorts?: number[];
  /** Physical power-output connectors (P1…Pn) on a receiver board. */
  receiverPowerCount?: number;
  receiverStepDown?: boolean;
  manualReceiverFeed?: boolean;
  /** Physical fused pixel-power connectors on a controller board (independent of expanded DATA count). */
  controllerPowerCount?: number;
  /** Occupied physical power-output pins on a receiver board (independent of data pins). */
  usedPowerOutputs?: number[];
  /** Physical numbered pixel-port GND terminals on controllers and receivers. */
  pixelGroundPortCount?: number;
  /** Physical pixel GND terminals with at least one explicit signal-ground lead. */
  usedPixelGroundOutputs?: number[];
  /** True for long-range sender controllers whose outputs are RJ45 transmitter ports. */
  isSender?: boolean;
  /** True for Falcon-style chain senders; local output sockets render as data outputs before the chain RJ45 sockets. */
  chainSender?: boolean;
  /** F16v4 only: active numbered local data ports (sparse across expansion blocks). */
  controllerLocalPorts?: number[];
  /** F16v4 only: active SmartReceiver chain jacks with their rendered socket pin ids. */
  controllerChainSockets?: { port: number; pin: number; label: string }[];
  /** Direct local output count preceding the chain sockets on hybrid controllers. */
  localOutputCount?: number;
  /** True when the receiver card exposes a chain pass-through output socket. */
  chainOut?: boolean;
  /** True when the chain pass-through output already feeds a downstream board. */
  usedChainOut?: boolean;
  compatibleReceiverIds?: string[];
  normalModeReceiverIds?: string[];
  /** True when at least one chain on the sender has free slots for another board. */
  hasChainCapacity?: boolean;
  receiverProductId?: string;
  /** Controller exposes its GND socket as a signal-ground bond source. */
  signalGroundEnabled?: boolean;
  /** Persisted DC-negative terminal id when this power device can be bonded. */
  dcGroundNode?: DcGroundNodeId;
  /** Per-target-handle negative return keys for power feeds ending at this node. */
  returnKeys?: Record<string, string>;
  barPolarity?: 'positive' | 'negative';
  barInputs?: string[];
  autoSplitFrom?: string;
  autoGeneratedDistro?: boolean;
  autoStepDownHardware?: boolean;
  stepDownInput?: 12 | 24 | 48;
  splitSupply?: boolean;
}, 'hardware'>;

export const wireColors = { ac: '#8998b2', power: '#dc2626', data: '#0da99d', negative: '#3d7be0', rj45: '#4385dc',
  artnet: '#0284c7', dmx: '#c04493', pwm: '#d97706' };
export const injectionColor = '#7c3aed';
export type WireKind = keyof typeof wireColors;
export type Cable = {
  barReturn?: { id: string; pin: number; amps: number };
  /** Ground-only lead from a distro or bar to the controller or receiver's pixel connector. */
  controllerGroundPort?: number;
  groundLink?: GroundLink;
  signalInput?: number;
  kind: WireKind;
  output: number;
  injectionPixel?: number;
  injectionKey?: InjectionPointKey;
  injectionPositionMeters?: number;
  primaryInjection?: boolean;
  gauge?: WireGauge;
  inputWire?: ReturnType<typeof sizePowerWire> & { endVoltage?: number };
  runFeed?: string;
  estimate?: RunFeedEstimate;
  feedWarning?: string;
  lengthMeters?: number;
  explicitMeters?: number;
  inheritedMeters?: number;
  lengthLabel?: string;
  currentLabel?: string;
  returnKey?: string;
  pairedSource?: string;
  pairedStepDown?: boolean;
  groundControllerId?: string;
  dcGroundBond?: DcGroundBond;
  pixelSignalGround?: true;
  openReturn?: boolean;
};
export type CableEdge = Edge<Cable> & { data: Cable };
export const nodeId = (kind: Kind, key: string) => `${kind}:${key}`;

const injectionPinTarget = (runNode: string, pointKey: InjectionPointKey) => JSON.stringify(['injection', runNode, pointKey]);

function createPinAllocator() {
  const pins = new Map<string, number>();
  const reserved = new Set<number>();
  const stripPins = new Set<number>();
  return {
    reserve(target: string, pin?: number) {
      const strip = target.startsWith('run:');
      if (pin && (!reserved.has(pin) || (strip && stripPins.has(pin)))) {
        pins.set(target, pin);
        reserved.add(pin);
        if (strip) stripPins.add(pin);
      }
    },
    pinFor(target?: string) {
      if (target && pins.has(target)) return pins.get(target)!;
      let next = 1;
      while (reserved.has(next)) next += 1;
      reserved.add(next);
      return next;
    },
  };
}

export type DropSources = {
  power?: { kind: 'run' | 'psu'; id: string };
  data?: { kind: 'run' | 'controller'; id: string };
};

export function recordDrop(sources: DropSources, kind: Kind, id: string): DropSources {
  if (kind === 'run') return { power: { kind, id }, data: { kind, id } };
  if (kind === 'psu') return { ...sources, power: { kind, id } };
  if (kind === 'controller') return { ...sources, data: { kind, id } };
  return sources;
}

export function droppedRunSettings(project: Project, libraries: Libraries, sources: DropSources = {}, targetVoltage: Run['voltageOverride'] = libraries.leds[0]?.voltage): Partial<Run> {
  if (!project.autoConnectDroppedRuns) return { powerDisconnected: true, dataDisconnected: true };
  const lastRun = project.runs[project.runs.length - 1];
  const fallback = lastRun ? { kind: 'run' as const, id: lastRun.id } : undefined;
  const powerSource = sources.power?.kind === 'psu'
    ? project.psus.some((psu) => psu.id === sources.power?.id) ? sources.power : fallback
    : sources.power?.kind === 'run' && project.runs.some((run) => run.id === sources.power?.id) ? sources.power : fallback;
  const dataSource = sources.data?.kind === 'controller'
    ? project.controllers.some((controller) => controller.id === sources.data?.id) ? sources.data : fallback
    : sources.data?.kind === 'run' && project.runs.some((run) => run.id === sources.data?.id) ? sources.data : fallback;

  // Automatic drops may extend a chain, but only explicit wiring may split one.
  const freeEnd = (source: string, key: 'powerFromRunId' | 'dataFromRunId') =>
    !project.runs.some(run => run[key] === source) && canLink(project.runs, source, '', key);
  const powerSettings = (): Partial<Run> => {
    if (usesAutomaticDistros(project.assumptions) || defaultAutoDistro(project) || !powerSource) return {};
    if (powerSource.kind === 'psu') {
      const psu = project.psus.find((candidate) => candidate.id === powerSource.id);
      const product = libraries.powerSupplies.find((candidate) => candidate.id === psu?.psuProductId);
      return product?.voltage === targetVoltage ? { psuInstanceId: powerSource.id } : { powerDisconnected: true };
    }
    const run = project.runs.find((candidate) => candidate.id === powerSource.id);
    const led = libraries.leds.find((product) => product.id === run?.ledProductId);
    const canChainPower = run && led && resolveEffectiveLedProduct(run, led).voltage === targetVoltage && freeEnd(run.id, 'powerFromRunId');
    return canChainPower ? { powerFromRunId: powerSource.id } : { powerDisconnected: true };
  };
  const dataSettings = (): Partial<Run> => {
    // One-strip-per-output mode: the previous run/controller fallback must never force a
    // chain link or pin — each dropped run takes its own automatic output.
    if (usesSeparateAutoOutputs(project)) return {};
    if (!dataSource) return {};
    if (dataSource.kind === 'controller') return { controllerInstanceId: dataSource.id };
    return freeEnd(dataSource.id, 'dataFromRunId') ? { dataFromRunId: dataSource.id } : { dataDisconnected: true };
  };
  return { ...powerSettings(), ...dataSettings() };
}
export interface ReceiverSocketSlot {
  role: 'data' | 'power' | 'gnd';
  n: number;
}

/** Group data lines by physical connector, e.g. PWR 1, GND 1, DATA 1, DATA 2 in expanded mode. */
export function receiverSocketSlots(outputs: number, powerCount: number, groundCount = 0): ReceiverSocketSlot[] {
  const slots: ReceiverSocketSlot[] = [];
  const connectors = Math.max(powerCount, groundCount);
  if (connectors > 0) {
    const stride = Math.max(1, Math.round(outputs / connectors));
    for (let n = 1; n <= connectors; n += 1) {
      if (n <= powerCount) slots.push({ role: 'power', n });
      if (n <= groundCount) slots.push({ role: 'gnd', n });
      const first = (n - 1) * stride + 1;
      const last = n === connectors ? outputs : Math.min(n * stride, outputs);
      for (let output = first; output <= last; output += 1) slots.push({ role: 'data', n: output });
    }
  } else {
    for (let output = 1; output <= outputs; output += 1) slots.push({ role: 'data', n: output });
  }
  return slots;
}

export const cardWidth = (data: HardwareNode['data']) => {
  if (data.barPolarity) return Math.max(244, 40 + (data.outputCount ?? 0) * 32);
  if (data.kind === 'distro' && data.injectionOutputLimit) return Math.max(244, 20 + (data.outputCount ?? 0) * 56);
  if (data.lighting) {
    const inputs = lightingPorts(data.lighting, 'In').length + Number(data.kind !== 'pwmLed');
    const spacing = 'dmxIn' in data.lighting && (data.lighting.dmxIn > 1 || data.lighting.dmxOut > 1) ? 70 : 60;
    return Math.max(244, 32 + spacing * Math.max(inputs, lightingPorts(data.lighting, 'Out').length));
  }
  const sockets = (data.outputCount ?? 0) + (data.receiverPowerCount ?? 0) + (data.controllerPowerCount ?? 0) + (data.pixelGroundPortCount ?? 0);
  // Expanded controllers interleave numbered GND and DATA labels across 92% of
  // the card. Allow ~48px between sockets for the 42px "DATA 32" label plus a gap.
  const perSocket = data.pixelGroundPortCount ? 52 : data.kind === 'receiver' || data.controllerPowerCount ? 40 : 18;
  return Math.max(244, 24 + sockets * perSocket);
};

export function editorGraph({ project, plan, libraries, unitSystem }: DiagramProps, { connectionsOnly = false } = {}) {
  const { powerPlan: power, dataPlan } = plan;
  const rows: HardwareNode[][] = [[], [], [], []];
  const edges: CableEdge[] = [];
  const feeds = new Map(power.runPowerPlans.map(w => [w.runId, w]));
  const splitDataInputs = new Set(dataPlan.splitOutputs.flatMap(cables => cables.map(cable => cable.runId)));
  const inputWires = new Map(power.receiverPlans.map(p => [nodeId('receiver', p.receiver.id), p.stepDownWire]));
  const modules = power.lightingModules;
  const pwmStages = pwmStripPlan(modules);
  const pwmLeads = pwmLeadEstimates(project, pwmStages);
  for (const [id, wire] of pwmLeads) inputWires.set(nodeId('pwmLed', id), wire);
  for (const stage of power.stepDownPlans) inputWires.set(nodeId('stepDown', stage.stepDown.id), stage.inputWire);
  for (const board of power.distroPlans) inputWires.set(nodeId('distro', board.distro.id), board.inputWire);
  const outputs = new Map<string, number[]>();
  const runs = new Map(project.runs.map(run => [run.id, run]));
  const longRange = new Set(project.controllers.filter(c =>
    libraries.controllers.find(p => p.id === c.controllerLibraryId)?.longRange).map(c => nodeId('controller', c.id)));
  const visible = (key: DiagramDetail) => !project.hiddenDiagramDetails?.includes(key);
  const length = (meters: number) => {
    const imperial = unitSystem === 'imperial';
    return `${Number((imperial ? metersToFeet(meters) : meters).toFixed(2))} ${imperial ? 'ft' : 'm'}`;
  };
  type Fields = Partial<Record<DiagramDetail, string>>;
  const line = (fields: Fields, filtered = true) => Object.entries(fields)
    .filter(([key, value]) => value && (!filtered || visible(key as DiagramDetail))).map(([, value]) => value).join(' · ');
  function add(row: number, input: Omit<HardwareNode['data'], 'model' | 'detail' | 'caption' | 'stats' | 'showPorts'> & { model: Fields; detail: Fields }) {
    const { model, detail, ...rest } = input;
    const id = nodeId(rest.kind, rest.key);
    const generated = rest.kind === 'group' || rest.kind === 'dedicated' || rest.autoStepDownHardware
      || rest.autoGeneratedDistro || rest.autoSplitFrom;
    const data = {
      ...rest,
      generatedLabel: generated ? rest.label : undefined,
      label: (generated && project.diagramLabels?.[id]?.trim()) || rest.label,
      model: line(model, false), detail: line(detail, false), caption: line(model), stats: line(detail), showPorts: visible('ports'),
    };
    rows[row].push({ id, data, type: 'hardware', position: { x: 0, y: 0 } });
    return id;
  }
  function link(source: string, target: string, type: WireKind, port?: number, injectionPixel?: number, rj45Label?: string, injectionKey?: InjectionPointKey, signalInput?: number) {
    const targetRun = target.startsWith('run:') ? runs.get(target.slice(4)) : undefined;
    const primaryInjection = type === 'power' && injectionKey === undefined && targetRun?.powerInputAtInjection === true && targetRun.feedPosition === 'end'
      && (source.startsWith('psu:') || source.startsWith('distro:'));
    const color = injectionKey !== undefined || primaryInjection ? injectionColor : wireColors[type];
    const outputKey = source.startsWith('run:') || source.startsWith('receiver:') || source.startsWith('stepDown:') || (source.startsWith('controller:') && type === 'power') ? `${source}:${type}` : source;
    const used = outputs.get(outputKey) ?? [];
    const output = port ?? used.length + 1;
    used.push(output);
    outputs.set(outputKey, used);
    const runFeed = type === 'power' && target.startsWith('run:') ? target.slice(4) : undefined;
    const id = JSON.stringify([source, target, type, signalInput ?? injectionKey ?? null]);
    const inputWire = type === 'power' || type === 'pwm' ? inputWires.get(target) : undefined;
    const runPower = runFeed ? feeds.get(runFeed) : undefined;
    const estimate = runPower && runFeedEstimate(runPower, injectionKey);
    const gauge = runFeed ? estimate?.wire.awg ?? (targetRun && injectionKey !== undefined ? injectionGauge(targetRun, injectionKey) : targetRun?.feedWireGaugeAwg)
      : inputWire?.awg ?? project.cableGauges?.[id];
    const feedWarning = type === 'data' && targetRun && splitDataInputs.has(targetRun.id)
      ? SPLIT_DATA_WARNING : runPower && runFeedWarning(runPower, estimate, project.assumptions.feedDropBudgetRatio);
    const run = targetRun;
    const injection = injectionKey === undefined ? undefined : feeds.get(target.slice(4))?.injection;
    const positionIndex = injection && injectionKey !== undefined ? injection.pointKeys.indexOf(injectionKey) : -1;
    const injectionPositionMeters = positionIndex < 0 ? undefined : injection?.positionsMeters[positionIndex];
    const explicitMeters = !run ? project.cableLengthsMeters?.[id] : type === 'data' ? run.dataWireLengthMeters
      : injectionKey !== undefined ? run.injectionLengthsMeters?.[injectionKey] : run.feedWireLengthMeters;
    const inheritedMeters = injectionKey !== undefined || (type === 'data' && !source.startsWith('run:') && !longRange.has(source))
      ? run?.feedWireLengthMeters : undefined;
    const lengthMeters = explicitMeters ?? inheritedMeters;
    edges.push({
      id, source, target, type: 'cable',
      data: { kind: type, output, signalInput, injectionPixel, injectionKey, injectionPositionMeters, primaryInjection: primaryInjection || undefined, gauge, inputWire, runFeed, estimate, feedWarning, lengthMeters, explicitMeters, inheritedMeters,
        currentLabel: type === 'pwm' && inputWire?.drop !== undefined && visible('voltage') ? `-${inputWire.drop.toFixed(2)} V`
          : visible('amps') && estimate ? `${estimate.amps.toFixed(2)} A` : undefined,
        lengthLabel: visible('length') && lengthMeters !== undefined ? length(lengthMeters) : undefined },
      sourceHandle: `${type}:${output}`,
      targetHandle: signalInput ? `${type}:in:${signalInput}` : type === 'power' && injectionKey !== undefined ? `injection:${injectionKey}` : primaryInjection ? 'injection:primary' : type,
      style: { stroke: color, strokeWidth: 2.5, strokeDasharray: injectionKey !== undefined || primaryInjection ? '4 3' : type === 'data' ? '6 4' : undefined },
      label: type === 'artnet' && target.startsWith('controller:') ? `Eth ${output} → Eth`
        : signalInput ? `${signalNames[type as LightingSignal]} ${output} → ${signalInput}` : type === 'rj45' ? (rj45Label ?? `RJ45 ${output}`) : visible('gauge')
        ? gauge ? formatWireGauge(gauge) : project.assumptions.wireStandard === 'metric' ? '— mm²' : '— AWG'
        : undefined, interactionWidth: 14,
    });
  }

  const voltageByRun = new Map(plan.runLoads.map(load => [load.runId, load.voltage]));
  const powerUpstream = (run: Run | undefined) => {
    if (!run) return undefined;
    const upstreamId = validUpstreamId(project.runs, run, 'powerFromRunId');
    return upstreamId && voltageByRun.get(upstreamId) === voltageByRun.get(run.id) ? upstreamId : undefined;
  };
  const powerChainDisconnected = (run: Run | undefined) => {
    const seen = new Set<string>();
    let current = run;
    while (current && !seen.has(current.id)) {
      if (current.powerDisconnected) return true;
      seen.add(current.id);
      const upstreamId = powerUpstream(current);
      current = upstreamId ? runs.get(upstreamId) : undefined;
    }
    return false;
  };
  const injectionSourceByRun = new Map<string, string>();
  const injectionEligible = (runId: string, voltage: Voltage | undefined) => {
    const run = runs.get(runId);
    return Boolean(run && voltage !== undefined && voltageByRun.get(runId) === voltage && !powerChainDisconnected(run));
  };
  const converterSupplies = new Set(power.stepDownPlans.filter(stage => stage.automatic).map(stage => stage.stepDown.psuInstanceId));
  const decoders = decoderLoads(modules, pwmStages);
  const decoderDmxById = new Map(
    calculateDecoderDmxPlan(modules, project.assumptions.defaultStartUniverse, project.assumptions.artNetUniverseIndexing)
      .map((patch) => [patch.decoderId, patch]),
  );
  for (const p of power.psuInstancePlans) {
    if (!p.product) continue;
    for (const runId of p.directRunIds) {
      if (injectionEligible(runId, p.product.voltage)) injectionSourceByRun.set(runId, nodeId('psu', p.psu.id));
    }
  }
  for (const d of power.distroPlans) {
    const supplyVoltage = d.powerSupply?.voltage ?? d.autoPsu?.powerSupply?.voltage;
    if (!d.product || d.autoSplitFrom || d.autoGenerated || d.mixedVoltage || supplyVoltage === undefined) continue;
    for (const runId of d.runIds) {
      const voltage = voltageByRun.get(runId);
      if (injectionEligible(runId, supplyVoltage) && voltage !== undefined && d.product.supportedVoltages.includes(voltage)) {
        injectionSourceByRun.set(runId, nodeId('distro', d.distro.id));
      }
    }
  }
  for (const group of power.psuGroups) {
    if (!group.powerSupply || group.module || group.voltage === undefined) continue;
    for (const runId of group.runIds) {
      if (!injectionSourceByRun.has(runId) && injectionEligible(runId, group.voltage)) {
        injectionSourceByRun.set(runId, nodeId('group', group.groupId));
      }
    }
  }
  const runPrimaryInputs = new Set<string>();
  for (const run of project.runs) {
    const powerSource = powerUpstream(run);
    if (powerSource) {
      runPrimaryInputs.add(run.id);
      link(nodeId('run', powerSource), nodeId('run', run.id), 'power', 1);
    }
  }
  function direct(source: string, key: string, pinFor?: (target?: string) => number) {
    const target = nodeId('run', key);
    if (!runPrimaryInputs.has(key)) link(source, target, 'power', pinFor?.(target));
    const injection = feeds.get(key)?.injection;
    injection?.pointKeys.forEach((pointKey, index) => link(source, target, 'power', pinFor?.(injectionPinTarget(target, pointKey)), injection.pixelPositions[index], undefined, pointKey));
  }
  const mainsNodes = new Map<string, string>();
  for (const circuit of power.mains.circuits) {
    const id = add(0, {
      kind: 'mains', key: circuit.id, label: circuit.name,
      model: { voltage: `${circuit.voltage} V AC`, fuse: `${circuit.breakerRatingAmps} A breaker` },
      detail: { amps: `${circuit.mainsAmps.toFixed(2)} A`, watts: `${circuit.acWatts.toFixed(1)} W` }, error: circuit.overloaded,
    });
    mainsNodes.set(circuit.id, id);
  }
  const mainsFeedByKey = new Map(power.mains.feeds.map(feed => [feed.key, feed]));
  const acOutputTargets = new Map<string, Map<number, string>>();
  function ac(target: string, key: string) {
    const feed = mainsFeedByKey.get(key);
    const source = feed?.mainId ? mainsNodes.get(feed.mainId) : undefined;
    if (source && !project.disconnectedMains?.includes(key)) {
      const pin = (outputs.get(source) ?? []).length + 1;
      const targets = acOutputTargets.get(source) ?? new Map<number, string>();
      targets.set(pin, target);
      acOutputTargets.set(source, targets);
      link(source, target, 'ac', pin);
    }
  }
  for (const p of power.psuInstancePlans) {
    const id = add(0, {
      kind: 'psu', key: p.psu.id, mainsKey: `instance:${p.psu.id}`, label: p.psu.label,
      autoStepDownHardware: converterSupplies.has(p.psu.id),
      model: { model: p.product?.modelNumber ?? 'Missing product', voltage: p.product && `${p.product.voltage} V` },
      detail: { watts: `${p.totalWatts.toFixed(1)} / ${p.product?.wattage ?? '?'} W`, load: `${Math.round(p.loadPercent)}%` },
      outputCount: p.psu.outputCount,
      injectionOutputLimit: p.psu.outputCount,
      injectionSupplyVoltage: p.product?.voltage,
      voltage: p.product?.voltage,
      error: !p.product || p.overloaded || p.voltageMismatch || p.mixedVoltage,
    });
    ac(id, `instance:${p.psu.id}`);
    const allocator = createPinAllocator();
    const fedDecoders = decoders.filter(({ decoder }) => decoder.psuInstanceId === p.psu.id);
    for (const { decoder } of fedDecoders) allocator.reserve(nodeId('decoder', decoder.id), decoder.psuOutput);
    p.directRunIds.forEach(key => {
      if (!runPrimaryInputs.has(key)) allocator.reserve(nodeId('run', key), runs.get(key)?.psuOutput);
    });
    p.fedDistroIds.forEach(key => allocator.reserve(nodeId('distro', key), project.distros.find(distro => distro.id === key)?.psuOutput));
    p.fedStepDownIds.forEach(key => allocator.reserve(nodeId('stepDown', key), project.stepDowns?.find(stepDown => stepDown.id === key)?.psuOutput));
    p.poweredControllerIds.forEach(key => allocator.reserve(nodeId('controller', key), project.controllers.find(controller => controller.id === key)?.psuOutput));
    p.fedReceiverIds?.forEach(key => {
      const board = project.controllers.flatMap(c => c.receivers ?? []).find(b => b.id === key);
      allocator.reserve(nodeId('receiver', key), board?.psuOutput);
    });
    p.directRunIds.forEach(key => {
      const run = runs.get(key);
      const injection = feeds.get(key)?.injection;
      const pinLimit = p.psu.outputCount ?? 10000;
      injection?.pointKeys.forEach(pointKey => {
        const binding = run?.injectionOutputs?.[String(pointKey)];
        const pin = binding?.source === id ? binding.output : undefined;
        if (pin !== undefined && Number.isInteger(pin) && pin >= 1 && pin <= pinLimit) {
          allocator.reserve(injectionPinTarget(nodeId('run', key), pointKey), pin);
        }
      });
    });
    const pinFor = allocator.pinFor;
    for (const { decoder } of fedDecoders) {
      const target = nodeId('decoder', decoder.id);
      link(id, target, 'power', pinFor(target));
    }
    p.directRunIds.forEach(key => direct(id, key, pinFor));
    p.fedDistroIds.forEach(key => {
      const target = nodeId('distro', key);
      link(id, target, 'power', pinFor(target));
    });
    p.fedStepDownIds.forEach(key => {
      const target = nodeId('stepDown', key);
      link(id, target, 'power', pinFor(target));
    });
    p.poweredControllerIds.forEach(key => {
      const target = nodeId('controller', key);
      link(id, target, 'power', pinFor(target));
    });
    p.fedReceiverIds?.forEach(key => {
      const target = nodeId('receiver', key);
      link(id, target, 'power', pinFor(target));
    });
  }
  for (const group of power.psuGroups) {
    const id = add(0, {
      kind: 'group', key: group.groupId, mainsKey: group.powerSupply ? group.groupId : undefined, label: autoPsuModuleLabel(group, libraries),
      model: { model: group.powerSupply?.modelNumber ?? 'Unresolved', voltage: group.voltage && `${group.voltage} V` },
      detail: { watts: `${group.groupWatts.toFixed(1)} / ${group.powerSupply?.wattage ?? '?'} W`, capacity: `${mainsFeedByKey.get(group.groupId)?.runIds.length ?? group.runIds.length} strips · ${group.poweredControllerIds.length} controllers · ${group.fedDistroIds.length} boards` },
      error: group.overloaded || !group.powerSupply, voltage: group.voltage, splitSupply: Boolean(group.module),
    });
    if (!group.powerSupply) continue;
    ac(id, group.groupId);
    const allocator = createPinAllocator();
    const savedPins = project.autoSupplyPins?.[group.groupId];
    group.runIds.forEach(key => {
      if (!runPrimaryInputs.has(key)) allocator.reserve(nodeId('run', key), savedPins?.[nodeId('run', key)]);
    });
    group.fedDistroIds.forEach(key => allocator.reserve(nodeId('distro', key), savedPins?.[nodeId('distro', key)]));
    group.poweredControllerIds.forEach(key => allocator.reserve(nodeId('controller', key), savedPins?.[nodeId('controller', key)]));
    if (!group.module) {
      group.runIds.forEach(key => {
        const run = runs.get(key);
        feeds.get(key)?.injection.pointKeys.forEach(pointKey => {
          const binding = run?.injectionOutputs?.[String(pointKey)];
          const pin = binding?.source === id ? binding.output : undefined;
          if (pin !== undefined && Number.isInteger(pin) && pin >= 1 && pin <= 10000) {
            allocator.reserve(injectionPinTarget(nodeId('run', key), pointKey), pin);
          }
        });
      });
    }
    const start = edges.length;
    group.runIds.forEach(key => direct(id, key, allocator.pinFor));
    group.fedDistroIds.forEach(key => {
      const target = nodeId('distro', key);
      link(id, target, 'power', allocator.pinFor(target));
    });
    group.poweredControllerIds.forEach(key => {
      const target = nodeId('controller', key);
      link(id, target, 'power', allocator.pinFor(target));
    });
    const pins = project.autoOutputPins?.[id];
    if (pins) {
      const cables = edges.slice(start);
      assignOutputs(cables, pins, 10000, edge => outputKey(edge.target, edge.data.injectionKey),
        edge => edge.data.output, (edge, output) => {
          edge.data.output = output;
          edge.sourceHandle = `power:${output}`;
        }, (edge, output) => !group.module && !!edge.data.runFeed && edge.data.injectionKey === undefined && savedPins?.[edge.target] === output);
      outputs.set(id, cables.map(edge => edge.data.output));
    }
  }
  for (const stage of power.stepDownPlans) {
    const id = add(1, {
      kind: 'stepDown', key: stage.stepDown.id, label: stage.stepDown.label,
      outputCount: 1,
      autoStepDownHardware: stage.automatic,
      stepDownInput: stage.stepDown.inputVoltage,
      voltage: stage.outputVoltage,
      model: { voltage: `${stage.sourceVoltage ?? stage.stepDown.inputVoltage ?? '24/48'} V in → ${stage.outputVoltage} V out` },
      detail: { watts: `${stage.outputWatts.toFixed(1)} / ${stage.stepDown.ratedOutputWatts} W`, amps: `${stage.outputAmps.toFixed(2)} A out`,
        fuse: stage.automatic && stage.runIds.length ? 'Fuse strip feeds separately' : undefined },
      error: plan.validationIssues.some(issue => issue.stepDownId === stage.stepDown.id && issue.severity === 'error'),
    });
    stage.controllerIds.forEach(key => link(id, nodeId('controller', key), 'power', 1));
    stage.receiverIds.forEach(key => link(id, nodeId('receiver', key), 'power', 1));
    const compatible = stage.runIds.filter((runId) => voltageByRun.get(runId) === stage.outputVoltage && !runs.get(runId)?.powerDisconnected);
    compatible.forEach((runId) => direct(id, runId, () => 1));
    for (const runId of stage.incompatibleRunIds) {
      if (!runPrimaryInputs.has(runId) && !runs.get(runId)?.powerDisconnected) link(id, nodeId('run', runId), 'power', 1);
    }
  }

  for (const d of power.distroPlans) {
    const autoFeed = d.autoPsu;
    const barPolarity = d.distro.distroLibraryId === positiveBar ? 'positive' : d.distro.distroLibraryId === negativeBar ? 'negative' : undefined;
    const supplyVoltage = d.powerSupply?.voltage ?? d.autoPsu?.powerSupply?.voltage;
    const injectionSupplyVoltage = d.product && !d.autoSplitFrom && !d.autoGenerated && !d.mixedVoltage && supplyVoltage !== undefined
      && (d.voltage === undefined || d.voltage === supplyVoltage) && d.product.supportedVoltages.includes(supplyVoltage)
      ? supplyVoltage : undefined;
    const id = add(1, {
      kind: 'distro', key: d.distro.id, label: d.distro.label, model: { model: d.product?.name ?? 'Missing board' },
      barPolarity,
      outputCount: Math.max(d.product?.outputCount ?? 0, d.outputCountRequired),
      injectionOutputLimit: d.product?.outputCount,
      injectionSupplyVoltage,
      voltage: d.voltage ?? (d.autoGenerated && !d.mixedVoltage ? supplyVoltage : undefined),
      supportedVoltages: d.mixedVoltage ? [] : d.product?.supportedVoltages,
      detail: { amps: `${d.totalAmps.toFixed(1)} A`, watts: `${d.totalWatts.toFixed(1)} W`, capacity: `${d.outputCountRequired}/${d.product?.outputCount ?? '?'} ${barPolarity ? 'branches' : 'outputs'}` },
      autoSplitFrom: d.autoSplitFrom,
      autoGeneratedDistro: d.autoGenerated,
      error: d.inputOverloaded || d.outputOverloaded || d.outputCountExceeded || d.psuOverloaded || d.mixedVoltage || d.unsupportedVoltage || d.psuVoltageMismatch || plan.validationIssues.some((issue) => issue.distroId === d.distro.id && issue.severity === 'error') || (barPolarity !== 'negative' && !d.powerSupply && !autoFeed?.powerSupply && d.outputCountRequired > 0),
    });
    if (barPolarity === 'negative') continue;
    if (d.distro.psuProductId && !d.distro.psuInstanceId) {
      const supply = add(0, {
        kind: 'dedicated', key: d.distro.id, mainsKey: `distro:${d.distro.id}`, label: d.powerSupply?.modelNumber ?? 'Missing PSU',
        model: { model: d.distro.label }, detail: { watts: `${d.totalWatts.toFixed(1)} W` }, error: d.psuOverloaded,
      });
      ac(supply, `distro:${d.distro.id}`);
      link(supply, id, 'power');
    }
    for (const a of [...d.outputAssignments].sort((a, b) => a.feedIndex - b.feedIndex)) {
      if (a.runId && !(a.kind === 'primary' && runPrimaryInputs.has(a.runId))) link(id, nodeId('run', a.runId), 'power', a.output, a.pixelPosition, undefined, a.injectionKey);
      if (a.controllerId) link(id, nodeId('controller', a.controllerId), 'power', a.output);
      if (a.receiverId) link(id, nodeId('receiver', a.receiverId), 'power', a.output);
    }
  }
  const outputsByController = new Map(project.controllers.map(c => [c.id, controllerOutputs(c, libraries)]));
  const receiverNodes = new Map<string, string>();
  // Receiver/controller-fed runs wire primary power from the board's physical power output.
  const receiverFedRuns = new Map<string, Run[]>();
  const controllerFedRuns = new Map<string, Run[]>();
  for (const run of plannedReceiverRuns(project.runs, power.receiverPlans)) {
    if (run.powerReceiverId && !run.powerControllerId && !runPrimaryInputs.has(run.id)) {
      const list = receiverFedRuns.get(run.powerReceiverId) ?? [];
      list.push(run);
      receiverFedRuns.set(run.powerReceiverId, list);
    }
    if (run.powerControllerId && !runPrimaryInputs.has(run.id)) {
      const list = controllerFedRuns.get(run.powerControllerId) ?? [];
      list.push(run);
      controllerFedRuns.set(run.powerControllerId, list);
    }
  }
  for (const c of project.controllers) {
    const product = libraries.controllers.find(item => item.id === c.controllerLibraryId);
    const controllerPower = power.controllerPlans.find(p => p.controller.id === c.id);
    // An idle, automatically supplied controller can still adopt its first strip's voltage.
    const fixedSupply = c.powerPsuInstanceId || c.powerDistroInstanceId || c.autoSupply || c.internalSupplyVoltage;
    const outputs = outputsByController.get(c.id) ?? [];
    const clockIssues = clockPortIssues(c, libraries, outputs);
    const local = outputs.find(output => !output.receiver);
    const usage = dataPlan.portUsage.filter(p => p.controllerId === c.id && p.runIds.length);
    const sender = Boolean(product?.longRange);
    const chainedSender = Boolean(product && isChainSender(product));
    const chainPorts = product ? senderPortNumbers(product, c).length : 0;
    const localOutputs = product ? localOutputCount(product, c) : 0;
    const f16 = product ? falconF16v4Layout(product, c) : undefined;
    const f16Locals = f16 ? falconF16v4LocalPorts(f16) : undefined;
    const f16Sockets = f16 && f16Locals ? falconF16v4ChainPorts(f16).map(jack => ({ port: jack.port, pin: Math.max(...f16Locals, 0) + jack.port, label: jack.shortLabel })) : undefined;
    const id = add(1, {
      kind: 'controller', key: c.id, label: c.label, model: { model: product?.name ?? 'Missing controller' },
      ethernetEnabled: hasControllerEthernet(c),
      signalGroundEnabled: c.signalGround !== undefined || undefined,
      mainsKey: product?.acInput ? `controller:${c.id}` : undefined,
      controllerPowerCount: product?.pixelPower?.outputs || undefined,
      pixelGroundPortCount: power.controllerGroundPorts[c.id] || undefined,
      outputCount: sender ? (chainedSender ? localOutputs + chainPorts : chainPorts) : controllerPortCount(product, c),
      dataOnly: local?.dataOnly,
      clockIssues: local?.dataOnly ? clockIssues : undefined,
      voltage: fixedSupply || controllerPower?.runIds.length ? controllerPower?.inputVoltage ?? controllerPower?.voltage : undefined,
      supportedVoltages: product?.outputVoltages,
      isSender: sender || undefined,
      chainSender: chainedSender || undefined,
      localOutputCount: chainedSender ? localOutputs : undefined,
      controllerLocalPorts: f16Locals,
      controllerChainSockets: f16Sockets,
      hasChainCapacity: chainedSender && product ? senderPortNumbers(product, c)
        .some(port => chainSlotCapacity(product) - chainSlotsUsed(c, port, libraries) >= 1) : undefined,
      compatibleReceiverIds: sender && product ? compatibleReceivers(product, c, libraries).map(receiver => receiver.id) : undefined,
      normalModeReceiverIds: sender && product?.supportsExpandedMode && c.expandedMode
        ? compatibleReceivers(product, {}, libraries).map(receiver => receiver.id) : undefined,
      detail: { protocol: c.protocol, capacity: sender
        ? chainedSender
          ? `${new Set((c.receivers ?? []).filter(board => board.senderPort !== undefined).map(board => board.senderPort)).size}/${chainPorts} chains${localOutputs ? ` · ${localOutputs} local` : ''}`
          : `${(c.receivers ?? []).filter(board => board.senderPort !== undefined).length}/${chainPorts} RJ45${c.expandedMode && product?.supportsExpandedMode ? ' (expanded)' : ''}`
        : `${usage.length}/${controllerPortCount(product, c) || '?'} ports${c.expandedMode && product?.supportsExpandedMode ? ' (expanded)' : ''}${product?.pixelPower?.outputs ? ` · ${product.pixelPower.outputs} PWR` : ''}` },
      error: !product || usage.some(p => p.overloaded) || (sender && !outputs.length),
    });
    if (product?.acInput) ac(id, `controller:${c.id}`);
    const network = ethernetSource(modules, c.ethernetInput);
    if (network && c.ethernetInput && hasControllerEthernet(c)) {
      link(nodeId(network.kind, network.id), id, 'artnet', c.ethernetInput.output, undefined, undefined, undefined, 1);
    }
    const powerCount = product?.pixelPower?.outputs ?? 0;
    for (const run of controllerFedRuns.get(c.id) ?? []) {
      const pin = run.controllerPowerOutput ?? 1;
      if (Number.isInteger(pin) && pin >= 1 && pin <= powerCount) link(id, nodeId('run', run.id), 'power', pin);
    }
    if (sender && product?.longRange) {
      const boards = chainedSender
        ? [...(c.receivers ?? [])].sort((a, b) => (a.senderPort ?? 0) - (b.senderPort ?? 0))
        : [...(c.receivers ?? [])].sort((a, b) => (a.senderPort ?? 0) - (b.senderPort ?? 0));
      for (const board of boards) {
        const receiverProduct = libraries.receivers.find(item => item.id === board.receiverProductId);
        const boardOutputs = outputs.filter(output => output.receiver?.id === board.id);
        const powerSpec = receiverPowerSpec(board.receiverProductId);
        const dc = power.receiverPlans.find(p => p.receiver.id === board.id);
        const fedRuns = receiverFedRuns.get(board.id) ?? [];
        const receiverNodeId = add(2, {
          kind: 'receiver', key: board.id, label: board.label, model: { model: receiverProduct?.name ?? 'Missing receiver' },
          outputCount: boardOutputs.length,
          senderId: c.id,
          receiverPorts: boardOutputs.map(output => output.port),
          receiverProductId: board.receiverProductId,
          receiverPowerCount: powerSpec?.outputs,
          pixelGroundPortCount: power.receiverGroundPorts[board.id] || undefined,
          dataOnly: boardOutputs[0]?.dataOnly,
          clockIssues: boardOutputs[0]?.dataOnly ? clockIssues : undefined,
          voltage: dc?.inputVoltage ?? dc?.voltage,
          supportedVoltages: powerSpec?.voltages,
          manualReceiverFeed: Boolean(board.powerStepDownId),
          receiverStepDown: Boolean(dc?.stepDownId),
          chainOut: chainedSender || undefined,
          detail: { ports: board.senderPort ? chainedSender ? (f16Sockets?.find(socket => socket.port === board.senderPort)?.label ?? `Chain ${board.senderPort}`) : `RJ45 ${board.senderPort}` : 'Disconnected', capacity: receiverDataLabel(boardOutputs) },
          error: !boardOutputs.length || Boolean(dc && (
            !dc.powered || dc.outputOverloaded || dc.overloaded || dc.mixedVoltage
            || (dc.inputVoltage && ((dc.voltage && dc.voltage !== dc.inputVoltage) || !dc.spec.voltages.includes(dc.inputVoltage)))
          )),
        });
        receiverNodes.set(board.id, receiverNodeId);
        if (boardOutputs.length) {
          if (chainedSender && board.senderPort) {
            // Daisy-chain topology: the first board on a chain cables to the sender's
            // chain port (socketed after the local outputs); later boards cable from the
            // previous board's chain pass-through, in array (physical chain) order.
            const chain = chainBoardsOn(c, board.senderPort);
            const position = chain.findIndex(candidate => candidate.id === board.id);
            const socketPin = board.senderPort !== undefined
              ? f16Sockets?.find(socket => socket.port === board.senderPort)?.pin ?? localOutputs + board.senderPort
              : 0;
            const jackLabel = board.senderPort !== undefined
              ? f16Sockets?.find(socket => socket.port === board.senderPort)?.label
              : undefined;
            if (position > 0) {
              const upstream = receiverNodes.get(chain[position - 1].id);
              if (upstream) link(upstream, receiverNodeId, 'rj45', 1);
              else link(id, receiverNodeId, 'rj45', socketPin, undefined, jackLabel);
            } else {
              link(id, receiverNodeId, 'rj45', socketPin, undefined, jackLabel);
            }
          } else {
            link(id, receiverNodeId, 'rj45', board.senderPort);
          }
        }
        if (powerSpec) {
          for (const run of fedRuns) {
            const pin = run.receiverPowerOutput ?? 1;
            if (pin >= 1 && pin <= powerSpec.outputs) link(receiverNodeId, nodeId('run', run.id), 'power', pin);
          }
        }
      }
    }
  }
  const pixelInputs = new Map(dataPlan.cables.map(cable => [cable.runId, cable]));
  for (const { sourceKind, sourceId, output, runId } of dataPlan.cables) {
    link(nodeId(sourceKind, sourceId), nodeId('run', runId), 'data', output);
  }
  const primaryFeeds = new Map(edges.flatMap(edge => edge.data.runFeed && edge.data.injectionKey === undefined
    ? [[edge.data.runFeed, { source: edge.source, output: edge.data.output }] as const] : []));
  const wiredInjectionHandles = new Set(edges.flatMap((edge) => edge.data.kind === 'power' && edge.data.injectionKey !== undefined ? [`${edge.target}:${edge.targetHandle}`] : []));
  const incomingPowerRunIds = new Set(edges.flatMap((edge) => edge.data.kind === 'power' && edge.target.startsWith('run:') ? [edge.target.slice(4)] : []));
  const primaryInjectionRunIds = new Set(edges.flatMap((edge) => edge.data.kind === 'power' && edge.targetHandle === 'injection:primary' && edge.target.startsWith('run:') ? [edge.target.slice(4)] : []));
  const loadByRun = new Map(plan.runLoads.map(load => [load.runId, load]));
  const wireByRun = new Map(power.runPowerPlans.map(wire => [wire.runId, wire]));
  const additionalInjectionPosition = (run: Run, load: RunLoad, wire: RunPowerPlan) => {
    if (load.pixels < 2 || load.lengthMeters <= 0) return undefined;
    const occupiedPixels = new Set(wire.injection.positionsMeters.map(position => manualInjectionPixel(position, load)).filter((pixel): pixel is number => pixel !== undefined));
    const midpointMeters = load.lengthMeters / 2;
    const centerPixel = manualInjectionPixel(midpointMeters, load);
    const endPixel = manualInjectionPixel(load.lengthMeters, load);
    if (run.feedPosition === 'center' && centerPixel !== undefined) occupiedPixels.add(centerPixel);
    if (run.powerInputAtInjection && endPixel !== undefined) occupiedPixels.add(endPixel);
    if ((run.feedPosition === 'start' || run.feedPosition === 'center') && endPixel !== undefined && !occupiedPixels.has(endPixel)) {
      return load.lengthMeters;
    }
    const interior = (pixel: number | undefined): pixel is number => pixel !== undefined && pixel > 1 && pixel < load.pixels;
    if (interior(centerPixel) && !occupiedPixels.has(centerPixel)) return midpointMeters;
    let best: { pixel: number; positionMeters: number; distance: number } | undefined;
    for (let pixel = 2; pixel < load.pixels; pixel++) {
      if (occupiedPixels.has(pixel) || (run.feedPosition === 'center' && pixel === centerPixel)) continue;
      const positionMeters = (pixel - 0.5) * load.lengthMeters / load.pixels;
      const distance = Math.abs(positionMeters - midpointMeters);
      if (!best || distance < best.distance - 1e-9 || (Math.abs(distance - best.distance) <= 1e-9 && pixel < best.pixel)) {
        best = { pixel, positionMeters, distance };
      }
    }
    return best?.positionMeters;
  };
  for (const run of project.runs) {
    const load = loadByRun.get(run.id);
    const wire = wireByRun.get(run.id);
    const led = libraries.leds.find(l => l.id === run.ledProductId);
    const inputs = {
      pixelInput: pixelInputs.get(run.id), primaryFeed: primaryFeeds.get(run.id),
      dataOnly: led?.protocol === 'single_wire', requiresClock: led?.protocol === 'spi',
    };
    let newInjection: { key?: InjectionPointKey; positionMeters: number; distance: string; firstFeed?: true } | undefined;
    const unpowered = !incomingPowerRunIds.has(run.id);
    if (connectionsOnly) {
      add(3, { ...inputs, kind: 'run', key: run.id, label: run.name, voltage: load?.voltage, model: {}, detail: {} });
      continue;
    }
    if (unpowered && load && manualInjectionPixel(load.lengthMeters, load) !== undefined) {
      newInjection = { firstFeed: true, positionMeters: load.lengthMeters, distance: length(load.lengthMeters) };
    } else if (incomingPowerRunIds.has(run.id) && injectionSourceByRun.has(run.id) && load && wire) {
      const positionMeters = additionalInjectionPosition(run, load, wire);
      if (positionMeters !== undefined) {
        const key: InjectionPointKey = `manual:${positionMeters}`;
        newInjection = { key, positionMeters, distance: length(positionMeters) };
      }
    }
    const endPixel = load ? manualInjectionPixel(load.lengthMeters, load) : undefined;
    const injectionTaps = wire?.injection.pointKeys.map((key, index) => {
      const feed = wire.circuit?.injections[key];
      return {
        key,
        distance: length(wire.injection.positionsMeters[index]),
        connected: wiredInjectionHandles.has(`${nodeId('run', run.id)}:injection:${key}`),
        end: load ? manualInjectionPixel(wire.injection.positionsMeters[index], load) === endPixel : false,
        stats: feed && line({ amps: `${feed.amps.toFixed(2)} A`, gauge: formatWireGauge(feed.wire.awg) }),
      };
    });
    add(3, {
      ...inputs, kind: 'run', key: run.id, label: run.name, model: load ? {
        pixelType: led?.chip, voltage: `${load.voltage} V`, pixels: `${load.pixels} px`, stripLength: length(load.lengthMeters),
      } : { model: 'Missing LED' },
      injectionTaps,
      injectionSource: injectionSourceByRun.get(run.id),
      newInjection,
      primaryInjection: primaryInjectionRunIds.has(run.id) && load ? { distance: length(load.lengthMeters) } : undefined,
      powerDisconnected: run.powerDisconnected,
      outputCount: 1, voltage: load?.voltage,
      detail: wire ? {
        watts: `${wire.watts.toFixed(1)} W`,
        amps: wire.circuit ? `${Math.abs(wire.circuit.input.amps).toFixed(2)} A ${wire.circuit.input.amps < 0 ? 'back' : 'in'}` : undefined,
        gauge: wire.circuit ? formatWireGauge(wire.recommendedWire.awg) : undefined,
        fuse: wire.circuit ? `${wire.fuse.recommendedAmps} A fuse` : wire.noFeed ? 'No feed' : 'Check wiring',
      } : { model: 'Check settings' },
      error: plan.validationIssues.some(issue => issue.runId === run.id && issue.severity === 'error'),
    });
  }
  for (const module of modules) {
    const base = { kind: module.kind, key: module.id, label: module.label, lighting: module, outputCount: 0 };
    const target = nodeId(module.kind, module.id);
    for (const input of module.inputs) {
      const source = modules.find(m => m.id === input.source);
      if (source) link(nodeId(source.kind, source.id), target, input.signal, input.output, undefined, undefined, undefined, input.input);
    }
    if (module.kind === 'pwmLed') {
      const stage = pwmStages.get(module.id);
      const pwmHead = stage?.head ?? module;
      const load = stage?.load ?? pwmLoad(module);
      const lead = pwmLeads.get(module.id);
      const voltage = lead?.voltage;
      const amps = lead ? load.watts / lead.voltage : undefined;
      const end = lead?.endVoltage;
      add(3, { ...base, pwmHead, lightingAmps: amps,
        model: { stripLength: length(load.meters), pixels: `${load.count} LEDs`, voltage: end !== undefined
          ? end < 0 ? 'Voltage out of range' : `${end.toFixed(2)} V at LED` : voltage ? `${voltage} V out` : undefined },
        detail: { watts: `${load.watts.toFixed(2)} W`, amps: amps !== undefined ? `${amps.toFixed(2)} A avg` : 'No PWM feed', load: `${pwmHead.brightness}%` },
      });
    } else {
      const load = decoders.find(({ decoder }) => decoder.id === module.id);
      const mainsKey = module.kind === 'decoder' ? undefined : target;
      const feed = mainsKey ? mainsFeedByKey.get(mainsKey) : undefined;
      const dmxPatch = module.kind === 'decoder' ? decoderDmxById.get(module.id) : undefined;
      const card = add(module.kind === 'showPc' ? 0 : load ? 2 : 1, { ...base, mainsKey, voltage: load?.decoder.voltage, lightingAmps: load?.amps,
        error: Boolean((mainsKey && !feed?.mainId) || dmxPatch?.overlap || dmxPatch?.overflow),
        model: {
          ports: module.kind === 'showPc' ? `${module.artnetOut} Eth ${module.artnetOut === 1 ? 'port' : 'ports'}`
            : module.kind === 'networkSwitch' ? `${module.artnetIn + module.artnetOut} Eth ports` : `DMX ${module.dmxIn} in / ${module.dmxOut} out`,
          voltage: load && `${load.voltage} V out`,
          protocol: dmxPatch && `U${dmxPatch.universe} Ch ${dmxPatch.startChannel}–${dmxPatch.endChannel} (${dmxPatch.channels}ch)`,
        },
        detail: load ? { watts: `${load.watts.toFixed(2)} W`, amps: `${load.amps.toFixed(2)} A`, load: !load.decoder.psuInstanceId ? 'No DC feed' : undefined }
          : { protocol: module.kind === 'showPc' ? 'Ethernet' : `Art-Net Eth ${module.artnetIn} in / ${module.artnetOut} out`,
            watts: !feed?.mainId || module.kind === 'decoder' ? 'No AC feed' : networkPowerLabel(module) },
      });
      if (mainsKey) ac(card, mainsKey);
    }
  }
  // Fan out from a separate mains tier rather than drawing through adjacent supplies.
  if (power.mains.circuits.length > 1 || rows[0].length > 2 || modules.some(m => isNetworkDevice(m.kind))
    || [...acOutputTargets.values()].some(targets => targets.size > 1)) {
    for (const node of rows.flat()) {
      if (node.data.kind === 'mains' || node.data.mainsKey) node.data.verticalAc = true;
    }
    rows.unshift(rows[0].splice(0, power.mains.circuits.length));
  }
  const nodes = rows.flat();
  const bondable = new Set<string>(plan.commonGround.dcGroundNodes);
  for (const node of nodes) {
    if (bondable.has(node.id)) node.data.dcGroundNode = node.id as DcGroundNodeId;
    const data = node.data;
    const outputRole = data.kind === 'mains' ? 'ac' : data.kind === 'controller' || data.kind === 'receiver' ? 'data' : 'power';
    data.usedOutputs = [...new Set(outputs.get(data.kind === 'run' || data.kind === 'receiver' || data.kind === 'stepDown' ? `${node.id}:${outputRole}` : node.id))];
    if (data.kind === 'receiver' || data.kind === 'controller') data.usedPowerOutputs = [...new Set(outputs.get(`${node.id}:power`))];
    if (data.kind === 'receiver') data.usedChainOut = (outputs.get(`${node.id}:rj45`) ?? []).length > 0;
    if (data.kind === 'psu') data.outputCount = Math.max(data.outputCount ?? data.usedOutputs.length + 1, ...data.usedOutputs);
    if (data.kind === 'mains') {
      data.acOutputTargets = Object.fromEntries(acOutputTargets.get(node.id) ?? []);
      data.outputCount = data.verticalAc ? data.usedOutputs.length + 1 : 1;
    }
    if (data.kind === 'group') data.outputCount = Math.min(10000, Math.max(0, ...data.usedOutputs) + 1);
    if (data.kind !== 'run' && data.kind !== 'group') data.outputCount ??= data.usedOutputs.length;
  }
  const outputNodes = new Map(nodes.map(node => [node.id, node.data]));
  const stripSupplies = new Set([...primaryFeeds.values()].map(feed => feed.source));
  const hasSpareOutput = (source: HardwareNode['data'] | undefined) => {
    const pinLimit = source?.injectionOutputLimit ?? source?.outputCount ?? 0;
    for (let pin = 1; pin <= pinLimit; pin++) {
      if (!source?.usedOutputs?.includes(pin)) return true;
    }
    return false;
  };
  for (const node of nodes) {
    if (!node.data.newInjection) continue;
    const spareOutput = node.data.newInjection.firstFeed
      ? nodes.some(({ id, data }) => data.injectionSupplyVoltage !== undefined && data.injectionSupplyVoltage === node.data.voltage
        && (hasSpareOutput(data) || (!data.barPolarity && stripSupplies.has(id))))
      : hasSpareOutput(node.data.injectionSource ? outputNodes.get(node.data.injectionSource) : undefined);
    node.data.newInjection = { ...node.data.newInjection, spareOutput };
  }
  const saved = project.diagramPositions ?? {};
  const placed = nodes.flatMap(n => saved[n.id] ? [{ ...saved[n.id], width: cardWidth(n.data) }] : []);
  const layoutRows = connectionsOnly ? [] : rows.filter(row => row.length > 0);
  layoutRows.forEach((row, y) => {
    let x = 122 - row.reduce((sum, node) => sum + cardWidth(node.data) + 64, 0) / 2 + 32;
    for (const node of row) {
      const width = cardWidth(node.data);
      const position = { x, y: (y + 3 - layoutRows.length) * 260 };
      x += width + 64;
      if (!saved[node.id]) {
        while (placed.some(p => p.x < position.x + width + 16 && position.x < p.x + p.width + 16 && Math.abs(p.y - position.y) < 168)) position.x += width + 64;
        placed.push({ ...position, width });
      }
      node.position = saved[node.id] ?? position;
    }
  });
  // Derive negative returns after all positive allocation so they never consume outputs.
  const nodeIds = new Set(nodes.map(n => n.id));
  const byId = new Map(nodes.map(n => [n.id, n]));
  // AC taps are virtual. Order by the drop beside any intervening loads, not
  // the hidden input below them, without changing which main feeds a device.
  for (const [source, targets] of acOutputTargets) {
    if (targets.size < 2 || connectionsOnly) continue;
    const main = byId.get(source)!;
    const sourceX = main.position.x + cardWidth(main.data) / 2;
    const feeds = edges.filter(edge => edge.source === source && edge.data.kind === 'ac').map(edge => {
      const node = byId.get(edge.target)!;
      const width = cardWidth(node.data);
      const center = node.position.x + width / 2;
      return { edge, ...node.position, width, center, drop: center };
    });
    if (project.diagramRouting !== 'classic') {
      // Prefer the outside of a tight bank to threading between its output cables.
      const bankClearance = 20;
      for (const feed of feeds) {
        const above = feeds.filter(card => card.y > main.position.y && card.y < feed.y);
        feed.drop = acDropColumns(sourceX, feed.center, above, bankClearance)[0] ?? feed.center;
      }
    }
    feeds.sort((a, b) => a.drop - b.drop || a.center - b.center);
    feeds.forEach(({ edge }, index) => {
      edge.data.output = index + 1;
      edge.sourceHandle = `ac:${index + 1}`;
      main.data.acOutputTargets![index + 1] = edge.target;
    });
  }
  const validReturnSource = (source: string, target: string) => {
    const node = byId.get(source);
    return Boolean(node && !node.data.barPolarity && source !== target && returnSourceKinds.includes(node.data.kind));
  };
  const positive = edges.filter(edge => edge.data.kind === 'power');
  const negatives: CableEdge[] = [];
  function outputGround(source: string, pin: number, target: string, port: number, barReturn?: Cable['barReturn']) {
    const device = byId.get(target)?.data;
    const board = byId.get(source)?.data;
    if (!device || !board) return;
    (device.usedPixelGroundOutputs ??= []).push(port);
    if (pin && !barReturn) (board.usedPixelGroundOutputs ??= []).push(pin);
    negatives.push({
      id: JSON.stringify([source, target, 'negative', `gnd:${port}`]),
      source, target, sourceHandle: pin ? `gnd:${pin}` : 'gnd', targetHandle: `gnd:${port}`, type: 'cable',
      data: { kind: 'negative', output: pin, barReturn, controllerGroundPort: port },
      style: { stroke: wireColors.negative, strokeWidth: 1.75, strokeDasharray: '4 3' },
    });
  }
  for (const { target, port, distroId, output } of distroGroundLinks(project, power)) {
    outputGround(`distro:${distroId}`, output ?? 0, target, port);
  }
  const barReturns = new Map<string, { id: string; pin: number; amps: number }>();
  for (const board of power.distroPlans) {
    const d = board.distro;
    if (d.distroLibraryId !== negativeBar) continue;
    const bar = barSettings(d);
    const source = barSource(d);
    const target = `distro:${d.id}`;
    const branches = barBranches(project, power, d);
    const connected = source && byId.get(source)?.data.dcGroundNode;
    if (connected) {
      byId.get(target)!.data.barInputs = [...branches.keys()];
      negatives.push({
        id: JSON.stringify([source, target, 'negative', 'bus']), source, target, type: 'cable',
        sourceHandle: 'gnd', targetHandle: 'gnd',
        data: { kind: 'negative', output: 1, barReturn: { id: d.id, pin: 0, amps: board.totalAmps } },
        style: { stroke: wireColors.negative, strokeWidth: 2.5 },
      });
    }
    for (const [pin, key] of Object.entries(bar.returns ?? {})) {
      const branch = branches.get(key);
      if (!branch || +pin >= bar.terminals || barReturns.has(key)) continue;
      const barReturn = { id: d.id, pin: +pin, amps: branch.amps };
      const port = branch.groundPort;
      if (port) outputGround(target, +pin, branch.target, port, barReturn);
      if (connected || port) barReturns.set(key, barReturn);
    }
    byId.get(target)!.data.usedOutputs = Object.keys(bar.returns ?? {}).map(Number);
  }
  for (const edge of positive) {
    const key = returnKey(edge.target, edge.data.injectionKey);
    const converterInput = edge.target.startsWith('stepDown:');
    const pairedStepDown = edge.source.startsWith('stepDown:') || converterInput;
    const load = byId.get(edge.target);
    if (load?.data.barPolarity) continue;
    if (load && edge.targetHandle && !pairedStepDown) (load.data.returnKeys ??= {})[edge.targetHandle] = key;
    // Only the input side of a converter can return to its feeding PSU's bar.
    if (load && converterInput) load.data.returnKeys = { 'dc-in-negative': key };
    const override = pairedStepDown ? undefined : project.dcReturns?.[key];
    const barReturn = barReturns.get(key);
    const upstream = byId.get(edge.source)?.data.barPolarity === 'positive'
      ? positive.find(feed => feed.target === edge.source)?.source : edge.source;
    const source = barReturn ? `distro:${barReturn.id}` : override === undefined ? upstream ?? '' : override ?? '';
    if (pairedStepDown) edge.data.pairedStepDown = true;
    if (override === null || !source || !nodeIds.has(source) || (override !== undefined && !validReturnSource(source, edge.target))) {
      // Open or dangling return: no line, but flag the positive feed so it can be marked.
      edge.data.openReturn = true;
      edge.data.returnKey = pairedStepDown ? undefined : key;
      edge.data.pairedSource = edge.source;
      continue;
    }
    edge.data.returnKey = pairedStepDown ? undefined : key;
    edge.data.pairedSource = edge.source;
    let targetHandle = edge.targetHandle;
    if (converterInput) targetHandle = 'dc-in-negative';
    else if ((barReturn || pairedStepDown) && edge.data.injectionKey === undefined) {
      if (load?.data.kind === 'run') targetHandle = RUN_GROUND_INPUT;
      else if (barReturn || load?.data.kind === 'receiver') targetHandle = 'gnd';
    }
    negatives.push({
      id: JSON.stringify([source, edge.target, 'negative', edge.data.injectionKey ?? null]),
      source, target: edge.target, type: 'cable',
      sourceHandle: barReturn ? `gnd:${barReturn.pin}` : pairedStepDown || source !== edge.source ? 'gnd' : override === undefined ? edge.sourceHandle : 'gnd',
      targetHandle,
      data: { kind: 'negative', barReturn, output: barReturn?.pin ?? edge.data.output, injectionPixel: edge.data.injectionPixel, injectionKey: edge.data.injectionKey, injectionPositionMeters: edge.data.injectionPositionMeters, primaryInjection: edge.data.primaryInjection, returnKey: pairedStepDown ? undefined : key, pairedSource: edge.source, pairedStepDown: pairedStepDown && !barReturn, runFeed: edge.data.runFeed },
      style: { stroke: wireColors.negative, strokeWidth: 1.75 },
      interactionWidth: 8,
    });
  }
  // Independent controller signal grounds; they carry no load current.
  for (const c of project.controllers) {
    if (c.signalGround === undefined) continue;
    const source = nodeId('controller', c.id);
    const bonded = typeof c.signalGround === 'string' && nodeIds.has(c.signalGround) && c.signalGround !== source ? c.signalGround : undefined;
    if (!bonded) continue;
    negatives.push({
      id: JSON.stringify([source, bonded, 'negative', 'signal']),
      source, target: bonded, type: 'cable',
      sourceHandle: 'gnd', targetHandle: bonded.startsWith('run:') ? RUN_GROUND_INPUT : 'gnd',
      data: { kind: 'negative', output: 0, groundControllerId: c.id },
      style: { stroke: wireColors.negative, strokeWidth: 1.75, strokeDasharray: '3 3' },
      interactionWidth: 8,
    });
  }
  // Explicit pixel-port GND leads are reference-only wiring, distinct from power returns.
  for (const run of project.runs) {
    const binding = resolvePixelSignalGround(run, power);
    if (!binding) continue;
    const source = pixelSignalSource(binding);
    const target = nodeId('run', run.id);
    if (!nodeIds.has(source) || !nodeIds.has(target)) continue;
    const sourceData = byId.get(source)?.data;
    if (sourceData) sourceData.usedPixelGroundOutputs = [...new Set([...(sourceData.usedPixelGroundOutputs ?? []), binding.port])].sort((a, b) => a - b);
    negatives.push({
      id: JSON.stringify([source, target, 'negative', 'pixel-signal-ground']),
      source, target, type: 'cable',
      sourceHandle: `gnd:${binding.port}`, targetHandle: RUN_GROUND_INPUT,
      data: { kind: 'negative', output: binding.port, pixelSignalGround: true },
      style: { stroke: wireColors.negative, strokeWidth: 1.75, strokeDasharray: '4 3' },
      interactionWidth: 8,
    });
  }
  edges.push(...negatives);
  for (const link of project.groundLinks ?? []) {
    const from = byId.get(link.source)?.data;
    const to = byId.get(link.target)?.data;
    if (!from || !to || !groundSocket(from, link.sourceHandle) || !groundSocket(to, link.targetHandle)) continue;
    for (const [device, handle] of [[from, link.sourceHandle], [to, link.targetHandle]] as const) {
      const pin = groundPin(handle);
      if (!pin) continue;
      if (device.barPolarity === 'negative') (device.usedOutputs ??= []).push(pin);
      else (device.usedPixelGroundOutputs ??= []).push(pin);
    }
    edges.push({
      ...link, id: groundLinkId(link), type: 'cable',
      data: { kind: 'negative', output: groundPin(link.sourceHandle), groundLink: link },
      style: { stroke: commonGroundColor, strokeWidth: 2.6 }, interactionWidth: 16,
    });
  }
  for (const bond of plan.commonGround.bonds) {
    const [first, second] = bond.terminals;
    if (!nodeIds.has(first) || !nodeIds.has(second)) continue;
    // Converter output ground is source-only; orient cross-domain bonds so the edge
    // terminates on the other device's two-way ground socket rather than a missing input.
    const [source, target] = second.startsWith('stepDown:') && !first.startsWith('stepDown:') ? [second, first] : [first, second];
    edges.push({
      id: `dc-ground:${dcGroundPairId(bond.terminals)}`,
      source, target, type: 'cable', sourceHandle: 'gnd', targetHandle: 'gnd',
      data: { kind: 'negative', output: 0, dcGroundBond: bond },
      ariaLabel: bond.automatic ? 'Automatic DC ground bridge' : 'Manual DC ground bond',
      style: { stroke: commonGroundColor, strokeWidth: 2.6, strokeDasharray: bond.automatic ? '6 3' : undefined },
      interactionWidth: 16,
    });
  }
  return { nodes, edges };
}

export function barReturnKey(load: HardwareNode['data'], handle: string) {
  if (handle === 'gnd' || (load.kind === 'run' && handle === RUN_GROUND_INPUT)) {
    return load.returnKeys?.power ?? load.returnKeys?.['injection:primary'];
  }
  return load.returnKeys?.[handle];
}

export function pixelClockCheck(from: HardwareNode['data'], pin: number, to: HardwareNode['data']): ClockCheck | undefined {
  if (!from.dataOnly || !to.requiresClock || to.kind !== 'run') return;
  const port = from.receiverPorts ? from.receiverPorts[pin - 1] : pin;
  const issue = from.kind === 'run' ? singleWireClockIssue(from.label) : from.clockIssues?.get(port);
  if (issue) return { runId: to.key, strip: to.label, issue };
}

function pixelCableAction(project: Project, nodes: HardwareNode[], from: HardwareNode['data'], pin: number, to: HardwareNode['data'], patch: Partial<Run>): ConnectionAction | undefined {
  const target = to.key;
  const clock = pixelClockCheck(from, pin, to);
  if (from.dataOnly && to.requiresClock && clock?.issue.kind !== 'switch') return;
  const connect = (store: AppState, approve?: ApproveNormalMode, frozen?: Run[]) => {
    if (clock && !approve?.(clock)) return false;
    const update = (changes: Partial<Run>) => store.updateRun(project.id, target, changes);
    const wire = () => clock ? applyClockEdit(store, project.id, [clock], patch, update) : update(patch);
    if (!frozen) return wire();
    return store.batchEdits(() => {
      // Freeze branches before switching, while the displayed logical port numbers still apply.
      store.updateProject(project.id, { runs: frozen });
      wire();
    });
  };
  const existing = nodes.find(({ data: { pixelInput: cable } }) => cable && cable.sourceKind === from.kind
    && cable.sourceId === from.key && cable.output === pin && cable.runId !== target)?.data.pixelInput;
  if (!existing?.controllerId) return connect;

  // Freeze the displayed wiring on this port when splitting it. Otherwise the
  // allocator can move the first cable or append its tail to the longer branch.
  const inputs = new Map<string, PixelDataCable>();
  for (const { data: { pixelInput: cable } } of nodes) {
    if (cable && cable.controllerId === existing.controllerId && cable.port === existing.port && cable.runId !== target) {
      inputs.set(cable.runId, cable);
    }
  }
  const runs = project.runs.map(run => {
    const cable = inputs.get(run.id);
    if (!cable) return run;
    return cable.sourceKind === 'run'
      ? { ...run, ...linkPatch('dataFromRunId', cable.sourceId) }
      : { ...run, controllerInstanceId: cable.controllerId, controllerPort: cable.port, dataDirect: true };
  });
  if (from.kind === 'run' && !canLink(runs, from.key, target, 'dataFromRunId')) return;
  return (store, approve) => connect(store, approve, runs);
}

function stripFeeds(nodes: HardwareNode[], source: string, pin: number) {
  return nodes.flatMap(({ data }) => data.primaryFeed?.source === source && data.primaryFeed.output === pin ? [data.key] : []);
}

function stripPowerAction(project: Project, nodes: HardwareNode[], from: HardwareNode['data'], pin: number, to: HardwareNode['data'], end = false) {
  if (from.kind !== 'psu' && from.kind !== 'distro') return;
  if (pin > (from.injectionOutputLimit ?? from.outputCount ?? 0)) return;
  const occupied = from.usedOutputs?.includes(pin);
  const peers = occupied ? stripFeeds(nodes, nodeId(from.kind, from.key), pin) : [];
  // Reserve equipment inputs, injection feeds and numbered bus terminals exclusively.
  if (occupied && (!peers.length || peers.includes(to.key) || from.barPolarity)) return;
  const psu = from.kind === 'psu';
  const patch: Partial<Run> = {
    psuInstanceId: psu ? from.key : undefined, psuOutput: psu ? pin : undefined,
    distroInstanceId: psu ? undefined : from.key, distroOutput: psu ? undefined : pin,
    powerDisconnected: undefined,
    ...(end ? { feedPosition: 'end', powerInputAtInjection: true } : {}),
  };
  if (!peers.length) return (store: AppState) => store.updateRun(project.id, to.key, patch);
  return (store: AppState) => store.batchEdits(() => {
    // An existing feed may have been allocated a socket without a saved pin.
    store.bulkUpdateRuns(project.id, peers, psu ? { psuOutput: pin } : { distroOutput: pin });
    store.updateRun(project.id, to.key, patch);
  });
}

function editDistroGround(project: Project, target: HardwareNode['data'], port: number, lead?: { distroId: string; output?: number }) {
  const board = pixelGroundBoard(project, target);
  if (!board) return;
  const grounds = { ...board.distroGrounds };
  if (lead) grounds[port] = lead;
  else delete grounds[port];
  const patch = { distroGrounds: Object.keys(grounds).length ? grounds : undefined };
  return (store: AppState) => {
    if (target.kind === 'receiver' && target.senderId) store.updateReceiver(project.id, target.senderId, board.id, patch);
    else if (target.kind === 'controller') store.updateProjectController(project.id, board.id, patch);
  };
}

export type ApproveNormalMode = (request: ClockCheck | { controller: ProjectController; receiver: ProjectReceiver; port: number }) => boolean;
type ConnectionAction = (store: AppState, approveNormalMode?: ApproveNormalMode) => void | false;

/** Explain a blocked RJ45 drop or an empty phone picker without making the cable selectable. */
export function receiverCableWarning({ project, libraries }: DiagramProps, nodes: HardwareNode[], first: string, second: string) {
  const [senderId, receiverId] = first.startsWith('controller:') ? [first, second] : [second, first];
  const sender = nodes.find(node => node.id === senderId)?.data;
  const board = nodes.find(node => node.id === receiverId)?.data;
  if (!board?.receiverProductId || !sender?.isSender || sender.compatibleReceiverIds?.includes(board.receiverProductId)) return;
  const controller = project.controllers.find(c => c.id === sender.key);
  const product = libraries.controllers.find(item => item.id === controller?.controllerLibraryId);
  if (!controller || !product) return;
  const expanded = !controller.expandedMode;
  const otherMode = product.supportsExpandedMode && compatibleReceivers(product, { expandedMode: expanded }, libraries)
    .some(receiver => receiver.id === board.receiverProductId);
  if (!otherMode) return `${board.label} (${shortName(board.model)}) is not compatible with ${controller.label} (${shortName(product.name)}). Choose a compatible receiver or sender.`;
  const warning = senderModeWarning({ project, controller, libraries, expanded });
  if (warning) return `${board.label} requires ${modeName(expanded)}.\n\n${warning}`;
  if (expanded) return `${board.label} (${shortName(board.model)}) requires Expanded Mode. Enable Expanded Mode on ${controller.label} before connecting this receiver.`;
}

export function connectionAction(project: Project, nodes: HardwareNode[], connection: Connection, mainsFeeds?: readonly MainsFeed[]): ConnectionAction | undefined {
  const fromData = nodes.find(n => n.id === connection.source)?.data;
  const toData = nodes.find(n => n.id === connection.target)?.data;
  if (!fromData || !toData || connection.source === connection.target) return;
  const sourceHandle = connection.sourceHandle ?? '';
  let targetHandle = connection.targetHandle ?? '';
  if (groundPinTaken(project, connection.source, fromData, sourceHandle)
    || groundPinTaken(project, connection.target, toData, targetHandle)) return;
  const jumper = groundJumper(connection, fromData, toData);
  if (jumper) {
    if (project.groundLinks?.some(link => groundLinkId(link) === groundLinkId(jumper))) return;
    return store => store.updateProject(project.id, { groundLinks: [...(project.groundLinks ?? []), jumper] });
  }
  // Both terminals are drawn as outputs. Normalize either drag direction to distro -> pixel GND.
  if (fromData.pixelGroundPortCount && sourceHandle.startsWith('gnd:') && toData.kind === 'distro') {
    return connectionAction(project, nodes, {
      source: connection.target, target: connection.source, sourceHandle: targetHandle, targetHandle: sourceHandle,
    }, mainsFeeds);
  }
  if (fromData.kind === 'distro' && (toData.kind === 'controller' || toData.kind === 'receiver') && targetHandle.startsWith('gnd:')) {
    const port = groundPin(targetHandle);
    if (!port || !groundSocket(toData, targetHandle) || !pixelGroundBoard(project, toData)) return;
    const pin = sourceHandle === 'gnd' ? 0 : Number(/^gnd:([1-9]\d*)$/.exec(sourceHandle)?.[1]);
    if (!Number.isInteger(pin) || pin > (fromData.injectionOutputLimit ?? 0)) return;
    if (fromData.barPolarity === 'negative') {
      const board = project.distros.find(d => d.id === fromData.key);
      if (!board || !pin || board.busBar?.returns?.[pin]) return;
      const key = pixelGroundKey(toData.kind, toData.key, port);
      return (store: AppState) => store.updateProject(project.id, returnPatch(project, key, undefined, { id: board.id, pin }));
    }
    if (fromData.barPolarity || !fromData.dcGroundNode) return;
    return editDistroGround(project, toData, port, { distroId: fromData.key, output: pin || undefined });
  }
  if (toData.barPolarity === 'negative' || fromData.barPolarity === 'negative') {
    // Loose GND sockets can both be sources. Normalize reverse drags.
    if (toData.barPolarity === 'negative' && targetHandle.startsWith('gnd:') && sourceHandle === 'gnd'
      && !fromData.barPolarity) {
      return connectionAction(project, nodes, {
        source: connection.target, target: connection.source, sourceHandle: targetHandle, targetHandle: sourceHandle,
      }, mainsFeeds);
    }
    const board = project.distros.find(d => d.id === (toData.barPolarity === 'negative' ? toData.key : fromData.key));
    if (!board) return;
    const bar = barSettings(board);
    if (toData.barPolarity === 'negative') {
      if (!fromData.dcGroundNode || fromData.kind === 'stepDown' || sourceHandle !== 'gnd' || targetHandle !== 'gnd'
        || toData.barInputs?.includes(returnKey(connection.source))
        || barSource(board) === connection.source || Object.values(bar.returns ?? {}).some(key => !isPixelGround(key))) return;
      return (store: AppState) => store.updateProjectDistro(project.id, board.id, {
        busBar: { ...bar, ...barSourceFields(connection.source) },
      });
    }
    const pin = Number(/^gnd:(\d+)$/.exec(sourceHandle)?.[1]);
    const key = barReturnKey(toData, targetHandle);
    if (!pin || pin >= bar.terminals || bar.returns?.[pin] || !key || !fromData.barInputs?.includes(key)
      || project.distros.some(d => Object.values(d.busBar?.returns ?? {}).includes(key))) return;
    return (store: AppState) => store.updateProject(project.id, returnPatch(project, key, undefined, { id: board.id, pin }));
  }
  if ((fromData.barPolarity && !sourceHandle.startsWith('power:')) || (toData.barPolarity && (targetHandle !== 'power' || !sourceHandle.startsWith('power:')))) return;
  if (fromData.barPolarity && Number(sourceHandle.split(':')[1]) > (fromData.injectionOutputLimit ?? 0)) return;
  const mainsInput = fromData.kind === 'mains' && toData.mainsKey && targetHandle === 'ac';
  if ((fromData.lighting || toData.lighting) && !mainsInput) {
    const modules = project.lightingModules ?? [];
    const signal = /^(dmx|artnet|pwm):(\d+)$/.exec(sourceHandle);
    if (signal?.[1] === 'artnet' && fromData.lighting) {
      const input = { source: fromData.key, output: Number(signal[2]) };
      // A physical Ethernet jack is shared by controller and lighting destinations.
      if (project.controllers.some(c => c.ethernetInput?.source === input.source && c.ethernetInput.output === input.output)) return;
      if (toData.kind === 'controller' && toData.ethernetEnabled && targetHandle === 'artnet:in:1') {
        if (!ethernetSource(modules, input) || modules.some(m => m.inputs.some(i =>
          i.signal === 'artnet' && i.source === input.source && i.output === input.output))) return;
        return (store: AppState) => store.updateProjectController(project.id, toData.key, { ethernetInput: input });
      }
    }
    if (signal && fromData.lighting && toData.lighting) {
      const input = targetHandle.split(':');
      if (input.length !== 3 || input[0] !== signal[1] || input[1] !== 'in') return;
      const lightingModules = wireLighting(modules, toData.key, {
        source: fromData.key, signal: signal[1] as LightingSignal, output: Number(signal[2]), input: Number(input[2]),
      });
      if (lightingModules) return (store: AppState) => store.updateProject(project.id, { lightingModules });
    }
    if (fromData.kind === 'psu' && toData.lighting?.kind === 'decoder' && targetHandle === 'power'
      && /^power:\d+$/.test(sourceHandle) && fromData.voltage && !fromData.autoStepDownHardware) {
      if (!followsPsuVoltage(toData.lighting) && fromData.voltage !== toData.voltage) return;
      const pin = Number(sourceHandle.split(':')[1]);
      if (!pin || pin > (fromData.outputCount ?? 0) || fromData.usedOutputs?.includes(pin)) return;
      return (store: AppState) => store.updateProject(project.id, {
        lightingModules: modules.map(m => m.id === toData.key && m.kind === 'decoder'
          ? { ...m, psuInstanceId: fromData.key, psuOutput: pin } : m),
      });
    }
    return;
  }
  const port = groundPin(sourceHandle);
  if (port) {
    const run = toData.kind === 'run' ? project.runs.find((candidate) => candidate.id === toData.key) : undefined;
    if (!run || targetHandle !== RUN_GROUND_INPUT || !pixelGroundBoard(project, fromData) || !groundSocket(fromData, sourceHandle)) return;
    if (run.pixelSignalGround?.port === port && pixelSignalSource(run.pixelSignalGround) === connection.source) return;
    return (store: AppState) => store.updateRun(project.id, toData.key, {
      pixelSignalGround: fromData.kind === 'receiver' ? { receiverId: fromData.key, port } : { controllerId: fromData.key, port },
    });
  }
  if (toData.kind === 'run' && targetHandle === 'gnd') return;
  if (toData.kind === 'run' && targetHandle === RUN_GROUND_INPUT) targetHandle = 'gnd';
  // Loose mode exists for two-way ground sockets, not input-to-input or output-to-output wiring.
  if (sourceHandle !== 'gnd' && !/^(?:ac|power|data|rj45):\d+$/.test(sourceHandle)) return;
  if (targetHandle !== 'gnd' && targetHandle !== 'ac' && targetHandle !== 'power'
    && targetHandle !== 'data' && targetHandle !== 'rj45' && !targetHandle.startsWith('injection:')) return;
  const reverseSignalBond = sourceHandle === 'gnd' && targetHandle === 'gnd' && toData.kind === 'controller' && Boolean(toData.signalGroundEnabled) && Boolean(fromData.dcGroundNode);
  const from = reverseSignalBond ? toData : fromData;
  const to = reverseSignalBond ? fromData : toData;
  const [kind, output] = sourceHandle.split(':');
  const id = project.id;
  // Negative returns and independent ground bonds use GND sources; mains is AC only.
  if (kind === 'gnd') {
    if (!bondTargetKinds.includes(from.kind) || !bondTargetKinds.includes(to.kind)) return;
    const targetNode = nodeId(to.kind, to.key);
    const sourceNode = nodeId(from.kind, from.key);
    if (from.kind === 'controller') {
      // Controller GND is a signal reference bond: must be enabled and only bonds to another GND terminal, never a power feed.
      if (!from.signalGroundEnabled || targetHandle !== 'gnd') return;
      return (store: AppState) => store.updateProjectController(id, from.key, { signalGround: targetNode });
    }
    if (targetHandle === 'gnd' && from.dcGroundNode && to.dcGroundNode) {
      const pair = dcGroundPair(from.dcGroundNode, to.dcGroundNode);
      const pairId = dcGroundPairId(pair);
      if (project.dcGroundBonds?.some(bond => dcGroundPairId(bond) === pairId)) return;
      return (store: AppState) => store.updateProject(id, { dcGroundBonds: [...(project.dcGroundBonds ?? []), pair] });
    }
    if (!returnSourceKinds.includes(from.kind)) return;
    // Load returns land on the exact power/injection input they feed; unpowered nodes and bogus handles are rejected.
    if (targetHandle === 'gnd') return;
    const key = to.returnKeys?.[targetHandle];
    if (!key) return;
    return (store: AppState) => store.updateProject(id, returnPatch(project, key, sourceNode));
  }
  if (kind === 'power' && targetHandle.startsWith('injection:')) {
    if (to.kind !== 'run') return;
    const pin = Number(output);
    if (!Number.isInteger(pin) || pin < 1 || pin > 10000) return;
    const pinLimit = from.injectionOutputLimit ?? from.outputCount ?? 0;
    if (pin > pinLimit) return;
    const run = project.runs.find(candidate => candidate.id === to.key);
    if (!run) return;
    const sourceNode = nodeId(from.kind, from.key);
    const firstFeedEndTap = to.newInjection?.firstFeed && targetHandle !== 'injection:add'
      ? to.injectionTaps?.find((candidate) => candidate.end && targetHandle === `injection:${String(candidate.key)}`)
      : undefined;
    if (to.newInjection?.firstFeed && (targetHandle === 'injection:add' || firstFeedEndTap)) {
      if ((from.kind !== 'psu' && from.kind !== 'distro') || from.injectionSupplyVoltage === undefined || from.injectionSupplyVoltage !== to.voltage) return;
      return stripPowerAction(project, nodes, from, pin, to, true);
    }
    if (from.usedOutputs?.includes(pin)) return;
    if (from.kind !== 'psu' && from.kind !== 'distro' && from.kind !== 'group') return;
    if (to.injectionSource !== sourceNode) return;
    let injectionKey: InjectionPointKey;
    let positionMeters: number | undefined;
    if (targetHandle === 'injection:add') {
      if (!to.newInjection?.key) return;
      injectionKey = to.newInjection.key;
      positionMeters = to.newInjection.positionMeters;
    } else {
      const tap = to.injectionTaps?.find(candidate => targetHandle === `injection:${String(candidate.key)}`);
      if (!tap) return;
      injectionKey = tap.key;
    }
    return (store: AppState) => {
      const injectionOutputs = { ...run.injectionOutputs, [String(injectionKey)]: { source: sourceNode, output: pin } };
      if (positionMeters === undefined) {
        store.updateRun(id, to.key, { injectionOutputs });
      } else {
        const manualInjectionPositionsMeters = [...(run.manualInjectionPositionsMeters ?? [])];
        if (!manualInjectionPositionsMeters.includes(positionMeters)) manualInjectionPositionsMeters.push(positionMeters);
        store.updateRun(id, to.key, { manualInjectionPositionsMeters, injectionOutputs });
      }
    };
  }
  if (kind !== connection.targetHandle) return;
  if (kind === 'power') {
    const voltage = from.voltage ?? from.injectionSupplyVoltage;
    if (voltage && to.supportedVoltages && !to.supportedVoltages.includes(voltage)) return;
    if (to.kind === 'run' && ((voltage && voltage !== to.voltage)
      || (to.voltage && from.supportedVoltages && !from.supportedVoltages.includes(to.voltage)))) return;
  }
  // Generated boards stay locked except for manual DC controller power feeds: wiring a
  // controller onto a free fused output persists as the controller's explicit distro feed.
  if (kind === 'power' && (to.autoStepDownHardware || (from.autoStepDownHardware && from.kind !== 'stepDown'))) return;
  const generatedControllerFeed = kind === 'power' && from.autoGeneratedDistro === true && to.kind === 'controller' && !to.mainsKey;
  if (kind === 'power' && !generatedControllerFeed && (from.autoSplitFrom || to.autoSplitFrom || from.autoGeneratedDistro || to.autoGeneratedDistro || from.splitSupply)) return;
  if (from.kind === 'run' && to.kind === 'run' && (kind === 'power' || kind === 'data')) {
    const key = kind === 'power' ? 'powerFromRunId' : 'dataFromRunId';
    if (output !== '1' || !canLink(project.runs, from.key, to.key, key) || (kind === 'power' && from.voltage !== to.voltage)) return;
    if (kind === 'data') return pixelCableAction(project, nodes, from, 1, to, linkPatch(key, from.key));
    return (store: AppState) => store.updateRun(id, to.key, linkPatch(key, from.key));
  }
  const pin = Number(output);
  if (!Number.isInteger(pin) || pin < 1 || pin > 10000) return;
  // F16v4 pins are sparse hardware port numbers, not dense socket indices: a false here
  // explicitly means the pin is a hole in the active Board Configuration. Ordinary nodes
  // have no sparse metadata and still validate against dense socket counts.
  const sparsePin = kind === 'data' ? from.controllerLocalPorts?.includes(pin)
    : kind === 'rj45' ? from.controllerChainSockets?.some(socket => socket.pin === pin) : undefined;
  // Receiver boards expose independent data (D1…) and power (P1…) output rows.
  const pinLimit = kind === 'power' && from.kind === 'receiver' ? (from.receiverPowerCount ?? 0)
    : kind === 'power' && from.kind === 'controller' ? (from.controllerPowerCount ?? 0)
    : kind === 'power' && from.autoGeneratedDistro ? (from.injectionOutputLimit ?? from.outputCount ?? 0)
    : (from.outputCount ?? 0);
  if (!(sparsePin ?? (pin <= pinLimit))) return;
  // Pin existing automatic feeds too, so adding a branch reports an overload
  // instead of quietly moving the first strip to the converter.
  if (from.kind === 'receiver' && to.kind === 'run' && kind === 'power') {
    const peers = stripFeeds(nodes, connection.source, pin);
    return (store: AppState) => store.bulkUpdateRuns(id, [...peers, to.key], { powerReceiverId: from.key, receiverPowerOutput: pin });
  }
  // Controller fused outputs may deliberately feed several runs (including split DATA pairs).
  if (from.kind === 'controller' && to.kind === 'run' && kind === 'power') {
    return (store: AppState) => store.updateRun(id, to.key, { powerControllerId: from.key, controllerPowerOutput: pin });
  }
  if (from.kind === 'mains' && kind === 'ac' && to.mainsKey) {
    const targetId = nodeId(to.kind, to.key);
    const occupiedBy = from.acOutputTargets?.[pin];
    if (occupiedBy && occupiedBy !== targetId) return;
    return (store: AppState) => store.updateProject(id, setMainSource(project, to.mainsKey!, from.key, mainsFeeds));
  }
  if (from.kind === 'controller' && to.kind === 'run' && kind === 'data') {
    // Transmitter-only senders have no direct pixel outputs; hybrid chain senders permit
    // only their fused local data sockets, never the RJ45 chain sockets.
    if (from.isSender && !(from.chainSender && (from.controllerLocalPorts ? from.controllerLocalPorts.includes(pin) : pin <= (from.localOutputCount ?? 0)))) return;
    return pixelCableAction(project, nodes, from, pin, to, { controllerInstanceId: from.key, controllerPort: pin, dataDirect: true, dataDisconnected: undefined });
  }
  if (from.kind === 'receiver' && to.kind === 'run' && kind === 'data') {
    if (!from.senderId) return;
    const globalPort = from.receiverPorts?.[pin - 1];
    if (!globalPort) return;
    return pixelCableAction(project, nodes, from, pin, to, { controllerInstanceId: from.senderId, controllerPort: globalPort, dataDirect: true, dataDisconnected: undefined });
  }
  if (from.kind === 'controller' && to.kind === 'receiver' && kind === 'rj45') {
    if (!from.isSender || !to.senderId || !to.receiverProductId) return;
    // Hybrid chain senders socket local outputs before the chain ports — subtract the
    // offset so the dragged socket maps back to its chain number.
    const chainPort = from.controllerChainSockets?.find(socket => socket.pin === pin)?.port ?? (from.chainSender ? pin - (from.localOutputCount ?? 0) : pin);
    if (from.chainSender && chainPort < 1) return;
    const controller = project.controllers.find(c => c.id === from.key);
    if (!controller) return;
    const compatible = from.compatibleReceiverIds?.includes(to.receiverProductId);
    // A saved wrong-mode board can recover its own inactive jack, but never take another board's.
    if (!from.chainSender && controller.receivers?.some(board => board.senderPort === pin && (compatible || board.id !== to.key))) return;
    if (to.senderId !== from.key && from.chainSender && !from.hasChainCapacity) return;
    if (!compatible && (!from.normalModeReceiverIds?.includes(to.receiverProductId)
      || incompatibleWiredReceivers(controller, from.normalModeReceiverIds).length)) return;
    const owner = project.controllers.find(c => c.id === to.senderId);
    const receiver = owner?.receivers?.find(board => board.id === to.key);
    if (!owner || !receiver) return;
    // Handles and the phone picker probe this action repeatedly. Only a drop can ask for consent.
    return (store, approveNormalMode) => {
      const clock = owner !== controller ? receiverClockCheck(project, store.libraries, owner, receiver, controller) : undefined;
      const request = clock ?? (!compatible ? { controller, receiver, port: chainPort } : undefined);
      if (request && (!approveNormalMode?.(request) || clock?.issue.kind === 'blocked')) return false;
      store.updateReceiver(id, owner.id, to.key, { senderPort: chainPort }, from.key, request ? 'normal' : undefined);
    };
  }
  // Daisy-chain extension: dragging one receiver's chain pass-through onto another board's
  // RJ45 input cables it downstream on the same chain — the board joins the chain right
  // after the upstream board in physical order.
  if (from.kind === 'receiver' && to.kind === 'receiver' && kind === 'rj45') {
    if (from.key === to.key || !from.chainOut || pin !== 1 || !from.senderId || from.senderId !== to.senderId) return;
    const owner = nodes.find(node => node.id === nodeId('controller', from.senderId!))?.data;
    if (!to.receiverProductId || !owner?.compatibleReceiverIds?.includes(to.receiverProductId)) return;
    return (store: AppState) => store.cableReceiverAfter(id, from.key, to.key);
  }
  if (kind === 'power' && to.kind === 'stepDown') {
    if (from.kind !== 'psu' || !isStepDownInputVoltage(from.voltage) || from.usedOutputs?.includes(pin)) return;
    if (from.voltage === 12 && to.stepDownInput !== 12) return;
    if (to.stepDownInput && from.voltage !== to.stepDownInput) return;
    return (store: AppState) => store.updateProjectStepDown(id, to.key, { psuInstanceId: from.key, psuOutput: pin });
  }
  if (kind === 'power' && from.kind === 'stepDown') {
    if (to.kind === 'receiver' && to.senderId && to.receiverProductId && pin === 1 && from.voltage
      && !from.autoStepDownHardware && receiverPowerSpec(to.receiverProductId)?.voltages.includes(from.voltage)) {
      return (store: AppState) => store.updateReceiver(id, to.senderId!, to.key, { powerStepDownId: from.key });
    }
    if (to.kind !== 'run' || pin !== 1 || !from.voltage || to.voltage !== from.voltage) return;
    return (store: AppState) => store.updateRun(id, to.key, { powerStepDownId: from.key });
  }
  if (kind === 'power' && from.kind === 'group' && ['run', 'controller', 'distro'].includes(to.kind)) {
    if (!from.voltage) return;
    const compatible = to.kind === 'run'
      ? to.voltage === from.voltage
      : !to.mainsKey && to.supportedVoltages?.includes(from.voltage) && (to.kind !== 'distro' || to.voltage === undefined || to.voltage === from.voltage);
    if (!compatible) return;
    const targetNode = nodeId(to.kind, to.key);
    const peers = stripFeeds(nodes, connection.source, pin);
    if (to.kind !== 'run' && peers.length > 1) return;
    if (to.kind === 'run' && from.usedOutputs?.includes(pin) && !peers.length) return;
    const binding = { groupId: from.key, voltage: from.voltage };
    return (store: AppState) => {
      const nextPins: NonNullable<Project['autoSupplyPins']> = {};
      for (const [groupId, pins] of Object.entries(project.autoSupplyPins ?? {})) {
        const groupPins = Object.fromEntries(Object.entries(pins).filter(([target]) => target !== targetNode));
        if (Object.keys(groupPins).length > 0) nextPins[groupId] = groupPins;
      }
      const groupPins = { ...(nextPins[from.key] ?? {}) };
      for (const [target, targetPin] of Object.entries(groupPins)) {
        if (targetPin === pin) delete groupPins[target];
      }
      if (to.kind === 'run') for (const peer of peers) groupPins[nodeId('run', peer)] = pin;
      groupPins[targetNode] = pin;
      nextPins[from.key] = groupPins;
      const heldPins = project.autoOutputPins?.[connection.source];
      const outputs = heldPins && { ...heldPins, [outputKey(targetNode)]: pin };
      if (outputs && to.kind === 'run') for (const peer of peers) outputs[outputKey(nodeId('run', peer))] = pin;
      const manualGroup = from.key.startsWith('manual:') ? from.key.slice(7) : undefined;
      const preferredKey = parsePreferredGroupKey(from.key);
      const perRun = autoPsuScope(project) === 'perRun';
      store.updateProject(id, {
        autoSupplyPins: nextPins,
        ...(outputs ? { autoOutputPins: { ...project.autoOutputPins, [connection.source]: outputs } } : {}),
        runs: project.runs.map((run) => {
          if (to.kind !== 'run' || run.id !== to.key) return run;
          const wasAutomatic = !run.psuInstanceId && !run.distroInstanceId && !run.powerDisconnected && !run.powerFromRunId && !run.powerReceiverId && !run.powerControllerId && !run.powerStepDownId;
          const alreadyInGroup = wasAutomatic && (manualGroup ? run.psuGroupId === manualGroup : !run.psuGroupId);
          // Per-run scope: wiring onto a preferred-model group adopts its model, wiring onto
          // a plain voltage group clears the preference; manual groups retain existing choices.
          // Global scope: per-run choices are inactive but must survive the drag untouched.
          const preferredPsuId = !perRun ? run.preferredPsuId
            : preferredKey ? preferredKey.modelId
            : manualGroup && alreadyInGroup ? run.preferredPsuId
            : undefined;
          return {
            ...run,
            psuInstanceId: undefined,
            psuOutput: undefined,
            distroInstanceId: undefined,
            distroOutput: undefined,
            powerReceiverId: undefined,
            receiverPowerOutput: undefined,
            powerControllerId: undefined,
            controllerPowerOutput: undefined,
            powerDisconnected: undefined,
            powerInputAtInjection: undefined,
            powerFromRunId: undefined,
            powerStepDownId: undefined,
            psuGroupId: manualGroup,
            preferredPsuId,
          };
        }),
        controllers: project.controllers.map((controller) => to.kind === 'controller' && controller.id === to.key ? {
          ...controller,
          powerPsuInstanceId: undefined,
          powerDistroInstanceId: undefined,
          distroOutput: undefined,
          psuOutput: undefined,
          powerDisconnected: undefined,
          autoSupply: binding,
        } : controller),
        distros: project.distros.map((distro) => to.kind === 'distro' && distro.id === to.key ? {
          ...distro,
          psuInstanceId: undefined,
          psuProductId: undefined,
          psuOutput: undefined,
          autoSupply: binding,
        } : distro),
      });
    };
  }
  if (kind !== 'power' || (from.kind !== 'psu' && from.kind !== 'distro')) return;
  if (to.kind === 'run') return stripPowerAction(project, nodes, from, pin, to);
  if (from.usedOutputs?.includes(pin)) return;
  const psuInstanceId = from.kind === 'psu' ? from.key : undefined;
  const distroInstanceId = from.kind === 'distro' ? from.key : undefined;
  const distroOutput = distroInstanceId ? pin : undefined;
  const psuOutput = psuInstanceId ? pin : undefined;
  if (to.kind === 'receiver' && to.senderId) {
    if (!to.receiverPowerCount) return;
    return (store: AppState) => store.updateReceiver(id, to.senderId!, to.key, { powerPsuInstanceId: psuInstanceId, powerDistroInstanceId: distroInstanceId, distroOutput, psuOutput });
  }
  if (to.kind === 'controller' && !to.mainsKey) {
    if (from.autoGeneratedDistro && (from.voltage === undefined || !to.supportedVoltages?.includes(from.voltage))) return;
    return (store: AppState) => store.updateProjectController(id, to.key, {
      powerPsuInstanceId: psuInstanceId, powerDistroInstanceId: distroInstanceId, distroOutput, psuOutput,
    });
  }
  if (to.kind === 'distro' && psuInstanceId) return (store: AppState) => store.updateProjectDistro(id, to.key, { psuInstanceId, psuOutput, psuProductId: undefined });
}

export function canDisconnectCable(target: HardwareNode['data'], cable: Cable): boolean {
  if (target.kind === 'receiver' && cable.pairedStepDown && !target.manualReceiverFeed) return false;
  if (target.autoStepDownHardware && cable.kind === 'power') return false;
  return !(cable.kind === 'negative' && cable.pairedStepDown) && !cable.dcGroundBond?.automatic && !(target.autoSplitFrom && cable.kind === 'power') && !(target.autoGeneratedDistro && cable.kind === 'power');
}

export function disconnectCable(store: AppState, project: Project, target: HardwareNode['data'], cable: Cable, mainsFeeds?: readonly MainsFeed[]) {
  if (!canDisconnectCable(target, cable)) return;
  const { key } = target;
  const id = project.id;
  if (cable.groundLink) {
    store.updateProject(id, withoutGroundLink(project, cable.groundLink));
    return;
  }
  if (cable.barReturn) {
    const barId = cable.barReturn.id;
    const board = project.distros.find(d => d.id === barId);
    if (!board) return;
    const bar = barSettings(board);
    const returns = { ...bar.returns };
    delete returns[cable.barReturn.pin];
    store.updateProjectDistro(id, barId, { busBar: cable.barReturn.pin ? { ...bar, returns }
      : { ...bar, ...barSourceFields(), returns: groundOnlyReturns(bar) } });
    return;
  }
  if (cable.controllerGroundPort) {
    editDistroGround(project, target, cable.controllerGroundPort)?.(store);
    return;
  }
  if (target.kind === 'controller' && cable.kind === 'artnet') {
    store.updateProjectController(id, key, { ethernetInput: undefined });
    return;
  }
  if (target.lighting && (cable.signalInput || cable.kind === 'power')) {
    store.updateProject(id, { lightingModules: project.lightingModules?.map(module => {
      if (module.id !== key) return module;
      if (module.kind === 'decoder' && cable.kind === 'power') return { ...module, psuInstanceId: undefined, psuOutput: undefined };
      return { ...module, inputs: module.inputs.filter(i => i.signal !== cable.kind || i.input !== cable.signalInput) };
    }) });
    return;
  }
  // Deleting the main feed clears every return override for that load.
  const clearReturns = () => {
    if (!project.dcReturns) return;
    const targetNode = nodeId(target.kind, key);
    const dcReturns = { ...project.dcReturns };
    let changed = false;
    for (const k of Object.keys(dcReturns)) {
      try {
        const [t] = JSON.parse(k) as [string];
        if (t === targetNode) { delete dcReturns[k]; changed = true; }
      } catch { /* ignore malformed keys */ }
    }
    if (changed) store.updateProject(id, { dcReturns });
  };
  if (cable.kind === 'negative') {
    if (cable.pixelSignalGround) {
      if (target.kind === 'run') store.updateRun(id, key, { pixelSignalGround: undefined });
    } else if (cable.dcGroundBond) {
      const pairId = dcGroundPairId(cable.dcGroundBond.terminals);
      const bonds = project.dcGroundBonds?.filter(pair => dcGroundPairId(pair) !== pairId);
      store.updateProject(id, { dcGroundBonds: bonds?.length ? bonds : undefined });
    } else if (cable.groundControllerId) {
      store.updateProjectController(id, cable.groundControllerId, { signalGround: null });
    } else if (cable.returnKey) {
      store.updateProject(id, { dcReturns: { ...project.dcReturns, [cable.returnKey]: null } });
    }
    return;
  }
  if (cable.kind === 'ac' && target.mainsKey) {
    store.updateProject(id, setMainSource(project, target.mainsKey, 'off', mainsFeeds));
  } else if (cable.kind === 'rj45') {
    if (target.kind === 'receiver' && target.senderId) {
      store.updateReceiver(id, target.senderId, key, { senderPort: undefined });
    }
  } else if (cable.kind === 'data') {
    const run = project.runs.find(r => r.id === key);
    store.updateRun(id, key, run?.dataFromRunId
      ? { dataFromRunId: undefined, dataDisconnected: true }
      : { controllerInstanceId: undefined, controllerPort: undefined, dataDisconnected: true });
  } else if (cable.injectionKey !== undefined) {
    const run = project.runs.find(r => r.id === key);
    if (!run) return;
    const remaining = run.manualInjectionPositionsMeters?.filter(meters => meters !== cable.injectionPositionMeters);
    store.updateRun(id, key, {
      manualInjectionPositionsMeters: remaining?.length ? remaining : undefined,
      omittedInjectionPixels: typeof cable.injectionKey === 'number' ? [...new Set([...(run.omittedInjectionPixels ?? []), cable.injectionKey])] : run.omittedInjectionPixels,
    });
  } else if (target.kind === 'stepDown' && cable.kind === 'power') {
    store.updateProjectStepDown(id, key, { psuInstanceId: undefined, psuOutput: undefined });
  } else if (target.kind === 'receiver' && cable.kind === 'power') {
    if (target.senderId) store.updateReceiver(id, target.senderId, key, { powerPsuInstanceId: undefined, powerDistroInstanceId: undefined, distroOutput: undefined, psuOutput: undefined });
    clearReturns();
  } else if (target.kind === 'run') {
    const run = project.runs.find(r => r.id === key);
    store.updateRun(id, key, run?.powerFromRunId
      ? { powerFromRunId: undefined, powerDisconnected: true }
      : { psuInstanceId: undefined, distroInstanceId: undefined, powerReceiverId: undefined, receiverPowerOutput: undefined, powerControllerId: undefined, controllerPowerOutput: undefined, powerStepDownId: undefined, powerDisconnected: true });
    clearReturns();
  } else if (target.kind === 'controller') {
    store.updateProjectController(id, key, { powerPsuInstanceId: undefined, powerDistroInstanceId: undefined, distroOutput: undefined, psuOutput: undefined, autoSupply: undefined, powerDisconnected: true });
    clearReturns();
  } else if (target.kind === 'distro') {
    store.updateProjectDistro(id, key, { psuInstanceId: undefined, psuProductId: undefined, psuOutput: undefined, autoSupply: undefined });
    clearReturns();
  }
}
