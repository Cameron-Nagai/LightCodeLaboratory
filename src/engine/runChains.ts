import type { Run, Voltage } from '../types/models';

export type LinkKey = 'powerFromRunId' | 'dataFromRunId';

export function canLink(runs: Run[], source: string, target: string, key: LinkKey): boolean {
  const seen = new Set([target]);
  let id: string | undefined = source;
  while (id) {
    if (seen.has(id)) return false;
    seen.add(id);
    const run: Run | undefined = runs.find((candidate) => candidate.id === id);
    if (!run) return false;
    id = run[key];
  }
  return true;
}

export function linkPatch(key: LinkKey, source?: string): Partial<Run> {
  return key === 'powerFromRunId'
    ? { powerFromRunId: source, psuInstanceId: undefined, psuOutput: undefined, distroInstanceId: undefined, distroOutput: undefined, powerReceiverId: undefined, receiverPowerOutput: undefined, powerControllerId: undefined, controllerPowerOutput: undefined, powerStepDownId: undefined, powerDisconnected: undefined }
    : { dataFromRunId: source, controllerInstanceId: undefined, controllerPort: undefined, dataDirect: undefined, dataDisconnected: undefined };
}

function conflictsWithLink(run: Run, key: LinkKey): boolean {
  return key === 'powerFromRunId'
    ? Boolean(run.powerDisconnected || run.psuInstanceId || run.distroInstanceId || run.powerReceiverId || run.powerControllerId || run.powerStepDownId)
    : Boolean(run.dataDisconnected || run.controllerInstanceId);
}

/** Each input has one upstream cable; an output may have multiple children. */
export function structuralUpstreamId(runs: Run[], run: Run, key: LinkKey): string | undefined {
  const source = run[key];
  if (!source || !canLink(runs, source, run.id, key)) return undefined;
  return source;
}

/** Structural upstream when the run has no conflicting direct wiring settings. */
export function validUpstreamId(runs: Run[], run: Run, key: LinkKey): string | undefined {
  return conflictsWithLink(run, key) ? undefined : structuralUpstreamId(runs, run, key);
}

export function chainRoot(runs: Run[], runId: string, key: LinkKey): Run | undefined {
  let run = runs.find((candidate) => candidate.id === runId);
  const seen = new Set<string>();
  while (run && !seen.has(run.id)) {
    seen.add(run.id);
    const upstreamId = validUpstreamId(runs, run, key);
    if (!upstreamId) return run;
    run = runs.find((candidate) => candidate.id === upstreamId);
  }
  return undefined;
}

/** Upstream first, preserving project order among siblings. Adjacent members need not be connected. */
export function linkedRunGroups(runs: Run[], key: LinkKey, compatible?: (source: string, target: string) => boolean): Run[][] {
  const children = new Map<string, Run[]>();
  const roots: Run[] = [];
  for (const run of runs) {
    const parent = validUpstreamId(runs, run, key);
    if (!parent || (compatible && !compatible(parent, run.id))) {
      roots.push(run);
      continue;
    }
    const list = children.get(parent) ?? [];
    list.push(run);
    children.set(parent, list);
  }
  return roots.map(root => {
    const members: Run[] = [];
    const pending = [root];
    while (pending.length) {
      const run = pending.pop()!;
      members.push(run);
      const next = children.get(run.id);
      if (next) for (let i = next.length - 1; i >= 0; i--) pending.push(next[i]);
    }
    return members;
  });
}

/** Removes links that are missing, cyclic, electrically conflicting, or voltage-mismatched. */
export function sanitizeRunLinks(runs: Run[], voltageForRun: (run: Run) => Voltage | undefined = () => undefined): Run[] {
  return runs.map((run) => {
    const next = { ...run };
    for (const key of ['powerFromRunId', 'dataFromRunId'] as const) {
      const source = next[key];
      if (!source) continue;
      const sourceRun = runs.find((candidate) => candidate.id === source);
      const voltageMismatch = key === 'powerFromRunId' && sourceRun !== undefined
        && voltageForRun(sourceRun) !== undefined && voltageForRun(next) !== undefined
        && voltageForRun(sourceRun) !== voltageForRun(next);
      if (!canLink(runs, source, next.id, key) || conflictsWithLink(next, key) || voltageMismatch) next[key] = undefined;
    }
    return next;
  });
}
