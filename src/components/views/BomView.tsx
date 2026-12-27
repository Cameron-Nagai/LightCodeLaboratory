import { PlanTable } from '../layout/PlanTable';
import { useState } from 'react';
import { ExternalLink, Eye, EyeOff, FileDown, GripVertical, ListOrdered, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { ProjectPlan } from '../../engine';
import { estimateProfit } from '../../engine/bom';
import { formatCurrency } from '../../engine/units';
import type { BomLineOverride, BomOptionalCategory, CustomBomLine, Project } from '../../types/models';
import { useAppStore } from '../../store/useAppStore';
import { BomOrderDialog, useBomOrder } from '../BomOrder';
import { ProjectExportPreview } from '../ProjectExports';
import { QuoteField } from '../QuoteField';

const inputClass = 'rounded border border-slate-300 bg-white px-1.5 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
const actionClass = 'inline-flex items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium max-sm:flex-auto max-sm:gap-1.5 max-sm:px-2 max-sm:text-xs';
const secondaryAction = `${actionClass} border border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800`;

const optionalCategories: Array<{ key: BomOptionalCategory; label: string }> = [
  { key: 'wire', label: 'Wire' },
  { key: 'fuse', label: 'Fuses' },
  { key: 'fuse_holder', label: 'Fuse Holders' },
  { key: 'connector', label: 'Connectors' },
  { key: 'enclosure', label: 'Enclosures' },
  { key: 'mounting_clip', label: 'Mounting Clips' },
  { key: 'other', label: 'Other' },
];

interface BomViewProps {
  project: Project;
  plan: ProjectPlan;
}

function categoryClass(category: string): string {
  switch (category) {
    case 'led': return 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200';
    case 'power_supply': return 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200';
    case 'distro': return 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200';
    case 'controller': return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200';
    case 'wire': return 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200';
    case 'fuse': return 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-200';
    case 'custom': return 'bg-pink-100 text-pink-800 dark:bg-pink-950 dark:text-pink-200';
    default: return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200';
  }
}

function money(value: number, project: Project): string {
  return formatCurrency(value, project.currency);
}

export function BomView({ project, plan }: BomViewProps) {
  const updateProject = useAppStore((state) => state.updateProject);
  const setBomOverride = useAppStore((state) => state.setBomOverride);
  const clearBomOverride = useAppStore((state) => state.clearBomOverride);
  const addCustomBomLine = useAppStore((state) => state.addCustomBomLine);
  const updateCustomBomLine = useAppStore((state) => state.updateCustomBomLine);
  const deleteCustomBomLine = useAppStore((state) => state.deleteCustomBomLine);
  const [preview, setPreview] = useState(false);
  const [orderFrom, setOrderFrom] = useState<number>();
  const order = useBomOrder(project, plan.bom.lines);
  const summary = plan.bom.summary;
  const profit = estimateProfit(project, summary);
  const includedCategories = new Set<BomOptionalCategory>(project.bomIncludedCategories ?? []);
  const persistIncludedCategories = (next: Set<BomOptionalCategory>) => {
    updateProject(project.id, { bomIncludedCategories: optionalCategories.map(({ key }) => key).filter((key) => next.has(key)) });
  };
  const toggleCategory = (key: BomOptionalCategory) => {
    const next = new Set(includedCategories);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    persistIncludedCategories(next);
  };

  const overrideFor = (lineId: string, sourceId?: string): { key: string; override: BomLineOverride } | undefined => {
    if (project.bomOverrides[lineId]) return { key: lineId, override: project.bomOverrides[lineId] };
    if (sourceId && project.bomOverrides[sourceId]) return { key: sourceId, override: project.bomOverrides[sourceId] };
    return undefined;
  };

  const setOverridePart = (lineId: string, existing: BomLineOverride | undefined, updates: BomLineOverride) => {
    setBomOverride(project.id, lineId, { ...(existing ?? {}), ...updates });
  };

  const customSource = (customId: string | undefined): CustomBomLine | undefined => project.customBomLines.find((line) => line.id === customId);

  return (
    <div className="grid min-h-full gap-4 p-4 text-slate-900 dark:text-slate-100">
      {preview && <ProjectExportPreview initial="estimate" project={project} plan={plan} close={() => setPreview(false)} />}
      {orderFrom !== undefined && <BomOrderDialog project={project} lines={plan.bom.lines} initial={orderFrom} close={() => setOrderFrom(undefined)} />}
      <p className="sr-only" role="status">{order.notice}</p>
      <div className="grid h-fit gap-4">
        <section className="rounded-lg border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-end gap-x-4 gap-y-3 text-sm">
            <h2 className="mr-2 self-center font-semibold">Commercial Settings</h2>
            <QuoteField project={project} field="laborHours" inputClass={`${inputClass} w-24`} />
            <QuoteField project={project} field="laborRate" inputClass={`${inputClass} w-24`} />
            <QuoteField project={project} field="laborCostRate" inputClass={`${inputClass} w-24`} />
            <QuoteField project={project} field="markupPercent" inputClass={`${inputClass} w-20`} />
            <QuoteField project={project} field="taxPercent" inputClass={`${inputClass} w-20`} />
            <QuoteField project={project} field="depositPercent" inputClass={`${inputClass} w-20`} />
          </div>
        </section>

        <section className="rounded-lg border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm tabular-nums">
            <h2 className="mr-2 font-semibold">Cost & Quote Summary</h2>
            <dl className="flex flex-1 flex-wrap items-center gap-x-6 gap-y-2">
            <div><dt className="text-xs text-slate-500">Parts Subtotal</dt><dd className="font-semibold">{money(summary.partsSubtotal, project)}</dd></div>
            <div><dt className="text-xs text-slate-500">Markup ({project.markupPercent}%)</dt><dd className="font-semibold">{money(summary.markupAmount, project)}</dd></div>
            <div><dt className="text-xs text-slate-500">Labor ({project.laborHours} hrs × {money(project.laborRate, project)})</dt><dd className="font-semibold">{money(summary.laborCost, project)}</dd></div>
            <div><dt className="text-xs text-slate-500">Taxable Subtotal</dt><dd className="font-semibold">{money(summary.taxableSubtotal, project)}</dd></div>
            <div><dt className="text-xs text-slate-500">Tax ({project.taxPercent}%)</dt><dd className="font-semibold">{money(summary.taxAmount, project)}</dd></div>
            <div title="Pre-tax revenue less materials and direct labor, before overhead.">
              <dt className="text-xs text-slate-500">Est. gross profit{profit.margin === undefined ? '' : ` (${profit.margin.toFixed(1)}%)`}</dt>
              <dd className={`font-semibold ${profit.grossProfit < 0 ? 'text-red-500' : ''}`}>{money(profit.grossProfit, project)}</dd>
              {project.laborHours > 0 && project.laborCostRate === undefined && <dd className="text-xs text-slate-500">Cost assumes bill rate</dd>}
            </div>
            <div className="border-l border-slate-200 pl-6 dark:border-slate-700"><dt className="text-xs text-slate-500">Grand Total</dt><dd className="text-lg font-bold">{money(summary.grandTotal, project)}</dd></div>
            {(project.depositPercent ?? 0) > 0 && <div className="rounded bg-sky-50 px-2.5 py-1 text-sky-800 dark:bg-sky-950 dark:text-sky-200"><dt className="text-xs">Deposit Due ({project.depositPercent}%)</dt><dd className="font-bold">{money(summary.depositAmount, project)}</dd></div>}
            </dl>
          </div>
        </section>
      </div>

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div><h2 className="font-semibold">Bill of Materials</h2><p className="text-xs text-slate-500">{plan.bom.lines.length} lines · hidden lines remain visible but excluded from totals</p></div>
          <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
            {plan.bom.lines.length > 1 && <button type="button" aria-haspopup="dialog" onClick={() => setOrderFrom(0)} className={secondaryAction}>
              <ListOrdered size={15} />Reorder items
            </button>}
            <button type="button" aria-haspopup="dialog" className={secondaryAction} onClick={() => setPreview(true)}><FileDown size={15} />Preview &amp; export PDF</button>
            <button type="button" className={`${actionClass} bg-sky-600 text-white hover:bg-sky-500`} onClick={() => addCustomBomLine(project.id)}><Plus size={15} />Add Custom Line</button>
          </div>
        </header>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">LED pricing</span>
          <div role="group" aria-label="LED pricing" className="flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
            {(['reel', 'foot'] as const).map((mode) => {
              const active = (project.ledPricingMode ?? 'foot') === mode;
              return <button key={mode} type="button" aria-pressed={active} className={`rounded-md px-3 py-1.5 text-xs font-semibold ${active ? 'bg-sky-600 text-white shadow-sm' : 'text-slate-600 hover:text-sky-600 dark:text-slate-300'}`} onClick={() => updateProject(project.id, { ledPricingMode: mode })}>{mode === 'foot' ? 'Per ft' : 'Per reel'}</button>;
            })}
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400">{project.ledPricingMode !== 'reel' ? 'Reeled LEDs: actual footage at reel price ÷ reel length in feet.' : 'Round each LED strip up to whole reels.'}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-950/70">
          <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Include Optional Materials</span>
          {optionalCategories.map(({ key, label }) => {
            const isIncluded = includedCategories.has(key);
            return (
              <label key={key} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${isIncluded ? 'border-sky-300 bg-sky-100 text-sky-800 dark:border-sky-700 dark:bg-sky-950 dark:text-sky-200' : 'border-slate-300 bg-white text-slate-600 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-600'}`}>
                <input type="checkbox" className="h-3.5 w-3.5 accent-sky-600" checked={isIncluded} onChange={() => toggleCategory(key)} />
                {label}
              </label>
            );
          })}
          <div className="ml-auto flex gap-1.5">
            <button type="button" className="rounded-full border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800" onClick={() => persistIncludedCategories(new Set(optionalCategories.map(({ key }) => key)))}>All</button>
            <button type="button" className="rounded-full border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800" onClick={() => persistIncludedCategories(new Set())}>None</button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <PlanTable className="w-full min-w-[1450px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-950"><tr><th className="px-3 py-2">Category</th><th className="px-3 py-2">Item</th><th className="px-3 py-2">Spec</th><th className="px-3 py-2">Quantity</th><th className="px-3 py-2">Unit Price</th><th className="px-3 py-2">Line Total</th><th className="px-3 py-2">Supplier Link</th><th className="px-3 py-2">Notes</th><th className="px-3 py-2">Actions</th></tr></thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {plan.bom.lines.map((line, index) => {
                const byFoot = line.category === 'led' && line.unit === 'ft';
                const overrideInfo = overrideFor(line.id, line.sourceId);
                const isCustom = line.category === 'custom';
                const custom = isCustom ? customSource(line.sourceId) : undefined;
                const dimmed = line.hidden;
                const updateLine = (updates: BomLineOverride) => {
                  if (isCustom && custom) updateCustomBomLine(project.id, custom.id, updates as Partial<CustomBomLine>);
                  else setOverridePart(line.id, overrideInfo?.override, updates);
                };
                return (
                  <tr key={line.id} {...order.row(index)} className={`align-top ${dimmed ? 'opacity-45' : ''}`}>
                    <td className="px-2 py-2">
                      <div className="flex items-start gap-1.5">
                        {plan.bom.lines.length > 1 && <button type="button" {...order.handle(index)} aria-haspopup="dialog"
                          aria-label={`Reorder ${line.item || 'Custom item'}, line ${index + 1}`} title="Drag to reorder, click for move controls, or use the arrow keys"
                          aria-keyshortcuts="ArrowUp ArrowDown Home End" onKeyDown={event => order.onKeyDown(event, index)}
                          onClick={() => setOrderFrom(index)}
                          className="grid size-7 shrink-0 cursor-grab place-items-center rounded text-slate-500 hover:bg-sky-100 hover:text-sky-700 active:cursor-grabbing dark:text-slate-400 dark:hover:bg-sky-950 dark:hover:text-sky-300 max-sm:size-10">
                          <GripVertical size={16} />
                        </button>}
                        <div className="flex flex-wrap gap-1 pt-1">
                          <span className={`whitespace-nowrap rounded-full px-2 py-1 text-[10px] font-semibold leading-3 ${categoryClass(line.category)}`}>{line.category.replace('_', ' ')}</span>
                          {overrideInfo && <span className="rounded-full bg-violet-100 px-2 py-1 text-[10px] text-violet-700 dark:bg-violet-950 dark:text-violet-200">Overridden</span>}
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2 font-medium">{isCustom && custom ? <input aria-label="Custom item" className={`${inputClass} w-40`} value={custom.item} onChange={(event) => updateCustomBomLine(project.id, custom.id, { item: event.target.value })} /> : <span className={dimmed ? 'line-through' : ''}>{line.item}</span>}</td>
                    <td className="px-3 py-2 text-xs text-slate-600 dark:text-slate-400">{isCustom && custom ? <input aria-label="Custom spec" className={`${inputClass} w-44`} value={custom.spec} onChange={(event) => updateCustomBomLine(project.id, custom.id, { spec: event.target.value })} /> : line.spec}</td>
                    <td className="px-3 py-2 tabular-nums"><input aria-label={`Quantity for ${line.item}`} type="number" min="0" step="any" className={`${inputClass} w-20`} value={byFoot ? Number(line.quantity.toFixed(3)) : line.quantity} onChange={(event) => updateLine({ [byFoot ? 'quantityFeet' : 'quantity']: Number(event.target.value) })} /> <span className="text-xs text-slate-500">{line.unit}</span></td>
                    <td className="px-3 py-2 tabular-nums"><input aria-label={`Unit price for ${line.item}`} type="number" min="0" step={byFoot ? 'any' : '0.01'} className={`${inputClass} w-24`} value={byFoot ? Number(line.unitPrice.toFixed(5)) : line.unitPrice} onChange={(event) => updateLine({ [byFoot ? 'pricePerFoot' : 'unitPrice']: Number(event.target.value) })} /></td>
                    <td className="px-3 py-2 font-semibold tabular-nums">{money(line.extendedPrice, project)}</td>
                    <td className="px-3 py-2"><div className="flex items-center gap-1"><input aria-label={`Supplier link for ${line.item}`} className={`${inputClass} w-48 font-mono`} value={line.supplierLink ?? ''} onChange={(event) => updateLine({ supplierLink: event.target.value })} />{line.supplierLink && <a className="rounded p-1 text-sky-600 hover:bg-sky-50 dark:hover:bg-sky-950" href={line.supplierLink} target="_blank" rel="noreferrer" title={line.supplierLink}><ExternalLink size={14} /></a>}</div></td>
                    <td className="px-3 py-2"><input aria-label={`Notes for ${line.item}`} className={`${inputClass} w-48`} value={line.notes ?? ''} onChange={(event) => updateLine({ notes: event.target.value })} /></td>
                    <td className="px-3 py-2"><div className="flex gap-1">
                      <button type="button" aria-label={line.hidden ? `Show ${line.item}` : `Hide ${line.item}`} className="rounded p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => isCustom ? setOverridePart(line.id, overrideInfo?.override, { hidden: !line.hidden }) : updateLine({ hidden: !line.hidden })}>{line.hidden ? <EyeOff size={14} /> : <Eye size={14} />}</button>
                      {overrideInfo && <button type="button" aria-label={`Reset override for ${line.item}`} className="rounded p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => clearBomOverride(project.id, overrideInfo.key)}><RotateCcw size={14} /></button>}
                      {isCustom && custom && <button type="button" aria-label={`Delete ${line.item}`} className="rounded p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-950" onClick={() => deleteCustomBomLine(project.id, custom.id)}><Trash2 size={14} /></button>}
                    </div></td>
                  </tr>
                );
              })}
            </tbody>
          </PlanTable>
        </div>
      </section>
    </div>
  );
}
