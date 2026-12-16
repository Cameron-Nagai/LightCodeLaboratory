import type { ControllerProduct, ProjectController, Run } from '../../types/models';

const PIXEL_SIGNAL_GROUND_PRODUCT_IDS = new Set([
  'ctrl-advatek-pixlite-a4-s-mk3',
  'ctrl-advatek-pixlite-e4-s-mk3',
  'ctrl-advatek-pixlite-e16-s-mk3',
]);

export interface PixelSignalGroundBinding {
  controllerId: string;
  port: number;
}

/** Number of physical local pixel-port GND terminals exposed by supported PixLite Mk3 boards. */
export function pixelGroundPortCount(product: ControllerProduct | undefined): number {
  return product && PIXEL_SIGNAL_GROUND_PRODUCT_IDS.has(product.id) ? product.ports : 0;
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
