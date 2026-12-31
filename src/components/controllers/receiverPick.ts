import type { ControllerProduct, Libraries, Project, ProjectController } from '../../types/models';
import { chainBoardsOn, chainPortCount, chainSlotCapacity, receiverIdsForMode, senderHasCapacityFor, senderPortNumbers } from '../../engine/receivers';
import { partialPixLitePairing } from '../../engine/pixLite';

/**
 * Receiver boards can be picked in the controller library dropdowns using values
 * prefixed with `receiver:` so they never collide with controller product ids.
 * A picked receiver is added as a board on a long-range sender instance, then
 * wired/configured from that sender's receiver settings.
 */
export const RECEIVER_PICK_PREFIX = 'receiver:';
export const receiverPickValue = (receiverProductId: string) => `${RECEIVER_PICK_PREFIX}${receiverProductId}`;
export const isReceiverPick = (value: string) => value.startsWith(RECEIVER_PICK_PREFIX);
export const receiverPickId = (value: string) => value.slice(RECEIVER_PICK_PREFIX.length);

export interface SenderCandidate {
  instance: ProjectController;
  product: ControllerProduct;
}

/** Long-range sender instances in the project that can host receiver boards. */
export function longRangeSenders(project: Project, libraries: Libraries): SenderCandidate[] {
  return project.controllers.flatMap((instance) => {
    const product = libraries.controllers.find((candidate) => candidate.id === instance.controllerLibraryId);
    return product?.longRange && chainPortCount(product, instance) > 0 ? [{ instance, product }] : [];
  });
}

export function senderSupportsReceiver({ product, instance }: SenderCandidate, receiverProductId: string): boolean {
  return receiverIdsForMode(product, Boolean(instance.expandedMode)).includes(receiverProductId);
}

export function pairingNote(product: ControllerProduct, expanded: boolean, receiverId: string) {
  switch (partialPixLitePairing(product, expanded, receiverId)) {
    case 'limited-pinout': return ' (partial, data-only, Expanded Mode OFF)';
    case 'shared-connectors': return ' (partial, data-only, R4D-S recommended)';
    default: return '';
  }
}

export function receiverHostLabel({ product, instance }: SenderCandidate, receiverId: string) {
  return instance.label + pairingNote(product, Boolean(instance.expandedMode), receiverId);
}

export interface ReceiverPickOption {
  hosts: SenderCandidate[];
  disabledReason?: string;
}

/** The first free, fully supported pairing wins. Partial pairings remain explicit choices. */
function receiverPickOption(senders: SenderCandidate[], id: string, libraries?: Libraries): ReceiverPickOption {
  const compatible = senders.filter(sender => senderSupportsReceiver(sender, id));
  const hosts = compatible.filter(sender => !senderBoardCapacityFull(sender, libraries, id));
  if (hosts.length) {
    const partial = ({ product, instance }: SenderCandidate) => Number(Boolean(partialPixLitePairing(product, Boolean(instance.expandedMode), id)));
    return { hosts: hosts.sort((a, b) => partial(a) - partial(b)) };
  }
  if (compatible.length) return { hosts, disabledReason: 'No free receiver slots in this mode' };
  const other = senders.find(({ product, instance }) => product.supportsExpandedMode && receiverIdsForMode(product, !instance.expandedMode).includes(id));
  const disabledReason = other
    ? `Requires ${other.instance.expandedMode ? 'Normal' : 'Expanded'} Mode on ${other.instance.label}`
    : 'Needs a compatible long-range sender';
  return { hosts, disabledReason };
}

export function receiverPickOptions(project: Project, libraries: Libraries, excludeControllerId?: string) {
  const senders = longRangeSenders(project, libraries).filter(sender => sender.instance.id !== excludeControllerId);
  return new Map(libraries.receivers.map(receiver => [receiver.id, receiverPickOption(senders, receiver.id, libraries)]));
}

export function defaultSenderForReceiver(senders: SenderCandidate[], receiverProductId: string, libraries?: Libraries): SenderCandidate | undefined {
  if (libraries && !libraries.receivers.some(receiver => receiver.id === receiverProductId)) return;
  return receiverPickOption(senders, receiverProductId, libraries).hosts[0];
}

/** Check actual jacks, not inventory count: disconnected spares don't occupy an output. */
export function senderBoardCapacityFull(sender: SenderCandidate, libraries?: Libraries, receiverProductId?: string): boolean {
  const { instance, product } = sender;
  if (libraries) {
    const receiver = libraries.receivers.find(candidate => candidate.id === receiverProductId);
    return !senderHasCapacityFor(instance, product, receiver, libraries);
  }
  return senderPortNumbers(product, instance).every(port => chainBoardsOn(instance, port).length >= chainSlotCapacity(product));
}

/** Long-range senders — excluding the given controller — with a free receiver-board slot. */
export function conversionHosts(project: Project, libraries: Libraries, excludeControllerId: string): SenderCandidate[] {
  return longRangeSenders(project, libraries).filter((sender) => (
    sender.instance.id !== excludeControllerId && !senderBoardCapacityFull(sender, libraries)
  ));
}

/**
 * Use the same sender preference as a new receiver, but require a free slot.
 * The controller being converted is excluded since it
 * ceases to exist — a sender can never host a board on itself after removal.
 */
export function conversionHostFor(
  project: Project,
  libraries: Libraries,
  excludeControllerId: string,
  receiverProductId: string,
): SenderCandidate | undefined {
  return defaultSenderForReceiver(conversionHosts(project, libraries, excludeControllerId), receiverProductId, libraries);
}

/**
 * Shared handler for picking a receiver product in a controller's model dropdown:
 * the controller instance is removed and a receiver board is created on the best
 * host sender (carrying over the controller's DC power feed). Runs wired to the
 * controller are disconnected and, if the controller was itself a sender, its
 * receiver boards are removed with it — the confirm dialog says so. Always call
 * through the store action so the mutation stays atomic; returns the new board id,
 * or undefined when the user cancelled or no host sender has a free slot.
 */
export function confirmAndConvertControllerToReceiver(options: {
  project: Project;
  libraries: Libraries;
  controller: ProjectController;
  receiverProductId: string;
  convertControllerToReceiver: (projectId: string, controllerId: string, receiverProductId: string) => string | undefined;
}): string | undefined {
  const { project, libraries, controller, receiverProductId, convertControllerToReceiver } = options;
  const receiver = libraries.receivers.find((candidate) => candidate.id === receiverProductId);
  if (!receiver) return undefined;
  const host = conversionHostFor(project, libraries, controller.id, receiverProductId);
  if (!host) {
    window.alert(
      `"${receiver.name}" needs a long-range sender with a free slot that supports it in the current mode. Check the sender model and Expanded Mode setting.`,
    );
    return undefined;
  }
  const wiredRuns = project.runs.filter((run) => run.controllerInstanceId === controller.id).length;
  const nestedBoards = (controller.receivers ?? []).length;
  const consequences = [
    `"${controller.label}" will be removed and the receiver added to "${receiverHostLabel(host, receiverProductId)}".`,
  ];
  if (wiredRuns > 0) consequences.push(`${wiredRuns} LED strip${wiredRuns === 1 ? '' : 's'} wired to it will be disconnected.`);
  if (nestedBoards > 0) consequences.push(`Its ${nestedBoards} receiver board${nestedBoards === 1 ? '' : 's'} will be removed with it.`);
  const powered = controller.powerPsuInstanceId || controller.powerDistroInstanceId;
  if (powered) consequences.push('Its DC power feed will be transferred to the receiver board.');
  if (!window.confirm(`Convert "${controller.label}" into a ${receiver.name} board?\n\n${consequences.join('\n')}`)) return undefined;
  const receiverId = convertControllerToReceiver(project.id, controller.id, receiverProductId);
  if (!receiverId) window.alert('Conversion failed — no sender has a free receiver slot.');
  return receiverId;
}
