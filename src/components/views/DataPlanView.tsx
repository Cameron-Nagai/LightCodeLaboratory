import { PlanTable } from '../layout/PlanTable';
import { PlanExports } from '../PlanExports';
import { AlertTriangle, Wand2 } from 'lucide-react';
import type { ProjectPlan } from '../../engine';
import type { Libraries, Project, ProtocolType, UnitSystem } from '../../types/models';
import { useAppStore } from '../../store/useAppStore';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import { calculateDecoderDmxPlan } from '../../engine/lighting';
import { validUpstreamId } from '../../engine/runChains';
import { feetToMeters, metersToFeet } from '../../engine/units';
import { AutoControllerPortModeSelect } from '../controllers/AutoControllerPortModeSelect';

const inputClass = 'rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

interface DataPlanViewProps {
  project: Project;
  plan: ProjectPlan;
  libraries: Libraries;
  unitSystem?: UnitSystem;
}

function SummaryCard({ label, value, danger = false }: { label: string; value: string | number; danger?: boolean }) {
  return (
    <div className={`rounded-lg border p-3 tabular-nums ${danger ? 'border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200' : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'}`}>
      <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</div>
      <div className="mt-1 text-xl font-semibold">{value}</div>
    </div>
  );
}

export function DataPlanView({ project, plan, libraries, unitSystem = 'imperial' }: DataPlanViewProps) {
  const updateProject = useAppStore((state) => state.updateProject);
  const updateProjectController = useAppStore((state) => state.updateProjectController);
  const selectedRunId = useAppStore((state) => state.selectedRunId);
  const setSelectedRunId = useAppStore((state) => state.setSelectedRunId);

  const totalPixels = plan.runLoads.reduce((sum, load) => sum + load.pixels, 0);
  const decoderDmxPlan = calculateDecoderDmxPlan(
    project.lightingModules,
    project.assumptions.defaultStartUniverse,
    project.assumptions.artNetUniverseIndexing,
  );
  const decoderChannels = decoderDmxPlan.reduce((sum, patch) => sum + patch.channels, 0);
  const totalChannels = plan.dataPlan.portUsage.reduce((sum, port) => sum + port.channels, 0) + decoderChannels;
  const splitWarnings = plan.validationIssues.filter(issue => issue.code === 'split-data-output');
  const universesUsed = plan.dataPlan.portUsage.reduce((sum, port) => sum + port.universesUsed, 0);
  const activePorts = plan.dataPlan.portUsage.length;
  const unassigned = plan.dataPlan.unassignedRunIds;
  const controllerLabels = new Map(project.controllers.map((controller) => [controller.id, controller.label]));
  const updateDecoder = (decoderId: string, patch: { dmxChannels?: 3 | 4; dmxUniverse?: number; dmxStartChannel?: number }) => {
    const lightingModules = (project.lightingModules ?? []).map((module) =>
      module.id === decoderId && module.kind === 'decoder' ? { ...module, ...patch } : module,
    );
    updateProject(project.id, { lightingModules });
  };

  return (
    <div className="space-y-5 p-4 text-slate-900 dark:text-slate-100">
      <PlanExports title="Data Plan" project={project} plan={plan} />
      <DataPlanSettings project={project} unitSystem={unitSystem} showPortActions />
      <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="font-semibold">Protocol Settings</h2>
        {project.controllers.length === 0 ? <p className="mt-3 text-sm text-slate-500">Add a controller in the Controllers tab</p> : (
          <div className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
            {project.controllers.map((controller) => {
              const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
              const isSacn = controller.protocol === 'sACN' || controller.protocol === 'E1.31';
              return (
                <div key={controller.id} className="flex flex-wrap items-end gap-4 py-3">
                  <div className="mr-auto self-center"><strong className="text-sm">{controller.label}</strong><div className="text-xs text-slate-500">{product?.name ?? 'Missing library model'}</div></div>
                  <label className="text-xs font-medium text-slate-500">Protocol
                    <select className={`${inputClass} mt-1 block`} value={controller.protocol} onChange={(event) => updateProjectController(project.id, controller.id, { protocol: event.target.value as ProtocolType })}>
                      {(product?.protocolsSupported ?? []).map((protocol) => <option key={protocol} value={protocol}>{protocol}</option>)}
                    </select>
                  </label>
                  <label className="text-xs font-medium text-slate-500">Start universe
                    <input type="number" min="0" step="1" className={`${inputClass} mt-1 block w-28`} value={controller.startUniverse} onChange={(event) => updateProjectController(project.id, controller.id, { startUniverse: Math.max(0, Math.round(Number(event.target.value))) })} />
                  </label>
                  {isSacn && <>
                    <div>
                      <span className="mb-1 block text-xs font-medium text-slate-500">Transport</span>
                      <div className="flex overflow-hidden rounded-md border border-slate-300 dark:border-slate-700" role="group" aria-label={`Transport for ${controller.label}`}>
                        {[true, false].map((multicast) => <button key={String(multicast)} type="button" aria-pressed={(controller.multicast !== false) === multicast} className={`px-3 py-1.5 text-sm ${(controller.multicast !== false) === multicast ? 'bg-sky-600 text-white' : 'bg-white dark:bg-slate-950'}`} onClick={() => updateProjectController(project.id, controller.id, { multicast })}>{multicast ? 'Multicast' : 'Unicast'}</button>)}
                      </div>
                    </div>
                    <label className="text-xs font-medium text-slate-500">sACN Priority
                      <input type="number" min="0" max="200" placeholder="100" className={`${inputClass} mt-1 block w-28`} value={controller.sacnPriority ?? 100} onChange={(event) => updateProjectController(project.id, controller.id, { sacnPriority: event.target.value === '' ? undefined : Math.min(200, Math.max(0, Number(event.target.value))) })} />
                    </label>
                  </>}
                  {controller.protocol === 'Art-Net' && <p className="w-full text-xs text-slate-500">Addressing follows the Art-Net indexing setting above (0-based or 1-based)</p>}
                  {controller.protocol === 'DDP' && <p className="w-full text-xs text-slate-500">No universe addressing — uses sequential pixel data from the configured start offset</p>}
                  {controller.protocol === 'WLED' && <p className="w-full text-xs text-slate-500">Segment-based; export via WLED config</p>}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <SummaryCard label="Total pixels" value={totalPixels} />
        <SummaryCard label="Total channels" value={totalChannels} />
        <SummaryCard label="Universes used" value={universesUsed} />
        <SummaryCard label="Active ports" value={activePorts} />
        <SummaryCard label="Unassigned strips" value={unassigned.length} danger={unassigned.length > 0} />
      </section>

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <header className="border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <h2 className="font-semibold">Patch Table</h2>
          {splitWarnings.length > 0 && <div className="mt-2 flex items-start gap-2 text-xs text-amber-800 dark:text-amber-300">
            <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
            <div>{splitWarnings.map((issue, index) => <p key={index}>{issue.message}</p>)}</div>
          </div>}
        </header>
        <div className="overflow-x-auto">
          <PlanTable className="w-full min-w-[1000px] text-left text-sm tabular-nums">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="px-3 py-2">Strip</th><th className="px-3 py-2">Controller</th><th className="px-3 py-2">Port</th><th className="px-3 py-2">Universe Range</th><th className="px-3 py-2">Pixel Range</th><th className="px-3 py-2">Channels</th><th className="px-3 py-2">Protocol</th><th className="px-3 py-2">Transport / Detail</th><th className="px-3 py-2">IP</th><th className="px-3 py-2">Art-Net Net/Sub/Uni</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {plan.dataPlan.patchTable.map((patch) => (
                <tr key={patch.runId} className={`cursor-pointer ${selectedRunId === patch.runId ? 'bg-sky-50 dark:bg-sky-950/30' : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'}`} onClick={() => setSelectedRunId(patch.runId)}>
                  <td className="px-3 py-2 font-medium">{patch.runName}</td>
                  <td className="px-3 py-2">{patch.controllerLabel ?? controllerLabels.get(patch.controllerId ?? '') ?? '—'}</td>
                  <td className="px-3 py-2">{patch.hardwareAddress?.pixelPort ?? patch.port ?? '—'}{patch.receiverLabel && <div className="text-[10px] text-slate-500">{patch.receiverLabel} · {patch.hardwareAddress?.senderJack ?? `RJ45 ${patch.senderPort}`} · Out {patch.receiverOutput}</div>}</td>
                  <td className="px-3 py-2 font-mono text-xs">U{patch.startUniverse} Ch {patch.startChannel} → U{patch.endUniverse} Ch {patch.endChannel}</td>
                  <td className="px-3 py-2">{patch.pixelStart}–{patch.pixelEnd}</td>
                  <td className="px-3 py-2">{patch.channels}</td>
                  <td className="px-3 py-2">{patch.protocol ?? '—'}</td>
                  <td className="px-3 py-2 font-mono text-xs">{patch.protocolDetail ?? '—'}</td>
                  <td className="px-3 py-2 font-mono text-xs">{patch.ipAddress || '—'}</td>
                  <td className="px-3 py-2 font-mono text-xs">{patch.protocol === 'Art-Net' ? `${patch.artNet.net} / ${patch.artNet.subnet} / ${patch.artNet.universe}` : '—'}</td>
                </tr>
              ))}
              {plan.dataPlan.patchTable.length === 0 && <tr><td colSpan={10} className="px-3 py-8 text-center text-slate-500">No assigned patch entries.</td></tr>}
            </tbody>
          </PlanTable>
        </div>
        {unassigned.length > 0 && (
          <div className="m-3 flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
            <AlertTriangle size={17} className="mt-0.5 shrink-0" />
            <div><strong>{unassigned.length} unassigned strip{unassigned.length === 1 ? '' : 's'}:</strong> {unassigned.map((runId) => project.runs.find((run) => run.id === runId)?.name ?? runId).join(', ')}. Use Auto-Assign Ports or add controller capacity.</div>
          </div>
        )}
      </section>

      {decoderDmxPlan.length > 0 && (
        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <h2 className="font-semibold">DMX / PWM Decoders</h2>
            <span className="text-xs text-slate-500 tabular-nums">{decoderDmxPlan.length} decoder{decoderDmxPlan.length === 1 ? '' : 's'} · {decoderChannels} ch total</span>
          </header>
          <div className="overflow-x-auto">
            <PlanTable className="w-full min-w-[820px] text-left text-sm tabular-nums">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-2">Decoder</th>
                  <th className="px-3 py-2">DMX Source / Chain</th>
                  <th className="px-3 py-2">Mode</th>
                  <th className="px-3 py-2">Universe</th>
                  <th className="px-3 py-2">DMX Address (Offset)</th>
                  <th className="px-3 py-2">Art-Net Net/Sub/Uni</th>
                  <th className="px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {decoderDmxPlan.map((patch) => {
                  const decoder = project.lightingModules?.find((m) => m.id === patch.decoderId && m.kind === 'decoder');
                  const hasWarning = patch.overlap || patch.overflow;
                  return (
                    <tr key={patch.decoderId} className={hasWarning ? 'bg-amber-50/70 dark:bg-amber-950/20' : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'}>
                      <td className="px-3 py-2 font-medium">{patch.label}</td>
                      <td className="px-3 py-2 text-xs text-slate-600 dark:text-slate-300">
                        {patch.sourceLabel}
                        {patch.chainId !== 'unconnected' && <span className="ml-1 text-slate-400">#{patch.chainIndex}</span>}
                      </td>
                      <td className="px-3 py-2">
                        <select
                          aria-label={`DMX channel mode for ${patch.label}`}
                          className={`${inputClass} py-1 text-xs`}
                          value={patch.channels}
                          onChange={(event) => updateDecoder(patch.decoderId, { dmxChannels: Number(event.target.value) === 4 ? 4 : 3 })}
                        >
                          <option value={3}>3 ch (RGB)</option>
                          <option value={4}>4 ch (RGBW)</option>
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <input
                          aria-label={`DMX universe for ${patch.label}`}
                          type="number"
                          min="0"
                          step="1"
                          placeholder={`U${patch.universe}`}
                          className={`${inputClass} w-20 py-1 text-xs font-mono`}
                          value={decoder?.kind === 'decoder' ? (decoder.dmxUniverse ?? '') : ''}
                          onChange={(event) => {
                            const raw = event.target.value;
                            updateDecoder(patch.decoderId, { dmxUniverse: raw === '' ? undefined : Math.max(0, Math.round(Number(raw))) });
                          }}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2">
                          <input
                            aria-label={`DMX start address for ${patch.label}`}
                            type="number"
                            min="1"
                            max="512"
                            step="1"
                            placeholder={`Ch ${patch.startChannel}`}
                            className={`${inputClass} w-20 py-1 text-xs font-mono`}
                            value={decoder?.kind === 'decoder' ? (decoder.dmxStartChannel ?? '') : ''}
                            onChange={(event) => {
                              const raw = event.target.value;
                              if (raw === '') {
                                updateDecoder(patch.decoderId, { dmxStartChannel: undefined });
                                return;
                              }
                              const num = Math.round(Number(raw));
                              if (num >= 1 && num <= 512) updateDecoder(patch.decoderId, { dmxStartChannel: num });
                            }}
                          />
                          <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                            Ch {patch.startChannel}–{patch.endChannel}
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-2 font-mono text-xs">{patch.artNet.net} / {patch.artNet.subnet} / {patch.artNet.universe}</td>
                      <td className="px-3 py-2 text-xs">
                        {patch.overflow ? (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">&gt; 512</span>
                        ) : patch.overlap ? (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">Overlap</span>
                        ) : (
                          <span className="text-slate-500">{patch.isAutoAddress && patch.isAutoUniverse ? 'Auto' : 'Manual'}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </PlanTable>
          </div>
          <p className="border-t border-slate-200 px-4 py-2 text-xs text-slate-500 dark:border-slate-800">
            Leave Universe or Start Address blank to auto-assign offsets sequentially along each DMX chain.
          </p>
        </section>
      )}

      <section className="grid gap-3 lg:grid-cols-2">
        {plan.dataPlan.portUsage.map((port) => {
          const usagePercent = port.maxPixelsPerPort > 0 ? Math.min(100, (port.pixelCount / port.maxPixelsPerPort) * 100) : 100;
          const overloaded = port.overloaded;
          return (
            <article key={`${port.controllerId}-${port.port}`} className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">{controllerLabels.get(port.controllerId) ?? port.controllerId} — Port {port.hardwareAddress?.pixelPort ?? port.port}{port.branched && ' (split data)'}</h3>
                <span className={`rounded-full px-2 py-1 text-xs font-semibold tabular-nums ${port.lowFpsWarning ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'}`}>{port.maxFps.toFixed(1)} FPS{port.lowFpsWarning ? ` < ${project.assumptions.minFpsWarning}` : ''}</span>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div className={`h-full ${overloaded ? 'bg-red-500' : 'bg-sky-500'}`} style={{ width: `${usagePercent}%` }} />
              </div>
              <div className="mt-3 grid grid-cols-4 gap-2 text-center text-xs tabular-nums">
                <div><div className="text-slate-500">pixels</div><strong className={overloaded ? 'text-red-500' : ''}>{port.pixelCount}/{port.maxPixelsPerPort}</strong></div>
                <div><div className="text-slate-500">channels</div><strong>{port.channels}</strong></div>
                <div><div className="text-slate-500">universes</div><strong>{port.universesUsed}</strong></div>
                <div><div className="text-slate-500">strips</div><strong>{port.runIds.length}</strong></div>
              </div>
              <p className="mt-2 truncate text-xs text-slate-500">{port.runIds.map((runId) => project.runs.find((run) => run.id === runId)?.name ?? runId).join(', ')}</p>
            </article>
          );
        })}
      </section>
    </div>
  );
}

export function DataPlanSettings({ project, unitSystem, showPortActions = false }: { project: Project; unitSystem: UnitSystem; showPortActions?: boolean }) {
  const updateProject = useAppStore(state => state.updateProject);
  const bulkUpdateRuns = useAppStore(state => state.bulkUpdateRuns);
  const updateAssumptions = (updates: Partial<Project['assumptions']>) => {
    updateProject(project.id, { assumptions: { ...project.assumptions, ...updates } });
  };
  const unitLabel = unitSystem === 'imperial' ? 'ft' : 'm';
  const dataLengthInput = (meters: number) => Math.round((unitSystem === 'imperial' ? metersToFeet(meters) : meters) * 10) / 10;
  const dataLengthFromInput = (value: string) => value === '' ? undefined : unitSystem === 'imperial' ? feetToMeters(Number(value)) : Number(value);
  return (
    <section className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
      <div>
        <span className="mb-1 block text-xs font-medium text-slate-500">Channels / universe</span>
        <div className="flex overflow-hidden rounded-md border border-slate-300 dark:border-slate-700" role="group" aria-label="Channels per universe">
          {([512, 510] as const).map((value) => (
            <button key={value} type="button" className={`px-3 py-1.5 text-sm ${project.assumptions.channelsPerUniverse === value ? 'bg-sky-600 text-white' : 'bg-white dark:bg-slate-950'}`} onClick={() => updateAssumptions({ channelsPerUniverse: value })}>{value}</button>
          ))}
        </div>
      </div>
      <div>
        <span className="mb-1 block text-xs font-medium text-slate-500">Art-Net indexing</span>
        <div className="flex overflow-hidden rounded-md border border-slate-300 dark:border-slate-700" role="group" aria-label="Art-Net universe indexing">
          <button type="button" className={`px-3 py-1.5 text-sm ${project.assumptions.artNetUniverseIndexing === 'zero_based' ? 'bg-sky-600 text-white' : 'bg-white dark:bg-slate-950'}`} onClick={() => updateAssumptions({ artNetUniverseIndexing: 'zero_based' })}>0-based</button>
          <button type="button" className={`px-3 py-1.5 text-sm ${project.assumptions.artNetUniverseIndexing === 'one_based' ? 'bg-sky-600 text-white' : 'bg-white dark:bg-slate-950'}`} onClick={() => updateAssumptions({ artNetUniverseIndexing: 'one_based' })}>1-based</button>
        </div>
      </div>
      <label htmlFor="default-start-universe" className="text-xs font-medium text-slate-500">Default start universe
        <input id="default-start-universe" type="number" min="0" className={`${inputClass} mt-1 w-28`} value={project.assumptions.defaultStartUniverse} onChange={(event) => updateAssumptions({ defaultStartUniverse: Math.max(0, Math.round(Number(event.target.value))) })} />
      </label>
      <label htmlFor="min-fps" className="text-xs font-medium text-slate-500">Min FPS warning
        <input id="min-fps" type="number" min="1" className={`${inputClass} mt-1 w-24`} value={project.assumptions.minFpsWarning} onChange={(event) => updateAssumptions({ minFpsWarning: Math.max(1, Number(event.target.value)) })} />
      </label>
      <label htmlFor="data-line-warn" className="text-xs font-medium text-slate-500">Data warn ({unitLabel})
        <input id="data-line-warn" type="number" min="0" step="0.1" className={`${inputClass} mt-1 w-24`} value={dataLengthInput(project.assumptions.dataLineWarningLengthMeters ?? DEFAULT_ASSUMPTIONS.dataLineWarningLengthMeters ?? 3.6576)} onChange={(event) => updateAssumptions({ dataLineWarningLengthMeters: dataLengthFromInput(event.target.value) })} />
      </label>
      <label htmlFor="data-line-max" className="text-xs font-medium text-slate-500">Max data ({unitLabel})
        <input id="data-line-max" type="number" min="0" step="0.1" className={`${inputClass} mt-1 w-24`} value={dataLengthInput(project.assumptions.dataLineMaxLengthMeters ?? DEFAULT_ASSUMPTIONS.dataLineMaxLengthMeters ?? 4.8768)} onChange={(event) => updateAssumptions({ dataLineMaxLengthMeters: dataLengthFromInput(event.target.value) })} />
      </label>
      {showPortActions && <div className="ml-auto flex min-w-0 flex-wrap items-end gap-3">
        <AutoControllerPortModeSelect project={project} onChange={(mode) => updateAssumptions({ autoControllerPortMode: mode })} />
        <button type="button" disabled={project.assumptions.autoControllerEnabled === false} title={project.assumptions.autoControllerEnabled === false ? 'Automatic controller assignment is off — enable it in Project Setup → Controllers' : 'Clears manual controller and port choices on eligible strips so automatic assignment re-routes them. Disconnected strips and data-chain children are left untouched.'} className="inline-flex items-center gap-2 rounded-md bg-sky-600 px-3 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50" onClick={() => bulkUpdateRuns(project.id, project.runs.filter((run) => !run.dataDisconnected && !validUpstreamId(project.runs, run, 'dataFromRunId')).map((run) => run.id), { controllerInstanceId: undefined, controllerPort: undefined })}>
          <Wand2 size={15} />Auto-Assign Ports
        </button>
      </div>}
    </section>
  );
}
