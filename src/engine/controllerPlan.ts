import type { Libraries, Project, ReceiverProduct } from '../types/models';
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

  const receiverPlans: ReceiverPlan[] = [];
  for (const instance of project.controllers) {
    const product = productById.get(instance.controllerLibraryId);
    if (!product?.longRange) continue;
    const compatible = product.longRange.receiverProductIds.map((id) => receiverById.get(id)).filter((receiver): receiver is ReceiverProduct => Boolean(receiver));
    const portPixels = dataPlan.portUsage
      .filter((port) => port.controllerId === instance.id)
      .map((port) => ({ port: port.port, pixels: port.pixelCount }));
    receiverPlans.push({ ...suggestReceivers(portPixels, compatible, product.longRange.maxReceivers), controllerId: instance.id });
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
