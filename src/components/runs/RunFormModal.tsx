import { suppliesPower } from '../../engine/busBar';
import { useEffect, useMemo, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { parseWireGauge, PIXEL_WATTAGE_PRESETS } from '../../engine/constants';
import { RunGaugeOptions } from '../diagram/CableFields';
import { calculateRunLoad, changeWattageMode, resolveEffectiveLedProduct } from '../../engine/load';
import { DataPortOptions, dataPortOptions } from '../controllers/DataPortOptions';
import { usePixelClock } from '../controllers/PixelClockDialog';
import { stepDownDescription } from '../../engine/stepDown';
import { RunControllerPreference } from '../controllers/AutoControllerPreferences';
import { feetToMeters, metersToFeet } from '../../engine/units';
import { newStripInjection } from '../../engine/runConfiguration';
import type { FeedPosition, InjectionMode, LedType, Libraries, Project, Run, UnitSystem, Voltage, WattageMode } from '../../types/models';
import { useAppStore } from '../../store/useAppStore';
import { LedProductPicker } from './LedProductPicker';
import { RunChainFields } from './RunChainFields';
import { RunCopperField } from './RunCopperField';
import { RunPreferredPsuControl } from '../power/AutoPsuPreferences';
import { ReceiverPowerPicker, receiverPowerOptions } from '../power/ReceiverPowerPicker';
import { ControllerPowerPicker, controllerPowerOptions } from '../power/ControllerPowerPicker';
import { ManualInjectionPoints } from './ManualInjectionPoints';
import { InjectionModeOptions } from './InjectionModeOptions';

interface RunFormModalProps {
  open: boolean;
  onClose: () => void;
  project: Project;
  libraries: Libraries;
  unitSystem: UnitSystem;
  run?: Run;
}

const inputClass = 'w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
const labelClass = 'block text-xs font-medium text-slate-600 dark:text-slate-400';

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: React.ReactNode }) {
  return <label htmlFor={htmlFor} className={labelClass}><span className="mb-1 block">{label}</span>{children}</label>;
}

function lengthFromInput(value: number, units: UnitSystem): number {
  return units === 'imperial' ? feetToMeters(value) : value;
}

function lengthToInput(meters: number, units: UnitSystem): number {
  return units === 'imperial' ? metersToFeet(meters) : meters;
}

function defaultRun(project: Project, libraries: Libraries): Run {
  return {
    id: crypto.randomUUID(),
    projectId: project.id,
    name: `Strip ${project.runs.length + 1}`,
    ledProductId: libraries.leds[0]?.id ?? '',
    inputMode: 'length',
    lengthMeters: 5,
    pixelCount: 0,
    brightnessCapPercent: 100,
    wattageMode: 'product_default',
    feedPosition: 'start',
    feedWireLengthMeters: 3,
    ...newStripInjection(project.assumptions),
  };
}

export function RunFormModal({ open, onClose, project, libraries, unitSystem, run }: RunFormModalProps) {
  const updateRun = useAppStore((state) => state.updateRun);
  const addRun = useAppStore((state) => state.addRun);
  const { editWithClock, clockDialog } = usePixelClock(project, libraries);
  const [draft, setDraft] = useState<Run>(() => run ? structuredClone(run) : defaultRun(project, libraries));

  useEffect(() => {
    if (open) setDraft(run ? structuredClone(run) : defaultRun(project, libraries));
    // Saving a custom product changes the library, not the identity of this draft.
  }, [open, run?.id, project.id]);

  useEffect(() => {
    if (!open) return;
    const listener = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [open, onClose]);

  const led = libraries.leds.find((product) => product.id === draft.ledProductId);
  const effectiveLed = useMemo(() => led ? resolveEffectiveLedProduct(draft, led) : undefined, [draft, led]);
  const load = useMemo(() => led ? calculateRunLoad(draft, led) : undefined, [draft, led]);
  const unitLabel = unitSystem === 'imperial' ? 'ft' : 'm';

  if (!open) return null;

  const set = <K extends keyof Run>(field: K, value: Run[K]) => setDraft((current) => ({ ...current, [field]: value }));
  const setSpecOverride = (field: 'ledTypeOverride' | 'voltageOverride' | 'pixelsPerMeterOverride' | 'ledsPerPixelOverride', value: LedType | Voltage | number, productValue: LedType | Voltage | number | undefined) => {
    setDraft((current) => ({ ...current, [field]: value === productValue ? undefined : value }));
  };
  const resetSpecOverrides = () => setDraft((current) => ({
    ...current,
    ledTypeOverride: undefined,
    voltageOverride: undefined,
    pixelsPerMeterOverride: undefined,
    ledsPerPixelOverride: undefined,
    stripCopperOzOverride: undefined,
  }));
  const hasSpecOverrides = Boolean(draft.ledTypeOverride || draft.voltageOverride || draft.pixelsPerMeterOverride || draft.ledsPerPixelOverride || draft.stripCopperOzOverride);
  const assignmentValue = draft.dataDisconnected ? 'off' : draft.controllerInstanceId && draft.controllerPort ? `${draft.controllerInstanceId}:${draft.controllerPort}` : draft.controllerInstanceId ? `manual:${draft.controllerInstanceId}` : 'auto';
  const autoControllersOff = project.assumptions.autoControllerEnabled === false;
  const ports = dataPortOptions(project.controllers, libraries, led?.protocol === 'spi');
  const clockConflict = ports.some(port => port.value === assignmentValue && port.clock === 'blocked');

  const save = () => {
    const normalized = { ...draft };
    if (draft.distroInstanceId !== run?.distroInstanceId) delete normalized.distroOutput;
    if (led) {
      if (normalized.ledTypeOverride === led.type) normalized.ledTypeOverride = undefined;
      if (normalized.voltageOverride === led.voltage) normalized.voltageOverride = undefined;
      if (normalized.pixelsPerMeterOverride === led.pixelsPerUnit) normalized.pixelsPerMeterOverride = undefined;
      if (normalized.ledsPerPixelOverride === (led.ledsPerPixel ?? 1)) normalized.ledsPerPixelOverride = undefined;
      if (effectiveLed?.type !== 'strip' || normalized.stripCopperOzOverride === led.stripCopperOz) normalized.stripCopperOzOverride = undefined;
    }
    editWithClock([draft], normalized, patch => {
      if (run) updateRun(project.id, run.id, patch);
      else addRun(project.id, patch);
      onClose();
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section role="dialog" aria-modal="true" aria-labelledby="run-form-title" className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {clockDialog}
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-slate-900">
          <div>
            <h2 id="run-form-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">{run ? 'Edit Strip' : 'Add Strip'}</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">Lengths are entered in {unitLabel}; calculations store metres internally.</p>
          </div>
          <button type="button" aria-label="Close strip editor" className="rounded p-2 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={onClose}><X size={18} /></button>
        </header>

        <div className="grid gap-5 p-5 lg:grid-cols-[1fr_280px]">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Strip name" htmlFor="run-name"><input id="run-name" className={inputClass} value={draft.name} onChange={(event) => set('name', event.target.value)} /></Field>
            <Field label="Group tag (optional)" htmlFor="run-group"><input id="run-group" className={inputClass} value={draft.group ?? ''} onChange={(event) => set('group', event.target.value || undefined)} /></Field>

            <div className="md:col-span-2">
              <label className={`${labelClass} mb-1`} htmlFor="run-led-product">LED product</label>
              <LedProductPicker id="run-led-product" ariaLabel="LED product" leds={libraries.leds} value={draft.ledProductId} onChange={(ledProductId) => set('ledProductId', ledProductId)} />
            </div>

            {led && effectiveLed && (
              <section className="md:col-span-2 rounded-lg border border-sky-200 bg-sky-50/60 p-3 dark:border-sky-900 dark:bg-sky-950/20" aria-labelledby="led-spec-config-title">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 id="led-spec-config-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100">LED Spec Configuration</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">Strip-specific values override the library product only when changed.</p>
                  </div>
                  {hasSpecOverrides && <button type="button" className="inline-flex items-center gap-1 rounded border border-sky-300 px-2 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100 dark:border-sky-800 dark:text-sky-300 dark:hover:bg-sky-950" onClick={resetSpecOverrides}><RotateCcw size={13} />Reset to product defaults</button>}
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label="Type" htmlFor="spec-type">
                    <select id="spec-type" className={inputClass} value={effectiveLed.type} onChange={(event) => setSpecOverride('ledTypeOverride', event.target.value as LedType, led.type)}>
                      <option value="strip">strip</option><option value="pixel_string">pixel_string</option><option value="bullet_node">bullet_node</option><option value="fixture">fixture</option><option value="matrix_panel">matrix_panel</option>
                    </select>
                  </Field>
                  <Field label="Voltage" htmlFor="spec-voltage">
                    <select id="spec-voltage" className={inputClass} value={effectiveLed.voltage} onChange={(event) => setSpecOverride('voltageOverride', Number(event.target.value) as Voltage, led.voltage)}>
                      <option value="5">5V</option><option value="12">12V</option><option value="24">24V</option>
                    </select>
                  </Field>
                  <Field label="Pixel density (px/m)" htmlFor="spec-density">
                    <input id="spec-density" type="number" min="0.1" step="any" className={inputClass} value={effectiveLed.pixelsPerUnit} onChange={(event) => {
                      const value = Number(event.target.value);
                      if (value > 0) setSpecOverride('pixelsPerMeterOverride', value, led.pixelsPerUnit);
                    }} />
                  </Field>
                  <Field label="LEDs / pixel" htmlFor="spec-leds-per-pixel">
                    <input id="spec-leds-per-pixel" type="number" min="1" step="1" className={inputClass} value={effectiveLed.ledsPerPixel ?? 1} onChange={(event) => {
                      const value = Math.round(Number(event.target.value));
                      if (value > 0) setSpecOverride('ledsPerPixelOverride', value, led.ledsPerPixel ?? 1);
                    }} />
                  </Field>
                </div>
                {effectiveLed.type === 'strip' && (
                  <div className="mt-3">
                    <RunCopperField product={led} override={draft.stripCopperOzOverride}
                      onChange={value => set('stripCopperOzOverride', value)} />
                  </div>
                )}
                <div className="mt-3 flex flex-wrap gap-2 text-xs tabular-nums">
                  <span className="rounded-full bg-white px-2.5 py-1 dark:bg-slate-900">LEDs/m: <strong>{(effectiveLed.pixelsPerUnit * (effectiveLed.ledsPerPixel ?? 1)).toFixed(1)}</strong></span>
                  <span className="rounded-full bg-white px-2.5 py-1 dark:bg-slate-900">Total LEDs: <strong>{load?.totalLeds ?? 0}</strong></span>
                  {hasSpecOverrides && <span className="rounded-full bg-sky-600 px-2.5 py-1 font-medium text-white">Customized for this strip</span>}
                </div>
              </section>
            )}

            <div className="md:col-span-2 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <span className="mb-2 block text-xs font-medium text-slate-600 dark:text-slate-400">Input mode</span>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Input mode">
                {(['length', 'pixels'] as const).map((mode) => (
                  <button key={mode} type="button" className={`rounded px-3 py-1.5 text-sm ${draft.inputMode === mode ? 'bg-sky-600 text-white' : 'bg-slate-100 dark:bg-slate-800'}`} onClick={() => {
                    setDraft((current) => ({ ...current, inputMode: mode, lengthMeters: mode === 'pixels' ? 0 : current.lengthMeters || 5 }));
                  }}>{mode === 'length' ? `By Length (${unitLabel})` : 'By Pixel Count'}</button>
                ))}
              </div>
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                {draft.inputMode === 'length' ? (
                  <Field label={`Length (${unitLabel})`} htmlFor="run-length"><input id="run-length" type="number" min="0" step="any" className={inputClass} value={lengthToInput(draft.lengthMeters, unitSystem)} onChange={(event) => set('lengthMeters', lengthFromInput(Number(event.target.value), unitSystem))} /></Field>
                ) : (
                  <Field label="Pixel count" htmlFor="run-pixels"><input id="run-pixels" type="number" min="0" step="1" className={inputClass} value={draft.pixelCount} onChange={(event) => set('pixelCount', Math.max(0, Math.round(Number(event.target.value))))} /></Field>
                )}
                <div className="rounded bg-slate-100 p-3 text-sm tabular-nums dark:bg-slate-800">
                  <span className="block text-xs text-slate-500 dark:text-slate-400">Calculated counterpart</span>
                  {draft.inputMode === 'length'
                    ? <strong>{load?.pixels ?? 0} px</strong>
                    : <strong>{load ? lengthToInput(load.lengthMeters, unitSystem).toFixed(2) : '0'} {unitLabel}</strong>}
                </div>
              </div>
            </div>

            <div className="md:col-span-2">
              <label htmlFor="brightness-slider" className={labelClass}><span className="mb-1 block">Brightness cap: <span className="tabular-nums">{draft.brightnessCapPercent}%</span></span></label>
              <div className="flex items-center gap-3">
                <input id="brightness-slider" type="range" min="1" max="100" className="flex-1" value={draft.brightnessCapPercent} onChange={(event) => set('brightnessCapPercent', Number(event.target.value))} />
                <input aria-label="Brightness percent" type="number" min="1" max="100" className={`${inputClass} w-24`} value={draft.brightnessCapPercent} onChange={(event) => set('brightnessCapPercent', Math.min(100, Math.max(1, Number(event.target.value))))} />
              </div>
            </div>

            <Field label="Wattage calculation mode" htmlFor="wattage-mode">
              <select id="wattage-mode" className={inputClass} value={draft.wattageMode} onChange={(event) => setDraft({ ...draft, ...changeWattageMode(draft, event.target.value as WattageMode, effectiveLed) })}>
                <option value="product_default">Product default</option>
                <option value="preset">Pixel wattage preset</option>
                <option value="custom_led">Custom W/physical LED</option>
                <option value="custom_meter">Custom W/m</option>
                <option value="custom_amps">Custom A/addressable pixel</option>
                <option value="custom">Custom W/addressable pixel</option>
              </select>
            </Field>
            {draft.wattageMode === 'preset' && (
              <Field label="Wattage preset" htmlFor="wattage-preset">
                <select id="wattage-preset" className={inputClass} value={draft.wattagePresetId ?? ''} onChange={(event) => set('wattagePresetId', event.target.value || undefined)}>
                  <option value="">Select preset…</option>
                  {Object.values(PIXEL_WATTAGE_PRESETS).map((preset) => <option key={preset.id} value={preset.id}>{preset.label} — {preset.wattsPerPixel} W/px</option>)}
                </select>
              </Field>
            )}
            {draft.wattageMode === 'custom_amps' && (
              <Field label="Amps per addressable pixel" htmlFor="custom-amps">
                <input id="custom-amps" type="number" min="0" step="any" placeholder="0.06 = 60 mA" className={inputClass}
                  value={draft.customAmpsPerPixel ?? ''} onChange={({ target }) => set('customAmpsPerPixel', target.valueAsNumber > 0 ? target.valueAsNumber : undefined)} />
              </Field>
            )}
            {draft.wattageMode === 'custom_meter' && (
              <Field label="Watts per meter" htmlFor="custom-meter-watts"><input id="custom-meter-watts" type="number" min="0" step="any" className={inputClass} value={draft.customWattsPerMeter ?? ''} onChange={({ target }) => set('customWattsPerMeter', target.valueAsNumber > 0 ? target.valueAsNumber : undefined)} /></Field>
            )}
            {draft.wattageMode === 'custom_led' && (
              <Field label="Watts per physical LED" htmlFor="custom-led-watts"><input id="custom-led-watts" type="number" min="0" step="any" className={inputClass} value={draft.customWattsPerLed ?? ''} onChange={(event) => set('customWattsPerLed', Number(event.target.value) || undefined)} /></Field>
            )}
            {draft.wattageMode === 'custom' && (
              <Field label="Custom watts per pixel" htmlFor="custom-watts"><input id="custom-watts" type="number" min="0" step="0.01" className={inputClass} value={draft.customWattsPerPixel ?? ''} onChange={(event) => set('customWattsPerPixel', Number(event.target.value) || undefined)} /></Field>
            )}

            <Field label="Feed position" htmlFor="feed-position">
              <select id="feed-position" className={inputClass} value={draft.feedPosition} onChange={(event) => set('feedPosition', event.target.value as FeedPosition)}>
                <option value="start">Start</option><option value="end">End</option><option value="center">Center</option><option value="both">Both ends</option>
              </select>
            </Field>
            <Field label={`Feed wire length (${unitLabel})`} htmlFor="feed-wire-length"><input id="feed-wire-length" type="number" min="0" step="any" className={inputClass} value={lengthToInput(draft.feedWireLengthMeters, unitSystem)} onChange={(event) => set('feedWireLengthMeters', lengthFromInput(Number(event.target.value), unitSystem))} /></Field>
            <Field label={`Data wire length (${unitLabel})`} htmlFor="data-wire-length"><input id="data-wire-length" type="number" min="0" step="any" className={inputClass} value={draft.dataWireLengthMeters === undefined ? '' : lengthToInput(draft.dataWireLengthMeters, unitSystem)} placeholder="Same as feed" onChange={(event) => set('dataWireLengthMeters', event.target.value === '' ? undefined : lengthFromInput(Number(event.target.value), unitSystem))} /></Field>
            <Field label="Feed wire gauge - input only" htmlFor="wire-gauge">
              <select id="wire-gauge" className={inputClass} value={draft.feedWireGaugeAwg ?? ''} onChange={event => set('feedWireGaugeAwg', parseWireGauge(event.target.value))}>
                <RunGaugeOptions selected={draft.feedWireGaugeAwg} standard={project.assumptions.wireStandard} />
              </select>
            </Field>

            <Field label="Injection mode" htmlFor="injection-mode">
              <select id="injection-mode" className={inputClass} value={draft.injectionModeOverride ?? 'inherit'} onChange={(event) => set('injectionModeOverride', event.target.value === 'inherit' ? undefined : event.target.value as InjectionMode)}>
                <InjectionModeOptions allowInherit />
              </select>
            </Field>
            {draft.injectionModeOverride === 'custom_interval' && (
              <>
                <Field label="Custom interval (pixels)" htmlFor="custom-interval-pixels"><input id="custom-interval-pixels" type="number" min="1" className={inputClass} value={draft.customInjectionIntervalPixels ?? ''} onChange={(event) => set('customInjectionIntervalPixels', Number(event.target.value) || undefined)} /></Field>
                <Field label={`Custom interval (${unitLabel})`} htmlFor="custom-interval-length"><input id="custom-interval-length" type="number" min="0" step="any" className={inputClass} value={draft.customInjectionIntervalMeters ? lengthToInput(draft.customInjectionIntervalMeters, unitSystem) : ''} onChange={(event) => set('customInjectionIntervalMeters', lengthFromInput(Number(event.target.value), unitSystem) || undefined)} /></Field>
              </>
            )}

            <div className="md:col-span-2"><ManualInjectionPoints run={draft} load={load} unitSystem={unitSystem} onChange={(patch) => setDraft((current) => ({ ...current, ...patch }))} /></div>
            <RunChainFields project={project} run={draft} libraries={libraries} idPrefix="run-chain" inputClass={inputClass} labelClass={labelClass} onChange={(updates) => setDraft((current) => ({ ...current, ...updates }))} />
            <Field label="Controller & port assignment" htmlFor="controller-assignment">
              <select id="controller-assignment" className={inputClass} value={assignmentValue} disabled={Boolean(draft.dataFromRunId)} onChange={(event) => {
                if (event.target.value === 'auto') {
                  setDraft((current) => ({ ...current, dataDisconnected: undefined, controllerInstanceId: undefined, controllerPort: undefined }));
                } else if (event.target.value.startsWith('manual:')) {
                  setDraft((current) => ({ ...current, dataDisconnected: undefined, controllerInstanceId: event.target.value.slice(7), controllerPort: undefined }));
                } else {
                  const [controllerId, port] = event.target.value.split(':');
                  setDraft((current) => ({ ...current, dataDisconnected: undefined, controllerInstanceId: controllerId, controllerPort: Number(port) }));
                }
              }}>
                {draft.dataDisconnected && <option disabled value="off">Disconnected</option>}
                <option value="auto">{autoControllersOff ? 'Unassigned (manual only)' : 'Auto-assign'}</option>
                {draft.controllerInstanceId && !draft.controllerPort && (
                  <option value={`manual:${draft.controllerInstanceId}`}>{project.controllers.find((controller) => controller.id === draft.controllerInstanceId)?.label ?? 'Controller'} — manual instance (no port chosen)</option>
                )}
                <DataPortOptions options={ports} />
              </select>
              {clockConflict && <span role="alert">Choose a data + clock output for this SPI strip.</span>}
            </Field>
            <Field label="Controller model preference" htmlFor="controller-preference">
              <RunControllerPreference id="controller-preference" project={project} libraries={libraries} run={draft} chained={Boolean(draft.dataFromRunId)} onChange={(preferredControllerId) => set('preferredControllerId', preferredControllerId)} />
            </Field>
            <Field label="Manual PSU group ID (optional)" htmlFor="psu-group"><input id="psu-group" className={inputClass} value={draft.psuGroupId ?? ''} disabled={Boolean(draft.powerFromRunId)} onChange={(event) => set('psuGroupId', event.target.value || undefined)} /></Field>
            <Field label="Preferred PSU override" htmlFor="preferred-psu">
              <RunPreferredPsuControl id="preferred-psu" project={project} libraries={libraries} voltage={effectiveLed?.voltage} value={draft.preferredPsuId} chained={Boolean(draft.powerFromRunId)} direct={Boolean(draft.psuInstanceId || draft.powerStepDownId)} distroFed={Boolean(draft.distroInstanceId)} receiverFed={Boolean(draft.powerReceiverId || draft.powerControllerId)} disconnected={Boolean(draft.powerDisconnected)} onChange={(preferredPsuId) => set('preferredPsuId', preferredPsuId)} />
            </Field>
            {draft.powerStepDownId && <div className="rounded bg-teal-50 px-2.5 py-2 text-xs font-medium text-teal-800 dark:bg-teal-950 dark:text-teal-200">Power: {stepDownDescription(project, draft.powerStepDownId)}</div>}
            <Field label="Power supply (direct feed)" htmlFor="psu-instance-assignment">
              <select id="psu-instance-assignment" className={inputClass} value={draft.powerDisconnected ? 'off' : draft.psuInstanceId ?? ''} disabled={Boolean(draft.powerFromRunId)} onChange={(event) => setDraft((current) => ({ ...current, powerDisconnected: undefined, powerReceiverId: event.target.value ? undefined : current.powerReceiverId, receiverPowerOutput: event.target.value ? undefined : current.receiverPowerOutput, powerControllerId: event.target.value ? undefined : current.powerControllerId, controllerPowerOutput: event.target.value ? undefined : current.controllerPowerOutput, powerFromRunId: event.target.value ? undefined : current.powerFromRunId, powerStepDownId: event.target.value ? undefined : current.powerStepDownId, psuInstanceId: event.target.value || undefined, distroInstanceId: event.target.value ? undefined : current.distroInstanceId }))}>
                {draft.powerDisconnected && <option disabled value="off">Disconnected</option>}
                <option value="">{project.assumptions.autoPsuEnabled === false ? 'None — manual only' : 'None — automatic grouping'}</option>
                {project.psus.map((psu) => <option key={psu.id} value={psu.id}>{psu.label}</option>)}
              </select>
            </Field>
            {(draft.powerReceiverId || receiverPowerOptions(project).length > 0) && (
              <Field label="Receiver power output" htmlFor="receiver-power-assignment">
                <ReceiverPowerPicker id="receiver-power-assignment" project={project} run={draft} onChange={(updates) => setDraft((current) => ({ ...current, ...updates, ...(updates.powerReceiverId ? { powerStepDownId: undefined } : {}) }))} />
              </Field>
            )}
            {(draft.powerControllerId || controllerPowerOptions(project, libraries).length > 0) && (
              <Field label="Controller power output" htmlFor="controller-power-assignment">
                <ControllerPowerPicker id="controller-power-assignment" project={project} libraries={libraries} run={draft} onChange={(updates) => setDraft((current) => ({ ...current, ...updates, ...(updates.powerControllerId ? { powerStepDownId: undefined } : {}) }))} />
              </Field>
            )}
            <Field label="Power distro (feeds this strip)" htmlFor="distro-assignment">
              <select id="distro-assignment" className={inputClass} value={draft.powerDisconnected ? 'off' : draft.distroInstanceId ?? ''} disabled={Boolean(draft.powerFromRunId)} onChange={(event) => setDraft((current) => ({ ...current, powerDisconnected: undefined, powerReceiverId: event.target.value ? undefined : current.powerReceiverId, receiverPowerOutput: event.target.value ? undefined : current.receiverPowerOutput, powerControllerId: event.target.value ? undefined : current.powerControllerId, controllerPowerOutput: event.target.value ? undefined : current.controllerPowerOutput, powerFromRunId: event.target.value ? undefined : current.powerFromRunId, powerStepDownId: event.target.value ? undefined : current.powerStepDownId, distroInstanceId: event.target.value || undefined, psuInstanceId: event.target.value ? undefined : current.psuInstanceId }))}>
                {draft.powerDisconnected && <option disabled value="off">Disconnected</option>}
                <option value="">{project.assumptions.autoPsuEnabled === false ? 'None — manual only' : 'None — automatic grouping'}</option>
                {project.distros.filter(suppliesPower).map((distro) => <option key={distro.id} value={distro.id}>{distro.label}</option>)}
              </select>
            </Field>
            <label htmlFor="run-notes" className={`${labelClass} md:col-span-2`}><span className="mb-1 block">Notes</span><textarea id="run-notes" className={`${inputClass} min-h-20`} value={draft.notes ?? ''} onChange={(event) => set('notes', event.target.value)} /></label>
          </div>

          <aside className="h-fit rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Live electrical preview</h3>
            {led && load ? (
              <dl className="mt-3 space-y-2 text-sm tabular-nums">
                <div className="flex justify-between"><dt className="text-slate-500">Pixels</dt><dd>{load.pixels}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">Channels</dt><dd>{load.pixels * (effectiveLed?.channelsPerPixel ?? led.channelsPerPixel)}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">LEDs/m</dt><dd>{effectiveLed ? (effectiveLed.pixelsPerUnit * (effectiveLed.ledsPerPixel ?? 1)).toFixed(1) : '—'}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">Total LEDs</dt><dd>{load.totalLeds}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">Watts</dt><dd>{load.watts.toFixed(1)} W</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">Amps</dt><dd>{load.amps.toFixed(2)} A</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">W/pixel</dt><dd>{Number(load.effectiveWattsPerPixel.toFixed(4))} W</dd></div>
                {load.ledsPerPixel > 1 && <div className="flex justify-between"><dt className="text-slate-500">Average W/LED</dt><dd>{Number((load.effectiveWattsPerPixel / load.ledsPerPixel).toFixed(4))} W</dd></div>}
              </dl>
            ) : <p className="mt-2 text-sm text-slate-500">Select an LED product.</p>}
            {led && !led.verified && <p className="mt-4 rounded bg-amber-100 p-2 text-xs text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">Verify against datasheet before ordering.</p>}
          </aside>
        </div>

        <footer className="sticky bottom-0 flex justify-end gap-2 border-t border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-slate-900">
          <button type="button" className="rounded border border-slate-300 px-4 py-2 text-sm dark:border-slate-700" onClick={onClose}>Cancel</button>
          <button type="button" className="rounded bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500" onClick={save}>{run ? 'Save Changes' : 'Add Strip'}</button>
        </footer>
      </section>
    </div>
  );
}
