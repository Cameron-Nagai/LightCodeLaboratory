import type { Project } from '../types/models';
import type { AutomaticPowerAllocation, InjectionPointKey, PsuGroupPlan, RunPowerPlan } from './powerPlan';

export function outputKey(target: string, injection?: InjectionPointKey) {
  return JSON.stringify([target, injection ?? null]);
}

/** Apply source choices before controller placement and downstream mains/board sizing.
 * A missing module or a newly chained/injected run falls back to the automatic plan. */
export function applyFeedSources(project: Project, allocation: AutomaticPowerAllocation,
  power: ReadonlyMap<string, RunPowerPlan>, controllerWatts: (id: string) => number) {
  const sources = project.autoFeedSources;
  if (!sources) return;
  const groups = allocation.psuGroups;
  const boards = allocation.generatedDistros;
  const owner = (id: string) => groups.find(group => group.fedDistroIds.includes(id));
  const compatible = (a: PsuGroupPlan, b: PsuGroupPlan) => a.powerSupply && b.powerSupply
    && a.voltage === b.voltage && (a.module?.groupId ?? a.groupId) === (b.module?.groupId ?? b.groupId);
  function transfer(from: PsuGroupPlan, to: PsuGroupPlan, watts: number) {
    if (from === to) return;
    from.groupWatts -= watts;
    to.groupWatts += watts;
    for (const group of [from, to]) {
      group.loadPercent = group.groupWatts / group.powerSupply!.wattage * 100;
      group.overloaded = group.loadPercent > project.assumptions.psuMaxLoadFactor * 100 + 1e-8;
    }
  }
  for (const board of boards) {
    const id = board.distro.id;
    const source = sources[`distro:${id}`];
    const from = owner(id);
    const to = groups.find(group => `group:${group.groupId}` === source);
    if (!from || !to || from === to || !compatible(from, to)) continue;
    const watts = board.runIds.reduce((sum, run) => sum + (power.get(run)?.watts ?? 0), 0)
      + project.controllers.filter(c => c.powerDistroInstanceId === id && !c.powerDisconnected)
        .reduce((sum, c) => sum + controllerWatts(c.id), 0);
    from.fedDistroIds.splice(from.fedDistroIds.indexOf(id), 1);
    to.fedDistroIds.push(id);
    board.distro.autoSupply = { groupId: to.groupId, voltage: to.voltage! };
    transfer(from, to, watts);
  }
  for (const run of project.runs) {
    const source = sources[`run:${run.id}`];
    const load = power.get(run.id);
    if (!source || !load || load.injection.injectionCount || run.powerFromRunId
      || project.runs.some(other => other.powerFromRunId === run.id)) continue;
    const board = boards.find(b => b.runIds.includes(run.id));
    const dest = boards.find(b => `distro:${b.distro.id}` === source);
    if (Boolean(board) !== Boolean(dest)) continue;
    const from = board ? owner(board.distro.id) : groups.find(group => group.runIds.includes(run.id));
    const to = dest ? owner(dest.distro.id) : groups.find(group => `group:${group.groupId}` === source);
    if (!from || !to || !compatible(from, to)) continue;
    const oldRuns = (board ?? from).runIds;
    const newRuns = (dest ?? to).runIds;
    if (oldRuns === newRuns) continue;
    oldRuns.splice(oldRuns.indexOf(run.id), 1);
    newRuns.push(run.id);
    transfer(from, to, load.watts);
  }
}

/** Reserve live overrides first. New or displaced feeds take unused sockets only. */
export function assignOutputs<T>(feeds: T[], pins: Record<string, number>, limit: number,
  key: (feed: T) => string, current: (feed: T) => number, set: (feed: T, output: number) => void) {
  const used = new Set<number>();
  const pending = feeds.filter(feed => {
    const output = pins[key(feed)];
    if (!output || output > limit || used.has(output)) return true;
    used.add(output);
    set(feed, output);
    return false;
  });
  const displaced = pending.filter(feed => {
    const output = current(feed);
    if (used.has(output)) return true;
    used.add(output);
    return false;
  });
  let next = 1;
  for (const feed of displaced) {
    while (used.has(next)) next++;
    set(feed, next++);
  }
}
