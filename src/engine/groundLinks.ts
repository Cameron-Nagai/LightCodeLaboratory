import type { GroundLink, Project, Run } from '../types/models';
import type { PowerPlan } from './index';

export function pixelSignalSource(binding: NonNullable<Run['pixelSignalGround']>) {
  return binding.receiverId ? `receiver:${binding.receiverId}` : `controller:${binding.controllerId}`;
}

/** Only local connectors have a ground pin; a remote board is not its sender. */
export function pixelGroundBoards(project: Project, power: PowerPlan) {
  return project.controllers.flatMap(controller => [
    { kind: 'controller' as const, board: controller, ports: power.controllerGroundPorts[controller.id] },
    ...(controller.receivers ?? []).map(board => ({ kind: 'receiver' as const, board, ports: power.receiverGroundPorts[board.id] })),
  ]);
}

export const groundLinkId = (link: GroundLink) =>
  JSON.stringify([link.source, link.target, 'negative', link.sourceHandle, link.targetHandle]);

export function groundPin(handle: string) {
  return Number(/^gnd:([1-9]\d*)$/.exec(handle)?.[1]) || 0;
}

export function linkedGroundPins(project: Project, node: string) {
  const pins = new Map<number, GroundLink>();
  for (const link of project.groundLinks ?? []) {
    const handle = link.source === node ? link.sourceHandle : link.target === node ? link.targetHandle : '';
    const pin = groundPin(handle);
    if (pin) pins.set(pin, link);
  }
  return pins;
}

export function withoutGroundLink(project: Project, link: GroundLink) {
  const id = groundLinkId(link);
  const remaining = project.groundLinks?.filter(other => groundLinkId(other) !== id);
  return { groundLinks: remaining?.length ? remaining : undefined };
}

export function groundLabel(handle: string) {
  const pin = groundPin(handle);
  return pin ? `GND ${pin}` : handle === 'gnd-in' ? 'GND in' : 'GND';
}
