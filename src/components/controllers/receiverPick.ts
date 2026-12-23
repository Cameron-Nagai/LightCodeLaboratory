import type { ControllerProduct, Libraries, Project, ProjectController } from '../../types/models';
import { chainPortCount, senderHasCapacityFor, senderPortNumbers, receiverIdsForMode } from '../../engine/receivers';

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

/** True when the receiver model is supported by the sender in either normal or expanded mode. */
export function senderSupportsReceiver(product: ControllerProduct, receiverProductId: string): boolean {
  if (!product.longRange) return false;
  return receiverIdsForMode(product, false).includes(receiverProductId)
    || receiverIdsForMode(product, true).includes(receiverProductId);
}

/** Default sender for a new board: the first sender with free capacity that supports the model in either mode, else the first available sender. */
export function defaultSenderForReceiver(senders: SenderCandidate[], receiverProductId: string, libraries?: Libraries): SenderCandidate | undefined {
  const available = senders.filter((sender) => !senderBoardCapacityFull(sender, libraries, receiverProductId));
  const pool = available.length > 0 ? available : senders;
  return pool.find((sender) => senderSupportsReceiver(sender.product, receiverProductId)) ?? pool[0];
}

/**
 * True when no chain on the sender can fit even a one-slot receiver board. Point-to-point
 * senders are full at maxReceivers boards; chain senders are full when every chain is out
 * of free slots. Board-size-specific checks belong to firstChainPortWithCapacity — this is
 * the coarse "can it host anything more" test used for dropdown availability.
 */
export function senderBoardCapacityFull(sender: SenderCandidate, libraries?: Libraries, receiverProductId?: string): boolean {
  // Chain-capable senders with library context: exact board-size-aware capacity, including
  // sparse active jack layouts (F16v4 Board Configuration).
  const slots = sender.product.longRange?.chainSlotsPerPort ?? 1;
  if (slots > 1 && libraries) {
    return !senderHasCapacityFor(sender.instance, sender.product, libraries.receivers.find((receiver) => receiver.id === receiverProductId), libraries);
  }
  if (slots <= 1) return (sender.instance.receivers ?? []).length >= (sender.product.longRange?.maxReceivers ?? 0);
  for (const port of senderPortNumbers(sender.product, sender.instance)) {
    const used = (sender.instance.receivers ?? [])
      .filter((board) => board.senderPort === port)
      .reduce((sum, board) => sum + (libraries?.receivers.find((candidate) => candidate.id === board.receiverProductId)?.chainSlots ?? 1), 0);
    if (used < slots) return false;
  }
  return true;
}

/** Long-range senders — excluding the given controller — with a free receiver-board slot. */
export function conversionHosts(project: Project, libraries: Libraries, excludeControllerId: string): SenderCandidate[] {
  return longRangeSenders(project, libraries).filter((sender) => (
    sender.instance.id !== excludeControllerId && !senderBoardCapacityFull(sender, libraries)
  ));
}

/**
 * Host a controller→receiver conversion would use: the first sender with free
 * capacity that supports the receiver model in either mode, else the first
 * sender with free capacity. The controller being converted is excluded since it
 * ceases to exist — a sender can never host a board on itself after removal.
 */
export function conversionHostFor(
  project: Project,
  libraries: Libraries,
  excludeControllerId: string,
  receiverProductId: string,
): SenderCandidate | undefined {
  const hosts = conversionHosts(project, libraries, excludeControllerId).filter((sender) => !senderBoardCapacityFull(sender, libraries, receiverProductId));
  return hosts.find((sender) => senderSupportsReceiver(sender.product, receiverProductId)) ?? hosts[0];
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
      `"${receiver.name}" is a receiver board and needs a long-range sender (PixLite T8-S, T16X-S, or Mk2 Long Range) with a free receiver slot. Add a sender controller first.`,
    );
    return undefined;
  }
  const wiredRuns = project.runs.filter((run) => run.controllerInstanceId === controller.id).length;
  const nestedBoards = (controller.receivers ?? []).length;
  const consequences = [
    `"${controller.label}" will be removed and the receiver added to "${host.instance.label}".`,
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
