import { F16V4_LAYOUTS, falconF16v4ChainPorts, falconF16v4Layout } from '../../engine/falconF16v4';
import { useAppStore } from '../../store/useAppStore';
import type { Libraries, Project, ProjectController } from '../../types/models';
import { useSwitchDialog } from '../common/SwitchDialog';
import { lostControllerStrips } from './senderMode';

const inputClass = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

/**
 * Falcon F16v4 Board Configuration selector. The mode mirrors the controller firmware setting (Falcon Status > Board Configuration) and decides how many local expansion
 * ports and which SmartReceiver RJ45 jacks are active. Switching modes never erases
 * receiver boards or their DC feeds — boards on inactive jacks are disconnected and
 * can be re-cabled manually.
 */
export function FalconF16v4Settings({ project, libraries, controller }: { project: Project; libraries: Libraries; controller: ProjectController }) {
  const updateProjectController = useAppStore((state) => state.updateProjectController);
  const { reviewSwitch, switchDialog } = useSwitchDialog(project, libraries);
  const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
  const layout = falconF16v4Layout(product, controller);
  if (!layout || !product) return null;

  const onChange = (mode: number) => {
    const nextLayout = F16V4_LAYOUTS[mode];
    if (!nextLayout || nextLayout.mode === layout.mode) return;
    const nextPorts = falconF16v4ChainPorts(nextLayout).map(({ port }) => port);
    const lostBoards = (controller.receivers ?? []).filter(board => board.senderPort !== undefined && !nextPorts.includes(board.senderPort));
    const patch = { f16v4BoardMode: nextLayout.mode };
    const lostRuns = lostControllerStrips(project, controller, { ...controller, ...patch }, libraries);
    const proceed = () => updateProjectController(project.id, controller.id, patch);
    if (!lostBoards.length && !lostRuns.length) return proceed();
    reviewSwitch({
      title: `Switch to Board Configuration ${nextLayout.mode}?`,
      reason: <><strong>{controller.label}</strong> uses ports that are not available in the new configuration.</>,
      detail: { title: 'New F16v4 configuration', content: nextLayout.label },
      impact: <>
        {!!lostBoards.length && <p><strong>Receivers will disconnect:</strong> {lostBoards.map(board => board.label).join(', ')}.</p>}
        {!!lostRuns.length && <p><strong>Data will disconnect:</strong> {lostRuns.map(run => run.name).join(', ')}.</p>}
      </>,
      proceed,
    });
  };

  return (
    <div className="rounded-md border border-slate-200 bg-slate-50/60 p-2.5 dark:border-slate-700 dark:bg-slate-900/40" data-testid="f16v4-settings">
      {switchDialog}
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
