import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { PIXEL_WATTAGE_PRESETS } from '../../engine/constants';
import { controllerOutputs } from '../../engine/receivers';
import type { FeedPosition, Libraries, Project, Run, WattageMode } from '../../types/models';
import { useAppStore } from '../../store/useAppStore';
import { LedProductPicker } from './LedProductPicker';

const inputClass = 'w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

interface BulkEditModalProps {
  open: boolean;
  onClose: () => void;
  project: Project;
  libraries: Libraries;
  initialSelectedRunIds?: readonly string[];
}

export function BulkEditModal({ open, onClose, project, libraries, initialSelectedRunIds }: BulkEditModalProps) {
  const bulkUpdateRuns = useAppStore((state) => state.bulkUpdateRuns);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [groupFilter, setGroupFilter] = useState('all');
  const [brightnessEnabled, setBrightnessEnabled] = useState(false);
  const [brightness, setBrightness] = useState(100);
  const [ledEnabled, setLedEnabled] = useState(false);
  const [ledProductId, setLedProductId] = useState(libraries.leds[0]?.id ?? '');
  const [wattageEnabled, setWattageEnabled] = useState(false);
  const [wattageMode, setWattageMode] = useState<WattageMode>('product_default');
  const [wattagePresetId, setWattagePresetId] = useState('');
  const [customWattsPerPixel, setCustomWattsPerPixel] = useState(0.3);
  const [customWattsPerLed, setCustomWattsPerLed] = useState(0.3);
  const [feedEnabled, setFeedEnabled] = useState(false);
  const [feedPosition, setFeedPosition] = useState<FeedPosition>('start');
  const [groupEnabled, setGroupEnabled] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [controllerMode, setControllerMode] = useState<'unchanged' | 'auto' | string>('unchanged');

  const groups = useMemo(() => [...new Set(project.runs.map((run) => run.group).filter((group): group is string => Boolean(group)))], [project.runs]);
  const visibleRuns = groupFilter === 'all' ? project.runs : project.runs.filter((run) => run.group === groupFilter);
  const liveSelectedIds = useMemo(() => {
    const liveIds = new Set(project.runs.map((run) => run.id));
    return [...selectedIds].filter((id) => liveIds.has(id));
  }, [selectedIds, project.runs]);

  useEffect(() => {
    if (open) {
      // Seed once per open/project switch so mid-modal checkbox and group controls are not overwritten.
      const requested = initialSelectedRunIds ?? [];
      const seeded = requested.length > 0
        ? requested.filter((id) => project.runs.some((run) => run.id === id))
        : project.runs.map((run) => run.id);
      setSelectedIds(new Set(seeded));
      setGroupFilter('all');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project.id]);

  useEffect(() => {
    if (!open) return;
    const listener = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [open, onClose]);

  if (!open) return null;

  const toggle = (runId: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(runId)) next.delete(runId);
      else next.add(runId);
      return next;
    });
  };

  const apply = () => {
    const updates: Partial<Run> = {};
    if (brightnessEnabled) updates.brightnessCapPercent = brightness;
    if (ledEnabled) updates.ledProductId = ledProductId;
    if (wattageEnabled) {
      updates.wattageMode = wattageMode;
      updates.wattagePresetId = wattageMode === 'preset' ? wattagePresetId || undefined : undefined;
      updates.customWattsPerPixel = wattageMode === 'custom' ? customWattsPerPixel : undefined;
      updates.customWattsPerLed = wattageMode === 'custom_led' ? customWattsPerLed : undefined;
    }
    if (feedEnabled) updates.feedPosition = feedPosition;
    if (groupEnabled) updates.group = groupName || undefined;
    if (controllerMode === 'auto') {
      updates.controllerInstanceId = undefined;
      updates.controllerPort = undefined;
    } else if (controllerMode !== 'unchanged') {
      const [controllerId, port] = controllerMode.split(':');
      updates.controllerInstanceId = controllerId;
      updates.controllerPort = Number(port);
    }
    bulkUpdateRuns(project.id, liveSelectedIds, updates);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section role="dialog" aria-modal="true" aria-labelledby="bulk-edit-title" className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <header className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <h2 id="bulk-edit-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">Bulk Edit Runs</h2>
          <button type="button" aria-label="Close bulk editor" className="rounded p-2 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={onClose}><X size={18} /></button>
        </header>

        <div className="grid gap-5 p-5 md:grid-cols-[280px_1fr]">
          <aside className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <label htmlFor="group-filter" className="mb-1 block text-xs font-medium text-slate-500">Filter by group</label>
            <select id="group-filter" className={inputClass} value={groupFilter} onChange={(event) => setGroupFilter(event.target.value)}>
              <option value="all">All groups</option>
              {groups.map((group) => <option key={group} value={group}>{group}</option>)}
            </select>
            <div className="mt-3 flex gap-2 text-xs">
              <button type="button" className="rounded border px-2 py-1 dark:border-slate-700" onClick={() => setSelectedIds(new Set(visibleRuns.map((run) => run.id)))}>Select visible</button>
              <button type="button" className="rounded border px-2 py-1 dark:border-slate-700" onClick={() => setSelectedIds(new Set())}>Clear</button>
            </div>
            <div className="mt-3 max-h-72 space-y-1 overflow-y-auto">
              {visibleRuns.map((run) => (
                <label key={run.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-slate-100 dark:hover:bg-slate-800">
                  <input type="checkbox" checked={selectedIds.has(run.id)} onChange={() => toggle(run.id)} />
                  <span className="min-w-0 flex-1 truncate">{run.name}</span>
                  {run.group && <span className="rounded bg-slate-200 px-1.5 text-[10px] dark:bg-slate-700">{run.group}</span>}
                </label>
              ))}
            </div>
            <p className="mt-3 text-xs text-slate-500">{liveSelectedIds.length} runs selected</p>
          </aside>

          <div className="grid gap-3">
            <label className="flex items-center gap-3 rounded border border-slate-200 p-3 dark:border-slate-800">
              <input type="checkbox" checked={brightnessEnabled} onChange={(event) => setBrightnessEnabled(event.target.checked)} />
              <span className="w-40 text-sm">Brightness cap</span>
              <input aria-label="Bulk brightness" type="number" min="1" max="100" className={inputClass} value={brightness} disabled={!brightnessEnabled} onChange={(event) => setBrightness(Math.min(100, Math.max(1, Number(event.target.value))))} />
            </label>

            <div className="flex items-center gap-3 rounded border border-slate-200 p-3 dark:border-slate-800">
              <label className="flex items-center gap-3">
                <input type="checkbox" checked={ledEnabled} onChange={(event) => setLedEnabled(event.target.checked)} />
                <span className="w-40 text-sm">LED product</span>
              </label>
              <div className="min-w-0 flex-1">
                <LedProductPicker ariaLabel="Bulk LED product" leds={libraries.leds} value={ledProductId} disabled={!ledEnabled} onChange={setLedProductId} />
              </div>
            </div>

            <div className="rounded border border-slate-200 p-3 dark:border-slate-800">
              <label className="flex items-center gap-3">
                <input type="checkbox" checked={wattageEnabled} onChange={(event) => setWattageEnabled(event.target.checked)} />
                <span className="w-40 text-sm">Wattage mode</span>
                <select aria-label="Bulk wattage mode" className={inputClass} value={wattageMode} disabled={!wattageEnabled} onChange={(event) => setWattageMode(event.target.value as WattageMode)}>
                  <option value="product_default">Product default</option><option value="preset">Preset</option>
                  <option value="custom_led">Custom W/physical LED</option><option value="custom">Custom W/addressable pixel</option>
                </select>
              </label>
              {wattageEnabled && wattageMode === 'preset' && (
                <select aria-label="Bulk wattage preset" className={`${inputClass} mt-2`} value={wattagePresetId} onChange={(event) => setWattagePresetId(event.target.value)}>
                  <option value="">Select preset…</option>
                  {Object.values(PIXEL_WATTAGE_PRESETS).map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
                </select>
              )}
              {wattageEnabled && wattageMode === 'custom' && (
                <input aria-label="Bulk custom watts per pixel" type="number" min="0" step="any" className={`${inputClass} mt-2`} value={customWattsPerPixel} onChange={(event) => setCustomWattsPerPixel(Number(event.target.value))} />
              )}
              {wattageEnabled && wattageMode === 'custom_led' && (
                <input aria-label="Bulk custom watts per LED" type="number" min="0" step="any" className={`${inputClass} mt-2`} value={customWattsPerLed} onChange={(event) => setCustomWattsPerLed(Number(event.target.value))} />
              )}
            </div>

            <label className="flex items-center gap-3 rounded border border-slate-200 p-3 dark:border-slate-800">
              <input type="checkbox" checked={feedEnabled} onChange={(event) => setFeedEnabled(event.target.checked)} />
              <span className="w-40 text-sm">Feed position</span>
              <select aria-label="Bulk feed position" className={inputClass} value={feedPosition} disabled={!feedEnabled} onChange={(event) => setFeedPosition(event.target.value as FeedPosition)}>
                <option value="start">Start</option><option value="end">End</option><option value="center">Center</option><option value="both">Both</option>
              </select>
            </label>

            <label className="flex items-center gap-3 rounded border border-slate-200 p-3 dark:border-slate-800">
              <input type="checkbox" checked={groupEnabled} onChange={(event) => setGroupEnabled(event.target.checked)} />
              <span className="w-40 text-sm">Group name</span>
              <input aria-label="Bulk group name" className={inputClass} value={groupName} disabled={!groupEnabled} onChange={(event) => setGroupName(event.target.value)} placeholder="Blank clears group" />
            </label>

            <label className="flex items-center gap-3 rounded border border-slate-200 p-3 dark:border-slate-800">
              <span className="w-40 text-sm">Controller assignment</span>
              <select aria-label="Bulk controller assignment" className={inputClass} value={controllerMode} onChange={(event) => setControllerMode(event.target.value)}>
                <option value="unchanged">Leave unchanged</option>
                <option value="auto" disabled={project.assumptions.autoControllerEnabled === false}>{project.assumptions.autoControllerEnabled === false ? 'Reset to Auto-assign (automatic off)' : 'Reset to Auto-assign'}</option>
                {project.controllers.flatMap((controller) => controllerOutputs(controller, libraries).map((output) => <option key={`${controller.id}:${output.port}`} value={`${controller.id}:${output.port}`}>{controller.label} — Port {output.port}{output.receiver ? ` · ${output.label}` : ''}</option>))}
              </select>
            </label>
          </div>
        </div>

        <footer className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4 dark:border-slate-800">
          <button type="button" className="rounded border border-slate-300 px-4 py-2 text-sm dark:border-slate-700" onClick={onClose}>Cancel</button>
          <button type="button" className="rounded bg-sky-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={liveSelectedIds.length === 0} onClick={apply}>Apply to {liveSelectedIds.length} Runs</button>
        </footer>
      </section>
    </div>
  );
}
