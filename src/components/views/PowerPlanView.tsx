import { useState, type ReactNode } from 'react';
import { autoPsuGroupLabel, autoPsuScope, selectedPsuSeries } from '../../engine/autoPsu';
import { AlertTriangle, ChevronDown, ChevronRight, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import type { DistroPlan, ProjectPlan, PsuInstancePlan } from '../../engine';
import { feetToMeters, formatLength, metersToFeet } from '../../engine/units';
import type { CalculationAssumptions, DcGroundTopology, InjectionMode, Libraries, MeanWellSeries, Project, UnitSystem } from '../../types/models';
import { useAppStore, useWorkspaceStore } from '../../store/useAppStore';
import { MainsSettings } from '../MainsSettings';

const inputClass = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

interface PowerPlanViewProps {
  project: Project;
  plan: ProjectPlan;
  libraries: Libraries;
  unitSystem: UnitSystem;
}

function Card({ label, children, tone = 'normal' }: { label: string; children: ReactNode; tone?: 'normal' | 'warning' | 'danger' }) {
  const classes = tone === 'danger'
    ? 'border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/30'
    : tone === 'warning'
      ? 'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30'
      : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900';
  return <div className={`rounded-lg border p-4 ${classes}`}><div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div><div className="mt-2">{children}</div></div>;
}

function pct(value: number): string {
  return `${(value * 100).toFixed(0)}%`;
}

export function PowerPlanView({ project, plan, libraries, unitSystem }: PowerPlanViewProps) {
  const autoOff = project.assumptions.autoPsuEnabled === false;
  const store = useWorkspaceStore();
  const updateProject = useAppStore((state) => state.updateProject);
  const selectedRunId = useAppStore((state) => state.selectedRunId);
  const setSelectedRunId = useAppStore((state) => state.setSelectedRunId);
  const [assumptionsOpen, setAssumptionsOpen] = useState(false);
  const lengthUnit = unitSystem === 'imperial' ? 'ft' : 'm';
  const length = (meters: number) => unitSystem === 'imperial' ? metersToFeet(meters) : meters;
  const updateAssumptions = (updates: Partial<CalculationAssumptions>) => updateProject(project.id, { assumptions: { ...project.assumptions, ...updates } });

  const wattsByVoltage = new Map<number, { watts: number; amps: number }>();
  for (const power of plan.powerPlan.runPowerPlans) {
    const current = wattsByVoltage.get(power.voltage) ?? { watts: 0, amps: 0 };
    current.watts += power.watts;
    current.amps += power.amps;
    wattsByVoltage.set(power.voltage, current);
  }
  const legacyDistroPsuCount = plan.powerPlan.distroPlans.filter((distroPlan) => distroPlan.powerSupply && !distroPlan.distro.psuInstanceId).length;
  const instancePsuCount = plan.powerPlan.psuInstancePlans.filter((instancePlan) => instancePlan.product).length;
  const psuCount = plan.powerPlan.psuGroups.reduce((sum, group) => sum + group.count, 0) + legacyDistroPsuCount + instancePsuCount;
  const maxPsuLoad = Math.max(
    plan.powerPlan.psuGroups.reduce((max, group) => Math.max(max, group.loadPercent), 0),
    plan.powerPlan.distroPlans.reduce((max, distroPlan) => Math.max(max, distroPlan.psuLoadPercent), 0),
    plan.powerPlan.psuInstancePlans.reduce((max, instancePlan) => Math.max(max, instancePlan.loadPercent), 0),
  );
  const mains = plan.powerPlan.mains;
  const mainsTone = mains.overloaded ? 'danger' : mains.loadPercent > 70 ? 'warning' : 'normal';

  const numberAssumption = (key: keyof CalculationAssumptions, label: string, defaultValue: string, explanation: string, percent = false, step = 'any') => {
    const rawValue = project.assumptions[key];
    const displayValue = rawValue === undefined ? '' : Number(rawValue) * (percent ? 100 : 1);
    return (
      <tr key={key} className="border-t border-slate-200 dark:border-slate-800">
        <td className="px-3 py-2 font-medium">{label}</td>
        <td className="px-3 py-2"><input aria-label={label} type="number" step={step} className={inputClass} value={displayValue} onChange={(event) => updateAssumptions({ [key]: event.target.value === '' ? undefined : Number(event.target.value) / (percent ? 100 : 1) } as Partial<CalculationAssumptions>)} /></td>
        <td className="px-3 py-2 text-slate-500 tabular-nums">{defaultValue}</td>
        <td className="px-3 py-2 text-xs text-slate-500">{explanation}</td>
      </tr>
    );
  };

  const dataLengthAssumption = (key: 'dataLineWarningLengthMeters' | 'dataLineMaxLengthMeters', label: string, defaultMeters: number, defaultValue: string, explanation: string) => (
    <tr key={key} className="border-t border-slate-200 dark:border-slate-800">
      <td className="px-3 py-2 font-medium">{label}</td>
      <td className="px-3 py-2"><input aria-label={label} type="number" min="0" step="any" className={inputClass} value={project.assumptions[key] !== undefined ? Math.round(length(project.assumptions[key] as number) * 10) / 10 : ''} placeholder={(Math.round(length(defaultMeters) * 10) / 10).toFixed(1)} onChange={(event) => updateAssumptions({ [key]: event.target.value === '' ? undefined : unitSystem === 'imperial' ? feetToMeters(Number(event.target.value)) : Number(event.target.value) } as Partial<CalculationAssumptions>)} /></td>
      <td className="px-3 py-2 text-slate-500 tabular-nums">{defaultValue}</td>
      <td className="px-3 py-2 text-xs text-slate-500">{explanation}</td>
    </tr>
  );

  return (
    <div className="space-y-5 p-4 text-slate-900 dark:text-slate-100">
      <section className="grid gap-3 lg:grid-cols-3">
        <Card label="Total DC Load">
          <div className="space-y-1 text-sm tabular-nums">
            {[...wattsByVoltage.entries()].map(([voltage, totals]) => <div key={voltage} className="flex justify-between"><span>{voltage}V</span><strong>{totals.watts.toFixed(1)} W · {totals.amps.toFixed(2)} A</strong></div>)}
            {wattsByVoltage.size === 0 && <span className="text-slate-500">No load</span>}
          </div>
        </Card>
        <Card label="Power Supplies Needed" tone={maxPsuLoad > project.assumptions.psuMaxLoadFactor * 100 ? 'danger' : 'normal'}>
          <div className="text-2xl font-semibold tabular-nums">{psuCount}</div>
          <div className="mt-1 text-xs text-slate-500">Max continuous load: {maxPsuLoad.toFixed(1)}%</div>
          <div className="mt-2 truncate text-xs">{[
            ...plan.powerPlan.psuGroups.map((group) => group.powerSupply ? `${group.count}× ${group.powerSupply.modelNumber}` : 'No PSU'),
            ...plan.powerPlan.psuInstancePlans.filter((instancePlan) => instancePlan.product).map((instancePlan) => `1× ${instancePlan.product?.modelNumber} (${instancePlan.psu.label})`),
            ...plan.powerPlan.distroPlans.filter((distroPlan) => distroPlan.powerSupply && !distroPlan.distro.psuInstanceId).map((distroPlan) => `1× ${distroPlan.powerSupply?.modelNumber} → ${distroPlan.distro.label}`),
          ].join(' · ')}</div>
        </Card>
        <Card label="Mains Circuit Summary" tone={mainsTone}>
          <div className="grid grid-cols-2 gap-2 text-sm tabular-nums">
            <span>AC load</span><strong className="text-right">{mains.acWatts.toFixed(1)} W</strong>
            <span>Configured mains</span><strong className="text-right">{mains.circuits.length}</strong>
            <span>Peak continuous use</span><strong className="text-right">{mains.loadPercent.toFixed(1)}%</strong>
            <span>Estimated circuits</span><strong className="text-right">{mains.circuitsNeeded}</strong>
          </div>
          {mains.overloaded && <p className="mt-2 flex gap-1 text-xs text-red-600 dark:text-red-300"><AlertTriangle size={13} />At least one configured mains exceeds its continuous-load limit.</p>}
        </Card>
      </section>

      <MainsSettings project={project} mains={mains} />

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <header className="border-b border-slate-200 px-4 py-3 dark:border-slate-800"><h2 className="font-semibold">Per-Run Power & Voltage Drop</h2></header>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1250px] text-left text-sm tabular-nums">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-950"><tr><th className="px-3 py-2">Run</th><th className="px-3 py-2">Voltage</th><th className="px-3 py-2">Watts</th><th className="px-3 py-2">Amps</th><th className="px-3 py-2">Feed Wire</th><th className="px-3 py-2">Voltage Drop</th><th className="px-3 py-2">Fuse</th><th className="px-3 py-2">Injection Points</th></tr></thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {plan.powerPlan.runPowerPlans.map((power) => {
                const run = project.runs.find((candidate) => candidate.id === power.runId);
                if (!run) return null;
                const drop = power.voltageDrop;
                const injection = power.injection;
                return (
                  <tr key={power.runId} className={`cursor-pointer align-top ${selectedRunId === power.runId ? 'bg-sky-50 dark:bg-sky-950/30' : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'}`} onClick={() => setSelectedRunId(power.runId)}>
                    <td className="px-3 py-2 font-medium">{run.name}</td>
                    <td className="px-3 py-2">{power.voltage}V</td>
                    <td className="px-3 py-2">{power.watts.toFixed(1)} W</td>
                    <td className="px-3 py-2">{power.amps.toFixed(2)} A</td>
                    <td className="px-3 py-2"><span className={power.recommendedWire.exceedsMaxGauge ? 'font-semibold text-red-500' : ''}>{length(run.feedWireLengthMeters).toFixed(1)} {lengthUnit} · {power.recommendedWire.awg} AWG{run.feedWireGaugeAwg ? ' manual' : ' auto'}</span></td>
                    <td className="px-3 py-2"><span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${drop.exceedsLimit ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'}`}>{drop.feedDropVolts.toFixed(2)}V + {drop.stripDropVolts.toFixed(2)}V = {drop.totalDropVolts.toFixed(2)}V ({drop.dropPercent.toFixed(1)}%)</span></td>
                    <td className="px-3 py-2"><span className={power.fuse.exceedsWireAmpacity ? 'font-semibold text-red-500' : ''}>{power.fuse.recommendedAmps}A</span></td>
                    <td className="px-3 py-2 text-xs">
                      <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 dark:bg-slate-800">{injection.modeUsed === 'manual' ? 'Manual points only' : injection.modeUsed.replace(/_/g, ' ')}</span>
                      <strong>{injection.injectionCount}</strong> {injection.injectionCount === 1 ? 'tap' : 'taps'}
                      {injection.positionsMeters.length > 0 && <div className="mt-1 text-slate-500">{injection.positionsMeters.map((meters) => `${Number(length(meters).toFixed(2))} ${lengthUnit}`).join(', ')} from start</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <PsuInstanceSection project={project} plan={plan} libraries={libraries} />

      <DistroSection project={project} plan={plan} libraries={libraries} unitSystem={unitSystem} />

      <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-end gap-3">
          <div className="mr-auto">
            <h2 className="font-semibold">Common DC Grounding</h2>
            <p className="text-sm text-slate-500">Bond DC negative terminals when controller data crosses multiple supply domains.</p>
          </div>
          <label className="text-xs font-medium text-slate-500">Topology
            <select aria-label="Common DC ground topology" className={`${inputClass} mt-1 block w-80`} value={plan.commonGround.topology} onChange={(event) => updateProject(project.id, { dcGroundTopology: event.target.value as DcGroundTopology })}>
              <option value="none">None (isolated supplies)</option>
              <option value="bridge_psu">Bridge DC - between PSUs</option>
              <option value="bridge_distro">Bridge DC - between Distros</option>
              <option value="busbar_psu">Spiderweb Common Ground Bus Bar (from PSUs)</option>
              <option value="busbar_distro">Spiderweb Common Ground Bus Bar (from Distros)</option>
            </select>
          </label>
        </div>
        <div className="mt-3 text-sm">
          {plan.commonGround.required && plan.commonGround.topology === 'none' ? (
            <p className="rounded bg-amber-100 px-3 py-2 text-amber-900 dark:bg-amber-950 dark:text-amber-200">Warning: {plan.commonGround.groups.map((group) => group.controllerLabel).join(', ')} spans multiple power supplies without a common DC ground.</p>
          ) : plan.commonGround.required && (plan.commonGround.insufficientDistros || plan.commonGround.insufficientPsus) ? (
            <p className="rounded bg-amber-100 px-3 py-2 text-amber-900 dark:bg-amber-950 dark:text-amber-200">Warning: selected grounding topology does not have at least 2 target devices to bond.</p>
          ) : plan.commonGround.topology !== 'none' && ((plan.commonGround.participatingPsuIds.length >= 2) || (plan.commonGround.participatingDistroIds.length >= 2)) ? (
            <p className="rounded bg-emerald-100 px-3 py-2 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">Common DC negative bonded across {Math.max(plan.commonGround.participatingPsuIds.length, plan.commonGround.participatingDistroIds.length)} devices.</p>
          ) : (
            <p className="rounded bg-slate-100 px-3 py-2 text-slate-600 dark:bg-slate-800 dark:text-slate-300">All current controller data runs share a single supply domain. You may still pre-select a grounding topology.</p>
          )}
        </div>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-end gap-3">
          <h2 className="mr-auto font-semibold">Automatic PSU Grouping — Unassigned Strips</h2>
          {autoOff && <span className="rounded bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">Automatic PSUs off</span>}
          <label className="text-xs font-medium text-slate-500">Preferred series
            <select disabled={autoOff} className={`${inputClass} mt-1 block w-36`} value={autoPsuScope(project) === 'series' ? selectedPsuSeries(project.assumptions) : (project.assumptions.preferredPsuSeries ?? 'any')} onChange={(event) => updateAssumptions(autoPsuScope(project) === 'series' ? { autoPsuSeries: event.target.value as MeanWellSeries | 'any' } : { preferredPsuSeries: event.target.value as MeanWellSeries | 'any' })}>
              {['any', 'LRS', 'HLG', 'ELG', 'RSP', 'SE', 'Custom'].map((series) => <option key={series} value={series}>{series === 'any' ? 'Any' : series}</option>)}
            </select>
          </label>
          <label className="text-xs font-medium text-slate-500">Preferred IP rating
            <select disabled={autoOff} className={`${inputClass} mt-1 block w-32`} value={project.assumptions.preferredPsuIpRating ?? 'any'} onChange={(event) => updateAssumptions({ preferredPsuIpRating: event.target.value as 'IP20' | 'IP65' | 'IP66' | 'IP67' | 'any' })}>
              {['any', 'IP20', 'IP65', 'IP66', 'IP67'].map((rating) => <option key={rating} value={rating}>{rating === 'any' ? 'Any' : rating}</option>)}
            </select>
          </label>
        </div>
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          {plan.powerPlan.psuGroups.map((group) => {
            const percent = Math.min(100, group.loadPercent);
            const psuOverLimit = group.loadPercent > project.assumptions.psuMaxLoadFactor * 100;
            return (
              <article key={group.groupId} className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex flex-wrap justify-between gap-2">
                  <div><h3 className="font-semibold">{autoPsuGroupLabel(group.groupId, libraries)}</h3><p className={`text-xs ${group.mixedVoltage ? 'font-semibold text-red-500' : 'text-slate-500'}`}>{group.mixedVoltage ? 'Mixed voltages' : `${group.voltage}V DC`}</p></div>
                  {group.powerSupply && <div className="text-right text-sm"><strong>{group.powerSupply.modelNumber}</strong><div className="text-xs text-slate-500">{group.powerSupply.wattage}W · {group.powerSupply.ipRating} · eff {pct(group.powerSupply.efficiency)} · ${group.powerSupply.price}</div></div>}
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-sm tabular-nums">
                  <div><span className="text-xs text-slate-500">Runs</span><div>{group.runIds.length}</div></div>
                  <div><span className="text-xs text-slate-500">Group watts</span><div>{group.groupWatts.toFixed(1)} W</div></div>
                  <div><span className="text-xs text-slate-500">Quantity</span><div>{group.count || '—'}</div></div>
                </div>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"><div className={`h-full ${psuOverLimit ? 'bg-red-500' : 'bg-emerald-500'}`} style={{ width: `${percent}%` }} /></div>
                <div className={`mt-1 text-xs tabular-nums ${psuOverLimit ? 'font-semibold text-red-500' : 'text-slate-500'}`}>Continuous load {group.loadPercent.toFixed(1)}%</div>
                <p className="mt-2 text-xs text-slate-500">Assigned: {[
                  ...group.runIds.map((runId) => project.runs.find((run) => run.id === runId)?.name ?? runId),
                  ...group.poweredControllerIds.map((controllerId) => project.controllers.find((controller) => controller.id === controllerId)?.label ?? controllerId),
                  ...group.fedDistroIds.map((distroId) => project.distros.find((distro) => distro.id === distroId)?.label ?? distroId),
                ].join(', ') || 'None'}</p>
                {group.poweredControllerIds.length > 0 && <p className="mt-1 text-xs font-medium text-amber-600 dark:text-amber-300">Controller draw excluded — verify capacity and input voltage.</p>}
                {group.reason && <p className="mt-1 text-xs text-red-500">{group.reason}</p>}
              </article>
            );
          })}
        </div>
        {plan.powerPlan.psuGroups.length === 0 && <p className="mt-3 text-sm text-slate-500">No automatic PSU groups.</p>}
        {project.runs.filter(run => run.powerDisconnected).map(run => (
          <p key={run.id} className="mt-2 text-sm text-amber-600">
            {run.name}: power disconnected.{' '}
            {!autoOff && <button className="underline" onClick={() => store.getState().updateRun(project.id, run.id, { powerDisconnected: undefined })}>Restore automatic grouping</button>}
          </p>
        ))}
        {plan.powerPlan.psuGroups.length > 0 && project.runs.some((run) => run.distroInstanceId || run.psuInstanceId) && <p className="mt-3 text-xs text-slate-500">Runs assigned to a power supply or distribution board are excluded from these automatic groups.</p>}
      </section>

      {plan.powerPlan.receiverPlans.length > 0 && (
        <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900" data-testid="receiver-power-plans">
          <h2 className="font-semibold">Receiver Board Power</h2>
          <p className="mt-1 text-xs text-slate-500">Connector load is the full run current — suggested power injection does not reduce it unless an external supply is explicitly modeled. Board logic draw is not estimated; verify extra headroom.</p>
          <div className="mt-3 grid gap-3 lg:grid-cols-2">
            {plan.powerPlan.receiverPlans.map((receiverPlan) => (
              <article key={receiverPlan.receiver.id} className={`rounded-lg border p-3 ${receiverPlan.overloaded || receiverPlan.outputOverloaded ? 'border-red-300 dark:border-red-800' : 'border-slate-200 dark:border-slate-800'}`}>
                <div className="flex flex-wrap justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold">{receiverPlan.receiver.label}</h3>
                    <p className="text-xs text-slate-500">{receiverPlan.controllerLabel} · {receiverPlan.spec.voltages.join(' / ')} V · max {receiverPlan.spec.maxAmpsPerOutput} A/output · {receiverPlan.spec.maxAmps} A total</p>
                  </div>
                  <div className="text-right text-xs tabular-nums">
                    <div>{receiverPlan.totalWatts.toFixed(1)} W · {receiverPlan.totalAmps.toFixed(2)} A<span className="text-slate-400"> + board logic</span></div>
                    <div className={receiverPlan.powered ? 'text-slate-500' : 'font-semibold text-amber-600 dark:text-amber-300'}>{receiverPlan.powered ? 'Local DC input configured' : 'No local DC input'}</div>
                  </div>
                </div>
                {receiverPlan.mixedVoltage && <p className="mt-1 text-xs font-semibold text-red-500">Mixed run voltages on one board — receivers do not convert voltage.</p>}
                <div className="mt-2 space-y-1">
                  {receiverPlan.outputs.map((output) => (
                    <div key={output.output} className="flex flex-wrap items-baseline justify-between gap-1 text-xs tabular-nums">
                      <span className="font-medium">P{output.output}</span>
                      <span className={output.amps > receiverPlan.spec.maxAmpsPerOutput ? 'font-semibold text-red-500' : 'text-slate-500'}>
                        {output.amps.toFixed(2)} / {receiverPlan.spec.maxAmpsPerOutput} A · {output.runIds.map((runId) => project.runs.find((run) => run.id === runId)?.name ?? runId).join(', ')}
                      </span>
                    </div>
                  ))}
                  {receiverPlan.runIds.length === 0 && <p className="text-xs text-slate-400">No runs powered from this board.</p>}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <button type="button" className="flex w-full items-center justify-between px-4 py-3 text-left font-semibold" onClick={() => setAssumptionsOpen((open) => !open)} aria-expanded={assumptionsOpen}>
          <span>Calculation Assumptions</span>
          <span className="flex items-center gap-3">{assumptionsOpen ? <ChevronDown size={17} /> : <ChevronRight size={17} />}</span>
        </button>
        {assumptionsOpen && (
          <div className="border-t border-slate-200 p-3 dark:border-slate-800">
            <div className="mb-3 flex justify-end"><button type="button" className="inline-flex items-center gap-1 rounded border border-slate-300 px-3 py-1.5 text-sm dark:border-slate-700" onClick={() => updateProject(project.id, { assumptions: { ...DEFAULT_ASSUMPTIONS } })}><RotateCcw size={14} />Reset Defaults</button></div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[850px] text-sm">
                <thead className="text-left text-xs uppercase text-slate-500"><tr><th className="px-3 py-2">Assumption</th><th className="px-3 py-2">Current</th><th className="px-3 py-2">Default</th><th className="px-3 py-2">Explanation</th></tr></thead>
                <tbody>
                  {numberAssumption('psuMaxLoadFactor', 'PSU max continuous load', '80%', 'Derating factor applied to supply wattage.', true, '0.01')}
                  {numberAssumption('psuEfficiency', 'PSU efficiency', '88%', 'AC input power estimate; 85–90% is typical.', true, '0.01')}
                  {numberAssumption('breakerMaxLoadFactor', 'Breaker max continuous load', '80%', 'Continuous-load derating for mains circuit.', true, '0.01')}
                  {numberAssumption('fuseMultiplier', 'Fuse multiplier', '125%', 'Fuse sizing multiplier over maximum load current.', true, '0.01')}
                  {numberAssumption('wireSlackFactor', 'Wire slack factor', '10%', 'Extra wire added for routing, service loops, and termination.', true, '0.01')}
                  {numberAssumption('voltageDropLimitPercent', 'Voltage drop limit 12V/24V', '5%', 'Percent voltage-drop budget for 12V and 24V systems.', false, '0.1')}
                  {numberAssumption('voltageDropLimit5V', 'Voltage drop limit 5V', '0.5 V', 'Absolute voltage-drop budget for 5V systems.', false, '0.05')}
                  <tr className="border-t border-slate-200 dark:border-slate-800"><td className="px-3 py-2 font-medium">Injection mode</td><td className="px-3 py-2"><select aria-label="Injection mode" className={inputClass} value={project.assumptions.injectionMode} onChange={(event) => updateAssumptions({ injectionMode: event.target.value as InjectionMode })}><option value="auto_voltage_drop">Auto Voltage Drop</option><option value="common_rule">Common Rule</option><option value="custom_interval">Custom Interval</option></select></td><td className="px-3 py-2 text-slate-500">Auto Voltage Drop</td><td className="px-3 py-2 text-xs text-slate-500">Default injection strategy for runs without an override.</td></tr>
                  {numberAssumption('commonInjectionPixels5V', 'Common rule pixels — 5V', '50 px', 'Pixels between injections for 5V common-rule mode.')}
                  {numberAssumption('commonInjectionPixels12V', 'Common rule pixels — 12V', '100 px', 'Pixels between injections for 12V common-rule mode.')}
                  {numberAssumption('commonInjectionPixels24V', 'Common rule pixels — 24V', '200 px', 'Pixels between injections for 24V common-rule mode.')}
                  {numberAssumption('customInjectionIntervalPixels', 'Custom interval pixels', 'blank', 'Optional custom injection interval in pixels.')}
                  <tr className="border-t border-slate-200 dark:border-slate-800"><td className="px-3 py-2 font-medium">Custom interval length</td><td className="px-3 py-2"><input aria-label="Custom interval length" type="number" step="any" className={inputClass} value={project.assumptions.customInjectionIntervalMeters ? length(project.assumptions.customInjectionIntervalMeters) : ''} onChange={(event) => updateAssumptions({ customInjectionIntervalMeters: Number(event.target.value) ? (unitSystem === 'imperial' ? Number(event.target.value) / 3.280839895 : Number(event.target.value)) : undefined })} /></td><td className="px-3 py-2 text-slate-500">blank</td><td className="px-3 py-2 text-xs text-slate-500">Optional custom injection interval in {lengthUnit}.</td></tr>
                  {dataLengthAssumption('dataLineWarningLengthMeters', 'Data line warning length', DEFAULT_ASSUMPTIONS.dataLineWarningLengthMeters ?? 3.6576, unitSystem === 'imperial' ? '12 ft' : '3.7 m', 'Warn when a single-ended data lead exceeds this length.')}
                  {dataLengthAssumption('dataLineMaxLengthMeters', 'Max data line length', DEFAULT_ASSUMPTIONS.dataLineMaxLengthMeters ?? 4.8768, unitSystem === 'imperial' ? '16 ft' : '4.9 m', 'Error when a single-ended data lead exceeds this length without a booster or differential receiver.')}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function LoadBar({ percent, limitPercent, label }: { percent: number; limitPercent: number; label: string }) {
  const overLimit = percent > limitPercent;
  return (
    <div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"><div className={`h-full ${overLimit ? 'bg-red-500' : 'bg-emerald-500'}`} style={{ width: `${Math.min(100, percent)}%` }} /></div>
      <div className={`mt-1 text-xs tabular-nums ${overLimit ? 'font-semibold text-red-500' : 'text-slate-500'}`}>{label} {percent.toFixed(1)}%{overLimit ? ` — over ${limitPercent.toFixed(0)}% limit` : ''}</div>
    </div>
  );
}

function DistroCard({ project, distroPlan, libraries, unitSystem }: { project: Project; distroPlan: DistroPlan; libraries: Libraries; unitSystem: UnitSystem }) {
  const autoOff = project.assumptions.autoPsuEnabled === false;
  const updateProjectDistro = useAppStore((state) => state.updateProjectDistro);
  const deleteProjectDistro = useAppStore((state) => state.deleteProjectDistro);
  const updateRun = useAppStore((state) => state.updateRun);
  const { distro, product } = distroPlan;
  const psuLimitPercent = project.assumptions.psuMaxLoadFactor * 100;
  const hasProblem = distroPlan.inputOverloaded || distroPlan.outputCountExceeded || distroPlan.outputOverloaded || distroPlan.psuOverloaded || distroPlan.mixedVoltage || distroPlan.unsupportedVoltage || distroPlan.psuVoltageMismatch || !product;
  const assignableRuns = project.runs.filter((run) => run.distroInstanceId !== distro.id);

  return (
    <article className={`rounded-lg border p-4 ${hasProblem ? 'border-red-300 dark:border-red-800' : 'border-slate-200 dark:border-slate-800'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Distro label" className={`${inputClass} w-40 font-semibold`} value={distro.label} onChange={(event) => updateProjectDistro(project.id, distro.id, { label: event.target.value })} />
        <select aria-label="Distro board" className={`${inputClass} w-56`} value={distro.distroLibraryId} onChange={(event) => updateProjectDistro(project.id, distro.id, { distroLibraryId: event.target.value })}>
          {!libraries.distros.some((candidate) => candidate.id === distro.distroLibraryId) && <option value={distro.distroLibraryId}>Missing product</option>}
          {libraries.distros.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name} — {candidate.outputCount} outputs · {candidate.continuousAmps}A</option>)}
        </select>
        <button type="button" aria-label="Delete distro" className="ml-auto rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-950/40" onClick={() => deleteProjectDistro(project.id, distro.id)}><Trash2 size={15} /></button>
      </div>
      {!product && <p className="mt-2 text-xs font-semibold text-red-500">Library product is missing — pick a distribution board.</p>}

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <label className="text-xs font-medium text-slate-500">Feeding power supply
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
        <label className="text-xs font-medium text-slate-500">Associated controller
          <select className={`${inputClass} mt-1 block`} value={distro.controllerInstanceId ?? ''} onChange={(event) => updateProjectDistro(project.id, distro.id, { controllerInstanceId: event.target.value || undefined })}>
            <option value="">None</option>
            {project.controllers.map((controller) => <option key={controller.id} value={controller.id}>{controller.label}</option>)}
          </select>
        </label>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 text-sm tabular-nums sm:grid-cols-4">
        <div><span className="text-xs text-slate-500">Load</span><div>{distroPlan.totalWatts.toFixed(1)} W · {distroPlan.totalAmps.toFixed(1)} A</div></div>
        <div><span className="text-xs text-slate-500">Voltage</span><div className={distroPlan.mixedVoltage || distroPlan.unsupportedVoltage || distroPlan.psuVoltageMismatch ? 'font-semibold text-red-500' : ''}>{distroPlan.mixedVoltage ? 'Mixed' : distroPlan.voltage ? `${distroPlan.voltage}V` : '—'}</div></div>
        <div><span className="text-xs text-slate-500">Outputs used</span><div className={distroPlan.outputCountExceeded ? 'font-semibold text-red-500' : ''}>{distroPlan.outputCountRequired}{product ? ` / ${product.outputCount}` : ''}</div></div>
        <div><span className="text-xs text-slate-500">Input rating</span><div>{product ? `${distroPlan.inputLimitAmps.toFixed(0)} A` : '—'}</div></div>
      </div>

      <div className="mt-3 space-y-2">
        <LoadBar percent={distroPlan.inputLoadPercent} limitPercent={100} label="Board input load" />
        {distroPlan.powerSupply && <LoadBar percent={distroPlan.psuLoadPercent} limitPercent={psuLimitPercent} label={`${distroPlan.powerSupply.modelNumber} load`} />}
      </div>

      {distroPlan.outputOverloaded && product && <p className="mt-2 flex gap-1 text-xs font-semibold text-red-500"><AlertTriangle size={13} />Heaviest feed is {distroPlan.maxEstimatedOutputAmps.toFixed(1)}A, above the {product.outputMaxAmps}A per-output rating.</p>}
      {distroPlan.runIds.length > 0 && !distro.psuProductId && !distro.psuInstanceId && !distro.autoSupply && <p className="mt-2 flex gap-1 text-xs font-semibold text-red-500"><AlertTriangle size={13} />Runs are assigned but no power supply feeds this board.</p>}

      <div className="mt-3">
        <span className="text-xs font-medium text-slate-500">Assigned runs</span>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {distroPlan.runIds.map((runId) => {
            const run = project.runs.find((candidate) => candidate.id === runId);
            return (
              <span key={runId} className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800">
                {run?.name ?? runId}
                <button type="button" aria-label={`Unassign ${run?.name ?? runId}`} className="text-slate-400 hover:text-red-500" onClick={() => updateRun(project.id, runId, { distroInstanceId: undefined })}><X size={12} /></button>
              </span>
            );
          })}
          {assignableRuns.length > 0 && (
            <select aria-label="Assign run to distro" className={`${inputClass} w-44 py-0.5 text-xs`} value="" onChange={(event) => {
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

function DistroSection({ project, plan, libraries, unitSystem }: { project: Project; plan: ProjectPlan; libraries: Libraries; unitSystem: UnitSystem }) {
  const addProjectDistro = useAppStore((state) => state.addProjectDistro);
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="mr-auto font-semibold">Power Distribution Boards</h2>
        <button type="button" className="inline-flex items-center gap-1 rounded bg-sky-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-sky-500" onClick={() => addProjectDistro(project.id)}><Plus size={14} />Add distro</button>
      </div>
      {project.distros.length === 0
        ? <p className="mt-3 text-sm text-slate-500">No distribution boards yet. Add a distro (for example a QuinLED Dig-Octa Power-5 or Power-7), assign one power supply to feed it, then assign runs so their primary and injection feeds are fused per output.</p>
        : <div className="mt-4 grid gap-3 lg:grid-cols-2">{plan.powerPlan.distroPlans.map((distroPlan) => <DistroCard key={distroPlan.distro.id} project={project} distroPlan={distroPlan} libraries={libraries} unitSystem={unitSystem} />)}</div>}
    </section>
  );
}

function PsuInstanceCard({ project, instancePlan, libraries }: { project: Project; instancePlan: PsuInstancePlan; libraries: Libraries }) {
  const updateProjectPsu = useAppStore((state) => state.updateProjectPsu);
  const deleteProjectPsu = useAppStore((state) => state.deleteProjectPsu);
  const updateRun = useAppStore((state) => state.updateRun);
  const { psu, product } = instancePlan;
  const limitPercent = project.assumptions.psuMaxLoadFactor * 100;
  const hasProblem = instancePlan.overloaded || instancePlan.mixedVoltage || instancePlan.voltageMismatch || !product;
  const assignableRuns = project.runs.filter((run) => run.psuInstanceId !== psu.id);
  const noLoad = instancePlan.directRunIds.length === 0 && instancePlan.fedDistroIds.length === 0;

  return (
    <article className={`rounded-lg border p-4 ${hasProblem ? 'border-red-300 dark:border-red-800' : 'border-slate-200 dark:border-slate-800'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Power supply label" className={`${inputClass} w-40 font-semibold`} value={psu.label} onChange={(event) => updateProjectPsu(project.id, psu.id, { label: event.target.value })} />
        <select aria-label="Power supply product" className={`${inputClass} w-64`} value={psu.psuProductId} onChange={(event) => updateProjectPsu(project.id, psu.id, { psuProductId: event.target.value })}>
          {!libraries.powerSupplies.some((candidate) => candidate.id === psu.psuProductId) && <option value={psu.psuProductId}>Missing product</option>}
          {libraries.powerSupplies.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name} — {candidate.voltage}V {candidate.wattage}W</option>)}
        </select>
        <button type="button" aria-label="Delete power supply" className="ml-auto rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-950/40" onClick={() => deleteProjectPsu(project.id, psu.id)}><Trash2 size={15} /></button>
      </div>
      {!product && <p className="mt-2 text-xs font-semibold text-red-500">Library product is missing — pick a power supply.</p>}

      <div className="mt-3 grid grid-cols-2 gap-2 text-sm tabular-nums sm:grid-cols-4">
        <div><span className="text-xs text-slate-500">Total load</span><div>{instancePlan.totalWatts.toFixed(1)} W · {instancePlan.totalAmps.toFixed(1)} A</div></div>
        <div><span className="text-xs text-slate-500">Voltage</span><div className={instancePlan.mixedVoltage || instancePlan.voltageMismatch ? 'font-semibold text-red-500' : ''}>{instancePlan.mixedVoltage ? 'Mixed' : instancePlan.voltage ? `${instancePlan.voltage}V` : product ? `${product.voltage}V` : '—'}</div></div>
        <div><span className="text-xs text-slate-500">Direct strips</span><div>{instancePlan.directRunIds.length}</div></div>
        <div><span className="text-xs text-slate-500">Distros fed</span><div>{instancePlan.fedDistroIds.length}</div></div>
      </div>

      <div className="mt-3"><LoadBar percent={instancePlan.loadPercent} limitPercent={limitPercent} label="Continuous load" /></div>

      {instancePlan.voltageMismatch && product && <p className="mt-2 flex gap-1 text-xs font-semibold text-red-500"><AlertTriangle size={13} />{product.voltage}V supply feeding a {instancePlan.voltage}V load.</p>}
      {instancePlan.mixedVoltage && <p className="mt-2 flex gap-1 text-xs font-semibold text-red-500"><AlertTriangle size={13} />Mixed-voltage loads — use one supply per voltage.</p>}
      {noLoad && <p className="mt-2 text-xs text-slate-500">Nothing powered yet — assign strips below, or feed a distro from its card.</p>}

      <div className="mt-3">
        <span className="text-xs font-medium text-slate-500">Assigned strips</span>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {instancePlan.directRunIds.map((runId) => {
            const run = project.runs.find((candidate) => candidate.id === runId);
            return (
              <span key={runId} className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800">
                {run?.name ?? runId}
                <button type="button" aria-label={`Unassign ${run?.name ?? runId}`} className="text-slate-400 hover:text-red-500" onClick={() => updateRun(project.id, runId, { psuInstanceId: undefined })}><X size={12} /></button>
              </span>
            );
          })}
          {assignableRuns.length > 0 && (
            <select aria-label="Assign strip to power supply" className={`${inputClass} w-44 py-0.5 text-xs`} value="" onChange={(event) => {
              if (event.target.value) updateRun(project.id, event.target.value, { psuInstanceId: psu.id, distroInstanceId: undefined });
            }}>
              <option value="">Assign strip…</option>
              {assignableRuns.map((run) => {
                const distro = run.distroInstanceId ? project.distros.find((candidate) => candidate.id === run.distroInstanceId) : undefined;
                const otherPsu = run.psuInstanceId ? project.psus.find((candidate) => candidate.id === run.psuInstanceId) : undefined;
                const move = distro ? ` (move from ${distro.label})` : otherPsu ? ` (move from ${otherPsu.label})` : '';
                return <option key={run.id} value={run.id}>{run.name}{move}</option>;
              })}
            </select>
          )}
          {instancePlan.directRunIds.length === 0 && assignableRuns.length === 0 && <span className="text-xs text-slate-500">No runs in project</span>}
        </div>
      </div>

      {instancePlan.fedDistroIds.length > 0 && (
        <div className="mt-3">
          <span className="text-xs font-medium text-slate-500">Feeds distros</span>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {instancePlan.fedDistroIds.map((distroId) => {
              const distro = project.distros.find((candidate) => candidate.id === distroId);
              return <span key={distroId} className="rounded bg-violet-100 px-2 py-0.5 text-xs text-violet-800 dark:bg-violet-950 dark:text-violet-200">{distro?.label ?? distroId}</span>;
            })}
          </div>
        </div>
      )}
    </article>
  );
}

function PsuInstanceSection({ project, plan, libraries }: { project: Project; plan: ProjectPlan; libraries: Libraries }) {
  const addProjectPsu = useAppStore((state) => state.addProjectPsu);
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="mr-auto font-semibold">Power Supplies</h2>
        <button type="button" className="inline-flex items-center gap-1 rounded bg-sky-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-sky-500" onClick={() => addProjectPsu(project.id)}><Plus size={14} />Add power supply</button>
      </div>
      {project.psus.length === 0
        ? <p className="mt-3 text-sm text-slate-500">No power supplies added yet. Add one to assign strips to it directly, or feed a distribution board from it. Runs left unassigned are grouped automatically below.</p>
        : <div className="mt-4 grid gap-3 lg:grid-cols-2">{plan.powerPlan.psuInstancePlans.map((instancePlan) => <PsuInstanceCard key={instancePlan.psu.id} project={project} instancePlan={instancePlan} libraries={libraries} />)}</div>}
    </section>
  );
}
