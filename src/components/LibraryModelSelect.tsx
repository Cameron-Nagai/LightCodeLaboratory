import { useMemo } from 'react';
import type { PowerSupplyProduct } from '../types/models';
import { controllerPickerGroups, psuPickerGroups, type ControllerChoices } from './hardwarePickerGroups';
import { ProductPicker, type PickerProduct } from './runs/LedProductPicker';

interface Props {
  id?: string;
  'aria-label': string;
  className?: string;
  value: string;
  disabled?: boolean;
  emptyLabel?: string;
  missingLabel?: string;
  projectLabel?: string;
  onPick: (value: string, label?: string) => void;
}

export function ControllerModelSelect({ controllers, receivers, receiversDisabled, showPrice, 'aria-label': ariaLabel, onPick, ...props }: Props & ControllerChoices) {
  const groups = useMemo(() => controllerPickerGroups({ controllers, receivers, receiversDisabled, showPrice }),
    [controllers, receivers, receiversDisabled, showPrice]);
  return <ProductPicker missingLabel="Missing product" {...props} kind="controller" ariaLabel={ariaLabel} groups={groups} onChange={onPick} />;
}

interface SupplyProps extends Props {
  products: PowerSupplyProduct[];
  productPrefix?: string;
  extraGroup?: { label: string; products: PickerProduct[] };
  allowCustom?: boolean;
}

export function PsuModelSelect({ products, productPrefix = '', extraGroup, 'aria-label': ariaLabel, onPick, ...props }: SupplyProps) {
  const groups = useMemo(() => psuPickerGroups(products, productPrefix), [products, productPrefix]);
  return <ProductPicker missingLabel="Missing product" {...props} kind="psu" ariaLabel={ariaLabel} onChange={onPick} productPrefix={productPrefix}
    groups={extraGroup?.products.length ? [{ id: 'assignment', ...extraGroup }, ...groups] : groups} />;
}
