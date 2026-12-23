import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { calculateProjectPlan, type PowerPlan } from '../../engine';
import { legacyMain, recalculateAutoPower, useAppStore } from '../../store/useAppStore';
import type { DiagramProps } from './editorGraph';

function counts(power: PowerPlan) {
  return [
    power.psuInstancePlans.length + power.psuGroups.reduce((sum, group) => sum + group.count, 0)
      + power.distroPlans.filter(board => board.distro.psuProductId && !board.distro.psuInstanceId).length,
    power.distroPlans.length,
    power.mains.circuits.length,
  ];
}

export function RecalculateAutoPower({ project, libraries, plan, close }: DiagramProps & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const apply = useAppStore(state => state.recalculateAutoPower);
  const settings = project.assumptions;
  const disabled = settings.autoPsuEnabled === false || !settings.autoDistroEnabled || !settings.autoMainsEnabled;
  const [enableAll, setEnableAll] = useState(false);
  const [releasePins, setReleasePins] = useState(false);
  const [reassignCables, setReassignCables] = useState(Boolean(project.powerOverride));
  const [includeLegacyMains, setIncludeLegacyMains] = useState(false);
  const legacy = project.acMains?.slice(1).filter(legacyMain) ?? [];
  const preview = useMemo(() => {
    const next = recalculateAutoPower(project, libraries, { enableAll, releasePins, reassignCables, includeLegacyMains });
    return calculateProjectPlan(next, libraries);
  }, [project, libraries, enableAll, releasePins, reassignCables, includeLegacyMains]);
  const before = counts(plan.powerPlan);
  const after = counts(preview.powerPlan);
  const errors = preview.validationIssues.filter(issue => issue.severity === 'error').length;
  const inactive = !enableAll && settings.autoPsuEnabled === false && !settings.autoMainsEnabled;
  useLayoutEffect(() => { dialog.current?.showModal(); }, []);

  return <dialog ref={dialog} onCancel={close} aria-labelledby="recalculate-title"
    className="max-h-[90dvh] w-[min(30rem,calc(100vw-2rem))] space-y-4 overflow-y-auto rounded-xl border border-slate-300 bg-white p-5 text-sm text-slate-800 shadow-2xl backdrop:bg-slate-950/60 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100">
    <h2 id="recalculate-title" className="flex items-center gap-2 text-base font-semibold">
      <AlertTriangle size={19} className="text-amber-500" />Recalculate Auto Assignment?
    </h2>
    {project.powerOverride && <p className="rounded-lg bg-amber-100 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
      <strong className="block">AUTO OVERRIDDEN</strong>
      Resuming Auto clears manual cable moves and swaps on automatic modules. Cancel to keep your current wiring.
    </p>}
    <p>Rebuild automatic power wiring from the current strip specs, injection points and manual loads. This project will favor fewer modules over lowest cost and balance loads within their limits.</p>
    <p>Automatic connections, models and the parts list may change. Unneeded automatic AC circuits may be removed. Manual hardware, direct wiring, disconnected strips and data assignments stay in place.</p>
    <div className="space-y-2 text-xs">
      {disabled && <label className="flex items-start gap-2">
        <input type="checkbox" checked={enableAll} onChange={event => setEnableAll(event.target.checked)} />
        Enable all three automatic systems. Otherwise only enabled systems are recalculated.
      </label>}
      {!project.powerOverride && (enableAll || settings.autoPsuEnabled !== false) && (project.autoOutputPins || project.autoFeedSources) &&
        <label className="flex items-start gap-2 rounded-lg border border-sky-500/50 bg-sky-500/10 p-3">
          <input type="checkbox" checked={releasePins || reassignCables} disabled={releasePins} onChange={event => setReassignCables(event.target.checked)} />
          <span><strong className="block">Return moved cables to Auto</strong>
            Clear manual moves and swaps on automatic PSUs and distros. Otherwise, keep your overrides where possible.</span>
        </label>}
      {(enableAll || settings.autoPsuEnabled !== false) && <label className="flex items-start gap-2">
        <input type="checkbox" checked={releasePins} onChange={event => setReleasePins(event.target.checked)} />
        Reset all automatic power overrides, including moved cables, pinned outputs, PSU models and AC assignments.
      </label>}
      {(enableAll || settings.autoMainsEnabled) && legacy.length > 0 && <label className="flex items-start gap-2">
        <input type="checkbox" checked={includeLegacyMains} onChange={event => setIncludeLegacyMains(event.target.checked)} />
        Allow removal of surplus older circuits ({legacy.map(main => main.name).join(', ')}). Older projects did not distinguish automatic from manual circuits.
      </label>}
    </div>
    <div aria-live="polite" className="grid grid-cols-3 gap-2 text-center">
      {['PSUs', 'Distros', 'AC circuits'].map((name, i) => <div key={name} className="rounded-lg bg-slate-100 p-2 dark:bg-slate-800">
        <div className="text-xs">{name}</div>
        <strong className="text-lg tabular-nums">{before[i]} &rarr; {after[i]}</strong>
      </div>)}
    </div>
    {inactive ? <p>Enable automatic power above to recalculate.</p> : <>
      {errors > 0 && <p className="text-amber-700 dark:text-amber-300">Preview: {errors} validation {errors === 1 ? 'error' : 'errors'}. Review Validation before wiring.</p>}
      <p className="text-xs">Check the updated diagram before installation. Undo restores the previous plan.</p>
    </>}
    <div className="flex justify-end gap-2">
      <button type="button" className="rounded-lg border border-slate-400 px-3 py-2" onClick={close}>Cancel</button>
      <button type="button" disabled={inactive} className="rounded-lg bg-sky-600 px-3 py-2 font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
        onClick={() => { apply(project.id, { enableAll, releasePins, reassignCables, includeLegacyMains }); close(); }}>
        {project.powerOverride ? 'Resume Auto & Recalculate' : 'Recalculate'}
      </button>
    </div>
  </dialog>;
}
