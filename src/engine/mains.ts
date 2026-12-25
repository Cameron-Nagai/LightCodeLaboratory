import type { AcMain, Project } from '../types/models';
import { lightingTitles } from './lighting';
import { isNetworkDevice } from '../types/lighting';
import type { DistroPlan, PsuGroupPlan, PsuInstancePlan } from './powerPlan';
import { calculateMainsSummary, type MainsSummary } from './powerPlan';

export interface MainsFeed {
  key: string;
  label: string;
  dcWatts: number;
  mainId?: string;
  inheritedMainsKey?: string;
  runIds: string[];
  model?: string;
  acVa?: number;
}

const psuOrder = new Intl.Collator('en', { numeric: true });

function sequenceSupplies(project: Project, mains: AcMain[], allocation: Map<MainsFeed, number>,
  packed: { capacity: number; loadVa: number }[], apparentVa: (feed: MainsFeed) => number) {
  // Keep slot counts and voltage boundaries. Never raise peak utilization
  // or move a feed with cable settings tied to its specific endpoints.
  const peak = Math.max(...packed.map(c => c.loadVa / c.capacity));
  const groups = new Map<string, MainsFeed[]>();
  for (const [feed, index] of allocation) {
    if (!feed.key.startsWith('instance:')) continue;
    const cable = JSON.stringify([`mains:${mains[index].id}`, feed.key.replace(/^instance:/, 'psu:'), 'ac', null]);
    if (project.cableLengthsMeters?.[cable] !== undefined || project.cableGauges?.[cable] !== undefined) continue;
    const key = JSON.stringify([mains[index].voltage, feed.model]);
    const group = groups.get(key) ?? [];
    group.push(feed);
    groups.set(key, group);
  }
  const orderedSlots = (feeds: MainsFeed[]) => feeds.map(feed => allocation.get(feed)!).sort((a, b) => a - b);
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => psuOrder.compare(a.label, b.label));
    const slots = orderedSlots(group);
    const loads = packed.map(c => c.loadVa);
    group.forEach((feed, i) => {
      loads[allocation.get(feed)!] -= apparentVa(feed);
      loads[slots[i]] += apparentVa(feed);
    });
    if (peak <= 1 && loads.every((va, i) => va <= packed[i].capacity * peak + 1e-9)) {
      group.forEach((feed, i) => allocation.set(feed, slots[i]));
      packed.forEach((c, i) => { c.loadVa = loads[i]; });
      continue;
    }
    // Equal loads can always trade slots without changing any breaker load.
    const byWatts = new Map<number, MainsFeed[]>();
    for (const feed of group) {
      const equal = byWatts.get(feed.dcWatts) ?? [];
      equal.push(feed);
      byWatts.set(feed.dcWatts, equal);
    }
    for (const equal of byWatts.values()) {
      const indices = orderedSlots(equal);
      equal.forEach((feed, i) => allocation.set(feed, indices[i]));
    }
  }
}

export interface MainsPlan {
  circuits: (AcMain & MainsSummary)[];
  feeds: MainsFeed[];
  acWatts: number;
  hasRatedVa: boolean;
  overloaded: boolean;
  loadPercent: number;
  circuitsNeeded: number;
  /** Additional preferred-spec circuits automatic mains mode would materialize so every
      auto-assigned feed fits within the continuous limit; 0 when configured circuits suffice. */
  autoCircuitsNeeded: number;
}

/** Returns configured AC mains, synthesizing the legacy single-main project fields when needed. */
export function projectMains(project: Project): AcMain[] {
  return project.acMains?.length ? project.acMains : [{
    id: 'ac',
    name: 'Mains AC Supply',
    voltage: project.mainsVoltage,
    breakerRatingAmps: project.breakerRatingAmps,
  }];
}

export function isNetworkAcFeed(key: string) {
  return isNetworkDevice(key.split(':', 1)[0]);
}

function needsExplicitAuto(key: string) {
  return key.startsWith('auto-unit:') || isNetworkAcFeed(key);
}

export function configuredMainSource(project: Project, { key, inheritedMainsKey }: Pick<MainsFeed, 'key' | 'inheritedMainsKey'>): string {
  const saved = (id: string) => project.disconnectedMains?.includes(id) ? 'off' : project.mainsAssignments?.[id];
  // Gateways in older diagrams had signal ports only. Never invent a mains cable.
  return saved(key) ?? (inheritedMainsKey ? saved(inheritedMainsKey) : undefined) ?? (isNetworkAcFeed(key) ? 'off' : 'auto');
}

/** Sets a single AC feed, preserving the current policy of any other physical modules. */
export function setMainSource(project: Project, key: string, mode: string, feeds: readonly MainsFeed[] = []): Partial<Project> {
  const disconnectedMains = new Set(project.disconnectedMains ?? []);
  const mainsAssignments = { ...(project.mainsAssignments ?? {}) };
  const write = (feedKey: string, value: string, keepAuto: boolean) => {
    disconnectedMains.delete(feedKey);
    delete mainsAssignments[feedKey];
    if (value === 'off') disconnectedMains.add(feedKey);
    else if (value !== 'auto' || keepAuto) mainsAssignments[feedKey] = value;
  };
  for (const feed of feeds) {
    if (feed.inheritedMainsKey !== key || disconnectedMains.has(feed.key) || mainsAssignments[feed.key] !== undefined) continue;
    write(feed.key, configuredMainSource(project, feed), true);
  }
  write(key, mode, needsExplicitAuto(key));
  return {
    disconnectedMains: disconnectedMains.size ? [...disconnectedMains] : undefined,
    mainsAssignments: Object.keys(mainsAssignments).length ? mainsAssignments : undefined,
  };
}

/** Applies edited mains while keeping legacy fields synchronized and cleaning stale references. */
export function editMains(project: Project, mains: AcMain[]): Partial<Project> {
  if (mains.length === 0) return {};
  const liveIds = new Set(mains.map((main) => main.id));
  const mainsAssignments = Object.fromEntries(Object.entries(project.mainsAssignments ?? {}).flatMap(([key, mainId]) =>
    liveIds.has(mainId) ? [[key, mainId]] : needsExplicitAuto(key) ? [[key, 'auto']] : []));
  const diagramPositions = Object.fromEntries(Object.entries(project.diagramPositions ?? {}).filter(([key]) => {
    if (!key.startsWith('mains:')) return true;
    return liveIds.has(key.slice(6));
  }));
  const first = mains[0];
  return {
    acMains: mains,
    mainsVoltage: first.voltage,
    breakerRatingAmps: first.breakerRatingAmps,
    mainsAssignments: Object.keys(mainsAssignments).length ? mainsAssignments : undefined,
    diagramPositions: Object.keys(diagramPositions).length ? diagramPositions : undefined,
  };
}

/** Creates a mains entry and project patch in one store update so drag/drop can place it immediately. */
export function appendAcMain(project: Project): { id: string; patch: Partial<Project> } {
  const existing = projectMains(project);
  const first = existing[0];
  const usedNames = new Set(existing.map((candidate) => candidate.name));
  let suffix = existing.length + 1;
  while (usedNames.has(`AC mains ${suffix}`)) suffix += 1;
  const main: AcMain = {
    id: crypto.randomUUID(),
    autoGenerated: false,
    name: `AC mains ${suffix}`,
    voltage: first.voltage,
    breakerRatingAmps: first.breakerRatingAmps,
  };
  return { id: main.id, patch: editMains(project, [...existing, main]) };
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

/** Assigns diagram supplies to configured AC mains and computes each circuit independently. */
export function calculateMainsPlan(
  project: Project,
  psuGroups: PsuGroupPlan[],
  psuInstancePlans: PsuInstancePlan[],
  distroPlans: DistroPlan[],
  controllerFeeds: MainsFeed[] = [],
): MainsPlan {
  const distroPlanById = new Map(distroPlans.map((plan) => [plan.distro.id, plan]));
  const feeds: MainsFeed[] = [
    ...psuInstancePlans.map((instance) => ({
      key: `instance:${instance.psu.id}`,
      label: instance.psu.label,
      dcWatts: instance.totalWatts,
      runIds: unique([...instance.directRunIds, ...instance.stepDownRunIds, ...instance.fedDistroIds.flatMap((id) => distroPlanById.get(id)?.runIds ?? [])]),
      model: instance.product?.modelNumber,
    })),
    ...psuGroups.filter((group) => group.powerSupply).map((group) => {
      const base = group.module?.groupId ?? group.groupId;
      const label = base.startsWith('manual:') ? `Manual group ${base.slice(7)}` : `Automatic ${group.voltage ?? 'mixed-voltage'}V supply`;
      return {
        key: group.groupId,
        inheritedMainsKey: base === group.groupId ? undefined : base,
        label: group.module ? `${label} ${group.module.index}` : label,
        dcWatts: group.groupWatts,
        runIds: unique([...group.runIds, ...group.fedDistroIds.flatMap((id) => distroPlanById.get(id)?.runIds ?? [])]),
        model: group.powerSupply?.modelNumber,
      };
    }),
    ...distroPlans.filter((plan) => plan.distro.psuProductId && !plan.distro.psuInstanceId).map((plan) => ({
      key: `distro:${plan.distro.id}`,
      label: `${plan.distro.label} supply`,
      dcWatts: plan.totalWatts,
      runIds: plan.runIds,
      model: plan.powerSupply?.modelNumber,
    })),
    ...controllerFeeds,
    ...(project.lightingModules ?? []).flatMap(module => module.kind !== 'pwmLed' && module.kind !== 'decoder' ? [{
      key: `${module.kind}:${module.id}`, label: module.label, model: lightingTitles[module.kind],
      dcWatts: 0, acVa: module.acVa, runIds: [],
    }] : []),
  ];
  const apparentVa = (feed: MainsFeed): number => feed.dcWatts / project.assumptions.psuEfficiency + (feed.acVa ?? 0);

  const mains = projectMains(project);
  const liveMainIds = new Set(mains.map((main) => main.id));
  const assigned = new Map<string, MainsFeed[]>(mains.map((main) => [main.id, []]));
  for (const feed of feeds) {
    const configured = configuredMainSource(project, feed);
    const manual = configured === 'auto' && project.powerOverride ? project.powerOverride.mains[feed.key] : configured;
    if (manual !== 'off' && manual !== 'auto' && liveMainIds.has(manual)) {
      feed.mainId = manual;
      assigned.get(manual)?.push(feed);
    }
  }

  const automatic = project.powerOverride ? [] : feeds.filter((feed) => !feed.mainId && configuredMainSource(project, feed) !== 'off');
  const balance = project.assumptions.autoMainsEnabled === true;
  if (balance) automatic.sort((a, b) => apparentVa(b) - apparentVa(a));
  const manualCircuitStates = mains.map((main) => {
    const manualFeeds = assigned.get(main.id) ?? [];
    return {
      capacity: main.voltage * main.breakerRatingAmps * project.assumptions.breakerMaxLoadFactor,
      loadVa: manualFeeds.reduce((sum, feed) => sum + apparentVa(feed), 0),
      count: manualFeeds.length,
    };
  });
  const circuitStates = () => manualCircuitStates.map((circuit) => ({ ...circuit }));
  const packAutomatic = (
    circuits: { capacity: number; loadVa: number; count: number }[],
    options: { assign?: (feed: MainsFeed, index: number) => void; spawnCapacity?: number; firstFit?: boolean },
  ) => {
    let cursor = 0;
    for (const feed of automatic) {
      const va = apparentVa(feed);
      let forwardFit = -1;
      let earlierFit = -1;
      let fallbackIndex = -1;
      let fallbackProjected = Number.POSITIVE_INFINITY;
      let fallbackCount = 0;
      circuits.forEach((circuit, index) => {
        const projected = (circuit.loadVa + va) / circuit.capacity;
        if (fallbackIndex < 0
          || projected < fallbackProjected - 1e-9
          || (Math.abs(projected - fallbackProjected) <= 1e-9 && circuit.count < fallbackCount)) {
          fallbackIndex = index;
          fallbackProjected = projected;
          fallbackCount = circuit.count;
        }
        if (projected <= 1 + 1e-9) {
          if (index >= cursor) {
            if (forwardFit < 0) forwardFit = index;
          } else if (earlierFit < 0) {
            earlierFit = index;
          }
        }
      });
      // The lowest projected utilization accounts for different breaker sizes and pinned loads.
      let selected = options.firstFit ? (earlierFit >= 0 ? earlierFit : forwardFit)
        : balance ? (fallbackProjected <= 1 + 1e-9 ? fallbackIndex : -1)
        : forwardFit >= 0 ? forwardFit : earlierFit;
      if (selected >= 0) {
        if (forwardFit >= 0) cursor = selected;
      } else if (options.spawnCapacity !== undefined && va / options.spawnCapacity <= 1 + 1e-9) {
        return true;
      } else {
        selected = fallbackIndex;
      }
      if (selected < 0) continue;
      circuits[selected].loadVa += va;
      circuits[selected].count += 1;
      options.assign?.(feed, selected);
    }
    return false;
  };

  // Balancing can fragment spare capacity. Try first-fit decreasing before adding a breaker.
  const needsFirstFit = (states: ReturnType<typeof circuitStates>) => {
    if (!project.optimizeAutoPower || !balance || states.length < 2) return false;
    const fails = (firstFit: boolean) => packAutomatic(states.map(state => ({ ...state })), {
      firstFit, spawnCapacity: Infinity,
    });
    return fails(false) && !fails(true);
  };
  const allocation = new Map<MainsFeed, number>();
  const packed = circuitStates();
  packAutomatic(packed, {
    firstFit: needsFirstFit(manualCircuitStates),
    assign: (feed, index) => allocation.set(feed, index),
  });
  if (balance && mains.length > 1) sequenceSupplies(project, mains, allocation, packed, apparentVa);
  for (const [feed, index] of allocation) {
    feed.mainId = mains[index].id;
    assigned.get(feed.mainId)?.push(feed);
  }

  // Replay after each simulated spawn: extra capacity changes earlier assignments.
  const preferredCapacity = (project.assumptions.autoMainsVoltage ?? project.mainsVoltage)
    * (project.assumptions.autoMainsBreakerAmps ?? project.breakerRatingAmps) * project.assumptions.breakerMaxLoadFactor;
  let autoCircuitsNeeded = 0;
  for (;;) {
    const candidateCircuits = [
      ...circuitStates(),
      ...Array.from({ length: autoCircuitsNeeded }, () => ({ capacity: preferredCapacity, loadVa: 0, count: 0 })),
    ];
    if (needsFirstFit(candidateCircuits) || !packAutomatic(candidateCircuits, { spawnCapacity: preferredCapacity })) break;
    autoCircuitsNeeded += 1;
  }

  const circuits = mains.map((main) => {
    const mainFeeds = assigned.get(main.id) ?? [];
    const dcWatts = mainFeeds.reduce((sum, feed) => sum + feed.dcWatts, 0);
    const ratedVa = mainFeeds.reduce((sum, feed) => sum + (feed.acVa ?? 0), 0);
    return {
      ...calculateMainsSummary(dcWatts, {
        ...project,
        mainsVoltage: main.voltage,
        breakerRatingAmps: main.breakerRatingAmps,
      }, ratedVa),
      ...main,
    };
  });
  return {
    circuits,
    feeds: feeds.map((feed) => ({ ...feed })),
    acWatts: circuits.reduce((sum, circuit) => sum + circuit.acWatts, 0),
    hasRatedVa: circuits.some((circuit) => circuit.hasRatedVa),
    overloaded: circuits.some((circuit) => circuit.overloaded),
    loadPercent: circuits.reduce((max, circuit) => Math.max(max, circuit.loadPercent), 0),
    circuitsNeeded: circuits.reduce((sum, circuit) => sum + circuit.circuitsNeeded, 0),
    autoCircuitsNeeded,
  };
}
