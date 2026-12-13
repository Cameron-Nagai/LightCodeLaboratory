import { useEffect } from 'react';
import { BaseEdge, getBezierPath, Position, type EdgeProps } from '@xyflow/react';
import { Trash2, X } from 'lucide-react';
import { WIRE_SPECS } from '../../engine/constants';
import { feetToMeters, metersToFeet } from '../../engine/units';
import { useAppStore } from '../../store/useAppStore';
import type { Project, UnitSystem } from '../../types/models';
import { disconnectCable, wireColors, type CableEdge, type HardwareNode } from './editorGraph';

export function CablePath(props: EdgeProps<CableEdge>) {
  const { sourceX, targetX, sourceY, targetY, targetPosition, label, style, selected, data } = props;
  // A short straight tail keeps gauge badges aligned at the destination, away from crossings.
  const top = targetPosition === Position.Top;
  const tail = top ? 32 : Math.abs(sourceY - targetY) < 10 && sourceX < targetX ? (targetX - sourceX) / 2 : 32;
  const x = targetX - (top ? 0 : tail);
  const y = targetY - (top ? tail : 0);
  const [curve] = getBezierPath({ ...props, targetX: x, targetY: y });
  const color = wireColors[data.kind];
  const lines = [label, data.lengthLabel].filter(Boolean);
  const width = 46;
  const height = lines.length === 2 ? 26 : 15;
  return <>
    <BaseEdge path={`${curve} L${targetX},${targetY}`} style={style} interactionWidth={props.interactionWidth} />
    {lines.length > 0 && <g className="cable-badge" transform={`translate(${x},${y + (top ? 5 : 0)})`}>
      <rect x={-width / 2} y={-height / 2} width={width} height={height} rx="5" stroke={color} strokeOpacity={selected ? 1 : 0.45} />
      {lines.map((text, i) => <text key={i} y={3.2 + (i - (lines.length - 1) / 2) * 11} textAnchor="middle"
        fontFamily="monospace" fontSize="9.5" fontWeight={i ? '400' : '600'}
        textLength={String(text).length > 7 ? 40 : undefined} lengthAdjust="spacingAndGlyphs">{text}</text>)}
    </g>}
  </>;
}

interface Props {
  project: Project;
  unitSystem: UnitSystem;
  edge: CableEdge;
  source: HardwareNode['data'];
  target: HardwareNode['data'];
  close: () => void;
}

export function CableInspector({ project, unitSystem, edge, source, target, close }: Props) {
  const store = useAppStore.getState();
  const cable = edge.data;
  const run = cable.runFeed ? project.runs.find(r => r.id === cable.runFeed) : undefined;
  const imperial = unitSystem === 'imperial';
  const display = (meters: number) => Number((imperial ? metersToFeet(meters) : meters).toFixed(3));
  function setLength(value: string) {
    const meters = value === '' ? undefined : imperial ? feetToMeters(Number(value)) : Number(value);
    if (meters !== undefined && (!Number.isFinite(meters) || meters < 0)) return;
    if (cable.kind === 'data') {
      store.updateRun(project.id, target.key, { dataWireLengthMeters: meters });
    } else if (run && cable.injectionPixel !== undefined) {
      const injectionLengthsMeters = { ...run.injectionLengthsMeters };
      if (meters === undefined) delete injectionLengthsMeters[cable.injectionPixel];
      else injectionLengthsMeters[cable.injectionPixel] = meters;
      store.updateRun(project.id, run.id, { injectionLengthsMeters });
    } else if (run) {
      store.updateRun(project.id, run.id, { feedWireLengthMeters: meters ?? 0 });
    } else {
      const cableLengthsMeters = { ...project.cableLengthsMeters };
      if (meters === undefined) delete cableLengthsMeters[edge.id];
      else cableLengthsMeters[edge.id] = meters;
      store.updateProject(project.id, { cableLengthsMeters });
    }
  }
  const remove = () => {
    disconnectCable(store, project, target, cable);
    close();
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
      if (event.target instanceof HTMLElement && event.target.closest('input,select,textarea,[contenteditable]')) return;
      if ((event.key === 'Delete' || event.key === 'Backspace') && !event.repeat) {
        event.preventDefault();
        remove();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  function setGauge(value: string) {
    if (run) {
      store.updateRun(project.id, run.id, { feedWireGaugeAwg: Number(value) || undefined });
    } else {
      const cableGauges = { ...project.cableGauges };
      if (value) cableGauges[edge.id] = Number(value);
      else delete cableGauges[edge.id];
      store.updateProject(project.id, { cableGauges });
    }
  }
  const description = cable.injectionPixel !== undefined ? `Injection at pixel ${cable.injectionPixel}`
    : cable.kind === 'rj45' ? `RJ45 ${cable.output} · Cat cable` : cable.kind === 'data' ? `Data · Port ${cable.output}` : cable.kind === 'ac' ? 'AC mains' : `Power · Output ${cable.output}`;
  return <div aria-label="Cable properties" role="region" className="absolute inset-x-2 top-2 z-10 mx-auto flex w-fit max-w-[96%] flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-xl dark:border-slate-600 dark:bg-slate-900">
    <div className="min-w-0">
      <div className="font-semibold" style={{ color: wireColors[cable.kind] }}>{description}</div>
      <div className="max-w-72 truncate">{source.label} → {target.label}</div>
      {run && <div className="mt-1 text-[10px] text-slate-500">Gauge applies to all feeds on this run.</div>}
      {run && cable.injectionPixel === undefined && (target.inputCount ?? 0) > 1 &&
        <div className="text-[10px] text-amber-600">Removing the main feed disconnects its injections too.</div>}
    </div>
    <label className="flex flex-col gap-1 font-medium">
      Cable length ({imperial ? 'ft' : 'm'})
      <input type="number" step="any" min="0" className="w-32 rounded-md border border-slate-300 bg-white p-2 dark:border-slate-600 dark:bg-slate-800"
        defaultValue={cable.explicitMeters === undefined ? '' : display(cable.explicitMeters)}
        placeholder={cable.inheritedMeters === undefined ? 'Not set' : `Feed: ${display(cable.inheritedMeters)}`}
        onChange={event => setLength(event.target.value)}
        onBlur={event => { event.target.value = cable.explicitMeters === undefined ? '' : String(display(cable.explicitMeters)); }} />
    </label>
    {cable.kind !== 'rj45' && <select aria-label="Cable gauge" className="rounded-md border border-slate-300 bg-white p-2 dark:border-slate-600 dark:bg-slate-800"
      value={(run ? run.feedWireGaugeAwg : cable.gauge) ?? ''} onChange={event => setGauge(event.target.value)}>
      <option value="">{run ? `Auto · ${cable.gauge} AWG` : 'Set AWG'}</option>
      {(run ? WIRE_SPECS.map(w => w.awg) : Array.from({ length: 32 }, (_, i) => i + 1)).map(awg => <option key={awg} value={awg}>{awg} AWG</option>)}
    </select>}
    <button className="flex items-center gap-1 rounded-md bg-red-50 p-2 font-semibold text-red-600 dark:bg-red-950 dark:text-red-300" onClick={remove}>
      <Trash2 size={14}/>Delete cable
    </button>
    <button aria-label="Close cable properties" onClick={close}><X size={15}/></button>
  </div>;
}
