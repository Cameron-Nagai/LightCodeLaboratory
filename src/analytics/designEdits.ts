import { isExampleProject } from '../data/exampleProject';
import { runConfiguration } from '../engine/runConfiguration';
import { sameWorkspaceValue } from '../store/workspaceHistory';
import type { BomLineOverride, Project } from '../types/models';
import type { RecordUsage } from './schema';

export function stripCount(project: Project) {
  return project.runs.reduce((n, run) => n + Number((run.inputMode === 'pixels' ? run.pixelCount : run.lengthMeters) > 0), 0)
    + (project.lightingModules?.reduce((n, module) => n + Number(module.kind === 'pwmLed'), 0) ?? 0);
}

function changed<T extends { id: string }>(before: T[] | undefined, after: T[] | undefined,
  relevant: (item: T, old?: T) => boolean) {
  if (before === after || !after?.length) return false;
  const byId = new Map(before?.map(item => [item.id, item]));
  return after.some(item => {
    const old = byId.get(item.id);
    return old !== item && relevant(item, old);
  });
}

function commercialEdits(before: Project, after: Project, record: RecordUsage) {
  if (before.laborHours !== after.laborHours) record('labor_hours_changed');
  if (before.laborRate !== after.laborRate) record('labor_rate_changed');
  if (before.markupPercent !== after.markupPercent) record('markup_changed');
  if (before.taxPercent !== after.taxPercent) record('tax_changed');
  if (before.depositPercent !== after.depositPercent) record('deposit_changed');

  const lineChanged = (old: BomLineOverride | undefined, line: BomLineOverride) => {
    if (old?.unitPrice !== line.unitPrice || old?.pricePerFoot !== line.pricePerFoot) record('bom_price_changed');
    if (old?.supplierLink !== line.supplierLink) record('supplier_link_changed');
  };
  if (before.bomOverrides !== after.bomOverrides) {
    for (const [key, line] of Object.entries(after.bomOverrides)) lineChanged(before.bomOverrides[key], line);
  }
  if (before.customBomLines !== after.customBomLines) {
    for (const line of after.customBomLines) {
      const old = before.customBomLines.find(item => item.id === line.id);
      if (old) lineChanged(old, line);
    }
  }
}

// Called only for committed project edits, never hydration, import, undo or redo.
// Names, prices, notes, moving cards and selecting tabs are not design work.
export function designEdit(before: Project, after: Project, record: RecordUsage) {
  if (before === after || isExampleProject(before) || isExampleProject(after)) return;
  let pricing = false;
  commercialEdits(before, after, event => {
    if (event !== 'supplier_link_changed') pricing = true;
    record(event);
  });
  const strip = after.runs.length > before.runs.length || (before.lightingModules !== after.lightingModules
    && stripCount(after) > stripCount(before));
  // Automatically provisioning a controller on strip creation isn't a second action.
  const controller = !strip && changed(before.controllers, after.controllers, (item, old) =>
    !old || old.controllerLibraryId !== item.controllerLibraryId || old.protocol !== item.protocol);
  const psu = !strip && changed(before.psus, after.psus, (item, old) => old?.psuProductId !== item.psuProductId);

  const configured = changed(before.runs, after.runs, (run, old) =>
    !!old && (!sameWorkspaceValue(runConfiguration(old), runConfiguration(run))
      || old.controllerInstanceId !== run.controllerInstanceId || old.psuInstanceId !== run.psuInstanceId
      || old.distroInstanceId !== run.distroInstanceId || old.preferredPsuId !== run.preferredPsuId)
  ) || changed(before.lightingModules, after.lightingModules, (module, old) => {
    if (module.kind !== 'pwmLed' && module.kind !== 'decoder') return false;
    if (!old) return module.kind === 'decoder';
    return !sameWorkspaceValue({ ...old, label: module.label }, module);
  });

  if (strip || controller || psu || configured || pricing) return { strip, controller, psu, configured, pricing };
}
