import { useMemo } from 'react';
import { Wand2 } from 'lucide-react';
import { calculateProjectPlan, type PowerPlan } from '../../engine';
import { applyDistroAssignments, planAutoDistroAssignments } from '../../engine/autoDistro';
import { useWorkspaceStore } from '../../store/useAppStore';
import type { Libraries, Project } from '../../types/models';

export function AutoAssignDistroButton({ project, powerPlan, libraries }: { project: Project; powerPlan: PowerPlan; libraries: Libraries }) {
  const store = useWorkspaceStore();
  const preview = useMemo(() => planAutoDistroAssignments(project, powerPlan, libraries), [project, powerPlan, libraries]);
  const count = preview.distroByRun.size;
  const assign = () => {
    const state = store.getState();
    const latest = state.projects.find(({ id }) => id === project.id);
    if (!latest) return;
    const { distroByRun } = latest === project && state.libraries === libraries
      ? preview : planAutoDistroAssignments(latest, calculateProjectPlan(latest, state.libraries).powerPlan, state.libraries);
    if (distroByRun.size) state.updateProject(latest.id, { runs: applyDistroAssignments(latest.runs, distroByRun) });
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" disabled={!count} onClick={assign} className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50">
        <Wand2 size={14} />Auto-Assign Strips to Distros
      </button>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        {count > 0 ? `${count} of ${preview.eligibleRunCount} eligible strips fit on existing powered boards.`
          : preview.layoutBlocked ? 'The assignment would change an existing power feed. Check the mains and distro connections.'
          : preview.eligibleRunCount > 0 ? 'No compatible powered board has room for the remaining strips.'
            : 'No strips without fixed power wiring to assign.'}
      </p>
    </div>
  );
}
