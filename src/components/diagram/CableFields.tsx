import { useState } from 'react';
import { WIRE_SPECS } from '../../engine/constants';
import { feetToMeters, metersToFeet } from '../../engine/units';
import { useWorkspaceStore } from '../../store/useAppStore';
import type { Project, Run, UnitSystem } from '../../types/models';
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

export function RunGaugeOptions({ selected, auto }: { selected?: number; auto?: number }) {
  return <>
    <option value="">{selected === undefined && auto ? `Auto · ${auto} AWG` : 'Auto'}</option>
    {selected && !runGauges.includes(selected) && <option value={selected}>{selected} AWG</option>}
    {runGauges.map(awg => <option key={awg} value={awg}>{awg} AWG</option>)}
  </>;
}

export function CableGauge({ edge, project, run, className, ariaLabel = 'Cable gauge' }: FieldProps) {
  const store = useWorkspaceStore();
  const wire = edge.data.inputWire;
  const selected = run ? run.feedWireGaugeAwg : project.cableGauges?.[edge.id];
  const auto = run && !selected ? edge.data.gauge : wire?.autoAwg;
  return <select aria-label={ariaLabel} className={className} value={selected ?? ''} onChange={event => {
    const gauge = Number(event.target.value) || undefined;
    if (run) {
      store.getState().updateRun(project.id, run.id, { feedWireGaugeAwg: gauge });
    } else {
      const cableGauges = { ...project.cableGauges };
      if (gauge) cableGauges[edge.id] = gauge;
      else delete cableGauges[edge.id];
      store.getState().updateProject(project.id, { cableGauges });
    }
  }}>
    {run ? <RunGaugeOptions selected={selected} auto={auto} /> : <>
    <option value="">{auto ? `Auto · ${auto} AWG` : wire ? 'Auto' : 'Set AWG'}</option>
    {selected && !runGauges.includes(selected) && !otherGauges.includes(selected) && <option value={selected}>{selected} AWG</option>}
    {runGauges.map(awg => <option key={awg} value={awg}>{awg} AWG</option>)}
    <optgroup label="Other gauges (no drop estimate)">
      {otherGauges.map(awg => <option key={awg} value={awg}>{awg} AWG</option>)}
    </optgroup>
    </>}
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
