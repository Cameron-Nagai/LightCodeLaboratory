import { X } from 'lucide-react';
import { autoPsuModuleLabel, autoPsuScope, parsePreferredGroupKey, selectedPsuSeries } from '../../engine/autoPsu';
import { useWorkspaceStore } from '../../store/useAppStore';
import { AutoPsuPreferences, PreferredPsuSelect } from '../power/AutoPsuPreferences';
import { AutoDistroSettings } from '../power/AutoDistroSettings';
import type { CalculationAssumptions, Libraries, MeanWellSeries, Project } from '../../types/models';
import type { DiagramProps } from './editorGraph';

const inputClass = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

type PsuGroup = DiagramProps['plan']['powerPlan']['psuGroups'][number];

export function AutoSupplySettings({ project, libraries: librariesProps }: { project: Project; libraries: Libraries }) {
  const store = useWorkspaceStore();
  const update = (patch: Partial<CalculationAssumptions>) => store.getState().updateProject(project.id, {
    assumptions: { ...project.assumptions, ...patch },
  });
  const savedPercent = Number((project.assumptions.psuMaxLoadFactor * 100).toFixed(6));
  const commitLoad = (input: HTMLInputElement) => {
    const value = Number(input.value);
    if (!Number.isFinite(value) || value < 1 || value > 100) {
      input.value = String(savedPercent);
      return;
    }
    update({ psuMaxLoadFactor: value / 100 });
  };
  return <fieldset className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
    <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Project settings</legend>
    <p className="mb-2 text-[11px] text-slate-500 dark:text-slate-400">Global scope: applies to every automatic supply group in this project.</p>
    <div className="grid gap-2">
      <AutoPsuPreferences project={project} libraries={librariesProps}/>
      {project.assumptions.autoPsuEnabled !== false && autoPsuScope(project) !== 'series' && (
        <label className="text-xs font-medium text-slate-500 dark:text-slate-400">Preferred series
          <select className={inputClass} value={project.assumptions.preferredPsuSeries ?? 'any'} onChange={(event) => update({ preferredPsuSeries: event.target.value as MeanWellSeries | 'any' })}>
            {['any', 'LRS', 'HLG', 'ELG', 'RSP', 'SE', 'Custom'].map((series) => <option key={series} value={series}>{series === 'any' ? 'Any' : series}</option>)}
          </select>
        </label>
      )}
      {project.assumptions.autoPsuEnabled !== false && (
      <label className="text-xs font-medium text-slate-500 dark:text-slate-400">Preferred IP rating
        <select className={inputClass} value={project.assumptions.preferredPsuIpRating ?? 'any'} onChange={(event) => update({ preferredPsuIpRating: event.target.value as 'IP20' | 'IP65' | 'IP66' | 'IP67' | 'any' })}>
          {['any', 'IP20', 'IP65', 'IP66', 'IP67'].map((rating) => <option key={rating} value={rating}>{rating === 'any' ? 'Any' : rating}</option>)}
        </select>
      </label>
      )}
      <label className="text-xs font-medium text-slate-500 dark:text-slate-400">Max continuous PSU load (%)
        <input key={savedPercent} className={inputClass} type="number" min={1} max={100} step="any" defaultValue={savedPercent}
          onBlur={(event) => commitLoad(event.currentTarget)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            commitLoad(event.currentTarget);
            event.currentTarget.blur();
          }} />
      </label>
    </div>
  </fieldset>;
}

export function AutoSupplyGroup({ project, group, libraries, powerPlan }: { project: Project; group: PsuGroup; libraries: Libraries; powerPlan: DiagramProps['plan']['powerPlan'] }) {
  const store = useWorkspaceStore();
  const scope = autoPsuScope(project);
  const key = group.module?.groupId ?? group.groupId;
  const groupRunIds = new Set(powerPlan.psuGroups.filter((unit) => (unit.module?.groupId ?? unit.groupId) === key).flatMap((unit) => unit.runIds));
  const roots = project.runs.filter((run) => groupRunIds.has(run.id) && !run.powerFromRunId);
  const preferred = roots.find((run) => run.preferredPsuId)?.preferredPsuId ?? project.autoSupplyModels?.[key] ?? parsePreferredGroupKey(key)?.modelId;
  const globalProduct = project.assumptions.preferredPsuId ? libraries.powerSupplies.find((psu) => psu.id === project.assumptions.preferredPsuId) : undefined;
  const title = autoPsuModuleLabel(group, libraries);
  const overLimit = group.overloaded;
  const memberNames = [
    ...group.runIds.map((runId) => project.runs.find((run) => run.id === runId)?.name ?? runId),
    ...group.poweredControllerIds.map((controllerId) => project.controllers.find((controller) => controller.id === controllerId)?.label ?? controllerId),
    ...group.fedDistroIds.map((distroId) => powerPlan.distroPlans.find((candidate) => candidate.distro.id === distroId)?.distro.label ?? distroId),
  ];
  const setPreferred = (preferredPsuId?: string) => store.getState().batchEdits(() => {
    if (roots.length > 0) {
      // Run-bearing groups: preference lives on the runs themselves (including existing
      // model-specific preferred groups) — never write a stale voltage-group override,
      // and clear any legacy per-group override so it can't stay stuck behind the runs.
      if (project.autoSupplyModels?.[key]) {
        const models = { ...project.autoSupplyModels };
        delete models[key];
        store.getState().updateProject(project.id, { autoSupplyModels: Object.keys(models).length ? models : undefined });
      }
      store.getState().bulkUpdateRuns(project.id, roots.map((run) => run.id), { preferredPsuId });
      return;
    }
    // Controller/distro-only bindings have no runs to carry a preference: keep the legacy per-group override.
    const models = { ...(project.autoSupplyModels ?? {}) };
    if (preferredPsuId) models[key] = preferredPsuId;
    else delete models[key];
    store.getState().updateProject(project.id, { autoSupplyModels: Object.keys(models).length ? models : undefined });
  });
  return <article className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <h4 className="truncate text-sm font-semibold">{title}</h4>
        <p className={`text-xs ${group.mixedVoltage ? 'font-semibold text-red-500' : 'text-slate-500'}`}>{group.mixedVoltage ? 'Mixed voltages' : `${group.voltage} V DC`}</p>
      </div>
      {group.powerSupply && <div className="text-right text-xs"><strong>{group.powerSupply.modelNumber}</strong><div className="text-slate-500">{group.groupWatts.toFixed(1)} / {group.powerSupply.wattage} W</div></div>}
    </div>
    {!group.powerSupply && <div className="mt-2 text-xs text-slate-500">{group.count || 'No'} supplies · {group.groupWatts.toFixed(1)} W load</div>}
    {group.reason
      ? <p className="mt-2 rounded bg-red-50 px-2 py-1 text-xs font-medium text-red-600 dark:bg-red-950/40 dark:text-red-300">{group.reason}</p>
      : <p className={`mt-2 text-xs tabular-nums ${overLimit ? 'font-semibold text-red-500' : 'text-slate-500'}`}>Continuous load {group.loadPercent.toFixed(1)}%</p>}
    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Members: {memberNames.length ? memberNames.join(', ') : 'None'}</p>
    {group.poweredControllerIds.length > 0 && <p className="mt-1 text-[11px] font-medium text-amber-600 dark:text-amber-300">Controller draw excluded — verify capacity and input voltage.</p>}
    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{group.module ? 'Split supply outputs are planned. Use project power supplies and boards for fixed DC wiring.' : 'Drag an output to a run, controller or board. Existing loads move to a free output.'}</p>
    {scope === 'series' ? (
      <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">By-series scope: automatic <strong>{selectedPsuSeries(project.assumptions) === 'any' ? 'best-fit' : selectedPsuSeries(project.assumptions)}</strong> sizing{group.voltage !== undefined ? ` at ${group.voltage} V` : ''}. Exact model overrides are kept but inactive.</p>
    ) : scope === 'global' ? (
      <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Project-wide scope: inherits <strong>{group.voltage !== undefined && globalProduct?.voltage === group.voltage ? globalProduct.modelNumber : 'automatic best fit'}</strong>. Per-run overrides are kept but inactive.</p>
    ) : (
      <>
        <label className="mt-3 block text-xs font-medium text-slate-500 dark:text-slate-400">Preferred model
          <PreferredPsuSelect ariaLabel={`Preferred model for ${title}`} value={preferred} voltage={group.voltage} libraries={libraries} onChange={setPreferred}/>
        </label>
        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">A preferred model overrides the project series and IP preferences for this group.</p>
      </>
    )}
  </article>;
}

export function AutoSupplyInspector({ project, plan, libraries, close }: DiagramProps & { close: () => void }) {
  const autoOn = project.assumptions.autoPsuEnabled !== false;
  const store = useWorkspaceStore();
  const disconnected = project.runs.filter((run) => run.powerDisconnected);
  const disconnectedControllers = project.controllers.filter((controller) => controller.powerDisconnected);
  return <aside aria-label="Auto supply settings" className="flex max-h-[48%] shrink-0 flex-col border-t border-slate-200 bg-white shadow-lg md:max-h-full md:w-72 md:border-l md:border-t-0 dark:border-slate-700 dark:bg-slate-900">
    <header className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-700">
      <h3 className="font-semibold">Auto supply</h3>
      <button aria-label="Close properties" className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={close}><X size={16}/></button>
    </header>
    <div className="hardware-fields flex flex-col gap-3 overflow-y-auto p-4">
      <AutoSupplySettings project={project} libraries={libraries}/>
      {project.distros.length > 0 && <AutoDistroSettings project={project} powerPlan={plan.powerPlan} libraries={libraries} />}
      {plan.powerPlan.psuGroups.length === 0
        ? <p className="rounded-lg bg-slate-100 p-3 text-sm text-slate-500 dark:bg-slate-800 dark:text-slate-400">No automatic supply groups. Runs assigned to project supplies or distribution boards are excluded.</p>
        : plan.powerPlan.psuGroups.map((group) => <AutoSupplyGroup key={group.groupId} project={project} libraries={libraries} group={group} powerPlan={plan.powerPlan}/>)}
      {disconnected.length > 0 && autoOn && <section className="rounded-lg border border-amber-200 p-3 dark:border-amber-900">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">Disconnected runs</h4>
        <div className="mt-2 flex flex-col gap-2">
          {disconnected.map((run) => <div key={run.id} className="flex items-center justify-between gap-2 text-sm">
            <span className="min-w-0 truncate">{run.name}</span>
            <button type="button" className="shrink-0 text-xs font-semibold text-sky-600 hover:underline dark:text-sky-400" onClick={() => store.getState().updateRun(project.id, run.id, { powerDisconnected: undefined })}>Restore auto supply</button>
          </div>)}
        </div>
      </section>}
      {disconnectedControllers.length > 0 && autoOn && <section className="rounded-lg border border-amber-200 p-3 dark:border-amber-900">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">Disconnected controllers</h4>
        <div className="mt-2 flex flex-col gap-2">
          {disconnectedControllers.map((controller) => <div key={controller.id} className="flex items-center justify-between gap-2 text-sm">
            <span className="min-w-0 truncate">{controller.label}</span>
            <button type="button" className="shrink-0 text-xs font-semibold text-sky-600 hover:underline dark:text-sky-400" onClick={() => store.getState().updateProjectController(project.id, controller.id, { powerDisconnected: undefined })}>Restore auto supply</button>
          </div>)}
        </div>
      </section>}
    </div>
  </aside>;
}
