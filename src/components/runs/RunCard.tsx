import { useState } from 'react';
import { ChevronDown, ChevronRight, ChevronUp, Copy, GripVertical, Pencil, Trash2 } from 'lucide-react';
import { usePhoneLayout } from '../layout/usePhoneLayout';
import type { RunLoad } from '../../engine/load';
import type { PatchEntry } from '../../engine/dataPlan';
import { resolveEffectiveLedProduct } from '../../engine/load';
import { metersToFeet } from '../../engine/units';
import { useAppStore } from '../../store/useAppStore';
import type { Libraries, Project, Run, UnitSystem } from '../../types/models';
import { RunInlineEditor } from './RunInlineEditor';

export interface RunCardProps {
  project: Project;
  run: Run;
  index: number;
  runCount: number;
  libraries: Libraries;
  unitSystem: UnitSystem;
  load?: RunLoad;
  patch?: PatchEntry;
  chain?: { port: number; chainIndex: number; chainLength: number; branched?: boolean };
  selected: boolean;
  expanded: boolean;
  dragging: boolean;
  dropBefore: boolean;
  dropAfter: boolean;
  onToggleExpanded: () => void;
  onDuplicate: () => void;
  onSelect: (shiftKey: boolean, mode: 'replace' | 'toggle') => void;
  onDragStart: (event: React.DragEvent) => void;
  onDragOver: (event: React.DragEvent) => void;
  onDrop: (event: React.DragEvent) => void;
  onDragEnd: () => void;
  onQuickAddController: () => void;
}

export function RunCard({
  project,
  run,
  index,
  runCount,
  libraries,
  unitSystem,
  load,
  patch,
  chain,
  selected,
  expanded,
  dragging,
  dropBefore,
  dropAfter,
  onToggleExpanded,
  onDuplicate,
  onSelect,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onQuickAddController,
}: RunCardProps) {
  const updateRun = useAppStore((state) => state.updateRun);
  const deleteRun = useAppStore((state) => state.deleteRun);
  const reorderRuns = useAppStore((state) => state.reorderRuns);

  const baseLed = libraries.leds.find((product) => product.id === run.ledProductId);
  const led = baseLed ? resolveEffectiveLedProduct(run, baseLed) : undefined;
  const unitLabel = unitSystem === 'imperial' ? 'ft' : 'm';
  const lengthInUnits = load ? (unitSystem === 'imperial' ? metersToFeet(load.lengthMeters) : load.lengthMeters) : 0;
  const roundLength = Number(lengthInUnits.toFixed(1));

  const summary = led && load
    ? expanded
      ? `${led.name} · ${led.type.replace(/_/g, ' ')} · ${load.pixels} px · ${load.watts.toFixed(1)} W · ${load.amps.toFixed(1)} A`
      : `${led.name} · ${led.type.replace(/_/g, ' ')} · ${led.voltage}V · ${led.pixelsPerUnit} px/m · ${roundLength} ${unitLabel} · ${load.pixels} px · ${load.watts.toFixed(1)} W`
    : `${led?.name ?? 'Missing LED product'}`;

  return <StripCard name={run.name} summary={summary} selected={selected} expanded={expanded}
    onToggleExpanded={onToggleExpanded} onSelect={onSelect} onDuplicate={onDuplicate}
    onRename={name => updateRun(project.id, run.id, { name })} onDelete={() => deleteRun(project.id, run.id)}
    drag={{ dragging, dropBefore, dropAfter, onDragStart, onDragOver, onDrop, onDragEnd }}
    onUp={index ? () => reorderRuns(project.id, index, index - 1) : undefined}
    onDown={index < runCount - 1 ? () => reorderRuns(project.id, index, index + 1) : undefined}
    badges={<>
      {run.group && <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] dark:bg-slate-700">{run.group}</span>}
      {chain && (
        <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${chain.chainLength > 1 ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'}`}>
          {chain.branched ? `P${chain.port} · Split data` : chain.chainLength > 1 ? `P${chain.port} · #${chain.chainIndex + 1}/${chain.chainLength}` : `P${chain.port}`}
        </span>
      )}
    </>}>
    <RunInlineEditor quickEdit project={project} run={run} libraries={libraries} unitSystem={unitSystem}
      load={load} patch={patch} onQuickAddController={onQuickAddController} />
  </StripCard>;
}

type StripCardProps = Pick<RunCardProps, 'selected' | 'expanded' | 'onToggleExpanded' | 'onSelect' | 'onDuplicate'> & {
  name: string;
  summary: string;
  badges: React.ReactNode;
  children: React.ReactNode;
  onRename: (name: string) => void;
  onDelete: () => void;
  onUp?: () => void;
  onDown?: () => void;
  drag?: Pick<RunCardProps, 'dragging' | 'dropBefore' | 'dropAfter' | 'onDragStart' | 'onDragOver' | 'onDrop' | 'onDragEnd'>;
};

export function StripCard({ name, summary, badges, children, selected, expanded, onSelect, onToggleExpanded,
  onDuplicate, onRename, onDelete, onUp, onDown, drag }: StripCardProps) {
  const [renaming, setRenaming] = useState(false);
  const phone = usePhoneLayout();
  const [renameValue, setRenameValue] = useState('');
  const { dragging, dropBefore, dropAfter, onDragStart, onDragOver, onDrop, onDragEnd } = drag ?? {};
  return (
    <article
      draggable={!!drag && !phone}
      className={`cursor-pointer rounded-lg border p-4 transition ${selected ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/30' : 'border-slate-200 hover:border-slate-400 dark:border-slate-800 dark:hover:border-slate-600'} ${dragging ? 'opacity-50' : ''} ${dropBefore ? 'border-t-2 border-t-sky-500' : ''} ${dropAfter ? 'border-b-2 border-b-sky-500' : ''}`}
      onClick={(event) => {
        if (!(event.target instanceof Element)) return;
        if (event.target.closest('input, textarea, select, button, a, label, [contenteditable], [role="button"]')) return;
        onSelect(event.shiftKey, 'replace');
      }}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
    >
      <div className="flex gap-3">
        {drag && !phone && <div className="mt-1 shrink-0 cursor-grab text-slate-400 active:cursor-grabbing" title="Drag to reorder (sets daisy-chain order)"><GripVertical size={16} /></div>}
        <div className="min-w-0 flex-1">
          <div className="strip-heading flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="checkbox"
                  aria-label={`Select ${name}`}
                  className="h-3.5 w-3.5 shrink-0 accent-sky-600"
                  checked={selected}
                  onChange={(event) => onSelect((event.nativeEvent as MouseEvent).shiftKey === true, 'toggle')}
                />
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-label={expanded ? `Collapse details for ${name}` : `Expand details for ${name}`}
                  className="rounded p-0.5 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggleExpanded();
                  }}
                >
                  {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                </button>
                {renaming ? (
                  <input
                    aria-label={`Rename ${name}`}
                    className="w-48 rounded border border-sky-500 bg-white px-1.5 py-0.5 text-sm font-semibold text-slate-900 outline-none dark:bg-slate-950 dark:text-slate-100"
                    value={renameValue}
                    autoFocus
                    onFocus={(event) => event.currentTarget.select()}
                    onChange={(event) => setRenameValue(event.target.value)}
                    onClick={(event) => event.stopPropagation()}
                    onDoubleClick={(event) => event.stopPropagation()}
                    onBlur={() => {
                      const trimmed = renameValue.trim();
                      if (trimmed && trimmed !== name) onRename(trimmed);
                      setRenaming(false);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.currentTarget.blur();
                      else if (event.key === 'Escape') {
                        setRenameValue(name);
                        setRenaming(false);
                      }
                    }}
                  />
                ) : phone ? (
                  <button type="button" className="min-w-0 flex-1 text-left text-sm font-semibold" aria-expanded={expanded} onClick={onToggleExpanded}>{name || 'Unnamed strip'}</button>
                ) : (
                  <h3
                    className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100"
                    title="Double-click to rename"
                    onDoubleClick={(event) => {
                      event.stopPropagation();
                      setRenaming(true);
                      setRenameValue(name);
                    }}
                  >{name}</h3>
                )}
                {badges}
              </div>
            </div>
            <div className="flex shrink-0 gap-1" onClick={(event) => event.stopPropagation()}>
              {phone && <button type="button" aria-label={`Rename ${name}`} onClick={() => { setRenaming(true); setRenameValue(name); }}><Pencil size={16} /></button>}
              {drag && <>
                <button type="button" aria-label={`Move ${name} up`} disabled={!onUp} className="rounded p-1.5 hover:bg-slate-200 disabled:opacity-35 dark:hover:bg-slate-700" onClick={onUp}><ChevronUp size={14} /></button>
                <button type="button" aria-label={`Move ${name} down`} disabled={!onDown} className="rounded p-1.5 hover:bg-slate-200 disabled:opacity-35 dark:hover:bg-slate-700" onClick={onDown}><ChevronDown size={14} /></button>
              </>}
              <button type="button" aria-label={`Duplicate ${name}`} className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800" onClick={onDuplicate}><Copy size={12} />Duplicate</button>
              <button type="button" aria-label={`Delete ${name}`} className="rounded p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-950" onClick={onDelete}><Trash2 size={14} /></button>
            </div>
          </div>
          <p className="mt-1 break-words pl-6 text-[13px] font-medium leading-5 tabular-nums text-slate-700 dark:text-slate-200" title={summary}>{summary}</p>

          {expanded && children}
        </div>
      </div>
    </article>
  );
}
