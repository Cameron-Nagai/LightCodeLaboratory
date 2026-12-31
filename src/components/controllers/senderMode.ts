import { boardFitsOnPort, compatibleReceivers, controllerOutputs, incompatibleWiredReceivers, matchingOutput } from '../../engine/receivers';
import { linkedRunGroups } from '../../engine/runChains';
import type { Libraries, Project, ProjectController, ProjectReceiver } from '../../types/models';

export const modeName = (expanded: boolean) => expanded ? 'Expanded Mode' : 'Normal Mode';
export const shortName = (name: string) => name.replace(/^Advatek PixLite /, '');

export interface SenderChange {
  controller: ProjectController;
  expanded: boolean;
  receiver?: ProjectReceiver;
  port?: number;
}

interface ModeRequest extends SenderChange {
  project?: Project;
  libraries: Libraries;
}

export function describeReceiver(board: ProjectReceiver, libraries: Libraries) {
  const model = libraries.receivers.find(item => item.id === board.receiverProductId);
  return `${board.label} (${shortName(model?.name ?? board.receiverProductId)})`;
}

/** A different logical port number isn't a lost cable if the same physical socket survives. */
export function lostControllerStrips(project: Project, controller: ProjectController, next: ProjectController, libraries: Libraries) {
  const outputs = controllerOutputs(next, libraries);
  const removed = new Set(controllerOutputs(controller, libraries)
    .filter(output => !matchingOutput(outputs, output)).map(output => output.port));
  return project.runs.filter(run => run.controllerInstanceId === controller.id
    && !run.dataFromRunId && run.controllerPort !== undefined && removed.has(run.controllerPort));
}

export function lostExpandedStrips(project: Project, controller: ProjectController, libraries: Libraries) {
  return lostControllerStrips(project, controller, { ...controller, expandedMode: undefined }, libraries);
}

export function wiredClockedStrips(project: Project, controller: ProjectController, libraries: Libraries, receiverId?: string) {
  const outputs = controllerOutputs(controller, libraries);
  return linkedRunGroups(project.runs, 'dataFromRunId').flatMap(group => {
    const root = group[0];
    if (root.controllerInstanceId !== controller.id || root.dataDisconnected) return [];
    const wired = outputs.some(output => !output.dataOnly && (root.controllerPort === output.port
      || (root.controllerPort === undefined && !receiverId && project.assumptions.autoControllerEnabled !== false))
      && (!receiverId || output.receiver?.id === receiverId));
    return wired ? group.filter(run => libraries.leds.find(led => led.id === run.ledProductId)?.protocol === 'spi') : [];
  });
}

export function senderModeWarning({ project, controller, libraries, expanded }: ModeRequest) {
  const product = libraries.controllers.find(item => item.id === controller.controllerLibraryId);
  if (product?.longRange) {
    const supported = compatibleReceivers(product, { expandedMode: expanded }, libraries);
    const conflicts = incompatibleWiredReceivers(controller, supported.map(model => model.id));
    if (conflicts.length) {
      const jacks = conflicts.map(board => `RJ45 ${board.senderPort}: ${describeReceiver(board, libraries)}`).join('\n');
      const which = conflicts.length === 1 ? 'This receiver is' : 'These receivers are';
      return `Cannot switch ${controller.label} to ${modeName(expanded)}. ${which} not compatible:\n\n${jacks}\n\nDisconnect ${conflicts.length === 1 ? 'it' : 'them'} or select a compatible model first.`;
    }
    const invalid = controller.receivers?.find(board => board.senderPort !== undefined
      && !boardFitsOnPort(controller, product, board.senderPort, supported.find(r => r.id === board.receiverProductId), libraries, board.id));
    if (invalid) return `Cannot switch ${controller.label} to ${modeName(expanded)}. Check RJ45 ${invalid.senderPort} for ${describeReceiver(invalid, libraries)}. Each receiver needs a valid, available jack.`;
  }

  if (project && expanded) {
    const clocked = wiredClockedStrips(project, controller, libraries);
    if (clocked.length) return `Cannot switch ${controller.label} to Expanded Mode. These clocked LEDs need a separate clock signal:\n\n${clocked.map(run => run.name).join('\n')}\n\nDisconnect them or move them to another data + clock output first.`;
  }
}

/** If the board is unsupported in both modes, prefer keeping the current mode
 * on a replacement sender. A jack request may offer either mode explicitly. */
export function receiverRequirement(project: Project, libraries: Libraries, controller: ProjectController, receiver: ProjectReceiver) {
  const product = libraries.controllers.find(item => item.id === controller.controllerLibraryId);
  const expanded = !controller.expandedMode;
  const otherMode = product?.supportsExpandedMode && compatibleReceivers(product, { expandedMode: expanded }, libraries)
    .some(item => item.id === receiver.receiverProductId);
  if (!otherMode) {
    const model = product ? ` (${shortName(product.name)})` : '';
    return { controller, receiver, expanded: Boolean(controller.expandedMode),
      message: `${describeReceiver(receiver, libraries)} is not compatible with ${controller.label}${model}. Choose a compatible receiver or sender.` };
  }
  const warning = senderModeWarning({ project, controller, libraries, expanded });
  const message = warning ? `${receiver.label} requires ${modeName(expanded)}.\n\n${warning}`
    : `${describeReceiver(receiver, libraries)} requires ${modeName(expanded)} on ${controller.label}.`;
  return { controller, receiver, expanded, message };
}
