import { useState } from 'react';
import { parseWireGauge, wireTable, WIRE_SPECS } from '../../engine/constants';
import { editableInjectionGauges } from '../../engine/powerPlan';
import { injectionGauge } from '../../engine/powerNetwork';
import { feetToMeters, formatWireGauge, metersToFeet } from '../../engine/units';
import { useWorkspaceStore } from '../../store/useAppStore';
import type { Project, Run, UnitSystem, WireGauge, WireStandard } from '../../types/models';
import type { CableEdge } from './editorGraph';

interface FieldProps {
  edge: CableEdge;
  project: Project;
  run?: Run;
  className: string;
  ariaLabel?: string;
}

const runGauges = WIRE_SPECS.map(w => w.awg);
const otherGauges = Array.from({ length: 32 }, (_, i) => i + 1).filter(awg => !runGauges.includes(awg));

export function PwmLeadReading({ edge }: { edge: CableEdge }) {
  const wire = edge.data.inputWire;
  if (!wire) return <p className="text-xs">Connect the first strip to a PWM decoder to estimate this cable.</p>;
  const end = wire.endVoltage;
  return <div className="space-y-0.5 text-xs tabular-nums">
    <div>{wire.voltage} V decoder · {wire.amps.toFixed(2)} A {wire.amps ? 'on-pulse' : '(PWM off)'}</div>
    {wire.drop !== undefined && <>
      <div>{wire.drop.toFixed(3)} V drop ({wire.dropPercent?.toFixed(2)}%)</div>
      {end === undefined ? <div>Check upstream lengths and gauges for voltage at LED.</div>
        : <strong>{end < 0 ? 'Voltage out of range' : `${end.toFixed(2)} V at LED`}</strong>}
    </>}
    {wire.warning && <div className="text-amber-700 dark:text-amber-300">{wire.warning}</div>}
    {wire.amps > 0 && edge.data.lengthMeters === undefined && <div>Enter one-way length to estimate drop.</div>}
  </div>;
}

export function RunGaugeOptions({ selected, auto, standard, extra = false, placeholder = 'Auto' }: {
  selected?: WireGauge; auto?: WireGauge; standard?: WireStandard; extra?: boolean; placeholder?: string;
}) {
  const gauges = wireTable(standard).map(spec => spec.awg);
  const others = extra && standard !== 'metric' ? otherGauges : [];
  return <>
    <option value="">{auto && (extra || selected === undefined) ? `Auto · ${formatWireGauge(auto)}` : placeholder}</option>
    {selected && !gauges.includes(selected) && !(typeof selected === 'number' && others.includes(selected)) &&
      <option value={selected}>{formatWireGauge(selected)} (manual)</option>}
    {gauges.map(awg => <option key={awg} value={awg}>{formatWireGauge(awg)}</option>)}
    {!!others.length && <optgroup label="Other gauges (no drop estimate)">
      {others.map(awg => <option key={awg} value={awg}>{formatWireGauge(awg)}</option>)}
    </optgroup>}
  </>;
}

export function CableGauge({ edge, project, run, className, ariaLabel = 'Cable gauge' }: FieldProps) {
  const store = useWorkspaceStore();
  const wire = edge.data.inputWire;
  const key = edge.data.injectionKey;
  const selected = run ? (key === undefined ? run.feedWireGaugeAwg : injectionGauge(run, key)) : project.cableGauges?.[edge.id];
  const auto = run && selected === undefined ? edge.data.gauge : wire?.autoAwg;
  return <select aria-label={ariaLabel} className={className} value={selected ?? ''} onChange={event => {
    const gauge = parseWireGauge(event.target.value);
    if (run && key !== undefined) {
      const { updateRun, libraries } = store.getState();
      const injectionGaugesAwg = editableInjectionGauges(run, project, libraries);
      if (gauge === undefined) delete injectionGaugesAwg[key];
      else injectionGaugesAwg[key] = gauge;
      updateRun(project.id, run.id, { injectionGaugesAwg });
    } else if (run) {
      store.getState().updateRun(project.id, run.id, { feedWireGaugeAwg: gauge });
    } else {
      const cableGauges = { ...project.cableGauges };
      if (gauge) cableGauges[edge.id] = gauge;
      else delete cableGauges[edge.id];
      store.getState().updateProject(project.id, { cableGauges });
    }
  }}>
    <RunGaugeOptions selected={selected} auto={auto} standard={project.assumptions.wireStandard} extra={!run}
      placeholder={run || wire ? 'Auto' : 'Set gauge'} />
  </select>;
}

export function CableLength({ edge, project, run, className, ariaLabel, unitSystem }: FieldProps & { unitSystem: UnitSystem }) {
  const store = useWorkspaceStore();
  const [draft, setDraft] = useState<string>();
  const { kind, injectionKey, inheritedMeters } = edge.data;
  const explicitMeters = kind === 'negative' ? project.cableLengthsMeters?.[edge.id] : edge.data.explicitMeters;
  const imperial = unitSystem === 'imperial';
  const display = (meters: number) => Number((imperial ? metersToFeet(meters) : meters).toFixed(3));
  return <input aria-label={ariaLabel} type="number" min="0" step="any" className={className}
    value={draft ?? (explicitMeters === undefined ? '' : display(explicitMeters))}
    placeholder={inheritedMeters === undefined ? 'Not set' : `Feed: ${display(inheritedMeters)}`}
    onBlur={() => setDraft(undefined)}
    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
    onChange={event => {
      const { value, valueAsNumber } = event.currentTarget;
      setDraft(value);
      const meters = value === '' ? undefined : imperial ? feetToMeters(valueAsNumber) : valueAsNumber;
      if (meters !== undefined && (!Number.isFinite(meters) || meters < 0)) return;
      const { updateProject, updateRun } = store.getState();
      if (kind === 'data') {
        updateRun(project.id, edge.target.slice('run:'.length), { dataWireLengthMeters: meters });
      } else if (run && injectionKey !== undefined) {
        const injectionLengthsMeters = { ...run.injectionLengthsMeters };
        if (meters === undefined) delete injectionLengthsMeters[injectionKey];
        else injectionLengthsMeters[injectionKey] = meters;
        updateRun(project.id, run.id, { injectionLengthsMeters });
      } else if (run) {
        updateRun(project.id, run.id, { feedWireLengthMeters: meters ?? 0 });
      } else {
        const cableLengthsMeters = { ...project.cableLengthsMeters };
        if (meters === undefined) delete cableLengthsMeters[edge.id];
        else cableLengthsMeters[edge.id] = meters;
        updateProject(project.id, { cableLengthsMeters });
      }
    }} />;
}
