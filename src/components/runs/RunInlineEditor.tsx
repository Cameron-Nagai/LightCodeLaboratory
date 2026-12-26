import { suppliesPower } from '../../engine/busBar';
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import { parseWireGauge, PIXEL_WATTAGE_PRESETS } from '../../engine/constants';
import { RunGaugeOptions } from '../diagram/CableFields';
import { calculateRunLoad, changeWattageMode, resolveEffectiveLedProduct, type RunLoad } from '../../engine/load';
import type { PatchEntry } from '../../engine/dataPlan';
import { controllerOutputs } from '../../engine/receivers';
import { stepDownDescription } from '../../engine/stepDown';
import { RunControllerPreference } from '../controllers/AutoControllerPreferences';
import { feetToMeters, formatWireGauge, metersToFeet } from '../../engine/units';
import { useAppStore } from '../../store/useAppStore';
import { LedProductPicker } from './LedProductPicker';
import { RunChainFields } from './RunChainFields';
import { RunCopperField } from './RunCopperField';
import { RunPreferredPsuControl } from '../power/AutoPsuPreferences';
import { ReceiverPowerPicker, receiverPowerOptions } from '../power/ReceiverPowerPicker';
import { ControllerPowerPicker, controllerPowerOptions } from '../power/ControllerPowerPicker';
import { ManualInjectionPoints } from './ManualInjectionPoints';
import type { FeedPosition, RunInjectionMode, LedType, Libraries, Project, Run, UnitSystem, Voltage, WattageMode } from '../../types/models';

export type SectionId = 'general' | 'spec' | 'wiring' | 'assignment';

export interface RunInlineEditorProps {
  project: Project;
  run: Run;
  libraries: Libraries;
  unitSystem: UnitSystem;
  load?: RunLoad;
  patch?: PatchEntry;
  onQuickAddController?: () => void;
  defaultOpenSections?: SectionId[];
  quickEdit?: boolean;
  injectionFocusRequest?: number;
  onInjectionFocusHandled?: () => void;
}

const inputClass = 'w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-xs text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
const labelClass = 'block text-[10px] font-semibold uppercase tracking-wide text-slate-500';
const sectionOrder: SectionId[] = ['general', 'spec', 'wiring', 'assignment'];

function Field({ label, htmlFor, tile = false, children }: { label: string; htmlFor: string; tile?: boolean; children: React.ReactNode }) {
  if (tile) return (
    <div className="min-w-0 rounded-md bg-slate-100 p-1.5 text-center dark:bg-slate-800">
      <label htmlFor={htmlFor} className="mb-1 block whitespace-nowrap text-[11px] font-medium leading-4 text-slate-600 dark:text-slate-300">{label}</label>
      {children}
    </div>
  );
  return (
    <label htmlFor={htmlFor} className={labelClass}>
      <span className="mb-0.5 block truncate" title={label}>{label}</span>
      {children}
    </label>
  );
}

function RunNumberInput({ id, className, value, onValue, min = 0, integer = false }: {
  id: string; className: string; value?: number; onValue: (value: number) => void; min?: number; integer?: boolean;
}) {
  const [draft, setDraft] = useState<string>();
  return <input id={id} type="number" min={min} step={integer ? 1 : 'any'} className={className}
    disabled={value === undefined} value={draft ?? value ?? ''}
    onChange={(event) => {
      const { value: text, valueAsNumber: next } = event.currentTarget;
      setDraft(text);
      if (Number.isFinite(next) && next >= min && (!integer || Number.isInteger(next))) onValue(next);
    }}
    onBlur={() => setDraft(undefined)}
    onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />;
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

export function RunInlineEditor({ project, run, libraries, unitSystem, load, patch, onQuickAddController, defaultOpenSections = [], quickEdit = false, injectionFocusRequest, onInjectionFocusHandled }: RunInlineEditorProps) {
  const updateRun = useAppStore((state) => state.updateRun);
  const [openSections, setOpenSections] = useState<Record<SectionId, boolean>>(() => ({
    general: defaultOpenSections.includes('general'),
    spec: defaultOpenSections.includes('spec'),
    wiring: defaultOpenSections.includes('wiring'),
    assignment: defaultOpenSections.includes('assignment'),
  }));
  useEffect(() => {
    if (injectionFocusRequest !== undefined) setOpenSections((current) => current.wiring ? current : { ...current, wiring: true });
  }, [injectionFocusRequest]);

  const baseLed = libraries.leds.find((product) => product.id === run.ledProductId);
  const led = useMemo(() => baseLed ? resolveEffectiveLedProduct(run, baseLed) : undefined, [run, baseLed]);
  const calculatedLoad = useMemo(() => baseLed ? calculateRunLoad(run, baseLed) : undefined, [run, baseLed]);
  const effectiveLoad = load ?? calculatedLoad;
  const unitLabel = unitSystem === 'imperial' ? 'ft' : 'm';
  const toInput = (meters: number) => unitSystem === 'imperial' ? metersToFeet(meters) : meters;
  const fromInput = (value: number) => unitSystem === 'imperial' ? feetToMeters(value) : value;
  const round = (value: number, digits = 2) => Number(value.toFixed(digits));
  const update = (updates: Partial<Run>) => updateRun(project.id, run.id, updates);
  const hasSpecOverrides = Boolean(run.ledTypeOverride || run.voltageOverride || run.pixelsPerMeterOverride || run.ledsPerPixelOverride || run.stripCopperOzOverride);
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
  const stepDownLabel = run.powerStepDownId ? stepDownDescription(project, run.powerStepDownId) : undefined;
  const receiverPowerLabel = run.powerReceiverId
    ? (() => {
        const owner = project.controllers.find((controller) => (controller.receivers ?? []).some((receiver) => receiver.id === run.powerReceiverId));
        const board = owner?.receivers?.find((receiver) => receiver.id === run.powerReceiverId);
        return board ? `${board.label} P${run.receiverPowerOutput ?? 1}` : undefined;
      })()
    : undefined;
  const controllerPowerLabel = run.powerControllerId
    ? `${project.controllers.find((controller) => controller.id === run.powerControllerId)?.label ?? 'Controller'} PWR ${run.controllerPowerOutput ?? 1}`
    : undefined;
  const wattageModeLabel = run.wattageMode === 'product_default' ? 'Product default' : run.wattageMode === 'preset' ? 'Preset' : 'Custom';
  const sizingSummary = run.inputMode === 'length'
    ? `${round(toInput(run.lengthMeters))} ${unitLabel}`
    : `${run.pixelCount} px`;
  const injectionSummary = run.injectionModeOverride ? ` · ${run.injectionModeOverride.replace(/_/g, ' ')}` : '';
  const upstreamSummary = powerSource && dataSource && powerSource.id === dataSource.id
    ? `Power & data from ${powerSource.name}`
    : [powerSource ? `Power from ${powerSource.name}` : '', dataSource ? `Data from ${dataSource.name}` : ''].filter(Boolean).join(' · ');
  const wiringSummary = `${upstreamSummary ? `${upstreamSummary} · ` : ''}${run.feedPosition}${quickEdit ? '' : ` · ${round(toInput(run.feedWireLengthMeters))} ${unitLabel}`}${run.feedWireGaugeAwg ? ` · ${formatWireGauge(run.feedWireGaugeAwg)}` : ''}${injectionSummary}`;

  const toggleSection = (section: SectionId) => setOpenSections((current) => ({ ...current, [section]: !current[section] }));
  const setAllSections = (open: boolean) => setOpenSections({ general: open, spec: open, wiring: open, assignment: open });
  const allOpen = sectionOrder.every((section) => openSections[section]);
  const controlClass = quickEdit
    ? 'h-8 w-full min-w-0 rounded-md border border-slate-300 bg-white px-1 text-center text-sm font-semibold tabular-nums text-slate-900 outline-none hover:border-sky-400 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100'
    : inputClass;
  const numberControlClass = quickEdit
    ? `${controlClass} [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none`
    : controlClass;
  const productPicker = <LedProductPicker compact={quickEdit} id={`led-product-${run.id}`} ariaLabel="LED product" leds={libraries.leds} value={run.ledProductId} onChange={(ledProductId) => update({ ledProductId })} />;
  const lengthField = (
    <Field tile={quickEdit} label={`Length (${unitLabel})`} htmlFor={`length-${run.id}`}>
      <RunNumberInput id={`length-${run.id}`} className={numberControlClass} value={round(toInput(effectiveLoad?.lengthMeters ?? run.lengthMeters))}
        onValue={(value) => update({ lengthMeters: fromInput(value) })} />
    </Field>
  );
  const densityField = (
    <Field tile={quickEdit} label={quickEdit ? 'Pix/m' : 'Px / m'} htmlFor={`density-${run.id}`}>
      <RunNumberInput id={`density-${run.id}`} className={numberControlClass} min={0.1} value={led?.pixelsPerUnit}
        onValue={(value) => baseLed && setOverride('pixelsPerMeterOverride', value, baseLed.pixelsPerUnit)} />
    </Field>
  );
  const ledsField = (
    <Field tile={quickEdit} label={quickEdit ? 'LEDs/Px' : 'LEDs / px'} htmlFor={`leds-per-pixel-${run.id}`}>
      <RunNumberInput id={`leds-per-pixel-${run.id}`} className={numberControlClass} min={1} integer value={led?.ledsPerPixel}
        onValue={(value) => baseLed && setOverride('ledsPerPixelOverride', value, baseLed.ledsPerPixel ?? 1)} />
    </Field>
  );
  const voltageField = (
    <Field tile={quickEdit} label="Voltage" htmlFor={`voltage-${run.id}`}>
      <select id={`voltage-${run.id}`} className={controlClass} disabled={!baseLed} value={led?.voltage ?? ''} onChange={(event) => baseLed && setOverride('voltageOverride', Number(event.target.value) as Voltage, baseLed.voltage)}>
        {!baseLed && <option value="">-</option>}
        <option value="5">5V</option><option value="12">12V</option><option value="24">24V</option><option value="48">48V</option>
      </select>
    </Field>
  );
  const feedField = (
    <Field tile={quickEdit} label={quickEdit ? `Feed Wire (${unitLabel})` : `Feed wire length (${unitLabel})`} htmlFor={`feed-wire-${run.id}`}>
      <RunNumberInput id={`feed-wire-${run.id}`} className={numberControlClass} value={round(toInput(run.feedWireLengthMeters))}
        onValue={(value) => update({ feedWireLengthMeters: fromInput(value) })} />
    </Field>
  );
  const pixelCountField = (
    <Field label="Pixel count" htmlFor={`pixel-count-${run.id}`}>
      <input id={`pixel-count-${run.id}`} type="number" min="0" step="1" className={inputClass} value={run.pixelCount} onChange={(event) => {
        const value = Math.round(Number(event.target.value));
        if (value >= 0) update({ pixelCount: value });
      }} />
    </Field>
  );

  return (
    <div className={quickEdit ? 'relative mt-3 space-y-2 [container-type:inline-size] focus-within:z-10' : 'mt-3 space-y-2'} onClick={(event) => event.stopPropagation()}>
      {quickEdit && (
        <div role="group" aria-label={`Quick settings for ${run.name}`} className="relative grid grid-cols-2 gap-2 tabular-nums [@container(min-width:22rem)]:grid-cols-3 [@container(min-width:32rem)]:grid-cols-[1.1fr_0.9fr_0.9fr_1fr_1.25fr_2.25fr]">
          {lengthField}
          {densityField}
          {ledsField}
          {voltageField}
          {feedField}
          <Field tile label="LED Product" htmlFor={`led-product-${run.id}`}>{productPicker}</Field>
        </div>
      )}
      <div className="flex justify-end">
        <button type="button" className="rounded border border-slate-300 px-2 py-1 text-[10px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800" onClick={() => setAllSections(!allOpen)}>
          {allOpen ? 'Minimize all' : 'Expand all'}
        </button>
      </div>

      <Section id={`run-${run.id}-general`} title={quickEdit ? 'General' : 'General & Product'} summary={quickEdit ? run.group || run.name : `${baseLed?.name ?? 'Missing LED product'}${run.group ? ` · ${run.group}` : ''}`} open={openSections.general} onToggle={() => toggleSection('general')}>
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Strip name" htmlFor={`run-name-${run.id}`}>
            <input id={`run-name-${run.id}`} className={inputClass} value={run.name} onChange={(event) => update({ name: event.target.value })} />
          </Field>
          <Field label="Group tag" htmlFor={`run-group-${run.id}`}>
            <input id={`run-group-${run.id}`} className={inputClass} value={run.group ?? ''} onChange={(event) => update({ group: event.target.value || undefined })} />
          </Field>
          {!quickEdit && <div className="sm:col-span-2">
            <label className={`${labelClass} mb-1`} htmlFor={`led-product-${run.id}`}>LED product</label>
            {productPicker}
          </div>}
          <div className="sm:col-span-2">
            <Field label="Notes" htmlFor={`run-notes-${run.id}`}>
              <textarea id={`run-notes-${run.id}`} className={`${inputClass} min-h-16`} value={run.notes ?? ''} onChange={(event) => update({ notes: event.target.value })} />
            </Field>
          </div>
        </div>
      </Section>

      <Section
        id={`run-${run.id}-spec`}
        title="LED Power Spec"
        summary={(
          <>
            {quickEdit
              ? <>{led?.type.replace(/_/g, ' ') ?? 'unknown'} · {run.inputMode === 'length' ? 'By length' : 'By pixel count'} · {effectiveLoad?.pixels ?? 0} px</>
              : <>{led?.voltage ?? '?'}V · {led?.type.replace(/_/g, ' ') ?? 'unknown'} · {sizingSummary}</>}
            {' · '}{run.brightnessCapPercent}% · {wattageModeLabel}
            {hasSpecOverrides && <span className="ml-1 rounded-full bg-sky-600 px-1.5 py-0.5 text-[9px] font-medium text-white">custom</span>}
          </>
        )}
        open={openSections.spec}
        onToggle={() => toggleSection('spec')}
        action={hasSpecOverrides ? (
          <button type="button" className="inline-flex items-center gap-1 rounded border border-sky-300 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 hover:bg-sky-100 dark:border-sky-800 dark:text-sky-300 dark:hover:bg-sky-950" onClick={() => update({ ledTypeOverride: undefined, voltageOverride: undefined, pixelsPerMeterOverride: undefined, ledsPerPixelOverride: undefined, stripCopperOzOverride: undefined })}>
            <RotateCcw size={10} />Reset specs
          </button>
        ) : undefined}
      >
        {baseLed && led ? (
          <div className="space-y-2">
            <div className={quickEdit ? 'grid gap-2 sm:grid-cols-2' : 'grid grid-cols-2 gap-2 sm:grid-cols-4'}>
              <Field label="Type" htmlFor={`type-${run.id}`}>
                <select id={`type-${run.id}`} className={inputClass} value={led.type} onChange={(event) => setOverride('ledTypeOverride', event.target.value as LedType, baseLed.type)}>
                  <option value="strip">strip</option><option value="pixel_string">pixel string</option><option value="bullet_node">bullet node</option><option value="fixture">fixture</option><option value="matrix_panel">matrix panel</option>
                </select>
              </Field>
              {quickEdit ? (run.inputMode === 'pixels' && pixelCountField) : <>{voltageField}{densityField}{ledsField}</>}
            </div>
            {led.type === 'strip' && (
              <RunCopperField product={baseLed} override={run.stripCopperOzOverride}
                onChange={stripCopperOzOverride => update({ stripCopperOzOverride })} />
            )}
            <div>
              <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-slate-500">Input mode</span>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Input mode">
                <button type="button" className={`rounded px-2 py-1 text-xs ${run.inputMode === 'length' ? 'bg-sky-600 text-white' : 'bg-slate-100 dark:bg-slate-800'}`} onClick={() => update({ inputMode: 'length', lengthMeters: run.lengthMeters || (quickEdit && effectiveLoad?.lengthMeters) || 5 })}>By Length ({unitLabel})</button>
                <button type="button" className={`rounded px-2 py-1 text-xs ${run.inputMode === 'pixels' ? 'bg-sky-600 text-white' : 'bg-slate-100 dark:bg-slate-800'}`} onClick={() => update({ inputMode: 'pixels' })}>By Pixel Count</button>
              </div>
            </div>
            {!quickEdit && <div className="grid gap-2 sm:grid-cols-2">
              {run.inputMode === 'length' ? lengthField : pixelCountField}
              <div className="rounded bg-white p-2 text-xs tabular-nums dark:bg-slate-900">
                <span className="block text-[10px] uppercase tracking-wide text-slate-500">Calculated counterpart</span>
                <strong>{run.inputMode === 'length' ? `${effectiveLoad?.pixels ?? 0} px` : `${round(toInput(effectiveLoad?.lengthMeters ?? 0))} ${unitLabel}`}</strong>
              </div>
            </div>}
            <div className="flex flex-wrap gap-1.5 text-[11px] tabular-nums">
              <span className="rounded-full bg-white px-2 py-1 dark:bg-slate-900">LEDs/m: <strong>{(led.pixelsPerUnit * (led.ledsPerPixel ?? 1)).toFixed(1)}</strong></span>
              <span className="rounded-full bg-white px-2 py-1 dark:bg-slate-900">Total LEDs: <strong>{effectiveLoad?.totalLeds ?? 0}</strong></span>
              {hasSpecOverrides && <span className="rounded-full bg-sky-600 px-2 py-1 font-medium text-white">custom</span>}
            </div>
          </div>
        ) : <p className="text-xs text-slate-500">Select an LED product.</p>}
        <div className="mt-3 grid gap-2 border-t border-slate-200 pt-3 dark:border-slate-700 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor={`brightness-${run.id}`} className={labelClass}><span className="mb-0.5 block">Brightness cap</span></label>
            <div className="grid grid-cols-[minmax(0,1fr)_5rem] items-center gap-3">
              <input id={`brightness-${run.id}`} type="range" min="1" max="100" className="min-w-0 w-full cursor-pointer accent-sky-600 dark:accent-sky-400" value={run.brightnessCapPercent} onChange={(event) => update({ brightnessCapPercent: Number(event.target.value) })} />
              <input aria-label="Brightness percent" type="number" min="1" max="100" className={inputClass} value={run.brightnessCapPercent} onChange={(event) => update({ brightnessCapPercent: Math.min(100, Math.max(1, Number(event.target.value))) })} />
            </div>
          </div>
          <Field label="Wattage mode" htmlFor={`wattage-mode-${run.id}`}>
            <select id={`wattage-mode-${run.id}`} className={inputClass} value={run.wattageMode} onChange={(event) => update(changeWattageMode(run, event.target.value as WattageMode, led))}>
              <option value="product_default">Product default</option>
              <option value="preset">Pixel wattage preset</option>
              <option value="custom_led">Custom W/physical LED</option>
              <option value="custom_meter">Custom W/m</option>
              <option value="custom_amps">Custom A/addressable pixel</option>
              <option value="custom">Custom W/addressable pixel</option>
            </select>
          </Field>
          <div className="rounded bg-white p-2 text-xs tabular-nums dark:bg-slate-900">
            <span className="block text-[10px] uppercase tracking-wide text-slate-500">W/pixel</span>
            <strong>{round(effectiveLoad?.effectiveWattsPerPixel ?? 0, 4)} W/px</strong>
            {effectiveLoad && effectiveLoad.ledsPerPixel > 1 && <span className="block">{effectiveLoad.ledsPerPixel} LEDs x {round(effectiveLoad.effectiveWattsPerPixel / effectiveLoad.ledsPerPixel, 4)} W/LED</span>}
          </div>
          {run.wattageMode === 'preset' && (
            <Field label="Wattage preset" htmlFor={`wattage-preset-${run.id}`}>
              <select id={`wattage-preset-${run.id}`} className={inputClass} value={run.wattagePresetId ?? ''} onChange={(event) => update({ wattagePresetId: event.target.value || undefined })}>
                <option value="">Select preset…</option>
                {Object.values(PIXEL_WATTAGE_PRESETS).map((preset) => <option key={preset.id} value={preset.id}>{preset.label} — {preset.wattsPerPixel} W/px</option>)}
              </select>
            </Field>
          )}
          {run.wattageMode === 'custom_amps' && (
            <Field label="Amps per addressable pixel" htmlFor={`custom-amps-${run.id}`}>
              <input id={`custom-amps-${run.id}`} type="number" min="0" step="any" placeholder="0.06 = 60 mA" className={inputClass}
                value={run.customAmpsPerPixel ?? ''} onChange={({ target }) => update({ customAmpsPerPixel: target.valueAsNumber > 0 ? target.valueAsNumber : undefined })} />
            </Field>
          )}
          {run.wattageMode === 'custom_meter' && (
            <Field label="Watts per meter" htmlFor={`custom-meter-watts-${run.id}`}>
              <input id={`custom-meter-watts-${run.id}`} type="number" min="0" step="any" className={inputClass} value={run.customWattsPerMeter ?? ''} onChange={({ target }) => update({ customWattsPerMeter: target.valueAsNumber > 0 ? target.valueAsNumber : undefined })} />
            </Field>
          )}
          {run.wattageMode === 'custom_led' && (
            <Field label="Watts per physical LED" htmlFor={`custom-led-watts-${run.id}`}>
              <input id={`custom-led-watts-${run.id}`} type="number" min="0" step="any" className={inputClass} value={run.customWattsPerLed ?? ''} onChange={(event) => update({ customWattsPerLed: Number(event.target.value) || undefined })} />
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
        <div className="mb-2 grid gap-2 sm:grid-cols-2">
          <RunChainFields project={project} run={run} libraries={libraries} onChange={update} idPrefix={`chain-${run.id}`} inputClass={inputClass} labelClass={labelClass} />
        </div>
        <div className="mb-2"><ManualInjectionPoints run={run} load={effectiveLoad} unitSystem={unitSystem} onChange={update} focusRequest={injectionFocusRequest} onFocusHandled={onInjectionFocusHandled} /></div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Feed position" htmlFor={`feed-position-${run.id}`}>
            <select id={`feed-position-${run.id}`} className={inputClass} value={run.feedPosition} onChange={(event) => update({ feedPosition: event.target.value as FeedPosition })}>
              <option value="start">Start</option><option value="end">End</option><option value="center">Center</option><option value="both">Both ends</option>
            </select>
          </Field>
          {!quickEdit && feedField}
          <Field label={`Data wire length (${unitLabel})`} htmlFor={`data-wire-${run.id}`}>
            <input id={`data-wire-${run.id}`} type="number" min="0" step="any" className={inputClass} value={run.dataWireLengthMeters === undefined ? '' : round(toInput(run.dataWireLengthMeters))} placeholder="Same as feed" onChange={(event) => update({ dataWireLengthMeters: event.target.value === '' ? undefined : fromInput(Number(event.target.value)) })} />
          </Field>
          <Field label="Feed wire gauge - input only" htmlFor={`wire-gauge-${run.id}`}>
            <select id={`wire-gauge-${run.id}`} className={inputClass} value={run.feedWireGaugeAwg ?? ''} onChange={event => update({ feedWireGaugeAwg: parseWireGauge(event.target.value) })}>
              <RunGaugeOptions selected={run.feedWireGaugeAwg} standard={project.assumptions.wireStandard} />
            </select>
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

      <Section id={`run-${run.id}-assignment`} title="Controller & Power" summary={`${assignmentSummary}${psuLabel ? ` · ${psuLabel}` : ''}${distroLabel ? ` · ${distroLabel}` : ''}${stepDownLabel ? ` · Power: ${stepDownLabel}` : ''}${receiverPowerLabel ? ` · ${receiverPowerLabel}` : ''}${controllerPowerLabel ? ` · ${controllerPowerLabel}` : ''}`} open={openSections.assignment} onToggle={() => toggleSection('assignment')}>
        <div className="grid gap-2 sm:grid-cols-2">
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
          {stepDownLabel && <div className="sm:col-span-2 rounded bg-teal-50 px-2.5 py-2 text-xs font-medium text-teal-800 dark:bg-teal-950 dark:text-teal-200">Power: {stepDownLabel}</div>}
          <Field label="Power supply (direct feed)" htmlFor={`psu-instance-${run.id}`}>
            <select id={`psu-instance-${run.id}`} className={inputClass} value={run.powerDisconnected ? 'off' : run.psuInstanceId ?? ''} disabled={Boolean(run.powerFromRunId)} onChange={(event) => update({ powerDisconnected: undefined, psuInstanceId: event.target.value || undefined, distroInstanceId: event.target.value ? undefined : run.distroInstanceId })}>
              {run.powerDisconnected && <option disabled value="off">Disconnected</option>}
              <option value="">{project.assumptions.autoPsuEnabled === false ? 'None — manual only' : 'None — automatic grouping'}</option>
              {project.psus.map((psu) => <option key={psu.id} value={psu.id}>{psu.label}</option>)}
            </select>
          </Field>
          <Field label="Power distro (feeds this strip)" htmlFor={`distro-${run.id}`}>
            <select id={`distro-${run.id}`} className={inputClass} value={run.powerDisconnected ? 'off' : run.distroInstanceId ?? ''} disabled={Boolean(run.powerFromRunId)} onChange={(event) => update({ powerDisconnected: undefined, distroInstanceId: event.target.value || undefined, psuInstanceId: event.target.value ? undefined : run.psuInstanceId })}>
              {run.powerDisconnected && <option disabled value="off">Disconnected</option>}
              <option value="">{project.assumptions.autoPsuEnabled === false ? 'None — manual only' : 'None — automatic grouping'}</option>
              {project.distros.filter(suppliesPower).map((distro) => <option key={distro.id} value={distro.id}>{distro.label}</option>)}
            </select>
          </Field>
          {(run.powerReceiverId || receiverPowerOptions(project).length > 0) && (
            <Field label="Receiver power output" htmlFor={`receiver-power-${run.id}`}>
              <ReceiverPowerPicker id={`receiver-power-${run.id}`} project={project} run={run} onChange={update} />
            </Field>
          )}
          {(run.powerControllerId || controllerPowerOptions(project, libraries).length > 0) && (
            <Field label="Controller power output" htmlFor={`controller-power-${run.id}`}>
              <ControllerPowerPicker id={`controller-power-${run.id}`} project={project} libraries={libraries} run={run} onChange={update} />
            </Field>
          )}
          <Field label="Preferred PSU override" htmlFor={`preferred-psu-${run.id}`}>
            <RunPreferredPsuControl id={`preferred-psu-${run.id}`} project={project} libraries={libraries} voltage={led?.voltage} value={run.preferredPsuId} chained={Boolean(run.powerFromRunId)} direct={Boolean(run.psuInstanceId || run.powerStepDownId)} distroFed={Boolean(run.distroInstanceId)} receiverFed={Boolean(run.powerReceiverId || run.powerControllerId)} disconnected={Boolean(run.powerDisconnected)} onChange={(preferredPsuId) => update({ preferredPsuId })} />
          </Field>
          <Field label="Manual PSU group ID" htmlFor={`psu-group-${run.id}`}>
            <input id={`psu-group-${run.id}`} className={inputClass} value={run.psuGroupId ?? ''} disabled={Boolean(run.powerFromRunId)} onChange={(event) => update({ psuGroupId: event.target.value || undefined })} />
          </Field>
        </div>
      </Section>
    </div>
  );
}
