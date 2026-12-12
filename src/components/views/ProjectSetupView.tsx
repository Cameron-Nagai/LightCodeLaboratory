import { useMemo, useState } from 'react';
import { ChevronsDownUp, ChevronsUpDown, Cpu, Plus, Settings2, Trash2, Wand2 } from 'lucide-react';
import type { ProjectPlan } from '../../engine';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import { feetToMeters, metersToFeet } from '../../engine/units';
import { useAppStore } from '../../store/useAppStore';
import type { Libraries, Project, UnitSystem } from '../../types/models';
import { BulkEditModal } from '../runs/BulkEditModal';
import { buildNewRunInput } from '../runs/runDefaults';
import { RunCard } from '../runs/RunCard';

const inputClass = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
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

export function ProjectSetupView({ project, plan, libraries, unitSystem }: ProjectSetupViewProps) {
  const updateProject = useAppStore((state) => state.updateProject);
  const addRun = useAppStore((state) => state.addRun);
  const addProjectController = useAppStore((state) => state.addProjectController);
  const updateProjectController = useAppStore((state) => state.updateProjectController);
  const deleteProjectController = useAppStore((state) => state.deleteProjectController);
  const applySuggestedControllers = useAppStore((state) => state.applySuggestedControllers);
  const selectedRunId = useAppStore((state) => state.selectedRunId);
  const setSelectedRunId = useAppStore((state) => state.setSelectedRunId);
  const reorderRuns = useAppStore((state) => state.reorderRuns);
  const setActiveTab = useAppStore((state) => state.setActiveTab);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [quickControllerId, setQuickControllerId] = useState(libraries.controllers[0]?.id ?? '');
  const [expandedRuns, setExpandedRuns] = useState<Record<string, boolean>>({});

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

  const quickAddController = (libraryId = quickControllerId || libraries.controllers[0]?.id || '') => {
    if (!libraryId) return;
    const instanceId = addProjectController(project.id, { controllerLibraryId: libraryId });
    const product = libraries.controllers.find((controller) => controller.id === libraryId);
    if (product) updateProjectController(project.id, instanceId, { label: product.name, protocol: product.protocolsSupported[0] ?? 'Art-Net' });
  };

  const suggestHelpful = project.controllers.length === 0 || plan.dataPlan.unassignedRunIds.length > 0;
  const allRunsExpanded = project.runs.length > 0 && project.runs.every((run) => expandedRuns[run.id]);
  const toggleAllRuns = () => setExpandedRuns(Object.fromEntries(project.runs.map((run) => [run.id, !allRunsExpanded] as const)));
  const addRunInline = () => {
    const newId = addRun(project.id, buildNewRunInput(project, libraries, selectedRunId));
    setExpandedRuns((current) => ({ ...current, [newId]: true }));
  };
  const unitLabel = unitSystem === 'imperial' ? 'ft' : 'm';
  const dataLineInput = (meters: number) => Math.round((unitSystem === 'imperial' ? metersToFeet(meters) : meters) * 10) / 10;
  const dataLineFromInput = (value: string) => value === '' ? undefined : unitSystem === 'imperial' ? feetToMeters(Number(value)) : Number(value);
  const updateAssumptions = (updates: Partial<Project['assumptions']>) => updateProject(project.id, { assumptions: { ...project.assumptions, ...updates } });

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
              <div className="grid gap-3 sm:grid-cols-2">
                <label htmlFor="project-data-line-warn" className="text-xs font-medium text-slate-500">Data line warning ({unitLabel})
                  <input id="project-data-line-warn" type="number" min="0" step="0.1" className={`${inputClass} mt-1`} value={dataLineInput(project.assumptions.dataLineWarningLengthMeters ?? DEFAULT_ASSUMPTIONS.dataLineWarningLengthMeters ?? 3.6576)} onChange={(event) => updateAssumptions({ dataLineWarningLengthMeters: dataLineFromInput(event.target.value) })} />
                </label>
                <label htmlFor="project-data-line-max" className="text-xs font-medium text-slate-500">Max data line ({unitLabel})
                  <input id="project-data-line-max" type="number" min="0" step="0.1" className={`${inputClass} mt-1`} value={dataLineInput(project.assumptions.dataLineMaxLengthMeters ?? DEFAULT_ASSUMPTIONS.dataLineMaxLengthMeters ?? 4.8768)} onChange={(event) => updateAssumptions({ dataLineMaxLengthMeters: dataLineFromInput(event.target.value) })} />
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
              <button type="button" className="inline-flex items-center gap-1 rounded bg-sky-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500" onClick={addRunInline}><Plus size={14} />Add Run</button>
              <button type="button" className="rounded border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800" disabled={project.runs.length === 0} onClick={() => setBulkOpen(true)}>Bulk Edit</button>
              <button type="button" className="rounded border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800" disabled={project.runs.length === 0} onClick={toggleAllRuns} title={allRunsExpanded ? 'Collapse all run cards' : 'Expand all run cards'}>
                {allRunsExpanded ? <span className="inline-flex items-center gap-1"><ChevronsDownUp size={13} />Collapse all</span> : <span className="inline-flex items-center gap-1"><ChevronsUpDown size={13} />Expand all</span>}
              </button>
            </div>
          </header>

          <div className="p-4">
            {project.runs.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700">No runs yet. Add your first LED run.</div>
            ) : (
              <div className="space-y-3">
                {project.runs.map((run, index) => (
                  <RunCard
                    key={run.id}
                    project={project}
                    run={run}
                    index={index}
                    runCount={project.runs.length}
                    libraries={libraries}
                    unitSystem={unitSystem}
                    load={loadByRun.get(run.id)}
                    patch={patchByRun.get(run.id)}
                    chain={chainByRunId.get(run.id)}
                    selected={selectedRunId === run.id}
                    expanded={Boolean(expandedRuns[run.id])}
                    dragging={dragIndex === index}
                    dropBefore={dragOverIndex === index && dragIndex !== null && dragIndex > index}
                    dropAfter={dragOverIndex === index && dragIndex !== null && dragIndex < index}
                    onToggleExpanded={() => setExpandedRuns((current) => ({ ...current, [run.id]: !current[run.id] }))}
                    onSelect={() => setSelectedRunId(run.id)}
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
                    onQuickAddController={() => quickAddController()}
                  />
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      <BulkEditModal open={bulkOpen} onClose={() => setBulkOpen(false)} project={project} libraries={libraries} />
    </div>
  );
}
