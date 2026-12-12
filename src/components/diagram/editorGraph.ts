import type { Connection, Edge, Node } from '@xyflow/react';
import type { ProjectPlan } from '../../engine';
import { metersToFeet } from '../../engine/units';
import type { AppState } from '../../store/useAppStore';
import type { DiagramDetail, Libraries, Project, UnitSystem } from '../../types/models';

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
  suggested?: boolean;
  verticalAc?: boolean;
  chainInput?: boolean;
  chainOutput?: boolean;
  error?: boolean;
  outputCount?: number;
  usedOutputs?: number[];
  inputCount?: number;
  powerDisconnected?: boolean;
  mainsKey?: string;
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
export const cardWidth = (data: HardwareNode['data']) => Math.max(244, 24 + (data.outputCount ?? 0) * 18, 56 * (1 + (data.inputCount ?? 0)));

export function editorGraph({ project, plan, libraries, unitSystem }: DiagramProps) {
  const { powerPlan: power, dataPlan } = plan;
  const rows: HardwareNode[][] = [[], [], []];
  const edges: CableEdge[] = [];
  const feeds = new Map(power.runPowerPlans.map(w => [w.runId, w]));
  const outputs = new Map<string, number[]>();
  const inputs = new Map<string, number>();
  const runs = new Map(project.runs.map(run => [run.id, run]));
  const longRange = new Set(plan.effectiveProject.controllers.filter(c =>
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
  function link(source: string, target: string, type: WireKind, port?: number, chain = false, injectionPixel?: number) {
    const color = wireColors[type];
    const used = outputs.get(source) ?? [];
    const output = port ?? used.length + 1;
    if (!chain) {
      used.push(output);
      outputs.set(source, used);
    }
    const runFeed = type === 'power' && target.startsWith('run:') ? target.slice(4) : undefined;
    const index = inputs.get(target) ?? 0;
    if (runFeed) inputs.set(target, index + 1);
    const id = JSON.stringify([source, target, type, injectionPixel ?? null]);
    const gauge = runFeed ? feeds.get(runFeed)?.recommendedWire.awg : project.cableGauges?.[id];
    const run = target.startsWith('run:') ? runs.get(target.slice(4)) : undefined;
    const explicitMeters = !run ? project.cableLengthsMeters?.[id] : type === 'data' ? run.dataWireLengthMeters
      : injectionPixel !== undefined ? run.injectionLengthsMeters?.[injectionPixel] : run.feedWireLengthMeters;
    const inheritedMeters = injectionPixel !== undefined || (type === 'data' && !chain && !longRange.has(source))
      ? run?.feedWireLengthMeters : undefined;
    const lengthMeters = explicitMeters ?? inheritedMeters;
    edges.push({
      id, source, target, type: 'cable',
      data: { kind: type, output, injectionPixel, gauge, runFeed, lengthMeters, explicitMeters, inheritedMeters,
        lengthLabel: visible('length') && lengthMeters !== undefined ? length(lengthMeters) : undefined },
      sourceHandle: chain ? 'through' : `${type}:${output}`,
      targetHandle: chain ? 'chain' : index && runFeed ? `injection:${index}` : type,
      style: { stroke: color, strokeWidth: 2.5, strokeDasharray: type === 'data' ? '6 4' : undefined },
      label: visible('gauge') ? `${gauge ?? '—'} AWG` : undefined, interactionWidth: 14,
    });
  }
  function direct(source: string, key: string) {
    link(source, nodeId('run', key), 'power');
    feeds.get(key)?.injection.pixelPositions.forEach(pixel => link(source, nodeId('run', key), 'power', undefined, false, pixel));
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
      error: !p.product || p.overloaded || p.voltageMismatch || p.mixedVoltage,
    });
    ac(id, `instance:${p.psu.id}`);
    p.directRunIds.forEach(key => direct(id, key));
    p.fedDistroIds.forEach(key => link(id, nodeId('distro', key), 'power'));
    p.poweredControllerIds.forEach(key => link(id, nodeId('controller', key), 'power'));
  }
  for (const group of power.psuGroups) {
    const id = add(0, {
      kind: 'group', key: group.groupId, mainsKey: group.groupId, label: group.groupId, model: { model: `${group.count} × ${group.powerSupply?.modelNumber ?? 'Unresolved'}` },
      detail: { watts: `${group.groupWatts.toFixed(1)} W`, capacity: `${group.runIds.length} runs` }, error: group.overloaded || !group.powerSupply,
    });
    ac(id, group.groupId);
    group.runIds.forEach(key => direct(id, key));
  }
  for (const d of power.distroPlans) {
    const id = add(1, {
      kind: 'distro', key: d.distro.id, label: d.distro.label, model: { model: d.product?.name ?? 'Missing board' },
      outputCount: Math.max(d.product?.outputCount ?? 0, d.outputCountRequired),
      detail: { amps: `${d.totalAmps.toFixed(1)} A`, capacity: `${d.outputCountRequired}/${d.product?.outputCount ?? '?'} outputs` },
      error: d.inputOverloaded || d.outputOverloaded || d.outputCountExceeded || (!d.powerSupply && d.runIds.length > 0),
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
      if (a.runId) link(id, nodeId('run', a.runId), 'power', a.output, false, a.pixelPosition);
      if (a.controllerId) link(id, nodeId('controller', a.controllerId), 'power', a.output);
    }
  }
  for (const c of plan.effectiveProject.controllers) {
    const product = libraries.controllers.find(item => item.id === c.controllerLibraryId);
    const usage = dataPlan.portUsage.filter(p => p.controllerId === c.id && p.runIds.length);
    const id = add(1, {
      kind: 'controller', key: c.id, label: c.label, model: { model: product?.name ?? 'Missing controller' },
      outputCount: product?.ports ?? 0,
      detail: { protocol: c.protocol, capacity: `${usage.length}/${product?.ports ?? '?'} ports` }, suggested: !project.controllers.length,
      error: !product || usage.some(p => p.overloaded),
    });
    for (const port of usage) {
      port.runIds.forEach((key, i) => link(i ? nodeId('run', port.runIds[i - 1]) : id, nodeId('run', key), 'data', port.port, i > 0));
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
    data.usedOutputs = outputs.get(node.id) ?? [];
    if (data.kind === 'psu') data.outputCount = data.usedOutputs.length + 1;
    if (data.kind === 'mains') data.outputCount = Math.max(1, nodes.filter(n => n.data.mainsKey).length);
    data.outputCount ??= data.usedOutputs.length;
  }
  const byId = new Map(nodes.map(n => [n.id, n]));
  for (const edge of edges) {
    if (edge.sourceHandle !== 'through') continue;
    const from = byId.get(edge.source);
    const to = byId.get(edge.target);
    if (from && to) {
      from.data.chainOutput = true;
      to.data.chainInput = true;
    }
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

// Only project instances can be rewired. Calculated suggestions remain engine-owned.
export function connectionAction(project: Project, nodes: HardwareNode[], connection: Connection) {
  const from = nodes.find(n => n.id === connection.source)?.data;
  const to = nodes.find(n => n.id === connection.target)?.data;
  const [kind, output] = connection.sourceHandle?.split(':') ?? [];
  if (!from || !to || from.suggested || to.suggested || kind !== connection.targetHandle) return;
  const pin = Number(output);
  if (!Number.isInteger(pin) || pin < 1 || pin > (from.outputCount ?? 0)) return;
  const id = project.id;
  if (from.kind === 'mains' && kind === 'ac' && to.mainsKey && project.disconnectedMains?.includes(to.mainsKey)) {
    return (store: AppState) => store.updateProject(id, { disconnectedMains: project.disconnectedMains?.filter(k => k !== to.mainsKey) });
  }
  if (from.kind === 'controller' && to.kind === 'run' && kind === 'data') {
    return (store: AppState) => store.updateRun(id, to.key, { controllerInstanceId: from.key, controllerPort: pin, dataDisconnected: undefined });
  }
  if (kind !== 'power' || (from.kind !== 'psu' && from.kind !== 'distro')) return;
  if (from.usedOutputs?.includes(pin)) return;
  const psuInstanceId = from.kind === 'psu' ? from.key : undefined;
  const distroInstanceId = from.kind === 'distro' ? from.key : undefined;
  const distroOutput = distroInstanceId ? pin : undefined;
  if (to.kind === 'run') return (store: AppState) => store.updateRun(id, to.key, { psuInstanceId, distroInstanceId, distroOutput, powerDisconnected: undefined });
  if (to.kind === 'controller') return (store: AppState) => store.updateProjectController(id, to.key, {
    powerPsuInstanceId: psuInstanceId, powerDistroInstanceId: distroInstanceId, distroOutput,
  });
  if (to.kind === 'distro' && psuInstanceId) return (store: AppState) => store.updateProjectDistro(id, to.key, { psuInstanceId, psuProductId: undefined });
}

export function disconnectCable(store: AppState, project: Project, target: HardwareNode['data'], cable: Cable) {
  const { key } = target;
  const id = project.id;
  if (cable.kind === 'ac' && target.mainsKey) {
    store.updateProject(id, { disconnectedMains: [...(project.disconnectedMains ?? []), target.mainsKey] });
  } else if (cable.kind === 'data') {
    store.updateRun(id, key, { controllerInstanceId: undefined, controllerPort: undefined, dataDisconnected: true });
  } else if (cable.injectionPixel !== undefined) {
    const omitted = project.runs.find(r => r.id === key)?.omittedInjectionPixels ?? [];
    store.updateRun(id, key, { omittedInjectionPixels: [...omitted, cable.injectionPixel] });
  } else if (target.kind === 'run') {
    store.updateRun(id, key, { psuInstanceId: undefined, distroInstanceId: undefined, powerDisconnected: true });
  } else if (target.kind === 'controller') {
    store.updateProjectController(id, key, { powerPsuInstanceId: undefined, powerDistroInstanceId: undefined, distroOutput: undefined });
  } else if (target.kind === 'distro') {
    store.updateProjectDistro(id, key, { psuInstanceId: undefined, psuProductId: undefined });
  }
}
