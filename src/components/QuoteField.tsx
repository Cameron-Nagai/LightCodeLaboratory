import { useState } from 'react';
import { formatCurrency } from '../engine/units';
import { useAppStore } from '../store/useAppStore';
import type { Project } from '../types/models';

const fields = {
  laborHours: { label: 'Labor hours', aria: 'Labor hours', step: 0.25 },
  laborRate: { label: 'Bill rate', aria: 'Labor rate', step: 0.01 },
  laborCostRate: { label: 'Labor cost', aria: 'Labor cost rate', step: 0.01 },
  markupPercent: { label: 'Markup %', aria: 'Markup percent', step: 0.1 },
  taxPercent: { label: 'Tax %', aria: 'Tax percent', step: 0.01 },
  depositPercent: { label: 'Deposit %', aria: 'Deposit percent', step: 0.01 },
};

export function QuoteField({ project, field, inputClass, amount }: {
  project: Project; field: keyof typeof fields; inputClass?: string; amount?: number;
}) {
  const update = useAppStore(state => state.updateProject);
  const [draft, setDraft] = useState<string>();
  const { label, aria, step } = fields[field];
  const cost = field === 'laborCostRate';
  const max = field === 'depositPercent' ? 100 : undefined;
  return <label className={inputClass ? 'grid gap-1 text-xs font-medium text-slate-500' : undefined}>
    {label}{(cost || field === 'laborRate') && ` (${project.currency}/hr)`}
    <input aria-label={aria} type="number" inputMode="decimal" min={0} max={max} step={step} className={inputClass}
      placeholder={cost ? String(project.laborRate) : undefined}
      title={cost ? 'Direct labor cost per hour. Leave blank to use the bill rate.' : undefined}
      value={draft ?? project[field] ?? (cost ? '' : 0)}
      onChange={({ currentTarget: input }) => {
        const value = input.value === '' ? 0 : input.valueAsNumber;
        if (input.validity.badInput || !Number.isFinite(value)) return;
        const bounded = Math.min(max ?? Infinity, Math.max(0, value));
        setDraft(value === bounded ? input.value : undefined);
        update(project.id, { [field]: cost && input.value === '' ? undefined : bounded });
      }}
      onBlur={() => setDraft(undefined)}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
    {amount !== undefined && <span className="tabular-nums">{formatCurrency(amount, project.currency)}</span>}
  </label>;
}
