import type { ControllerProduct, Libraries, ProjectController, ProjectReceiver, ReceiverProduct } from '../types/models';
import { falconF16v4ChainPorts, falconF16v4Layout, falconF16v4LocalPorts } from './falconF16v4';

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
  /** Pixel-budget group key on the owning controller: the F16v4 shares one budget per numbered
   * firmware port across the A–F receivers of a chain jack; other chain senders share one
   * budget per whole RJ45 chain. Undefined for outputs with their own budget. */
  sharedPixelBudgetPort?: number;
  /** Numbered firmware port and physical RJ45 jack for F16v4 SmartReceivers. */
  hardwareAddress?: { pixelPort: string; senderJack: string };
}

function productOf(controller: ProjectController, libraries: Libraries): ControllerProduct | undefined {
  return libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
}

/**
 * Strings carried per chain slot on Falcon-style differential chains: every smart
 * receiver exposes exactly 4 string outputs per slot it occupies (SRx1 4/1, SRx2 8/2,
 * SRx4 16/4), so a full 6-slot chain carries at most 24 strings.
 */
export const STRINGS_PER_CHAIN_SLOT = 4;

/** True for Falcon-style senders whose receivers daisy-chain on shared ports. */
export function isChainSender(product: ControllerProduct | undefined): boolean {
  return Boolean(product?.longRange?.chainSlotsPerPort && product.longRange.chainSlotsPerPort > 1);
}

/** Active sender RJ45 port IDs in the current configuration. Falcon F16v4 chain jacks are
 * sparsely numbered by their stable hardware position (onboard 1-2, expansion header 1
 * jacks 3-6, header 2 jacks 7-10); other senders are the dense 1..N range. */
export function senderPortNumbers(product: ControllerProduct, instance?: ProjectController): number[] {
  const layout = falconF16v4Layout(product, instance);
  if (layout) return falconF16v4ChainPorts(layout).map(({ port }) => port);
  const spec = product.longRange;
  return spec ? Array.from({ length: spec.chainPorts ?? spec.maxReceivers }, (_, index) => index + 1) : [];
}

/** Number of active RJ45 ports that can host receiver chains (or single receivers for point-to-point senders). */
export function chainPortCount(product: ControllerProduct, instance?: ProjectController): number {
  return senderPortNumbers(product, instance).length;
}

/** Base of the chain logical address space. F16v4 configurations with any expansion reserve
 * the full 48-port firmware address space for locals so expansion-mode changes never renumber
 * local assignments; without expansion the legacy 17.. chain addresses are preserved. */
function chainAddressBase(product: ControllerProduct, instance?: ProjectController): number {
  return falconF16v4Layout(product, instance)?.expansions.length ? 48 : localOutputCount(product, instance);
}

/** Chain slots available on each port; 1 for point-to-point senders. */
export function chainSlotCapacity(product: ControllerProduct): number {
  return product.longRange?.chainSlotsPerPort ?? 1;
}

/** Chain slots a receiver board consumes on its chain; 1 for point-to-point boards. */
export function receiverChainSlots(receiver: ReceiverProduct | undefined): number {
  return receiver?.chainSlots ?? 1;
}

/** Direct fused local outputs preceding the chain address space on hybrid controllers. */
export function localOutputCount(product: ControllerProduct, instance?: ProjectController): number {
  const layout = falconF16v4Layout(product, instance);
  return layout ? falconF16v4LocalPorts(layout).length : product.longRange?.localOutputs ?? 0;
}

/**
 * Receiver boards physically on the given sender port, in daisy-chain order.
 * Array order within the controller's receivers array defines the chain order —
 * reordering boards in the array re-cables the chain.
 */
export function chainBoardsOn(ctrl: ProjectController, port: number): ProjectReceiver[] {
  return (ctrl.receivers ?? []).filter((board) => board.senderPort === port);
}

/** Chain slots consumed on a port. Point-to-point senders treat any board as a full port. */
export function chainSlotsUsed(ctrl: ProjectController, port: number, libraries: Libraries, excludeReceiverId?: string): number {
  return chainBoardsOn(ctrl, port).reduce((sum, board) => (
    board.id === excludeReceiverId ? sum : sum + receiverChainSlots(libraries.receivers.find((candidate) => candidate.id === board.receiverProductId))
  ), 0);
}

/**
 * First sender port whose free chain slots fit the receiver board, filling earlier chains
 * first. For point-to-point senders (1 slot per port, 1-slot boards) this is exactly the
 * first empty RJ45 port, so it generalizes firstFreeSenderPort for every sender type.
 */
export function firstChainPortWithCapacity(
  ctrl: ProjectController,
  product: ControllerProduct,
  receiverProduct: ReceiverProduct | undefined,
  libraries: Libraries,
  excludeReceiverId?: string,
): number | undefined {
  const needed = receiverChainSlots(receiverProduct);
  for (const port of senderPortNumbers(product, ctrl)) {
    if (chainSlotCapacity(product) - chainSlotsUsed(ctrl, port, libraries, excludeReceiverId) >= needed) return port;
  }
  return undefined;
}

/** True when the given board fits on a specific port (chain slot capacity, excluding itself when moving). */
export function boardFitsOnPort(ctrl: ProjectController, product: ControllerProduct, port: number, receiverProduct: ReceiverProduct | undefined, libraries: Libraries, excludeReceiverId?: string): boolean {
  if (!senderPortNumbers(product, ctrl).includes(port) || !Number.isInteger(port)) return false;
  return chainSlotCapacity(product) - chainSlotsUsed(ctrl, port, libraries, excludeReceiverId) >= receiverChainSlots(receiverProduct);
}

/** True when any chain on the sender can fit the receiver board. */
export function senderHasCapacityFor(ctrl: ProjectController, product: ControllerProduct, receiverProduct: ReceiverProduct | undefined, libraries: Libraries): boolean {
  return firstChainPortWithCapacity(ctrl, product, receiverProduct, libraries) !== undefined;
}

/** Total chain slots the sender offers across all its active ports. */
export function senderTotalSlots(product: ControllerProduct, instance?: ProjectController): number {
  return chainPortCount(product, instance) * chainSlotCapacity(product);
}

/** Output count; expanded mode doubles physical outputs. */
export function controllerPortCount(product: ControllerProduct | undefined, instance?: ProjectController): number {
  if (!product) return 0;
  const layout = falconF16v4Layout(product, instance);
  if (layout) return layout.pixelPorts;
  return product.supportsExpandedMode && instance?.expandedMode ? product.ports * 2 : product.ports;
}

/** Per-output pixel capacity; expanded mode halves it (hardware shares total pixel budget across more outputs). */
export function controllerMaxPixelsPerPort(product: ControllerProduct | undefined, instance?: ProjectController): number {
  if (!product) return 0;
  const layout = falconF16v4Layout(product, instance);
  if (layout) return Math.min(product.maxPixelsPerPort, layout.maxPixelsPerPort);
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
  // Chain senders expose every string on the board; the per-chain pixel budget is
  // enforced at chain level since all boards on the chain share one controller port.
  if (isChainSender(product)) {
    return { outputs: receiver.outputs, maxPixelsPerOutput: Math.min(receiver.maxPixelsPerOutput, controllerMaxPixelsPerPort(product, ctrl)) };
  }
  const width = senderWidth(product, ctrl);
  const outputs = usesT8LimitedPinout(product, ctrl, receiver.id) ? 2 : product.longRange?.differentialPairsPerPort ? width : Math.min(width, receiver.outputs);
  return {
    outputs,
    maxPixelsPerOutput: Math.min(receiver.maxPixelsPerOutput, controllerMaxPixelsPerPort(product, ctrl)),
  };
}

/**
 * Logical port stride reserved per chain on chain-capable senders: chain slots ×
 * strings-per-slot. Slot-addressed, so adding boards to free slots earlier in a chain
 * never renumbers boards later in the chain as long as physical order is unchanged.
 */
export function chainPortStride(product: ControllerProduct): number {
  return chainSlotCapacity(product) * STRINGS_PER_CHAIN_SLOT;
}

/** Chain number a logical output port belongs to on a chain-capable sender; undefined for local direct ports, non-chain controllers, and inactive F16v4 jacks. */
export function chainOfLogicalPort(product: ControllerProduct, port: number, instance?: ProjectController): number | undefined {
  if (!isChainSender(product)) return undefined;
  const offset = port - chainAddressBase(product, instance) - 1;
  if (offset < 0) return undefined;
  const chain = Math.floor(offset / chainPortStride(product)) + 1;
  return senderPortNumbers(product, instance).includes(chain) ? chain : undefined;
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
export function compatibleReceivers(product: ControllerProduct, ctrl: Pick<ProjectController, 'expandedMode'>, libraries: Libraries): ReceiverProduct[] {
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
      dataOnly: product.clocklessOnly || Boolean(product.supportsExpandedMode && ctrl.expandedMode) || undefined,
    }));
  }

  const width = senderWidth(product, ctrl);
  if (!isChainSender(product) && width < 1) return [];
  const compatible = new Set(compatibleReceivers(product, ctrl, libraries).map((receiver) => receiver.id));

  if (isChainSender(product)) {
    // Hybrid controllers expose their direct fused local ports first, then chained
    // receiver strings slot-addressed inside each chain's logical stride.
    const outputs: ControllerOutput[] = [];
    const layout = falconF16v4Layout(product, ctrl);
    const locals = layout ? falconF16v4LocalPorts(layout) : Array.from({ length: localOutputCount(product, ctrl) }, (_, index) => index + 1);
    const f16Chains = layout ? falconF16v4ChainPorts(layout) : [];
    const maxPixelsPerPort = controllerMaxPixelsPerPort(product, ctrl);
    for (const port of locals) {
      // F16v4 ports above the mainboard 16 live on physical expansion boards.
      const label = layout && port > 16 ? `Port ${port} (Expansion ${Math.ceil(port / 16) - 1})` : `Port ${port} (local)`;
      outputs.push({ port, label, maxPixelsPerPort, output: port, dataOnly: product.clocklessOnly || undefined });
    }
    const stride = chainPortStride(product);
    const base = chainAddressBase(product, ctrl);
    for (const chain of senderPortNumbers(product, ctrl)) {
      const chainBase = base + (chain - 1) * stride;
      const f16Chain = f16Chains.find((jack) => jack.port === chain);
      let offset = 0;
      for (const board of chainBoardsOn(ctrl, chain)) {
        if (!compatible.has(board.receiverProductId)) continue;
        const receiverProduct = libraries.receivers.find((candidate) => candidate.id === board.receiverProductId);
        if (!receiverProduct) continue;
        const capacity = receiverCapacity(product, ctrl, receiverProduct);
        const slotWidth = receiverChainSlots(receiverProduct) * STRINGS_PER_CHAIN_SLOT;
        // An invalid imported F16 chain assignment must not spill into the next logical block.
        if (layout && offset + slotWidth > stride) break;
        const emitCount = layout ? Math.min(capacity.outputs, slotWidth) : capacity.outputs;
        for (let output = 1; output <= emitCount; output += 1) {
          const port = chainBase + offset + output;
          // F16v4: each SmartReceiver RJ45 carries four independent numbered firmware ports,
          // each shared by the A–F receivers on that jack (manual 4.2.9.1.18). The lane is
          // the firmware port number; the letter is the receiver's chain position.
          const lane = f16Chain ? f16Chain.firstPixelPort + ((output - 1) % STRINGS_PER_CHAIN_SLOT) : undefined;
          const address = 'ABCDEF'[Math.floor((offset + output - 1) / STRINGS_PER_CHAIN_SLOT)];
          const hardwareAddress = f16Chain ? { pixelPort: `${lane}${address}`, senderJack: f16Chain.shortLabel } : undefined;
          outputs.push({
            port,
            label: f16Chain ? `${board.label} · ${f16Chain.label} · ${lane}${address}` : `${board.label} · Chain ${chain} · Out ${output}`,
            maxPixelsPerPort: capacity.maxPixelsPerOutput,
            receiver: board,
            output,
            dataOnly: true,
            sharedPixelBudgetPort: lane ?? chain,
            hardwareAddress,
          });
        }
        // Slot addressing: the next board starts at the next free switch position, so the
        // logical stride advances by slots consumed — not by however many strings the
        // board happens to populate (they coincide for all current Falcon boards, but a
        // partially populated board must still consume its full slots).
        offset += slotWidth;
      }
    }
    return outputs.sort((a, b) => a.port - b.port);
  }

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
        dataOnly: product.clocklessOnly || Boolean(product.supportsExpandedMode && ctrl.expandedMode) || usesT8LimitedPinout(product, ctrl, board.receiverProductId) || undefined,
      });
    }
  }
  return outputs.sort((a, b) => a.port - b.port);
}

/** True when the controller instance is a long-range sender (transmitter) requiring receivers. */
export function isLongRangeSender(ctrl: ProjectController, libraries: Libraries): boolean {
  return Boolean(productOf(ctrl, libraries)?.longRange);
}
