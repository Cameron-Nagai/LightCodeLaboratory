import { AlertTriangle, Cable } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useWorkspaceStore } from '../../store/useAppStore';
import type { Libraries, Project, Run } from '../../types/models';
import { applyClockEdit, clockChecksForEdit, clockSwitches, lostClockSwitchConnections, type ClockCheck } from './clockedPixels';

interface ClockPrompt {
  project: Project;
  libraries: Libraries;
  checks: ClockCheck[];
  lost: string[];
  proceed?: () => void;
}

export function PixelClockDialog({ checks, lost, proceed, close }: ClockPrompt & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const blocked = checks.filter(check => check.issue.kind === 'blocked');
  const canSwitch = !blocked.length && !!proceed;
  const affected = canSwitch ? checks : blocked;
  const strips = [...new Set(affected.map(check => check.strip))].join(', ');
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return <dialog ref={dialog} aria-labelledby="pixel-clock-title" aria-describedby="pixel-clock-reason"
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); close(); }}
    className="m-auto max-h-[90dvh] w-[min(28rem,calc(100vw-2rem))] space-y-4 overflow-y-auto break-words rounded-xl border border-slate-300 bg-white p-5 text-sm leading-relaxed text-slate-800 shadow-2xl backdrop:bg-slate-950/60 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100">
    <h2 id="pixel-clock-title" className="flex items-center gap-2 text-base font-semibold">
      <AlertTriangle size={20} className="shrink-0 text-amber-500" />
      {canSwitch ? 'Switch to Normal Mode?' : 'Clocked LEDs need a clock output'}
    </h2>
    <div id="pixel-clock-reason" className="space-y-3">
      <p><strong>{strips}</strong> {affected.length === 1 ? 'uses' : 'use'} clocked LEDs (SPI).
        {canSwitch && ' Expanded Mode uses the clock line for data, so it cannot drive these LEDs.'}</p>
      {canSwitch ? <div className="rounded-lg bg-sky-50 p-3 text-sky-900 dark:bg-sky-950 dark:text-sky-100">
        <p className="mb-1 flex items-center gap-2 font-semibold"><Cable size={16} />Connection in Normal Mode</p>
        {[...new Set(clockSwitches(checks).map(item => item.destination))].map(label => <p key={label}>{label}</p>)}
      </div> : [...new Set(blocked.flatMap(({ issue }) => issue.kind === 'blocked' ? [issue.reason] : []))]
        .map(reason => <p key={reason} className="whitespace-pre-line">{reason}</p>)}
      {canSwitch && lost.length > 0 && <p className="rounded-lg bg-amber-100 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
        <strong>Switching will disconnect data for:</strong> {lost.join(', ')}. Normal Mode has fewer outputs.
      </p>}
    </div>
    <div className="flex justify-end gap-2">
      <button type="button" onClick={close} className="min-h-11 min-w-20 rounded-lg border border-slate-300 px-4 font-semibold hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800">
        {canSwitch ? 'No' : 'OK'}
      </button>
      {canSwitch && <button type="button" onClick={() => { close(); proceed(); }}
        className="min-h-11 rounded-lg bg-sky-700 px-4 font-semibold text-white hover:bg-sky-600">Yes, switch</button>}
    </div>
  </dialog>;
}

/** Keep the original selection and project intact until the user approves the complete edit. */
export function usePixelClock(project: Project, libraries: Libraries) {
  const workspace = useWorkspaceStore();
  const [prompt, setPrompt] = useState<ClockPrompt>();
  const reviewClock = (checks: ClockCheck[], proceed?: () => void, reassigned?: Run[]) => {
    const lost = lostClockSwitchConnections(project, libraries, checks, reassigned);
    setPrompt({ project, libraries, checks, lost, proceed });
  };
  const editWithClock = (runs: Run[], updates: Partial<Run>, apply: (patch: Partial<Run>) => void) => {
    const checks = clockChecksForEdit(project, libraries, runs, updates);
    if (!checks.length) return apply(updates);
    reviewClock(checks, () => applyClockEdit(workspace.getState(), project.id, checks, updates, apply), updates.controllerPort ? runs : undefined);
  };
  const clockDialog = prompt && prompt.project === project && prompt.libraries === libraries
    ? createPortal(<PixelClockDialog {...prompt} close={() => setPrompt(undefined)} />, document.body)
    : null;
  return { reviewClock, editWithClock, clockDialog };
}
