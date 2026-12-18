import { WIRE_SPECS } from '../../engine/constants';
import { voltageDropLimitVolts } from '../../engine/powerPlan';
import { editorGraph, nodeId, titles, type CableEdge, type DiagramProps } from '../diagram/editorGraph';

export const cableTypes = ['Power', 'Injection', 'AC', 'Data', 'RJ45', 'Ground'] as const;
export type CableType = typeof cableTypes[number];

interface Load {
  voltage?: number;
  amps?: number;
  mixedVoltage?: boolean;
}

function cableType({ kind, injectionKey }: CableEdge['data']): CableType {
  if (kind === 'power') return injectionKey === undefined ? 'Power' : 'Injection';
  if (kind === 'negative') return 'Ground';
  if (kind === 'ac') return 'AC';
  return kind === 'data' ? 'Data' : 'RJ45';
}

/** Use the diagram's actual connections, not a second allocation of suggested feeds. */
export function buildCableSchedule(props: DiagramProps) {
  const { project, plan } = props;
  const { powerPlan: power } = plan;
  const { nodes, edges } = editorGraph(props, { connectionsOnly: true });
  const devices = new Map(nodes.map(n => [n.id, n.data]));
  const runs = new Map(project.runs.map(r => [r.id, r]));
  const runLoads = new Map(power.runPowerPlans.map(p => [p.runId, p]));
  const inputs = new Map<string, Load>();
  const outputs = new Map(nodes.map(n => [n.id, n.data.voltage]));
  for (const stage of power.stepDownPlans) {
    inputs.set(nodeId('stepDown', stage.stepDown.id), { voltage: stage.sourceVoltage, amps: stage.inputAmps });
  }
  for (const board of power.distroPlans) {
    inputs.set(nodeId('distro', board.distro.id), { voltage: board.voltage, amps: board.totalAmps, mixedVoltage: board.mixedVoltage });
    outputs.set(nodeId('dedicated', board.distro.id), board.powerSupply?.voltage);
    outputs.set(nodeId('distro', board.distro.id), board.powerSupply?.voltage ?? board.autoPsu?.powerSupply?.voltage ?? board.voltage);
  }
  for (const board of [...power.controllerPlans, ...power.receiverPlans]) {
    const id = 'receiver' in board ? nodeId('receiver', board.receiver.id) : nodeId('controller', board.controller.id);
    inputs.set(id, { voltage: board.voltage, amps: board.totalAmps, mixedVoltage: board.mixedVoltage });
    outputs.set(id, board.inputVoltage);
  }
  const circuits = new Map(power.mains.circuits.map(c => [c.id, c.voltage]));
  const mains = new Map(power.mains.feeds.map(feed => [feed.key, feed]));
  const dataIssues = new Map(plan.validationIssues.filter(i => i.code.startsWith('data-line-length-')).map(i => [i.runId, i]));
  const feedCounts = new Map<string, number>();
  for (const { data } of edges) {
    if (data.kind === 'power' && data.runFeed) feedCounts.set(data.runFeed, (feedCounts.get(data.runFeed) ?? 0) + 1);
  }

  return edges.filter(e => e.data.kind !== 'negative' || e.data.pairedSource !== e.source).map(edge => {
    const { data } = edge;
    const source = devices.get(edge.source);
    const target = devices.get(edge.target);
    const type = cableType(data);
    const run = data.kind === 'power' && data.runFeed ? runs.get(data.runFeed) : undefined;
    const load = run && runLoads.get(run.id);
    const count = run ? feedCounts.get(run.id) ?? 1 : 1;
    const wire = data.stepDownWire;
    const gauge = data.gauge ?? project.cableGauges?.[edge.id];
    const length = data.kind === 'negative' ? project.cableLengthsMeters?.[edge.id] : data.lengthMeters;
    const customReturn = data.returnKey && project.dcReturns?.[data.returnKey];
    const separateReturn = !!customReturn && customReturn !== edge.source;
    let voltage: number | undefined;
    let amps: number | undefined;
    let limit: number | undefined;
    let warning = wire?.warning;
    let note: string | undefined;
    if (data.kind === 'power') {
      const board = inputs.get(edge.target);
      const nominal = load?.voltage ?? board?.voltage;
      voltage = outputs.get(edge.source) ?? nominal;
      // Injection shares only the local strip load. The primary lead also carries downstream strips.
      amps = load ? (data.injectionKey === undefined ? load.chainInputAmps : load.primaryAmps) ?? load.amps / count : board?.amps;
      if (wire) limit = wire.limitPercent;
      else if (load) limit = 100 * voltageDropLimitVolts(load.voltage, project.assumptions) * project.assumptions.feedDropBudgetRatio / load.voltage;
      else if (voltage) limit = voltage === 5 ? 100 * project.assumptions.voltageDropLimit5V / voltage : project.assumptions.voltageDropLimitPercent;
      if (board?.mixedVoltage || (nominal && voltage !== nominal)) {
        warning = 'Check voltage mismatch';
        amps = undefined;
      } else if (!amps) note = 'No modeled load';
      if (data.openReturn) warning = 'Open return';
      else if (separateReturn) note = 'Separate return';
    } else if (data.kind === 'ac') {
      const feed = target?.mainsKey && mains.get(target.mainsKey);
      voltage = source && circuits.get(source.key);
      if (feed && voltage) amps = (feed.dcWatts / project.assumptions.psuEfficiency + (feed.acVa ?? 0)) / voltage;
      if (!amps) note = 'No modeled load';
    } else if (data.kind === 'data' && target) {
      const issue = dataIssues.get(target.key);
      if (issue) warning = issue.severity === 'error' ? 'Data length exceeded' : 'Long data cable';
    }
    const spec = WIRE_SPECS.find(w => w.awg === gauge);
    const drop = data.openReturn || separateReturn || !amps ? undefined : wire?.drop
      ?? (spec && length !== undefined ? 2 * length * spec.ohmsPerMeter * amps : undefined);
    const percent = drop !== undefined && voltage ? drop / voltage * 100 : undefined;
    if (voltage && gauge && !spec) warning ??= 'Gauge outside wire table';
    if (amps && spec && amps > spec.ampacityAmps) warning ??= 'Over wire rating';
    if (percent !== undefined && limit !== undefined && percent > limit) warning ??= 'Over drop limit';
    const port = data.kind === 'negative'
      ? data.pairedSource ? 'Custom return' : data.dcGroundBond ? 'DC bond' : 'Signal ground'
      : data.kind === 'rj45' ? String(edge.label) : `${data.kind === 'data' ? 'Port' : 'Out'} ${data.output}`;
    const detail = data.injectionPixel !== undefined ? `${port} · pixel ${data.injectionPixel}`
      : data.primaryInjection ? `${port} · end feed` : port;
    const order = type === 'Power' && !run ? -1 : cableTypes.indexOf(type);
    const hardware = [source, target].map(device => device ? `${titles[device.kind]} ${device.kind} ${device.model}` : '').join(' ');
    return {
      edge, type, run, from: source?.label || edge.source, to: target?.label || edge.target, detail,
      voltage, amps, drop, percent, limit, warning, note, shared: count > 1, length, gauge, order, hardware,
    };
  }).sort((a, b) => a.order - b.order);
}
