import type { Libraries, Project, ReceiverProduct } from '../types/models';
import { chainSlotCapacity, chainSlotsUsed, compatibleReceivers, controllerOutputs, isChainSender, senderPortNumbers, senderTotalSlots } from './receivers';
import type { DataPlan } from './dataPlan';
import type { RunLoad } from './load';

export interface ReceiverSelection {
  receiver: ReceiverProduct;
  quantity: number;
  cost: number;
}

export interface ReceiverPlan {
  controllerId: string;
  selections: ReceiverSelection[];
  totalCost: number;
  receiversUsed: number;
  maxReceivers: number;
  portsCovered: number;
  /** Ports whose pixel count exceeds every compatible receiver's per-output capacity. */
  uncoveredPorts: number[];
  valid: boolean;
  reason?: string;
}

export interface ControllerPlan {
  requiredPorts: number;
  requiredPixels: number;
  largestRunPixels: number;
  projectControllerCost: number;
  receiverPlans: ReceiverPlan[];
  receiverCost: number;
  unassignedRunIds: string[];
  overloadedPorts: number;
}

/**
 * Packs a transmitter's active ports into the cheapest combination of compatible
 * receivers. Each receiver is a bin of identical output slots with a per-output
 * pixel cap; feasibility is tested with best-fit-decreasing over the slot pool.
 * Combinations are bounded by the active port count, so the exhaustive search stays tiny.
 */
export function suggestReceivers(portPixels: Array<{ port: number; pixels: number }>, receivers: ReceiverProduct[], maxReceivers: number): ReceiverPlan {
  const active = portPixels.filter((port) => port.pixels > 0).sort((a, b) => b.pixels - a.pixels);
  const base: Omit<ReceiverPlan, 'selections' | 'valid'> = {
    controllerId: '', totalCost: 0, receiversUsed: 0, maxReceivers, portsCovered: 0, uncoveredPorts: [],
  };
  if (active.length === 0) return { ...base, selections: [], valid: true };
  if (receivers.length === 0) {
    return { ...base, selections: [], uncoveredPorts: active.map((port) => port.port), valid: false, reason: 'No compatible receivers found in the library' };
  }

  const maxCap = Math.max(...receivers.map((receiver) => receiver.maxPixelsPerOutput));
  const uncoveredPorts = active.filter((port) => port.pixels > maxCap).map((port) => port.port);
  if (uncoveredPorts.length > 0) {
    return { ...base, selections: [], uncoveredPorts, valid: false, reason: `Port(s) ${uncoveredPorts.join(', ')} exceed the ${maxCap}-pixel receiver output limit` };
  }

  const fits = (counts: number[]): boolean => {
    const slots: number[] = [];
    counts.forEach((count, index) => {
      for (let i = 0; i < count * receivers[index].outputs; i += 1) slots.push(receivers[index].maxPixelsPerOutput);
    });
    slots.sort((a, b) => b - a);
    for (const port of active) {
      let chosen = -1;
      for (let i = 0; i < slots.length; i += 1) {
        if (slots[i] >= port.pixels && (chosen === -1 || slots[i] < slots[chosen])) chosen = i;
      }
      if (chosen === -1) return false;
      slots.splice(chosen, 1);
    }
    return true;
  };

  let best: ReceiverPlan | undefined;
  const visit = (index: number, counts: number[], cost: number, used: number, slots: number): void => {
    if (used > maxReceivers || (best && cost >= best.totalCost)) return;
    if (index === receivers.length) {
      if (slots < active.length || !fits(counts)) return;
      const selections = counts.flatMap((count, receiverIndex) => count > 0 ? [{ receiver: receivers[receiverIndex], quantity: count, cost: count * receivers[receiverIndex].price }] : []);
      best = { ...base, selections, totalCost: cost, receiversUsed: used, portsCovered: active.length, valid: true };
      return;
    }
    const maxCount = Math.min(Math.ceil(active.length / receivers[index].outputs), maxReceivers);
    for (let count = 0; count <= maxCount; count += 1) {
      visit(index + 1, [...counts, count], cost + count * receivers[index].price, used + count, slots + count * receivers[index].outputs);
    }
  };
  visit(0, [], 0, 0, 0);

  return best ?? { ...base, selections: [], valid: false, reason: `Active ports need more than the ${maxReceivers} receiver outputs this transmitter supports` };
}

/** Summarizes controller demand, project hardware cost, receiver requirements, and assignment health from the data plan. */
export function calculateControllerPlan(project: Project, libraries: Libraries, dataPlan: DataPlan, runLoads: RunLoad[]): ControllerPlan {
  const productById = new Map(libraries.controllers.map((controller) => [controller.id, controller]));
  const projectControllerCost = project.controllers.reduce((sum, controller) => sum + (productById.get(controller.controllerLibraryId)?.price ?? 0), 0);
  const receiverById = new Map(libraries.receivers.map((receiver) => [receiver.id, receiver]));

  // Count only receiver boards actually attached to each sender — including idle boards —
  // never fictitious automatic purchases.
  const receiverPlans: ReceiverPlan[] = [];
  for (const instance of project.controllers) {
    const product = productById.get(instance.controllerLibraryId);
    if (!product?.longRange) continue;
    const counts = new Map<string, number>();
    for (const board of instance.receivers ?? []) {
      counts.set(board.receiverProductId, (counts.get(board.receiverProductId) ?? 0) + 1);
    }
    const selections: ReceiverSelection[] = [];
    for (const [id, quantity] of counts) {
      const receiver = receiverById.get(id);
      if (receiver) selections.push({ receiver, quantity, cost: quantity * receiver.price });
    }
    const boardsUsed = instance.receivers?.length ?? 0;
    // Validity and coverage reflect the real board configuration: count how many active
    // (run-bearing) ports are backed by valid receiver outputs, and flag boards that are
    // missing, incompatible, duplicated or out of range instead of blindly passing.
    const validOutputs = controllerOutputs(instance, libraries);
    const activePorts = dataPlan.portUsage.filter((port) => port.controllerId === instance.id && port.runIds.length > 0);
    const portsCovered = activePorts.filter((port) => validOutputs.some((output) => output.port === port.port)).length;
    const uncoveredPorts = activePorts.filter((port) => !validOutputs.some((output) => output.port === port.port)).map((port) => port.port);
    const compatibleIds = new Set(compatibleReceivers(product, instance, libraries).map((receiver) => receiver.id));
    const claimedPorts = new Set<number>();
    const invalidReasons: string[] = [];
    for (const board of instance.receivers ?? []) {
      if (!receiverById.has(board.receiverProductId)) invalidReasons.push(`Receiver "${board.label}" references a missing product`);
      else if (!compatibleIds.has(board.receiverProductId)) invalidReasons.push(`Receiver "${board.label}" is incompatible in the current mode`);
      if (board.senderPort !== undefined) {
        if (!Number.isInteger(board.senderPort) || !senderPortNumbers(product, instance).includes(board.senderPort)) {
          invalidReasons.push(`Receiver "${board.label}" is connected outside the active RJ45 outputs`);
        } else if (!isChainSender(product) && claimedPorts.has(board.senderPort)) {
          invalidReasons.push(`Multiple receivers share RJ45 ${board.senderPort}`);
        } else {
          claimedPorts.add(board.senderPort);
        }
      }
    }
    if (isChainSender(product)) {
      for (const chain of senderPortNumbers(product, instance)) {
        if (chainSlotsUsed(instance, chain, libraries) > chainSlotCapacity(product)) {
          invalidReasons.push(`Chain ${chain} uses more receiver slots than physically fit`);
          break;
        }
      }
    }
    const valid = invalidReasons.length === 0 && uncoveredPorts.length === 0;
    receiverPlans.push({
      controllerId: instance.id,
      selections,
      totalCost: selections.reduce((sum, selection) => sum + selection.cost, 0),
      receiversUsed: boardsUsed,
      maxReceivers: senderTotalSlots(product, instance),
      portsCovered,
      uncoveredPorts,
      valid,
      reason: invalidReasons[0] ?? (uncoveredPorts.length ? `Port(s) ${uncoveredPorts.join(', ')} are not backed by a connected receiver` : undefined),
    });
  }

  return {
    requiredPorts: runLoads.length,
    requiredPixels: runLoads.reduce((sum, load) => sum + load.pixels, 0),
    largestRunPixels: runLoads.reduce((max, load) => Math.max(max, load.pixels), 0),
    projectControllerCost,
    receiverPlans,
    receiverCost: receiverPlans.reduce((sum, receiverPlan) => sum + receiverPlan.totalCost, 0),
    unassignedRunIds: dataPlan.unassignedRunIds,
    overloadedPorts: dataPlan.portUsage.filter((port) => port.overloaded).length,
  };
}
