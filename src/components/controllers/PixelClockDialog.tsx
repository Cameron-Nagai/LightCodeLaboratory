import { useWorkspaceStore } from '../../store/useAppStore';
import type { Libraries, Project, Run } from '../../types/models';
import type { SwitchPrompt } from '../common/SwitchDialog';
import { applyClockEdit, applyClockHardware, clockChecksForEdit, clockHardwareRequest, clockSwitches, lostClockSwitchConnections, type ClockCheck, type ClockTarget } from './clockedPixels';
import { useSenderChange } from './SenderCompatibilityDialog';
import { senderChoices, type SenderPatch } from './senderChoices';
import { shortName } from './senderMode';

function clockPrompt(checks: ClockCheck[], lost: string[], proceed?: () => void, alternatives?: () => void): SwitchPrompt {
  const blocked = checks.filter(check => check.issue.kind === 'blocked');
  const canSwitch = !blocked.length && !!proceed;
  const affected = blocked.length ? blocked : checks;
  const strips = [...new Set(affected.map(check => check.strip))].join(', ');
  return {
    title: canSwitch ? 'Switch to Normal Mode?' : 'Clocked LEDs need a clock output',
    reason: <div className="space-y-3">
      <p><strong>{strips}</strong> {affected.length === 1 ? 'uses' : 'use'} clocked LEDs (SPI).
        {canSwitch && ' Expanded Mode uses the clock line for data, so it cannot drive these LEDs.'}</p>
      {[...new Set(blocked.flatMap(({ issue }) => issue.kind === 'blocked' ? [issue.reason] : []))]
        .map(reason => <p key={reason}>{reason}</p>)}
    </div>,
    detail: canSwitch ? {
      title: 'Connection in Normal Mode',
      content: [...new Set(clockSwitches(checks).map(item => item.destination))].map(label => <p key={label}>{label}</p>),
    } : undefined,
    impact: canSwitch && lost.length > 0 && <><strong>Switching will disconnect data for:</strong> {lost.join(', ')}. Normal Mode has fewer outputs.</>,
    proceed: canSwitch ? proceed : undefined,
    alternatives,
  };
}

/** Keep the original selection and project intact until the user approves the complete edit. */
export function usePixelClock(project: Project, libraries: Libraries) {
  const workspace = useWorkspaceStore();
  const { reviewHardware, reviewSwitch, hardwareDialog } = useSenderChange(project, libraries);
  const reviewClock = (checks: ClockCheck[], proceed?: () => void, reassigned?: Run[], alternatives?: () => void) => {
    const lost = lostClockSwitchConnections(project, libraries, checks, reassigned);
    reviewSwitch(clockPrompt(checks, lost, proceed, alternatives));
  };
  const reviewClockEdit = (checks: ClockCheck[], runs: Run[], updates: Partial<Run>,
    commit: (patch: SenderPatch, clock: ClockTarget[]) => void, proceed?: () => void) => {
    const request = clockHardwareRequest(project, libraries, checks, runs, updates);
    const blocked = checks.some(check => check.issue.kind === 'blocked');
    const choices = request && senderChoices(project, libraries, request);
    const reassigned = updates.controllerPort ? runs : undefined;
    if (!request || !choices || (!choices.canReplace && !choices.controllers.some(item => item.controllerLibraryId !== choices.current.id))) {
      return reviewClock(checks, proceed, reassigned);
    }
    const { controller, clock } = request;
    const strips = checks.map(check => check.strip).join(', ');
    const reason = `${strips} ${checks.length === 1 ? 'needs' : 'need'} a clock signal (SPI). ${controller.label} (${shortName(choices.current.name)}) `
      + `cannot supply a clock ${controller.expandedMode ? 'in Expanded Mode' : 'on this connection'}.`;
    const alternatives = () => reviewHardware(request, reason, patch => commit(patch, clock), choices);
    if (blocked) return alternatives();
    reviewClock(checks, proceed, reassigned, alternatives);
  };
  const editWithClock = (runs: Run[], updates: Partial<Run>, apply: (patch: Partial<Run>) => void) => {
    const checks = clockChecksForEdit(project, libraries, runs, updates);
    if (!checks.length) return apply(updates);
    reviewClockEdit(checks, runs, updates,
      (patch, clock) => applyClockHardware(workspace.getState(), project.id, patch, clock, updates, apply),
      () => applyClockEdit(workspace.getState(), project.id, checks, updates, apply));
  };
  return { reviewHardware, reviewSwitch, reviewClock, reviewClockEdit, editWithClock, clockDialog: hardwareDialog };
}
