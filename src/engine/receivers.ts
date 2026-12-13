import type { ControllerProduct, Libraries, ProjectController, ProjectReceiver, ReceiverProduct } from '../types/models';

export interface ControllerOutput {
  /** 1-based global logical port on the owning controller instance. */
  port: number;
  /** Human-readable label; includes receiver name, RJ45 and local output for long-range outputs. */
  label: string;
  maxPixelsPerPort: number;
  /** Present when this output is a local output of a receiver board. */
  receiver?: ProjectReceiver;
  /** 1-based local output number on the receiver board (or the direct port number). */
  output: number;
  /** True when the output carries data only (no clock pair): expanded-mode long-range outputs and the limited T8-S R1F-S pinout. Clocked SPI pixels cannot use it. */
  dataOnly?: boolean;
}

function productOf(controller: ProjectController, libraries: Libraries): ControllerProduct | undefined {
  return libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
}

/** Output count; expanded mode doubles physical outputs. */
export function controllerPortCount(product: ControllerProduct | undefined, instance?: ProjectController): number {
  if (!product) return 0;
  return product.supportsExpandedMode && instance?.expandedMode ? product.ports * 2 : product.ports;
}

/** Per-output pixel capacity; expanded mode halves it (hardware shares total pixel budget across more outputs). */
export function controllerMaxPixelsPerPort(product: ControllerProduct | undefined, instance?: ProjectController): number {
  if (!product) return 0;
  return product.supportsExpandedMode && instance?.expandedMode ? Math.floor(product.maxPixelsPerPort / 2) : product.maxPixelsPerPort;
}

/** Per-RJ45 output stride for a long-range sender in its current mode. */
export function senderWidth(product: ControllerProduct, ctrl: ProjectController): number {
  if (!product.longRange) return 0;
  const expanded = Boolean(product.supportsExpandedMode && ctrl.expandedMode);
  // Senders with a defined differential-pair count stride strictly by wired pairs:
  // normal mode uses two pairs per output (data+clock), expanded mode one pair per output (data-only).
  if (product.longRange.differentialPairsPerPort) return product.longRange.differentialPairsPerPort / (expanded ? 1 : 2);
  return Math.floor((product.ports * (expanded ? 2 : 1)) / product.longRange.maxReceivers);
}

/**
 * True for the special T8-S Mk3 + R1F-S pairing in normal mode: the slimline receiver
 * is driven with the expanded pinout while the sender's Expanded Mode is OFF, exposing
 * 2 data-only outputs (no clock) instead of its single output.
 */
export function usesT8LimitedPinout(product: ControllerProduct, ctrl: ProjectController, receiverId: string): boolean {
  return product.id === 'ctrl-advatek-pixlite-t8-s-mk3' && !ctrl.expandedMode && receiverId === 'rcvr-advatek-pixlite-r1f-s';
}

/**
 * Sender-mode-dependent capacity of a receiver board. The per-RJ45 output stride is the
 * hardware capacity of the link: pair-defined senders expose the full stride on compatible
 * receivers, others cap at min(stride, receiver outputs) — except the T8-S Mk3 + R1F-S
 * limited pinout, which exposes 2 data-only outputs.
 */
export function receiverCapacity(product: ControllerProduct, ctrl: ProjectController, receiver: ReceiverProduct): { outputs: number; maxPixelsPerOutput: number } {
  const width = senderWidth(product, ctrl);
  const outputs = usesT8LimitedPinout(product, ctrl, receiver.id) ? 2 : product.longRange?.differentialPairsPerPort ? width : Math.min(width, receiver.outputs);
  return {
    outputs,
    maxPixelsPerOutput: Math.min(receiver.maxPixelsPerOutput, controllerMaxPixelsPerPort(product, ctrl)),
  };
}

/**
 * Receiver product ids compatible with a sender mode. Falls back to the normal list for
 * expanded-capable senders without a distinct expanded list, and extends stale saved T8-S
 * Mk3 expanded lists with the R2F-S at runtime (hardware matrix settled after those
 * libraries were saved) without mutating user library data.
 */
export function receiverIdsForMode(product: ControllerProduct, expanded: boolean): string[] {
  if (!product.longRange) return [];
  const normal = product.longRange.receiverProductIds;
  let ids = expanded && product.longRange.expandedReceiverProductIds?.length
    ? product.longRange.expandedReceiverProductIds
    : normal;
  if (product.id === 'ctrl-advatek-pixlite-t8-s-mk3' && expanded) {
    // Stale libraries without any expanded list must not fall through to the normal-mode
    // list (R1F-first): the expanded hardware matrix is R4D-S first, then R2F-S.
    if (!product.longRange.expandedReceiverProductIds?.length) {
      ids = ['rcvr-advatek-pixlite-r4d-s', 'rcvr-advatek-pixlite-r2f-s'];
    } else if (!ids.includes('rcvr-advatek-pixlite-r2f-s')) {
      ids = [...ids, 'rcvr-advatek-pixlite-r2f-s'];
    }
  }
  return ids;
}

/** Receiver library products compatible with this sender in its current (expanded or normal) mode. */
export function compatibleReceivers(product: ControllerProduct, ctrl: ProjectController, libraries: Libraries): ReceiverProduct[] {
  if (!product.longRange) return [];
  const expanded = Boolean(product.supportsExpandedMode && ctrl.expandedMode);
  return receiverIdsForMode(product, expanded)
    .map((id) => libraries.receivers.find((receiver) => receiver.id === id))
    .filter((receiver): receiver is ReceiverProduct => Boolean(receiver));
}

/**
 * Lists the selectable data outputs of a controller instance. Direct controllers expose
 * sequential ports; long-range senders expose only the local outputs of valid, connected,
 * compatible receiver boards, mapped to global logical ports by RJ45 position:
 * port = (senderPort - 1) * width + output, where width is the per-RJ45 output stride
 * floor(total logical ports / maxReceivers), capped by the receiver's own outputs.
 */
export function controllerOutputs(ctrl: ProjectController, libraries: Libraries): ControllerOutput[] {
  const product = productOf(ctrl, libraries);
  if (!product) return [];
  if (!product.longRange) {
    const count = controllerPortCount(product, ctrl);
    const maxPixelsPerPort = controllerMaxPixelsPerPort(product, ctrl);
    return Array.from({ length: count }, (_, index) => ({
      port: index + 1,
      label: `Port ${index + 1}`,
      maxPixelsPerPort,
      output: index + 1,
    }));
  }

  const width = senderWidth(product, ctrl);
  if (width < 1) return [];
  const compatible = new Set(compatibleReceivers(product, ctrl, libraries).map((receiver) => receiver.id));

  const outputs: ControllerOutput[] = [];
  const claimedPorts = new Set<number>();
  const boards = [...(ctrl.receivers ?? [])].sort((a, b) => (a.senderPort ?? 0) - (b.senderPort ?? 0));
  for (const board of boards) {
    if (!board.senderPort || board.senderPort < 1 || board.senderPort > product.longRange.maxReceivers) continue;
    if (!compatible.has(board.receiverProductId)) continue;
    const receiverProduct = libraries.receivers.find((candidate) => candidate.id === board.receiverProductId);
    if (!receiverProduct) continue;
    const capacity = receiverCapacity(product, ctrl, receiverProduct);
    for (let output = 1; output <= capacity.outputs; output += 1) {
      const port = (board.senderPort - 1) * width + output;
      if (claimedPorts.has(port)) continue;
      claimedPorts.add(port);
      outputs.push({
        port,
        label: `${board.label} · RJ45 ${board.senderPort} · Out ${output}`,
        maxPixelsPerPort: capacity.maxPixelsPerOutput,
        receiver: board,
        output,
        dataOnly: Boolean(product.supportsExpandedMode && ctrl.expandedMode) || usesT8LimitedPinout(product, ctrl, board.receiverProductId) || undefined,
      });
    }
  }
  return outputs.sort((a, b) => a.port - b.port);
}

/** True when the controller instance is a long-range sender (transmitter) requiring receivers. */
export function isLongRangeSender(ctrl: ProjectController, libraries: Libraries): boolean {
  return Boolean(productOf(ctrl, libraries)?.longRange);
}
