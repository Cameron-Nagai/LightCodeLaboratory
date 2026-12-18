import type { Dimensions, XYPosition } from '@xyflow/react';
import type { Project } from '../../types/models';
import { cardWidth, type CableEdge, type HardwareNode } from './editorGraph';

export type DiagramLayout = NonNullable<Project['diagramLayout']>;
export type ArrangeMode = Exclude<DiagramLayout, 'classic'>;

const COLUMN_GAP = 88;
const TREE_GAP = 48;
const ROW_GAP = 88;
const BANK_GAP = 144;
const SECTION_GAP = 160;
const HEADER_GAP = 112;
const RUN_GAP = 64;
const RUN_ROW_GAP = 150;
const ORPHAN_MAIN = '__unassigned__';

interface Entry {
  node: HardwareNode;
  index: number;
  width: number;
  height: number;
}

interface RankedEntry {
  entry: Entry;
  port: number;
  depth: number;
  receiverPort: number;
}

interface Cluster {
  id: string;
  controller?: Entry;
  receivers: RankedEntry[];
  runs: RankedEntry[];
  power: Entry[];
  members: Set<string>;
  order: number;
  mainId?: string;
}

interface Descendants {
  runs: Set<string>;
  controllers: Set<string>;
  receivers: Set<string>;
}

interface Box {
  width: number;
  height: number;
  positions: Map<string, XYPosition>;
}

function entrySize(node: HardwareNode, sizes: Record<string, Dimensions>, index: number): Entry {
  const measured = sizes[node.id];
  return {
    node,
    index,
    width: measured?.width ?? cardWidth(node.data),
    height: measured?.height ?? (node.data.kind === 'run' ? 124 : 142),
  };
}

function sortRanked(items: RankedEntry[]) {
  return [...items].sort((a, b) =>
    a.port - b.port
    || a.depth - b.depth
    || a.receiverPort - b.receiverPort
    || a.entry.index - b.entry.index);
}

function subtreeLayout(root: Entry, children: Map<string, Entry[]>, levelYs: number[]) {
  const positions = new Map<string, XYPosition>();
  const widths = new Map<string, number>();
  let bottom = 0;
  const widthOf = (entry: Entry, visiting = new Set<string>()): number => {
    const cached = widths.get(entry.node.id);
    if (cached !== undefined) return cached;
    if (visiting.has(entry.node.id)) return entry.width;
    visiting.add(entry.node.id);
    const branch = children.get(entry.node.id) ?? [];
    const branchWidth = branch.reduce((sum, child, index) => sum + (index ? TREE_GAP : 0) + widthOf(child, new Set(visiting)), 0);
    const width = Math.max(entry.width, branchWidth);
    widths.set(entry.node.id, width);
    return width;
  };
  const place = (entry: Entry, left: number, depth: number) => {
    const width = widthOf(entry);
    const y = levelYs[depth] ?? levelYs.at(-1) ?? 0;
    positions.set(entry.node.id, { x: left + (width - entry.width) / 2, y });
    bottom = Math.max(bottom, y + entry.height);
    let childLeft = left;
    for (const child of children.get(entry.node.id) ?? []) {
      const childWidth = widthOf(child);
      place(child, childLeft, depth + 1);
      childLeft += childWidth + TREE_GAP;
    }
  };
  const width = widthOf(root);
  place(root, 0, 0);
  return { width, bottom, positions };
}

function powerForestLayout(entries: Entry[], powerEdges: CableEdge[], origin: XYPosition): Box {
  const positions = new Map<string, XYPosition>();
  if (!entries.length) return { width: 0, height: 0, positions };
  const members = new Set(entries.map(entry => entry.node.id));
  const parent = new Map<string, string>();
  const children = new Map<string, Entry[]>();
  const byId = new Map(entries.map(entry => [entry.node.id, entry]));
  const incoming = new Map<string, CableEdge[]>();
  for (const edge of powerEdges) {
    if (!members.has(edge.source) || !members.has(edge.target)) continue;
    incoming.set(edge.target, [...(incoming.get(edge.target) ?? []), edge]);
  }
  for (const entry of entries) {
    const candidates = (incoming.get(entry.node.id) ?? [])
      .sort((a, b) => (byId.get(a.source)?.index ?? 0) - (byId.get(b.source)?.index ?? 0));
    const source = candidates[0]?.source;
    if (!source || source === entry.node.id) continue;
    // Break cycles deterministically by treating the lower-index endpoint as the root.
    let current = source;
    let cycle = false;
    const seen = new Set([entry.node.id]);
    while (!seen.has(current)) {
      seen.add(current);
      const next = parent.get(current);
      if (!next) break;
      if (next === entry.node.id) {
        cycle = true;
        break;
      }
      current = next;
    }
    if (!cycle) parent.set(entry.node.id, source);
  }
  for (const [child, source] of parent) {
    const childEntry = byId.get(child);
    const sourceEntry = byId.get(source);
    if (!childEntry || !sourceEntry) continue;
    children.set(source, [...(children.get(source) ?? []), childEntry]);
  }
  for (const list of children.values()) list.sort((a, b) => a.index - b.index);
  const depthOf = (entry: Entry, visiting = new Set<string>()): number => {
    if (visiting.has(entry.node.id)) return 0;
    visiting.add(entry.node.id);
    const source = parent.get(entry.node.id);
    const parentEntry = source ? byId.get(source) : undefined;
    return parentEntry ? depthOf(parentEntry, visiting) + 1 : 0;
  };
  const maxDepth = Math.max(0, ...entries.map(entry => depthOf(entry)));
  const levelHeights = Array.from({ length: maxDepth + 1 }, (_, depth) =>
    Math.max(...entries.filter(entry => depthOf(entry) === depth).map(entry => entry.height)));
  const levelYs: number[] = [];
  let y = origin.y;
  for (const height of levelHeights) {
    levelYs.push(y);
    y += height + ROW_GAP;
  }
  const roots = entries.filter(entry => !parent.has(entry.node.id));
  let left = origin.x;
  let height = 0;
  for (const root of roots) {
    const local = subtreeLayout(root, children, levelYs);
    for (const [id, position] of local.positions) {
      positions.set(id, { x: position.x + left, y: position.y });
    }
    height = Math.max(height, local.bottom - origin.y);
    left += local.width + TREE_GAP;
  }
  // Cyclic leftovers that were excluded by parent detection are appended as roots.
  for (const entry of entries.filter(item => !positions.has(item.node.id))) {
    const local = subtreeLayout(entry, children, levelYs);
    for (const [id, position] of local.positions) {
      if (!positions.has(id)) positions.set(id, { x: position.x + left, y: position.y });
    }
    height = Math.max(height, local.bottom - origin.y);
    left += local.width + TREE_GAP;
  }
  return { width: Math.max(0, left - origin.x - TREE_GAP), height, positions };
}

function bankLayout(cluster: Cluster, powerEdges: CableEdge[], origin: XYPosition): Box {
  const upper = new Map<string, XYPosition>();
  const power = powerForestLayout([...cluster.power].sort((a, b) => a.index - b.index), powerEdges, origin);
  for (const [id, position] of power.positions) upper.set(id, position);
  const powerRows = [...new Set([...power.positions.values()].map(position => position.y))].sort((a, b) => a - b);
  const dataY = powerRows[1] ?? origin.y;
  const dataStart = origin.x + power.width + (power.width ? COLUMN_GAP : 0);
  let dataLeft = dataStart;
  const dataEntries: Entry[] = [];
  if (cluster.controller) dataEntries.push(cluster.controller);
  dataEntries.push(...sortRanked(cluster.receivers).map(item => item.entry));
  let dataBottom = 0;
  for (const entry of dataEntries) {
    upper.set(entry.node.id, { x: dataLeft, y: dataY });
    dataBottom = Math.max(dataBottom, dataY + entry.height);
    dataLeft += entry.width + COLUMN_GAP;
  }
  const runs = sortRanked(cluster.runs).map(item => item.entry);
  const runWidth = runs.reduce((sum, entry, index) => sum + (index ? RUN_GAP : 0) + entry.width, 0);
  const dataRight = dataEntries.length ? dataLeft - COLUMN_GAP : dataStart;
  const upperWidth = Math.max(power.width, dataRight - origin.x);
  const upperShift = Math.max(0, (runWidth - upperWidth) / 2);
  const runLeft = origin.x + Math.max(0, (upperWidth - runWidth) / 2);
  const positions = new Map<string, XYPosition>();
  for (const [id, position] of upper) {
    positions.set(id, { x: position.x + upperShift, y: position.y });
  }
  const runY = Math.max(origin.y + power.height, dataBottom) + (power.height || dataEntries.length ? RUN_ROW_GAP : 0);
  let x = runLeft;
  for (const entry of runs) {
    positions.set(entry.node.id, { x, y: runY });
    x += entry.width + RUN_GAP;
  }
  const bottom = Math.max(origin.y + power.height, dataBottom, runY + Math.max(0, ...runs.map(entry => entry.height)));
  return { width: Math.max(upperWidth, runWidth), height: bottom - origin.y, positions };
}

function stackLayout(cluster: Cluster, powerEdges: CableEdge[], origin: XYPosition): Box {
  const positions = new Map<string, XYPosition>();
  const power = powerForestLayout([...cluster.power].sort((a, b) => a.index - b.index), powerEdges, origin);
  for (const [id, position] of power.positions) positions.set(id, position);
  let dataLeft = origin.x + power.width + (power.width ? COLUMN_GAP : 0);
  let dataRight = dataLeft;
  let dataY = origin.y;
  if (cluster.controller) {
    positions.set(cluster.controller.node.id, { x: dataLeft, y: dataY });
    dataRight = Math.max(dataRight, dataLeft + cluster.controller.width);
    dataY += cluster.controller.height + ROW_GAP;
  }
  const receivers = sortRanked(cluster.receivers).map(item => item.entry);
  if (receivers.length) {
    let receiverLeft = dataLeft;
    let receiverBottom = dataY;
    for (const entry of receivers) {
      positions.set(entry.node.id, { x: receiverLeft, y: dataY });
      receiverBottom = Math.max(receiverBottom, dataY + entry.height);
      receiverLeft += entry.width + COLUMN_GAP;
    }
    dataRight = Math.max(dataRight, receiverLeft - COLUMN_GAP);
    dataY = receiverBottom + ROW_GAP;
  }
  const runs = sortRanked(cluster.runs).map(item => item.entry);
  let runLeft = dataLeft;
  let runBottom = dataY;
  for (const entry of runs) {
    positions.set(entry.node.id, { x: runLeft, y: dataY });
    runBottom = Math.max(runBottom, dataY + entry.height);
    runLeft += entry.width + COLUMN_GAP;
  }
  dataRight = Math.max(dataRight, runLeft - COLUMN_GAP);
  const width = Math.max(power.width, dataRight - origin.x);
  const height = Math.max(power.height, runBottom - origin.y);
  return { width, height, positions };
}

/** Deterministically lays out the live diagram without changing any wiring. */
export function arrangeDiagram(
  nodes: HardwareNode[],
  edges: CableEdge[],
  sizes: Record<string, Dimensions>,
  mode: ArrangeMode,
): Record<string, XYPosition> {
  const entries = nodes.map((node, index) => entrySize(node, sizes, index));
  const byId = new Map(entries.map(entry => [entry.node.id, entry]));
  const mains = entries.filter(entry => entry.node.data.kind === 'mains');
  const controllers = entries.filter(entry => entry.node.data.kind === 'controller');
  const receivers = entries.filter(entry => entry.node.data.kind === 'receiver');
  const runs = entries.filter(entry => entry.node.data.kind === 'run');
  const powerCandidates = entries.filter(entry => ['psu', 'group', 'dedicated', 'distro', 'stepDown'].includes(entry.node.data.kind));
  const acEdges = edges.filter(edge => edge.data.kind === 'ac');
  const powerEdges = edges.filter(edge => edge.data.kind === 'power' && edge.data.injectionKey === undefined);
  const dataEdges = edges.filter(edge => edge.data.kind === 'data');
  const rj45Edges = edges.filter(edge => edge.data.kind === 'rj45');
  const incomingData = new Map<string, CableEdge[]>();
  const incomingPower = new Map<string, CableEdge[]>();
  const outgoingPower = new Map<string, CableEdge[]>();
  const incomingRj45 = new Map<string, CableEdge[]>();
  const incomingAc = new Map<string, CableEdge[]>();
  for (const edge of dataEdges) incomingData.set(edge.target, [...(incomingData.get(edge.target) ?? []), edge]);
  for (const edge of powerEdges) {
    incomingPower.set(edge.target, [...(incomingPower.get(edge.target) ?? []), edge]);
    outgoingPower.set(edge.source, [...(outgoingPower.get(edge.source) ?? []), edge]);
  }
  for (const edge of rj45Edges) incomingRj45.set(edge.target, [...(incomingRj45.get(edge.target) ?? []), edge]);
  for (const edge of acEdges) incomingAc.set(edge.target, [...(incomingAc.get(edge.target) ?? []), edge]);
  const bySourceOrder = (a: CableEdge, b: CableEdge) =>
    (byId.get(a.source)?.index ?? 0) - (byId.get(b.source)?.index ?? 0)
    || a.data.output - b.data.output
    || (byId.get(a.target)?.index ?? 0) - (byId.get(b.target)?.index ?? 0);
  for (const list of [incomingData, incomingPower, outgoingPower, incomingRj45, incomingAc].flatMap(map => [...map.values()])) list.sort(bySourceOrder);

  const descendantsMemo = new Map<string, Descendants>();
  const descendants = (id: string, visiting = new Set<string>()): Descendants => {
    const cached = descendantsMemo.get(id);
    if (cached) return cached;
    const result: Descendants = { runs: new Set(), controllers: new Set(), receivers: new Set() };
    descendantsMemo.set(id, result);
    if (visiting.has(id)) return result;
    visiting.add(id);
    const entry = byId.get(id);
    if (entry?.node.data.kind === 'run') result.runs.add(id);
    for (const edge of outgoingPower.get(id) ?? []) {
      const child = descendants(edge.target, visiting);
      child.runs.forEach(item => result.runs.add(item));
      child.controllers.forEach(item => result.controllers.add(item));
      child.receivers.forEach(item => result.receivers.add(item));
      const childEntry = byId.get(edge.target);
      if (childEntry?.node.data.kind === 'controller') result.controllers.add(edge.target);
      if (childEntry?.node.data.kind === 'receiver') result.receivers.add(edge.target);
    }
    return result;
  };

  const clusters: Cluster[] = controllers.map((entry, index) => ({
    id: entry.node.id,
    controller: entry,
    receivers: [],
    runs: [],
    power: [],
    members: new Set([entry.node.id]),
    order: index,
  }));
  const clusterByController = new Map(clusters.map(cluster => [cluster.controller!.node.id, cluster]));
  const receiverCluster = new Map<string, Cluster>();
  const receiverRank = new Map<string, { port: number; depth: number }>();
  for (const receiver of receivers) {
    let current = receiver.node.id;
    let depth = 0;
    let port = Number.MAX_SAFE_INTEGER / 4;
    const seen = new Set<string>();
    while (!seen.has(current)) {
      seen.add(current);
      const edge = (incomingRj45.get(current) ?? [])[0];
      if (!edge) break;
      const source = byId.get(edge.source);
      if (!source) break;
      if (source.node.data.kind === 'controller') {
        port = edge.data.output;
        current = source.node.id;
        break;
      }
      current = source.node.id;
      depth += 1;
    }
    const sender = receiver.node.data.senderId ? `controller:${receiver.node.data.senderId}` : undefined;
    const cluster = (sender ? clusterByController.get(sender) : undefined) ?? clusterByController.get(current);
    if (!cluster) continue;
    receiverCluster.set(receiver.node.id, cluster);
    receiverRank.set(receiver.node.id, { port, depth });
    cluster.members.add(receiver.node.id);
    cluster.receivers.push({ entry: receiver, port, depth, receiverPort: port });
  }

  const clusterRunIds = (cluster: Cluster) => new Set(cluster.runs.map(item => item.entry.node.id));
  const runCluster = new Map<string, Cluster>();
  const runRank = new Map<string, { port: number; depth: number; receiverPort: number }>();
  const assignRun = (run: Entry, cluster: Cluster, port: number, depth: number, receiverPort = 0) => {
    if (runCluster.has(run.node.id)) return;
    runCluster.set(run.node.id, cluster);
    runRank.set(run.node.id, { port, depth, receiverPort });
    cluster.members.add(run.node.id);
    cluster.runs.push({ entry: run, port, depth, receiverPort });
  };
  for (const run of runs) {
    let current = run.node.id;
    let depth = 0;
    const seen = new Set<string>();
    let root: CableEdge | undefined;
    while (!seen.has(current)) {
      seen.add(current);
      const incoming = (incomingData.get(current) ?? [])[0];
      if (!incoming) break;
      const source = byId.get(incoming.source);
      if (!source) break;
      if (source.node.data.kind !== 'run') {
        root = incoming;
        current = source.node.id;
        break;
      }
      current = source.node.id;
      depth += 1;
    }
    const sourceEntry = byId.get(current);
    if (!root || !sourceEntry) continue;
    const cluster = sourceEntry.node.data.kind === 'controller'
      ? clusterByController.get(sourceEntry.node.id)
      : receiverCluster.get(sourceEntry.node.id);
    if (!cluster) continue;
    assignRun(run, cluster, root.data.output, depth, sourceEntry.node.data.kind === 'receiver' ? receiverRank.get(sourceEntry.node.id)?.port ?? 0 : 0);
  }
  // Data chains whose root was reached after their downstream cards are completed by owner lookup.
  const owner = new Map<string, Cluster>();
  clusters.forEach(cluster => cluster.members.forEach(id => owner.set(id, cluster)));
  for (let changed = true; changed;) {
    changed = false;
    for (const run of runs) {
      if (runCluster.has(run.node.id)) continue;
      const incoming = [...(incomingData.get(run.node.id) ?? []), ...(incomingPower.get(run.node.id) ?? [])].sort(bySourceOrder);
      const source = incoming.map(edge => byId.get(edge.source)).find(Boolean);
      const cluster = source ? owner.get(source.node.id) : undefined;
      if (!source || !cluster) continue;
      const parentRank = runRank.get(source.node.id);
      assignRun(run, cluster, parentRank?.port ?? 1000000 + source.index, (parentRank?.depth ?? 0) + 1, parentRank?.receiverPort ?? 0);
      owner.set(run.node.id, cluster);
      changed = true;
    }
  }

  const scoreFor = (descendantsValue: Descendants, cluster: Cluster) => {
    const runsInCluster = clusterRunIds(cluster);
    const runScore = [...descendantsValue.runs].filter(id => runsInCluster.has(id)).length * 100;
    const controllerScore = cluster.controller && descendantsValue.controllers.has(cluster.controller.node.id) ? 20 : 0;
    const receiverScore = cluster.receivers.filter(item => descendantsValue.receivers.has(item.entry.node.id)).length * 10;
    return runScore + controllerScore + receiverScore;
  };
  for (const candidate of powerCandidates) {
    const value = descendants(candidate.node.id);
    let best: Cluster | undefined;
    let bestScore = 0;
    for (const cluster of clusters) {
      const score = scoreFor(value, cluster);
      if (score > bestScore) {
        best = cluster;
        bestScore = score;
      }
    }
    if (!best) continue;
    best.power.push(candidate);
    best.members.add(candidate.node.id);
    owner.set(candidate.node.id, best);
  }
  // A power-fed run whose data is disconnected joins the bank its supply primarily serves.
  for (let changed = true; changed;) {
    changed = false;
    for (const run of runs) {
      if (runCluster.has(run.node.id)) continue;
      const source = (incomingPower.get(run.node.id) ?? []).map(edge => byId.get(edge.source)).find(item => item && owner.has(item.node.id));
      if (!source) continue;
      const cluster = owner.get(source.node.id)!;
      assignRun(run, cluster, 1000000 + source.index, 0, 0);
      owner.set(run.node.id, cluster);
      changed = true;
    }
  }

  const ancestorMains = (id: string, visiting = new Set<string>()): Set<string> => {
    if (visiting.has(id)) return new Set();
    visiting.add(id);
    const result = new Set<string>();
    for (const edge of incomingAc.get(id) ?? []) result.add(edge.source);
    for (const edge of incomingPower.get(id) ?? []) {
      for (const source of ancestorMains(edge.source, visiting)) result.add(source);
    }
    return result;
  };
  const mainsIndex = new Map(mains.map((entry, index) => [entry.node.id, index]));
  for (const cluster of clusters) {
    const scores = new Map<string, number>();
    for (const id of cluster.members) {
      const value = descendants(id);
      const weight = Math.max(1, [...value.runs].filter(runId => cluster.members.has(runId)).length);
      for (const mainId of ancestorMains(id)) {
        scores.set(mainId, (scores.get(mainId) ?? 0) + weight + (byId.get(id)?.node.data.kind === 'controller' ? 20 : 0));
      }
    }
    let bestScore = 0;
    for (const [mainId, score] of scores) {
      if (!mainsIndex.has(mainId)) continue;
      if (score > bestScore || (score === bestScore && cluster.mainId !== undefined && (mainsIndex.get(mainId) ?? 0) < (mainsIndex.get(cluster.mainId) ?? 0))) {
        cluster.mainId = mainId;
        bestScore = score;
      }
    }
    cluster.mainId ??= mains[0]?.node.id;
  }

  const positions: Record<string, XYPosition> = {};
  const used = new Set<string>();
  const put = (id: string, position: XYPosition) => {
    if (!byId.has(id) || used.has(id)) return;
    used.add(id);
    positions[id] = position;
  };

  if (mode === 'circuit') {
    const assigned = new Set(clusters.flatMap(cluster => [...cluster.members]));
    const orphanByMain = new Map<string, Cluster>();
    const orphanFor = (mainId: string | undefined) => {
      const key = mainId ?? ORPHAN_MAIN;
      let cluster = orphanByMain.get(key);
      if (!cluster) {
        cluster = { id: `orphan:${key}`, receivers: [], runs: [], power: [], members: new Set(), order: Number.MAX_SAFE_INTEGER, mainId };
        orphanByMain.set(key, cluster);
      }
      return cluster;
    };
    const inferMain = (entry: Entry) => {
      const direct = (incomingAc.get(entry.node.id) ?? [])
        .map(edge => edge.source)
        .filter(id => mainsIndex.has(id))
        .sort((a, b) => mainsIndex.get(a)! - mainsIndex.get(b)!)[0];
      return direct ?? [...ancestorMains(entry.node.id)]
        .filter(id => mainsIndex.has(id))
        .sort((a, b) => mainsIndex.get(a)! - mainsIndex.get(b)!)[0];
    };
    const circuitClusters: Cluster[] = [];
    for (const cluster of clusters) {
      const split = new Map<string, Cluster>();
      const subBankFor = (id: string) => {
        const mainId = inferMain(byId.get(id)!) ?? cluster.mainId;
        const key = mainId ?? ORPHAN_MAIN;
        let subBank = split.get(key);
        if (!subBank) {
          subBank = { ...cluster, id: `${cluster.id}@${key}`, controller: undefined, receivers: [], runs: [], power: [], members: new Set(), mainId };
          split.set(key, subBank);
        }
        return subBank;
      };
      if (cluster.controller) {
        const subBank = subBankFor(cluster.controller.node.id);
        subBank.controller = cluster.controller;
        subBank.members.add(cluster.controller.node.id);
      }
      for (const item of cluster.receivers) {
        const subBank = subBankFor(item.entry.node.id);
        subBank.receivers.push(item);
        subBank.members.add(item.entry.node.id);
      }
      for (const item of cluster.runs) {
        const subBank = subBankFor(item.entry.node.id);
        subBank.runs.push(item);
        subBank.members.add(item.entry.node.id);
      }
      for (const entry of cluster.power) {
        const subBank = subBankFor(entry.node.id);
        subBank.power.push(entry);
        subBank.members.add(entry.node.id);
      }
      circuitClusters.push(...split.values());
    }
    for (const entry of entries) {
      if (assigned.has(entry.node.id) || entry.node.data.kind === 'mains' || entry.node.data.kind === 'controller') continue;
      const mainId = inferMain(entry);
      const cluster = orphanFor(mainId);
      cluster.members.add(entry.node.id);
      if (entry.node.data.kind === 'run') cluster.runs.push({ entry, port: 1000000 + entry.index, depth: 0, receiverPort: 0 });
      else if (entry.node.data.kind === 'receiver') cluster.receivers.push({ entry, port: 1000000 + entry.index, depth: 0, receiverPort: 0 });
      else cluster.power.push(entry);
    }
    const sectionClusters = new Map<number, Cluster[]>();
    for (const cluster of circuitClusters) {
      const index = mainsIndex.get(cluster.mainId ?? '') ?? 0;
      sectionClusters.set(index, [...(sectionClusters.get(index) ?? []), cluster]);
    }
    for (const cluster of orphanByMain.values()) {
      const index = mainsIndex.get(cluster.mainId ?? '') ?? 0;
      sectionClusters.set(index, [...(sectionClusters.get(index) ?? []), cluster]);
    }
    let y = 0;
    const sectionCount = Math.max(mains.length, 1);
    for (let section = 0; section < sectionCount; section += 1) {
      const main = mains[section];
      let sectionHeight = 0;
      if (main) {
        put(main.node.id, { x: 0, y });
        sectionHeight = main.height + HEADER_GAP;
      }
      let x = 0;
      let banksHeight = 0;
      for (const cluster of sectionClusters.get(section) ?? []) {
        const box = bankLayout(cluster, powerEdges, { x, y: y + sectionHeight });
        for (const [id, position] of box.positions) put(id, position);
        banksHeight = Math.max(banksHeight, box.height);
        x += box.width + BANK_GAP;
      }
      sectionHeight += banksHeight;
      y += sectionHeight + SECTION_GAP;
    }
  } else {
    let x = 0;
    let headerHeight = 0;
    for (const main of mains) {
      put(main.node.id, { x, y: 0 });
      headerHeight = Math.max(headerHeight, main.height);
      x += main.width + COLUMN_GAP;
    }
    let y = headerHeight ? headerHeight + HEADER_GAP : 0;
    for (const cluster of clusters) {
      const box = stackLayout(cluster, powerEdges, { x: 0, y });
      for (const [id, position] of box.positions) put(id, position);
      y += box.height + SECTION_GAP;
    }
    const assigned = new Set(clusters.flatMap(cluster => [...cluster.members]));
    const orphan: Cluster = { id: 'orphan', receivers: [], runs: [], power: [], members: new Set(), order: Number.MAX_SAFE_INTEGER };
    for (const entry of entries) {
      if (assigned.has(entry.node.id) || entry.node.data.kind === 'mains' || entry.node.data.kind === 'controller') continue;
      orphan.members.add(entry.node.id);
      if (entry.node.data.kind === 'run') orphan.runs.push({ entry, port: 1000000 + entry.index, depth: 0, receiverPort: 0 });
      else if (entry.node.data.kind === 'receiver') orphan.receivers.push({ entry, port: 1000000 + entry.index, depth: 0, receiverPort: 0 });
      else orphan.power.push(entry);
    }
    if (orphan.members.size) {
      const box = stackLayout(orphan, powerEdges, { x: 0, y });
      for (const [id, position] of box.positions) put(id, position);
      y += box.height;
    }
  }

  // Any unexpected or disconnected card remains present and deterministic.
  let orphanX = 0;
  let orphanY = Math.max(0, ...Object.values(positions).map(position => position.y)) + SECTION_GAP;
  for (const entry of entries) {
    if (used.has(entry.node.id)) continue;
    put(entry.node.id, { x: orphanX, y: orphanY });
    orphanX += entry.width + COLUMN_GAP;
  }
  return positions;
}
