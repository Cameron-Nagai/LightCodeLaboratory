import { useId, useState } from 'react';
import { DEFAULT_STRIP_COPPER, ledResistance, STRIP_COPPER_WEIGHTS, stripCopperPreset } from '../../engine/stripCopper';
import type { LedProduct, Run } from '../../types/models';

interface Props {
  product?: LedProduct;
  override?: Run['stripCopperOzOverride'];
  onChange: (override: Run['stripCopperOzOverride']) => void;
}

export function RunCopperField({ product, override, onChange }: Props) {
  const id = useId();
  const [editing, setEditing] = useState<string>();
  const resistance = product ? ledResistance(product, 'strip', override) : undefined;
  const custom = typeof override === 'object';
  const control = 'mt-1 block rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
  return (
    <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
      <label htmlFor={id}>
        <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">Copper weight</span>
        <select id={id} className={control}
          value={custom ? 'custom' : override ?? ''}
          onChange={event => {
            if (event.target.value === 'custom') {
              const preset = typeof override === 'number' ? stripCopperPreset(override) : DEFAULT_STRIP_COPPER;
              onChange({ loopOhmsPerMeter: (resistance ?? preset).stripResistanceOhmsPerMeter });
              return;
            }
            const oz = STRIP_COPPER_WEIGHTS.find(weight => String(weight) === event.target.value);
            onChange(oz);
          }}>
          <option value="">Product default</option>
          {STRIP_COPPER_WEIGHTS.map(oz => <option key={oz} value={oz}>{oz} oz</option>)}
          <option value="custom">Custom resistance</option>
        </select>
      </label>
      {custom ? <label className="text-xs">
        Loop resistance (&Omega;/m)
        <input className={`${control} w-32`} type="number" min="0" step="any" required
          value={editing ?? override.loopOhmsPerMeter}
          onChange={({ currentTarget }) => {
            setEditing(currentTarget.value);
            if (currentTarget.validity.valid) onChange({ loopOhmsPerMeter: currentTarget.valueAsNumber });
          }}
          onBlur={() => setEditing(undefined)} />
      </label> : resistance && <p className="min-w-36 flex-1 text-xs leading-4 text-slate-600 dark:text-slate-400">
        <strong className="block tabular-nums text-slate-800 dark:text-slate-200">{resistance.stripResistanceOhmsPerMeter} &Omega;/m loop</strong>
        {typeof resistance.stripCopperOz !== 'number' ? 'Custom library resistance.'
          : resistance.stripCopperOz === 3 ? 'Based on a 3 oz GS8208 strip.' : `${resistance.stripCopperOz} oz estimate at the same trace width.`}
      </p>}
    </div>
  );
}
