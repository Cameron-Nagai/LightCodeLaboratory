import type { PowerPlan } from '../../engine';
import { useAppStore } from '../../store/useAppStore';
import type { Libraries, Project } from '../../types/models';
import { AutoAssignDistroButton } from './AutoAssignDistroButton';

export function AutoDistroSettings({ project, powerPlan, libraries }: { project: Project; powerPlan: PowerPlan; libraries: Libraries }) {
  const updateProject = useAppStore((state) => state.updateProject);
  const enabled = project.autoAssignDistroEnabled === true;
  const selected = project.distros.find(({ id }) => id === project.autoAssignDistroId);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <label className="flex items-center gap-2 py-1.5 text-sm font-medium">
          <input type="checkbox" checked={enabled} onChange={(event) => updateProject(project.id, { autoAssignDistroEnabled: event.target.checked })} />
          Auto-assign new runs to a distro
        </label>
        <label className="block min-w-0 text-xs font-medium text-slate-500">
          Default distro for new runs
          <select className="mt-1 block max-w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" disabled={!enabled} value={selected?.id ?? ''} onChange={(event) => updateProject(project.id, { autoAssignDistroId: event.target.value || undefined })}>
            <option value="">Choose a distro</option>
            {project.distros.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
      </div>
      {enabled && <p className="text-xs text-slate-500 dark:text-slate-400">{selected
        ? 'New runs use this board when voltage and capacity allow; otherwise they use normal power settings. Automatic PSUs can feed an unfed board. Diagram additions also require Auto-connect on drop.'
        : 'Choose a default board to start assigning new runs.'}</p>}
      <AutoAssignDistroButton project={project} powerPlan={powerPlan} libraries={libraries} />
    </div>
  );
}
