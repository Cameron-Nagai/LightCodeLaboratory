import { useState } from 'react';
import { ChevronDown, ChevronRight, ChevronUp, Copy, GripVertical, Trash2 } from 'lucide-react';
import type { RunLoad } from '../../engine/load';
import type { PatchEntry } from '../../engine/dataPlan';
import { resolveEffectiveLedProduct } from '../../engine/load';
import { metersToFeet } from '../../engine/units';
import { useAppStore } from '../../store/useAppStore';
import type { Libraries, Project, Run, UnitSystem } from '../../types/models';
import { RunInlineEditor } from './RunInlineEditor';

const smallButtonClass = 'inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800';

export interface RunCardProps {
  project: Project;
  run: Run;
  index: number;
  runCount: number;
  libraries: Libraries;
  unitSystem: UnitSystem;
  load?: RunLoad;
  patch?: PatchEntry;
  chain?: { port: number; chainIndex: number; chainLength: number };
  selected: boolean;
  expanded: boolean;
  dragging: boolean;
  dropBefore: boolean;
  dropAfter: boolean;
  onToggleExpanded: () => void;
  onSelect: () => void;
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
  onSelect,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onQuickAddController,
}: RunCardProps) {
  const updateRun = useAppStore((state) => state.updateRun);
  const duplicateRun = useAppStore((state) => state.duplicateRun);
  const deleteRun = useAppStore((state) => state.deleteRun);
  const reorderRuns = useAppStore((state) => state.reorderRuns);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');

  const baseLed = libraries.leds.find((product) => product.id === run.ledProductId);
  const led = baseLed ? resolveEffectiveLedProduct(run, baseLed) : undefined;
  const unitLabel = unitSystem === 'imperial' ? 'ft' : 'm';
  const lengthInUnits = load ? (unitSystem === 'imperial' ? metersToFeet(load.lengthMeters) : load.lengthMeters) : 0;
  const roundLength = Number(lengthInUnits.toFixed(1));

  const summary = led && load
    ? `${led.name} · ${led.type.replace(/_/g, ' ')} · ${led.voltage}V · ${led.pixelsPerUnit} px/m · ${roundLength} ${unitLabel} · ${load.pixels} px · ${load.watts.toFixed(1)} W`
    : `${led?.name ?? 'Missing LED product'}`;

  return (
    <article
      draggable
      className={`cursor-pointer rounded-lg border p-4 transition ${selected ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/30' : 'border-slate-200 hover:border-slate-400 dark:border-slate-800 dark:hover:border-slate-600'} ${dragging ? 'opacity-50' : ''} ${dropBefore ? 'border-t-2 border-t-sky-500' : ''} ${dropAfter ? 'border-b-2 border-b-sky-500' : ''}`}
      onClick={onSelect}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
    >
      <div className="flex gap-3">
        <div className="mt-1 shrink-0 cursor-grab text-slate-400 active:cursor-grabbing" title="Drag to reorder (sets daisy-chain order)"><GripVertical size={16} /></div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-label={expanded ? `Collapse details for ${run.name}` : `Expand details for ${run.name}`}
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
                    aria-label={`Rename ${run.name}`}
                    className="w-48 rounded border border-sky-500 bg-white px-1.5 py-0.5 text-sm font-semibold text-slate-900 outline-none dark:bg-slate-950 dark:text-slate-100"
                    value={renameValue}
                    autoFocus
                    onFocus={(event) => event.currentTarget.select()}
                    onChange={(event) => setRenameValue(event.target.value)}
                    onClick={(event) => event.stopPropagation()}
                    onDoubleClick={(event) => event.stopPropagation()}
                    onBlur={() => {
                      const trimmed = renameValue.trim();
                      if (trimmed && trimmed !== run.name) updateRun(project.id, run.id, { name: trimmed });
                      setRenaming(false);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.currentTarget.blur();
                      else if (event.key === 'Escape') {
                        setRenameValue(run.name);
                        setRenaming(false);
                      }
                    }}
                  />
                ) : (
                  <h3
                    className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100"
                    title="Double-click to rename"
                    onDoubleClick={(event) => {
                      event.stopPropagation();
                      setRenaming(true);
                      setRenameValue(run.name);
                    }}
                  >{run.name}</h3>
                )}
                {run.group && <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] dark:bg-slate-700">{run.group}</span>}
                {chain && (
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${chain.chainLength > 1 ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'}`}>
                    {chain.chainLength > 1 ? `P${chain.port} · #${chain.chainIndex + 1}/${chain.chainLength}` : `P${chain.port}`}
                  </span>
                )}
              </div>
              <p className="mt-1 truncate pl-6 text-[11px] tabular-nums text-slate-500" title={summary}>{summary}</p>
            </div>
            <div className="flex shrink-0 gap-1" onClick={(event) => event.stopPropagation()}>
              <button type="button" aria-label={`Move ${run.name} up`} disabled={index === 0} className="rounded p-1.5 hover:bg-slate-200 disabled:opacity-35 dark:hover:bg-slate-700" onClick={() => reorderRuns(project.id, index, index - 1)}><ChevronUp size={14} /></button>
              <button type="button" aria-label={`Move ${run.name} down`} disabled={index === runCount - 1} className="rounded p-1.5 hover:bg-slate-200 disabled:opacity-35 dark:hover:bg-slate-700" onClick={() => reorderRuns(project.id, index, index + 1)}><ChevronDown size={14} /></button>
            </div>
          </div>

          {expanded && (
            <>
              <div className="mt-3 flex flex-wrap gap-1.5" onClick={(event) => event.stopPropagation()}>
                <button type="button" className={smallButtonClass} onClick={() => duplicateRun(project.id, run.id)}><Copy size={12} />Duplicate</button>
                <button type="button" className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950" onClick={() => {
                  if (window.confirm(`Delete run "${run.name}"?`)) deleteRun(project.id, run.id);
                }}><Trash2 size={12} />Delete</button>
              </div>

              {load && led && (
                <div className="mt-3 grid grid-cols-2 gap-2 text-center text-xs tabular-nums sm:grid-cols-4">
                  <div className="rounded bg-slate-100 p-2 dark:bg-slate-800"><div className="text-[10px] text-slate-500">pixels</div><strong className="text-sm">{load.pixels}</strong></div>
                  <div className="rounded bg-slate-100 p-2 dark:bg-slate-800"><div className="text-[10px] text-slate-500">channels</div><strong className="text-sm">{load.pixels * led.channelsPerPixel}</strong></div>
                  <div className="rounded bg-slate-100 p-2 dark:bg-slate-800"><div className="text-[10px] text-slate-500">watts</div><strong className="text-sm">{load.watts.toFixed(1)}</strong></div>
                  <div className="rounded bg-slate-100 p-2 dark:bg-slate-800"><div className="text-[10px] text-slate-500">amps</div><strong className="text-sm">{load.amps.toFixed(1)}</strong></div>
                </div>
              )}

              <RunInlineEditor
                project={project}
                run={run}
                libraries={libraries}
                unitSystem={unitSystem}
                load={load}
                patch={patch}
                onQuickAddController={onQuickAddController}
              />
            </>
          )}
        </div>
      </div>
    </article>
  );
}
