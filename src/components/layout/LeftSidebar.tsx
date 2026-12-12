import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, ChevronsUpDown, ChevronUp, Copy, Cpu, GripVertical, Link2, Pencil, Plus, Settings2, Trash2, Wand2 } from 'lucide-react';
import type { Libraries, Project, Run } from '../../types/models';
import type { ProjectPlan } from '../../engine';
import { resolveEffectiveLedProduct } from '../../engine/load';
import { formatLength } from '../../engine/units';
import { useAppStore } from '../../store/useAppStore';
import { BulkEditModal } from '../runs/BulkEditModal';
import { RunFormModal } from '../runs/RunFormModal';

const inputClass = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
const smallButtonClass = 'inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800';

interface LeftSidebarProps {
  project: Project;
  plan: ProjectPlan;
  libraries: Libraries;
  unitSystem: 'imperial' | 'metric';
}

export function LeftSidebar({ project, plan, libraries, unitSystem }: LeftSidebarProps) {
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
  const [settingsOpen, setSettingsOpen] = useState(true);
  const [controllersOpen, setControllersOpen] = useState(true);
  const [runModalOpen, setRunModalOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [editingRun, setEditingRun] = useState<Run | undefined>();
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [quickControllerId, setQuickControllerId] = useState(libraries.controllers[0]?.id ?? '');
  const [expandedRunIds, setExpandedRunIds] = useState<Record<string, boolean>>({});

  const allRunsExpanded = project.runs.length > 0 && project.runs.every((run) => expandedRunIds[run.id]);
  const toggleAllRuns = () => {
    setExpandedRunIds(
      allRunsExpanded
        ? {}
        : Object.fromEntries(project.runs.map((run) => [run.id, true])),
    );
  };
  const toggleRunExpanded = (runId: string) => {
    setExpandedRunIds((current) => ({ ...current, [runId]: !current[runId] }));
  };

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
    setControllersOpen(true);
  };

  const suggestHelpful = project.controllers.length === 0 || plan.dataPlan.unassignedRunIds.length > 0;

  return (
    <aside className="flex min-h-0 w-full flex-col border-b border-slate-200 bg-white lg:w-80 lg:border-b-0 lg:border-r dark:border-slate-800 dark:bg-slate-900 xl:w-88">
      <section className="border-b border-slate-200 dark:border-slate-800">
        <button type="button" className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold" onClick={() => setSettingsOpen((open) => !open)} aria-expanded={settingsOpen}>
          <span className="inline-flex items-center gap-2"><Settings2 size={16} />Project Settings</span>
          {settingsOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        </button>
        {settingsOpen && (
          <div className="grid gap-3 px-4 pb-4">
            <label htmlFor="project-name" className="text-xs font-medium text-slate-500">Name<input id="project-name" className={`${inputClass} mt-1`} value={project.name} onChange={(event) => updateProject(project.id, { name: event.target.value })} /></label>
            <label htmlFor="project-client" className="text-xs font-medium text-slate-500">Client<input id="project-client" className={`${inputClass} mt-1`} value={project.client} onChange={(event) => updateProject(project.id, { client: event.target.value })} /></label>
            <div className="grid grid-cols-3 gap-2">
              <label htmlFor="mains-voltage" className="text-xs font-medium text-slate-500">Mains<select id="mains-voltage" className={`${inputClass} mt-1`} value={project.mainsVoltage} onChange={(event) => updateProject(project.id, { mainsVoltage: Number(event.target.value) as 120 | 240 })}><option value="120">120V</option><option value="240">240V</option></select></label>
              <label htmlFor="breaker" className="text-xs font-medium text-slate-500">Breaker<select id="breaker" className={`${inputClass} mt-1`} value={project.breakerRatingAmps} onChange={(event) => updateProject(project.id, { breakerRatingAmps: Number(event.target.value) as 15 | 20 })}><option value="15">15A</option><option value="20">20A</option></select></label>
              <label htmlFor="currency" className="text-xs font-medium text-slate-500">Currency<select id="currency" className={`${inputClass} mt-1`} value={project.currency} onChange={(event) => updateProject(project.id, { currency: event.target.value as Project['currency'] })}><option>USD</option><option>CAD</option><option>EUR</option><option>GBP</option></select></label>
            </div>
            <label htmlFor="site-notes" className="text-xs font-medium text-slate-500">Site notes<textarea id="site-notes" className={`${inputClass} mt-1 min-h-20`} value={project.siteNotes} onChange={(event) => updateProject(project.id, { siteNotes: event.target.value })} /></label>
          </div>
        )}
      </section>

      <section className="border-b border-slate-200 dark:border-slate-800">
        <button type="button" className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold" onClick={() => setControllersOpen((open) => !open)} aria-expanded={controllersOpen}>
          <span className="inline-flex items-center gap-2"><Cpu size={16} />Controllers <span className="rounded bg-slate-200 px-1.5 text-xs dark:bg-slate-700">{project.controllers.length}</span></span>
          {controllersOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        </button>
        {controllersOpen && (
          <div className="space-y-3 px-4 pb-4">
            <div className="flex gap-1.5">
              <label className="sr-only" htmlFor="quick-controller-library">Controller library</label>
              <select id="quick-controller-library" className={`${inputClass} min-w-0 flex-1`} value={quickControllerId} onChange={(event) => setQuickControllerId(event.target.value)}>
                {libraries.controllers.map((controller) => <option key={controller.id} value={controller.id}>{controller.name}</option>)}
              </select>
              <button type="button" className="inline-flex shrink-0 items-center gap-1 rounded bg-sky-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500" onClick={() => quickAddController()}><Plus size={13} />Add</button>
            </div>
            <button type="button" className={smallButtonClass} disabled={!suggestHelpful || !plan.controllerPlan.suggestion.valid} onClick={() => applySuggestedControllers(project.id)} title={suggestHelpful ? 'Replace controllers with the cheapest suggested set' : 'All runs currently resolve to controller ports'}><Wand2 size={13} />Auto-Suggest</button>
            {project.controllers.length === 0 ? (
              <div className="rounded border border-dashed border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">No controllers yet. Add one above or use Auto-Suggest.</div>
            ) : (
              <div className="space-y-2">
                {project.controllers.map((controller) => {
                  const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
                  const ports = plan.dataPlan.portUsage.filter((port) => port.controllerId === controller.id);
                  const used = ports.reduce((sum, port) => sum + port.pixelCount, 0);
                  const max = product?.maxPixelsTotal ?? 0;
                  return (
                    <div key={controller.id} className="rounded-lg border border-slate-200 p-2 text-xs dark:border-slate-800">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <strong className="block truncate text-sm">{controller.label}</strong>
                          <span className="block truncate text-slate-500">{product?.name ?? 'Missing model'}</span>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <button type="button" className={smallButtonClass} onClick={() => setActiveTab('controllers')}>Configure</button>
                          <button type="button" aria-label={`Delete controller ${controller.label}`} className="rounded border border-red-200 p-1 text-red-500 hover:bg-red-50 dark:border-red-900 dark:hover:bg-red-950" onClick={() => {
                            if (window.confirm(`Delete controller "${controller.label}"?`)) deleteProjectController(project.id, controller.id);
                          }}><Trash2 size={12} /></button>
                        </div>
                      </div>
                      <div className="mt-1 flex justify-between gap-2 tabular-nums text-slate-500"><span>{controller.protocol}</span><span className={max > 0 && used > max ? 'font-semibold text-red-500' : ''}>{used} / {max || '—'} px</span></div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      <section className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div>
            <h2 className="inline-flex items-center gap-2 text-sm font-semibold">Runs{project.runs.length > 0 && <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">{project.runs.length}</span>}</h2>
            {project.runs.length > 1 && (
              <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                <Link2 size={12} className="text-slate-700 dark:text-slate-200" aria-hidden />
                Drag to reorder daisy-chain order
              </p>
            )}
          </div>
          <div className="flex gap-1.5">
            <button type="button" className="inline-flex items-center gap-1 rounded bg-sky-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500" onClick={openAdd}><Plus size={14} />Add Run</button>
            <button type="button" className="rounded border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800" disabled={project.runs.length === 0} onClick={() => setBulkOpen(true)}>Bulk Edit</button>
            <button type="button" className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800" disabled={project.runs.length === 0} onClick={toggleAllRuns}>
              <ChevronsUpDown size={13} />{allRunsExpanded ? 'Collapse all' : 'Expand all'}
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {project.runs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700">No runs yet. Add your first LED run.</div>
          ) : project.runs.map((run, index) => {
            const baseLed = libraries.leds.find((product) => product.id === run.ledProductId);
            const led = baseLed ? resolveEffectiveLedProduct(run, baseLed) : undefined;
            const load = loadByRun.get(run.id);
            const patch = patchByRun.get(run.id);
            const chain = chainByRunId.get(run.id);
            const selected = selectedRunId === run.id;
            const dragging = dragIndex === index;
            const dropBefore = dragOverIndex === index && dragIndex !== null && dragIndex > index;
            const dropAfter = dragOverIndex === index && dragIndex !== null && dragIndex < index;
            const expanded = Boolean(expandedRunIds[run.id]);
            const summaryLength = load && load.lengthMeters > 0 ? formatLength(load.lengthMeters, unitSystem, 1) : undefined;
            const summaryParts = [
              led?.name ?? 'Missing LED product',
              led ? led.type.replace(/_/g, ' ') : undefined,
              led ? `${led.voltage}V` : undefined,
              led && led.unitMode === 'per_meter' ? `${led.pixelsPerUnit} px/m` : undefined,
              summaryLength,
              load && load.pixels > 0 ? `${load.pixels} px` : undefined,
              load && load.watts > 0 ? `${load.watts.toFixed(1)} W` : undefined,
            ].filter(Boolean);
            return (
              <article
                key={run.id}
                draggable
                className={`mb-2 cursor-pointer rounded-lg border p-3 transition ${selected ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/30' : 'border-slate-200 hover:border-slate-400 dark:border-slate-800 dark:hover:border-slate-600'} ${dragging ? 'opacity-50' : ''} ${dropBefore ? 'border-t-2 border-t-sky-500' : ''} ${dropAfter ? 'border-b-2 border-b-sky-500' : ''}`}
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
                <div className="flex gap-2">
                  <div className="mt-1 shrink-0 cursor-grab text-slate-600 active:cursor-grabbing dark:text-slate-300" title="Drag to reorder (sets daisy-chain order)"><GripVertical size={15} /></div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            aria-expanded={expanded}
                            aria-label={expanded ? `Collapse details for ${run.name}` : `Expand details for ${run.name}`}
                            className="flex items-center gap-0.5 rounded text-left focus:outline-none focus:ring-2 focus:ring-sky-500"
                            onClick={(event) => {
                              event.stopPropagation();
                              toggleRunExpanded(run.id);
                            }}
                          >
                            {expanded ? <ChevronDown size={15} className="text-slate-700 dark:text-slate-200" /> : <ChevronRight size={15} className="text-slate-700 dark:text-slate-200" />}
                            <h3 className="truncate text-sm font-bold text-slate-950 dark:text-white">{run.name}</h3>
                          </button>
                          {run.group && <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-800 dark:bg-slate-700 dark:text-slate-100">{run.group}</span>}
                          {chain && (
                            <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${chain.chainLength > 1 ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200' : 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200'}`}>
                              {chain.chainLength > 1 ? `P${chain.port} · #${chain.chainIndex + 1}/${chain.chainLength}` : `P${chain.port}`}
                            </span>
                          )}
                        </div>
                        <p className="mt-1.5 text-xs font-medium tabular-nums text-slate-900 dark:text-slate-100" title={summaryParts.join(' · ')}>
                          {summaryParts.map((part, partIndex) => (
                            <span key={partIndex} className={partIndex === 0 ? 'font-semibold' : ''}>
                              {partIndex > 0 && <span className="mx-1.5 font-bold text-sky-700 dark:text-sky-300">·</span>}
                              {part}
                            </span>
                          ))}
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-1" onClick={(event) => event.stopPropagation()}>
                        <button type="button" aria-label={`Move ${run.name} up`} disabled={index === 0} className="rounded p-1.5 text-slate-700 hover:bg-slate-200 disabled:opacity-35 dark:text-slate-200 dark:hover:bg-slate-700" onClick={() => reorderRuns(project.id, index, index - 1)}><ChevronUp size={14} /></button>
                        <button type="button" aria-label={`Move ${run.name} down`} disabled={index === project.runs.length - 1} className="rounded p-1.5 text-slate-700 hover:bg-slate-200 disabled:opacity-35 dark:text-slate-200 dark:hover:bg-slate-700" onClick={() => reorderRuns(project.id, index, index + 1)}><ChevronDown size={14} /></button>
                      </div>
                    </div>
                    {expanded && (
                      <>
                        <div className="mt-3 flex flex-wrap gap-1.5" onClick={(event) => event.stopPropagation()}>
                          <button type="button" className={smallButtonClass} onClick={() => openEdit(run)}><Pencil size={12} />Edit</button>
                          <button type="button" className={smallButtonClass} onClick={() => duplicateRun(project.id, run.id)}><Copy size={12} />Duplicate</button>
                          <button type="button" className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950" onClick={() => {
                            if (window.confirm(`Delete run "${run.name}"?`)) deleteRun(project.id, run.id);
                          }}><Trash2 size={12} />Delete</button>
                        </div>
                        {load && led && (
                          <div className="mt-3 grid grid-cols-4 gap-1 text-center text-xs tabular-nums">
                            <div className="rounded bg-slate-100 p-1.5 dark:bg-slate-800"><div className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">pixels</div><strong className="text-slate-950 dark:text-white">{load.pixels}</strong></div>
                            <div className="rounded bg-slate-100 p-1.5 dark:bg-slate-800"><div className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">channels</div><strong className="text-slate-950 dark:text-white">{load.pixels * led.channelsPerPixel}</strong></div>
                            <div className="rounded bg-slate-100 p-1.5 dark:bg-slate-800"><div className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">watts</div><strong className="text-slate-950 dark:text-white">{load.watts.toFixed(1)}</strong></div>
                            <div className="rounded bg-slate-100 p-1.5 dark:bg-slate-800"><div className="text-[10px] font-semibold text-slate-600 dark:text-slate-300">amps</div><strong className="text-slate-950 dark:text-white">{load.amps.toFixed(1)}</strong></div>
                          </div>
                        )}
                        <div className="mt-3" onClick={(event) => event.stopPropagation()}>
                          <label htmlFor={`assignment-${run.id}`} className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">Controller & Port</label>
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
                      </>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        <footer className="border-t border-slate-200 px-4 py-3 text-xs tabular-nums dark:border-slate-800">
          <div className="grid grid-cols-4 gap-2 text-center">
            <div><div className="text-slate-500">runs</div><strong>{project.runs.length}</strong></div>
            <div><div className="text-slate-500">pixels</div><strong>{totals.pixels}</strong></div>
            <div><div className="text-slate-500">watts</div><strong>{totals.watts.toFixed(1)}</strong></div>
            <div><div className="text-slate-500">amps</div><strong>{totals.amps.toFixed(2)}</strong></div>
          </div>
        </footer>
      </section>

      <RunFormModal open={runModalOpen} onClose={() => setRunModalOpen(false)} project={project} libraries={libraries} unitSystem={unitSystem} run={editingRun} />
      <BulkEditModal open={bulkOpen} onClose={() => setBulkOpen(false)} project={project} libraries={libraries} />
    </aside>
  );
}
