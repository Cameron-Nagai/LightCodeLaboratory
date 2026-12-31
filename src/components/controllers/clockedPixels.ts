import { compatibleReceivers, controllerOutputs, matchingOutput, receiverCapacity, type ControllerOutput } from '../../engine/receivers';
import type { AppState } from '../../store/useAppStore';
import type { Libraries, Project, ProjectController, ProjectReceiver, Run } from '../../types/models';
import { describeReceiver, lostExpandedStrips, senderModeWarning, shortName, wiredClockedStrips } from './senderMode';

export type ClockIssue =
  | { kind: 'blocked'; reason: string }
  | { kind: 'switch'; controllerId: string; normalPort?: number; destination: string };

export interface ClockCheck {
  runId: string;
  strip: string;
  issue: ClockIssue;
}

export interface ClockTarget {
  run: Run;
  socket?: ControllerOutput;
}

/** A replacement has to serve the requested physical socket, not whichever
 * receiver happens to inherit the same logical port number on the new model. */
export function clockHardwareRequest(project: Project, libraries: Libraries, checks: ClockCheck[], runs: Run[], updates: Partial<Run>) {
  const affected = new Set(checks.map(check => check.runId));
  const checked = runs.filter(run => affected.has(run.id));
  if (!affected.size || checked.length !== affected.size) return;
  // A shared bulk destination must fit the whole selection, not only its SPI strips.
  const selected = updates.controllerInstanceId && 'controllerPort' in updates ? runs : checked;
  const proposed = selected.map(run => ({ ...run, ...updates }));
  const controller = project.controllers.find(item => item.id === proposed[0]?.controllerInstanceId);
  if (!controller || proposed.some(run => run.controllerInstanceId !== controller.id || (run.dataFromRunId && !updates.controllerInstanceId))) return;
  const outputs = controllerOutputs(controller, libraries);
  const clock: ClockTarget[] = [];
  for (const run of proposed) {
    const socket = outputs.find(output => output.port === run.controllerPort);
    if (run.controllerPort !== undefined && !socket) return;
    clock.push({ run: { ...run, dataFromRunId: undefined, dataDisconnected: undefined }, socket });
  }
  return { controller, clock, expanded: false };
}

function clockAlternative(controller: ProjectController, libraries: Libraries) {
  const product = libraries.controllers.find(item => item.id === controller.controllerLibraryId);
  const normal = { ...controller, expandedMode: undefined };
  const models = product?.longRange ? compatibleReceivers(product, normal, libraries)
    .filter(board => !receiverCapacity(product, normal, board).dataOnly).map(board => shortName(board.name)) : [];
  return models.length
    ? `Use ${models.join(' or ')} on ${controller.label} in Normal Mode.`
    : 'Choose a data + clock output instead.';
}

/** A receiver's manually wired strips follow the board when its model or sender changes. */
export function receiverClockCheck(project: Project, libraries: Libraries, owner: ProjectController, board: ProjectReceiver, target: ProjectController, targetPort?: number): ClockCheck | undefined {
  if (board.senderPort === undefined) return;
  const run = wiredClockedStrips(project, owner, libraries, board.id)[0];
  if (!run) return;
  const product = libraries.controllers.find(item => item.id === target.controllerLibraryId);
  const model = libraries.receivers.find(item => item.id === board.receiverProductId);
  const capacity = product && model && receiverCapacity(product, { ...target, expandedMode: undefined }, model);
  const strip = { runId: run.id, strip: run.name };
  if (!capacity?.outputs || capacity.dataOnly) {
    const reason = `${describeReceiver(board, libraries)} cannot provide a clock on ${target.label}. ${clockAlternative(target, libraries)}`;
    return { ...strip, issue: { kind: 'blocked', reason } };
  }
  if (!target.expandedMode || !product?.supportsExpandedMode) return;
  const warning = senderModeWarning({ controller: target, libraries, expanded: false });
  const destination = `${target.label}: ${board.label}${targetPort ? ` \u00b7 RJ45 ${targetPort}` : ''}`;
  return { ...strip, issue: warning ? { kind: 'blocked', reason: warning }
    : { kind: 'switch', controllerId: target.id, destination } };
}

/** Keyed by the current logical port. Never substitute another board or local output. */
export function clockPortIssues(controller: ProjectController, libraries: Libraries, outputs: ControllerOutput[]) {
  const issues = new Map<number, ClockIssue>();
  if (!outputs.some(output => output.dataOnly)) return issues;
  const product = libraries.controllers.find(item => item.id === controller.controllerLibraryId);
  const expanded = product?.supportsExpandedMode && controller.expandedMode;
  const normal = { ...controller, expandedMode: undefined };
  const warning = expanded && senderModeWarning({ controller, libraries, expanded: false });
  const clocked = expanded ? controllerOutputs(normal, libraries).filter(output => !output.dataOnly) : [];
  const fix = clockAlternative(controller, libraries);

  for (const output of outputs) {
    if (!output.dataOnly) continue;
    const next = matchingOutput(clocked, output);
    if (next && !warning) {
      issues.set(output.port, {
        kind: 'switch', controllerId: controller.id, normalPort: next.port,
        destination: `${controller.label}: ${next.label}`,
      });
      continue;
    }

    const source = output.receiver ? `${describeReceiver(output.receiver, libraries)} on ${controller.label}` : controller.label;
    const remaining = clocked.filter(other => other.receiver?.id === output.receiver?.id);
    let reason = `${source} is data-only. ${fix}`;
    if (warning) {
      reason = `${source} has no clock in Expanded Mode.\n\n${warning}${next ? '' : ` ${fix}`}`;
    } else if (remaining.length) {
      const first = remaining[0].output, last = remaining[remaining.length - 1].output;
      reason = `Output ${output.output} on ${source} exists only in Expanded Mode. Choose ${first === last ? `output ${first}` : `an output from ${first} to ${last}`} to switch to Normal Mode and use a clock.`;
    }
    issues.set(output.port, { kind: 'blocked', reason });
  }
  return issues;
}

export function singleWireClockIssue(source: string): ClockIssue {
  return { kind: 'blocked', reason: `${source} has a single-wire data output. Connect the clocked LEDs to a data + clock output instead.` };
}

/** Inspect the proposed LED and wiring together, including bulk edits that change both. */
export function clockChecksForEdit(project: Project, libraries: Libraries, runs: Run[], updates: Partial<Run>): ClockCheck[] {
  if (!updates.ledProductId && !updates.controllerInstanceId && !('controllerPort' in updates) && !updates.dataFromRunId) return [];
  const checks: ClockCheck[] = [];
  const clocks = new Map<string, Map<number, ClockIssue>>();
  const selected = new Map(runs.map(run => [run.id, run]));
  const protocol = (id: string) => libraries.leds.find(led => led.id === id)?.protocol;
  if (updates.ledProductId && protocol(updates.ledProductId) === 'single_wire') {
    // Changing the upstream strip must not remove the clock from a downstream SPI strip.
    for (const child of project.runs) {
      const source = child.dataFromRunId && selected.get(child.dataFromRunId);
      if (!source || selected.has(child.id) || protocol(child.ledProductId) !== 'spi') continue;
      checks.push({ runId: child.id, strip: child.name, issue: singleWireClockIssue(source.name) });
    }
    return checks;
  }
  for (const run of runs) {
    const next = { ...run, ...updates };
    if (protocol(next.ledProductId) !== 'spi') continue;
    const check = (issue: ClockIssue) => checks.push({ runId: run.id, strip: next.name, issue });
    if (next.dataFromRunId && !updates.controllerInstanceId) {
      const source = project.runs.find(item => item.id === next.dataFromRunId);
      if (source && !(updates.ledProductId && selected.has(source.id)) && protocol(source.ledProductId) === 'single_wire') {
        check(singleWireClockIssue(source.name));
      }
      continue;
    }
    const controller = project.controllers.find(item => item.id === next.controllerInstanceId);
    if (!controller) continue;
    let issues = clocks.get(controller.id);
    if (!issues) {
      const outputs = controllerOutputs(controller, libraries);
      issues = clockPortIssues(controller, libraries, outputs);
      // Controller-only assignments can use any suitable port, not necessarily the first one.
      if (!outputs.length) {
        issues.set(0, { kind: 'blocked', reason: `${controller.label} has no active pixel outputs. ${clockAlternative(controller, libraries)}` });
      } else if (outputs.length === issues.size) {
        const choices = [...issues.values()];
        const choice = choices.find(item => item.kind === 'switch');
        issues.set(0, choice ? { kind: 'switch', controllerId: controller.id, destination: controller.label } : choices[0]);
      }
      clocks.set(controller.id, issues);
    }
    const issue = issues.get(next.controllerPort ?? 0);
    if (issue) check(issue);
  }
  return checks;
}

export function clockSwitches(checks: ClockCheck[]) {
  return checks.flatMap(({ issue }) => issue.kind === 'switch' ? [issue] : []);
}

/** Already-pinned runs follow their board via the store; only a newly chosen port needs remapping. */
export function applyClockEdit(store: AppState, projectId: string, checks: ClockCheck[], updates: Partial<Run>, apply: (patch: Partial<Run>) => void) {
  const switches = clockSwitches(checks);
  if (!switches.length || switches.length !== checks.length) return;
  store.batchEdits(() => {
    for (const id of new Set(switches.map(item => item.controllerId))) {
      store.updateProjectController(projectId, id, { expandedMode: undefined });
    }
    // Changing ports can also remove the old socket, which clears its controller in the store.
    const { controllerId, normalPort } = switches[0];
    apply('controllerPort' in updates ? { ...updates, controllerInstanceId: controllerId, controllerPort: normalPort } : updates);
  });
}

export function applyClockHardware(store: AppState, projectId: string, patch: Pick<Project, 'controllers' | 'runs'>,
  clock: ClockTarget[], updates: Partial<Run>, apply: (patch: Partial<Run>) => void) {
  // An explicit bulk port edit has one destination. LED-only edits follow the
  // individual sockets already remapped in the proposed controller patch.
  const { run, socket } = clock[0];
  const controller = patch.controllers.find(item => item.id === run.controllerInstanceId);
  if (!controller) return;
  const outputs = controllerOutputs(controller, store.libraries).filter(output => !output.dataOnly);
  if (!outputs.length || clock.some(item => item.socket && !matchingOutput(outputs, item.socket))) return;
  const output = socket && matchingOutput(outputs, socket);
  store.batchEdits(() => {
    store.updateProject(projectId, patch);
    apply('controllerPort' in updates ? { ...updates, controllerInstanceId: controller.id, controllerPort: output?.port } : updates);
  });
}

export function lostClockSwitchConnections(project: Project, libraries: Libraries, checks: ClockCheck[], reassigned?: Run[]) {
  const targets = new Set(reassigned?.map(run => run.id) ?? checks.map(check => check.runId));
  const switching = new Set(clockSwitches(checks).map(item => item.controllerId));
  return project.controllers.filter(controller => switching.has(controller.id))
    .flatMap(controller => lostExpandedStrips(project, controller, libraries))
    .filter(run => !targets.has(run.id)).map(run => run.name);
}
