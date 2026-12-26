import { feetToMeters, metersToFeet } from '../../engine/units';
import type { CalculationAssumptions, InjectionMode, UnitSystem } from '../../types/models';
import { InjectionModeOptions } from './InjectionModeOptions';

const inputClass = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
type IntervalKey = 'commonInjectionPixels5V' | 'commonInjectionPixels12V' | 'commonInjectionPixels24V'
  | 'customInjectionIntervalPixels' | 'customInjectionIntervalMeters';

export function InjectionSettings({ settings, unitSystem, change }: {
  settings: CalculationAssumptions;
  unitSystem: UnitSystem;
  change: (patch: Partial<CalculationAssumptions>) => void;
}) {
  const newMode = settings.autoInjectionEnabled ? settings.newStripInjectionMode : undefined;
  const imperial = unitSystem === 'imperial';

  function interval(key: IntervalKey, label: string) {
    const length = key === 'customInjectionIntervalMeters';
    const value = settings[key];
    const display = value === undefined ? '' : length && imperial ? Number(metersToFeet(value).toFixed(6)) : value;
    return <label className="min-w-0 font-medium">{label}
      <input key={`${key}:${display}:${unitSystem}`} type="number" className={inputClass} defaultValue={display}
        required={!key.startsWith('custom')} min={length ? 0 : 1} step={length ? 'any' : 1}
        onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
        onBlur={({ currentTarget: input }) => {
          if (input.value === String(display)) return;
          const n = input.valueAsNumber;
          if (!input.validity.valid || n === 0) {
            input.value = String(display);
            return;
          }
          change({ [key]: input.value === '' ? undefined : length && imperial ? feetToMeters(n) : n });
        }} />
    </label>;
  }

  function intervalFields(mode: InjectionMode) {
    if (mode === 'common_rule') return <div>
      <p className="mb-1 font-semibold">Pixels between injections</p>
      <div className="grid grid-cols-3 gap-2">
        {interval('commonInjectionPixels5V', '5 V')}
        {interval('commonInjectionPixels12V', '12 V')}
        {interval('commonInjectionPixels24V', '24 V')}
      </div>
    </div>;
    if (mode === 'custom_interval') return <div className="space-y-1">
      <div className="grid grid-cols-2 gap-2">
        {interval('customInjectionIntervalPixels', 'Custom interval (pixels)')}
        {interval('customInjectionIntervalMeters', `Custom interval (${imperial ? 'ft' : 'm'})`)}
      </div>
      <p className="text-slate-500 dark:text-slate-400">Leave pixels blank to use the length interval.</p>
    </div>;
    return null;
  }

  return <fieldset className="min-w-0 space-y-3 rounded-md border border-slate-200 p-3 text-xs dark:border-slate-700">
    <legend className="px-1 font-semibold">Power injection</legend>
    <div className="space-y-1">
      <label className="block font-medium">Project default
        <select className={inputClass} value={settings.injectionMode}
          onChange={event => change({ injectionMode: event.target.value as InjectionMode })}>
          <InjectionModeOptions />
        </select>
      </label>
      <p className="text-slate-500 dark:text-slate-400">Strips follow this setting unless they have their own mode.</p>
    </div>
    {intervalFields(settings.injectionMode)}
    <label className="flex cursor-pointer items-center gap-2 font-medium">
      <input type="checkbox" checked={newMode !== undefined} className="accent-sky-600"
        onChange={event => change(event.target.checked
          ? { autoInjectionEnabled: true, newStripInjectionMode: settings.newStripInjectionMode ?? settings.injectionMode }
          : { autoInjectionEnabled: false })} />
      Override for new strips
    </label>
    {newMode && <div className="space-y-2 border-l-2 border-sky-500 pl-3">
      <label className="block font-medium">Mode for new strips
        <select className={inputClass} value={newMode}
          onChange={event => change({ newStripInjectionMode: event.target.value as InjectionMode })}>
          <InjectionModeOptions />
        </select>
      </label>
      {newMode !== settings.injectionMode && intervalFields(newMode)}
      <p className="text-slate-500 dark:text-slate-400">New strips keep this mode even if the project default changes.</p>
    </div>}
  </fieldset>;
}
