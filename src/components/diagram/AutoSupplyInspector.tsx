import { X } from 'lucide-react';
import { useWorkspaceStore } from '../../store/useAppStore';
import type { CalculationAssumptions, Libraries, MeanWellSeries, Project } from '../../types/models';
import type { DiagramProps } from './editorGraph';

const inputClass = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

type PsuGroup = DiagramProps['plan']['powerPlan']['psuGroups'][number];

export function AutoSupplySettings({ project }: { project: Project }) {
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
      <label className="text-xs font-medium text-slate-500 dark:text-slate-400">Preferred series
        <select className={inputClass} value={project.assumptions.preferredPsuSeries ?? 'any'} onChange={(event) => update({ preferredPsuSeries: event.target.value as MeanWellSeries | 'any' })}>
          {['any', 'LRS', 'HLG', 'ELG', 'RSP', 'SE', 'Custom'].map((series) => <option key={series} value={series}>{series === 'any' ? 'Any' : series}</option>)}
        </select>
      </label>
      <label className="text-xs font-medium text-slate-500 dark:text-slate-400">Preferred IP rating
        <select className={inputClass} value={project.assumptions.preferredPsuIpRating ?? 'any'} onChange={(event) => update({ preferredPsuIpRating: event.target.value as 'IP20' | 'IP65' | 'IP66' | 'IP67' | 'any' })}>
          {['any', 'IP20', 'IP65', 'IP66', 'IP67'].map((rating) => <option key={rating} value={rating}>{rating === 'any' ? 'Any' : rating}</option>)}
        </select>
      </label>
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

export function AutoSupplyGroup({ project, group, libraries }: { project: Project; group: PsuGroup; libraries: Libraries }) {
  const store = useWorkspaceStore();
  const roots = project.runs.filter((run) => group.runIds.includes(run.id) && !run.powerFromRunId);
  const preferred = roots.find((run) => run.preferredPsuId)?.preferredPsuId ?? project.autoSupplyModels?.[group.groupId];
  const compatible = libraries.powerSupplies.filter((supply) => group.voltage !== undefined && supply.voltage === group.voltage);
  const current = preferred ? libraries.powerSupplies.find((supply) => supply.id === preferred) : undefined;
  const options = [...compatible];
  if (current && !options.some((supply) => supply.id === current.id)) options.push(current);
  const title = group.groupId.startsWith('manual:') ? `Manual group ${group.groupId.slice(7)}` : group.voltage !== undefined ? `${group.voltage}V automatic group` : 'Mixed-voltage automatic group';
  const overLimit = group.loadPercent > project.assumptions.psuMaxLoadFactor * 100;
  const memberNames = [
    ...group.runIds.map((runId) => project.runs.find((run) => run.id === runId)?.name ?? runId),
    ...group.poweredControllerIds.map((controllerId) => project.controllers.find((controller) => controller.id === controllerId)?.label ?? controllerId),
    ...group.fedDistroIds.map((distroId) => project.distros.find((distro) => distro.id === distroId)?.label ?? distroId),
  ];
  const setPreferred = (preferredPsuId?: string) => {
    const models = { ...(project.autoSupplyModels ?? {}) };
    if (preferredPsuId) models[group.groupId] = preferredPsuId;
    else delete models[group.groupId];
    store.getState().updateProject(project.id, { autoSupplyModels: Object.keys(models).length ? models : undefined });
    if (roots.length > 0) store.getState().bulkUpdateRuns(project.id, roots.map((run) => run.id), { preferredPsuId });
  };
  return <article className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <h4 className="truncate text-sm font-semibold">{title}</h4>
        <p className={`text-xs ${group.mixedVoltage ? 'font-semibold text-red-500' : 'text-slate-500'}`}>{group.mixedVoltage ? 'Mixed voltages' : `${group.voltage} V DC`}</p>
      </div>
      {group.powerSupply && <div className="text-right text-xs"><strong>{group.powerSupply.modelNumber}</strong><div className="text-slate-500">Qty {group.count} · {group.groupWatts.toFixed(1)} W load</div></div>}
    </div>
    {!group.powerSupply && <div className="mt-2 text-xs text-slate-500">{group.count || 'No'} supplies · {group.groupWatts.toFixed(1)} W load</div>}
    {group.reason
      ? <p className="mt-2 rounded bg-red-50 px-2 py-1 text-xs font-medium text-red-600 dark:bg-red-950/40 dark:text-red-300">{group.reason}</p>
      : <p className={`mt-2 text-xs tabular-nums ${overLimit ? 'font-semibold text-red-500' : 'text-slate-500'}`}>Continuous load {group.loadPercent.toFixed(1)}%</p>}
    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Members: {memberNames.length ? memberNames.join(', ') : 'None'}</p>
    {group.poweredControllerIds.length > 0 && <p className="mt-1 text-[11px] font-medium text-amber-600 dark:text-amber-300">Controller draw excluded — verify capacity and input voltage.</p>}
    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Drag an output to a run, controller or board. Existing loads move to a free output.</p>
    <label className="mt-3 block text-xs font-medium text-slate-500 dark:text-slate-400">Preferred model
      <select className={inputClass} value={preferred ?? ''} onChange={(event) => setPreferred(event.target.value || undefined)}>
        <option value="">Automatic</option>
        {preferred && !current && <option value={preferred}>Missing product</option>}
        {options.map((supply) => <option key={supply.id} value={supply.id}>{supply.modelNumber} · {supply.voltage} V / {supply.wattage} W{group.voltage !== undefined && supply.voltage !== group.voltage ? ' (incompatible)' : ''}</option>)}
      </select>
    </label>
    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">A preferred model overrides the project series and IP preferences for this group.</p>
  </article>;
}

export function AutoSupplyInspector({ project, plan, libraries, close }: DiagramProps & { close: () => void }) {
  const store = useWorkspaceStore();
  const disconnected = project.runs.filter((run) => run.powerDisconnected);
  const disconnectedControllers = project.controllers.filter((controller) => controller.powerDisconnected);
  return <aside aria-label="Auto supply settings" className="flex max-h-[48%] shrink-0 flex-col border-t border-slate-200 bg-white shadow-lg md:max-h-full md:w-72 md:border-l md:border-t-0 dark:border-slate-700 dark:bg-slate-900">
    <header className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-700">
      <h3 className="font-semibold">Auto supply</h3>
      <button aria-label="Close properties" className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={close}><X size={16}/></button>
    </header>
    <div className="hardware-fields flex flex-col gap-3 overflow-y-auto p-4">
      <AutoSupplySettings project={project}/>
      {plan.powerPlan.psuGroups.length === 0
        ? <p className="rounded-lg bg-slate-100 p-3 text-sm text-slate-500 dark:bg-slate-800 dark:text-slate-400">No automatic supply groups. Runs assigned to project supplies or distribution boards are excluded.</p>
        : plan.powerPlan.psuGroups.map((group) => <AutoSupplyGroup key={group.groupId} project={project} libraries={libraries} group={group}/>)}
      {disconnected.length > 0 && <section className="rounded-lg border border-amber-200 p-3 dark:border-amber-900">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">Disconnected runs</h4>
        <div className="mt-2 flex flex-col gap-2">
          {disconnected.map((run) => <div key={run.id} className="flex items-center justify-between gap-2 text-sm">
            <span className="min-w-0 truncate">{run.name}</span>
            <button type="button" className="shrink-0 text-xs font-semibold text-sky-600 hover:underline dark:text-sky-400" onClick={() => store.getState().updateRun(project.id, run.id, { powerDisconnected: undefined })}>Restore auto supply</button>
          </div>)}
        </div>
      </section>}
      {disconnectedControllers.length > 0 && <section className="rounded-lg border border-amber-200 p-3 dark:border-amber-900">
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
