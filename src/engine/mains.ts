import type { AcMain, Project } from '../types/models';
import type { DistroPlan, PsuGroupPlan, PsuInstancePlan } from './powerPlan';
import { calculateMainsSummary, type MainsSummary } from './powerPlan';

export interface MainsFeed {
  key: string;
  label: string;
  dcWatts: number;
  mainId?: string;
  runIds: string[];
  model?: string;
}

export interface MainsPlan {
  circuits: (AcMain & MainsSummary)[];
  feeds: MainsFeed[];
  acWatts: number;
  overloaded: boolean;
  loadPercent: number;
  circuitsNeeded: number;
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

/** Sets one diagram supply's AC source to automatic, disconnected, or a named main. */
export function setMainSource(project: Project, key: string, mode: 'auto' | 'off' | string): Partial<Project> {
  const disconnectedMains = (project.disconnectedMains ?? []).filter((candidate) => candidate !== key);
  const mainsAssignments = { ...(project.mainsAssignments ?? {}) };
  delete mainsAssignments[key];
  if (mode === 'off') disconnectedMains.push(key);
  else if (mode !== 'auto') mainsAssignments[key] = mode;
  return {
    disconnectedMains: disconnectedMains.length ? disconnectedMains : undefined,
    mainsAssignments: Object.keys(mainsAssignments).length ? mainsAssignments : undefined,
  };
}

/** Applies edited mains while keeping legacy fields synchronized and cleaning stale references. */
export function editMains(project: Project, mains: AcMain[]): Partial<Project> {
  if (mains.length === 0) return {};
  const liveIds = new Set(mains.map((main) => main.id));
  const mainsAssignments = Object.fromEntries(Object.entries(project.mainsAssignments ?? {}).filter(([, mainId]) => liveIds.has(mainId)));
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
): MainsPlan {
  const distroPlanById = new Map(distroPlans.map((plan) => [plan.distro.id, plan]));
  const feeds: MainsFeed[] = [
    ...psuInstancePlans.map((instance) => ({
      key: `instance:${instance.psu.id}`,
      label: instance.psu.label,
      dcWatts: instance.totalWatts,
      runIds: unique([...instance.directRunIds, ...instance.fedDistroIds.flatMap((id) => distroPlanById.get(id)?.runIds ?? [])]),
      model: instance.product?.modelNumber,
    })),
    ...psuGroups.map((group) => ({
      key: group.groupId,
      label: group.groupId.startsWith('manual:') ? `Manual group ${group.groupId.slice(7)}` : `Automatic ${group.voltage ?? 'mixed-voltage'}V supply`,
      dcWatts: group.groupWatts,
      runIds: unique([...group.runIds, ...group.fedDistroIds.flatMap((id) => distroPlanById.get(id)?.runIds ?? [])]),
      model: group.powerSupply ? `${group.count || 1}× ${group.powerSupply.modelNumber}` : undefined,
    })),
    ...distroPlans.filter((plan) => plan.distro.psuProductId && !plan.distro.psuInstanceId).map((plan) => ({
      key: `distro:${plan.distro.id}`,
      label: `${plan.distro.label} supply`,
      dcWatts: plan.totalWatts,
      runIds: plan.runIds,
      model: plan.powerSupply?.modelNumber,
    })),
  ];

  const mains = projectMains(project);
  const liveMainIds = new Set(mains.map((main) => main.id));
  const assigned = new Map<string, MainsFeed[]>(mains.map((main) => [main.id, []]));
  const disconnected = new Set(project.disconnectedMains ?? []);
  for (const feed of feeds) {
    if (disconnected.has(feed.key)) continue;
    const manual = project.mainsAssignments?.[feed.key];
    if (manual && liveMainIds.has(manual)) {
      feed.mainId = manual;
      assigned.get(manual)?.push(feed);
    }
  }

  const automatic = feeds
    .filter((feed) => !feed.mainId && !disconnected.has(feed.key))
    .sort((a, b) => b.dcWatts - a.dcWatts || a.key.localeCompare(b.key));
  for (const feed of automatic) {
    let bestIndex = -1;
    let bestScore = Number.POSITIVE_INFINITY;
    let bestCount = 0;
    mains.forEach((main, index) => {
      const current = assigned.get(main.id) ?? [];
      const assignedDc = current.reduce((sum, candidate) => sum + candidate.dcWatts, 0);
      const projected = (assignedDc + feed.dcWatts) / (main.voltage * main.breakerRatingAmps * project.assumptions.breakerMaxLoadFactor * project.assumptions.psuEfficiency);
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

  const circuits = mains.map((main) => {
    const dcWatts = (assigned.get(main.id) ?? []).reduce((sum, feed) => sum + feed.dcWatts, 0);
    return {
      ...calculateMainsSummary(dcWatts, {
        ...project,
        mainsVoltage: main.voltage,
        breakerRatingAmps: main.breakerRatingAmps,
      }),
      ...main,
    };
  });
  return {
    circuits,
    feeds: feeds.map((feed) => ({ ...feed })),
    acWatts: circuits.reduce((sum, circuit) => sum + circuit.acWatts, 0),
    overloaded: circuits.some((circuit) => circuit.overloaded),
    loadPercent: circuits.reduce((max, circuit) => Math.max(max, circuit.loadPercent), 0),
    circuitsNeeded: circuits.reduce((sum, circuit) => sum + circuit.circuitsNeeded, 0),
  };
}
