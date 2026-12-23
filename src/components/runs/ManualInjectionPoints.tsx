import { useEffect, useId, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { RunLoad } from '../../engine/load';
import { manualInjectionPixel } from '../../engine/powerPlan';
import { feetToMeters, formatLength } from '../../engine/units';
import type { Run, UnitSystem } from '../../types/models';

export function ManualInjectionPoints({ run, load, unitSystem, onChange, focusRequest, onFocusHandled }: {
  run: Run;
  load?: RunLoad;
  unitSystem: UnitSystem;
  onChange: (patch: Partial<Run>) => void;
  focusRequest?: number;
  onFocusHandled?: () => void;
}) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [distance, setDistance] = useState('');
  const [error, setError] = useState('');
  const points = run.manualInjectionPositionsMeters ?? [];
  const unit = unitSystem === 'imperial' ? 'ft' : 'm';
  const ready = Boolean(load && load.lengthMeters > 0 && load.pixels > 0);
  useEffect(() => {
    if (focusRequest === undefined || !inputRef.current) return;
    inputRef.current.scrollIntoView({ block: 'nearest' });
    inputRef.current.focus({ preventScroll: true });
    onFocusHandled?.();
  }, [focusRequest, onFocusHandled]);
  function add() {
    if (!load || !ready) return;
    const value = Number(distance);
    const meters = unitSystem === 'imperial' ? feetToMeters(value) : value;
    const pixel = manualInjectionPixel(meters, load);
    if (pixel === undefined) {
      setError(`Enter a distance greater than zero and within the ${formatLength(load.lengthMeters, unitSystem)} strip.`);
      return;
    }
    if (run.powerInputAtInjection && run.feedPosition === 'end' && pixel === manualInjectionPixel(load.lengthMeters, load)) {
      setError('Primary power already enters through the strip end injection.');
      return;
    }
    if (points.some((point) => manualInjectionPixel(point, load) === pixel)) {
      setError('There is already a manual tap at this pixel.');
      return;
    }
    onChange({ manualInjectionPositionsMeters: [...points, meters].sort((a, b) => a - b) });
    setDistance('');
    setError('');
  }
  return <div className="space-y-2 rounded border border-slate-200 bg-white/60 p-2.5 text-xs dark:border-slate-700 dark:bg-slate-900/60">
    <h4 className="font-semibold">Manual power injection</h4>
    <p className="text-slate-500 dark:text-slate-400">Measure from the strip start, not along the power cable. Taps use the strip's PSU or distro feed. Choose Manual points only to replace automatic suggestions. Edit each cable gauge in Power Plan or the Wiring Diagram.</p>
    <label htmlFor={id} className="block text-[11px] font-medium">Distance from strip start ({unit})</label>
    <div className="flex items-center gap-2">
      <input ref={inputRef} id={id} type="number" min="0" step="any" disabled={!ready} value={distance} aria-invalid={Boolean(error)}
        className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 py-1 dark:border-slate-700 dark:bg-slate-950"
        onChange={(event) => { setDistance(event.target.value); setError(''); }}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add(); } }} />
      <button type="button" disabled={!ready || distance === ''} className="inline-flex shrink-0 items-center gap-1 rounded bg-sky-700 px-2 py-1.5 font-medium text-white hover:bg-sky-600 disabled:opacity-50" onClick={add}>
        <Plus size={13} />Add injection
      </button>
    </div>
    {!ready && <p className="text-slate-500">Set a strip length or pixel count first.</p>}
    {error && <p role="alert" className="text-red-600 dark:text-red-400">{error}</p>}
    {points.length > 0 && <ul className="divide-y divide-slate-200 dark:divide-slate-700">
      {points.map((meters, index) => {
        const position = formatLength(meters, unitSystem);
        return <li key={`${meters}:${index}`} className="flex items-center justify-between gap-2 py-1">
          <span>{position} from start{load && manualInjectionPixel(meters, load) === undefined && <span className="ml-1 text-amber-700 dark:text-amber-400">Outside strip length</span>}</span>
          <button type="button" aria-label={`Remove injection at ${position}`} className="rounded p-1 text-slate-500 hover:text-red-600" onClick={() => {
            const remaining = points.filter((_, pointIndex) => pointIndex !== index);
            onChange({ manualInjectionPositionsMeters: remaining.length ? remaining : undefined });
            setError('');
          }}><Trash2 size={13} /></button>
        </li>;
      })}
    </ul>}
  </div>;
}
