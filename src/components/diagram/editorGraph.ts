import type { Connection, Edge, Node } from '@xyflow/react';
import type { ProjectPlan } from '../../engine';
import { controllerPortCount } from '../../engine/dataPlan';
import { resolveEffectiveLedProduct } from '../../engine/load';
import { metersToFeet } from '../../engine/units';
import type { AppState } from '../../store/useAppStore';
import type { DiagramDetail, Libraries, Project, Run, UnitSystem, Voltage } from '../../types/models';
import { canLink, linkPatch, validUpstreamId } from '../../engine/runChains';

export interface DiagramProps {
  project: Project;
  plan: ProjectPlan;
  libraries: Libraries;
  unitSystem: UnitSystem;
}

export const titles = {
  mains: 'AC mains', psu: 'Power supply', distro: 'Distribution', controller: 'Controller',
  run: 'LED run', group: 'Auto supply', dedicated: 'Dedicated PSU',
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
  inputCount?: number;
  powerDisconnected?: boolean;
  mainsKey?: string;
  voltage?: Voltage;
  supportedVoltages?: Voltage[];
}, 'hardware'>;

export const wireColors = { ac: '#8998b2', power: '#e69228', data: '#0da99d' };
export type WireKind = keyof typeof wireColors;
export type Cable = {
  kind: WireKind;
  output: number;
  injectionPixel?: number;
  gauge?: number;
  runFeed?: string;
  lengthMeters?: number;
  explicitMeters?: number;
  inheritedMeters?: number;
  lengthLabel?: string;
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
    if (!powerSource) return {};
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
export const cardWidth = (data: HardwareNode['data']) => Math.max(244, 24 + (data.outputCount ?? 0) * 18, 56 * (1 + (data.inputCount ?? 0)));

export function editorGraph({ project, plan, libraries, unitSystem }: DiagramProps) {
  const { powerPlan: power, dataPlan } = plan;
  const rows: HardwareNode[][] = [[], [], []];
  const edges: CableEdge[] = [];
  const feeds = new Map(power.runPowerPlans.map(w => [w.runId, w]));
  const outputs = new Map<string, number[]>();
  const inputs = new Map<string, number>();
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
  function link(source: string, target: string, type: WireKind, port?: number, injectionPixel?: number) {
    const color = wireColors[type];
    const outputKey = source.startsWith('run:') ? `${source}:${type}` : source;
    const used = outputs.get(outputKey) ?? [];
    const output = port ?? used.length + 1;
    used.push(output);
    outputs.set(outputKey, used);
    const runFeed = type === 'power' && target.startsWith('run:') ? target.slice(4) : undefined;
    const index = inputs.get(target) ?? 0;
    if (runFeed) inputs.set(target, index + 1);
    const id = JSON.stringify([source, target, type, injectionPixel ?? null]);
    const gauge = runFeed ? feeds.get(runFeed)?.recommendedWire.awg : project.cableGauges?.[id];
    const run = target.startsWith('run:') ? runs.get(target.slice(4)) : undefined;
    const explicitMeters = !run ? project.cableLengthsMeters?.[id] : type === 'data' ? run.dataWireLengthMeters
      : injectionPixel !== undefined ? run.injectionLengthsMeters?.[injectionPixel] : run.feedWireLengthMeters;
    const inheritedMeters = injectionPixel !== undefined || (type === 'data' && !source.startsWith('run:') && !longRange.has(source))
      ? run?.feedWireLengthMeters : undefined;
    const lengthMeters = explicitMeters ?? inheritedMeters;
    edges.push({
      id, source, target, type: 'cable',
      data: { kind: type, output, injectionPixel, gauge, runFeed, lengthMeters, explicitMeters, inheritedMeters,
        lengthLabel: visible('length') && lengthMeters !== undefined ? length(lengthMeters) : undefined },
      sourceHandle: `${type}:${output}`,
      targetHandle: index && runFeed ? `injection:${index}` : type,
      style: { stroke: color, strokeWidth: 2.5, strokeDasharray: type === 'data' ? '6 4' : undefined },
      label: visible('gauge') ? `${gauge ?? '—'} AWG` : undefined, interactionWidth: 14,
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
    feeds.get(key)?.injection.pixelPositions.forEach(pixel => link(source, nodeId('run', key), 'power', pinFor?.(), pixel));
  }
  const mains = add(0, {
    kind: 'mains', key: 'ac', label: visible('voltage') ? `${project.mainsVoltage} V AC` : 'AC supply', model: { fuse: `${project.breakerRatingAmps} A breaker` },
    detail: { amps: `${power.mains.mainsAmps.toFixed(2)} A`, watts: `${power.mains.acWatts.toFixed(1)} W` }, error: power.mains.overloaded,
  });
  function ac(target: string, key: string) {
    if (!project.disconnectedMains?.includes(key)) link(mains, target, 'ac');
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
  }
  for (const group of power.psuGroups) {
    const id = add(0, {
      kind: 'group', key: group.groupId, mainsKey: group.groupId, label: group.groupId, model: { model: `${group.count} × ${group.powerSupply?.modelNumber ?? 'Unresolved'}` },
      detail: { watts: `${group.groupWatts.toFixed(1)} W`, capacity: `${group.runIds.length} runs · ${group.poweredControllerIds.length} controllers · ${group.fedDistroIds.length} boards` }, error: group.overloaded || !group.powerSupply,
      voltage: group.voltage,
    });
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
    const autoFeed = power.psuGroups.find((group) => group.fedDistroIds.includes(d.distro.id));
    const id = add(1, {
      kind: 'distro', key: d.distro.id, label: d.distro.label, model: { model: d.product?.name ?? 'Missing board' },
      outputCount: Math.max(d.product?.outputCount ?? 0, d.outputCountRequired),
      voltage: d.voltage,
      supportedVoltages: d.mixedVoltage ? [] : d.product?.supportedVoltages,
      detail: { amps: `${d.totalAmps.toFixed(1)} A`, capacity: `${d.outputCountRequired}/${d.product?.outputCount ?? '?'} outputs` },
      error: d.inputOverloaded || d.outputOverloaded || d.outputCountExceeded || (!d.powerSupply && !autoFeed?.powerSupply && d.runIds.length > 0),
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
      if (a.runId && !(a.kind === 'primary' && runPrimaryInputs.has(a.runId))) link(id, nodeId('run', a.runId), 'power', a.output, a.pixelPosition);
      if (a.controllerId) link(id, nodeId('controller', a.controllerId), 'power', a.output);
    }
  }
  for (const c of project.controllers) {
    const product = libraries.controllers.find(item => item.id === c.controllerLibraryId);
    const usage = dataPlan.portUsage.filter(p => p.controllerId === c.id && p.runIds.length);
    const id = add(1, {
      kind: 'controller', key: c.id, label: c.label, model: { model: product?.name ?? 'Missing controller' },
      outputCount: controllerPortCount(product, c),
      supportedVoltages: product?.outputVoltages,
      detail: { protocol: c.protocol, capacity: `${usage.length}/${controllerPortCount(product, c) || '?'} ports${c.expandedMode && product?.supportsExpandedMode ? ' (expanded)' : ''}` },
      error: !product || usage.some(p => p.overloaded),
    });
    for (const port of usage) {
      port.runIds.forEach((key, i) => {
        if (runDataInputs.has(key)) return;
        link(i ? nodeId('run', port.runIds[i - 1]) : id, nodeId('run', key), 'data', i ? 1 : port.port);
      });
    }
  }
  for (const run of project.runs) {
    const load = plan.runLoads.find(l => l.runId === run.id);
    const wire = power.runPowerPlans.find(p => p.runId === run.id);
    const led = libraries.leds.find(l => l.id === run.ledProductId);
    add(2, {
      kind: 'run', key: run.id, label: run.name, model: load ? {
        pixelType: led?.chip, voltage: `${load.voltage} V`, pixels: `${load.pixels} px`, stripLength: length(load.lengthMeters),
      } : { model: 'Missing LED' },
      inputCount: 1 + (wire?.injection.injectionCount ?? 0), powerDisconnected: run.powerDisconnected,
      outputCount: 1, voltage: load?.voltage,
      detail: wire ? { watts: `${wire.watts.toFixed(1)} W`, gauge: `${wire.recommendedWire.awg} AWG`, fuse: `${wire.fuse.recommendedAmps} A fuse` } : { model: 'Check settings' },
      error: plan.validationIssues.some(issue => issue.runId === run.id && issue.severity === 'error'),
    });
  }
  // Fan out from a separate mains tier rather than drawing through adjacent supplies.
  if (rows[0].length > 2) {
    rows[0].forEach(n => { n.data.verticalAc = true; });
    rows.unshift(rows[0].splice(0, 1));
  }
  const nodes = rows.flat();
  for (const node of nodes) {
    const data = node.data;
    const outputRole = data.kind === 'mains' ? 'ac' : data.kind === 'controller' ? 'data' : 'power';
    data.usedOutputs = outputs.get(data.kind === 'run' ? `${node.id}:${outputRole}` : node.id) ?? [];
    if (data.kind === 'psu') data.outputCount = Math.max(data.outputCount ?? data.usedOutputs.length + 1, ...data.usedOutputs);
    if (data.kind === 'mains') data.outputCount = Math.max(1, nodes.filter(n => n.data.mainsKey).length);
    if (data.kind === 'group') data.outputCount = Math.min(10000, Math.max(0, ...data.usedOutputs) + 1);
    if (data.kind !== 'run' && data.kind !== 'group') data.outputCount ??= data.usedOutputs.length;
  }
  const saved = project.diagramPositions ?? {};
  const placed = nodes.flatMap(n => saved[n.id] ? [{ ...saved[n.id], width: cardWidth(n.data) }] : []);
  rows.forEach((row, y) => {
    let x = 122 - row.reduce((sum, node) => sum + cardWidth(node.data) + 64, 0) / 2 + 32;
    for (const node of row) {
      const width = cardWidth(node.data);
      const position = { x, y: (y + 3 - rows.length) * 260 };
      x += width + 64;
      if (!saved[node.id]) {
        while (placed.some(p => p.x < position.x + width + 16 && position.x < p.x + p.width + 16 && Math.abs(p.y - position.y) < 168)) position.x += width + 64;
        placed.push({ ...position, width });
      }
      node.position = saved[node.id] ?? position;
    }
  });
  return { nodes, edges };
}

export function connectionAction(project: Project, nodes: HardwareNode[], connection: Connection) {
  const from = nodes.find(n => n.id === connection.source)?.data;
  const to = nodes.find(n => n.id === connection.target)?.data;
  const [kind, output] = connection.sourceHandle?.split(':') ?? [];
  if (!from || !to || kind !== connection.targetHandle) return;
  const id = project.id;
  if (from.kind === 'run' && to.kind === 'run' && (kind === 'power' || kind === 'data')) {
    const key = kind === 'power' ? 'powerFromRunId' : 'dataFromRunId';
    if (!canLink(project.runs, from.key, to.key, key) || (kind === 'power' && from.voltage !== to.voltage)) return;
    return (store: AppState) => store.updateRun(id, to.key, linkPatch(key, from.key));
  }
  const pin = Number(output);
  if (!Number.isInteger(pin) || pin < 1 || pin > 10000 || pin > (from.outputCount ?? 0)) return;
  if (from.kind === 'mains' && kind === 'ac' && to.mainsKey && project.disconnectedMains?.includes(to.mainsKey)) {
    return (store: AppState) => store.updateProject(id, { disconnectedMains: project.disconnectedMains?.filter(k => k !== to.mainsKey) });
  }
  if (from.kind === 'controller' && to.kind === 'run' && kind === 'data') {
    return (store: AppState) => store.updateRun(id, to.key, { controllerInstanceId: from.key, controllerPort: pin, dataDisconnected: undefined });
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
      store.updateProject(id, {
        autoSupplyPins: nextPins,
        runs: project.runs.map((run) => {
          if (to.kind !== 'run' || run.id !== to.key) return run;
          const wasAutomatic = !run.psuInstanceId && !run.distroInstanceId && !run.powerDisconnected && !run.powerFromRunId;
          const alreadyInGroup = wasAutomatic && (manualGroup ? run.psuGroupId === manualGroup : !run.psuGroupId);
          return {
            ...run,
            psuInstanceId: undefined,
            psuOutput: undefined,
            distroInstanceId: undefined,
            distroOutput: undefined,
            powerDisconnected: undefined,
            powerFromRunId: undefined,
            psuGroupId: manualGroup,
            preferredPsuId: alreadyInGroup ? run.preferredPsuId : undefined,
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
  if (to.kind === 'run') return (store: AppState) => store.updateRun(id, to.key, { psuInstanceId, distroInstanceId, distroOutput, psuOutput, powerDisconnected: undefined });
  if (to.kind === 'controller') return (store: AppState) => store.updateProjectController(id, to.key, {
    powerPsuInstanceId: psuInstanceId, powerDistroInstanceId: distroInstanceId, distroOutput, psuOutput,
  });
  if (to.kind === 'distro' && psuInstanceId) return (store: AppState) => store.updateProjectDistro(id, to.key, { psuInstanceId, psuOutput, psuProductId: undefined });
}

export function disconnectCable(store: AppState, project: Project, target: HardwareNode['data'], cable: Cable) {
  const { key } = target;
  const id = project.id;
  if (cable.kind === 'ac' && target.mainsKey) {
    store.updateProject(id, { disconnectedMains: [...(project.disconnectedMains ?? []), target.mainsKey] });
  } else if (cable.kind === 'data') {
    const run = project.runs.find(r => r.id === key);
    store.updateRun(id, key, run?.dataFromRunId
      ? { dataFromRunId: undefined, dataDisconnected: true }
      : { controllerInstanceId: undefined, controllerPort: undefined, dataDisconnected: true });
  } else if (cable.injectionPixel !== undefined) {
    const omitted = project.runs.find(r => r.id === key)?.omittedInjectionPixels ?? [];
    store.updateRun(id, key, { omittedInjectionPixels: [...omitted, cable.injectionPixel] });
  } else if (target.kind === 'run') {
    const run = project.runs.find(r => r.id === key);
    store.updateRun(id, key, run?.powerFromRunId
      ? { powerFromRunId: undefined, powerDisconnected: true }
      : { psuInstanceId: undefined, distroInstanceId: undefined, powerDisconnected: true });
  } else if (target.kind === 'controller') {
    store.updateProjectController(id, key, { powerPsuInstanceId: undefined, powerDistroInstanceId: undefined, distroOutput: undefined, psuOutput: undefined, autoSupply: undefined, powerDisconnected: true });
  } else if (target.kind === 'distro') {
    store.updateProjectDistro(id, key, { psuInstanceId: undefined, psuProductId: undefined, psuOutput: undefined, autoSupply: undefined });
  }
}
