import { PlanTable } from '../layout/PlanTable';
import { LibraryModelSelect } from '../LibraryModelSelect';
import { useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import type { ProjectPlan } from '../../engine';
import { resolveEffectiveLedProduct } from '../../engine/load';
import { controllerMaxPixelsPerPort, controllerPortCount } from '../../engine/dataPlan';
import { controllerOutputs } from '../../engine/receivers';
import { ReceiverSettings } from '../controllers/ReceiverSettings';
import { FalconF16v4Settings } from '../controllers/FalconF16v4Settings';
import type { ArtNetIndexing, Libraries, Project, ProtocolType } from '../../types/models';
import { useAppStore } from '../../store/useAppStore';
import { ControllerPowerSourceSelect } from '../controllers/ControllerPowerSourceSelect';
import { ControllerOptions } from '../controllers/ControllerOptions';
import { AutoControllerPreferences } from '../controllers/AutoControllerPreferences';
import { confirmAndConvertControllerToReceiver, conversionHosts, defaultSenderForReceiver, isReceiverPick, longRangeSenders, receiverPickId, senderBoardCapacityFull, senderSupportsReceiver } from '../controllers/receiverPick';

const inputClass = 'rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

interface ControllerPlanViewProps {
  project: Project;
  plan: ProjectPlan;
  libraries: Libraries;
}

export function ControllerPlanView({ project, plan, libraries }: ControllerPlanViewProps) {
  const addProjectController = useAppStore((state) => state.addProjectController);
  const updateProjectController = useAppStore((state) => state.updateProjectController);
  const deleteProjectController = useAppStore((state) => state.deleteProjectController);
  const updateRun = useAppStore((state) => state.updateRun);
  const bulkUpdateRuns = useAppStore((state) => state.bulkUpdateRuns);
  const addReceiver = useAppStore((state) => state.addReceiver);
  const convertControllerToReceiver = useAppStore((state) => state.convertControllerToReceiver);
  const [selectedLibraryId, setSelectedLibraryId] = useState(libraries.controllers[0]?.id ?? '');
  const [receiverSenderId, setReceiverSenderId] = useState('');
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const toggleController = (id: string) => setCollapsedIds((current) => ({ ...current, [id]: !current[id] }));

  // Receiver boards can be picked in the same dropdown; they are added to a long-range sender.
  const receiverPicked = isReceiverPick(selectedLibraryId);
  const receiverProductId = receiverPicked ? receiverPickId(selectedLibraryId) : undefined;
  const senders = receiverPicked ? longRangeSenders(project, libraries) : [];
  const chosenSender = receiverProductId
    ? senders.find((sender) => sender.instance.id === receiverSenderId) ?? defaultSenderForReceiver(senders, receiverProductId, libraries)
    : undefined;
  const senderFull = chosenSender ? senderBoardCapacityFull(chosenSender) : false;

  const addController = () => {
    if (!selectedLibraryId) return;
    if (receiverPicked && receiverProductId) {
      if (!chosenSender || senderFull) return;
      addReceiver(project.id, chosenSender.instance.id, { receiverProductId });
      return;
    }
    const product = libraries.controllers.find((controller) => controller.id === selectedLibraryId);
    addProjectController(project.id, {
      controllerLibraryId: selectedLibraryId,
      ...(product ? { label: product.name, protocol: product.protocolsSupported[0] ?? 'Art-Net' } : {}),
    });
  };

  return (
    <div className="space-y-5 p-4 text-slate-900 dark:text-slate-100">
      <section className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <label className="text-xs font-medium text-slate-500">Library controller or receiver
          <LibraryModelSelect kind="controller" aria-label="Library controller or receiver" className={`${inputClass} mt-1 block w-72`} value={selectedLibraryId} onPick={picked => setSelectedLibraryId(picked)}>
            <ControllerOptions controllers={libraries.controllers} receivers={libraries.receivers} showPrice />
          </LibraryModelSelect>
        </label>
        {receiverPicked && senders.length === 0 && (
          <p className="max-w-xs pb-2 text-xs font-medium text-amber-700 dark:text-amber-300">Receiver boards require a long-range sender — add a PixLite T8-S, T16X-S, or Mk2 controller first.</p>
        )}
        {receiverPicked && senders.length === 1 && chosenSender && (
          <span className="pb-2 text-xs text-slate-500 dark:text-slate-400">→ {chosenSender.instance.label}{senderFull ? ' (full)' : ''}</span>
        )}
        {receiverPicked && senders.length > 1 && (
          <label className="text-xs font-medium text-slate-500">Sender
            <select aria-label="Sender for new receiver" className={`${inputClass} mt-1 block w-52`} value={chosenSender?.instance.id ?? ''} onChange={(event) => setReceiverSenderId(event.target.value)}>
              {senders.map((sender) => (
                <option key={sender.instance.id} value={sender.instance.id} disabled={senderBoardCapacityFull(sender, libraries)}>
                  {sender.instance.label}{senderSupportsReceiver(sender.product, receiverProductId ?? '') ? '' : ' (wrong mode)'}{senderBoardCapacityFull(sender, libraries) ? ' (full)' : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="button" disabled={receiverPicked && (!chosenSender || senderFull)} title={senderFull ? `${chosenSender?.instance.label} already has the maximum number of receiver boards` : undefined} className="inline-flex items-center gap-2 rounded-md bg-sky-600 px-3 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50" onClick={addController}><Plus size={15} />{receiverPicked ? 'Add Receiver' : 'Add Controller'}</button>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <AutoControllerPreferences project={project} libraries={libraries} plan={plan} />
      </section>

      {plan.controllerPlan.receiverPlans.length > 0 && (
        <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="font-semibold">Long-Range Receivers</h2>
          <p className="text-sm text-slate-500">Long-range transmitters need receivers near the fixtures (up to 300 m away). Costs count the receiver boards actually attached to each sender — including idle boards — and are included in the BOM.</p>
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {plan.controllerPlan.receiverPlans.map((receiverPlan) => {
              const instance = project.controllers.find((candidate) => candidate.id === receiverPlan.controllerId);
              return (
                <div key={receiverPlan.controllerId} className="rounded bg-slate-100 p-3 text-sm dark:bg-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <strong>{instance?.label ?? receiverPlan.controllerId}</strong>
                    <span className="text-xs tabular-nums text-slate-500">{receiverPlan.receiversUsed}/{receiverPlan.maxReceivers} receiver boards</span>
                  </div>
                  {!receiverPlan.valid ? (
                    <div className="mt-1 text-xs text-red-600 dark:text-red-400">{receiverPlan.reason}</div>
                  ) : receiverPlan.selections.length === 0 ? (
                    <div className="mt-1 text-xs text-slate-500">No receiver boards attached yet.</div>
                  ) : (
                    <ul className="mt-1 space-y-0.5 text-xs text-slate-600 dark:text-slate-300">
                      {receiverPlan.selections.map((selection) => (
                        <li key={selection.receiver.id} className="flex justify-between gap-2">
                          <span>{selection.quantity}× {selection.receiver.name}</span>
                          <span className="tabular-nums">${selection.cost.toFixed(2)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {receiverPlan.valid && receiverPlan.totalCost > 0 && <div className="mt-1 text-xs font-medium tabular-nums">Receiver cost ${receiverPlan.totalCost.toFixed(2)}</div>}
                </div>
              );
            })}
          </div>
          {plan.controllerPlan.receiverCost > 0 && (
            <div className="mt-3 rounded bg-emerald-100 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"><strong>Total receivers ${plan.controllerPlan.receiverCost.toFixed(2)}</strong><div className="text-xs">Add to controller hardware cost when comparing long-range vs direct-connect.</div></div>
          )}
        </section>
      )}

      <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">Assign Strips to Controllers</h2>
            <p className="text-sm text-slate-500">Choose a controller and optional port. Port Auto uses the first suitable port on the selected controller.</p>
          </div>
          <button type="button" className="rounded-md border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800" disabled={project.runs.length === 0} onClick={() => bulkUpdateRuns(project.id, project.runs.map((run) => run.id), { controllerInstanceId: undefined, controllerPort: undefined })}>Reset All to Auto</button>
        </div>
        <div className="overflow-x-auto">
          <PlanTable className="w-full min-w-[860px] text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500 dark:border-slate-800">
              <tr><th className="py-2 pr-3">Strip & LED spec</th><th className="py-2 pr-3">Controller</th><th className="py-2 pr-3">Port</th><th className="py-2">Resolved Assignment</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {project.runs.map((run) => {
                const baseLed = libraries.leds.find((candidate) => candidate.id === run.ledProductId);
                const led = baseLed ? resolveEffectiveLedProduct(run, baseLed) : undefined;
                const load = plan.runLoads.find((candidate) => candidate.runId === run.id);
                const patch = plan.dataPlan.patchTable.find((candidate) => candidate.runId === run.id);
                const selectedController = project.controllers.find((candidate) => candidate.id === run.controllerInstanceId);
                const chainChild = Boolean(run.dataFromRunId);
                const mode = chainChild ? 'Chained' : run.controllerInstanceId && run.controllerPort ? 'Manual' : run.controllerInstanceId ? 'Manual instance — auto port' : 'Auto';
                const assignmentIssue = plan.dataPlan.assignments.find((candidate) => candidate.runId === run.id && !candidate.assigned);
                const autoOff = project.assumptions.autoControllerEnabled === false;
                return (
                  <tr key={run.id}>
                    <td className="py-2 pr-3">
                      <strong>{run.name}</strong>
                      <div className="text-xs text-slate-500 tabular-nums">{led?.voltage ?? '?'}V · {load?.pixels ?? 0}px · {led?.type.replace('_', ' ') ?? 'missing LED'}</div>
                    </td>
                    <td className="py-2 pr-3">
                      <select aria-label={`Controller for ${run.name}`} className={`${inputClass} w-52`} disabled={chainChild} value={chainChild ? 'chain' : run.dataDisconnected ? 'off' : run.controllerInstanceId ?? 'auto'} onChange={(event) => {
                        const controllerId = event.target.value;
                        updateRun(project.id, run.id, controllerId === 'auto' ? { controllerInstanceId: undefined, controllerPort: undefined } : { controllerInstanceId: controllerId, controllerPort: undefined });
                      }}>
                        {run.dataDisconnected && <option disabled value="off">Disconnected</option>}
                        {chainChild && <option disabled value="chain">Follows chain root</option>}
                        <option value="auto">{autoOff ? 'Unassigned (manual only)' : 'Auto-assign'}</option>
                        {project.controllers.map((controller) => <option key={controller.id} value={controller.id}>{controller.label}</option>)}
                      </select>
                    </td>
                    <td className="py-2 pr-3">
                      <select aria-label={`Port for ${run.name}`} className={`${inputClass} w-32`} disabled={!run.controllerInstanceId || chainChild} value={run.controllerPort?.toString() ?? 'auto'} onChange={(event) => updateRun(project.id, run.id, { controllerPort: event.target.value === 'auto' ? undefined : Number(event.target.value) })}>
                        <option value="auto">{autoOff ? 'Choose port' : 'Auto'}</option>
                        {(selectedController ? controllerOutputs(selectedController, libraries) : []).map((output) => <option key={output.port} value={output.port}>{output.receiver ? `Port ${output.port} · ${output.label}` : `Port ${output.port}`}</option>)}
                      </select>
                    </td>
                    <td className="py-2">
                      {patch ? (
                        <span className="inline-flex rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{mode}: {patch.controllerLabel} P{patch.port}</span>
                      ) : (
                        <span className="inline-flex rounded-full bg-red-100 px-2.5 py-1 text-xs font-medium text-red-700 dark:bg-red-950 dark:text-red-300" title={assignmentIssue?.reason}>Unassigned{assignmentIssue?.reason ? ` — ${assignmentIssue.reason}` : ' — add a controller'}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {project.runs.length === 0 && <tr><td colSpan={4} className="py-6 text-center text-slate-500">No strips to assign.</td></tr>}
            </tbody>
          </PlanTable>
        </div>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        {project.controllers.map((instance) => {
          const product = libraries.controllers.find((controller) => controller.id === instance.controllerLibraryId);
          const ports = plan.dataPlan.portUsage.filter((port) => port.controllerId === instance.id);
          const usedPixels = ports.reduce((sum, port) => sum + port.pixelCount, 0);
          const maxPixels = product?.maxPixelsTotal ?? 0;
          const totalPercent = maxPixels > 0 ? Math.min(100, (usedPixels / maxPixels) * 100) : 0;
          const overloaded = maxPixels > 0 && usedPixels > maxPixels;
          const universes = ports.reduce((sum, port) => sum + port.universesUsed, 0);
          const expanded = !collapsedIds[instance.id];
          const expandedOutputs = product?.supportsExpandedMode && instance.expandedMode;
          return (
            <article key={instance.id} className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between gap-3">
                <button type="button" aria-expanded={expanded} aria-label={expanded ? `Collapse ${instance.label}` : `Expand ${instance.label}`} className="flex min-w-0 flex-1 items-center gap-2 rounded text-left focus:outline-none focus:ring-2 focus:ring-sky-500" onClick={() => toggleController(instance.id)}>
                  {expanded ? <ChevronDown size={16} className="shrink-0" /> : <ChevronRight size={16} className="shrink-0" />}
                  <span className="truncate text-sm font-semibold">{instance.label}</span>
                  <span className="hidden truncate text-xs text-slate-500 sm:inline">{product?.name ?? 'Missing model'}</span>
                  <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">{instance.protocol}</span>
                  {expandedOutputs && <span className="shrink-0 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800 dark:bg-sky-950 dark:text-sky-200">EXPANDED · {controllerPortCount(product, instance)} OUT</span>}
                  <span className={`ml-auto shrink-0 text-xs tabular-nums ${overloaded ? 'font-semibold text-red-500' : 'text-slate-500'}`}>{usedPixels} / {maxPixels || '—'} px</span>
                </button>
                <button type="button" aria-label={`Delete ${instance.label}`} className="shrink-0 rounded p-2 text-red-500 hover:bg-red-50 dark:hover:bg-red-950" onClick={() => {
                  if (window.confirm(`Delete controller "${instance.label}"?`)) deleteProjectController(project.id, instance.id);
                }}><Trash2 size={17} /></button>
              </div>

              {expanded && (
              <>
              <div className="mt-3 flex items-start justify-between gap-3">
                <div className="grid flex-1 gap-3 sm:grid-cols-2">
                  <label className="text-xs font-medium text-slate-500">Label<input className={`${inputClass} mt-1 w-full`} value={instance.label} onChange={(event) => updateProjectController(project.id, instance.id, { label: event.target.value })} /></label>
                  <label className="text-xs font-medium text-slate-500">Library model<LibraryModelSelect kind="controller" className={`${inputClass} mt-1 w-full`} value={instance.controllerLibraryId} onPick={picked => {
                    if (isReceiverPick(picked)) {
                      confirmAndConvertControllerToReceiver({ project, libraries, controller: instance, receiverProductId: receiverPickId(picked), convertControllerToReceiver });
                      return;
                    }
                    updateProjectController(project.id, instance.id, { controllerLibraryId: picked });
                  }}><ControllerOptions controllers={libraries.controllers} receivers={libraries.receivers} receiversUnavailableNote={conversionHosts(project, libraries, instance.id).length === 0 ? 'needs a free long-range sender' : undefined} /></LibraryModelSelect></label>
                  <label className="text-xs font-medium text-slate-500">Protocol<select className={`${inputClass} mt-1 w-full`} value={instance.protocol} onChange={(event) => updateProjectController(project.id, instance.id, { protocol: event.target.value as ProtocolType })}>{(product?.protocolsSupported ?? []).map((protocol) => <option key={protocol}>{protocol}</option>)}</select></label>
                  <label className="text-xs font-medium text-slate-500">IP address<input className={`${inputClass} mt-1 w-full font-mono`} value={instance.ipAddress} onChange={(event) => updateProjectController(project.id, instance.id, { ipAddress: event.target.value })} /></label>
                  <label className="text-xs font-medium text-slate-500">Start universe<input type="number" min="0" className={`${inputClass} mt-1 w-full`} value={instance.startUniverse} onChange={(event) => updateProjectController(project.id, instance.id, { startUniverse: Math.max(0, Math.round(Number(event.target.value))) })} /></label>
                  <label className="text-xs font-medium text-slate-500">Art-Net indexing<select className={`${inputClass} mt-1 w-full`} value={instance.artNetIndexingOverride ?? 'inherit'} onChange={(event) => updateProjectController(project.id, instance.id, { artNetIndexingOverride: event.target.value === 'inherit' ? undefined : event.target.value as ArtNetIndexing })}><option value="inherit">Inherit project default</option><option value="zero_based">0-based</option><option value="one_based">1-based</option></select></label>
                  <label className="text-xs font-medium text-slate-500">Powered by
                    <ControllerPowerSourceSelect project={project} controller={instance} libraries={libraries} mains={plan.powerPlan.mains} className={`${inputClass} mt-1 w-full`} />
                  </label>
                  {product?.supportsExpandedMode && (
                    <label className="flex items-center gap-2 self-end pb-1.5 text-xs font-medium text-slate-500">
                      <input type="checkbox" checked={instance.expandedMode ?? false} onChange={(event) => updateProjectController(project.id, instance.id, { expandedMode: event.target.checked || undefined })} />
                      Expanded mode ({product.ports * 2} data outputs)
                      <span className="max-w-56 text-[10px] font-normal text-slate-400">Half the pixels per output; data-only; physical power outputs do not increase.</span>
                    </label>
                  )}
                </div>
              </div>

              <FalconF16v4Settings project={project} libraries={libraries} controller={instance} />
              <ReceiverSettings project={project} libraries={libraries} controller={instance} receiverPlans={plan.powerPlan.receiverPlans} />

              <div className="mt-4">
                <div className="flex justify-between text-xs tabular-nums"><span>Total pixel usage</span><strong className={overloaded ? 'text-red-500' : ''}>{usedPixels} / {maxPixels || '—'} px · {universes} universes</strong></div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"><div className={`h-full ${overloaded ? 'bg-red-500' : 'bg-sky-500'}`} style={{ width: `${totalPercent}%` }} /></div>
              </div>

              <div className="mt-4 space-y-3">
                {controllerOutputs(instance, libraries).map((output) => {
                  const portNumber = output.port;
                  const usage = ports.find((port) => port.port === portNumber);
                  const pixels = usage?.pixelCount ?? 0;
                  const maxPerPort = output.maxPixelsPerPort || controllerMaxPixelsPerPort(product, instance) || 1;
                  const percent = Math.min(100, (pixels / maxPerPort) * 100);
                  const names = usage?.runIds.map((runId) => project.runs.find((run) => run.id === runId)?.name ?? runId).join(', ') || 'No assigned strips';
                  return (
                    <div key={portNumber} className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><strong>Port {output.hardwareAddress?.pixelPort ?? portNumber}</strong>{output.receiver && <span className="min-w-0 truncate text-[10px] text-slate-500" title={output.label}>{output.label}</span>}<span className={`rounded-full px-2 py-0.5 text-xs tabular-nums ${usage?.lowFpsWarning ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'}`}>{usage ? `${usage.maxFps.toFixed(1)} FPS` : 'idle'}</span></div>
                      <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"><div className={`h-full ${usage?.overloaded ? 'bg-red-500' : 'bg-sky-500'}`} style={{ width: `${percent}%` }} /></div>
                      <div className="mt-1 flex justify-between gap-2 text-xs tabular-nums text-slate-500"><span className={usage?.overloaded ? 'font-semibold text-red-500' : ''}>{pixels} / {maxPerPort} px</span><span className="min-w-0 truncate text-right">{names}</span></div>
                    </div>
                  );
                })}
              </div>
              </>
              )}
            </article>
          );
        })}
        {project.controllers.length === 0 && <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-slate-500 dark:border-slate-700">No controller instances yet. Add one from the library above.</div>}
      </section>
    </div>
  );
}
