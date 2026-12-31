import { isBusBar } from '../../engine/busBar';
import { pixelGroundBoards } from '../../engine/groundLinks';
import type { PowerPlan } from '../../engine';
import type { Project, Run } from '../../types/models';

export { pixelGroundPortCount } from '../../engine/controllerPower';

export function distroGroundLinks(project: Project, power: PowerPlan) {
  const boards = new Map(power.distroPlans.filter(p => p.product && !isBusBar(p.distro.distroLibraryId))
    .map(p => [p.distro.id, p.product!.outputCount]));
  return pixelGroundBoards(project, power).flatMap(({ kind, board, ports }) =>
    Object.entries(board.distroGrounds ?? {}).flatMap(([port, { distroId, output }]) => {
      const count = boards.get(distroId);
      if (count === undefined || (output && output > count) || +port > ports) return [];
      return [{ target: `${kind}:${board.id}`, label: board.label, port: +port, distroId, output }];
    }));
}

export type PixelSignalGroundBinding = NonNullable<Run['pixelSignalGround']>;

/** Valid persisted pixel-signal ground binding; dangling IDs and out-of-range ports are ignored. */
export function resolvePixelSignalGround(
  run: Run,
  power: Pick<PowerPlan, 'controllerGroundPorts' | 'receiverGroundPorts'>,
): PixelSignalGroundBinding | undefined {
  const binding = run.pixelSignalGround;
  if (!binding || !Number.isInteger(binding.port) || binding.port < 1) return undefined;
  const count = binding.receiverId !== undefined
    ? power.receiverGroundPorts[binding.receiverId] : power.controllerGroundPorts[binding.controllerId];
  return binding.port <= count ? binding : undefined;
}
