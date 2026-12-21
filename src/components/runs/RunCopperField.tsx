import { useId } from 'react';
import { ledResistance, STRIP_COPPER_WEIGHTS } from '../../engine/stripCopper';
import type { LedProduct, StripCopperOz } from '../../types/models';

interface Props {
  product: LedProduct;
  override?: StripCopperOz;
  onChange: (override?: StripCopperOz) => void;
}

export function RunCopperField({ product, override, onChange }: Props) {
  const id = useId();
  const defaultOz = ledResistance(product, 'strip').stripCopperOz;
  const { stripCopperOz, stripResistanceOhmsPerMeter } = ledResistance(product, 'strip', override);
  return (
    <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
      <label htmlFor={id}>
        <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">Copper weight</span>
        <select id={id} aria-describedby={`${id}-estimate`}
          className="mt-1 block rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          value={stripCopperOz ?? 'custom'}
          onChange={event => {
            const oz = STRIP_COPPER_WEIGHTS.find(weight => String(weight) === event.target.value);
            onChange(oz === defaultOz ? undefined : oz);
          }}>
          {STRIP_COPPER_WEIGHTS.map(oz => <option key={oz} value={oz}>{oz} oz{oz === defaultOz ? ' (default)' : ''}</option>)}
          {typeof defaultOz !== 'number' && <option value="custom">Custom (default)</option>}
        </select>
      </label>
      <p id={`${id}-estimate`} className="min-w-36 flex-1 text-xs leading-4 text-slate-600 dark:text-slate-400">
        <strong className="block tabular-nums text-slate-800 dark:text-slate-200">{stripResistanceOhmsPerMeter} &Omega;/m loop</strong>
        {typeof stripCopperOz !== 'number' ? 'Custom library resistance.'
          : stripCopperOz === 3 ? 'Based on a 3 oz GS8208 strip.' : 'Estimated from the 3 oz GS8208 at the same trace width.'}
      </p>
    </div>
  );
}
