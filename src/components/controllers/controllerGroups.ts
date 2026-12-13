import type { ControllerProduct } from '../../types/models';

/**
 * Groups controller library products by manufacturer/brand for categorized
 * picker display. Products without a manufacturer fall back to a brand inferred
 * from the leading token of their name, then to "Other".
 */
export function controllerBrand(controller: ControllerProduct): string {
  if (controller.manufacturer?.trim()) return controller.manufacturer.trim();
  const first = controller.name.trim().split(/[\s-]/)[0];
  return first && first.length > 1 ? first : 'Other';
}

export interface ControllerGroup {
  brand: string;
  controllers: ControllerProduct[];
}

/** Returns brand groups sorted alphabetically, with controllers sorted by name inside each group. */
export function groupControllersByBrand(controllers: ControllerProduct[]): ControllerGroup[] {
  const groups = new Map<string, ControllerProduct[]>();
  for (const controller of controllers) {
    const brand = controllerBrand(controller);
    const list = groups.get(brand) ?? [];
    list.push(controller);
    groups.set(brand, list);
  }
  return [...groups.entries()]
    .map(([brand, list]) => ({ brand, controllers: list.sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => a.brand.localeCompare(b.brand));
}
