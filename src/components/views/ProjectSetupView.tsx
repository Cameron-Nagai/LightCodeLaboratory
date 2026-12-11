import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Copy, Cpu, GripVertical, Pencil, Plus, RotateCcw, Settings2, Trash2, Wand2 } from 'lucide-react';
import type { ProjectPlan } from '../../engine';
import { resolveEffectiveLedProduct } from '../../engine/load';
import { feetToMeters, metersToFeet } from '../../engine/units';
import { useAppStore } from '../../store/useAppStore';
import type { LedType, Libraries, Project, Run, UnitSystem, Voltage } from '../../types/models';
import { BulkEditModal } from '../runs/BulkEditModal';
import { RunFormModal } from '../runs/RunFormModal';

const inputClass = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
const compactInputClass = 'w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-xs text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
const smallButtonClass = 'inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800';

interface ProjectSetupViewProps {
  project: Project;
  plan: ProjectPlan;
  libraries: Libraries;
  unitSystem: UnitSystem;
}

function SummaryCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 tabular-nums dark:border-slate-800 dark:bg-slate-900">
      <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</div>
      <div className="mt-1 text-xl font-semibold">{value}</div>
    </div>
  );
}

function QuickField({ label, htmlFor, children }: { label: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
      <span className="mb-0.5 block truncate" title={label}>{label}</span>
      {children}
    </label>
  );
}

function RunQuickEdit({ project, run, unitSystem }: { project: Project; run: Run; unitSystem: UnitSystem }) {
  const updateRun = useAppStore((state) => state.updateRun);
  const libraries = useAppStore((state) => state.libraries);
  const baseLed = libraries.leds.find((product) => product.id === run.ledProductId);
  const led = baseLed ? resolveEffectiveLedProduct(run, baseLed) : undefined;
  const unitLabel = unitSystem === 'imperial' ? 'ft' : 'm';
  const toInput = (meters: number) => unitSystem === 'imperial' ? metersToFeet(meters) : meters;
  const fromInput = (value: number) => unitSystem === 'imperial' ? feetToMeters(value) : value;
  const round = (value: number, digits = 2) => Number(value.toFixed(digits));

  if (!baseLed || !led) return null;

  const setOverride = <K extends 'ledTypeOverride' | 'voltageOverride' | 'pixelsPerMeterOverride' | 'ledsPerPixelOverride'>(field: K, value: NonNullable<Run[K]>, productValue: NonNullable<Run[K]>) => {
    updateRun(project.id, run.id, { [field]: value === productValue ? undefined : value });
  };
  const hasOverrides = Boolean(run.ledTypeOverride || run.voltageOverride || run.pixelsPerMeterOverride || run.ledsPerPixelOverride);
  const resetOverrides = () => updateRun(project.id, run.id, { ledTypeOverride: undefined, voltageOverride: undefined, pixelsPerMeterOverride: undefined, ledsPerPixelOverride: undefined });

  return (
    <div className="mt-3 rounded-lg border border-sky-200 bg-sky-50/50 p-2.5 dark:border-sky-900 dark:bg-sky-950/20" onClick={(event) => event.stopPropagation()}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
        <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">LED Spec & Wiring{hasOverrides && <span className="ml-1.5 rounded-full bg-sky-600 px-1.5 py-0.5 text-[9px] font-medium normal-case text-white">custom</span>}</span>
        {hasOverrides && (
          <button type="button" className="inline-flex items-center gap-1 rounded border border-sky-300 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 hover:bg-sky-100 dark:border-sky-800 dark:text-sky-300 dark:hover:bg-sky-950" onClick={resetOverrides} title="Reset spec overrides to product defaults"><RotateCcw size={10} />Reset specs</button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        <QuickField label="Type" htmlFor={`qe-type-${run.id}`}>
          <select id={`qe-type-${run.id}`} className={compactInputClass} value={led.type} onChange={(event) => setOverride('ledTypeOverride', event.target.value as LedType, baseLed.type)}>
            <option value="strip">strip</option><option value="pixel_string">pixel string</option><option value="bullet_node">bullet node</option><option value="fixture">fixture</option><option value="matrix_panel">matrix panel</option>
          </select>
        </QuickField>
        <QuickField label="Voltage" htmlFor={`qe-voltage-${run.id}`}>
          <select id={`qe-voltage-${run.id}`} className={compactInputClass} value={led.voltage} onChange={(event) => setOverride('voltageOverride', Number(event.target.value) as Voltage, baseLed.voltage)}>
            <option value="5">5V</option><option value="12">12V</option><option value="24">24V</option>
          </select>
        </QuickField>
        <QuickField label="Px / m" htmlFor={`qe-density-${run.id}`}>
          <input id={`qe-density-${run.id}`} type="number" min="0.1" step="any" className={compactInputClass} value={led.pixelsPerUnit} onChange={(event) => {
            const value = Number(event.target.value);
            if (value > 0) setOverride('pixelsPerMeterOverride', value, baseLed.pixelsPerUnit);
          }} />
        </QuickField>
        <QuickField label="LEDs / px" htmlFor={`qe-ledspx-${run.id}`}>
          <input id={`qe-ledspx-${run.id}`} type="number" min="1" step="1" className={compactInputClass} value={led.ledsPerPixel ?? 1} onChange={(event) => {
            const value = Math.round(Number(event.target.value));
            if (value > 0) setOverride('ledsPerPixelOverride', value, baseLed.ledsPerPixel ?? 1);
          }} />
        </QuickField>
        <QuickField label={run.inputMode === 'length' ? `Length (${unitLabel})` : 'Pixel count'} htmlFor={`qe-length-${run.id}`}>
          {run.inputMode === 'length' ? (
            <input id={`qe-length-${run.id}`} type="number" min="0" step="any" className={compactInputClass} value={round(toInput(run.lengthMeters))} onChange={(event) => {
              const value = Number(event.target.value);
              if (value >= 0) updateRun(project.id, run.id, { lengthMeters: fromInput(value) });
            }} />
          ) : (
            <input id={`qe-length-${run.id}`} type="number" min="0" step="1" className={compactInputClass} value={run.pixelCount} onChange={(event) => {
              const value = Math.round(Number(event.target.value));
              if (value >= 0) updateRun(project.id, run.id, { pixelCount: value });
            }} />
          )}
        </QuickField>
        <QuickField label={`Feed wire (${unitLabel})`} htmlFor={`qe-feed-${run.id}`}>
          <input id={`qe-feed-${run.id}`} type="number" min="0" step="any" className={compactInputClass} value={round(toInput(run.feedWireLengthMeters))} onChange={(event) => {
            const value = Number(event.target.value);
            if (value >= 0) updateRun(project.id, run.id, { feedWireLengthMeters: fromInput(value) });
          }} />
        </QuickField>
      </div>
    </div>
  );
}

export function ProjectSetupView({ project, plan, libraries, unitSystem }: ProjectSetupViewProps) {
  const updateProject = useAppStore((state) => state.updateProject);
  const updateRun = useAppStore((state) => state.updateRun);
  const duplicateRun = useAppStore((state) => state.duplicateRun);
  const deleteRun = useAppStore((state) => state.deleteRun);
  const addProjectController = useAppStore((state) => state.addProjectController);
  const updateProjectController = useAppStore((state) => state.updateProjectController);
  const deleteProjectController = useAppStore((state) => state.deleteProjectController);
  const applySuggestedControllers = useAppStore((state) => state.applySuggestedControllers);
  const selectedRunId = useAppStore((state) => state.selectedRunId);
  const setSelectedRunId = useAppStore((state) => state.setSelectedRunId);
  const reorderRuns = useAppStore((state) => state.reorderRuns);
  const setActiveTab = useAppStore((state) => state.setActiveTab);
  const [runModalOpen, setRunModalOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [editingRun, setEditingRun] = useState<Run | undefined>();
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [quickControllerId, setQuickControllerId] = useState(libraries.controllers[0]?.id ?? '');
  const [renamingRunId, setRenamingRunId] = useState<string | undefined>();
  const [renameValue, setRenameValue] = useState('');

  const loadByRun = useMemo(() => new Map(plan.runLoads.map((load) => [load.runId, load])), [plan.runLoads]);
  const patchByRun = useMemo(() => new Map(plan.dataPlan.patchTable.map((patch) => [patch.runId, patch])), [plan.dataPlan.patchTable]);
  const chainByRunId = useMemo(() => {
    const lookup = new Map<string, { port: number; chainIndex: number; chainLength: number }>();
    for (const usage of plan.dataPlan.portUsage) {
      usage.runIds.forEach((runId, chainIndex) => {
        lookup.set(runId, { port: usage.port, chainIndex, chainLength: usage.runIds.length });
      });
    }
    return lookup;
  }, [plan.dataPlan.portUsage]);
  const totals = useMemo(() => ({
    pixels: plan.runLoads.reduce((sum, load) => sum + load.pixels, 0),
    watts: plan.runLoads.reduce((sum, load) => sum + load.watts, 0),
    amps: plan.runLoads.reduce((sum, load) => sum + load.amps, 0),
  }), [plan.runLoads]);

  const openAdd = () => {
    setEditingRun(undefined);
    setRunModalOpen(true);
  };
  const openEdit = (run: Run) => {
    setEditingRun(run);
    setRunModalOpen(true);
  };

  const quickAddController = (libraryId = quickControllerId || libraries.controllers[0]?.id || '') => {
    if (!libraryId) return;
    const instanceId = addProjectController(project.id, { controllerLibraryId: libraryId });
    const product = libraries.controllers.find((controller) => controller.id === libraryId);
    if (product) updateProjectController(project.id, instanceId, { label: product.name, protocol: product.protocolsSupported[0] ?? 'Art-Net' });
  };

  const suggestHelpful = project.controllers.length === 0 || plan.dataPlan.unassignedRunIds.length > 0;

  return (
    <div className="space-y-5 p-4 text-slate-900 dark:text-slate-100">
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="Project setup summary">
        <SummaryCard label="Runs" value={project.runs.length} />
        <SummaryCard label="Total pixels" value={totals.pixels} />
        <SummaryCard label="Total watts" value={`${totals.watts.toFixed(1)} W`} />
        <SummaryCard label="Total amps" value={`${totals.amps.toFixed(2)} A`} />
      </section>

      <div className="grid items-start gap-5 xl:grid-cols-12">
        <div className="space-y-5 xl:col-span-5">
          <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <header className="flex items-center gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <Settings2 size={17} className="text-slate-500" />
              <h2 className="font-semibold">Project Settings</h2>
            </header>
            <div className="grid gap-4 p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <label htmlFor="project-name" className="text-xs font-medium text-slate-500">Name
                  <input id="project-name" className={`${inputClass} mt-1`} value={project.name} onChange={(event) => updateProject(project.id, { name: event.target.value })} />
                </label>
                <label htmlFor="project-client" className="text-xs font-medium text-slate-500">Client
                  <input id="project-client" className={`${inputClass} mt-1`} value={project.client} onChange={(event) => updateProject(project.id, { client: event.target.value })} />
                </label>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <label htmlFor="mains-voltage" className="text-xs font-medium text-slate-500">Mains
                  <select id="mains-voltage" className={`${inputClass} mt-1`} value={project.mainsVoltage} onChange={(event) => updateProject(project.id, { mainsVoltage: Number(event.target.value) as 120 | 240 })}><option value="120">120V</option><option value="240">240V</option></select>
                </label>
                <label htmlFor="breaker" className="text-xs font-medium text-slate-500">Breaker
                  <select id="breaker" className={`${inputClass} mt-1`} value={project.breakerRatingAmps} onChange={(event) => updateProject(project.id, { breakerRatingAmps: Number(event.target.value) as 15 | 20 })}><option value="15">15A</option><option value="20">20A</option></select>
                </label>
                <label htmlFor="currency" className="text-xs font-medium text-slate-500">Currency
                  <select id="currency" className={`${inputClass} mt-1`} value={project.currency} onChange={(event) => updateProject(project.id, { currency: event.target.value as Project['currency'] })}><option>USD</option><option>CAD</option><option>EUR</option><option>GBP</option></select>
                </label>
              </div>
              <label htmlFor="site-notes" className="text-xs font-medium text-slate-500">Site notes
                <textarea id="site-notes" className={`${inputClass} mt-1 min-h-24`} value={project.siteNotes} onChange={(event) => updateProject(project.id, { siteNotes: event.target.value })} />
              </label>
            </div>
          </section>

          <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Cpu size={17} className="text-slate-500" />
                <h2 className="font-semibold">Controllers</h2>
                <span className="rounded bg-slate-200 px-1.5 py-0.5 text-xs tabular-nums dark:bg-slate-700">{project.controllers.length}</span>
              </div>
              <button type="button" className={smallButtonClass} disabled={!suggestHelpful || !plan.controllerPlan.suggestion.valid} onClick={() => applySuggestedControllers(project.id)} title={suggestHelpful ? 'Replace controllers with the cheapest suggested set' : 'All runs currently resolve to controller ports'}>
                <Wand2 size={13} />Auto-Suggest
              </button>
            </header>
            <div className="space-y-3 p-4">
              <div className="flex gap-2">
                <label className="sr-only" htmlFor="quick-controller-library">Controller library</label>
                <select id="quick-controller-library" className={`${inputClass} min-w-0 flex-1`} value={quickControllerId} onChange={(event) => setQuickControllerId(event.target.value)}>
                  {libraries.controllers.map((controller) => <option key={controller.id} value={controller.id}>{controller.name}</option>)}
                </select>
                <button type="button" className="inline-flex shrink-0 items-center gap-1 rounded bg-sky-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500" onClick={() => quickAddController()}><Plus size={13} />Add</button>
              </div>
              {project.controllers.length === 0 ? (
                <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">No controllers yet. Add one above or use Auto-Suggest.</div>
              ) : (
                <div className="space-y-2">
                  {project.controllers.map((controller) => {
                    const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
                    const ports = plan.dataPlan.portUsage.filter((port) => port.controllerId === controller.id);
                    const used = ports.reduce((sum, port) => sum + port.pixelCount, 0);
                    const max = product?.maxPixelsTotal ?? 0;
                    return (
                      <article key={controller.id} className="rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <strong className="block truncate text-sm">{controller.label}</strong>
                            <span className="mt-0.5 block truncate text-slate-500">{product?.name ?? 'Missing model'}</span>
                          </div>
                          <div className="flex shrink-0 gap-1.5">
                            <button type="button" className={smallButtonClass} onClick={() => setActiveTab('controllers')}>Configure</button>
                            <button type="button" aria-label={`Delete controller ${controller.label}`} className="rounded border border-red-200 p-1.5 text-red-500 hover:bg-red-50 dark:border-red-900 dark:hover:bg-red-950" onClick={() => {
                              if (window.confirm(`Delete controller "${controller.label}"?`)) deleteProjectController(project.id, controller.id);
                            }}><Trash2 size={12} /></button>
                          </div>
                        </div>
                        <div className="mt-2 flex justify-between gap-2 tabular-nums text-slate-500"><span>{controller.protocol}</span><span className={max > 0 && used > max ? 'font-semibold text-red-500' : ''}>{used} / {max || '—'} px</span></div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </div>

        <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 xl:col-span-7">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-semibold">Runs</h2>
                <span className="rounded bg-slate-200 px-1.5 py-0.5 text-xs tabular-nums dark:bg-slate-700">{project.runs.length}</span>
              </div>
              {project.runs.length > 1 && <p className="mt-0.5 text-xs text-slate-500">Drag to reorder daisy-chain order</p>}
            </div>
            <div className="flex gap-2">
              <button type="button" className="inline-flex items-center gap-1 rounded bg-sky-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500" onClick={openAdd}><Plus size={14} />Add Run</button>
              <button type="button" className="rounded border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800" disabled={project.runs.length === 0} onClick={() => setBulkOpen(true)}>Bulk Edit</button>
            </div>
          </header>

          <div className="p-4">
            {project.runs.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700">No runs yet. Add your first LED run.</div>
            ) : (
              <div className="space-y-3">
                {project.runs.map((run, index) => {
                  const baseLed = libraries.leds.find((product) => product.id === run.ledProductId);
                  const led = baseLed ? resolveEffectiveLedProduct(run, baseLed) : undefined;
                  const load = loadByRun.get(run.id);
                  const patch = patchByRun.get(run.id);
                  const chain = chainByRunId.get(run.id);
                  const selected = selectedRunId === run.id;
                  const dragging = dragIndex === index;
                  const dropBefore = dragOverIndex === index && dragIndex !== null && dragIndex > index;
                  const dropAfter = dragOverIndex === index && dragIndex !== null && dragIndex < index;
                  return (
                    <article
                      key={run.id}
                      draggable
                      className={`cursor-pointer rounded-lg border p-4 transition ${selected ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/30' : 'border-slate-200 hover:border-slate-400 dark:border-slate-800 dark:hover:border-slate-600'} ${dragging ? 'opacity-50' : ''} ${dropBefore ? 'border-t-2 border-t-sky-500' : ''} ${dropAfter ? 'border-b-2 border-b-sky-500' : ''}`}
                      onClick={() => setSelectedRunId(run.id)}
                      onDragStart={(event) => {
                        setDragIndex(index);
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData('text/plain', run.id);
                      }}
                      onDragOver={(event) => {
                        event.preventDefault();
                        event.dataTransfer.dropEffect = 'move';
                        setDragOverIndex(index);
                      }}
                      onDrop={(event) => {
                        event.preventDefault();
                        if (dragIndex !== null && dragIndex !== index) reorderRuns(project.id, dragIndex, index);
                        setDragIndex(null);
                        setDragOverIndex(null);
                      }}
                      onDragEnd={() => {
                        setDragIndex(null);
                        setDragOverIndex(null);
                      }}
                    >
                      <div className="flex gap-3">
                        <div className="mt-1 shrink-0 cursor-grab text-slate-400 active:cursor-grabbing" title="Drag to reorder (sets daisy-chain order)"><GripVertical size={16} /></div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {renamingRunId === run.id ? (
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
                                      setRenamingRunId(undefined);
                                    }}
                                    onKeyDown={(event) => {
                                      if (event.key === 'Enter') event.currentTarget.blur();
                                      else if (event.key === 'Escape') {
                                        setRenameValue(run.name);
                                        setRenamingRunId(undefined);
                                      }
                                    }}
                                  />
                                ) : (
                                  <h3
                                    className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100"
                                    title="Double-click to rename"
                                    onDoubleClick={(event) => {
                                      event.stopPropagation();
                                      setRenamingRunId(run.id);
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
                              <p className="mt-1 text-xs text-slate-500">{led?.name ?? 'Missing LED product'} <span className="rounded bg-slate-200 px-1 dark:bg-slate-700">{led?.voltage ?? '?'}V</span> <span className="rounded bg-slate-200 px-1 dark:bg-slate-700">{led?.type.replace('_', ' ') ?? 'unknown'}</span></p>
                            </div>
                            <div className="flex shrink-0 gap-1" onClick={(event) => event.stopPropagation()}>
                              <button type="button" aria-label={`Move ${run.name} up`} disabled={index === 0} className="rounded p-1.5 hover:bg-slate-200 disabled:opacity-35 dark:hover:bg-slate-700" onClick={() => reorderRuns(project.id, index, index - 1)}><ChevronUp size={14} /></button>
                              <button type="button" aria-label={`Move ${run.name} down`} disabled={index === project.runs.length - 1} className="rounded p-1.5 hover:bg-slate-200 disabled:opacity-35 dark:hover:bg-slate-700" onClick={() => reorderRuns(project.id, index, index + 1)}><ChevronDown size={14} /></button>
                            </div>
                          </div>

                          <div className="mt-3 flex flex-wrap gap-1.5" onClick={(event) => event.stopPropagation()}>
                            <button type="button" className={smallButtonClass} onClick={() => openEdit(run)}><Pencil size={12} />Edit</button>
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

                          <RunQuickEdit project={project} run={run} unitSystem={unitSystem} />

                          <div className="mt-3" onClick={(event) => event.stopPropagation()}>
                            <label htmlFor={`assignment-${run.id}`} className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-slate-500">Controller & Port</label>
                            <select id={`assignment-${run.id}`} className={`${inputClass} text-xs`} value={run.controllerInstanceId && run.controllerPort ? `${run.controllerInstanceId}:${run.controllerPort}` : 'auto'} onChange={(event) => {
                              if (event.target.value === 'auto') updateRun(project.id, run.id, { controllerInstanceId: undefined, controllerPort: undefined });
                              else {
                                const [controllerId, port] = event.target.value.split(':');
                                updateRun(project.id, run.id, { controllerInstanceId: controllerId, controllerPort: Number(port) });
                              }
                            }}>
                              <option value="auto">Auto-assign{patch ? ` (resolved: ${patch.controllerLabel} P${patch.port})` : project.controllers.length === 0 ? ' — no controllers yet' : ''}</option>
                              {project.controllers.flatMap((controller) => {
                                const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
                                return Array.from({ length: product?.ports ?? 1 }, (_, portIndex) => portIndex + 1).map((port) => (
                                  <option key={`${controller.id}:${port}`} value={`${controller.id}:${port}`}>{controller.label} — Port {port}</option>
                                ));
                              })}
                            </select>
                            {project.controllers.length === 0 && (
                              <button type="button" className="mt-1.5 text-left text-xs font-medium text-amber-600 hover:underline dark:text-amber-300" onClick={() => quickAddController()}>No controllers exist — quick-add the selected library controller</button>
                            )}
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      <RunFormModal open={runModalOpen} onClose={() => setRunModalOpen(false)} project={project} libraries={libraries} unitSystem={unitSystem} run={editingRun} />
      <BulkEditModal open={bulkOpen} onClose={() => setBulkOpen(false)} project={project} libraries={libraries} />
    </div>
  );
}
