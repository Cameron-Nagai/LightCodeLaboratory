import { AlertTriangle, Wand2 } from 'lucide-react';
import type { ProjectPlan } from '../../engine';
import type { Libraries, Project } from '../../types/models';
import { useAppStore } from '../../store/useAppStore';

const inputClass = 'rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

interface DataPlanViewProps {
  project: Project;
  plan: ProjectPlan;
  libraries: Libraries;
}

function SummaryCard({ label, value, danger = false }: { label: string; value: string | number; danger?: boolean }) {
  return (
    <div className={`rounded-lg border p-3 tabular-nums ${danger ? 'border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200' : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'}`}>
      <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</div>
      <div className="mt-1 text-xl font-semibold">{value}</div>
    </div>
  );
}

export function DataPlanView({ project, plan }: DataPlanViewProps) {
  const updateProject = useAppStore((state) => state.updateProject);
  const bulkUpdateRuns = useAppStore((state) => state.bulkUpdateRuns);
  const selectedRunId = useAppStore((state) => state.selectedRunId);
  const setSelectedRunId = useAppStore((state) => state.setSelectedRunId);

  const updateAssumptions = (updates: Partial<Project['assumptions']>) => {
    updateProject(project.id, { assumptions: { ...project.assumptions, ...updates } });
  };

  const totalPixels = plan.runLoads.reduce((sum, load) => sum + load.pixels, 0);
  const totalChannels = plan.dataPlan.patchTable.reduce((sum, patch) => sum + patch.channels, 0);
  const universesUsed = plan.dataPlan.portUsage.reduce((sum, port) => sum + port.universesUsed, 0);
  const activePorts = plan.dataPlan.portUsage.length;
  const unassigned = plan.dataPlan.unassignedRunIds;
  const controllerLabels = new Map(plan.effectiveProject.controllers.map((controller) => [controller.id, controller.label]));

  return (
    <div className="space-y-5 p-4 text-slate-900 dark:text-slate-100">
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
        <button type="button" className="ml-auto inline-flex items-center gap-2 rounded-md bg-sky-600 px-3 py-2 text-sm font-medium text-white hover:bg-sky-500" onClick={() => bulkUpdateRuns(project.id, project.runs.map((run) => run.id), { controllerInstanceId: undefined, controllerPort: undefined })}>
          <Wand2 size={15} />Auto-Assign Ports
        </button>
      </section>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <SummaryCard label="Total pixels" value={totalPixels} />
        <SummaryCard label="Total channels" value={totalChannels} />
        <SummaryCard label="Universes used" value={universesUsed} />
        <SummaryCard label="Active ports" value={activePorts} />
        <SummaryCard label="Unassigned runs" value={unassigned.length} danger={unassigned.length > 0} />
      </section>

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <header className="border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <h2 className="font-semibold">Patch Table</h2>
        </header>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] text-left text-sm tabular-nums">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="px-3 py-2">Run</th><th className="px-3 py-2">Controller</th><th className="px-3 py-2">Port</th><th className="px-3 py-2">Universe Range</th><th className="px-3 py-2">Pixel Range</th><th className="px-3 py-2">Channels</th><th className="px-3 py-2">Protocol</th><th className="px-3 py-2">IP</th><th className="px-3 py-2">Art-Net Net/Sub/Uni</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {plan.dataPlan.patchTable.map((patch) => (
                <tr key={patch.runId} className={`cursor-pointer ${selectedRunId === patch.runId ? 'bg-sky-50 dark:bg-sky-950/30' : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'}`} onClick={() => setSelectedRunId(patch.runId)}>
                  <td className="px-3 py-2 font-medium">{patch.runName}</td>
                  <td className="px-3 py-2">{patch.controllerLabel ?? controllerLabels.get(patch.controllerId ?? '') ?? '—'}</td>
                  <td className="px-3 py-2">{patch.port ?? '—'}</td>
                  <td className="px-3 py-2 font-mono text-xs">U{patch.startUniverse} Ch {patch.startChannel} → U{patch.endUniverse} Ch {patch.endChannel}</td>
                  <td className="px-3 py-2">{patch.pixelStart}–{patch.pixelEnd}</td>
                  <td className="px-3 py-2">{patch.channels}</td>
                  <td className="px-3 py-2">{patch.protocol ?? '—'}</td>
                  <td className="px-3 py-2 font-mono text-xs">{patch.ipAddress || '—'}</td>
                  <td className="px-3 py-2 font-mono text-xs">{patch.artNet.net} / {patch.artNet.subnet} / {patch.artNet.universe}</td>
                </tr>
              ))}
              {plan.dataPlan.patchTable.length === 0 && <tr><td colSpan={9} className="px-3 py-8 text-center text-slate-500">No assigned patch entries.</td></tr>}
            </tbody>
          </table>
        </div>
        {unassigned.length > 0 && (
          <div className="m-3 flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
            <AlertTriangle size={17} className="mt-0.5 shrink-0" />
            <div><strong>{unassigned.length} unassigned run{unassigned.length === 1 ? '' : 's'}:</strong> {unassigned.map((runId) => project.runs.find((run) => run.id === runId)?.name ?? runId).join(', ')}. Use Auto-Assign Ports or add controller capacity.</div>
          </div>
        )}
      </section>

      <section className="grid gap-3 lg:grid-cols-2">
        {plan.dataPlan.portUsage.map((port) => {
          const usagePercent = port.maxPixelsPerPort > 0 ? Math.min(100, (port.pixelCount / port.maxPixelsPerPort) * 100) : 100;
          const overloaded = port.overloaded;
          return (
            <article key={`${port.controllerId}-${port.port}`} className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">{controllerLabels.get(port.controllerId) ?? port.controllerId} — Port {port.port}</h3>
                <span className={`rounded-full px-2 py-1 text-xs font-semibold tabular-nums ${port.lowFpsWarning ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'}`}>{port.maxFps.toFixed(1)} FPS{port.lowFpsWarning ? ` < ${project.assumptions.minFpsWarning}` : ''}</span>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div className={`h-full ${overloaded ? 'bg-red-500' : 'bg-sky-500'}`} style={{ width: `${usagePercent}%` }} />
              </div>
              <div className="mt-3 grid grid-cols-4 gap-2 text-center text-xs tabular-nums">
                <div><div className="text-slate-500">pixels</div><strong className={overloaded ? 'text-red-500' : ''}>{port.pixelCount}/{port.maxPixelsPerPort}</strong></div>
                <div><div className="text-slate-500">channels</div><strong>{port.channels}</strong></div>
                <div><div className="text-slate-500">universes</div><strong>{port.universesUsed}</strong></div>
                <div><div className="text-slate-500">runs</div><strong>{port.runIds.length}</strong></div>
              </div>
              <p className="mt-2 truncate text-xs text-slate-500">{port.runIds.map((runId) => project.runs.find((run) => run.id === runId)?.name ?? runId).join(', ')}</p>
            </article>
          );
        })}
      </section>
    </div>
  );
}
