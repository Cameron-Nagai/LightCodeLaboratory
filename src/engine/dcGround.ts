import { barSettings, barSource, isBusBar, negativeBar, positiveBar, trimPixelGrounds } from './busBar';
import { pixelGroundPortCount } from './controllerPower';
import { groundPin, pixelSignalSource } from './groundLinks';
import type { DcGroundNodeId, DcGroundPair, DcGroundTopology, Libraries, Project, ProjectController, ProjectReceiver } from '../types/models';
import type { CommonGroundGroup, DistroPlan, PsuGroupPlan, PsuInstancePlan } from './powerPlan';

interface GroundDevices {
  psuGroups: PsuGroupPlan[];
  psuInstancePlans: PsuInstancePlan[];
  distroPlans: DistroPlan[];
}

export interface DcGroundBond {
  terminals: DcGroundPair;
  automatic: boolean;
}

export function dcGroundPair(a: DcGroundNodeId, b: DcGroundNodeId): DcGroundPair {
  return a < b ? [a, b] : [b, a];
}

export function dcGroundPairId([a, b]: DcGroundPair): string {
  return JSON.stringify(dcGroundPair(a, b));
}

export function withoutDcGroundBonds(project: Project, ...removed: DcGroundNodeId[]): Pick<Project, 'dcGroundBonds'> {
  const bonds = project.dcGroundBonds?.filter(pair => !removed.some(node => pair.includes(node)));
  return bonds?.length === project.dcGroundBonds?.length ? {} : { dcGroundBonds: bonds?.length ? bonds : undefined };
}

/** Keep virtual supplies and boards, but release sockets when their hardware is removed. */
export function pruneGroundLinks(before: Project, next: Project, libraries: Libraries): Project {
  const boardsChanged = before.controllers !== next.controllers;
  const distrosChanged = before.distros !== next.distros;
  if (!boardsChanged && !distrosChanged && !next.groundLinks?.length) return next;
  const survives = (node: string, handle: string): boolean => {
    const id = node.slice(node.indexOf(':') + 1);
    const pin = groundPin(handle);
    switch (node.split(':')[0]) {
      case 'distro': {
        const board = next.distros.find(d => d.id === id);
        const old = before.distros.find(d => d.id === id);
        if (!board) return !old;
        if (board.distroLibraryId === positiveBar || (old && isBusBar(old.distroLibraryId) !== isBusBar(board.distroLibraryId))) return false;
        if (board.distroLibraryId === negativeBar) return pin > 0 && pin < barSettings(board).terminals;
        return pin <= (libraries.distros.find(d => d.id === board.distroLibraryId)?.outputCount ?? 0);
      }
      case 'controller': {
        const controller = next.controllers.find(c => c.id === id);
        return !!controller && pin <= pixelGroundPortCount(libraries.controllers.find(p => p.id === controller.controllerLibraryId));
      }
      case 'dedicated': return next.distros.some(d => d.id === id && d.psuProductId && !d.psuInstanceId);
      case 'psu': return !before.psus.some(p => p.id === id) || next.psus.some(p => p.id === id);
      case 'stepDown': return !before.stepDowns?.some(s => s.id === id) || !!next.stepDowns?.some(s => s.id === id);
      case 'run': return next.runs.some(r => r.id === id);
      case 'receiver': return next.controllers.some(c => c.receivers?.some(r =>
        r.id === id && pin <= pixelGroundPortCount(libraries.receivers.find(p => p.id === r.receiverProductId))));
      case 'decoder': return !!next.lightingModules?.some(m => m.id === id && m.kind === 'decoder');
      default: return true;
    }
  };
  // A model or mode change can replace a receiver without changing its id.
  // Keep leads on surviving physical pins, including when moving between senders.
  if (boardsChanged) {
    if (next.runs.some(r => r.pixelSignalGround)) {
      next = { ...next, runs: next.runs.map(run => {
        const ground = run.pixelSignalGround;
        return ground && !survives(pixelSignalSource(ground), `gnd:${ground.port}`) ? { ...run, pixelSignalGround: undefined } : run;
      }) };
    }
    if (next.distros.some(d => d.busBar?.returns)) {
      next = { ...next, distros: next.distros.map(d => trimPixelGrounds(d, survives)) };
    }
  }
  if ((boardsChanged || distrosChanged) && next.controllers.some(c => c.distroGrounds || c.receivers?.some(r => r.distroGrounds))) {
    const trim = <T extends ProjectController | ProjectReceiver>(board: T): T => {
      if (!board.distroGrounds) return board;
      const node = `${'receiverProductId' in board ? 'receiver' : 'controller'}:${board.id}`;
      const entries = Object.entries(board.distroGrounds);
      const kept = entries.filter(([port, { distroId, output }]) => survives(node, `gnd:${port}`)
        && survives(`distro:${distroId}`, output ? `gnd:${output}` : 'gnd'));
      return kept.length === entries.length ? board : { ...board, distroGrounds: kept.length ? Object.fromEntries(kept) : undefined };
    };
    next = { ...next, controllers: next.controllers.map(c => {
      const controller = trim(c);
      return c.receivers?.some(r => r.distroGrounds) ? { ...controller, receivers: c.receivers.map(trim) } : controller;
    }) };
  }
  if (!next.groundLinks?.length) return next;
  const links = next.groundLinks.filter(l => survives(l.source, l.sourceHandle) && survives(l.target, l.targetHandle));
  return links.length === next.groundLinks.length ? next : { ...next, groundLinks: links.length ? links : undefined };
}

export function planDcGroundBonds(
  project: Project,
  power: GroundDevices,
  topology: DcGroundTopology,
  groups: CommonGroundGroup[],
  participatingPsuIds: string[],
  participatingDistroIds: string[],
) {
  const supplyNodes = new Map<string, DcGroundNodeId>();
  for (const item of power.psuInstancePlans) {
    if (item.product) supplyNodes.set(`instance:${item.psu.id}`, `psu:${item.psu.id}`);
  }
  for (const group of power.psuGroups) {
    if (group.powerSupply) supplyNodes.set(group.groupId, `group:${group.groupId}`);
  }
  for (const stepDown of project.stepDowns ?? []) {
    supplyNodes.set(`stepDown:${stepDown.id}`, `stepDown:${stepDown.id}`);
  }
  for (const { distro, product, powerSupply } of power.distroPlans) {
    if (product && !distro.psuInstanceId && distro.psuProductId && powerSupply) {
      supplyNodes.set(`distro:${distro.id}`, `dedicated:${distro.id}`);
    }
  }
  const distroNodes = new Map<string, DcGroundNodeId>();
  for (const { distro, product } of power.distroPlans) {
    if (product && !isBusBar(distro.distroLibraryId)) distroNodes.set(distro.id, `distro:${distro.id}`);
  }
  const dcGroundNodes = [...supplyNodes.values(), ...distroNodes.values()];
  const validNodes = new Set(dcGroundNodes);
  const validPsuIds = participatingPsuIds.filter(id => supplyNodes.has(id) && !id.startsWith('stepDown:'));
  const validDistroIds = participatingDistroIds.filter(id => distroNodes.has(id));
  const psuTerminals = validPsuIds.map(id => supplyNodes.get(id)!);
  const distroTerminals = validDistroIds.map(id => distroNodes.get(id)!);
  const bonds = new Map<string, DcGroundBond>();
  const addBond = (a: DcGroundNodeId, b: DcGroundNodeId, automatic: boolean) => {
    if (a === b || !validNodes.has(a) || !validNodes.has(b)) return;
    const terminals = dcGroundPair(a, b);
    bonds.set(dcGroundPairId(terminals), { terminals, automatic });
  };
  const automaticTerminals = topology === 'bridge_psu' ? psuTerminals : topology === 'bridge_distro' ? distroTerminals : [];
  automaticTerminals.forEach((terminal, index) => {
    if (index > 0) addBond(automaticTerminals[index - 1], terminal, true);
  });
  // Last write wins for display only: an explicit bond is editable even when also planned.
  for (const [a, b] of project.dcGroundBonds ?? []) addBond(a, b, false);

  // Check actual terminal continuity, including each distro's upstream return. This
  // never modifies supply allocation. An open or redirected return doesn't bond its PSU.
  const parents = new Map<DcGroundNodeId, DcGroundNodeId>();
  const rootOf = (node: DcGroundNodeId) => {
    let root = node;
    while (parents.has(root)) root = parents.get(root)!;
    return root;
  };
  const join = (a: DcGroundNodeId, b: DcGroundNodeId) => {
    const root = rootOf(a);
    const targetRoot = rootOf(b);
    if (root !== targetRoot) parents.set(root, targetRoot);
  };
  for (const { distro, autoPsu } of power.distroPlans) {
    const terminal = distroNodes.get(distro.id);
    if (!terminal) continue;
    const sourceId = distro.psuInstanceId ? `instance:${distro.psuInstanceId}`
      : distro.psuProductId ? `distro:${distro.id}` : autoPsu?.groupId;
    const supplyNode = sourceId !== undefined ? supplyNodes.get(sourceId) : undefined;
    if (!supplyNode) continue;
    const override = project.dcReturns?.[JSON.stringify([terminal, null])];
    const returnNode = override === undefined ? supplyNode : override as DcGroundNodeId | null;
    if (returnNode && validNodes.has(returnNode)) join(terminal, returnNode);
  }
  for (const bond of bonds.values()) join(...bond.terminals);
  // A bar is a common conductor even before its upstream return is fitted.
  const terminals = new Map<string, DcGroundNodeId>(dcGroundNodes.map(node => [node, node]));
  const outputs = new Map<string, number>();
  for (const { distro, product } of power.distroPlans) {
    const node = `distro:${distro.id}` as const;
    if (distro.distroLibraryId === negativeBar) terminals.set(node, node);
    if (product) outputs.set(node, product.outputCount);
  }
  for (const { distro } of power.distroPlans) {
    if (distro.distroLibraryId !== negativeBar) continue;
    const upstream = terminals.get(barSource(distro) ?? '');
    if (upstream) join(`distro:${distro.id}`, upstream);
  }
  for (const link of project.groundLinks ?? []) {
    const a = terminals.get(link.source), b = terminals.get(link.target);
    if (a && b && groundPin(link.sourceHandle) <= (outputs.get(a) ?? 0)
      && groundPin(link.targetHandle) <= (outputs.get(b) ?? 0)) join(a, b);
  }
  const busbarTerminals = topology === 'busbar_psu' ? psuTerminals : topology === 'busbar_distro' ? distroTerminals : [];
  busbarTerminals.forEach((terminal, index) => {
    if (index > 0) join(busbarTerminals[0], terminal);
  });
  const unbondedGroups = groups.filter(group => {
    const terminals = [
      ...group.psuSourceIds.map(id => supplyNodes.get(id)),
      ...group.distroIds.flatMap(id => distroNodes.get(id) ?? []),
    ];
    const [first] = terminals;
    return !first || terminals.some(node => !node || rootOf(node) !== rootOf(first));
  });
  return {
    dcGroundNodes,
    bonds: [...bonds.values()],
    unbondedGroups,
    participatingPsuIds: validPsuIds,
    participatingDistroIds: validDistroIds,
  };
}
