import type { AcMain, Project } from '../types/models';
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

export function configuredMainSource(project: Project, { key, inheritedMainsKey }: Pick<MainsFeed, 'key' | 'inheritedMainsKey'>): string {
  const saved = (id: string) => project.disconnectedMains?.includes(id) ? 'off' : project.mainsAssignments?.[id];
  return saved(key) ?? (inheritedMainsKey ? saved(inheritedMainsKey) : undefined) ?? 'auto';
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
  write(key, mode, key.startsWith('auto-unit:'));
  return {
    disconnectedMains: disconnectedMains.size ? [...disconnectedMains] : undefined,
    mainsAssignments: Object.keys(mainsAssignments).length ? mainsAssignments : undefined,
  };
}

/** Applies edited mains while keeping legacy fields synchronized and cleaning stale references. */
export function editMains(project: Project, mains: AcMain[]): Partial<Project> {
  if (mains.length === 0) return {};
  const liveIds = new Set(mains.map((main) => main.id));
  const mainsAssignments = Object.fromEntries(Object.entries(project.mainsAssignments ?? {}).flatMap(([key, mainId]) => liveIds.has(mainId) ? [[key, mainId]] : key.startsWith('auto-unit:') ? [[key, 'auto']] : []));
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
  ];
  const apparentVa = (feed: MainsFeed): number => feed.dcWatts / project.assumptions.psuEfficiency + (feed.acVa ?? 0);

  const mains = projectMains(project);
  const liveMainIds = new Set(mains.map((main) => main.id));
  const assigned = new Map<string, MainsFeed[]>(mains.map((main) => [main.id, []]));
  for (const feed of feeds) {
    const manual = configuredMainSource(project, feed);
    if (manual !== 'off' && manual !== 'auto' && liveMainIds.has(manual)) {
      feed.mainId = manual;
      assigned.get(manual)?.push(feed);
    }
  }

  const manualLoadByMain = new Map<string, number>();
  for (const feed of feeds) {
    if (!feed.mainId) continue;
    manualLoadByMain.set(feed.mainId, (manualLoadByMain.get(feed.mainId) ?? 0) + apparentVa(feed));
  }
  const automatic = feeds
    .filter((feed) => !feed.mainId && configuredMainSource(project, feed) !== 'off')
    .sort((a, b) => apparentVa(b) - apparentVa(a) || a.key.localeCompare(b.key));
  for (const feed of automatic) {
    let bestIndex = -1;
    let bestScore = Number.POSITIVE_INFINITY;
    let bestCount = 0;
    mains.forEach((main, index) => {
      const current = assigned.get(main.id) ?? [];
      const assignedDc = current.reduce((sum, candidate) => sum + apparentVa(candidate), 0);
      const projected = (assignedDc + apparentVa(feed)) / (main.voltage * main.breakerRatingAmps * project.assumptions.breakerMaxLoadFactor);
      const better = bestIndex < 0
        || projected < bestScore - 1e-9
        || (Math.abs(projected - bestScore) <= 1e-9 && current.length < bestCount);
      if (better) {
        bestIndex = index;
        bestScore = projected;
        bestCount = current.length;
      }
    });
    const best = mains[bestIndex];
    if (!best) continue;
    feed.mainId = best.id;
    assigned.get(best.id)?.push(feed);
  }

  // Automatic mains simulation: replay the same least-loaded packing starting from manual
  // assignments only, but allow spawning preferred-spec circuits. A feed that fits nowhere
  // (projected over the continuous limit on every circuit) yet fits on a fresh preferred
  // circuit spawns one; oversized feeds that even a fresh circuit cannot hold never spawn,
  // so impossible loads surface as overload warnings instead of phantom circuits.
  const simFactor = project.assumptions.breakerMaxLoadFactor;
  const preferredCapacity = (project.assumptions.autoMainsVoltage ?? project.mainsVoltage)
    * (project.assumptions.autoMainsBreakerAmps ?? project.breakerRatingAmps) * simFactor;
  const simCircuits = mains.map((main) => ({
    capacity: main.voltage * main.breakerRatingAmps * simFactor,
    loadVa: manualLoadByMain.get(main.id) ?? 0,
  }));
  let autoCircuitsNeeded = 0;
  for (const feed of automatic) {
    const va = apparentVa(feed);
    let bestIndex = -1;
    let bestProjected = Number.POSITIVE_INFINITY;
    simCircuits.forEach((circuit, index) => {
      const projected = (circuit.loadVa + va) / circuit.capacity;
      if (bestIndex < 0 || projected < bestProjected - 1e-9) {
        bestIndex = index;
        bestProjected = projected;
      }
    });
    if (bestProjected > 1 + 1e-9 && va / preferredCapacity <= 1 + 1e-9) {
      simCircuits.push({ capacity: preferredCapacity, loadVa: va });
      autoCircuitsNeeded += 1;
    } else if (bestIndex >= 0) {
      simCircuits[bestIndex].loadVa += va;
    }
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
