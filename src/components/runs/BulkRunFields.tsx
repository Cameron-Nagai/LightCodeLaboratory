import type { ReactNode } from 'react';
import { wireTable } from '../../engine/constants';
import { canLink, linkPatch } from '../../engine/runChains';
import { feetToMeters, formatWireGauge, metersToFeet } from '../../engine/units';
import type { Libraries, Project, Run, UnitSystem } from '../../types/models';
import { LibraryModelSelect } from '../LibraryModelSelect';
import { ControllerOptions } from '../controllers/ControllerOptions';
import { controllerPowerOptions } from '../power/ControllerPowerPicker';
import { receiverPowerOptions } from '../power/ReceiverPowerPicker';
import { RunCopperField } from './RunCopperField';

const input = 'min-w-0 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950';
const section = 'grid gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800';

interface Props {
  project: Project;
  libraries: Libraries;
  unitSystem: UnitSystem;
  updates: Partial<Run>;
  setUpdates: (patch: Partial<Run>) => void;
  points?: string;
  setPoints: (points?: string) => void;
  targetId?: string;
  ledId?: string;
}

export function BulkRunFields({ project, libraries, unitSystem, updates, setUpdates, points, setPoints, targetId, ledId }: Props) {
  const imperial = unitSystem === 'imperial';
  const unit = imperial ? 'ft' : 'm';
  function change(key: keyof Run, value: Run[keyof Run]) {
    setUpdates({ ...updates, [key]: value });
  }
  function field(key: keyof Run, label: string, control: ReactNode, initial?: Run[keyof Run]) {
    return <div className="grid items-center gap-2 sm:grid-cols-2">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={key in updates} onChange={event => {
          const next = { ...updates, [key]: initial };
          if (!event.target.checked) delete next[key];
          setUpdates(next);
        }} />{label}
      </label>
      <fieldset className="min-w-0" disabled={!(key in updates)}>{control}</fieldset>
    </div>;
  }
  function numeric(key: keyof Run, label: string, distance = false, placeholder = 'Product default', initial?: number) {
    const value = updates[key] as number | undefined;
    return field(key, label, <input type="number" aria-label={label} className={input} min="0" step="any"
      placeholder={placeholder} value={value === undefined ? '' : distance && imperial ? Number(metersToFeet(value).toFixed(6)) : value}
      onChange={e => change(key, e.target.value === '' ? undefined : distance && imperial ? feetToMeters(e.target.valueAsNumber) : e.target.valueAsNumber)} />, initial);
  }
  function choices(key: keyof Run, label: string, options: [string | number, string][]) {
    return field(key, label, <select aria-label={label} className={input} value={String(updates[key] ?? '')}
      onChange={e => change(key, options[e.target.selectedIndex][0] || undefined)}>
      {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
    </select>, options[0][0] || undefined);
  }
  const target = project.runs.find(run => run.id === targetId);
  const voltage = ('voltageOverride' in updates ? updates.voltageOverride : target?.voltageOverride)
    ?? libraries.leds.find(p => p.id === (ledId ?? target?.ledProductId))?.voltage;
  const sources: { label: string; patch: Partial<Run> }[] = [
    { label: 'Automatic / unassigned', patch: {} },
    { label: 'Disconnect power', patch: { powerDisconnected: true } },
    ...project.psus.map(p => ({ label: `PSU: ${p.label}`, patch: { psuInstanceId: p.id } })),
    ...project.distros.map(d => ({ label: `Distro: ${d.label}`, patch: { distroInstanceId: d.id } })),
    ...(project.stepDowns ?? []).map(s => ({ label: `Step down: ${s.label}`, patch: { powerStepDownId: s.id } })),
    ...receiverPowerOptions(project).map(r => ({ label: r.label, patch: { powerReceiverId: r.receiverId, receiverPowerOutput: r.output } })),
    ...controllerPowerOptions(project, libraries).map(c => ({ label: c.label, patch: { powerControllerId: c.controllerId, controllerPowerOutput: c.output } })),
    ...project.runs.filter(r => target && canLink(project.runs, r.id, target.id, 'powerFromRunId')
      && (r.voltageOverride ?? libraries.leds.find(p => p.id === r.ledProductId)?.voltage) === voltage)
      .map(r => ({ label: `Chain from ${r.name}`, patch: linkPatch('powerFromRunId', r.id) })),
  ];
  const resetPower: Partial<Run> = { ...linkPatch('powerFromRunId'), psuOutput: undefined };
  const sourceIndex = 'powerDisconnected' in updates ? sources.findIndex(({ patch }) =>
    Object.keys(resetPower).every(k => updates[k as keyof Run] === patch[k as keyof Run])) : -1;
  return <>
    <section className={section}>
      <h3 className="text-sm font-semibold">Strip details & sizing</h3>
      {field('name', 'Strip name', <input className={input} aria-label="Strip name" value={updates.name ?? ''} placeholder="Same name for all" onChange={e => change('name', e.target.value)} />, '')}
      {field('notes', 'Notes', <textarea className={input} aria-label="Notes" value={updates.notes ?? ''} placeholder="Blank clears notes" onChange={e => change('notes', e.target.value || undefined)} />)}
      {choices('ledTypeOverride', 'LED type', [['', 'Product default'], ['strip', 'Strip'], ['pixel_string', 'Pixel string'], ['bullet_node', 'Bullet node'], ['fixture', 'Fixture'], ['matrix_panel', 'Matrix panel']])}
      {choices('voltageOverride', 'Voltage', [['', 'Product default'], [5, '5 V'], [12, '12 V'], [24, '24 V'], [48, '48 V']])}
      {numeric('pixelsPerMeterOverride', 'Pixels per meter')}
      {numeric('ledsPerPixelOverride', 'LEDs per pixel')}
      {field('stripCopperOzOverride', 'Copper weight (strips only)',
        <RunCopperField override={updates.stripCopperOzOverride} onChange={value => change('stripCopperOzOverride', value)} />)}
      {choices('inputMode', 'Sizing mode', [['length', 'By length'], ['pixels', 'By pixel count']])}
      {numeric('lengthMeters', `Strip length (${unit})`, true, 'Enter length', 0)}
      {numeric('pixelCount', 'Pixel count', false, 'Enter pixels', 0)}
      <p className="text-xs text-slate-500">Check sizing mode to switch how strips are measured. Otherwise each strip keeps its current mode.</p>
    </section>
    <section className={section}>
      <h3 className="text-sm font-semibold">Wiring & injection</h3>
      {numeric('feedWireLengthMeters', `Feed run length (${unit})`, true, 'Enter length', 0)}
      {numeric('dataWireLengthMeters', `Data wire length (${unit})`, true, 'Same as feed')}
      {choices('feedWireGaugeAwg', 'Feed wire gauge', [['', 'Auto'], ...wireTable(project.assumptions.wireStandard).map<[string | number, string]>(w => [w.awg, formatWireGauge(w.awg)])])}
      {choices('injectionModeOverride', 'Injection mode', [['', 'Project default'], ['auto_voltage_drop', 'Auto voltage drop'], ['common_rule', 'Common pixel rule'], ['custom_interval', 'Custom interval'], ['manual', 'Manual points only']])}
      {numeric('customInjectionIntervalPixels', 'Interval (pixels)', false, 'Clear interval')}
      {numeric('customInjectionIntervalMeters', `Interval (${unit})`, true, 'Clear interval')}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={points !== undefined} onChange={e => setPoints(e.target.checked ? '' : undefined)} />Replace manual injection points ({unit})</label>
      {points !== undefined && <input className={input} aria-label="Manual injection positions" placeholder="Comma-separated distances from start; blank clears all" value={points} onChange={e => setPoints(e.target.value)} />}
    </section>
    <section className={section}>
      <h3 className="text-sm font-semibold">Power & controller preferences</h3>
      <label className="text-sm">Power source
        <select className={input} value={sourceIndex} onChange={e => {
          const next = { ...updates };
          for (const key of Object.keys(resetPower) as (keyof Run)[]) delete next[key];
          const source = sources[Number(e.target.value)];
          setUpdates(source ? { ...next, ...resetPower, ...source.patch } : next);
        }}>
          <option value={-1}>{updates.powerFromRunId ? 'Invalid chain - choose a source' : 'Leave unchanged'}</option>
          {updates.powerFromRunId && sourceIndex === -1 && <option value={-2}>Cancel chain edit</option>}
          {sources.map((source, i) => <option key={i} value={i}>{source.label}</option>)}
        </select>
      </label>
      {choices('dataFromRunId', 'Data chain', [['', 'Unlink upstream strip'], ...project.runs.filter(r => target && canLink(project.runs, r.id, target.id, 'dataFromRunId')).map(r => [r.id, r.name] as [string, string])])}
      <p className="text-xs text-slate-500">Select one strip to connect a data or power chain. Power source replaces any existing power chain.</p>
      {field('preferredControllerId', 'Preferred controller', <LibraryModelSelect kind="controller" aria-label="Preferred controller" className={input} value={updates.preferredControllerId ?? ''} onPick={v => change('preferredControllerId', v || undefined)}>
        <option value="">No override</option><ControllerOptions controllers={libraries.controllers} />
      </LibraryModelSelect>)}
      {field('preferredPsuId', 'Preferred PSU', <LibraryModelSelect kind="psu" aria-label="Preferred PSU" className={input} value={updates.preferredPsuId ?? ''} onPick={v => change('preferredPsuId', v || undefined)}>
        <option value="">No override</option>{libraries.powerSupplies.map(p => <option key={p.id} value={p.id}>{p.modelNumber} · {p.voltage} V</option>)}
      </LibraryModelSelect>)}
      {field('psuGroupId', 'Manual PSU group ID', <input className={input} aria-label="Manual PSU group ID" placeholder="Blank clears group" value={updates.psuGroupId ?? ''} onChange={e => change('psuGroupId', e.target.value || undefined)} />)}
    </section>
  </>;
}
