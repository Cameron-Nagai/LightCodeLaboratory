import { ControllerModelSelect } from '../LibraryModelSelect';
import { UsageQuestion } from '../../analytics/UsageQuestion';
import { decoderLoads, newLightingModule } from '../../engine/lighting';
import { ModuleDialog } from '../diagram/BulkModuleEdit';
import { editorGraph } from '../diagram/editorGraph';
import { PwmStripCard } from '../runs/PwmStripCard';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ControllerPowerSourceSelect } from '../controllers/ControllerPowerSourceSelect';
import { ReceiverSettings } from '../controllers/ReceiverSettings';
import { FalconF16v4Settings } from '../controllers/FalconF16v4Settings';
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Cpu, Plus, RotateCcw, Settings2, Trash2 } from 'lucide-react';
import { countPowerSupplies, type ProjectPlan } from '../../engine';
import { sections, SetupPanel } from './SetupPanel';
import { usePhoneLayout } from '../layout/usePhoneLayout';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import { feetToMeters, metersToFeet } from '../../engine/units';
import { useAppStore } from '../../store/useAppStore';
import type { ArtNetIndexing, Libraries, Project, ProtocolType, UnitSystem } from '../../types/models';
import { BulkEditModal } from '../runs/BulkEditModal';
import { buildNewRunInput } from '../runs/runDefaults';
import { InjectionSettings } from '../runs/InjectionSettings';
import { selectRun, type RunSelection } from '../runs/runSelection';
import { RunCard } from '../runs/RunCard';
import { AutoControllerPreferences } from '../controllers/AutoControllerPreferences';
import { confirmAndConvertControllerToReceiver, conversionHosts, defaultSenderForReceiver, isReceiverPick, longRangeSenders, receiverPickId, senderBoardCapacityFull, senderSupportsReceiver } from '../controllers/receiverPick';
import { MainsSettings } from '../MainsSettings';
import { ProjectPowerSupplies } from '../ProjectPowerSupplies';
import { DistroSection } from '../power/DistroSection';
import { AutoStepDownSection } from '../power/AutoDistroSettings';
import { MODIFIED_EPSILON, THRESHOLD_FIELDS, thresholdDisplayValue, warningThresholdDefaults, type WarningThresholdKey } from '../layout/thresholdFields';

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
  const phone = usePhoneLayout();
  const [section, setSection] = useState('strips');
  const navigation = useRef<HTMLElement>(null);
  const updateProject = useAppStore((state) => state.updateProject);
  const recordUsage = useAppStore(state => state.recordUsage);
  const addRun = useAppStore((state) => state.addRun);
  const duplicateRun = useAppStore((state) => state.duplicateRun);
  const addProjectController = useAppStore((state) => state.addProjectController);
  const updateProjectController = useAppStore((state) => state.updateProjectController);
  const addReceiver = useAppStore((state) => state.addReceiver);
  const convertControllerToReceiver = useAppStore((state) => state.convertControllerToReceiver);
  const deleteProjectController = useAppStore((state) => state.deleteProjectController);
  const selectedRunId = useAppStore((state) => state.selectedRunId);
  const setSelectedRunId = useAppStore((state) => state.setSelectedRunId);
  const reorderRuns = useAppStore((state) => state.reorderRuns);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [pwmBulkOpen, setPwmBulkOpen] = useState(false);
  const [runSelection, setRunSelection] = useState<RunSelection>({ ids: new Set() });
  useEffect(() => {
    setSection('strips');
    setRunSelection({ ids: new Set() });
    setBulkOpen(false);
    setPwmBulkOpen(false);
  }, [project.id]);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [quickControllerId, setQuickControllerId] = useState(libraries.controllers[0]?.id ?? '');
  const [quickReceiverSenderId, setQuickReceiverSenderId] = useState('');
  const [expandedRuns, setExpandedRuns] = useState<Record<string, boolean>>({});
  const [expandedControllers, setExpandedControllers] = useState<Record<string, boolean>>({});
  const [thresholdsOpen, setThresholdsOpen] = useState(!phone);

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
  const totals = useMemo(() => {
    const loads = [...plan.runLoads, ...decoderLoads(plan.powerPlan.lightingModules)];
    return {
      pixels: plan.runLoads.reduce((sum, load) => sum + load.pixels, 0),
      watts: loads.reduce((sum, load) => sum + load.watts, 0),
      amps: loads.reduce((sum, load) => sum + load.amps, 0),
    };
  }, [plan.runLoads, plan.powerPlan.lightingModules]);

  const quickAddController = (libraryId = quickControllerId || libraries.controllers[0]?.id || '') => {
    // Run-editor quick-add always needs a controller; a receiver pick falls back to the first controller.
    if (!libraryId || isReceiverPick(libraryId)) libraryId = libraries.controllers[0]?.id || '';
    if (!libraryId) return;
    const product = libraries.controllers.find((controller) => controller.id === libraryId);
    addProjectController(project.id, {
      controllerLibraryId: libraryId,
      ...(product ? { label: product.name, protocol: product.protocolsSupported[0] ?? 'Art-Net' } : {}),
    });
  };

  // Receiver boards can be picked in the same dropdown; they are added to a long-range sender.
  const quickReceiverPicked = isReceiverPick(quickControllerId);
  const quickReceiverProductId = quickReceiverPicked ? receiverPickId(quickControllerId) : undefined;
  const quickSenders = quickReceiverPicked ? longRangeSenders(project, libraries) : [];
  const quickChosenSender = quickReceiverProductId
    ? quickSenders.find((sender) => sender.instance.id === quickReceiverSenderId) ?? defaultSenderForReceiver(quickSenders, quickReceiverProductId, libraries)
    : undefined;
  const quickSenderFull = quickChosenSender ? senderBoardCapacityFull(quickChosenSender, libraries) : false;

  const addFromLibraryPicker = () => {
    if (quickReceiverPicked && quickReceiverProductId) {
      if (!quickChosenSender || quickSenderFull) return;
      addReceiver(project.id, quickChosenSender.instance.id, { receiverProductId: quickReceiverProductId });
      return;
    }
    quickAddController(quickControllerId);
  };

  const diagram = useMemo(() => ({ project, plan, libraries, unitSystem }), [project, plan, libraries, unitSystem]);
  const pwm = useMemo(() => {
    if (!diagram.project.lightingModules?.some(m => m.kind === 'pwmLed')) return;
    const graph = editorGraph(diagram, { connectionsOnly: true });
    const nodes = graph.nodes.filter(n => n.data.kind === 'pwmLed');
    const leads = new Map(graph.edges.filter(e => e.data.kind === 'pwm').map(e => [e.target, e]));
    const usedOutputs = new Set(Array.from(leads.values(), e => JSON.stringify([e.source, e.data.output])));
    return { graph, nodes, leads, usedOutputs };
  }, [diagram]);
  const orderedRunIds = useMemo(() => [...project.runs.map(run => run.id), ...(pwm?.nodes.map(n => n.data.key) ?? [])], [project.runs, pwm]);
  const stripCount = orderedRunIds.length;
  const selectedIds = useMemo(() => new Set([...runSelection.ids].filter((id) => orderedRunIds.includes(id))), [runSelection, orderedRunIds]);
  const selectedRuns = project.runs.filter(run => selectedIds.has(run.id));
  const pwmTargets = pwm?.nodes.filter(n => !selectedIds.size || selectedIds.has(n.data.key)) ?? [];
  const showRunBulk = !pwm || (selectedIds.size ? selectedRuns.length > 0 : project.runs.length > 0);
  const handleRunSelect = (runId: string, shiftKey: boolean, mode: 'replace' | 'toggle') => {
    setRunSelection((current) => selectRun(orderedRunIds, current, runId, shiftKey ? 'range' : mode, mode));
    if (project.runs.some(run => run.id === runId)) setSelectedRunId(runId);
  };
  const selectAllRuns = () => setRunSelection({ ids: new Set(orderedRunIds) });
  const clearRunSelection = () => setRunSelection({ ids: new Set() });

  const allRunsExpanded = stripCount > 0 && orderedRunIds.every(id => expandedRuns[id]);
  const toggleAllRuns = () => setExpandedRuns(Object.fromEntries(orderedRunIds.map(id => [id, !allRunsExpanded])));
  const expandStrip = (id: string) => {
    setExpandedRuns(current => ({ ...current, [id]: true }));
    requestAnimationFrame(() => document.getElementById(`pwm-settings-${id}`)?.scrollIntoView({ block: 'nearest' }));
  };
  const addPwm = () => {
    const modules = project.lightingModules ?? [];
    const strip = newLightingModule('pwmLed', modules);
    updateProject(project.id, { lightingModules: [...modules, strip] });
    recordUsage('strip_added');
    expandStrip(strip.id);
    revealNewStrip(stripCount);
  };
  function revealNewStrip(index: number) {
    if (!phone) return;
    requestAnimationFrame(() => {
      navigation.current?.parentElement?.querySelectorAll('.strip-list .setup-panel > div > article')[index]?.scrollIntoView({ block: 'start' });
    });
  }
  const addRunInline = () => {
    const newId = addRun(project.id, buildNewRunInput(project, libraries, selectedRunId));
    setExpandedRuns((current) => ({ ...current, [newId]: true }));
    revealNewStrip(project.runs.length);
  };
  const unitLabel = unitSystem === 'imperial' ? 'ft' : 'm';
  const dataLineInput = (meters: number) => Math.round((unitSystem === 'imperial' ? metersToFeet(meters) : meters) * 10) / 10;
  const dataLineFromInput = (value: string) => value === '' ? undefined : unitSystem === 'imperial' ? feetToMeters(Number(value)) : Number(value);
  const updateAssumptions = (updates: Partial<Project['assumptions']>) => updateProject(project.id, { assumptions: { ...project.assumptions, ...updates } });
  const isThresholdModified = (key: WarningThresholdKey) => Math.abs(project.assumptions[key] - DEFAULT_ASSUMPTIONS[key]) > MODIFIED_EPSILON;
  const anyThresholdModified = THRESHOLD_FIELDS.some((field) => isThresholdModified(field.key));
  const resetWarningThresholds = () => {
    if (window.confirm('Reset warning & threshold settings to their defaults? Injection mode, data-line lengths, Art-Net indexing, and PSU preferences are kept.')) {
      updateAssumptions(warningThresholdDefaults(DEFAULT_ASSUMPTIONS));
    }
  };
  const resetAllCalculationSettings = () => {
    if (window.confirm('Reset ALL calculation settings to defaults? This also resets injection mode, injection intervals, data-line lengths, Art-Net indexing, and PSU preferences.')) {
      updateProject(project.id, { assumptions: { ...DEFAULT_ASSUMPTIONS } });
    }
  };

  const counts = {
    mains: plan.powerPlan.mains.circuits.length,
    controllers: project.controllers.length,
    psus: countPowerSupplies(plan.powerPlan),
    distros: plan.powerPlan.distroPlans.length,
    converters: plan.powerPlan.stepDownPlans.length,
  };
  const hardware = section !== 'settings' && section !== 'strips';
  const switchSection = (next: string) => {
    setSection(next);
    const host = navigation.current?.closest('.setup-workspace');
    if (host) host.scrollTop = 0;
  };
  return (
    <div className="project-setup flex flex-col gap-5 p-4 text-slate-900 xl:h-full dark:text-slate-100">
      <section className="grid shrink-0 grid-cols-2 gap-3 md:grid-cols-4" aria-label="Project setup summary">
        <SummaryCard label="Strips" value={stripCount} />
        <SummaryCard label="Total pixels" value={totals.pixels} />
        <SummaryCard label="Total watts" value={`${totals.watts.toFixed(1)} W`} />
        <SummaryCard label="Total amps" value={`${totals.amps.toFixed(2)} A`} />
      </section>

      <UsageQuestion key={project.id} project={project} />
      {phone && <nav ref={navigation} aria-label="Project setup sections" className="phone-setup-nav">
        <button type="button" aria-pressed={section === 'strips'} onClick={() => switchSection('strips')}>Strips</button>
        <button type="button" aria-pressed={section === 'settings'} onClick={() => switchSection('settings')}>Settings</button>
        <label data-active={hardware}>
          {hardware ? sections.find(item => item.id === section)?.label : 'Hardware'} <ChevronDown size={15} />
          <select aria-label="Hardware section" value={hardware ? section : ''} onChange={event => switchSection(event.target.value)}>
            <option value="" disabled>Hardware</option>
            {sections.map(item => item.id !== 'settings' &&
              <option key={item.id} value={item.id}>{item.name} ({counts[item.id]})</option>)}
          </select>
        </label>
      </nav>}
      <div className="grid grid-cols-1 items-start gap-5 xl:min-h-0 xl:flex-1 xl:grid-cols-12 xl:grid-rows-1">
        <SetupPanel key={project.id} counts={counts} phoneSection={phone ? section : undefined}>
          <section id="setup-settings" className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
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
              <div className="grid gap-3">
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
              <InjectionSettings settings={project.assumptions} unitSystem={unitSystem} change={updateAssumptions} />
              <label htmlFor="site-notes" className="text-xs font-medium text-slate-500">Site notes
                <textarea id="site-notes" className={`${inputClass} mt-1 min-h-24`} value={project.siteNotes} onChange={(event) => updateProject(project.id, { siteNotes: event.target.value })} />
              </label>

              <div className="rounded-md border border-slate-200 dark:border-slate-800">
                <button type="button" aria-expanded={thresholdsOpen} className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-xs font-semibold text-slate-700 dark:text-slate-200" onClick={() => setThresholdsOpen((open) => !open)}>
                  <span className="inline-flex items-center gap-1.5">
                    Calculation &amp; Warning Thresholds
                    {anyThresholdModified && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" title="One or more thresholds differ from defaults" role="img" aria-label="Some thresholds modified from defaults" />}
                  </span>
                  {thresholdsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
                {thresholdsOpen && (
                  <div className="border-t border-slate-200 px-2.5 pb-2.5 pt-2 dark:border-slate-800">
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {THRESHOLD_FIELDS.map((field) => {
                        const stored = project.assumptions[field.key];
                        const modified = isThresholdModified(field.key);
                        const defaultDisplay = thresholdDisplayValue(DEFAULT_ASSUMPTIONS[field.key], field.percent);
                        return (
                          <label key={field.key} htmlFor={field.inputId} className="text-xs font-medium leading-snug text-slate-600 dark:text-slate-300">
                            <span className="flex items-center gap-1">
                              <span className="min-w-0">{field.label}</span>
                              {modified && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" title={`Modified from default (${defaultDisplay})`} role="img" aria-label={`${field.label} modified from default`} />}
                            </span>
                            <input
                              id={field.inputId}
                              type="number"
                              step={field.step}
                              className={`${inputClass} mt-0.5 px-1.5 py-1 text-xs`}
                              value={thresholdDisplayValue(stored, field.percent)}
                              onChange={(event) => {
                                const value = event.target.valueAsNumber;
                                if (Number.isNaN(value)) return;
                                updateAssumptions({ [field.key]: field.percent ? value / 100 : value } as Partial<Project['assumptions']>);
                              }}
                            />
                          </label>
                        );
                      })}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <button type="button" className={smallButtonClass} onClick={resetWarningThresholds}><RotateCcw size={12} />Reset warnings to defaults</button>
                      <button type="button" className={smallButtonClass} onClick={resetAllCalculationSettings}><RotateCcw size={12} />Reset all calculation settings</button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>

          <div id="setup-mains"><MainsSettings project={project} mains={plan.powerPlan.mains} /></div>
          <section id="setup-controllers" className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Cpu size={17} className="text-slate-500" />
                <h2 className="font-semibold">Controllers</h2>
                <span className="rounded bg-slate-200 px-1.5 py-0.5 text-xs tabular-nums dark:bg-slate-700">{project.controllers.length}</span>
              </div>
            </header>
            <div className="space-y-3 p-4">
              <AutoControllerPreferences project={project} libraries={libraries} plan={plan} />
              <div className="flex flex-wrap items-center gap-2">
                <ControllerModelSelect id="quick-controller-library" aria-label="Controller or receiver library" className="flex-[1_1_12rem]"
                  controllers={libraries.controllers} receivers={libraries.receivers} value={quickControllerId} onPick={setQuickControllerId} />
                {quickReceiverPicked && quickSenders.length > 1 && (
                  <select aria-label="Sender for new receiver" className={`${inputClass} w-36`} value={quickChosenSender?.instance.id ?? ''} onChange={(event) => setQuickReceiverSenderId(event.target.value)}>
                    {quickSenders.map((sender) => (
                      <option key={sender.instance.id} value={sender.instance.id} disabled={senderBoardCapacityFull(sender, libraries)}>
                        {sender.instance.label}{senderSupportsReceiver(sender.product, quickReceiverProductId ?? '') ? '' : ' (wrong mode)'}{senderBoardCapacityFull(sender, libraries) ? ' (full)' : ''}
                      </option>
                    ))}
                  </select>
                )}
                <button type="button" disabled={quickReceiverPicked && (!quickChosenSender || quickSenderFull)} title={quickSenderFull ? `${quickChosenSender?.instance.label} already has the maximum number of receiver boards` : undefined} className="inline-flex shrink-0 items-center gap-1 rounded bg-sky-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-50" onClick={addFromLibraryPicker}><Plus size={13} />{quickReceiverPicked ? 'Add Receiver' : 'Add'}</button>
              </div>
              {quickReceiverPicked && quickSenders.length === 0 && (
                <p className="mt-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">Receiver boards require a long-range sender — add a PixLite T8-S, T16X-S, or Mk2 controller first.</p>
              )}
              {quickReceiverPicked && quickSenders.length === 1 && quickChosenSender && (
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Receiver will be added to {quickChosenSender.instance.label}{quickSenderFull ? ' (full — free a board slot first)' : ''}.</p>
              )}
              {project.controllers.length === 0 ? (
                <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">No controllers yet. Add one above.</div>
              ) : (
                <div className="space-y-2">
                  {project.controllers.map((controller) => {
                    const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
                    const ports = plan.dataPlan.portUsage.filter((port) => port.controllerId === controller.id);
                    const used = ports.reduce((sum, port) => sum + port.pixelCount, 0);
                    const max = product?.maxPixelsTotal ?? 0;
                    const expanded = Boolean(expandedControllers[controller.id]);
                    return (
                      <article key={controller.id} className="rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-800">
                        <div className="flex items-start justify-between gap-3">
                          <button type="button" aria-expanded={expanded} aria-label={expanded ? `Collapse settings for ${controller.label}` : `Expand settings for ${controller.label}`} className="flex min-w-0 items-center gap-1.5 rounded text-left focus:outline-none focus:ring-2 focus:ring-sky-500" onClick={() => setExpandedControllers((current) => ({ ...current, [controller.id]: !expanded }))}>
                            {expanded ? <ChevronDown size={15} className="shrink-0" /> : <ChevronRight size={15} className="shrink-0" />}
                            <span className="min-w-0">
                              <strong className="block truncate text-sm">{controller.label}</strong>
                              <span className="mt-0.5 block truncate text-slate-500">{product?.name ?? 'Missing model'}</span>
                            </span>
                          </button>
                          <button type="button" aria-label={`Delete controller ${controller.label}`} className="shrink-0 rounded border border-red-200 p-1.5 text-red-500 hover:bg-red-50 dark:border-red-900 dark:hover:bg-red-950" onClick={() => {
                            if (window.confirm(`Delete controller "${controller.label}"?`)) deleteProjectController(project.id, controller.id);
                          }}><Trash2 size={12} /></button>
                        </div>
                        <div className="mt-2 flex justify-between gap-2 tabular-nums text-slate-500"><span>{controller.protocol}</span><span className={max > 0 && used > max ? 'font-semibold text-red-500' : ''}>{used} / {max || '—'} px</span></div>
                        {expanded && (
                          <div className="mt-3 grid gap-2.5 border-t border-slate-200 pt-3 dark:border-slate-800">
                            {product?.supportsExpandedMode && (
                              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                                <input type="checkbox" checked={controller.expandedMode ?? false} onChange={(event) => updateProjectController(project.id, controller.id, { expandedMode: event.target.checked || undefined })} />
                                Expanded mode ({product.ports * 2} data outputs)
                                <span className="text-[10px] font-normal text-slate-500">Half the pixels per output; data-only; physical power outputs do not increase.</span>
                              </label>
                            )}
                            <label className="text-xs font-medium text-slate-500">Label<input className={`${inputClass} mt-1`} value={controller.label} onChange={(event) => updateProjectController(project.id, controller.id, { label: event.target.value })} /></label>
                            <label className="text-xs font-medium text-slate-500">Library model
                              <ControllerModelSelect aria-label={`Model for ${controller.label}`} className="mt-1" controllers={libraries.controllers}
                                receivers={libraries.receivers} receiversDisabled={!conversionHosts(project, libraries, controller.id).length}
                                value={controller.controllerLibraryId} onPick={picked => {
                                if (isReceiverPick(picked)) {
                                  confirmAndConvertControllerToReceiver({ project, libraries, controller, receiverProductId: receiverPickId(picked), convertControllerToReceiver });
                                  return;
                                }
                                const next = libraries.controllers.find((candidate) => candidate.id === picked);
                                updateProjectController(project.id, controller.id, {
                                  controllerLibraryId: picked,
                                  expandedMode: next?.supportsExpandedMode ? controller.expandedMode : undefined,
                                });
                              }} />
                            </label>
                            <div className="grid grid-cols-2 gap-2">
                              <label className="text-xs font-medium text-slate-500">Protocol
                                <select className={`${inputClass} mt-1`} value={controller.protocol} onChange={(event) => updateProjectController(project.id, controller.id, { protocol: event.target.value as ProtocolType })}>{(product?.protocolsSupported ?? []).map((protocol) => <option key={protocol}>{protocol}</option>)}</select>
                              </label>
                              <label className="text-xs font-medium text-slate-500">Start universe<input type="number" min="0" className={`${inputClass} mt-1`} value={controller.startUniverse} onChange={(event) => updateProjectController(project.id, controller.id, { startUniverse: Math.max(0, Math.round(Number(event.target.value))) })} /></label>
                            </div>
                            <label className="text-xs font-medium text-slate-500">IP address<input className={`${inputClass} mt-1 font-mono`} value={controller.ipAddress} onChange={(event) => updateProjectController(project.id, controller.id, { ipAddress: event.target.value })} /></label>
                            <label className="text-xs font-medium text-slate-500">Art-Net indexing
                              <select className={`${inputClass} mt-1`} value={controller.artNetIndexingOverride ?? 'inherit'} onChange={(event) => updateProjectController(project.id, controller.id, { artNetIndexingOverride: event.target.value === 'inherit' ? undefined : event.target.value as ArtNetIndexing })}>
                                <option value="inherit">Inherit project default</option><option value="zero_based">0-based</option><option value="one_based">1-based</option>
                              </select>
                            </label>
                            <label className="text-xs font-medium text-slate-500">Powered by
                              <ControllerPowerSourceSelect project={project} controller={controller} libraries={libraries} mains={plan.powerPlan.mains} className={`${inputClass} mt-1`} />
                            </label>
                            <FalconF16v4Settings project={project} libraries={libraries} controller={controller} />
                            <ReceiverSettings project={project} libraries={libraries} controller={controller} receiverPlans={plan.powerPlan.receiverPlans} />
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
          <div id="setup-psus"><ProjectPowerSupplies project={project} plan={plan} libraries={libraries} /></div>
          <div id="setup-distros"><DistroSection project={project} powerPlan={plan.powerPlan} libraries={libraries} unitSystem={unitSystem} compact /></div>
          <div id="setup-converters"><AutoStepDownSection project={project} powerPlan={plan.powerPlan} /></div>
        </SetupPanel>

        <section hidden={phone && section !== 'strips'} className="strip-list min-w-0 rounded-lg border border-slate-200 bg-white xl:col-span-7 xl:flex xl:max-h-full xl:flex-col dark:border-slate-800 dark:bg-slate-900">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 xl:shrink-0 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-semibold">Strips</h2>
                <span className="rounded bg-slate-200 px-1.5 py-0.5 text-xs tabular-nums dark:bg-slate-700">{stripCount}</span>
              </div>
              {project.runs.length > 1 && !phone && <p className="mt-0.5 text-xs text-slate-500">Drag to reorder daisy-chain order</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(selectedIds.size < stripCount || !stripCount) && (
                <button type="button" className="rounded border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800" disabled={!stripCount} onClick={selectAllRuns}>Select all</button>
              )}
              {selectedIds.size > 0 && (
                <button type="button" className="rounded border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800" onClick={clearRunSelection}>Clear selection</button>
              )}
              {selectedIds.size > 0 && <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">{selectedIds.size} selected</span>}
              <button type="button" className="inline-flex items-center gap-1 rounded bg-sky-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-sky-500" onClick={addRunInline}><Plus size={14} />Add Strip</button>
              <button type="button" className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800" onClick={addPwm}><Plus size={14} />Add PWM LED</button>
              {showRunBulk && <button type="button" className="rounded border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800" disabled={!project.runs.length} onClick={() => setBulkOpen(true)}>Bulk Edit{pwmTargets.length > 1 ? ' Strips' : ''}{selectedRuns.length ? ` (${selectedRuns.length})` : ''}</button>}
              {pwmTargets.length > 1 && <button type="button" className="rounded border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800" onClick={() => setPwmBulkOpen(true)}>Bulk Edit PWM ({pwmTargets.length})</button>}
              <button type="button" className="rounded border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800" disabled={!stripCount} onClick={toggleAllRuns} title={allRunsExpanded ? 'Collapse all strip cards' : 'Expand all strip cards'}>
                {allRunsExpanded ? <span className="inline-flex items-center gap-1"><ChevronsDownUp size={13} />Collapse all</span> : <span className="inline-flex items-center gap-1"><ChevronsUpDown size={13} />Expand all</span>}
              </button>
            </div>
          </header>

          <SetupPanel key={`strips-${project.id}`} phoneSection={phone ? section : undefined}>
            {stripCount === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700">No strips yet. Add your first LED strip.</div>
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
                    selected={selectedIds.has(run.id)}
                    expanded={Boolean(expandedRuns[run.id])}
                    dragging={dragIndex === index}
                    dropBefore={dragOverIndex === index && dragIndex !== null && dragIndex > index}
                    dropAfter={dragOverIndex === index && dragIndex !== null && dragIndex < index}
                    onToggleExpanded={() => setExpandedRuns((current) => ({ ...current, [run.id]: !current[run.id] }))}
                    onDuplicate={() => {
                      const copyId = duplicateRun(project.id, run.id);
                      if (copyId) setExpandedRuns((current) => ({ ...current, [copyId]: Boolean(current[run.id]) }));
                    }}
                    onSelect={(shiftKey, mode) => handleRunSelect(run.id, shiftKey, mode)}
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
                {pwm?.nodes.map(node => (
                  <PwmStripCard key={node.id} diagram={diagram} graph={pwm.graph} node={node} lead={pwm.leads.get(node.id)} usedOutputs={pwm.usedOutputs}
                    selected={selectedIds.has(node.data.key)} expanded={Boolean(expandedRuns[node.data.key])}
                    onAdded={expandStrip}
                    onToggleExpanded={() => setExpandedRuns(current => ({ ...current, [node.data.key]: !current[node.data.key] }))}
                    onSelect={(shiftKey, mode) => handleRunSelect(node.data.key, shiftKey, mode)} />
                ))}
              </div>
            )}
          </SetupPanel>
        </section>
      </div>

      {bulkOpen && <BulkEditModal key={project.id} open onClose={() => setBulkOpen(false)} project={project} libraries={libraries} unitSystem={unitSystem} initialSelectedRunIds={selectedRuns.map(run => run.id)} />}
      {pwmBulkOpen && pwmTargets.length > 1 && <ModuleDialog {...diagram} selection={pwmTargets} close={() => setPwmBulkOpen(false)} />}
    </div>
  );
}
