import type { ControllerProduct, ReceiverProduct } from '../../types/models';

function inferredBrand(name: string): string {
  const first = name.trim().split(/[\s-]/)[0];
  return first.length > 1 ? first : 'Other';
}

export function controllerBrand(controller: ControllerProduct): string {
  return controller.manufacturer?.trim() || inferredBrand(controller.name);
}

export interface ControllerGroup {
  brand: string;
  controllers: ControllerProduct[];
  receivers: ReceiverProduct[];
}

/** Keep matching controllers and receivers together, with receiver-only brands last. */
export function groupControllersByBrand(controllers: ControllerProduct[], receivers: ReceiverProduct[] = []): ControllerGroup[] {
  const groups = new Map<string, ControllerGroup>();
  function groupFor(brand: string) {
    if (!groups.has(brand)) groups.set(brand, { brand, controllers: [], receivers: [] });
    return groups.get(brand)!;
  }
  for (const controller of controllers) {
    groupFor(controllerBrand(controller)).controllers.push(controller);
  }
  // Receivers have no manufacturer field. Match the longest brand first, e.g. "Experience Lights".
  const brands = [...groups.keys()].sort((a, b) => b.length - a.length);
  for (const receiver of receivers) {
    const name = receiver.name.trim().toLowerCase();
    const brand = brands.find(candidate => name.startsWith(candidate.toLowerCase()));
    groupFor(brand ?? inferredBrand(receiver.name)).receivers.push(receiver);
  }
  for (const group of groups.values()) {
    group.controllers.sort((a, b) => a.name.localeCompare(b.name));
    group.receivers.sort((a, b) => a.name.localeCompare(b.name));
  }
  return [...groups.values()].sort((a, b) =>
    Number(!a.controllers.length) - Number(!b.controllers.length) || a.brand.localeCompare(b.brand));
}
