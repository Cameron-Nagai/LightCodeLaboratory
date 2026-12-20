import { Plus, Trash2 } from 'lucide-react';
import type { MainsPlan } from '../engine';
import { appendAcMain, configuredMainSource, editMains, projectMains, setMainSource } from '../engine/mains';
import { useAppStore } from '../store/useAppStore';
import type { AppState } from '../store/useAppStore';
import type { AcMain, Project } from '../types/models';

const inputClass = 'min-w-0 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
const smallButtonClass = 'inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800';

function updateMains(project: Project, next: AcMain[], updateProject: AppState['updateProject']) {
  updateProject(project.id, editMains(project, next));
}

export function MainsSourceSelect({ project, mains, supplyKey }: { project: Project; mains: MainsPlan; supplyKey: string }) {
  const updateProject = useAppStore((state) => state.updateProject);
  const feed = mains.feeds.find((candidate) => candidate.key === supplyKey);
  const mode = configuredMainSource(project, feed ?? { key: supplyKey });
  const value = mode === 'off' || mains.circuits.some((main) => main.id === mode) ? mode : 'auto';
  const resolved = feed?.mainId ? mains.circuits.find((main) => main.id === feed.mainId) : undefined;
  return (
    <select
      aria-label={`AC mains for ${feed?.label ?? supplyKey}`}
      className={inputClass}
      value={value}
      onChange={(event) => updateProject(project.id, setMainSource(project, supplyKey, event.target.value, mains.feeds))}
    >
      <option value="auto">Auto{resolved && value === 'auto' ? ` (${resolved.name})` : ''}</option>
      {mains.circuits.map((main) => <option key={main.id} value={main.id}>{main.name} · {main.voltage}V</option>)}
      <option value="off">Disconnected</option>
    </select>
  );
}

export function MainFields({ project, mains, main, showAdd = false }: { project: Project; mains: MainsPlan; main: MainsPlan['circuits'][number]; showAdd?: boolean }) {
  const updateProject = useAppStore((state) => state.updateProject);
  const configured = projectMains(project);
  const update = (patch: Partial<AcMain>) => updateMains(project, configured.map((candidate) => candidate.id === main.id ? { ...candidate, ...patch } : candidate), updateProject);
  const add = () => {
    const added = appendAcMain(project);
    updateProject(project.id, added.patch);
  };
  const remove = () => {
    if (configured.length <= 1) return;
    if (!window.confirm(`Remove "${main.name}"? Supplies assigned to it revert to Auto.`)) return;
    updateMains(project, configured.filter((candidate) => candidate.id !== main.id), updateProject);
  };
  const over = main.overloaded;
  const feedCount = mains.feeds.filter((feed) => feed.mainId === main.id).length;
  return (
    <div className="grid gap-2">
      <label className="text-xs font-medium text-slate-500 dark:text-slate-400">Name
        <input className={`${inputClass} mt-1`} value={main.name} onChange={(event) => update({ name: event.target.value })} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs font-medium text-slate-500 dark:text-slate-400">Voltage
          <select className={`${inputClass} mt-1`} value={main.voltage} onChange={(event) => update({ voltage: Number(event.target.value) as AcMain['voltage'] })}>
            <option value="120">120 V</option><option value="240">240 V</option>
          </select>
        </label>
        <label className="text-xs font-medium text-slate-500 dark:text-slate-400">Breaker
          <select className={`${inputClass} mt-1`} value={main.breakerRatingAmps} onChange={(event) => update({ breakerRatingAmps: Number(event.target.value) as AcMain['breakerRatingAmps'] })}>
            <option value="15">15 A</option><option value="20">20 A</option>
          </select>
        </label>
      </div>
      <div className={`rounded-md px-2 py-1.5 font-mono text-[11px] tabular-nums ${over ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-200' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>
        {main.acWatts.toFixed(1)}{main.hasRatedVa ? ' VA est.' : ' W AC'} · {main.mainsAmps.toFixed(2)} A / {main.breakerRatingAmps} A · {main.loadPercent.toFixed(1)}% ({Number((project.assumptions.breakerMaxLoadFactor * 100).toFixed(2))}% max, {main.breakerLimitAmps.toFixed(1)} A continuous) · {feedCount} suppl{feedCount === 1 ? 'y' : 'ies'}
      </div>
      <div className="flex gap-2">
        {showAdd && <button type="button" className={smallButtonClass} onClick={add}><Plus size={12} />Add AC mains</button>}
        <button type="button" className={`${smallButtonClass} text-red-600 dark:text-red-300`} disabled={configured.length <= 1} title={configured.length <= 1 ? 'At least one AC mains is required' : 'Supplies assigned to this main revert to Auto'} onClick={remove}><Trash2 size={12} />Remove</button>
      </div>
    </div>
  );
}

/** Automatic AC mains preferences: opt-in toggle plus the preferred specs for circuits the planner adds. */
export function AutoMainsPreferences({ project }: { project: Project }) {
  const updateProject = useAppStore((state) => state.updateProject);
  const update = (patch: Partial<Project['assumptions']>) => updateProject(project.id, {
    assumptions: { ...project.assumptions, ...patch },
  });
  const enabled = project.assumptions.autoMainsEnabled === true;
  const voltage = project.assumptions.autoMainsVoltage ?? project.mainsVoltage;
  const breaker = project.assumptions.autoMainsBreakerAmps ?? project.breakerRatingAmps;
  const modeButton = (value: boolean, label: string) => (
    <button
      type="button"
      aria-pressed={enabled === value}
      className={`rounded border px-2.5 py-1 text-xs font-medium ${enabled === value
        ? 'border-sky-500 bg-sky-50 text-sky-700 dark:border-sky-600 dark:bg-sky-950/50 dark:text-sky-300'
        : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'}`}
      onClick={() => update({ autoMainsEnabled: value })}
    >{label}</button>
  );
  return (
    <div data-testid="auto-mains-preferences" className="mt-3 rounded-md border border-slate-200 px-3 py-2 dark:border-slate-800">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Automatic AC mains</span>
        {modeButton(true, 'On')}
        {modeButton(false, 'Off')}
      </div>
      {enabled && (
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">Preferred voltage
            <select aria-label="Automatic mains voltage" className={`${inputClass} mt-1 w-24`} value={voltage} onChange={(event) => update({ autoMainsVoltage: Number(event.target.value) as 120 | 240 })}>
              <option value="120">120 V</option><option value="240">240 V</option>
            </select>
          </label>
          <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">Preferred breaker
            <select aria-label="Automatic mains breaker" className={`${inputClass} mt-1 w-24`} value={breaker} onChange={(event) => update({ autoMainsBreakerAmps: Number(event.target.value) as 15 | 20 })}>
              <option value="15">15 A</option><option value="20">20 A</option>
            </select>
          </label>
        </div>
      )}
      <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
        {enabled
          ? 'When supplies outgrow the continuous capacity of the circuits below, new circuits are added at the preferred specs and supplies balance across them automatically. Existing circuits are never changed; empty ones can be removed manually.'
          : 'Supplies balance across the circuits below only. Turn on to add circuits automatically as loads grow.'}
      </p>
    </div>
  );
}

export function MainsSettings({ project, mains }: { project: Project; mains: MainsPlan }) {
  const updateProject = useAppStore((state) => state.updateProject);
  const add = () => {
    const added = appendAcMain(project);
    updateProject(project.id, added.patch);
  };
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900" aria-label="AC mains settings">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h2 className="font-semibold">AC Mains</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">Automatic assignment balances supplies after manual choices. Check supply AC input ratings before installation.</p>
        </div>
        <button type="button" className={smallButtonClass} onClick={add}><Plus size={13} />Add AC mains</button>
      </div>
      <AutoMainsPreferences project={project} />
      <div className="mt-3 grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 16rem), 1fr))' }}>
        {mains.circuits.map((main) => {
          const feeds = mains.feeds.filter((feed) => feed.mainId === main.id);
          return (
            <article key={main.id} className={`min-w-0 rounded-lg border p-3 ${main.overloaded ? 'border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/30' : 'border-slate-200 dark:border-slate-800'}`}>
              <MainFields project={project} mains={mains} main={main} />
              <div className="mt-2 border-t border-slate-200 pt-2 text-[11px] break-words text-slate-500 dark:border-slate-800 dark:text-slate-400">
                {feeds.length ? `Supplies: ${feeds.map((feed) => feed.label).join(', ')}` : 'No supplies assigned'}
              </div>
            </article>
          );
        })}
      </div>
      <div className="mt-4 grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 16rem), 1fr))' }}>
        <h3 className="col-span-full text-sm font-semibold">Supply assignments</h3>
        {mains.feeds.map((feed) => <label key={feed.key} className="grid min-w-0 gap-1 text-xs font-medium text-slate-500 dark:text-slate-400">
          <span className="break-words">{feed.label}{feed.model ? ` · ${feed.model}` : ''}{feed.acVa ? ` · ${feed.acVa} VA` : feed.dcWatts > 0 ? ` · ${feed.dcWatts.toFixed(1)} W DC` : ''}</span>
          <MainsSourceSelect project={project} mains={mains} supplyKey={feed.key} />
        </label>)}
      </div>
    </section>
  );
}
