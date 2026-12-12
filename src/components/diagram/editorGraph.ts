import type { Connection, Edge, Node } from '@xyflow/react';
import type { ProjectPlan } from '../../engine';
import type { AppState } from '../../store/useAppStore';
import type { Libraries, Project, UnitSystem } from '../../types/models';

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
  suggested?: boolean;
  verticalAc?: boolean;
  chainInput?: boolean;
  chainOutput?: boolean;
  availablePort?: number;
  assignedPort?: { controllerId: string; port: number };
  error?: boolean;
}, 'hardware'>;

export const wireColors = { ac: '#8998b2', power: '#e69228', data: '#0da99d' };
export const nodeId = (kind: Kind, key: string) => `${kind}:${key}`;

export function editorGraph({ project, plan, libraries }: DiagramProps) {
  const { powerPlan: power, dataPlan } = plan;
  const rows: HardwareNode[][] = [[], [], []];
  const edges: Edge[] = [];
  function add(row: number, data: HardwareNode['data']) {
    const id = nodeId(data.kind, data.key);
    rows[row].push({ id, data, type: 'hardware', position: { x: 0, y: 0 } });
    return id;
  }
  function link(source: string, target: string, type: keyof typeof wireColors, label?: string, chain = false) {
    const color = wireColors[type];
    edges.push({
      id: JSON.stringify([source, target, type]), source, target,
      sourceHandle: chain ? 'through' : type, targetHandle: chain ? 'chain' : type,
      style: { stroke: color, strokeWidth: 2.5, strokeDasharray: type === 'data' ? '6 4' : undefined },
      label, labelStyle: { fontWeight: 700, fontSize: 11, fill: '#134e4a' }, labelBgStyle: { fill: '#ccfbf1', fillOpacity: 1 },
      labelBgBorderRadius: 5, interactionWidth: 18,
    });
  }
  const mains = add(0, {
    kind: 'mains', key: 'ac', label: `${project.mainsVoltage} V AC`, model: `${project.breakerRatingAmps} A breaker`,
    detail: `${power.mains.mainsAmps.toFixed(2)} A  /  ${power.mains.acWatts.toFixed(1)} W`, error: power.mains.overloaded,
  });
  for (const p of power.psuInstancePlans) {
    const id = add(0, {
      kind: 'psu', key: p.psu.id, label: p.psu.label, model: p.product ? `${p.product.modelNumber} · ${p.product.voltage} V` : 'Missing product',
      detail: `${p.totalWatts.toFixed(1)} / ${p.product?.wattage ?? '?'} W  ·  ${Math.round(p.loadPercent)}%`,
      error: !p.product || p.overloaded || p.voltageMismatch || p.mixedVoltage,
    });
    link(mains, id, 'ac');
    p.directRunIds.forEach(key => link(id, nodeId('run', key), 'power'));
    p.fedDistroIds.forEach(key => link(id, nodeId('distro', key), 'power'));
    p.poweredControllerIds.forEach(key => link(id, nodeId('controller', key), 'power'));
  }
  for (const group of power.psuGroups) {
    const id = add(0, {
      kind: 'group', key: group.groupId, label: group.groupId, model: `${group.count} × ${group.powerSupply?.modelNumber ?? 'Unresolved'}`,
      detail: `${group.groupWatts.toFixed(1)} W · ${group.runIds.length} runs`, error: group.overloaded || !group.powerSupply,
    });
    link(mains, id, 'ac');
    group.runIds.forEach(key => link(id, nodeId('run', key), 'power'));
  }
  for (const d of power.distroPlans) {
    const id = add(1, {
      kind: 'distro', key: d.distro.id, label: d.distro.label, model: d.product?.name ?? 'Missing board',
      detail: `${d.totalAmps.toFixed(1)} A · ${d.outputCountRequired}/${d.product?.outputCount ?? '?'} outputs`,
      error: d.inputOverloaded || d.outputOverloaded || d.outputCountExceeded || (!d.powerSupply && d.runIds.length > 0),
    });
    if (d.distro.psuProductId && !d.distro.psuInstanceId) {
      const supply = add(0, {
        kind: 'dedicated', key: d.distro.id, label: d.powerSupply?.modelNumber ?? 'Missing PSU',
        model: d.distro.label, detail: `${d.totalWatts.toFixed(1)} W`, error: d.psuOverloaded,
      });
      link(mains, supply, 'ac');
      link(supply, id, 'power');
    }
    d.runIds.forEach(key => link(id, nodeId('run', key), 'power'));
    d.poweredControllerIds.forEach(key => link(id, nodeId('controller', key), 'power'));
  }
  for (const c of plan.effectiveProject.controllers) {
    const product = libraries.controllers.find(item => item.id === c.controllerLibraryId);
    const usage = dataPlan.portUsage.filter(p => p.controllerId === c.id && p.runIds.length);
    const id = add(1, {
      kind: 'controller', key: c.id, label: c.label, model: product?.name ?? 'Missing controller',
      detail: `${c.protocol} · ${usage.length}/${product?.ports ?? '?'} ports`, suggested: !project.controllers.length,
      availablePort: Array.from({ length: product?.ports ?? 0 }, (_, i) => i + 1).find(port => !usage.some(p => p.port === port)),
      error: !product || usage.some(p => p.overloaded),
    });
    for (const port of usage) {
      port.runIds.forEach((key, i) => link(i ? nodeId('run', port.runIds[i - 1]) : id, nodeId('run', key), 'data', `P${port.port}`, i > 0));
    }
  }
  for (const run of project.runs) {
    const load = plan.runLoads.find(l => l.runId === run.id);
    const wire = power.runPowerPlans.find(p => p.runId === run.id);
    const led = libraries.leds.find(l => l.id === run.ledProductId);
    const patch = dataPlan.assignments.find(a => a.runId === run.id);
    add(2, {
      assignedPort: patch?.controllerId && patch.port ? { controllerId: patch.controllerId, port: patch.port } : undefined,
      kind: 'run', key: run.id, label: run.name, model: load ? `${led?.chip} · ${load.voltage} V · ${load.pixels} px` : 'Missing LED',
      detail: wire ? `${wire.watts.toFixed(1)} W · ${run.feedWireGaugeAwg ?? wire.recommendedWire.awg} AWG · ${wire.fuse.recommendedAmps} A fuse` : 'Check settings',
      error: plan.validationIssues.some(issue => issue.runId === run.id && issue.severity === 'error'),
    });
  }
  // Fan out from a separate mains tier rather than drawing through adjacent supplies.
  if (rows[0].length > 2) {
    rows[0].forEach(n => { n.data.verticalAc = true; });
    rows.unshift(rows[0].splice(0, 1));
  }
  const nodes = rows.flat();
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
  const placed = nodes.flatMap(n => saved[n.id] ? [saved[n.id]] : []);
  rows.forEach((row, y) => row.forEach((node, x) => {
    const position = { x: (x - (row.length - 1) / 2) * 300, y: (y + 3 - rows.length) * 240 };
    if (!saved[node.id]) {
      while (placed.some(p => Math.abs(p.x - position.x) < 260 && Math.abs(p.y - position.y) < 150)) position.x += 300;
      placed.push(position);
    }
    node.position = saved[node.id] ?? position;
  }));
  return { nodes, edges };
}

// Only project instances can be rewired. Calculated suggestions remain engine-owned.
export function connectionAction(project: Project, nodes: HardwareNode[], connection: Connection) {
  const from = nodes.find(n => n.id === connection.source)?.data;
  const to = nodes.find(n => n.id === connection.target)?.data;
  if (!from || !to || from.suggested || to.suggested || connection.sourceHandle !== connection.targetHandle) return;
  const id = project.id;
  if (from.kind === 'controller' && to.kind === 'run' && connection.sourceHandle === 'data') {
    const port = to.assignedPort?.controllerId === from.key ? to.assignedPort.port : from.availablePort ?? 1;
    return (store: AppState) => store.updateRun(id, to.key, { controllerInstanceId: from.key, controllerPort: port });
  }
  if (connection.sourceHandle !== 'power' || (from.kind !== 'psu' && from.kind !== 'distro')) return;
  const psuInstanceId = from.kind === 'psu' ? from.key : undefined;
  const distroInstanceId = from.kind === 'distro' ? from.key : undefined;
  if (to.kind === 'run') return (store: AppState) => store.updateRun(id, to.key, { psuInstanceId, distroInstanceId });
  if (to.kind === 'controller') return (store: AppState) => store.updateProjectController(id, to.key, {
    powerPsuInstanceId: psuInstanceId, powerDistroInstanceId: distroInstanceId,
  });
  if (to.kind === 'distro' && psuInstanceId) return (store: AppState) => store.updateProjectDistro(id, to.key, { psuInstanceId, psuProductId: undefined });
}
