import { useState, type SelectHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { LibraryEditorModal } from './LibraryEditorModal';

type Props = Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange'> & {
  kind: 'psu' | 'controller';
  productPrefix?: string;
  onPick: (value: string) => void;
};

export function LibraryModelSelect({ kind, productPrefix = '', onPick, children, ...props }: Props) {
  const [creating, setCreating] = useState(false);
  const action = `action:add-custom-${kind}`;
  return <>
    <select {...props} onChange={event => {
      if (event.target.value === action) setCreating(true);
      else onPick(event.target.value);
    }}>
      <option className="font-medium text-sky-700 dark:text-sky-300" value={action}>+ Add custom {kind === 'psu' ? 'power supply' : 'controller'}...</option>
      {children}
    </select>
    {creating && createPortal(
      <LibraryEditorModal open onClose={() => setCreating(false)} createModel={{
        kind, onApply: model => onPick(productPrefix + model.id),
      }} />,
      document.body,
    )}
  </>;
}
