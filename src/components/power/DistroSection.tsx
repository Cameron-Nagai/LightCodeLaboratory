import { useId } from 'react';
import { AlertTriangle, Plus, Trash2, X } from 'lucide-react';
import type { DistroPlan, PowerPlan } from '../../engine';
import { AutoDistroSettings } from './AutoDistroSettings';
import { formatLength } from '../../engine/units';
import { autoPsuGroupLabel, autoPsuModuleLabel } from '../../engine/autoPsu';
import { useAppStore } from '../../store/useAppStore';
import type { Libraries, Project, UnitSystem } from '../../types/models';
import { LoadBar } from './LoadBar';

const inputClass = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

function DistroCard({ project, distroPlan, libraries, compact, unitSystem }: { project: Project; distroPlan: DistroPlan; libraries: Libraries; compact: boolean; unitSystem: UnitSystem }) {
  const autoOff = project.assumptions.autoPsuEnabled === false;
  const updateProjectDistro = useAppStore((state) => state.updateProjectDistro);
  const deleteProjectDistro = useAppStore((state) => state.deleteProjectDistro);
  const updateRun = useAppStore((state) => state.updateRun);
  const { distro, product } = distroPlan;
  const derived = Boolean(distroPlan.autoSplitFrom);
  const supply = distroPlan.powerSupply ?? distroPlan.autoPsu?.powerSupply;
  const psuLimitPercent = project.assumptions.psuMaxLoadFactor * 100;
  const hasProblem = distroPlan.inputOverloaded || distroPlan.outputCountExceeded || distroPlan.outputOverloaded || distroPlan.psuOverloaded || distroPlan.mixedVoltage || distroPlan.unsupportedVoltage || distroPlan.psuVoltageMismatch || !product;
  const assignableRuns = project.runs.filter((run) => run.distroInstanceId !== distro.id);

  return (
    <article className={`min-w-0 rounded-lg border p-4 ${hasProblem ? 'border-red-300 dark:border-red-800' : 'border-slate-200 dark:border-slate-800'}`}>
      {derived ? <div className="flex flex-wrap items-center gap-2"><h4 className="font-semibold">{distro.label}</h4><span className="rounded bg-sky-100 px-2 py-0.5 text-xs text-sky-800 dark:bg-sky-950 dark:text-sky-200">Planned board</span></div> : <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Distro label" className={`${inputClass} w-40 max-w-full font-semibold`} value={distro.label} onChange={(event) => updateProjectDistro(project.id, distro.id, { label: event.target.value })} />
        <select aria-label="Distro board" className={`${inputClass} w-56 max-w-full`} value={distro.distroLibraryId} onChange={(event) => updateProjectDistro(project.id, distro.id, { distroLibraryId: event.target.value })}>
          {!libraries.distros.some((candidate) => candidate.id === distro.distroLibraryId) && <option value={distro.distroLibraryId}>Missing product</option>}
          {libraries.distros.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name} — {candidate.outputCount} outputs · {candidate.continuousAmps}A</option>)}
        </select>
        <button type="button" aria-label="Delete distro" className="ml-auto rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-950/40" onClick={() => deleteProjectDistro(project.id, distro.id)}><Trash2 size={15} /></button>
      </div>}
      {!product && <p className="mt-2 text-xs font-semibold text-red-500">Library product is missing — pick a distribution board.</p>}

      {!derived && <div className={`mt-3 grid gap-2 ${compact ? '' : 'sm:grid-cols-2'}`}>
        <label className="min-w-0 text-xs font-medium text-slate-500">Feeding power supply
          <select className={`${inputClass} mt-1 block`} value={distro.psuInstanceId ? `inst:${distro.psuInstanceId}` : distro.psuProductId ? `prod:${distro.psuProductId}` : distro.autoSupply ? `auto:${distro.autoSupply.groupId}` : ''} onChange={(event) => {
            const value = event.target.value;
            if (value.startsWith('inst:')) updateProjectDistro(project.id, distro.id, { psuInstanceId: value.slice(5), psuProductId: undefined, autoSupply: undefined });
            else if (value.startsWith('prod:')) updateProjectDistro(project.id, distro.id, { psuProductId: value.slice(5), psuInstanceId: undefined, autoSupply: undefined });
            else if (!value) updateProjectDistro(project.id, distro.id, { psuInstanceId: undefined, psuProductId: undefined, autoSupply: undefined });
          }}>
            <option value="">No PSU assigned</option>
            {distro.autoSupply && <option value={`auto:${distro.autoSupply.groupId}`} disabled={autoOff}>{autoOff ? 'Unassigned (automatic PSUs off)' : `Auto supply — ${autoPsuGroupLabel(distro.autoSupply.groupId, libraries)} (${distro.autoSupply.voltage}V)`}</option>}
            {distro.psuInstanceId && !project.psus.some((instance) => instance.id === distro.psuInstanceId) && <option value={`inst:${distro.psuInstanceId}`}>Missing supply instance</option>}
            {!distro.psuInstanceId && distro.psuProductId && !libraries.powerSupplies.some((candidate) => candidate.id === distro.psuProductId) && <option value={`prod:${distro.psuProductId}`}>Missing product</option>}
            {project.psus.length > 0 && (
              <optgroup label="Power supplies in this project">
                {project.psus.map((instance) => {
                  const instanceProduct = libraries.powerSupplies.find((candidate) => candidate.id === instance.psuProductId);
                  return <option key={instance.id} value={`inst:${instance.id}`}>{instance.label}{instanceProduct ? ` — ${instanceProduct.modelNumber} ${instanceProduct.voltage}V` : ''}</option>;
                })}
              </optgroup>
            )}
            <optgroup label="Library products">
              {libraries.powerSupplies.map((psu) => <option key={psu.id} value={`prod:${psu.id}`}>{psu.name} — {psu.voltage}V {psu.wattage}W</option>)}
            </optgroup>
          </select>
        </label>
        <label className="min-w-0 text-xs font-medium text-slate-500">Associated controller
          <select className={`${inputClass} mt-1 block`} value={distro.controllerInstanceId ?? ''} onChange={(event) => updateProjectDistro(project.id, distro.id, { controllerInstanceId: event.target.value || undefined })}>
            <option value="">None</option>
            {project.controllers.map((controller) => <option key={controller.id} value={controller.id}>{controller.label}</option>)}
          </select>
        </label>
      </div>}
      {distroPlan.autoPsu?.powerSupply && <p className="mt-2 text-xs text-slate-500">{autoPsuModuleLabel(distroPlan.autoPsu, libraries)} · {distroPlan.autoPsu.powerSupply.modelNumber}</p>}

      <div className={`mt-3 grid grid-cols-2 gap-2 text-sm tabular-nums ${compact ? '' : 'sm:grid-cols-4'}`}>
        <div><span className="text-xs text-slate-500">Load</span><div>{distroPlan.totalWatts.toFixed(1)} W · {distroPlan.totalAmps.toFixed(1)} A</div></div>
        <div><span className="text-xs text-slate-500">Voltage</span><div className={distroPlan.mixedVoltage || distroPlan.unsupportedVoltage || distroPlan.psuVoltageMismatch ? 'font-semibold text-red-500' : ''}>{distroPlan.mixedVoltage ? 'Mixed' : distroPlan.voltage ? `${distroPlan.voltage}V` : '—'}</div></div>
        <div><span className="text-xs text-slate-500">Outputs used</span><div className={distroPlan.outputCountExceeded ? 'font-semibold text-red-500' : ''}>{distroPlan.outputCountRequired}{product ? ` / ${product.outputCount}` : ''}</div></div>
        <div><span className="text-xs text-slate-500">Input rating</span><div>{product ? `${distroPlan.inputLimitAmps.toFixed(0)} A` : '—'}</div></div>
      </div>

      <div className="mt-3 space-y-2">
        <LoadBar percent={distroPlan.inputLoadPercent} limitPercent={100} label="Board input load" />
        {supply && <LoadBar percent={distroPlan.psuLoadPercent} limitPercent={psuLimitPercent} label={`${supply.modelNumber} load`} />}
      </div>

      {distroPlan.outputOverloaded && product && <p className="mt-2 flex gap-1 text-xs font-semibold text-red-500"><AlertTriangle size={13} />Heaviest feed is {distroPlan.maxEstimatedOutputAmps.toFixed(1)}A, above the {product.outputMaxAmps}A per-output rating.</p>}
      {distroPlan.autoPsu?.powerSupply && distroPlan.psuOverloaded && <p className="mt-2 flex gap-1 text-xs font-semibold text-red-500"><AlertTriangle size={13} />This board exceeds one PSU's load limit. Use a larger supply or separate the loads onto another PSU and board.</p>}
      {distroPlan.runIds.length > 0 && !distro.psuProductId && !distro.psuInstanceId && !distro.autoSupply && <p className="mt-2 flex gap-1 text-xs font-semibold text-red-500"><AlertTriangle size={13} />Runs are assigned but no power supply feeds this board.</p>}

      <div className="mt-3">
        <span className="text-xs font-medium text-slate-500">Assigned runs</span>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {distroPlan.runIds.map((runId) => {
            const run = project.runs.find((candidate) => candidate.id === runId);
            return (
              <span key={runId} className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800">
                {run?.name ?? runId}
                {!derived && <button type="button" aria-label={`Unassign ${run?.name ?? runId}`} className="text-slate-400 hover:text-red-500" onClick={() => updateRun(project.id, runId, { distroInstanceId: undefined })}><X size={12} /></button>}
              </span>
            );
          })}
          {!derived && assignableRuns.length > 0 && (
            <select aria-label="Assign run to distro" className={`${inputClass} w-44 max-w-full py-0.5 text-xs`} value="" onChange={(event) => {
              if (event.target.value) updateRun(project.id, event.target.value, { distroInstanceId: distro.id, psuInstanceId: undefined });
            }}>
              <option value="">Assign run…</option>
              {assignableRuns.map((run) => {
                const other = run.distroInstanceId ? project.distros.find((candidate) => candidate.id === run.distroInstanceId) : undefined;
                const otherPsu = !other && run.psuInstanceId ? project.psus.find((candidate) => candidate.id === run.psuInstanceId) : undefined;
                const move = other ? ` (move from ${other.label})` : otherPsu ? ` (move from ${otherPsu.label})` : '';
                return <option key={run.id} value={run.id}>{run.name}{move}</option>;
              })}
            </select>
          )}
          {distroPlan.runIds.length === 0 && assignableRuns.length === 0 && <span className="text-xs text-slate-500">No runs in project</span>}
        </div>
      </div>

      {distroPlan.outputAssignments.length > 0 && product && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs font-medium text-slate-500">Fused output allocation ({distroPlan.outputAssignments.length})</summary>
          <table className="mt-1 w-full text-xs tabular-nums">
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {distroPlan.outputAssignments.map((output) => {
                const run = project.runs.find((candidate) => candidate.id === output.runId);
                const controller = project.controllers.find((candidate) => candidate.id === output.controllerId);
                const receiverBoard = output.receiverId ? project.controllers.flatMap((candidate) => candidate.receivers ?? []).find((board) => board.id === output.receiverId) : undefined;
                const overloaded = output.amps > product.outputMaxAmps;
                return (
                  <tr key={output.output}>
                    <td className="py-1 pr-2 font-medium">Out {output.output}</td>
                    <td className="py-1 pr-2">{output.kind === 'controller' ? `Controller "${controller?.label ?? output.controllerId}" — controller power` : output.kind === 'receiver' ? `Receiver "${receiverBoard?.label ?? output.receiverId}" — board + pixel power` : `${run?.name ?? output.runId} — ${output.kind}${output.positionMeters !== undefined ? ` at ${formatLength(output.positionMeters, unitSystem)} from start` : ''}`}</td>
                    <td className={`py-1 text-right ${overloaded ? 'font-semibold text-red-500' : ''}`}>{output.amps.toFixed(1)} A</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </details>
      )}
    </article>
  );
}

export function DistroSection({ project, powerPlan, libraries, compact = false, unitSystem }: { project: Project; powerPlan: PowerPlan; libraries: Libraries; compact?: boolean; unitSystem: UnitSystem }) {
  const addProjectDistro = useAppStore((state) => state.addProjectDistro);
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="min-w-0 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id={headingId} className="mr-auto font-semibold">Power Distribution Boards</h2>
        <button type="button" className="inline-flex items-center gap-1 rounded bg-sky-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-sky-500" onClick={() => addProjectDistro(project.id)}><Plus size={14} />Add distro</button>
      </div>
      {project.distros.length > 0 && <div className="mt-3"><AutoDistroSettings project={project} powerPlan={powerPlan} libraries={libraries} /></div>}
      {project.distros.length === 0
        ? <p className="mt-3 text-sm text-slate-500">No distribution boards yet. Add a distro (for example a QuinLED Dig-Octa Power-5 or Power-7), assign one power supply to feed it, then assign runs so their primary and injection feeds are fused per output.</p>
        : <div className={`mt-4 grid gap-3 ${compact ? '' : 'lg:grid-cols-2'}`}>{powerPlan.distroPlans.map((distroPlan) => <DistroCard key={distroPlan.distro.id} project={project} distroPlan={distroPlan} libraries={libraries} compact={compact} unitSystem={unitSystem} />)}</div>}
    </section>
  );
}
