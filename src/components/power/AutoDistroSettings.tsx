import type { PowerPlan } from '../../engine';
import { defaultAutoDistro } from '../../engine/autoDistro';
import { useWorkspaceStore } from '../../store/useAppStore';
import type { Libraries, Project } from '../../types/models';
import { AutoAssignDistroButton } from './AutoAssignDistroButton';
import { DistroModelSelect } from './DistroModelSelect';

const inputClass = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

/** Automatic distro On/Off plus the project-wide preferred board model, mirroring Automatic PSUs. */
export function AutoDistroSettings({ project, powerPlan, libraries }: { project: Project; powerPlan: PowerPlan; libraries: Libraries }) {
  const store = useWorkspaceStore();
  const update = (patch: Partial<Project['assumptions']>) => {
    const current = store.getState().projects.find((candidate) => candidate.id === project.id);
    if (!current) return;
    store.getState().updateProject(project.id, {
      assumptions: { ...current.assumptions, ...patch },
    });
  };
  const setting = project.assumptions.autoDistroEnabled;
  const legacy = defaultAutoDistro(project);
  const autoPsuOff = project.assumptions.autoPsuEnabled === false;
  const preferred = project.assumptions.preferredDistroId
    ? libraries.distros.find((product) => product.id === project.assumptions.preferredDistroId)
    : undefined;
  const missingPreferred = Boolean(project.assumptions.preferredDistroId && !preferred);
  const enableButton = (value: boolean, label: string) => (
    <button
      type="button"
      aria-pressed={setting === value || (setting === undefined && !legacy && !value)}
      className={`rounded border px-2.5 py-1 text-xs font-medium ${(setting === value || (setting === undefined && !legacy && !value))
        ? 'border-sky-500 bg-sky-50 text-sky-700 dark:border-sky-600 dark:bg-sky-950/50 dark:text-sky-300'
        : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'}`}
      onClick={() => update({ autoDistroEnabled: value })}
    >{label}</button>
  );
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Automatic distros">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Automatic Distros</span>
        {enableButton(true, 'On')}
        {enableButton(false, 'Off')}
      </div>
      {legacy && <p className="rounded bg-amber-50 px-2 py-1.5 text-xs font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">Legacy default: new runs may use {legacy.label}. Choose On to plan distros by model, or Off to stop using the legacy default. Existing wiring is kept.</p>}
      {setting === true && <>
        <p className="text-xs text-slate-500 dark:text-slate-400">Fits automatically powered runs and injection feeds onto distros in Project Setup order within each compatible power group. Extra boards share the same PSU until its load limit is reached. Existing manual feeds stay as wired.</p>
        {autoPsuOff && <p className="rounded bg-amber-50 px-2 py-1.5 text-xs font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">Automatic distros need Automatic PSUs. Your distro settings are saved.</p>}
        <label className="block max-w-md text-xs font-medium text-slate-500 dark:text-slate-400">Preferred distro
          <DistroModelSelect
            label="Preferred distro"
            className={inputClass}
            products={libraries.distros}
            value={project.assumptions.preferredDistroId ?? ''}
            automaticLabel="Automatic (by voltage)"
            missingLabel="Missing product — choose replacement"
            formatProduct={(product) => `${product.name} - ${product.outputCount} outputs, ${product.supportedVoltages.join('/')} V`}
            onChange={(productId) => update({ preferredDistroId: productId || undefined })}
          />
        </label>
        {missingPreferred && <p className="rounded bg-amber-50 px-2 py-1.5 text-xs font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">The preferred distro is missing. A compatible library board is used if available.</p>}
        <p className="text-[11px] text-slate-500 dark:text-slate-400">Other voltages use a compatible board if available.</p>
        {powerPlan.autoDistroFallbacks.length > 0 && <p className="rounded bg-amber-50 px-2 py-1.5 text-xs font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">Some runs stay directly on the PSU because no compatible board fits. See validation for details.</p>}
      </>}
      {project.distros.length > 0 && <AutoAssignDistroButton project={project} powerPlan={powerPlan} libraries={libraries} />}
    </div>
  );
}
