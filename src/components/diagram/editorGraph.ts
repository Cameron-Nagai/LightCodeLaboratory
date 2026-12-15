import { defaultAutoDistro } from '../../engine/autoDistro';
import type { Connection, Edge, Node } from '@xyflow/react';
import type { ProjectPlan } from '../../engine';
import { controllerPortCount } from '../../engine/dataPlan';
import { chainBoardsOn, chainSlotCapacity, chainSlotsUsed, compatibleReceivers, controllerOutputs, isChainSender, localOutputCount, senderPortNumbers } from '../../engine/receivers';
import { falconF16v4ChainPorts, falconF16v4Layout, falconF16v4LocalPorts } from '../../engine/falconF16v4';
import { receiverPowerSpec } from '../../engine/receiverPower';
import { autoPsuModuleLabel, autoPsuScope, parsePreferredGroupKey } from '../../engine/autoPsu';
import { resolveEffectiveLedProduct } from '../../engine/load';
import { setMainSource, type MainsFeed } from '../../engine/mains';
import type { InjectionPointKey } from '../../engine/powerPlan';
import { dcGroundPair, dcGroundPairId, type DcGroundBond } from '../../engine/dcGround';
import { metersToFeet } from '../../engine/units';
import type { AppState } from '../../store/useAppStore';
import type { DcGroundNodeId, DiagramDetail, Libraries, Project, Run, UnitSystem, Voltage } from '../../types/models';
import { canLink, linkPatch, validUpstreamId } from '../../engine/runChains';
import { bondTargetKinds, returnKey, returnSourceKinds } from './dcReturns';

export interface DiagramProps {
  project: Project;
  plan: ProjectPlan;
  libraries: Libraries;
  unitSystem: UnitSystem;
}

export const titles = {
  mains: 'AC mains', psu: 'Power supply', distro: 'Distribution', controller: 'Controller',
  run: 'LED run', group: 'Auto supply', dedicated: 'Dedicated PSU', receiver: 'Receiver',
};
export type Kind = keyof typeof titles;
export type HardwareNode = Node<{
  kind: Kind;
  key: string;
  label: string;
  model: string;
  detail: string;
  caption: string;
  stats: string;
  showPorts: boolean;
  verticalAc?: boolean;
  error?: boolean;
  outputCount?: number;
  usedOutputs?: number[];
  acOutputTargets?: Record<number, string>;
  injectionTaps?: { key: InjectionPointKey; distance: string; connected: boolean }[];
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
  /** Occupied physical power-output pins on a receiver board (independent of data pins). */
  usedPowerOutputs?: number[];
  /** True for long-range sender controllers whose outputs are RJ45 transmitter ports. */
  isSender?: boolean;
  /** True for Falcon-style chain senders; local output sockets render as data outputs before the chain RJ45 sockets. */
  chainSender?: boolean;
  /** Direct local output count preceding the chain sockets on hybrid controllers. */
  localOutputCount?: number;
  /** F16v4 only: active numbered local data ports (sparse across expansion blocks). */
  controllerLocalPorts?: number[];
  /** F16v4 only: active SmartReceiver chain jacks with their rendered socket pin ids. */
  controllerChainSockets?: { port: number; pin: number; label: string }[];
  /** True when the receiver card exposes a chain pass-through output socket. */
  chainOut?: boolean;
  /** True when the chain pass-through output already feeds a downstream board. */
  usedChainOut?: boolean;
  compatibleReceiverIds?: string[];
  /** Number of receiver boards owned by a sender (for cross-sender capacity checks). */
  receiverCount?: number;
  /** True when at least one chain on the sender has free slots for another board. */
  hasChainCapacity?: boolean;
  receiverProductId?: string;
  /** Controller exposes its GND socket as a signal-ground bond source. */
  signalGroundEnabled?: boolean;
  /** Persisted DC-negative terminal id when this power device can be bonded. */
  dcGroundNode?: DcGroundNodeId;
  /** Per-target-handle negative return keys for power feeds ending at this node. */
  returnKeys?: Record<string, string>;
  autoSplitFrom?: string;
  splitSupply?: boolean;
}, 'hardware'>;

export const wireColors = { ac: '#8998b2', power: '#dc2626', data: '#0da99d', negative: '#3d7be0', rj45: '#4385dc' };
export const injectionColor = '#7c3aed';
export type WireKind = keyof typeof wireColors;
export type Cable = {
  kind: WireKind;
  output: number;
  injectionPixel?: number;
  injectionKey?: InjectionPointKey;
  injectionPositionMeters?: number;
  gauge?: number;
  runFeed?: string;
  lengthMeters?: number;
  explicitMeters?: number;
  inheritedMeters?: number;
  lengthLabel?: string;
  returnKey?: string;
  pairedSource?: string;
  groundControllerId?: string;
  dcGroundBond?: DcGroundBond;
  openReturn?: boolean;
};
export type CableEdge = Edge<Cable> & { data: Cable };
export const nodeId = (kind: Kind, key: string) => `${kind}:${key}`;

function createPinAllocator() {
  const pins = new Map<string, number>();
  const reserved = new Set<number>();
  return {
    reserve(target: string, pin?: number) {
      if (pin && !reserved.has(pin)) {
        pins.set(target, pin);
        reserved.add(pin);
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

export function droppedRunSettings(project: Project, libraries: Libraries, sources: DropSources = {}): Partial<Run> {
  if (!project.autoConnectDroppedRuns) return { powerDisconnected: true, dataDisconnected: true };
  const lastRun = project.runs[project.runs.length - 1];
  const fallback = lastRun ? { kind: 'run' as const, id: lastRun.id } : undefined;
  const powerSource = sources.power?.kind === 'psu'
    ? project.psus.some((psu) => psu.id === sources.power?.id) ? sources.power : fallback
    : sources.power?.kind === 'run' && project.runs.some((run) => run.id === sources.power?.id) ? sources.power : fallback;
  const dataSource = sources.data?.kind === 'controller'
    ? project.controllers.some((controller) => controller.id === sources.data?.id) ? sources.data : fallback
    : sources.data?.kind === 'run' && project.runs.some((run) => run.id === sources.data?.id) ? sources.data : fallback;

  const powerSettings = (): Partial<Run> => {
    if (defaultAutoDistro(project) || !powerSource) return {};
    if (powerSource.kind === 'psu') {
      const psu = project.psus.find((candidate) => candidate.id === powerSource.id);
      const product = libraries.powerSupplies.find((candidate) => candidate.id === psu?.psuProductId);
      return product?.voltage === libraries.leds[0]?.voltage ? { psuInstanceId: powerSource.id } : { powerDisconnected: true };
    }
    const run = project.runs.find((candidate) => candidate.id === powerSource.id);
    const led = libraries.leds.find((product) => product.id === run?.ledProductId);
    const canChainPower = run && led && resolveEffectiveLedProduct(run, led).voltage === libraries.leds[0]?.voltage && canLink(project.runs, run.id, '', 'powerFromRunId');
    return canChainPower ? { powerFromRunId: powerSource.id } : { powerDisconnected: true };
  };
  const dataSettings = (): Partial<Run> => {
    if (!dataSource) return {};
    if (dataSource.kind === 'controller') return { controllerInstanceId: dataSource.id };
    return canLink(project.runs, dataSource.id, '', 'dataFromRunId') ? { dataFromRunId: dataSource.id } : { dataDisconnected: true };
  };
  return { ...powerSettings(), ...dataSettings() };
}
export interface ReceiverSocketSlot {
  role: 'data' | 'power';
  n: number;
}

/**
 * Bottom-row socket order for receiver cards: each physical power connector is
 * interleaved with the data outputs it feeds — PWR n then its DATA outputs — matching
 * the contiguous connector blocks documented for each board. Examples: R4D-S pairs
 * PWR1/DATA1…PWR4/DATA4; expanded R2F-S groups PWR1 DATA1+2, PWR2 DATA3+4.
 */
export function receiverSocketSlots(outputs: number, powerCount: number): ReceiverSocketSlot[] {
  const slots: ReceiverSocketSlot[] = [];
  if (powerCount > 0) {
    const stride = Math.max(1, Math.round(outputs / powerCount));
    for (let power = 1; power <= powerCount; power += 1) {
      slots.push({ role: 'power', n: power });
      const first = (power - 1) * stride + 1;
      const last = power === powerCount ? outputs : Math.min(power * stride, outputs);
      for (let output = first; output <= last; output += 1) slots.push({ role: 'data', n: output });
    }
  } else {
    for (let output = 1; output <= outputs; output += 1) slots.push({ role: 'data', n: output });
  }
  return slots;
}

export const cardWidth = (data: HardwareNode['data']) => {
  const sockets = (data.outputCount ?? 0) + (data.receiverPowerCount ?? 0);
  // Receiver bottom rows carry spelled-out DATA n / PWR n labels (~38px each); other
  // cards use compact index numbers.
  const perSocket = data.kind === 'receiver' || data.controllerLocalPorts !== undefined ? 40 : 18;
  return Math.max(244, 24 + sockets * perSocket);
};

export function editorGraph({ project, plan, libraries, unitSystem }: DiagramProps) {
  const { powerPlan: power, dataPlan } = plan;
  const rows: HardwareNode[][] = [[], [], [], []];
  const edges: CableEdge[] = [];
  const feeds = new Map(power.runPowerPlans.map(w => [w.runId, w]));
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
    const data = { ...rest, model: line(model, false), detail: line(detail, false), caption: line(model), stats: line(detail), showPorts: visible('ports') };
    rows[row].push({ id, data, type: 'hardware', position: { x: 0, y: 0 } });
    return id;
  }
  function link(source: string, target: string, type: WireKind, port?: number, injectionPixel?: number, injectionKey?: InjectionPointKey, rj45Label?: string) {
    const color = injectionKey !== undefined ? injectionColor : wireColors[type];
    const outputKey = source.startsWith('run:') || source.startsWith('receiver:') ? `${source}:${type}` : source;
    const used = outputs.get(outputKey) ?? [];
    const output = port ?? used.length + 1;
    used.push(output);
    outputs.set(outputKey, used);
    const runFeed = type === 'power' && target.startsWith('run:') ? target.slice(4) : undefined;
    const id = JSON.stringify([source, target, type, injectionKey ?? null]);
    const gauge = runFeed ? feeds.get(runFeed)?.recommendedWire.awg : project.cableGauges?.[id];
    const run = target.startsWith('run:') ? runs.get(target.slice(4)) : undefined;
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
      data: { kind: type, output, injectionPixel, injectionKey, injectionPositionMeters, gauge, runFeed, lengthMeters, explicitMeters, inheritedMeters,
        lengthLabel: visible('length') && lengthMeters !== undefined ? length(lengthMeters) : undefined },
      sourceHandle: `${type}:${output}`,
      targetHandle: type === 'power' && injectionKey !== undefined ? `injection:${injectionKey}` : type,
      style: { stroke: color, strokeWidth: 2.5, strokeDasharray: injectionKey !== undefined ? '4 3' : type === 'data' ? '6 4' : undefined },
      label: type === 'rj45' ? (rj45Label ?? `RJ45 ${output}`) : visible('gauge') ? `${gauge ?? '—'} AWG` : undefined, interactionWidth: 14,
    });
  }

  const voltageByRun = new Map(plan.runLoads.map(load => [load.runId, load.voltage]));
  const powerUpstream = (run: Run | undefined) => {
    if (!run) return undefined;
    const upstreamId = validUpstreamId(project.runs, run, 'powerFromRunId');
    return upstreamId && voltageByRun.get(upstreamId) === voltageByRun.get(run.id) ? upstreamId : undefined;
  };
  const dataUpstream = (run: Run | undefined) => run ? validUpstreamId(project.runs, run, 'dataFromRunId') : undefined;
  const runPrimaryInputs = new Set<string>();
  const runDataInputs = new Set<string>();
  for (const run of project.runs) {
    const powerSource = powerUpstream(run);
    if (powerSource) {
      runPrimaryInputs.add(run.id);
      link(nodeId('run', powerSource), nodeId('run', run.id), 'power', 1);
    }
    const dataSource = dataUpstream(run);
    if (dataSource) {
      runDataInputs.add(run.id);
      link(nodeId('run', dataSource), nodeId('run', run.id), 'data', 1);
    }
  }
  function direct(source: string, key: string, pinFor?: (target?: string) => number) {
    if (!runPrimaryInputs.has(key)) link(source, nodeId('run', key), 'power', pinFor?.(nodeId('run', key)));
    const injection = feeds.get(key)?.injection;
    injection?.pointKeys.forEach((pointKey, index) => link(source, nodeId('run', key), 'power', pinFor?.(), injection.pixelPositions[index], pointKey));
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
      model: { model: p.product?.modelNumber ?? 'Missing product', voltage: p.product && `${p.product.voltage} V` },
      detail: { watts: `${p.totalWatts.toFixed(1)} / ${p.product?.wattage ?? '?'} W`, load: `${Math.round(p.loadPercent)}%` },
      outputCount: p.psu.outputCount,
      error: !p.product || p.overloaded || p.voltageMismatch || p.mixedVoltage,
    });
    ac(id, `instance:${p.psu.id}`);
    const allocator = createPinAllocator();
    p.directRunIds.forEach(key => {
      if (!runPrimaryInputs.has(key)) allocator.reserve(nodeId('run', key), runs.get(key)?.psuOutput);
    });
    p.fedDistroIds.forEach(key => allocator.reserve(nodeId('distro', key), project.distros.find(distro => distro.id === key)?.psuOutput));
    p.poweredControllerIds.forEach(key => allocator.reserve(nodeId('controller', key), project.controllers.find(controller => controller.id === key)?.psuOutput));
    p.fedReceiverIds?.forEach(key => {
      const board = project.controllers.flatMap(c => c.receivers ?? []).find(b => b.id === key);
      allocator.reserve(nodeId('receiver', key), board?.psuOutput);
    });
    const pinFor = allocator.pinFor;
    p.directRunIds.forEach(key => direct(id, key, pinFor));
    p.fedDistroIds.forEach(key => {
      const target = nodeId('distro', key);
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
      detail: { watts: `${group.groupWatts.toFixed(1)} / ${group.powerSupply?.wattage ?? '?'} W`, capacity: `${group.runIds.length} runs · ${group.poweredControllerIds.length} controllers · ${group.fedDistroIds.length} boards` },
      error: group.overloaded || !group.powerSupply,
      voltage: group.voltage,
      splitSupply: Boolean(group.module),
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
    group.runIds.forEach(key => direct(id, key, allocator.pinFor));
    group.fedDistroIds.forEach(key => {
      const target = nodeId('distro', key);
      link(id, target, 'power', allocator.pinFor(target));
    });
    group.poweredControllerIds.forEach(key => {
      const target = nodeId('controller', key);
      link(id, target, 'power', allocator.pinFor(target));
    });
  }
  for (const d of power.distroPlans) {
    const autoFeed = d.autoPsu;
    const id = add(1, {
      kind: 'distro', key: d.distro.id, label: d.distro.label, model: { model: d.product?.name ?? 'Missing board' },
      outputCount: Math.max(d.product?.outputCount ?? 0, d.outputCountRequired),
      voltage: d.voltage,
      supportedVoltages: d.mixedVoltage ? [] : d.product?.supportedVoltages,
      detail: { amps: `${d.totalAmps.toFixed(1)} A`, capacity: `${d.outputCountRequired}/${d.product?.outputCount ?? '?'} outputs` },
      autoSplitFrom: d.autoSplitFrom,
      error: d.inputOverloaded || d.outputOverloaded || d.outputCountExceeded || d.psuOverloaded || d.mixedVoltage || d.unsupportedVoltage || d.psuVoltageMismatch
        || plan.validationIssues.some((issue) => issue.distroId === d.distro.id && issue.code === 'multiple-distro-power-sources')
        || (!d.powerSupply && !autoFeed?.powerSupply && d.outputCountRequired > 0),
    });
    if (d.distro.psuProductId && !d.distro.psuInstanceId) {
      const supply = add(0, {
        kind: 'dedicated', key: d.distro.id, mainsKey: `distro:${d.distro.id}`, label: d.powerSupply?.modelNumber ?? 'Missing PSU',
        model: { model: d.distro.label }, detail: { watts: `${d.totalWatts.toFixed(1)} W` }, error: d.psuOverloaded,
      });
      ac(supply, `distro:${d.distro.id}`);
      link(supply, id, 'power');
    }
    for (const a of [...d.outputAssignments].sort((a, b) => a.feedIndex - b.feedIndex)) {
      if (a.runId && !(a.kind === 'primary' && runPrimaryInputs.has(a.runId))) link(id, nodeId('run', a.runId), 'power', a.output, a.pixelPosition, a.injectionKey);
      if (a.controllerId) link(id, nodeId('controller', a.controllerId), 'power', a.output);
      if (a.receiverId) link(id, nodeId('receiver', a.receiverId), 'power', a.output);
    }
  }
  const outputsByController = new Map(project.controllers.map(c => [c.id, controllerOutputs(c, libraries)]));
  const receiverNodes = new Map<string, string>();
  // Receiver-fed runs wire their primary power from the board's physical power output.
  const receiverFedRuns = new Map<string, Run[]>();
  for (const run of project.runs) {
    if (!run.powerReceiverId || runPrimaryInputs.has(run.id)) continue;
    const list = receiverFedRuns.get(run.powerReceiverId) ?? [];
    list.push(run);
    receiverFedRuns.set(run.powerReceiverId, list);
  }
  for (const c of project.controllers) {
    const product = libraries.controllers.find(item => item.id === c.controllerLibraryId);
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
      signalGroundEnabled: c.signalGround !== undefined || undefined,
      outputCount: sender ? (chainedSender ? localOutputs + chainPorts : product?.longRange?.maxReceivers) : controllerPortCount(product, c),
      supportedVoltages: product?.outputVoltages,
      isSender: sender || undefined,
      chainSender: chainedSender || undefined,
      localOutputCount: chainedSender ? localOutputs : undefined,
      controllerLocalPorts: f16Locals,
      controllerChainSockets: f16Sockets,
      receiverCount: sender ? (c.receivers ?? []).length : undefined,
      hasChainCapacity: chainedSender && product ? senderPortNumbers(product, c)
        .some(port => chainSlotCapacity(product) - chainSlotsUsed(c, port, libraries) >= 1) : undefined,
      compatibleReceiverIds: sender && product ? compatibleReceivers(product, c, libraries).map(receiver => receiver.id) : undefined,
      detail: { protocol: c.protocol, capacity: sender
        ? chainedSender
          ? `${new Set((c.receivers ?? []).filter(board => board.senderPort !== undefined).map(board => board.senderPort)).size}/${chainPorts} chains${localOutputs ? ` · ${localOutputs} local` : ''}`
          : `${(c.receivers ?? []).filter(board => board.senderPort !== undefined).length}/${product?.longRange?.maxReceivers ?? '?'} RJ45${c.expandedMode && product?.supportsExpandedMode ? ' (expanded)' : ''}`
        : `${usage.length}/${controllerPortCount(product, c) || '?'} ports${c.expandedMode && product?.supportsExpandedMode ? ' (expanded)' : ''}` },
      error: !product || usage.some(p => p.overloaded) || (sender && localOutputs === 0 && !(c.receivers ?? []).some(board => board.senderPort !== undefined)),
    });
    if (sender && product?.longRange) {
      const outputs = outputsByController.get(c.id) ?? [];
      const boards = chainedSender
        ? [...(c.receivers ?? [])].sort((a, b) => (a.senderPort ?? 0) - (b.senderPort ?? 0))
        : [...(c.receivers ?? [])].sort((a, b) => (a.senderPort ?? 0) - (b.senderPort ?? 0));
      for (const board of boards) {
        const receiverProduct = libraries.receivers.find(item => item.id === board.receiverProductId);
        const boardOutputs = outputs.filter(output => output.receiver?.id === board.id);
        const powerSpec = receiverPowerSpec(board.receiverProductId);
        const fedRuns = receiverFedRuns.get(board.id) ?? [];
        const receiverNodeId = add(2, {
          kind: 'receiver', key: board.id, label: board.label, model: { model: receiverProduct?.name ?? 'Missing receiver' },
          outputCount: boardOutputs.length,
          senderId: c.id,
          receiverPorts: boardOutputs.map(output => output.port),
          receiverProductId: board.receiverProductId,
          receiverPowerCount: powerSpec?.outputs,
          chainOut: chainedSender || undefined,
          detail: { ports: board.senderPort ? chainedSender ? (f16Sockets?.find(socket => socket.port === board.senderPort)?.label ?? `Chain ${board.senderPort}`) : `RJ45 ${board.senderPort}` : 'Disconnected', capacity: boardOutputs.length ? `${boardOutputs.length} out · ${boardOutputs[0].maxPixelsPerPort} px` : 'No active outputs' },
          error: !boardOutputs.length || (() => {
            const dc = power.receiverPlans.find((receiverPlan) => receiverPlan.receiver.id === board.id);
            return Boolean(dc && (
              !dc.powered
              || dc.outputOverloaded
              || dc.overloaded
              || dc.mixedVoltage
              || (dc.inputVoltage && (
                (dc.voltage && dc.voltage !== dc.inputVoltage)
                || !dc.spec.voltages.includes(dc.inputVoltage)
              ))
            ));
          })(),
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
              else link(id, receiverNodeId, 'rj45', socketPin, undefined, undefined, jackLabel);
            } else {
              link(id, receiverNodeId, 'rj45', socketPin, undefined, undefined, jackLabel);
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
    for (const port of usage) {
      const output = (outputsByController.get(c.id) ?? []).find(candidate => candidate.port === port.port);
      const sourceNode = output?.receiver ? receiverNodes.get(output.receiver.id) : undefined;
      port.runIds.forEach((key, i) => {
        if (runDataInputs.has(key)) return;
        const startNode = i ? nodeId('run', port.runIds[i - 1]) : sourceNode ?? id;
        const startOutput = i ? 1 : output?.receiver ? output.output : port.port;
        if (!i && output?.receiver && !sourceNode) return;
        link(startNode, nodeId('run', key), 'data', startOutput);
      });
    }
  }
  const wiredInjectionHandles = new Set(edges.flatMap((edge) => edge.data.kind === 'power' && edge.data.injectionKey !== undefined ? [`${edge.target}:${edge.targetHandle}`] : []));
  for (const run of project.runs) {
    const load = plan.runLoads.find(l => l.runId === run.id);
    const wire = power.runPowerPlans.find(p => p.runId === run.id);
    const led = libraries.leds.find(l => l.id === run.ledProductId);
    add(3, {
      kind: 'run', key: run.id, label: run.name, model: load ? {
        pixelType: led?.chip, voltage: `${load.voltage} V`, pixels: `${load.pixels} px`, stripLength: length(load.lengthMeters),
      } : { model: 'Missing LED' },
      injectionTaps: wire?.injection.pointKeys.map((key, index) => ({
        key,
        distance: length(wire.injection.positionsMeters[index]),
        connected: wiredInjectionHandles.has(`${nodeId('run', run.id)}:injection:${key}`),
      })),
      powerDisconnected: run.powerDisconnected,
      outputCount: 1, voltage: load?.voltage,
      detail: wire ? { watts: `${wire.watts.toFixed(1)} W`, gauge: `${wire.recommendedWire.awg} AWG`, fuse: `${wire.fuse.recommendedAmps} A fuse` } : { model: 'Check settings' },
      error: plan.validationIssues.some(issue => issue.runId === run.id && issue.severity === 'error'),
    });
  }
  // Fan out from a separate mains tier rather than drawing through adjacent supplies.
  if (power.mains.circuits.length > 1 || rows[0].length > 2) {
    rows[0].forEach(n => { n.data.verticalAc = true; });
    rows.unshift(rows[0].splice(0, power.mains.circuits.length));
  }
  const nodes = rows.flat();
  const bondable = new Set<string>(plan.commonGround.dcGroundNodes);
  for (const node of nodes) {
    if (bondable.has(node.id)) node.data.dcGroundNode = node.id as DcGroundNodeId;
    const data = node.data;
    const outputRole = data.kind === 'mains' ? 'ac' : data.kind === 'controller' || data.kind === 'receiver' ? 'data' : 'power';
    data.usedOutputs = outputs.get(data.kind === 'run' || data.kind === 'receiver' ? `${node.id}:${outputRole}` : node.id) ?? [];
    if (data.kind === 'receiver') data.usedPowerOutputs = outputs.get(`${node.id}:power`) ?? [];
    if (data.kind === 'receiver') data.usedChainOut = (outputs.get(`${node.id}:rj45`) ?? []).length > 0;
    if (data.kind === 'psu') data.outputCount = Math.max(data.outputCount ?? data.usedOutputs.length + 1, ...data.usedOutputs);
    if (data.kind === 'mains') {
      data.acOutputTargets = Object.fromEntries(acOutputTargets.get(node.id) ?? []);
      data.outputCount = data.verticalAc ? data.usedOutputs.length + 1 : 1;
    }
    if (data.kind === 'group') data.outputCount = Math.min(10000, Math.max(0, ...data.usedOutputs) + 1);
    if (data.kind !== 'run' && data.kind !== 'group') data.outputCount ??= data.usedOutputs.length;
  }
  const saved = project.diagramPositions ?? {};
  const placed = nodes.flatMap(n => saved[n.id] ? [{ ...saved[n.id], width: cardWidth(n.data) }] : []);
  const layoutRows = rows.filter(row => row.length > 0);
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
  const validReturnSource = (source: string, target: string) => {
    const node = byId.get(source);
    return Boolean(node && source !== target && returnSourceKinds.includes(node.data.kind));
  };
  const positive = edges.filter(edge => edge.data.kind === 'power');
  const negatives: CableEdge[] = [];
  for (const edge of positive) {
    const key = returnKey(edge.target, edge.data.injectionKey);
    const load = byId.get(edge.target);
    if (load && edge.targetHandle) (load.data.returnKeys ??= {})[edge.targetHandle] = key;
    const override = project.dcReturns?.[key];
    const source = override === undefined ? edge.source : override ?? '';
    if (override === null || !source || !nodeIds.has(source) || (override !== undefined && !validReturnSource(source, edge.target))) {
      // Open or dangling return: no line, but flag the positive feed so it can be marked.
      edge.data.openReturn = true;
      edge.data.returnKey = key;
      edge.data.pairedSource = edge.source;
      continue;
    }
    edge.data.returnKey = key;
    edge.data.pairedSource = edge.source;
    negatives.push({
      id: JSON.stringify([source, edge.target, 'negative', edge.data.injectionKey ?? null]),
      source, target: edge.target, type: 'cable',
      sourceHandle: override === undefined ? edge.sourceHandle : 'gnd',
      targetHandle: edge.targetHandle,
      data: { kind: 'negative', output: edge.data.output, injectionPixel: edge.data.injectionPixel, injectionKey: edge.data.injectionKey, injectionPositionMeters: edge.data.injectionPositionMeters, returnKey: key, pairedSource: edge.source, runFeed: edge.data.runFeed },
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
      sourceHandle: 'gnd', targetHandle: 'gnd',
      data: { kind: 'negative', output: 0, groundControllerId: c.id },
      style: { stroke: wireColors.negative, strokeWidth: 1.75, strokeDasharray: '3 3' },
      interactionWidth: 8,
    });
  }
  edges.push(...negatives);
  for (const bond of plan.commonGround.bonds) {
    const [source, target] = bond.terminals;
    if (!nodeIds.has(source) || !nodeIds.has(target)) continue;
    edges.push({
      id: `dc-ground:${dcGroundPairId(bond.terminals)}`,
      source, target, type: 'cable', sourceHandle: 'gnd', targetHandle: 'gnd',
      data: { kind: 'negative', output: 0, dcGroundBond: bond },
      ariaLabel: bond.automatic ? 'Automatic DC ground bridge' : 'Manual DC ground bond',
      style: { stroke: wireColors.negative, strokeWidth: 2.6, strokeDasharray: bond.automatic ? '6 3' : undefined },
      interactionWidth: 16,
    });
  }
  return { nodes, edges };
}

export function connectionAction(project: Project, nodes: HardwareNode[], connection: Connection, mainsFeeds?: readonly MainsFeed[]) {
  const fromData = nodes.find(n => n.id === connection.source)?.data;
  const toData = nodes.find(n => n.id === connection.target)?.data;
  if (!fromData || !toData || connection.source === connection.target) return;
  const sourceHandle = connection.sourceHandle ?? '';
  const targetHandle = connection.targetHandle ?? '';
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
    return (store: AppState) => store.updateProject(id, { dcReturns: { ...project.dcReturns, [key]: sourceNode } });
  }
  if (kind !== connection.targetHandle) return;
  if (kind === 'power' && (from.autoSplitFrom || to.autoSplitFrom || from.splitSupply)) return;
  if (from.kind === 'run' && to.kind === 'run' && (kind === 'power' || kind === 'data')) {
    const key = kind === 'power' ? 'powerFromRunId' : 'dataFromRunId';
    if (!canLink(project.runs, from.key, to.key, key) || (kind === 'power' && from.voltage !== to.voltage)) return;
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
  const pinLimit = from.kind === 'receiver' && kind === 'power' ? (from.receiverPowerCount ?? 0) : (from.outputCount ?? 0);
  if (!(sparsePin ?? (pin <= pinLimit))) return;
  // Receiver power outputs may feed several runs (expanded connectors share power); no occupancy limit.
  if (from.kind === 'receiver' && to.kind === 'run' && kind === 'power') {
    return (store: AppState) => store.updateRun(id, to.key, { powerReceiverId: from.key, receiverPowerOutput: pin });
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
    return (store: AppState) => store.updateRun(id, to.key, { controllerInstanceId: from.key, controllerPort: pin, dataDisconnected: undefined });
  }
  if (from.kind === 'receiver' && to.kind === 'run' && kind === 'data') {
    if (!from.senderId) return;
    const globalPort = from.receiverPorts?.[pin - 1];
    if (!globalPort) return;
    if (from.usedOutputs?.includes(pin)) return;
    return (store: AppState) => store.updateRun(id, to.key, { controllerInstanceId: from.senderId, controllerPort: globalPort, dataDisconnected: undefined });
  }
  if (from.kind === 'controller' && to.kind === 'receiver' && kind === 'rj45') {
    if (!from.isSender || !to.senderId) return;
    // Hybrid chain senders socket local outputs before the chain ports — subtract the
    // offset so the dragged socket maps back to its chain number.
    const chainPort = from.controllerChainSockets?.find(socket => socket.pin === pin)?.port ?? (from.chainSender ? pin - (from.localOutputCount ?? 0) : pin);
    if (from.chainSender && chainPort < 1) return;
    if (!from.chainSender && from.usedOutputs?.includes(pin)) return;
    if (!to.receiverProductId || !from.compatibleReceiverIds?.includes(to.receiverProductId)) return;
    // Moving to a different sender requires a free board slot on it.
    if (to.senderId !== from.key && !from.chainSender && (from.receiverCount ?? 0) >= (from.outputCount ?? 0)) return;
    if (to.senderId !== from.key && from.chainSender && !from.hasChainCapacity) return;
    return (store: AppState) => store.updateReceiver(id, to.senderId!, to.key, { senderPort: chainPort }, from.key);
  }
  // Daisy-chain extension: dragging one receiver's chain pass-through onto another board's
  // RJ45 input cables it downstream on the same chain — the board joins the chain right
  // after the upstream board in physical order.
  if (from.kind === 'receiver' && to.kind === 'receiver' && kind === 'rj45') {
    if (from.key === to.key) return;
    return (store: AppState) => store.cableReceiverAfter(id, from.key, to.key);
  }
  if (kind === 'power' && from.kind === 'group' && ['run', 'controller', 'distro'].includes(to.kind)) {
    if (!from.voltage) return;
    const compatible = to.kind === 'run'
      ? to.voltage === from.voltage
      : to.supportedVoltages?.includes(from.voltage) && (to.kind !== 'distro' || to.voltage === undefined || to.voltage === from.voltage);
    if (!compatible) return;
    const targetNode = nodeId(to.kind, to.key);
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
      groupPins[targetNode] = pin;
      nextPins[from.key] = groupPins;
      const manualGroup = from.key.startsWith('manual:') ? from.key.slice(7) : undefined;
      const preferredKey = parsePreferredGroupKey(from.key);
      const perRun = autoPsuScope(project) === 'perRun';
      store.updateProject(id, {
        autoSupplyPins: nextPins,
        runs: project.runs.map((run) => {
          if (to.kind !== 'run' || run.id !== to.key) return run;
          const wasAutomatic = !run.psuInstanceId && !run.distroInstanceId && !run.powerDisconnected && !run.powerFromRunId && !run.powerReceiverId;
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
            powerDisconnected: undefined,
            powerFromRunId: undefined,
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
  if (from.usedOutputs?.includes(pin)) return;
  const psuInstanceId = from.kind === 'psu' ? from.key : undefined;
  const distroInstanceId = from.kind === 'distro' ? from.key : undefined;
  const distroOutput = distroInstanceId ? pin : undefined;
  const psuOutput = psuInstanceId ? pin : undefined;
  if (to.kind === 'receiver' && to.senderId) {
    if (!to.receiverPowerCount) return;
    return (store: AppState) => store.updateReceiver(id, to.senderId!, to.key, { powerPsuInstanceId: psuInstanceId, powerDistroInstanceId: distroInstanceId, distroOutput, psuOutput });
  }
  if (to.kind === 'run') return (store: AppState) => store.updateRun(id, to.key, { psuInstanceId, distroInstanceId, distroOutput, psuOutput, powerDisconnected: undefined });
  if (to.kind === 'controller') return (store: AppState) => store.updateProjectController(id, to.key, {
    powerPsuInstanceId: psuInstanceId, powerDistroInstanceId: distroInstanceId, distroOutput, psuOutput,
  });
  if (to.kind === 'distro' && psuInstanceId) return (store: AppState) => store.updateProjectDistro(id, to.key, { psuInstanceId, psuOutput, psuProductId: undefined });
}

export function canDisconnectCable(target: HardwareNode['data'], cable: Cable): boolean {
  return !cable.dcGroundBond?.automatic && !(target.autoSplitFrom && cable.kind === 'power');
}

export function disconnectCable(store: AppState, project: Project, target: HardwareNode['data'], cable: Cable, mainsFeeds?: readonly MainsFeed[]) {
  if (!canDisconnectCable(target, cable)) return;
  const { key } = target;
  const id = project.id;
  // Explicitly deleting a positive feed clears its custom negative returns so a reconnected feed pairs cleanly.
  // Injections clear only their own pixel; deleting a main feed clears every override for that load.
  const clearReturns = (injectionKey?: InjectionPointKey) => {
    if (!project.dcReturns) return;
    const targetNode = nodeId(target.kind, key);
    const dcReturns = { ...project.dcReturns };
    let changed = false;
    for (const k of Object.keys(dcReturns)) {
      try {
        const [t, p] = JSON.parse(k) as [string, InjectionPointKey | null];
        if (t === targetNode && (injectionKey === undefined || p === injectionKey)) { delete dcReturns[k]; changed = true; }
      } catch { /* ignore malformed keys */ }
    }
    if (changed) store.updateProject(id, { dcReturns });
  };
  if (cable.kind === 'negative') {
    if (cable.dcGroundBond) {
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
    const injectionLengthsMeters = { ...run.injectionLengthsMeters };
    delete injectionLengthsMeters[cable.injectionKey];
    store.updateRun(id, key, {
      manualInjectionPositionsMeters: remaining?.length ? remaining : undefined,
      omittedInjectionPixels: typeof cable.injectionKey === 'number' ? [...new Set([...(run.omittedInjectionPixels ?? []), cable.injectionKey])] : run.omittedInjectionPixels,
      injectionLengthsMeters: Object.keys(injectionLengthsMeters).length ? injectionLengthsMeters : undefined,
    });
    clearReturns(cable.injectionKey);
  } else if (target.kind === 'receiver' && cable.kind === 'power') {
    if (target.senderId) store.updateReceiver(id, target.senderId, key, { powerPsuInstanceId: undefined, powerDistroInstanceId: undefined, distroOutput: undefined, psuOutput: undefined });
    clearReturns();
  } else if (target.kind === 'run') {
    const run = project.runs.find(r => r.id === key);
    store.updateRun(id, key, run?.powerFromRunId
      ? { powerFromRunId: undefined, powerDisconnected: true }
      : { psuInstanceId: undefined, distroInstanceId: undefined, powerReceiverId: undefined, receiverPowerOutput: undefined, powerDisconnected: true });
    clearReturns();
  } else if (target.kind === 'controller') {
    store.updateProjectController(id, key, { powerPsuInstanceId: undefined, powerDistroInstanceId: undefined, distroOutput: undefined, psuOutput: undefined, autoSupply: undefined, powerDisconnected: true });
    clearReturns();
  } else if (target.kind === 'distro') {
    store.updateProjectDistro(id, key, { psuInstanceId: undefined, psuProductId: undefined, psuOutput: undefined, autoSupply: undefined });
    clearReturns();
  }
}
