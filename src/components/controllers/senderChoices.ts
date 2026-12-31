import { calculateProjectPlan } from '../../engine';
import { pixelGroundKey } from '../../engine/busBar';
import { hasControllerEthernet } from '../../engine/controllerEthernet';
import { pixelGroundPortCount } from '../../engine/controllerPower';
import { controllerPixelBudget } from '../../engine/dataPlan';
import { linkedGroundPins } from '../../engine/groundLinks';
import { receiverPowerSpec } from '../../engine/receiverPower';
import { boardFitsOnPort, compatibleReceivers, controllerOutputs, isChainSender, matchingOutput, receiverCapacity } from '../../engine/receivers';
import { reconcileReceiverRunPorts } from '../../store/useAppStore';
import type { ControllerProduct, Libraries, Project, ProjectController, ProjectReceiver, ReceiverProduct, Run } from '../../types/models';
import type { ClockTarget } from './clockedPixels';
import { wiredClockedStrips, type SenderChange } from './senderMode';

export interface HardwareRequest extends SenderChange {
  clock?: ClockTarget[];
  disconnect?: ProjectReceiver;
}

export type SenderPatch = Pick<Project, 'controllers' | 'runs'>;

interface ReceiverChoice {
  board: ProjectReceiver;
  models: ReceiverProduct[];
}

function lastGroundPin(project: Project, board: ProjectReceiver | ProjectController) {
  const kind = 'receiverProductId' in board ? 'receiver' : 'controller';
  const pins = [...linkedGroundPins(project, `${kind}:${board.id}`).keys(), ...Object.keys(board.distroGrounds ?? {}).map(Number)];
  for (const run of project.runs) {
    const ground = run.pixelSignalGround;
    if (ground && (kind === 'receiver' ? ground.receiverId : ground.controllerId) === board.id) pins.push(ground.port);
  }
  for (const distro of project.distros) {
    for (const key of Object.values(distro.busBar?.returns ?? {})) {
      const pin = Number(key.split(':')[1]);
      if (key === pixelGroundKey(kind, board.id, pin)) pins.push(pin);
    }
  }
  return Math.max(0, ...pins);
}

/** Only evaluated on a real request, never by a handle hover or a port picker.
 * Check the proposed strips as well as the existing power and data loads. */
function fitsWiring(project: Project, libraries: Libraries, next: ProjectController, assigned: Set<string>, clock: ClockTarget[] = []) {
  const outputs = controllerOutputs(next, libraries);
  const edits = new Map<string, Run>();
  for (const { run, socket } of clock) {
    const output = socket ? matchingOutput(outputs, socket) : outputs.find(item => !item.dataOnly);
    if (!output || output.dataOnly) return false;
    edits.set(run.id, { ...run, controllerPort: socket ? output.port : undefined });
  }
  const { patch, lost } = senderPatch(project, libraries, next, clock);
  if (lost.length) return false;
  const runs = patch.runs.map(run => edits.get(run.id) ?? run);
  for (const run of edits.values()) if (!project.runs.some(item => item.id === run.id)) runs.push(run);
  const { dataPlan, validationIssues } = calculateProjectPlan({ ...project, ...patch, runs }, libraries);
  if (dataPlan.assignments.some(item => !item.assigned && (edits.has(item.runId)
    ? edits.get(item.runId)?.controllerPort || project.assumptions.autoControllerEnabled !== false
    : assigned.has(item.runId)))) return false;
  const ports = dataPlan.portUsage.filter(port => port.controllerId === next.id);
  const product = libraries.controllers.find(item => item.id === next.controllerLibraryId);
  const budget = controllerPixelBudget(product, next, ports);
  return !ports.some(port => port.overloaded) && ports.reduce((sum, port) => sum + port.pixelCount, 0) <= budget.total
    && !validationIssues.some(issue => issue.severity === 'error' && issue.controllerId === next.id
      && /^(controller|receiver)-(power|output)-.*(voltage|overload|unsupported)/.test(issue.code));
}

/** Evaluate the requested mode and, for a cable drop, the proposed jack together.
 * A controller alternative must keep every board; a receiver alternative can
 * change only the boards that prevent the requested connection. */
export function senderChoices(project: Project, libraries: Libraries, request: HardwareRequest) {
  const { controller, expanded, receiver, port, clock } = request;
  const current = libraries.controllers.find(item => item.id === controller.controllerLibraryId);
  if (!current || isChainSender(current) || (!current.longRange && expanded)) return;
  const clocked = wiredClockedStrips(project, controller, libraries);
  const boards = (controller.receivers ?? []).map(board => board.id === request.disconnect?.id ? { ...board, senderPort: undefined } : board);
  if (receiver) {
    const owner = project.controllers.find(item => item.receivers?.some(board => board.id === receiver.id));
    if (!owner || isChainSender(libraries.controllers.find(item => item.id === owner.controllerLibraryId))) return;
    const index = boards.findIndex(board => board.id === receiver.id);
    const next = port === undefined ? receiver : { ...receiver, senderPort: port };
    if (index >= 0) boards[index] = next;
    else if (port !== undefined) boards.push(next);
    else return;
  }
  const required = boards.filter(board => board.senderPort !== undefined || board.id === receiver?.id);
  if (!required.length && current.longRange) return;
  const target = { ...controller, receivers: current.longRange ? boards : undefined, expandedMode: expanded || undefined };
  const plan = calculateProjectPlan(project, libraries);
  const assigned = new Set(plan.dataPlan.assignments.filter(item => item.assigned && item.controllerId === controller.id).map(item => item.runId));
  const ground = lastGroundPin(project, controller);
  const powerPort = Math.max(0, ...project.runs.filter(run => run.powerControllerId === controller.id).map(run => run.controllerPowerOutput ?? 1));
  const clocks = new Map<string, number>();
  const spi = new Set(libraries.leds.filter(led => led.protocol === 'spi').map(led => led.id));
  const needsClock = new Set(project.runs.filter(run => spi.has(run.ledProductId)).map(run => run.id));
  const rgbw = new Set(plan.dataPlan.patchTable.filter(entry => entry.channels === 4 * entry.pixelCount).map(entry => entry.runId));
  const clockedPorts = new Set(plan.dataPlan.portUsage.filter(port => port.runIds.some(id => needsClock.has(id)))
    .map(port => `${port.controllerId}:${port.port}`));
  for (const cable of plan.dataPlan.cables) {
    if (cable.sourceKind !== 'receiver' || !clockedPorts.has(`${cable.controllerId}:${cable.port}`)) continue;
    clocks.set(cable.sourceId, Math.max(cable.output, clocks.get(cable.sourceId) ?? 0));
  }
  for (const { socket } of clock ?? []) {
    if (socket?.receiver) clocks.set(socket.receiver.id, Math.max(socket.output, clocks.get(socket.receiver.id) ?? 0));
  }
  function keepsPower(board: ProjectReceiver, model: ReceiverProduct) {
    if ((model.pixelGroundPorts ?? 0) < lastGroundPin(project, board)) return false;
    const power = plan.powerPlan.receiverPlans.find(item => item.receiver.id === board.id);
    const spec = receiverPowerSpec(model.id);
    if (project.runs.some(run => run.powerReceiverId === board.id && (run.receiverPowerOutput ?? 1) > (spec?.outputs ?? 0))) return false;
    if (!power) return true;
    if (!spec) return !power.outputs.length && !power.inputVoltage;
    return !power.mixedVoltage && (!power.inputVoltage || spec.voltages.includes(power.inputVoltage))
      && (!power.voltage || spec.voltages.includes(power.voltage)) && power.totalAmps <= spec.maxAmps
      && power.outputs.every(pin => pin.output <= spec.outputs && pin.amps <= spec.maxAmpsPerOutput);
  }

  function supports(product: ControllerProduct, sender: ProjectController, board: ProjectReceiver, model: ReceiverProduct) {
    if (board.senderPort !== undefined && !boardFitsOnPort(sender, product, board.senderPort, model, libraries, board.id)) return false;
    const original = controller.receivers?.find(item => item.id === board.id) ?? board;
    if (original.receiverProductId !== model.id && !keepsPower(board, model)) return false;
    const capacity = receiverCapacity(product, sender, model);
    const output = clocks.get(board.id);
    if (!capacity.outputs || (output && (capacity.dataOnly || capacity.outputs < output))) return false;
    return !plan.dataPlan.portUsage.some(usage => usage.receiverId === board.id && usage.pixelCount >
      (usage.runIds.some(id => rgbw.has(id)) ? capacity.maxRgbwPixelsPerOutput ?? capacity.maxPixelsPerOutput : capacity.maxPixelsPerOutput));
  }

  const controllers: ProjectController[] = [];
  for (const product of libraries.controllers) {
    if (Boolean(product.longRange) !== Boolean(current.longRange) || isChainSender(product)
      || Boolean(product.acInput) !== Boolean(current.acInput) || !product.protocolsSupported.includes(controller.protocol)
      || pixelGroundPortCount(product) < ground || (product.pixelPower?.outputs ?? 0) < powerPort) continue;
    // Avoid recommending generic catalog entries with no documented clock capability.
    if (!product.longRange && !product.supportsExpandedMode && !product.verified && !product.isCustom && product.clocklessOnly !== false) continue;
    if (controller.internalSupplyVoltage && !product.pixelPower?.builtInSupply?.some(item => item.voltage === controller.internalSupplyVoltage)) continue;
    // A mode toggle is exact. A new RJ45 cable may also work without changing modes.
    const modes = receiver ? [Boolean(controller.expandedMode), !controller.expandedMode] : [expanded];
    for (const mode of modes) {
      if (mode && (!product.supportsExpandedMode || clocked.length)) continue;
      const candidate = { ...target, controllerLibraryId: product.id, expandedMode: mode || undefined };
      if (product.id !== current.id) {
        candidate.ethernetEnabled = undefined;
        if (controller.label === current.name) candidate.label = product.name;
      }
      if (controller.ethernetInput && !hasControllerEthernet(candidate)) continue;
      const models = compatibleReceivers(product, candidate, libraries);
      if (!required.every(board => models.some(model => model.id === board.receiverProductId && supports(product, candidate, board, model)))) continue;
      if ((clock || product.id !== current.id) && !fitsWiring(project, libraries, candidate, assigned, clock)) continue;
      controllers.push(candidate);
      break;
    }
  }

  const compatible = compatibleReceivers(current, target, libraries);
  const replacements: ReceiverChoice[] = [];
  for (const board of required) {
    const autoClock = clock?.some(item => !item.socket) && required.length === 1;
    if (compatible.some(model => model.id === board.receiverProductId && supports(current, target, board, model)
      && (!autoClock || !receiverCapacity(current, target, model).dataOnly))) continue;
    // A model edit must keep the model the user just picked. Recommending
    // the original receiver again would only undo their pending edit.
    const changingModel = controller.receivers?.some(item => item.id === board.id && item.receiverProductId !== board.receiverProductId);
    const models = changingModel ? [] : compatible.filter(model => model.id !== board.receiverProductId
      && supports(current, target, board, model) && (!autoClock || !receiverCapacity(current, target, model).dataOnly));
    replacements.push({ board, models });
  }
  const validCombination = (next: ProjectController) => !clock || fitsWiring(project, libraries, next, assigned, clock);
  if (clock && replacements.length && replacements.every(item => item.models.length)) {
    // Test each option with the other conflicting jacks resolved. No receiver
    // is actually picked for the user; confirmation still requires every selection.
    const base = Object.fromEntries(replacements.map(({ board, models }) => [board.id, models[0].id]));
    for (const choice of replacements) {
      choice.models = choice.models.filter(model => validCombination(withReplacements(target, replacements, { ...base, [choice.board.id]: model.id })));
    }
  }
  const canReplace = current.protocolsSupported.includes(controller.protocol) && replacements.length > 0 && replacements.every(item => item.models.length > 0)
    && (!expanded || (current.supportsExpandedMode && !clocked.length));
  // A simple Yes may change the mode and connect the requested jack, never swap hardware.
  const modeSwitch = receiver && Boolean(controller.expandedMode) !== expanded
    && !controller.receivers?.some(board => board.id === receiver.id && board.receiverProductId !== receiver.receiverProductId)
    ? controllers.find(item => item.controllerLibraryId === current.id && Boolean(item.expandedMode) === expanded)
    : undefined;
  return { current, target, controllers, replacements, canReplace, validCombination, modeSwitch };
}

export type SenderChoices = NonNullable<ReturnType<typeof senderChoices>>;

function withReplacements(target: ProjectController, replacements: ReceiverChoice[], selection: Record<string, string>) {
  const receivers = target.receivers?.map(board => replacements.some(item => item.board.id === board.id)
    ? { ...board, receiverProductId: selection[board.id] } : board);
  return { ...target, receivers };
}

export function replaceReceivers(choices: SenderChoices, selection: Record<string, string>) {
  if (!choices.canReplace || !choices.replacements.every(({ board, models }) => models.some(model => model.id === selection[board.id]))) return;
  const next = withReplacements(choices.target, choices.replacements, selection);
  if (choices.replacements.length === 1 || choices.validCombination(next)) return next;
}

/** Preview the exact controller and run patch, including a possible move from a different sender.
 * Don't run the generic model picker's automatic receiver substitutions. */
export function senderPatch(project: Project, libraries: Libraries, next: ProjectController, clock?: ClockTarget[]) {
  const receivers = new Set(next.receivers?.map(board => board.id));
  const controllers = project.controllers.map(controller => {
    if (controller.id === next.id) return next;
    if (!controller.receivers?.some(board => receivers.has(board.id))) return controller;
    return { ...controller, receivers: controller.receivers.filter(board => !receivers.has(board.id)) };
  });
  const { runs } = reconcileReceiverRunPorts(project, { ...project, controllers }, libraries);
  const lost = runs.filter((run, index) => run.dataDisconnected && !project.runs[index].dataDisconnected
    && !clock?.some(item => item.run.id === run.id)).map(run => run.name);
  return { patch: { controllers, runs }, lost };
}
