import type { CalculationAssumptions, Libraries, MeanWellSeries, Project } from '../types/models';
import type { PsuGroupPlan } from './powerPlan';

/**
 * Effective automatic-PSU grouping scope. New projects default to project-wide (global);
 * legacy projects that carry per-run or per-group model preferences infer perRun so their
 * existing choices keep applying. Explicit scope always wins and switching never erases choices.
 */
export function autoPsuScope(project: Project): 'global' | 'perRun' | 'series' {
  return project.assumptions.autoPsuScope
    ?? (project.runs.some((run) => run.preferredPsuId) || Object.keys(project.autoSupplyModels ?? {}).length ? 'perRun' : 'global');
}

/** Effective series choice for by-series scope, falling back to the legacy series preference. */
export function selectedPsuSeries(assumptions: CalculationAssumptions): MeanWellSeries | 'any' {
  return assumptions.autoPsuSeries ?? assumptions.preferredPsuSeries ?? 'any';
}

/** Group key for automatic runs sharing a preferred PSU model in per-run scope. */
export const preferredGroupKey = (voltage: number, modelId: string) => `preferred:${voltage}:${modelId}`;

/** Parses a preferred group key into voltage + model id; model ids may themselves contain ':'. */
export function parsePreferredGroupKey(groupId: string): { voltage: number; modelId: string } | undefined {
  if (!groupId.startsWith('preferred:')) return undefined;
  const rest = groupId.slice('preferred:'.length);
  const sep = rest.indexOf(':');
  if (sep < 0) return undefined;
  const voltage = Number(rest.slice(0, sep));
  const modelId = rest.slice(sep + 1);
  return Number.isFinite(voltage) && modelId ? { voltage, modelId } : undefined;
}

/** Human-facing label for automatic supply groups — never exposes raw internal group keys. */
export function autoPsuGroupLabel(groupId: string, libraries: Libraries): string {
  const preferred = parsePreferredGroupKey(groupId);
  if (preferred) {
    const model = libraries.powerSupplies.find((psu) => psu.id === preferred.modelId);
    return `${preferred.voltage} V · ${model?.modelNumber ?? 'missing model'}`;
  }
  if (groupId.startsWith('voltage:')) return `${groupId.slice(8)} V`;
  if (groupId.startsWith('manual:')) return `Group ${groupId.slice(7)}`;
  return groupId;
}

/** Display identity of one physical automatic supply, including its module ordinal when split. */
export function autoPsuModuleLabel({ groupId, module }: Pick<PsuGroupPlan, 'groupId' | 'module'>, libraries: Libraries): string {
  const label = autoPsuGroupLabel(module?.groupId ?? groupId, libraries);
  return module ? `PSU ${module.index} of ${module.total} - ${label}` : label;
}
