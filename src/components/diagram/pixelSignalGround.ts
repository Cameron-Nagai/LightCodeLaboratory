import { pixelGroundPortCount } from '../../engine/controllerPower';
import { isBusBar } from '../../engine/busBar';
import type { PowerPlan } from '../../engine';
import type { ControllerProduct, Project, ProjectController, Run } from '../../types/models';

export { pixelGroundPortCount };

export function distroGroundLinks(project: Project, power: PowerPlan) {
  const boards = new Map(power.distroPlans.filter(p => p.product && !isBusBar(p.distro.distroLibraryId))
    .map(p => [p.distro.id, p.product!.outputCount]));
  return project.controllers.flatMap(controller =>
    Object.entries(controller.distroGrounds ?? {}).flatMap(([port, { distroId, output }]) => {
      const count = boards.get(distroId);
      if (count === undefined || (output && output > count) || +port > power.controllerGroundPorts[controller.id]) return [];
      return [{ controller, port: +port, distroId, output }];
    }));
}

export interface PixelSignalGroundBinding {
  controllerId: string;
  port: number;
}

/** Valid persisted pixel-signal ground binding; dangling IDs and out-of-range ports are ignored. */
export function resolvePixelSignalGround(
  run: Run,
  controllers: readonly ProjectController[],
  products: readonly ControllerProduct[],
): PixelSignalGroundBinding | undefined {
  const binding = run.pixelSignalGround;
  if (!binding) return undefined;
  const controller = controllers.find((candidate) => candidate.id === binding.controllerId);
  if (!controller) return undefined;
  const product = products.find((candidate) => candidate.id === controller.controllerLibraryId);
  const count = pixelGroundPortCount(product);
  if (!Number.isInteger(binding.port) || binding.port < 1 || binding.port > count) return undefined;
  return binding;
}
