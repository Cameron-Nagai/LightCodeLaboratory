import { F16V4_LAYOUTS, falconF16v4ChainPorts, falconF16v4Layout, falconF16v4LocalPorts } from '../../engine/falconF16v4';
import { useAppStore } from '../../store/useAppStore';
import type { Libraries, Project, ProjectController } from '../../types/models';

const inputClass = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

/**
 * Falcon F16v4 Board Configuration selector. The mode mirrors the controller firmware setting (Falcon Status > Board Configuration) and decides how many local expansion
 * ports and which SmartReceiver RJ45 jacks are active. Switching modes never erases
 * receiver boards or their DC feeds — boards on inactive jacks are disconnected and
 * can be re-cabled manually.
 */
export function FalconF16v4Settings({ project, libraries, controller }: { project: Project; libraries: Libraries; controller: ProjectController }) {
  const updateProjectController = useAppStore((state) => state.updateProjectController);
  const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
  const layout = falconF16v4Layout(product, controller);
  if (!layout || !product) return null;

  const onChange = (mode: number) => {
    const nextLayout = F16V4_LAYOUTS[mode];
    if (!nextLayout || nextLayout.mode === layout.mode) return;
    const nextPorts = falconF16v4ChainPorts(nextLayout).map(({ port }) => port);
    const losesBoard = (controller.receivers ?? []).some((board) => board.senderPort !== undefined && !nextPorts.includes(board.senderPort));
    const beforeLocals = falconF16v4LocalPorts(layout);
    const afterLocals = falconF16v4LocalPorts(nextLayout);
    const losesRun = project.runs.some((run) => run.controllerInstanceId === controller.id && run.controllerPort !== undefined && beforeLocals.includes(run.controllerPort) && !afterLocals.includes(run.controllerPort));
    if ((losesBoard || losesRun) && !window.confirm('Change Board Configuration? Receivers and manual data assignments on ports that are no longer available will be disconnected.')) return;
    updateProjectController(project.id, controller.id, { f16v4BoardMode: nextLayout.mode });
  };

  return (
    <div className="rounded-md border border-slate-200 bg-slate-50/60 p-2.5 dark:border-slate-700 dark:bg-slate-900/40" data-testid="f16v4-settings">
      <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">F16v4 Board Configuration
        <select
          aria-label={`F16v4 board configuration for ${controller.label}`}
          className={inputClass}
          value={layout.mode}
          onChange={(event) => onChange(Number(event.target.value))}
        >
          {F16V4_LAYOUTS.map((option) => (
            <option key={option.mode} value={option.mode}>{option.mode}: {option.label} — {option.maxPixelsPerPort} px/port</option>
          ))}
        </select>
      </label>
      <div className="mt-1 text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
        {layout.pixelPorts} firmware ports · {layout.maxPixelsPerPort} px/port
      </div>
      <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
        Must match the hardware setting in Falcon Status &gt; Board Configuration.
      </p>
      {layout.expansions.includes('local') && (
        <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
          Local expansion outputs need a separate DC feed; plan their pixel loads on a PSU or distro.
        </p>
      )}
      {layout.mirroredOnboard && (
        <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
          Onboard RCVR1/2 mirror ports 33–40 in this mode; they are not independent outputs.
        </p>
      )}
    </div>
  );
}
