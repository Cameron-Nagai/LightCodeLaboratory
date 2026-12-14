import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import { PIXEL_WATTAGE_PRESETS } from '../../engine/constants';
import { calculateRunLoad, resolveEffectiveLedProduct, type RunLoad } from '../../engine/load';
import type { PatchEntry } from '../../engine/dataPlan';
import { controllerOutputs } from '../../engine/receivers';
import { RunControllerPreference } from '../controllers/AutoControllerPreferences';
import { feetToMeters, metersToFeet } from '../../engine/units';
import { useAppStore } from '../../store/useAppStore';
import { LedProductPicker } from './LedProductPicker';
import { RunChainFields } from './RunChainFields';
import { RunPreferredPsuControl } from '../power/AutoPsuPreferences';
import { ReceiverPowerPicker, receiverPowerOptions } from '../power/ReceiverPowerPicker';
import { ManualInjectionPoints } from './ManualInjectionPoints';
import type { FeedPosition, RunInjectionMode, LedType, Libraries, Project, Run, UnitSystem, Voltage, WattageMode } from '../../types/models';

export type SectionId = 'general' | 'spec' | 'power' | 'wiring' | 'assignment';

export interface RunInlineEditorProps {
  project: Project;
  run: Run;
  libraries: Libraries;
  unitSystem: UnitSystem;
  load?: RunLoad;
  patch?: PatchEntry;
  onQuickAddController?: () => void;
  defaultOpenSections?: SectionId[];
}

const inputClass = 'w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-xs text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
const labelClass = 'block text-[10px] font-semibold uppercase tracking-wide text-slate-500';
const sectionOrder: SectionId[] = ['general', 'spec', 'power', 'wiring', 'assignment'];

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <label htmlFor={htmlFor} className={labelClass}>
      <span className="mb-0.5 block truncate" title={label}>{label}</span>
      {children}
    </label>
  );
}

function Section({ id, title, summary, open, onToggle, action, children }: {
  id: string;
  title: string;
  summary: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-lg border border-sky-200 bg-sky-50/50 dark:border-sky-900 dark:bg-sky-950/20" onClick={(event) => event.stopPropagation()}>
      <div className="flex items-center gap-1">
        <button type="button" aria-expanded={open} aria-controls={id} className="flex min-w-0 flex-1 items-center gap-1.5 px-2.5 py-2 text-left" onClick={onToggle}>
          {open ? <ChevronDown size={14} className="shrink-0 text-slate-500" /> : <ChevronRight size={14} className="shrink-0 text-slate-500" />}
          <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">{title}</span>
          {!open && <span className="min-w-0 truncate text-[11px] text-slate-500 dark:text-slate-400">{summary}</span>}
        </button>
        {action && <div className="shrink-0 pr-2">{action}</div>}
      </div>
      {open && <div id={id} className="border-t border-sky-200/70 p-2.5 dark:border-sky-900/70">{children}</div>}
    </section>
  );
}

export function RunInlineEditor({ project, run, libraries, unitSystem, load, patch, onQuickAddController, defaultOpenSections = [] }: RunInlineEditorProps) {
  const updateRun = useAppStore((state) => state.updateRun);
  const [openSections, setOpenSections] = useState<Record<SectionId, boolean>>(() => ({
    general: defaultOpenSections.includes('general'),
    spec: defaultOpenSections.includes('spec'),
    power: defaultOpenSections.includes('power'),
    wiring: defaultOpenSections.includes('wiring'),
    assignment: defaultOpenSections.includes('assignment'),
  }));

  const baseLed = libraries.leds.find((product) => product.id === run.ledProductId);
  const led = useMemo(() => baseLed ? resolveEffectiveLedProduct(run, baseLed) : undefined, [run, baseLed]);
  const calculatedLoad = useMemo(() => baseLed ? calculateRunLoad(run, baseLed) : undefined, [run, baseLed]);
  const effectiveLoad = load ?? calculatedLoad;
  const unitLabel = unitSystem === 'imperial' ? 'ft' : 'm';
  const toInput = (meters: number) => unitSystem === 'imperial' ? metersToFeet(meters) : meters;
  const fromInput = (value: number) => unitSystem === 'imperial' ? feetToMeters(value) : value;
  const round = (value: number, digits = 2) => Number(value.toFixed(digits));
  const update = (updates: Partial<Run>) => updateRun(project.id, run.id, updates);
  const hasSpecOverrides = Boolean(run.ledTypeOverride || run.voltageOverride || run.pixelsPerMeterOverride || run.ledsPerPixelOverride);
  const setOverride = <K extends 'ledTypeOverride' | 'voltageOverride' | 'pixelsPerMeterOverride' | 'ledsPerPixelOverride'>(field: K, value: NonNullable<Run[K]>, productValue: NonNullable<Run[K]>) => {
    update({ [field]: value === productValue ? undefined : value });
  };
  const assignmentValue = run.dataDisconnected ? 'off' : run.controllerInstanceId && run.controllerPort ? `${run.controllerInstanceId}:${run.controllerPort}` : run.controllerInstanceId ? `manual:${run.controllerInstanceId}` : 'auto';
  const autoControllersOff = project.assumptions.autoControllerEnabled === false;
  const assignedController = run.controllerInstanceId ? project.controllers.find((controller) => controller.id === run.controllerInstanceId) : undefined;
  const dataSource = project.runs.find((r) => r.id === run.dataFromRunId);
  const powerSource = project.runs.find((r) => r.id === run.powerFromRunId);
  const assignmentSummary = dataSource ? `Data from ${dataSource.name}` : run.dataDisconnected ? 'Data disconnected' : run.controllerInstanceId && run.controllerPort
    ? `${assignedController?.label ?? 'Controller'} P${run.controllerPort}`
    : run.controllerInstanceId
      ? `${assignedController?.label ?? 'Controller'} — no port chosen`
      : patch?.controllerLabel && patch.port ? `Auto (${patch.controllerLabel} P${patch.port})` : autoControllersOff ? 'Unassigned (manual only)' : 'Auto-assign';
  const psuLabel = powerSource ? `Power from ${powerSource.name}` : run.powerDisconnected ? 'Power disconnected' : run.psuInstanceId ? project.psus.find((psu) => psu.id === run.psuInstanceId)?.label : undefined;
  const distroLabel = run.distroInstanceId ? project.distros.find((distro) => distro.id === run.distroInstanceId)?.label : undefined;
  const receiverPowerLabel = run.powerReceiverId
    ? (() => {
        const owner = project.controllers.find((controller) => (controller.receivers ?? []).some((receiver) => receiver.id === run.powerReceiverId));
        const board = owner?.receivers?.find((receiver) => receiver.id === run.powerReceiverId);
        return board ? `${board.label} P${run.receiverPowerOutput ?? 1}` : undefined;
      })()
    : undefined;
  const wattageModeLabel = run.wattageMode === 'product_default' ? 'Product default' : run.wattageMode === 'preset' ? 'Preset' : 'Custom';
  const sizingSummary = run.inputMode === 'length'
    ? `${round(toInput(run.lengthMeters))} ${unitLabel}`
    : `${run.pixelCount} px`;
  const injectionSummary = run.injectionModeOverride ? ` · ${run.injectionModeOverride.replace(/_/g, ' ')}` : '';
  const wiringSummary = `${run.feedPosition} · ${round(toInput(run.feedWireLengthMeters))} ${unitLabel}${run.feedWireGaugeAwg ? ` · ${run.feedWireGaugeAwg} AWG` : ''}${injectionSummary}`;

  const toggleSection = (section: SectionId) => setOpenSections((current) => ({ ...current, [section]: !current[section] }));
  const setAllSections = (open: boolean) => setOpenSections({ general: open, spec: open, power: open, wiring: open, assignment: open });
  const allOpen = sectionOrder.every((section) => openSections[section]);

  return (
    <div className="mt-3 space-y-2" onClick={(event) => event.stopPropagation()}>
      <div className="flex justify-end">
        <button type="button" className="rounded border border-slate-300 px-2 py-1 text-[10px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800" onClick={() => setAllSections(!allOpen)}>
          {allOpen ? 'Minimize all' : 'Expand all'}
        </button>
      </div>

      <Section id={`run-${run.id}-general`} title="General & Product" summary={`${baseLed?.name ?? 'Missing LED product'}${run.group ? ` · ${run.group}` : ''}`} open={openSections.general} onToggle={() => toggleSection('general')}>
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Run name" htmlFor={`run-name-${run.id}`}>
            <input id={`run-name-${run.id}`} className={inputClass} value={run.name} onChange={(event) => update({ name: event.target.value })} />
          </Field>
          <Field label="Group tag" htmlFor={`run-group-${run.id}`}>
            <input id={`run-group-${run.id}`} className={inputClass} value={run.group ?? ''} onChange={(event) => update({ group: event.target.value || undefined })} />
          </Field>
          <div className="sm:col-span-2">
            <label className={`${labelClass} mb-1`} htmlFor={`led-product-${run.id}`}>LED product</label>
            <LedProductPicker id={`led-product-${run.id}`} ariaLabel="LED product" leds={libraries.leds} value={run.ledProductId} onChange={(ledProductId) => update({ ledProductId })} />
          </div>
          <div className="sm:col-span-2">
            <Field label="Notes" htmlFor={`run-notes-${run.id}`}>
              <textarea id={`run-notes-${run.id}`} className={`${inputClass} min-h-16`} value={run.notes ?? ''} onChange={(event) => update({ notes: event.target.value })} />
            </Field>
          </div>
        </div>
      </Section>

      <Section
        id={`run-${run.id}-spec`}
        title="LED Spec & Sizing"
        summary={(
          <>
            {led?.voltage ?? '?'}V · {led?.type.replace(/_/g, ' ') ?? 'unknown'} · {sizingSummary}
            {hasSpecOverrides && <span className="ml-1 rounded-full bg-sky-600 px-1.5 py-0.5 text-[9px] font-medium text-white">custom</span>}
          </>
        )}
        open={openSections.spec}
        onToggle={() => toggleSection('spec')}
        action={hasSpecOverrides ? (
          <button type="button" className="inline-flex items-center gap-1 rounded border border-sky-300 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 hover:bg-sky-100 dark:border-sky-800 dark:text-sky-300 dark:hover:bg-sky-950" onClick={() => update({ ledTypeOverride: undefined, voltageOverride: undefined, pixelsPerMeterOverride: undefined, ledsPerPixelOverride: undefined })}>
            <RotateCcw size={10} />Reset specs
          </button>
        ) : undefined}
      >
        {baseLed && led ? (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Field label="Type" htmlFor={`type-${run.id}`}>
                <select id={`type-${run.id}`} className={inputClass} value={led.type} onChange={(event) => setOverride('ledTypeOverride', event.target.value as LedType, baseLed.type)}>
                  <option value="strip">strip</option><option value="pixel_string">pixel string</option><option value="bullet_node">bullet node</option><option value="fixture">fixture</option><option value="matrix_panel">matrix panel</option>
                </select>
              </Field>
              <Field label="Voltage" htmlFor={`voltage-${run.id}`}>
                <select id={`voltage-${run.id}`} className={inputClass} value={led.voltage} onChange={(event) => setOverride('voltageOverride', Number(event.target.value) as Voltage, baseLed.voltage)}>
                  <option value="5">5V</option><option value="12">12V</option><option value="24">24V</option><option value="48">48V</option>
                </select>
              </Field>
              <Field label="Px / m" htmlFor={`density-${run.id}`}>
                <input id={`density-${run.id}`} type="number" min="0.1" step="any" className={inputClass} value={led.pixelsPerUnit} onChange={(event) => {
                  const value = Number(event.target.value);
                  if (value > 0) setOverride('pixelsPerMeterOverride', value, baseLed.pixelsPerUnit);
                }} />
              </Field>
              <Field label="LEDs / px" htmlFor={`leds-per-pixel-${run.id}`}>
                <input id={`leds-per-pixel-${run.id}`} type="number" min="1" step="1" className={inputClass} value={led.ledsPerPixel ?? 1} onChange={(event) => {
                  const value = Math.round(Number(event.target.value));
                  if (value > 0) setOverride('ledsPerPixelOverride', value, baseLed.ledsPerPixel ?? 1);
                }} />
              </Field>
            </div>
            <div>
              <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-slate-500">Input mode</span>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Input mode">
                <button type="button" className={`rounded px-2 py-1 text-xs ${run.inputMode === 'length' ? 'bg-sky-600 text-white' : 'bg-slate-100 dark:bg-slate-800'}`} onClick={() => update({ inputMode: 'length', lengthMeters: run.lengthMeters || 5 })}>By Length ({unitLabel})</button>
                <button type="button" className={`rounded px-2 py-1 text-xs ${run.inputMode === 'pixels' ? 'bg-sky-600 text-white' : 'bg-slate-100 dark:bg-slate-800'}`} onClick={() => update({ inputMode: 'pixels' })}>By Pixel Count</button>
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {run.inputMode === 'length' ? (
                <Field label={`Length (${unitLabel})`} htmlFor={`length-${run.id}`}>
                  <input id={`length-${run.id}`} type="number" min="0" step="any" className={inputClass} value={round(toInput(run.lengthMeters))} onChange={(event) => {
                    const value = Number(event.target.value);
                    if (value >= 0) update({ lengthMeters: fromInput(value) });
                  }} />
                </Field>
              ) : (
                <Field label="Pixel count" htmlFor={`pixel-count-${run.id}`}>
                  <input id={`pixel-count-${run.id}`} type="number" min="0" step="1" className={inputClass} value={run.pixelCount} onChange={(event) => {
                    const value = Math.round(Number(event.target.value));
                    if (value >= 0) update({ pixelCount: value });
                  }} />
                </Field>
              )}
              <div className="rounded bg-white p-2 text-xs tabular-nums dark:bg-slate-900">
                <span className="block text-[10px] uppercase tracking-wide text-slate-500">Calculated counterpart</span>
                <strong>{run.inputMode === 'length' ? `${effectiveLoad?.pixels ?? 0} px` : `${round(toInput(effectiveLoad?.lengthMeters ?? 0))} ${unitLabel}`}</strong>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 text-[11px] tabular-nums">
              <span className="rounded-full bg-white px-2 py-1 dark:bg-slate-900">LEDs/m: <strong>{(led.pixelsPerUnit * (led.ledsPerPixel ?? 1)).toFixed(1)}</strong></span>
              <span className="rounded-full bg-white px-2 py-1 dark:bg-slate-900">Total LEDs: <strong>{effectiveLoad?.totalLeds ?? 0}</strong></span>
              {hasSpecOverrides && <span className="rounded-full bg-sky-600 px-2 py-1 font-medium text-white">custom</span>}
            </div>
          </div>
        ) : <p className="text-xs text-slate-500">Select an LED product.</p>}
      </Section>

      <Section id={`run-${run.id}-power`} title="Power & Brightness" summary={`${run.brightnessCapPercent}% · ${wattageModeLabel}`} open={openSections.power} onToggle={() => toggleSection('power')}>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor={`brightness-${run.id}`} className={labelClass}><span className="mb-0.5 block">Brightness cap</span></label>
            <div className="flex items-center gap-2">
              <input id={`brightness-${run.id}`} type="range" min="1" max="100" className="min-w-0 flex-1" value={run.brightnessCapPercent} onChange={(event) => update({ brightnessCapPercent: Number(event.target.value) })} />
              <input aria-label="Brightness percent" type="number" min="1" max="100" className={`${inputClass} w-20`} value={run.brightnessCapPercent} onChange={(event) => update({ brightnessCapPercent: Math.min(100, Math.max(1, Number(event.target.value))) })} />
            </div>
          </div>
          <Field label="Wattage mode" htmlFor={`wattage-mode-${run.id}`}>
            <select id={`wattage-mode-${run.id}`} className={inputClass} value={run.wattageMode} onChange={(event) => update({ wattageMode: event.target.value as WattageMode })}>
              <option value="product_default">Product default</option>
              <option value="preset">Pixel wattage preset</option>
              <option value="custom">Custom W/pixel</option>
            </select>
          </Field>
          <div className="rounded bg-white p-2 text-xs tabular-nums dark:bg-slate-900">
            <span className="block text-[10px] uppercase tracking-wide text-slate-500">W/pixel</span>
            <strong>{(effectiveLoad?.effectiveWattsPerPixel ?? 0).toFixed(2)} W/px</strong>
          </div>
          {run.wattageMode === 'preset' && (
            <Field label="Wattage preset" htmlFor={`wattage-preset-${run.id}`}>
              <select id={`wattage-preset-${run.id}`} className={inputClass} value={run.wattagePresetId ?? ''} onChange={(event) => update({ wattagePresetId: event.target.value || undefined })}>
                <option value="">Select preset…</option>
                {Object.values(PIXEL_WATTAGE_PRESETS).map((preset) => <option key={preset.id} value={preset.id}>{preset.label} — {preset.wattsPerPixel} W/px</option>)}
              </select>
            </Field>
          )}
          {run.wattageMode === 'custom' && (
            <Field label="Custom W/pixel" htmlFor={`custom-watts-${run.id}`}>
              <input id={`custom-watts-${run.id}`} type="number" min="0" step="0.01" className={inputClass} value={run.customWattsPerPixel ?? ''} onChange={(event) => update({ customWattsPerPixel: event.target.value === '' ? undefined : Number(event.target.value) })} />
            </Field>
          )}
        </div>
      </Section>

      <Section id={`run-${run.id}-wiring`} title="Wiring & Injection" summary={wiringSummary} open={openSections.wiring} onToggle={() => toggleSection('wiring')}>
        <div className="mb-2"><ManualInjectionPoints run={run} load={effectiveLoad} unitSystem={unitSystem} onChange={update} /></div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Feed position" htmlFor={`feed-position-${run.id}`}>
            <select id={`feed-position-${run.id}`} className={inputClass} value={run.feedPosition} onChange={(event) => update({ feedPosition: event.target.value as FeedPosition })}>
              <option value="start">Start</option><option value="end">End</option><option value="center">Center</option><option value="both">Both ends</option>
            </select>
          </Field>
          <Field label={`Feed wire length (${unitLabel})`} htmlFor={`feed-wire-${run.id}`}>
            <input id={`feed-wire-${run.id}`} type="number" min="0" step="any" className={inputClass} value={round(toInput(run.feedWireLengthMeters))} onChange={(event) => {
              const value = Number(event.target.value);
              if (value >= 0) update({ feedWireLengthMeters: fromInput(value) });
            }} />
          </Field>
          <Field label={`Data wire length (${unitLabel})`} htmlFor={`data-wire-${run.id}`}>
            <input id={`data-wire-${run.id}`} type="number" min="0" step="any" className={inputClass} value={run.dataWireLengthMeters === undefined ? '' : round(toInput(run.dataWireLengthMeters))} placeholder="Same as feed" onChange={(event) => update({ dataWireLengthMeters: event.target.value === '' ? undefined : fromInput(Number(event.target.value)) })} />
          </Field>
          <Field label="Manual wire gauge override (AWG, blank = Auto)" htmlFor={`wire-gauge-${run.id}`}>
            <input id={`wire-gauge-${run.id}`} type="number" min="8" max="22" step="2" className={inputClass} value={run.feedWireGaugeAwg ?? ''} placeholder="Auto" onChange={(event) => update({ feedWireGaugeAwg: event.target.value === '' ? undefined : Number(event.target.value) })} />
          </Field>
          <Field label="Injection mode" htmlFor={`injection-mode-${run.id}`}>
            <select id={`injection-mode-${run.id}`} className={inputClass} value={run.injectionModeOverride ?? 'inherit'} onChange={(event) => update({ injectionModeOverride: event.target.value === 'inherit' ? undefined : event.target.value as RunInjectionMode })}>
              <option value="inherit">Inherit project default</option>
              <option value="auto_voltage_drop">Auto voltage drop</option>
              <option value="common_rule">Common pixel rule</option>
              <option value="custom_interval">Custom interval</option>
              <option value="manual">Manual points only</option>
            </select>
          </Field>
          {run.injectionModeOverride === 'custom_interval' && (
            <>
              <Field label="Custom interval (pixels)" htmlFor={`interval-pixels-${run.id}`}>
                <input id={`interval-pixels-${run.id}`} type="number" min="1" className={inputClass} value={run.customInjectionIntervalPixels ?? ''} onChange={(event) => update({ customInjectionIntervalPixels: event.target.value === '' ? undefined : Number(event.target.value) })} />
              </Field>
              <Field label={`Custom interval (${unitLabel})`} htmlFor={`interval-length-${run.id}`}>
                <input id={`interval-length-${run.id}`} type="number" min="0" step="any" className={inputClass} value={run.customInjectionIntervalMeters ? round(toInput(run.customInjectionIntervalMeters)) : ''} onChange={(event) => update({ customInjectionIntervalMeters: event.target.value === '' ? undefined : fromInput(Number(event.target.value)) })} />
              </Field>
            </>
          )}
        </div>
      </Section>

      <Section id={`run-${run.id}-assignment`} title="Controller & Power" summary={`${assignmentSummary}${psuLabel ? ` · ${psuLabel}` : ''}${distroLabel ? ` · ${distroLabel}` : ''}${receiverPowerLabel ? ` · ${receiverPowerLabel}` : ''}`} open={openSections.assignment} onToggle={() => toggleSection('assignment')}>
        <div className="grid gap-2 sm:grid-cols-2">
          <RunChainFields project={project} run={run} libraries={libraries} onChange={update} idPrefix={`chain-${run.id}`} inputClass={inputClass} labelClass={labelClass} />
          <div className="sm:col-span-2">
            <Field label="Controller & port" htmlFor={`assignment-${run.id}`}>
              <select id={`assignment-${run.id}`} className={inputClass} value={assignmentValue} disabled={Boolean(run.dataFromRunId)} onChange={(event) => {
                if (event.target.value === 'auto') update({ controllerInstanceId: undefined, controllerPort: undefined });
                else if (event.target.value.startsWith('manual:')) update({ controllerInstanceId: event.target.value.slice(7), controllerPort: undefined });
                else {
                  const [controllerId, port] = event.target.value.split(':');
                  update({ controllerInstanceId: controllerId, controllerPort: Number(port) });
                }
              }}>
                {run.dataDisconnected && <option disabled value="off">Disconnected</option>}
                <option value="auto">{autoControllersOff ? 'Unassigned (manual only)' : `Auto-assign${patch?.controllerLabel && patch.port ? ` (resolved: ${patch.controllerLabel} P${patch.port})` : project.controllers.length === 0 ? ' — no controllers yet' : ''}`}</option>
                {run.controllerInstanceId && !run.controllerPort && (
                  <option value={`manual:${run.controllerInstanceId}`}>{assignedController?.label ?? 'Controller'} — manual instance (no port chosen)</option>
                )}
                {project.controllers.flatMap((controller) => controllerOutputs(controller, libraries).map((output) => (
                  <option key={`${controller.id}:${output.port}`} value={`${controller.id}:${output.port}`}>{controller.label} — Port {output.port}{output.receiver ? ` · ${output.label}` : ''}</option>
                )))}
              </select>
            </Field>
            {project.controllers.length === 0 && onQuickAddController && (
              <button type="button" className="mt-1 text-left text-xs font-medium text-amber-600 hover:underline dark:text-amber-300" onClick={onQuickAddController}>No controllers exist — quick-add the selected library controller</button>
            )}
          </div>
          <div className="sm:col-span-2">
            <Field label="Controller model preference" htmlFor={`controller-pref-${run.id}`}>
              <RunControllerPreference id={`controller-pref-${run.id}`} project={project} libraries={libraries} run={run} chained={Boolean(run.dataFromRunId)} onChange={(preferredControllerId) => update({ preferredControllerId })} />
            </Field>
          </div>
          <Field label="Power supply (direct feed)" htmlFor={`psu-instance-${run.id}`}>
            <select id={`psu-instance-${run.id}`} className={inputClass} value={run.powerDisconnected ? 'off' : run.psuInstanceId ?? ''} disabled={Boolean(run.powerFromRunId)} onChange={(event) => update({ powerDisconnected: undefined, psuInstanceId: event.target.value || undefined, distroInstanceId: event.target.value ? undefined : run.distroInstanceId })}>
              {run.powerDisconnected && <option disabled value="off">Disconnected</option>}
              <option value="">{project.assumptions.autoPsuEnabled === false ? 'None — manual only' : 'None — automatic grouping'}</option>
              {project.psus.map((psu) => <option key={psu.id} value={psu.id}>{psu.label}</option>)}
            </select>
          </Field>
          <Field label="Power distro (feeds this run)" htmlFor={`distro-${run.id}`}>
            <select id={`distro-${run.id}`} className={inputClass} value={run.powerDisconnected ? 'off' : run.distroInstanceId ?? ''} disabled={Boolean(run.powerFromRunId)} onChange={(event) => update({ powerDisconnected: undefined, distroInstanceId: event.target.value || undefined, psuInstanceId: event.target.value ? undefined : run.psuInstanceId })}>
              {run.powerDisconnected && <option disabled value="off">Disconnected</option>}
              <option value="">{project.assumptions.autoPsuEnabled === false ? 'None — manual only' : 'None — automatic grouping'}</option>
              {project.distros.map((distro) => <option key={distro.id} value={distro.id}>{distro.label}</option>)}
            </select>
          </Field>
          {(run.powerReceiverId || receiverPowerOptions(project).length > 0) && (
            <Field label="Receiver power output" htmlFor={`receiver-power-${run.id}`}>
              <ReceiverPowerPicker id={`receiver-power-${run.id}`} project={project} run={run} onChange={update} />
            </Field>
          )}
          <Field label="Preferred PSU override" htmlFor={`preferred-psu-${run.id}`}>
            <RunPreferredPsuControl id={`preferred-psu-${run.id}`} project={project} libraries={libraries} voltage={led?.voltage} value={run.preferredPsuId} chained={Boolean(run.powerFromRunId)} direct={Boolean(run.psuInstanceId)} distroFed={Boolean(run.distroInstanceId)} receiverFed={Boolean(run.powerReceiverId)} disconnected={Boolean(run.powerDisconnected)} onChange={(preferredPsuId) => update({ preferredPsuId })} />
          </Field>
          <Field label="Manual PSU group ID" htmlFor={`psu-group-${run.id}`}>
            <input id={`psu-group-${run.id}`} className={inputClass} value={run.psuGroupId ?? ''} disabled={Boolean(run.powerFromRunId)} onChange={(event) => update({ psuGroupId: event.target.value || undefined })} />
          </Field>
        </div>
      </Section>
    </div>
  );
}
