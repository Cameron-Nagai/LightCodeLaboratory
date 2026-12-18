export interface RunSelection {
  ids: ReadonlySet<string>;
  anchorId?: string;
}

export type SelectRunMode = 'replace' | 'toggle' | 'range';

export function selectRun(
  orderedRunIds: readonly string[],
  selection: RunSelection,
  runId: string,
  mode: SelectRunMode,
  fallbackMode: 'replace' | 'toggle' = 'replace',
): RunSelection {
  if (!orderedRunIds.includes(runId)) return selection;
  if (mode === 'range') {
    const anchorId = selection.anchorId;
    const anchorIndex = anchorId === undefined ? -1 : orderedRunIds.indexOf(anchorId);
    if (anchorIndex === -1) return selectRun(orderedRunIds, selection, runId, fallbackMode);
    const targetIndex = orderedRunIds.indexOf(runId);
    const [start, end] = anchorIndex <= targetIndex ? [anchorIndex, targetIndex] : [targetIndex, anchorIndex];
    const ids = new Set(selection.ids);
    for (let index = start; index <= end; index += 1) ids.add(orderedRunIds[index]);
    return { ids, anchorId };
  }
  if (mode === 'toggle') {
    const ids = new Set(selection.ids);
    if (ids.has(runId)) ids.delete(runId);
    else ids.add(runId);
    return { ids, anchorId: runId };
  }
  return { ids: new Set([runId]), anchorId: runId };
}
