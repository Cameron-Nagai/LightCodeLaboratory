import { PlanTable } from '../layout/PlanTable';
import { PlanExports } from '../PlanExports';
import { decoderLoads } from '../../engine/lighting';
import { PsuModelSelect } from '../LibraryModelSelect';
import { Fragment, useState, type ReactNode } from 'react';
import { autoPsuModuleLabel, autoPsuScope, selectedPsuSeries } from '../../engine/autoPsu';
import { buildPowerChainGroups, type PowerChainSummary } from '../../engine/powerChainSummary';
import { AlertTriangle, ChevronDown, ChevronRight, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import type { ProjectPlan, PsuInstancePlan } from '../../engine';
import { ledResistance } from '../../engine/stripCopper';
import { feetToMeters, formatWireGauge, metersToFeet } from '../../engine/units';
import { METRIC_WIRE_SPECS, parseWireGauge } from '../../engine/constants';
import type { CalculationAssumptions, DcGroundTopology, InjectionMode, Libraries, MeanWellSeries, Project, UnitSystem } from '../../types/models';
import { useAppStore, useWorkspaceStore } from '../../store/useAppStore';
import { MainsSettings } from '../MainsSettings';
import { RunGaugeOptions } from '../diagram/CableFields';
import { DistroSection } from '../power/DistroSection';
import { AutoStepDownSection } from '../power/AutoDistroSettings';
import { LoadBar } from '../power/LoadBar';
import { CableSchedule } from '../power/CableSchedule';
import { InjectionModeOptions } from '../runs/InjectionModeOptions';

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

function EditableLengthInput({ id, ariaLabel, meters, length, onInputLength }: {
  id: string;
  ariaLabel: string;
  meters: number;
  length: (meters: number) => number;
  onInputLength: (inputLength: number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  return (
    <input
      id={id}
      aria-label={ariaLabel}
      type="number"
      min="0"
      step="any"
      className={`${inputClass} w-20 px-1.5 py-1 text-xs`}
      value={draft ?? Number(length(meters).toFixed(2))}
      onClick={(event) => event.stopPropagation()}
      onChange={(event) => {
        setDraft(event.target.value);
        if (Number.isFinite(event.target.valueAsNumber) && event.target.valueAsNumber >= 0) onInputLength(event.target.valueAsNumber);
      }}
      onBlur={() => setDraft(undefined)}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
    />
  );
}

function TotalDropBadge({ volts, percent, exceedsLimit, status, title }: {
  volts: number; percent: number; exceedsLimit: boolean; status?: string; title?: string;
}) {
  return <span title={title} className={`rounded px-1.5 py-0.5 text-xs font-semibold ${status
    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
    : exceedsLimit ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200'
      : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'}`}>
    {status ?? `${volts.toFixed(2)}V (${percent.toFixed(1)}%)`}
  </span>;
}

function ChainTotalRow({ summary, totalLengthMeters, length, lengthUnit }: { summary: PowerChainSummary; totalLengthMeters: number; length: (meters: number) => number; lengthUnit: string }) {
  const inputDiffers = Math.abs(summary.inputAmps - summary.amps) > 0.005;
  const worstPosition = summary.worstPositionMeters;
  return (
    <tr className="border-t-2 border-slate-300 bg-slate-50 align-top text-slate-600 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
      <td className="px-3 py-2 pl-6 font-medium">{summary.branched ? 'Branched feed total' : 'Chain total'} <span className="text-xs font-normal text-slate-500">({summary.stripCount} strips)</span></td>
      <td className="px-3 py-2">{Number(length(totalLengthMeters).toFixed(2))} {lengthUnit}</td>
      <td className="px-3 py-2">{summary.voltage}V</td>
      <td className="px-3 py-2">{summary.watts.toFixed(1)} W</td>
      <td className="px-3 py-2">{summary.amps.toFixed(2)} A{inputDiffers && worstPosition !== undefined && <div className="text-xs text-slate-500">input {summary.inputAmps.toFixed(2)} A</div>}</td>
      <td className="px-3 py-2">{length(summary.feedWireLengthMeters).toFixed(1)} {lengthUnit} <span className="text-xs text-slate-500">input</span></td>
      <td className="px-3 py-2">{worstPosition === undefined ? '—' : <span className={summary.feedWireExceedsMaxGauge ? 'font-semibold text-red-500' : ''}>{formatWireGauge(summary.feedWireAwg)}{summary.feedWireManual ? ' manual' : ' auto'}</span>}</td>
      <td className="px-3 py-2">{worstPosition === undefined ? '—' : <>
        {summary.feedDropVolts.toFixed(2)}V ({(summary.feedDropVolts / summary.voltage * 100).toFixed(1)}%)
        {summary.multiFeed && <div className="text-xs text-slate-500">max cable</div>}
      </>}</td>
      <td className="px-3 py-2">{worstPosition === undefined ? '—' : <>
        {summary.seriesStripDropVolts.toFixed(2)}V ({(summary.seriesStripDropVolts / summary.voltage * 100).toFixed(1)}%)
        {summary.multiFeed && <div className="text-xs text-slate-500">max strip</div>}
      </>}</td>
      <td className="px-3 py-2">
        <TotalDropBadge volts={summary.totalDropVolts} percent={summary.totalDropVolts / summary.voltage * 100}
          exceedsLimit={summary.exceedsLimit} status={worstPosition === undefined ? 'Check wiring' : undefined} />
        {worstPosition !== undefined && <div className="mt-1 text-xs text-slate-500">{summary.totalDropVolts <= summary.voltage
          ? `${(summary.voltage - summary.totalDropVolts).toFixed(2)} V min`
          : 'Voltage out of range'} · {summary.worstRunName} at {Number(length(worstPosition).toFixed(2))} {lengthUnit}</div>}
      </td>
      <td className="px-3 py-2">{worstPosition === undefined ? '—' : <span className={summary.fuse.exceedsWireAmpacity ? 'font-semibold text-red-500' : ''}>{summary.fuse.recommendedAmps}A input</span>}</td>
      <td className="px-3 py-2 text-xs"><strong>{summary.tapCount}</strong> {summary.tapCount === 1 ? 'tap' : 'taps'}</td>
    </tr>
  );
}

export function PowerPlanView({ project, plan, libraries, unitSystem }: PowerPlanViewProps) {
  const autoOff = project.assumptions.autoPsuEnabled === false;
  const store = useWorkspaceStore();
  const updateProject = useAppStore((state) => state.updateProject);
  const updateRun = useAppStore((state) => state.updateRun);
  const selectedRunId = useAppStore((state) => state.selectedRunId);
  const setSelectedRunId = useAppStore((state) => state.setSelectedRunId);
  const [assumptionsOpen, setAssumptionsOpen] = useState(false);
  const lengthUnit = unitSystem === 'imperial' ? 'ft' : 'm';
  const length = (meters: number) => unitSystem === 'imperial' ? metersToFeet(meters) : meters;
  const fromInputLength = (value: number) => unitSystem === 'imperial' ? feetToMeters(value) : value;
  const updateAssumptions = (updates: Partial<CalculationAssumptions>) => updateProject(project.id, { assumptions: { ...project.assumptions, ...updates } });

  const wattsByVoltage = new Map<number, { watts: number; amps: number }>();
  const pwmLoads = decoderLoads(plan.powerPlan.lightingModules);
  for (const power of [...plan.powerPlan.runPowerPlans, ...pwmLoads]) {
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
  const runPowerGroups = buildPowerChainGroups(project.runs, plan.powerPlan.runPowerPlans, plan.runLoads, libraries.leds);
  const hasPowerChains = runPowerGroups.some((group) => group.summary !== undefined);
  const mains = plan.powerPlan.mains;
  const breakerMax = project.assumptions.breakerMaxLoadFactor * 100;
  const mainsTone = mains.overloaded ? 'danger' : mains.loadPercent > breakerMax * 0.9 ? 'warning' : 'normal';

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

  const ground = plan.commonGround;
  const manualGroundBonds = ground.bonds.filter(bond => !bond.automatic).length;
  const busbarParticipants = ground.topology === 'busbar_psu' && !ground.insufficientPsus ? ground.participatingPsuIds.length
    : ground.topology === 'busbar_distro' && !ground.insufficientDistros ? ground.participatingDistroIds.length : 0;

  return (
    <div className="space-y-5 p-4 text-slate-900 dark:text-slate-100">
      <PlanExports title="Power Plan" project={project} plan={plan} />
      <section className="grid gap-3 lg:grid-cols-3">
        <Card label="Total DC Load">
          <div className="space-y-1 text-sm tabular-nums">
            {[...wattsByVoltage.entries()].map(([voltage, totals]) => <div key={voltage} className="flex justify-between"><span>{voltage}V</span><strong>{totals.watts.toFixed(1)} W · {totals.amps.toFixed(2)} A</strong></div>)}
            {wattsByVoltage.size === 0 && <span className="text-slate-500">No load</span>}
            {pwmLoads.map(({ decoder, watts, amps }) => <div key={decoder.id} className="flex justify-between gap-2 text-xs text-slate-500">
              <span className="truncate">{decoder.label}{!decoder.psuInstanceId && ' (no PSU)'}</span>
              <span className="shrink-0">{watts.toFixed(1)} W · {amps.toFixed(2)} A</span>
            </div>)}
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
            <span>Peak breaker load</span><strong className="text-right">{mains.loadPercent.toFixed(1)}% ({Number(breakerMax.toFixed(2))}% max)</strong>
            <span>Estimated circuits</span><strong className="text-right">{mains.circuitsNeeded}</strong>
          </div>
          {mains.overloaded && <p className="mt-2 flex gap-1 text-xs text-red-600 dark:text-red-300"><AlertTriangle size={13} />At least one configured mains exceeds its continuous-load limit.</p>}
        </Card>
      </section>

      <MainsSettings project={project} mains={mains} />

      {project.assumptions.wireStandard === 'metric' && (
        <details className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm dark:border-slate-800 dark:bg-slate-900">
          <summary className="cursor-pointer font-medium">Metric wire sizing · Copper resistance and planning limits</summary>
          <p className="mt-2 text-xs leading-5">
            Automatic sizes use IEC 60228 Class 5 plain copper resistance at 20 °C. Drop = current × 2 × one-way meters × Ω/km ÷ 1000.
            Hotter wire has higher resistance. Current limits below are planning estimates, not code ratings.
            Verify insulation, temperature, bundling and protection for the installation. Manual sizes stay fixed when switching standards.
          </p>
          <div className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1 text-xs tabular-nums sm:grid-cols-2 xl:grid-cols-3">
            {METRIC_WIRE_SPECS.map(spec => <div key={spec.awg} className="flex justify-between gap-2 border-t border-slate-200 py-1 dark:border-slate-700">
              <strong>{formatWireGauge(spec.awg)}</strong>
              <span>{Number((spec.ohmsPerMeter * 1000).toFixed(3))} Ω/km</span>
              <span>{spec.ampacityAmps} A</span>
            </div>)}
          </div>
        </details>
      )}
      <CableSchedule key={project.id} project={project} plan={plan} libraries={libraries} unitSystem={unitSystem} />

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <header className="border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <h2 className="font-semibold">Per-Strip Power & Voltage Drop</h2>
          <p className="mt-1 text-xs text-slate-500">Amps show LED load. Input and injection currents depend on cable and strip resistance. Total drop is measured to the lowest LED voltage from the nominal feed source; local wire and strip drops need not add up.</p>
          {hasPowerChains && <p className="mt-1 text-xs text-slate-500">Chain totals include voltage recovery from injection. Feed wire and fuse refer to the chain input. Reverse current flows toward the previous strip.</p>}
        </header>
        <div className="overflow-x-auto">
          <PlanTable className="w-full min-w-[1580px] text-left text-sm tabular-nums">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-950"><tr><th className="px-3 py-2">Strip</th><th className="px-3 py-2">Strip Length</th><th className="px-3 py-2">Voltage</th><th className="px-3 py-2">Watts</th><th className="px-3 py-2">Amps</th><th className="px-3 py-2">Feed Length</th><th className="px-3 py-2">Wire Gauge</th><th className="px-3 py-2">Feed Wire Drop</th><th className="px-3 py-2">Strip Drop</th><th className="px-3 py-2">Total Voltage Drop</th><th className="px-3 py-2">Fuse</th><th className="px-3 py-2">Injection Points</th></tr></thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {runPowerGroups.map((group) => (
                <Fragment key={group.members[0].run.id}>
                  {group.members.map(({ run, power }) => {
                const drop = power.voltageDrop;
                const injection = power.injection;
                const input = power.circuit?.input;
                const minimum = power.voltage - drop.totalDropVolts;
                const runLengthMeters = plan.runLoads.find((load) => load.runId === power.runId)?.lengthMeters ?? run.lengthMeters;
                const product = libraries.leds.find(led => led.id === run.ledProductId);
                const copper = product && (run.ledTypeOverride ?? product.type) === 'strip'
                  ? ledResistance(product, 'strip', run.stripCopperOzOverride) : undefined;
                return (
                  <tr key={power.runId} className={`cursor-pointer align-top ${selectedRunId === power.runId ? 'bg-sky-50 dark:bg-sky-950/30' : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'}`} onClick={() => setSelectedRunId(power.runId)}>
                    <td className="px-3 py-2 font-medium">
                      <input
                        aria-label={`${run.name} strip name`}
                        className={`${inputClass} w-44 px-1.5 py-1 text-xs font-medium`}
                        value={run.name}
                        onClick={(event) => event.stopPropagation()}
                        onChange={(event) => updateRun(project.id, run.id, { name: event.target.value })}
                      />
                      {group.summary?.branched && run.powerFromRunId && <div className="text-xs text-slate-500">
                        From {project.runs.find(parent => parent.id === run.powerFromRunId)?.name}
                      </div>}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <EditableLengthInput
                          id={`power-plan-run-length-${run.id}`}
                          ariaLabel={`${run.name} strip length`}
                          meters={runLengthMeters}
                          length={length}
                          onInputLength={(inputLength) => updateRun(project.id, run.id, { lengthMeters: fromInputLength(inputLength) })}
                        />
                        <span className="text-xs text-slate-500">{lengthUnit}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2">{power.voltage}V</td>
                    <td className="px-3 py-2">{power.watts.toFixed(1)} W</td>
                    <td className="px-3 py-2">{power.amps.toFixed(2)} A
                      {input && Math.abs(input.amps - power.amps) > 0.005 && <div className="whitespace-nowrap text-xs text-slate-500">{input.amps < 0 ? 'reverse' : 'input'} {Math.abs(input.amps).toFixed(2)} A</div>}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1">
                        <EditableLengthInput
                          id={`power-plan-feed-length-${run.id}`}
                          ariaLabel={`${run.name} feed wire length`}
                          meters={run.feedWireLengthMeters}
                          length={length}
                          onInputLength={(inputLength) => updateRun(project.id, run.id, { feedWireLengthMeters: fromInputLength(inputLength) })}
                        />
                        <span className="text-xs text-slate-500">{lengthUnit}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <select
                        aria-label={`${run.name} feed wire gauge`}
                        className={`rounded-lg border border-slate-300 bg-slate-50 px-2 py-1 text-sm focus:ring-2 focus:ring-sky-500/20 dark:border-slate-700 dark:bg-slate-950 ${power.recommendedWire.exceedsMaxGauge ? 'font-semibold text-red-500' : 'text-slate-900 dark:text-slate-100'}`}
                        value={run.feedWireGaugeAwg ?? ''}
                        onChange={event => updateRun(project.id, run.id, { feedWireGaugeAwg: parseWireGauge(event.target.value) })}
                      >
                        <RunGaugeOptions selected={run.feedWireGaugeAwg} auto={input?.wire.awg} standard={project.assumptions.wireStandard} />
                      </select>
                    </td>
                    <td className="px-3 py-2">{power.noFeed || power.circuitWarning ? '—' : <>{drop.feedDropVolts.toFixed(2)}V ({(drop.feedDropVolts / power.voltage * 100).toFixed(1)}%)</>}</td>
                    <td className="px-3 py-2">
                      {power.noFeed || power.circuitWarning ? '—' : <>{drop.stripDropVolts.toFixed(2)}V ({(drop.stripDropVolts / power.voltage * 100).toFixed(1)}%)</>}
                      {copper && <div className="whitespace-nowrap text-xs text-slate-500" title="Change copper weight in LED Power Spec">
                        {typeof copper.stripCopperOz === 'number' ? `${copper.stripCopperOz} oz` : 'Custom'} · {copper.stripResistanceOhmsPerMeter} Ω/m
                      </div>}
                    </td>
                    <td className="px-3 py-2">
                      <TotalDropBadge volts={drop.totalDropVolts} percent={drop.dropPercent} exceedsLimit={drop.exceedsLimit}
                        status={power.noFeed ? 'No feed' : power.circuitWarning ? 'Check wiring' : undefined} title={power.circuitWarning} />
                      {power.circuit && <div className="mt-1 whitespace-nowrap text-xs text-slate-500">{minimum >= 0
                        ? `${minimum.toFixed(2)} V min at ${Number(length(power.circuit.worstPositionMeters).toFixed(2))} ${lengthUnit}`
                        : 'Voltage out of range'}</div>}
                    </td>
                    <td className="px-3 py-2">{input ? <span className={input.fuse.exceedsWireAmpacity ? 'font-semibold text-red-500' : ''}>{input.fuse.recommendedAmps}A</span> : '—'}</td>
                    <td className="px-3 py-2 text-xs">
                      <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 dark:bg-slate-800">{injection.modeUsed === 'manual' ? 'Manual points only' : injection.modeUsed.replace(/_/g, ' ')}</span>
                      <strong>{injection.injectionCount}</strong> {injection.injectionCount === 1 ? 'tap' : 'taps'}
                      {injection.pointKeys.map((key, i) => {
                        const tap = power.circuit?.injections[key];
                        return <div className="mt-1 text-slate-500 dark:text-slate-400" key={key}>
                          {Number(length(injection.positionsMeters[i]).toFixed(2))} {lengthUnit} from start
                          {tap ? ` · ${tap.amps.toFixed(2)} A · ${formatWireGauge(tap.wire.awg)} · ${tap.fuse.recommendedAmps} A fuse` : power.noFeed ? ' · No feed' : power.circuitWarning ? ' · Check wiring' : ' · No cable'}
                        </div>;
                      })}
                    </td>
                  </tr>
                );
                  })}
                  {group.summary && (
                    <ChainTotalRow
                      summary={group.summary}
                      totalLengthMeters={group.members.reduce((sum, { run, power }) => sum + (plan.runLoads.find((load) => load.runId === power.runId)?.lengthMeters ?? run.lengthMeters), 0)}
                      length={length}
                      lengthUnit={lengthUnit}
                    />
                  )}
                </Fragment>
              ))}
            </tbody>
          </PlanTable>
        </div>
      </section>

      <PsuInstanceSection project={project} plan={plan} libraries={libraries} />

      <DistroSection project={project} powerPlan={plan.powerPlan} libraries={libraries} unitSystem={unitSystem} />
      <AutoStepDownSection project={project} powerPlan={plan.powerPlan} />

      <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-end gap-3">
          <div className="mr-auto">
            <h2 className="font-semibold">Common DC Grounding</h2>
            <p className="text-sm text-slate-500">Check each controller or receiver and its local pixel outputs together. For custom wiring, connect the blue negative terminals in the Wiring Diagram.</p>
          </div>
          <label className="text-xs font-medium text-slate-500">Topology
            <select aria-label="Common DC ground topology" className={`${inputClass} mt-1 block w-80`} value={plan.commonGround.topology} onChange={(event) => updateProject(project.id, { dcGroundTopology: event.target.value as DcGroundTopology })}>
              <option value="none">None (no automatic bonds)</option>
              <option value="bridge_psu">Bridge DC - between PSUs</option>
              <option value="bridge_distro">Bridge DC - between Distros</option>
              <option value="busbar_psu">Spiderweb Common Ground Bus Bar (from PSUs)</option>
              <option value="busbar_distro">Spiderweb Common Ground Bus Bar (from Distros)</option>
            </select>
          </label>
        </div>
        <div className="mt-3 text-sm">
          {ground.unbondedGroups.length > 0 && (ground.insufficientDistros || ground.insufficientPsus) ? (
            <p className="rounded bg-amber-100 px-3 py-2 text-amber-900 dark:bg-amber-950 dark:text-amber-200">Warning: selected grounding topology does not have at least 2 target devices to bond.</p>
          ) : ground.unbondedGroups.length > 0 ? (
            <p className="rounded bg-amber-100 px-3 py-2 text-amber-900 dark:bg-amber-950 dark:text-amber-200">Warning: {ground.unbondedGroups.map(group => group.receiverLabel ?? group.controllerLabel).join(', ')} {ground.unbondedGroups.length === 1 ? 'spans' : 'span'} multiple power supplies without a common DC ground.</p>
          ) : manualGroundBonds > 0 ? (
            <p className="rounded bg-emerald-100 px-3 py-2 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">Common DC grounding includes {manualGroundBonds} manual bond{manualGroundBonds === 1 ? '' : 's'}.</p>
          ) : ground.bonds.length > 0 || busbarParticipants >= 2 ? (
            <p className="rounded bg-emerald-100 px-3 py-2 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">Common DC negative bonded across {busbarParticipants >= 2 ? busbarParticipants : new Set(ground.bonds.flatMap(bond => bond.terminals)).size} devices.</p>
          ) : (ground.insufficientDistros || ground.insufficientPsus) ? (
            <p className="rounded bg-amber-100 px-3 py-2 text-amber-900 dark:bg-amber-950 dark:text-amber-200">Add at least two eligible devices for the selected grounding topology.</p>
          ) : (
            <p className="rounded bg-slate-100 px-3 py-2 text-slate-600 dark:bg-slate-800 dark:text-slate-300">Each board and its local pixel outputs share a single supply domain. You may still pre-select a grounding topology.</p>
          )}
        </div>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-end gap-3">
          <h2 className="mr-auto font-semibold">Automatic Power Supplies</h2>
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
            const psuOverLimit = group.overloaded;
            return (
              <article key={group.groupId} className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex flex-wrap justify-between gap-2">
                  <div><h3 className="font-semibold">{autoPsuModuleLabel(group, libraries)}</h3><p className={`text-xs ${group.mixedVoltage ? 'font-semibold text-red-500' : 'text-slate-500'}`}>{group.mixedVoltage ? 'Mixed voltages' : `${group.voltage}V DC`}</p></div>
                  {group.powerSupply && <div className="text-right text-sm"><strong>{group.powerSupply.modelNumber}</strong><div className="text-xs text-slate-500">{group.powerSupply.wattage}W · {group.powerSupply.ipRating} · eff {pct(group.powerSupply.efficiency)}<span data-plan-private> · ${group.powerSupply.price}</span></div></div>}
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-sm tabular-nums">
                  <div><span className="text-xs text-slate-500">Strips</span><div>{plan.powerPlan.mains.feeds.find(({ key }) => key === group.groupId)?.runIds.length ?? group.runIds.length}</div></div>
                  <div><span className="text-xs text-slate-500">Supply load</span><div>{group.groupWatts.toFixed(1)} W</div></div>
                  <div><span className="text-xs text-slate-500">Quantity</span><div>{group.count || '—'}</div></div>
                </div>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"><div className={`h-full ${psuOverLimit ? 'bg-red-500' : 'bg-emerald-500'}`} style={{ width: `${percent}%` }} /></div>
                <div className={`mt-1 text-xs tabular-nums ${psuOverLimit ? 'font-semibold text-red-500' : 'text-slate-500'}`}>Continuous load {group.loadPercent.toFixed(1)}%</div>
                <p className="mt-2 text-xs text-slate-500">Assigned: {[
                  ...group.runIds.map((runId) => project.runs.find((run) => run.id === runId)?.name ?? runId),
                  ...group.poweredControllerIds.map((controllerId) => project.controllers.find((controller) => controller.id === controllerId)?.label ?? controllerId),
                  ...group.fedDistroIds.map((distroId) => plan.powerPlan.distroPlans.find((candidate) => candidate.distro.id === distroId)?.distro.label ?? distroId),
                ].join(', ') || 'None'}</p>
                {group.poweredControllerIds.length > 0 && <p className="mt-1 text-xs font-medium text-amber-600 dark:text-amber-300">Controller draw excluded — verify capacity and input voltage.</p>}
                {group.reason && <p className="mt-1 text-xs text-red-500">{group.reason}</p>}
              </article>
            );
          })}
        </div>
        {plan.powerPlan.psuGroups.length === 0 && <p className="mt-3 text-sm text-slate-500">No automatic supplies.</p>}
        {project.runs.filter(run => run.powerDisconnected).map(run => (
          <p key={run.id} className="mt-2 text-sm text-amber-600">
            {run.name}: power disconnected.{' '}
            {!autoOff && <button className="underline" onClick={() => store.getState().updateRun(project.id, run.id, { powerDisconnected: undefined })}>Restore automatic grouping</button>}
          </p>
        ))}
        {plan.powerPlan.psuGroups.length > 0 && project.runs.some((run) => run.distroInstanceId || run.psuInstanceId) && <p className="mt-3 text-xs text-slate-500">Automatic supplies include loads on auto-fed boards. Manual supplies are calculated separately.</p>}
      </section>

      {plan.powerPlan.receiverPlans.length > 0 && (
        <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900" data-testid="receiver-power-plans">
          <h2 className="font-semibold">Receiver Board Power</h2>
          <p className="mt-1 text-xs text-slate-500">Connector load is the full strip current — suggested power injection does not reduce it unless an external supply is explicitly modeled. Input totals include board logic only where rated at the supply voltage.</p>
          <div className="mt-3 grid gap-3 lg:grid-cols-2">
            {plan.powerPlan.receiverPlans.map((receiverPlan) => (
              <article key={receiverPlan.receiver.id} className={`rounded-lg border p-3 ${receiverPlan.overloaded || receiverPlan.outputOverloaded ? 'border-red-300 dark:border-red-800' : 'border-slate-200 dark:border-slate-800'}`}>
                <div className="flex flex-wrap justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold">{receiverPlan.receiver.label}</h3>
                    <p className="text-xs text-slate-500">{receiverPlan.controllerLabel} · {receiverPlan.spec.voltages.join(' / ')} V · max {receiverPlan.spec.maxAmpsPerOutput} A/output · {receiverPlan.spec.maxAmps} A total</p>
                  </div>
                  <div className="text-right text-xs tabular-nums">
                    <div>{receiverPlan.input.watts.toFixed(1)} W · {receiverPlan.input.amps.toFixed(2)} A</div>
                    <div className="text-slate-500">{receiverPlan.input.logicAmps
                      ? `Includes ${receiverPlan.input.logicAmps} A board logic`
                      : 'Allow extra for board logic'}</div>
                    <div className={receiverPlan.powered ? 'text-slate-500' : 'font-semibold text-amber-600 dark:text-amber-300'}>{receiverPlan.powered ? 'Local DC input configured' : 'No local DC input'}</div>
                  </div>
                </div>
                {receiverPlan.mixedVoltage && <p className="mt-1 text-xs font-semibold text-red-500">Mixed strip voltages on one board — receivers do not convert voltage.</p>}
                <div className="mt-2 space-y-1">
                  {receiverPlan.outputs.map((output) => (
                    <div key={output.output} className="flex flex-wrap items-baseline justify-between gap-1 text-xs tabular-nums">
                      <span className="font-medium">P{output.output}</span>
                      <span className={output.amps > receiverPlan.spec.maxAmpsPerOutput ? 'font-semibold text-red-500' : 'text-slate-500'}>
                        {output.amps.toFixed(2)} / {receiverPlan.spec.maxAmpsPerOutput} A · {output.runIds.map((runId) => project.runs.find((run) => run.id === runId)?.name ?? runId).join(', ')}
                      </span>
                    </div>
                  ))}
                  {receiverPlan.runIds.length === 0 && <p className="text-xs text-slate-400">No strips powered from this board.</p>}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {plan.powerPlan.controllerPlans.length > 0 && (
        <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900" data-testid="controller-power-plans">
          <h2 className="font-semibold">Controller Board Power</h2>
          <p className="mt-1 text-xs text-slate-500">Physical fused outputs are independent of expanded DATA outputs; several strips may deliberately share one connector and are validated together. Controller logic draw is not estimated; independent Falcon supply banks and optional daughterboards are not separately simulated.</p>
          <div className="mt-3 grid gap-3 lg:grid-cols-2">
            {plan.powerPlan.controllerPlans.map((controllerPlan) => {
              const product = libraries.controllers.find((candidate) => candidate.id === controllerPlan.controller.controllerLibraryId);
              const usedOutputs = new Set(controllerPlan.outputs.map((output) => output.output));
              const outputLimit = controllerPlan.spec.maxAmpsPerOutput;
              const overloadedOutput = outputLimit !== undefined && controllerPlan.outputs.some((output) => output.amps > outputLimit);
              const overloadedTotal = controllerPlan.spec.maxAmps !== undefined && controllerPlan.totalAmps > controllerPlan.spec.maxAmps;
              return (
                <article key={controllerPlan.controller.id} className={`rounded-lg border p-3 ${overloadedOutput || overloadedTotal ? 'border-red-300 dark:border-red-800' : 'border-slate-200 dark:border-slate-800'}`}>
                  <div className="flex flex-wrap justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold">{controllerPlan.controller.label}</h3>
                      <p className="text-xs text-slate-500">
                        {controllerPlan.spec.outputs} physical PWR outputs{controllerPlan.spec.maxAmpsPerOutput !== undefined ? ` · max ${controllerPlan.spec.maxAmpsPerOutput} A/output` : ''}{controllerPlan.spec.maxAmps !== undefined ? ` · ${controllerPlan.spec.maxAmps} A total` : ''}{controllerPlan.spec.builtInSupply ? ` · factory ${controllerPlan.controller.internalSupplyVoltage ?? 'unselected'}V internal supply` : ''}
                      </p>
                    </div>
                    <div className="text-right text-xs tabular-nums">
                      <div>{controllerPlan.totalWatts.toFixed(1)} W · {controllerPlan.totalAmps.toFixed(2)} A<span className="text-slate-400"> + controller logic</span></div>
                      <div className={controllerPlan.powered ? 'text-slate-500' : 'font-semibold text-amber-600 dark:text-amber-300'}>{controllerPlan.powered ? 'Input powered' : 'No resolved powered input'}</div>
                    </div>
                  </div>
                  {controllerPlan.mixedVoltage && <p className="mt-1 text-xs font-semibold text-red-500">Mixed strip voltages on one controller — it does not convert voltage.</p>}
                  {product?.supportsExpandedMode && controllerPlan.controller.expandedMode && <p className="mt-1 text-xs text-slate-500">Expanded DATA outputs share these existing physical PWR connectors; no additional fused outputs are present.</p>}
                  <div className="mt-2 space-y-1">
                    {Array.from({ length: controllerPlan.spec.outputs }, (_, index) => {
                      const outputNumber = index + 1;
                      const output = controllerPlan.outputs.find((candidate) => candidate.output === outputNumber);
                      return (
                        <div key={outputNumber} className="flex flex-wrap items-baseline justify-between gap-1 text-xs tabular-nums">
                          <span className="font-medium">PWR {outputNumber}</span>
                          <span className={outputLimit !== undefined && output && output.amps > outputLimit ? 'font-semibold text-red-500' : 'text-slate-500'}>
                            {(output?.amps ?? 0).toFixed(2)}{outputLimit !== undefined ? ` / ${outputLimit}` : ''} A · {output?.runIds.map((runId) => project.runs.find((run) => run.id === runId)?.name ?? runId).join(', ') || 'unused'}
                          </span>
                        </div>
                      );
                    })}
                    <p className="text-xs text-slate-400">Used {usedOutputs.size}/{controllerPlan.spec.outputs} physical power outputs.</p>
                  </div>
                </article>
              );
            })}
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
              <PlanTable className="w-full min-w-[850px] text-sm">
                <thead className="text-left text-xs uppercase text-slate-500"><tr><th className="px-3 py-2">Assumption</th><th className="px-3 py-2">Current</th><th className="px-3 py-2">Default</th><th className="px-3 py-2">Explanation</th></tr></thead>
                <tbody>
                  {numberAssumption('psuMaxLoadFactor', 'PSU max continuous load', '80%', 'Derating factor applied to supply wattage.', true, '0.01')}
                  {numberAssumption('psuEfficiency', 'PSU efficiency', '88%', 'AC input power estimate; 85–90% is typical.', true, '0.01')}
                  {numberAssumption('breakerMaxLoadFactor', 'Breaker max continuous load', '80%', 'Continuous-load derating for mains circuit.', true, '0.01')}
                  {numberAssumption('fuseMultiplier', 'Fuse multiplier', '125%', 'Fuse sizing multiplier over maximum load current.', true, '0.01')}
                  {numberAssumption('wireSlackFactor', 'Wire slack factor', '10%', 'Extra wire added for routing, service loops, and termination.', true, '0.01')}
                  {numberAssumption('voltageDropLimitPercent', 'Voltage drop limit 12V/24V', '5%', 'Percent voltage-drop budget for 12V and 24V systems.', false, '0.1')}
                  {numberAssumption('voltageDropLimit5V', 'Voltage drop limit 5V', '0.5 V', 'Absolute voltage-drop budget for 5V systems.', false, '0.05')}
                  <tr className="border-t border-slate-200 dark:border-slate-800"><td className="px-3 py-2 font-medium">Injection mode</td><td className="px-3 py-2"><select aria-label="Injection mode" className={inputClass} value={project.assumptions.injectionMode} onChange={(event) => updateAssumptions({ injectionMode: event.target.value as InjectionMode })}><InjectionModeOptions /></select></td><td className="px-3 py-2 text-slate-500">Auto voltage drop</td><td className="px-3 py-2 text-xs text-slate-500">Default injection strategy for strips without an override.</td></tr>
                  {numberAssumption('commonInjectionPixels5V', 'Common rule pixels — 5V', '50 px', 'Pixels between injections for 5V common-rule mode.')}
                  {numberAssumption('commonInjectionPixels12V', 'Common rule pixels — 12V', '100 px', 'Pixels between injections for 12V common-rule mode.')}
                  {numberAssumption('commonInjectionPixels24V', 'Common rule pixels — 24V', '200 px', 'Pixels between injections for 24V common-rule mode.')}
                  {numberAssumption('customInjectionIntervalPixels', 'Custom interval pixels', 'blank', 'Optional custom injection interval in pixels.')}
                  <tr className="border-t border-slate-200 dark:border-slate-800"><td className="px-3 py-2 font-medium">Custom interval length</td><td className="px-3 py-2"><input aria-label="Custom interval length" type="number" step="any" className={inputClass} value={project.assumptions.customInjectionIntervalMeters ? length(project.assumptions.customInjectionIntervalMeters) : ''} onChange={(event) => updateAssumptions({ customInjectionIntervalMeters: Number(event.target.value) ? (unitSystem === 'imperial' ? Number(event.target.value) / 3.280839895 : Number(event.target.value)) : undefined })} /></td><td className="px-3 py-2 text-slate-500">blank</td><td className="px-3 py-2 text-xs text-slate-500">Optional custom injection interval in {lengthUnit}.</td></tr>
                  {dataLengthAssumption('dataLineWarningLengthMeters', 'Data line warning length', DEFAULT_ASSUMPTIONS.dataLineWarningLengthMeters ?? 3.6576, unitSystem === 'imperial' ? '12 ft' : '3.7 m', 'Warn when a single-ended data lead exceeds this length.')}
                  {dataLengthAssumption('dataLineMaxLengthMeters', 'Max data line length', DEFAULT_ASSUMPTIONS.dataLineMaxLengthMeters ?? 4.8768, unitSystem === 'imperial' ? '16 ft' : '4.9 m', 'Error when a single-ended data lead exceeds this length without a booster or differential receiver.')}
                </tbody>
              </PlanTable>
            </div>
          </div>
        )}
      </section>
    </div>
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
  const noLoad = instancePlan.directRunIds.length === 0 && instancePlan.fedDistroIds.length === 0 && instancePlan.fedStepDownIds.length === 0;

  return (
    <article className={`rounded-lg border p-4 ${hasProblem ? 'border-red-300 dark:border-red-800' : 'border-slate-200 dark:border-slate-800'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Power supply label" className={`${inputClass} w-40 font-semibold`} value={psu.label} onChange={(event) => updateProjectPsu(project.id, psu.id, { label: event.target.value })} />
        <PsuModelSelect aria-label="Power supply product" className="w-64" products={libraries.powerSupplies}
          value={psu.psuProductId} onPick={psuProductId => updateProjectPsu(project.id, psu.id, { psuProductId })} />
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
          {instancePlan.directRunIds.length === 0 && assignableRuns.length === 0 && <span className="text-xs text-slate-500">No strips in project</span>}
        </div>
      </div>

      {instancePlan.fedStepDownIds.length > 0 && (
        <div className="mt-3">
          <span className="text-xs font-medium text-slate-500">Feeds Step Down</span>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {instancePlan.fedStepDownIds.map((stepDownId) => {
              const stepDown = project.stepDowns?.find((candidate) => candidate.id === stepDownId);
              return <span key={stepDownId} className="rounded bg-teal-100 px-2 py-0.5 text-xs text-teal-800 dark:bg-teal-950 dark:text-teal-200">{stepDown?.label ?? stepDownId}</span>;
            })}
          </div>
        </div>
      )}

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
      {plan.powerPlan.psuInstancePlans.length === 0
        ? <p className="mt-3 text-sm text-slate-500">No power supplies added yet. Add one to assign strips to it directly, or feed a distribution board from it. Strips left unassigned are grouped automatically below.</p>
        : <div className="mt-4 grid gap-3 lg:grid-cols-2">{plan.powerPlan.psuInstancePlans.map(instancePlan => {
          const { psu, product } = instancePlan;
          const stage = plan.powerPlan.stepDownPlans.find(s => s.automatic && s.stepDown.psuInstanceId === psu.id);
          if (!stage) return <PsuInstanceCard key={psu.id} project={project} instancePlan={instancePlan} libraries={libraries} />;
          return <article key={psu.id} className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
            <h3 className="font-semibold">{psu.label} · {product?.modelNumber}</h3>
            <p className={instancePlan.overloaded ? 'text-red-600' : ''}>{instancePlan.totalWatts.toFixed(1)} W / {product?.wattage} W · {instancePlan.loadPercent.toFixed(1)}% load</p>
            <p>Step Down {stage.stepDown.label} &rarr; {stage.outputVoltage} V · {stage.deviceLabels.join(', ')}</p>
          </article>;
        })}</div>}
    </section>
  );
}
