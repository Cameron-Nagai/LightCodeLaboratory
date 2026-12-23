import { LibraryModelSelect } from './LibraryModelSelect';
import { useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Trash2, Zap } from 'lucide-react';
import type { ProjectPlan } from '../engine';
import { autoPsuModuleLabel, autoPsuScope } from '../engine/autoPsu';
import { useAppStore } from '../store/useAppStore';
import type { Libraries, Project } from '../types/models';
import { MainsSourceSelect } from './MainsSettings';
import { AutoPsuPreferences, PreferredPsuSelect } from './power/AutoPsuPreferences';

const inputClass = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

interface ProjectPowerSuppliesProps {
  project: Project;
  plan: ProjectPlan;
  libraries: Libraries;
}

/** Project Setup power-supply section: manual PSU instances plus automatic grouping preferences. */
export function ProjectPowerSupplies({ project, plan, libraries }: ProjectPowerSuppliesProps) {
  const addProjectPsu = useAppStore((state) => state.addProjectPsu);
  const updateProjectPsu = useAppStore((state) => state.updateProjectPsu);
  const deleteProjectPsu = useAppStore((state) => state.deleteProjectPsu);
  const bulkUpdateRuns = useAppStore((state) => state.bulkUpdateRuns);
  const [quickPsuId, setQuickPsuId] = useState(libraries.powerSupplies[0]?.id ?? '');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const scope = autoPsuScope(project);
  const autoOn = project.assumptions.autoPsuEnabled !== false;
  const converterSupplyIds = new Set(plan.powerPlan.stepDownPlans.filter(stage => stage.automatic).map(stage => stage.stepDown.psuInstanceId));
  const converterSupplies = plan.powerPlan.psuInstancePlans.filter(instance => converterSupplyIds.has(instance.psu.id));

  const voltages = [...new Set(libraries.powerSupplies.map((psu) => psu.voltage))].sort((a, b) => a - b);
  // Validate against the live library so a refresh never adds a supply with a missing product.
  const selectedId = libraries.powerSupplies.some((psu) => psu.id === quickPsuId) ? quickPsuId : libraries.powerSupplies[0]?.id ?? '';
  const quickAdd = () => {
    if (!selectedId) return;
    addProjectPsu(project.id, { psuProductId: selectedId });
  };

  const loadByRun = new Map(plan.runLoads.map((load) => [load.runId, load]));
  // Automatic-power roots: no explicit supply/distro, not chained, not disconnected.
  const autoRoots = project.runs.filter((run) => !run.powerFromRunId && !run.psuInstanceId && !run.distroInstanceId && !run.powerReceiverId && !run.powerControllerId && !run.powerStepDownId && !run.powerDisconnected);
  const excludedCount = project.runs.length - autoRoots.length;

  return (
    <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900" aria-label="Power supplies">
      <header className="flex items-center gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <Zap size={17} className="text-slate-500" />
        <h2 className="font-semibold">Power Supplies</h2>
        <span className="text-xs text-slate-500">{project.psus.length} manual</span>
      </header>
      <div className="grid gap-4 p-4">
        <section className="rounded-lg border border-dashed border-slate-300 p-3 dark:border-slate-600" aria-label="Automatic PSU sizing">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Automatic sizing</h3>
          <div className="mt-2"><AutoPsuPreferences project={project} libraries={libraries} /></div>
          {autoOn && <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Automatic groups contribute to the BOM without adding manual PSU cards.</p>}

          {autoOn && scope === 'perRun' && (
            <div className="mt-3">
              <h4 className="text-xs font-medium text-slate-500 dark:text-slate-400">Per-strip preferred models</h4>
              {autoRoots.length === 0 && <p className="mt-1 text-[11px] text-slate-500">No automatically powered strips.</p>}
              <ul className="mt-1 grid gap-1.5">
                {autoRoots.map((run) => {
                  const voltage = loadByRun.get(run.id)?.voltage;
                  return (
                    <li key={run.id} className="grid min-w-0 grid-cols-1 items-center gap-2 text-xs sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
                      <span className="min-w-0 truncate font-medium">{run.name}</span>
                      <span className="min-w-0"><PreferredPsuSelect ariaLabel={`Preferred PSU for ${run.name}`} value={run.preferredPsuId} voltage={voltage} libraries={libraries} onChange={(preferredPsuId) => bulkUpdateRuns(project.id, [run.id], { preferredPsuId })} /></span>
                    </li>
                  );
                })}
              </ul>
              {excludedCount > 0 && <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{excludedCount} strip{excludedCount === 1 ? '' : 's'} excluded — chained strips inherit their root feed; direct, distro-fed, receiver-fed, controller-fed, and disconnected strips are not automatically grouped.</p>}
            </div>
          )}

          {autoOn && (plan.powerPlan.psuGroups.length > 0 || converterSupplies.length > 0) && (
            <div className="mt-3">
              <h4 className="text-xs font-medium text-slate-500 dark:text-slate-400">Automatic supplies (planned)</h4>
              <ul className="mt-1 grid gap-1">
                {converterSupplies.map(({ psu, product, totalWatts, loadPercent, overloaded }) => (
                  <li key={psu.id} className="flex flex-wrap items-baseline gap-x-2 text-xs tabular-nums">
                    <span className="font-medium">{project.diagramLabels?.[`psu:${psu.id}`]?.trim() || psu.label}</span>
                    <span className={overloaded ? 'text-red-500' : 'text-slate-500'}>
                      {product ? `${product.modelNumber} (${product.wattage} W) · load ${totalWatts.toFixed(1)} W · ${loadPercent.toFixed(0)}%` : 'Missing model'}
                      {overloaded && ' · Over capacity'}
                    </span>
                  </li>
                ))}
                {plan.powerPlan.psuGroups.map((group) => (
                  <li key={group.groupId} className="flex flex-wrap items-baseline gap-x-2 text-xs tabular-nums">
                    <span className="font-medium">{autoPsuModuleLabel(group, libraries)}</span>
                    <span className="text-slate-500">
                      {group.powerSupply ? `${group.powerSupply.modelNumber} (${group.powerSupply.wattage} W) · load ${group.groupWatts.toFixed(1)} W · ${group.loadPercent.toFixed(0)}%` : `unresolved · load ${group.groupWatts.toFixed(1)} W`}
                    </span>
                    {group.reason && <span className="text-red-500">{group.reason}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-52 flex-1 text-xs font-medium text-slate-500">Library model
            <LibraryModelSelect kind="psu" aria-label="PSU library model" className={`${inputClass} mt-1`} value={selectedId} onPick={picked => setQuickPsuId(picked)}>
              {voltages.map((voltage) => (
                <optgroup key={voltage} label={`${voltage}V`}>
                  {libraries.powerSupplies.filter((psu) => psu.voltage === voltage).map((psu) => (
                    <option key={psu.id} value={psu.id}>{psu.modelNumber} · {psu.voltage}V · {psu.wattage}W</option>
                  ))}
                </optgroup>
              ))}
            </LibraryModelSelect>
          </label>
          <button type="button" className="inline-flex items-center gap-1 rounded bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50" disabled={!selectedId} onClick={quickAdd}>
            <Plus size={13} />Add PSU
          </button>
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">Assign strips, boards, and controllers to a supply from the strip editor or by dragging in the Wiring Diagram.</p>

        {project.psus.map((psu) => {
          const instancePlan = plan.powerPlan.psuInstancePlans.find((candidate) => candidate.psu.id === psu.id);
          const product = libraries.powerSupplies.find((candidate) => candidate.id === psu.psuProductId);
          const isOpen = expanded[psu.id] ?? false;
          return (
            <article key={psu.id} className="rounded-lg border border-slate-200 dark:border-slate-700" data-testid={`psu-card-${psu.id}`}>
              <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left" aria-expanded={isOpen} onClick={() => setExpanded((current) => ({ ...current, [psu.id]: !isOpen }))}>
                {isOpen ? <ChevronDown size={14} className="shrink-0 text-slate-400" /> : <ChevronRight size={14} className="shrink-0 text-slate-400" />}
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{psu.label}</span>
                <span className="shrink-0 text-xs text-slate-500">{product?.modelNumber ?? 'Missing model'}{instancePlan ? ` · ${instancePlan.totalWatts.toFixed(1)} W` : ''}</span>
              </button>
              {isOpen && (
                <div className="grid gap-2 border-t border-slate-200 p-3 dark:border-slate-700">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="text-xs font-medium text-slate-500">Label
                      <input aria-label={`Label for ${psu.label}`} className={`${inputClass} mt-1`} value={psu.label} onChange={(event) => updateProjectPsu(project.id, psu.id, { label: event.target.value })} />
                    </label>
                    <label className="text-xs font-medium text-slate-500">Model
                      <LibraryModelSelect kind="psu" aria-label={`Model for ${psu.label}`} className={`${inputClass} mt-1`} value={psu.psuProductId} onPick={picked => updateProjectPsu(project.id, psu.id, { psuProductId: picked })}>
                        {!product && <option value={psu.psuProductId}>Missing product</option>}
                        {libraries.powerSupplies.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.modelNumber} · {candidate.voltage}V · {candidate.wattage}W</option>)}
                      </LibraryModelSelect>
                    </label>
                  </div>
                  <label className="text-xs font-medium text-slate-500">AC mains
                    <MainsSourceSelect project={project} mains={plan.powerPlan.mains} supplyKey={`instance:${psu.id}`} />
                  </label>
                  <label className="text-xs font-medium text-slate-500">Notes
                    <input aria-label={`Notes for ${psu.label}`} className={`${inputClass} mt-1`} value={psu.notes ?? ''} onChange={(event) => updateProjectPsu(project.id, psu.id, { notes: event.target.value || undefined })} />
                  </label>
                  {instancePlan && (
                    <p className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {instancePlan.totalWatts.toFixed(1)} W · {instancePlan.loadPercent.toFixed(0)}% load · {instancePlan.directRunIds.length} direct strips · {instancePlan.fedDistroIds.length} boards · {instancePlan.poweredControllerIds.length} controllers
                      {instancePlan.overloaded && <strong className="text-red-500"> — overloaded</strong>}
                    </p>
                  )}
                  <div>
                    <button type="button" className="inline-flex items-center gap-1 rounded border border-red-300 px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950" onClick={() => {
                      if (window.confirm(autoOn
                        ? `Delete power supply "${psu.label}"? Assigned strips, boards, and controllers fall back to automatic grouping.`
                        : `Delete power supply "${psu.label}"? Automatic PSUs are off — assigned strips, boards, and controllers will need manual reassignment.`)) deleteProjectPsu(project.id, psu.id);
                    }}><Trash2 size={12} />Delete PSU</button>
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
