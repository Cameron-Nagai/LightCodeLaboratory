import { isBusBar } from './busBar';
import type { DcGroundNodeId, DcGroundPair, DcGroundTopology, Project } from '../types/models';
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
