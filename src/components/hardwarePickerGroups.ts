import type { ControllerProduct, PowerSupplyProduct, ReceiverProduct } from '../types/models';
import { groupControllersByBrand } from './controllers/controllerGroups';
import { receiverPickValue } from './controllers/receiverPick';
import type { PickerProduct } from './runs/LedProductPicker';

export function groupProducts(products: (PickerProduct & { group: string })[]) {
  const groups = new Map<string, PickerProduct[]>();
  for (const product of products) {
    if (!groups.has(product.group)) groups.set(product.group, []);
    groups.get(product.group)!.push(product);
  }
  return Array.from(groups, ([label, products]) => ({ id: label, label, products }));
}

export interface ControllerChoices {
  controllers: ControllerProduct[];
  receivers?: ReceiverProduct[];
  receiversDisabled?: boolean;
  showPrice?: boolean;
}

export function controllerPickerGroups({ controllers, receivers, receiversDisabled, showPrice }: ControllerChoices) {
  return groupProducts(groupControllersByBrand(controllers, receivers).flatMap(group => [
    ...group.controllers.map(p => ({
      id: p.id, name: p.name, price: showPrice ? p.price : undefined,
      group: group.brand, detail: `${p.ports} ports · ${p.protocolsSupported.join(', ')}`,
      badges: [`${p.ports} ports`, ...p.protocolsSupported],
    })),
    ...group.receivers.map(p => ({
      id: receiverPickValue(p.id), name: p.name, price: showPrice ? p.price : undefined,
      group: `${group.brand} receivers`, disabled: receiversDisabled,
      detail: receiversDisabled ? 'Needs a free long-range sender' : 'Receiver board', badges: ['Receiver'],
    })),
  ]));
}

export function psuPickerGroups(products: PowerSupplyProduct[], prefix = '') {
  return groupProducts([...products].sort((a, b) => a.voltage - b.voltage).map(p => ({
    id: prefix + p.id, name: p.modelNumber || p.name, group: `${p.voltage}V`, keywords: p.name,
    detail: `${p.manufacturer} · ${p.voltage}V · ${p.wattage}W`, badges: [`${p.voltage}V`, `${p.wattage}W`],
  })));
}
