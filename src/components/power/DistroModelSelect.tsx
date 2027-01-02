import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { DistroProduct } from '../../types/models';
import { LibraryEditorModal } from '../LibraryEditorModal';

const addCustomValue = 'action:add-custom-distro';
const productValue = (productId: string) => `product:${productId}`;

export function DistroModelSelect({ products, value, onChange, label, className, projectLabel, automaticLabel, missingLabel, formatProduct, id }: {
  products: DistroProduct[];
  value: string;
  onChange: (productId: string, projectLabel?: string) => void;
  label: string;
  className?: string;
  projectLabel?: string;
  automaticLabel?: string;
  missingLabel?: string;
  formatProduct?: (product: DistroProduct) => string;
  id?: string;
}) {
  const [creating, setCreating] = useState(false);
  const trigger = useRef<HTMLSelectElement>(null);
  const missing = Boolean(value && !products.some((product) => product.id === value));
  const selectValue = value === '' && automaticLabel !== undefined ? '' : productValue(value);
  return (
    <>
      <select ref={trigger} id={id} aria-label={label} className={className} value={selectValue} onChange={(event) => {
        const next = event.target.value;
        if (next === addCustomValue) {
          setCreating(true);
          return;
        }
        onChange(next === '' ? '' : next.slice('product:'.length));
      }}>
        <option className="font-medium text-sky-700 dark:text-sky-300" value={addCustomValue}>+ Add custom distribution board...</option>
        {automaticLabel !== undefined && <option value="">{automaticLabel}</option>}
        {missing && <option value={productValue(value)}>{missingLabel ?? 'Missing product'}</option>}
        {products.map((product) => <option key={product.id} value={productValue(product.id)}>{formatProduct ? formatProduct(product) : product.name}</option>)}
      </select>
      {creating && createPortal(
        <LibraryEditorModal open onClose={() => setCreating(false)} createModel={{
          kind: 'distro',
          ...(projectLabel !== undefined ? { label: projectLabel } : {}),
          onApply: (model, appliedLabel) => onChange(model.id, projectLabel !== undefined ? appliedLabel : undefined),
        }} />,
        trigger.current?.closest('dialog') ?? document.body,
      )}
    </>
  );
}
