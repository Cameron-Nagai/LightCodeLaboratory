import { LibraryModelSelect } from '../LibraryModelSelect';
import type { ProjectPlan } from '../../engine';
import { autoControllerEnabled, autoControllerScope } from '../../engine/autoController';
import { compatibleReceivers, isChainSender, localOutputCount } from '../../engine/receivers';
import { useWorkspaceStore } from '../../store/useAppStore';
import type { Libraries, Project, Run } from '../../types/models';
import { validUpstreamId } from '../../engine/runChains';
import { ControllerOptions } from './ControllerOptions';
import { AutoControllerPortModeSelect } from './AutoControllerPortModeSelect';

const inputClass = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

/** Roots eligible for automatic controller assignment: not manually wired, not chained, not disconnected. */
export function eligibleAutoRoot(project: Project, run: Run): boolean {
  return !run.controllerInstanceId && !run.dataDisconnected && !validUpstreamId(project.runs, run, 'dataFromRunId');
}

interface AutoControllerPreferencesProps {
  project: Project;
  libraries: Libraries;
  plan?: ProjectPlan;
}

/**
 * Automatic controller assignment preferences: master on/off, scope (unconstrained automatic,
 * project-wide preferred model, per-run preferred models). Switching scope or toggling off never
 * erases manual assignments or saved preferences.
 */
export function AutoControllerPreferences({ project, libraries, plan }: AutoControllerPreferencesProps) {
  const store = useWorkspaceStore();
  const scope = autoControllerScope(project);
  const enabled = autoControllerEnabled(project);
  const update = (patch: Partial<Project['assumptions']>) => store.getState().updateProject(project.id, {
    assumptions: { ...project.assumptions, ...patch },
  });
  const pressed = (active: boolean) => `rounded border px-2.5 py-1 text-xs font-medium ${active
    ? 'border-sky-500 bg-sky-50 text-sky-700 dark:border-sky-600 dark:bg-sky-950/50 dark:text-sky-300'
    : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'}`;
  const enableButton = (value: boolean, label: string) => (
    <button type="button" aria-pressed={enabled === value} className={pressed(enabled === value)} onClick={() => update({ autoControllerEnabled: value })}>{label}</button>
  );
  const scopeButton = (value: 'auto' | 'global' | 'perRun', label: string) => (
    <button type="button" aria-pressed={scope === value} className={pressed(scope === value)} onClick={() => update({ autoControllerScope: value })}>{label}</button>
  );

  const globalId = project.assumptions.preferredControllerId;
  const globalProduct = globalId ? libraries.controllers.find((controller) => controller.id === globalId) : undefined;
  const missingGlobal = Boolean(globalId && !globalProduct);

  // Preferred models not represented by any project controller instance: offer a one-click add.
  const eligibleRoots = project.runs.filter((run) => eligibleAutoRoot(project, run));
  const activePreferredIds = new Set<string>();
  if (globalId) activePreferredIds.add(globalId);
  if (scope === 'perRun') for (const run of eligibleRoots) if (run.preferredControllerId) activePreferredIds.add(run.preferredControllerId);
  const preferredProducts = [...activePreferredIds]
    .map((id) => libraries.controllers.find((controller) => controller.id === id))
    .filter((product): product is NonNullable<typeof product> => Boolean(product));
  const senders = preferredProducts.filter(product => product.longRange);
  const missingInstances = preferredProducts
    .filter((product) => !project.controllers.some((instance) => instance.controllerLibraryId === product.id));

  // Expanded-mode creation option: only meaningful when an active preferred model supports it.
  const expandablePreferred = preferredProducts.filter(product => product.supportsExpandedMode);
  const showExpandedOption = expandablePreferred.length > 0;

  const unassignedCount = plan ? plan.dataPlan.assignments.filter((assignment) => !assignment.assigned && assignment.reason !== 'Data cable disconnected').length : 0;
  const unassignedReasons = plan ? [...new Set(plan.dataPlan.assignments.filter((assignment) => !assignment.assigned && assignment.reason && assignment.reason !== 'Data cable disconnected' && assignment.reason !== 'Missing LED product or load calculation').map((assignment) => assignment.reason!))] : [];

  return (
    <div data-testid="auto-controller-preferences">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Automatic controller assignment</span>
        {enableButton(true, 'On')}
        {enableButton(false, 'Off')}
      </div>
      {!enabled && (
        <p className="mt-2 rounded bg-amber-50 px-2 py-1.5 text-xs font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">Automatic controller assignment is off. Choose a controller and port for each strip manually. Your automatic settings are saved.</p>
      )}
      {enabled && <>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Controller model choice</span>
          {scopeButton('auto', 'Automatic')}
          {scopeButton('global', 'Project-wide')}
          {scopeButton('perRun', 'Per LED strip')}
        </div>
        <div className="mt-2 max-w-xs">
          <AutoControllerPortModeSelect project={project} onChange={(mode) => update({ autoControllerPortMode: mode })} />
        </div>
        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Separate-output mode leaves strips unassigned if no unused compatible output fits. Manual ports and explicit data chains are kept.</p>
        <div className="mt-2 max-w-md">
          <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">Preferred controller
            <LibraryModelSelect kind="controller" aria-label="Preferred controller" className={inputClass} value={globalId ?? ''} onPick={picked => update({ preferredControllerId: picked || undefined })}>
              <option value="">Any compatible controller</option>
              {missingGlobal && <option value={globalId}>Missing product — choose replacement</option>}
              <ControllerOptions controllers={libraries.controllers} />
            </LibraryModelSelect>
          </label>
          {missingGlobal && <p className="mt-1 rounded bg-red-50 px-2 py-1 text-[11px] font-medium text-red-600 dark:bg-red-950/40 dark:text-red-300">The preferred controller is missing from the library. Choose another model to assign these strips.</p>}
          {globalProduct && (
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400"><strong>{globalProduct.name}</strong> instances are added automatically as capacity is needed — no manual adding required.</p>
          )}
          {showExpandedOption && (
            <label className="mt-2 flex items-start gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
              <input type="checkbox" className="mt-0.5" checked={project.assumptions.autoControllerExpandedMode ?? false} onChange={(event) => update({ autoControllerExpandedMode: event.target.checked || undefined })} />
              <span>Auto-add in expanded mode
                <span className="block text-[11px] font-normal text-slate-500 dark:text-slate-400">
                  New {expandablePreferred.map((product) => product.name).join('/')} instances are created in expanded mode — double the data outputs at half the per-port pixel capacity. Existing instances are never changed.
                </span>
              </span>
            </label>
          )}
          {senders.map(sender => {
            const options = compatibleReceivers(sender, { expandedMode: project.assumptions.autoControllerExpandedMode }, libraries);
            const saved = project.assumptions.preferredReceiverBySender?.[sender.id];
            const unavailable = saved && !options.some(receiver => receiver.id === saved);
            const label = senders.length === 1 ? 'Preferred receiver' : `Preferred receiver for ${sender.name}`;
            const fallback = localOutputCount(sender) ? 'Local outputs only' : options[0]?.name ?? 'No compatible receiver';
            return <div key={sender.id} className="mt-2">
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">{label}
                <select aria-label={label} className={inputClass} value={saved ?? ''} onChange={event => {
                  const preferences = { ...project.assumptions.preferredReceiverBySender };
                  if (event.target.value) preferences[sender.id] = event.target.value;
                  else delete preferences[sender.id];
                  update({ preferredReceiverBySender: Object.keys(preferences).length ? preferences : undefined });
                }}>
                  <option value="">Automatic ({fallback})</option>
                  {unavailable && <option value={saved} disabled>Unavailable in this mode</option>}
                  {options.map(receiver => <option key={receiver.id} value={receiver.id}>{receiver.name}</option>)}
                </select>
              </label>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {isChainSender(sender) || localOutputCount(sender)
                  ? 'Applies to the first receiver on new senders.'
                  : 'Adds receivers to free RJ45 jacks in order before adding another sender.'} Existing receivers stay as wired.
              </p>
              {unavailable && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">Saved receiver unavailable. Using Automatic: {fallback}.</p>}
            </div>;
          })}
        </div>
        {scope === 'auto' && (
          <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">Automatic uses the first compatible controller in the project with free capacity. Exact manual ports are always reserved first.{globalProduct ? ' New instances of the preferred model are created when capacity runs out — switch to project-wide to restrict assignment to that model only.' : ' New instances are never guessed in this mode — set a preferred controller above to have them added automatically, or switch to per-strip mode to customize individual strips.'}</p>
        )}
        {scope === 'global' && (
          <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">Automatically assigned strips use the preferred model only — there is no silent fallback to other models. Per-strip overrides are kept but inactive while project-wide.</p>
        )}
        {scope === 'perRun' && (
          <div className="mt-2 space-y-2">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">Each eligible strip can prefer a controller model. This is a model preference, not a wiring assignment — the engine still picks the instance and port, adding instances automatically as capacity is needed. Strips without their own preference fall back to the project-wide preferred controller above. Strips with manual wiring, chained children, and disconnected strips are not listed.</p>
            {eligibleRoots.length === 0 && <p className="text-[11px] text-slate-500 dark:text-slate-400">No automatically assigned strips.</p>}
            {eligibleRoots.map((run) => {
              const patch = plan?.dataPlan.patchTable.find((entry) => entry.runId === run.id);
              return (
                <div key={run.id} className="flex flex-wrap items-center gap-2">
                  <span title={run.name} className="w-36 truncate text-xs font-medium text-slate-600 dark:text-slate-300">{run.name}</span>
                  <LibraryModelSelect kind="controller" aria-label={`Preferred controller for ${run.name}`} className={`${inputClass} mt-0 w-64 max-w-full min-w-0`} value={run.preferredControllerId ?? ''} onPick={picked => store.getState().updateRun(project.id, run.id, { preferredControllerId: picked || undefined })}>
                    <option value="">Any compatible controller</option>
                    {run.preferredControllerId && !libraries.controllers.some((controller) => controller.id === run.preferredControllerId) && <option value={run.preferredControllerId}>Missing product</option>}
                    <ControllerOptions controllers={libraries.controllers} />
                  </LibraryModelSelect>
                  {patch && <span className="text-[11px] text-slate-500 dark:text-slate-400">→ {patch.controllerLabel} P{patch.port}{patch.receiverLabel ? ` · ${patch.receiverLabel} D${patch.receiverOutput}` : ''}</span>}
                </div>
              );
            })}
          </div>
        )}
        {missingInstances.length > 0 && (
          <div className="mt-2 space-y-1">
            {missingInstances.map((product) => (
              <div key={product.id} className="flex flex-wrap items-center gap-2 rounded bg-slate-50 px-2 py-1.5 text-xs text-slate-600 dark:bg-slate-900 dark:text-slate-300">
                <span>No <strong>{product.name}</strong> controller in this project yet — one is added automatically when a strip needs it. Add it now to configure network settings in advance.</span>
                <button type="button" className="rounded bg-sky-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-sky-500" onClick={() => {
                  store.getState().addProjectController(project.id, {
                    controllerLibraryId: product.id, label: product.name, protocol: product.protocolsSupported[0] ?? 'Art-Net',
                    ...(product.longRange && product.supportsExpandedMode && project.assumptions.autoControllerExpandedMode ? { expandedMode: true } : {}),
                  });
                }}>+ Add {product.name}</button>
              </div>
            ))}
          </div>
        )}
        {unassignedCount > 0 && (
          <p className="mt-2 rounded bg-red-50 px-2 py-1.5 text-xs font-medium text-red-700 dark:bg-red-950/40 dark:text-red-300">
            {unassignedCount} strip{unassignedCount === 1 ? '' : 's'} unassigned. {unassignedReasons[0] ?? 'Add controller capacity or adjust preferences.'}
          </p>
        )}
      </>}
    </div>
  );
}

interface RunControllerPreferenceProps {
  id?: string;
  project: Project;
  libraries: Libraries;
  run: Run;
  chained?: boolean;
  onChange?: (controllerProductId: string | undefined) => void;
}

/**
 * Per-run controller model preference shown in run editors. Only editable in per-run scope
 * for eligible automatically assigned roots; global scope shows the inherited model.
 * Never shown as a wiring control — manual instance/port controls remain separate.
 */
export function RunControllerPreference({ id, project, libraries, run, chained, onChange }: RunControllerPreferenceProps) {
  const scope = autoControllerScope(project);
  const productFor = (pid?: string) => pid ? libraries.controllers.find((controller) => controller.id === pid) : undefined;
  if (chained || validUpstreamId(project.runs, run, 'dataFromRunId')) {
    return (
      <p id={id} className="mt-1 rounded bg-slate-50 px-2 py-1.5 text-xs text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        Chained strips follow their root&apos;s controller assignment.
      </p>
    );
  }
  if (run.controllerInstanceId) {
    const manual = run.controllerPort === undefined;
    return (
      <p id={id} className="mt-1 rounded bg-slate-50 px-2 py-1.5 text-xs text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        {manual ? 'Manually assigned to a controller (no port chosen) — the model preference is inactive.' : 'Manually wired to an exact port — the model preference is inactive.'}
      </p>
    );
  }
  if (run.dataDisconnected) {
    return (
      <p id={id} className="mt-1 rounded bg-slate-50 px-2 py-1.5 text-xs text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        Data disconnected — not assigned to any controller.
      </p>
    );
  }
  if (!autoControllerEnabled(project)) {
    return (
      <p id={id} className="mt-1 rounded bg-slate-50 px-2 py-1.5 text-xs text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        Automatic controller assignment is off — choose a controller and port manually{run.preferredControllerId ? ' (your saved preference is kept)' : ''}.
      </p>
    );
  }
  if (scope === 'global') {
    const inherited = project.assumptions.preferredControllerId
      ? (productFor(project.assumptions.preferredControllerId)?.name ?? 'missing controller model')
      : 'any compatible controller';
    return (
      <p id={id} className="mt-1 rounded bg-slate-50 px-2 py-1.5 text-xs text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        Project-wide scope: prefers <strong>{inherited}</strong>. Switch to per-strip mode to use per-strip preferences{run.preferredControllerId ? ' (your saved preference is kept)' : ''}.
      </p>
    );
  }
  if (scope === 'auto') {
    return (
      <p id={id} className="mt-1 rounded bg-slate-50 px-2 py-1.5 text-xs text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        Automatic scope: first compatible controller with free capacity. A project-wide preferred controller can be set in Project Setup → Controllers — new instances of it are added automatically{run.preferredControllerId ? ' (your saved per-strip preference is kept)' : ''}.
      </p>
    );
  }
  return (
    <LibraryModelSelect kind="controller" id={id} aria-label={`Preferred controller for ${run.name}`} className={inputClass} value={run.preferredControllerId ?? ''} onPick={picked => onChange?.(picked || undefined)}>
      <option value="">Any compatible controller</option>
      {run.preferredControllerId && !productFor(run.preferredControllerId) && <option value={run.preferredControllerId}>Missing product</option>}
      <ControllerOptions controllers={libraries.controllers} />
    </LibraryModelSelect>
  );
}
