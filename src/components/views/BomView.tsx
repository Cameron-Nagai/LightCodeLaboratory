import { useState } from 'react';
import { ExternalLink, Eye, EyeOff, FileDown, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { ProjectPlan } from '../../engine';
import { formatCurrency } from '../../engine/units';
import type { BomLineOverride, BomOptionalCategory, CustomBomLine, Project } from '../../types/models';
import { useAppStore } from '../../store/useAppStore';

const inputClass = 'rounded border border-slate-300 bg-white px-1.5 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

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

function supplierPreview(link: string | undefined, affiliateTag: string | undefined): string {
  if (!link) return '';
  if (!affiliateTag) return link;
  const separator = link.includes('?') ? '&' : '?';
  return `${link}${separator}${affiliateTag}`;
}

export function BomView({ project, plan }: BomViewProps) {
  const updateProject = useAppStore((state) => state.updateProject);
  const setBomOverride = useAppStore((state) => state.setBomOverride);
  const clearBomOverride = useAppStore((state) => state.clearBomOverride);
  const addCustomBomLine = useAppStore((state) => state.addCustomBomLine);
  const updateCustomBomLine = useAppStore((state) => state.updateCustomBomLine);
  const deleteCustomBomLine = useAppStore((state) => state.deleteCustomBomLine);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string>();
  const summary = plan.bom.summary;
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

  async function downloadPdf() {
    setExporting(true);
    setExportError(undefined);
    try {
      (await import('../../export/pdfExport')).exportBomPdf(project, plan);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Could not export the BOM PDF.');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="grid min-h-full gap-4 p-4 text-slate-900 xl:grid-cols-[1fr_340px] dark:text-slate-100">
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div><h2 className="font-semibold">Bill of Materials</h2><p className="text-xs text-slate-500">{plan.bom.lines.length} lines · hidden lines remain visible but excluded from totals</p></div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={exporting} className="inline-flex items-center gap-2 rounded-md border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800" onClick={downloadPdf}><FileDown size={15} />{exporting ? 'Preparing PDF...' : 'Export PDF'}</button>
            <button type="button" className="inline-flex items-center gap-2 rounded-md bg-sky-600 px-3 py-2 text-sm font-medium text-white hover:bg-sky-500" onClick={() => addCustomBomLine(project.id)}><Plus size={15} />Add Custom Line</button>
            {exportError && <p role="alert" className="text-sm text-red-500">{exportError}</p>}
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
          <span className="text-xs text-slate-500 dark:text-slate-400">{project.ledPricingMode !== 'reel' ? 'Reeled LEDs: actual footage at reel price ÷ reel length in feet.' : 'Round each LED run up to whole reels.'}</span>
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
          <table className="w-full min-w-[1450px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-950"><tr><th className="px-3 py-2">Category</th><th className="px-3 py-2">Item</th><th className="px-3 py-2">Spec</th><th className="px-3 py-2">Quantity</th><th className="px-3 py-2">Unit Price</th><th className="px-3 py-2">Line Total</th><th className="px-3 py-2">Supplier Link</th><th className="px-3 py-2">Notes</th><th className="px-3 py-2">Actions</th></tr></thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {plan.bom.lines.map((line) => {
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
                  <tr key={line.id} className={`align-top ${dimmed ? 'opacity-45' : ''}`}>
                    <td className="px-3 py-2"><span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${categoryClass(line.category)}`}>{line.category.replace('_', ' ')}</span>{overrideInfo && <span className="ml-1 rounded-full bg-violet-100 px-2 py-1 text-[10px] text-violet-700 dark:bg-violet-950 dark:text-violet-200">Overridden</span>}</td>
                    <td className="px-3 py-2 font-medium">{isCustom && custom ? <input aria-label="Custom item" className={`${inputClass} w-40`} value={custom.item} onChange={(event) => updateCustomBomLine(project.id, custom.id, { item: event.target.value })} /> : <span className={dimmed ? 'line-through' : ''}>{line.item}</span>}</td>
                    <td className="px-3 py-2 text-xs text-slate-600 dark:text-slate-400">{isCustom && custom ? <input aria-label="Custom spec" className={`${inputClass} w-44`} value={custom.spec} onChange={(event) => updateCustomBomLine(project.id, custom.id, { spec: event.target.value })} /> : line.spec}</td>
                    <td className="px-3 py-2 tabular-nums"><input aria-label={`Quantity for ${line.item}`} type="number" min="0" step="any" className={`${inputClass} w-20`} value={byFoot ? Number(line.quantity.toFixed(3)) : line.quantity} onChange={(event) => updateLine({ [byFoot ? 'quantityFeet' : 'quantity']: Number(event.target.value) })} /> <span className="text-xs text-slate-500">{line.unit}</span></td>
                    <td className="px-3 py-2 tabular-nums"><input aria-label={`Unit price for ${line.item}`} type="number" min="0" step={byFoot ? 'any' : '0.01'} className={`${inputClass} w-24`} value={byFoot ? Number(line.unitPrice.toFixed(5)) : line.unitPrice} onChange={(event) => updateLine({ [byFoot ? 'pricePerFoot' : 'unitPrice']: Number(event.target.value) })} /></td>
                    <td className="px-3 py-2 font-semibold tabular-nums">{money(line.extendedPrice, project)}</td>
                    <td className="px-3 py-2"><div className="flex items-center gap-1"><input aria-label={`Supplier link for ${line.item}`} className={`${inputClass} w-48 font-mono`} value={line.supplierLink ?? ''} onChange={(event) => updateLine({ supplierLink: event.target.value })} />{line.supplierLink && <a className="rounded p-1 text-sky-600 hover:bg-sky-50 dark:hover:bg-sky-950" href={supplierPreview(line.supplierLink, project.affiliateTag)} target="_blank" rel="noreferrer" title={supplierPreview(line.supplierLink, project.affiliateTag)}><ExternalLink size={14} /></a>}</div>{project.affiliateTag && line.supplierLink && <div className="mt-1 max-w-56 truncate font-mono text-[10px] text-slate-500">{supplierPreview(line.supplierLink, project.affiliateTag)}</div>}</td>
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
          </table>
        </div>
      </section>

      <aside className="h-fit space-y-4">
        <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="font-semibold">Commercial Settings</h2>
          <div className="mt-3 grid gap-3 text-sm">
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs font-medium text-slate-500">Labor hours<input aria-label="Labor hours" type="number" min="0" step="0.25" className={`${inputClass} mt-1 w-full`} value={project.laborHours} onChange={(event) => updateProject(project.id, { laborHours: Number(event.target.value) })} /></label>
              <label className="text-xs font-medium text-slate-500">Rate ({project.currency}/hr)<input aria-label="Labor rate" type="number" min="0" step="0.01" className={`${inputClass} mt-1 w-full`} value={project.laborRate} onChange={(event) => updateProject(project.id, { laborRate: Number(event.target.value) })} /></label>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <label className="text-xs font-medium text-slate-500">Markup %<input aria-label="Markup percent" type="number" min="0" step="0.1" className={`${inputClass} mt-1 w-full`} value={project.markupPercent} onChange={(event) => updateProject(project.id, { markupPercent: Number(event.target.value) })} /></label>
              <label className="text-xs font-medium text-slate-500">Tax %<input aria-label="Tax percent" type="number" min="0" step="0.01" className={`${inputClass} mt-1 w-full`} value={project.taxPercent} onChange={(event) => updateProject(project.id, { taxPercent: Number(event.target.value) })} /></label>
              <label className="text-xs font-medium text-slate-500">Deposit %<input aria-label="Deposit percent" type="number" min="0" max="100" step="1" className={`${inputClass} mt-1 w-full`} value={project.depositPercent ?? 0} onChange={(event) => updateProject(project.id, { depositPercent: Math.min(100, Math.max(0, Number(event.target.value))) })} /></label>
            </div>
            <label className="text-xs font-medium text-slate-500">Affiliate tag<input aria-label="Affiliate tag" className={`${inputClass} mt-1 w-full font-mono`} value={project.affiliateTag ?? ''} placeholder="ref=mytag" onChange={(event) => updateProject(project.id, { affiliateTag: event.target.value || undefined })} /></label>
          </div>
        </section>

        <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="font-semibold">Cost & Quote Summary</h2>
          <dl className="mt-3 space-y-2 text-sm tabular-nums">
            <div className="flex justify-between"><dt className="text-slate-500">Parts Subtotal</dt><dd>{money(summary.partsSubtotal, project)}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Markup ({project.markupPercent}%)</dt><dd>{money(summary.markupAmount, project)}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Labor ({project.laborHours} hrs × {money(project.laborRate, project)})</dt><dd>{money(summary.laborCost, project)}</dd></div>
            <div className="flex justify-between border-t border-slate-200 pt-2 dark:border-slate-800"><dt className="text-slate-500">Taxable Subtotal</dt><dd>{money(summary.taxableSubtotal, project)}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Tax ({project.taxPercent}%)</dt><dd>{money(summary.taxAmount, project)}</dd></div>
            <div className="flex justify-between border-t border-slate-200 pt-3 text-lg font-bold dark:border-slate-800"><dt>Grand Total</dt><dd>{money(summary.grandTotal, project)}</dd></div>
            {(project.depositPercent ?? 0) > 0 && <div className="flex justify-between rounded bg-sky-50 p-2 font-semibold text-sky-800 dark:bg-sky-950 dark:text-sky-200"><dt>Deposit Due ({project.depositPercent}%)</dt><dd>{money(summary.depositAmount, project)}</dd></div>}
          </dl>
        </section>
      </aside>
    </div>
  );
}
