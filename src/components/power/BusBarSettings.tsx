import { barBranches, barFeeds, barModels, barSettings, barSource, barSourceFields, groundOnlyReturns, isBusBar, isPixelGround, negativeBar, returnPatch, suppliesPower } from '../../engine/busBar';
import type { DistroPlan, PowerPlan } from '../../engine';
import { groundLabel, linkedGroundPins, withoutGroundLink } from '../../engine/groundLinks';
import { useWorkspaceStore } from '../../store/useAppStore';
import type { Project, ProjectDistro } from '../../types/models';
import { useSwitchDialog } from '../common/SwitchDialog';

type Settings = NonNullable<ProjectDistro['busBar']>;
const field = 'mt-1 block w-full min-w-0 rounded border border-slate-300 bg-white p-2 dark:border-slate-700 dark:bg-slate-950';

function boardPatch(d: ProjectDistro, id: string, label?: string): Partial<ProjectDistro> {
  const name = barModels.find(m => m.id === id)?.name ?? 'Distro';
  const defaultLabel = /^(?:Distro|Positive bus bar \(\+\)|Negative bus bar \(-\)) (\d+)$/.exec(d.label);
  return {
    distroLibraryId: id, label: label ?? (defaultLabel ? `${name} ${defaultLabel[1]}` : d.label),
    ...(id !== d.distroLibraryId && { busBar: isBusBar(id) ? { ...barSettings(d), returns: undefined,
      returnPsuId: id === negativeBar ? d.psuInstanceId : undefined, returnSource: undefined } : undefined }),
    ...(id === negativeBar && { psuInstanceId: undefined, psuProductId: undefined, autoSupply: undefined, psuOutput: undefined }),
  };
}

export function useBoardChange(project: Project, plan?: DistroPlan) {
  const store = useWorkspaceStore();
  const { reviewSwitch, switchDialog } = useSwitchDialog(project);
  const changeBoard = (id: string, label?: string) => {
    if (!plan) return;
    const { distro } = plan;
    if (id === negativeBar && plan.outputAssignments.length) {
      return reviewSwitch({
        title: 'Positive loads still connected',
        reason: <>Disconnect positive loads from <strong>{distro.label}</strong> before switching to a negative bus bar.</>,
      });
    }
    const proceed = () => store.getState().updateProjectDistro(project.id, distro.id, boardPatch(distro, id, label));
    if (id === distro.distroLibraryId || !Object.keys(distro.busBar?.returns ?? {}).length) return proceed();
    const model = [...barModels, ...store.getState().libraries.distros].find(item => item.id === id);
    reviewSwitch({
      title: 'Switch board models?',
      reason: <>Switching models will remove the negative bus bar connections on <strong>{distro.label}</strong>.</>,
      detail: { title: 'New board', content: model?.name ?? id },
      proceed,
    });
  };
  return { changeBoard, boardDialog: switchDialog };
}

export function BusBarSettings({ project, plan, power }: { project: Project; plan: DistroPlan; power: PowerPlan }) {
  const store = useWorkspaceStore();
  const { reviewSwitch, switchDialog } = useSwitchDialog(project);
  const d = plan.distro;
  const bar = barSettings(d);
  const negative = !suppliesPower(d);
  const update = (patch: Partial<Settings>) => store.getState().updateProjectDistro(project.id, d.id, { busBar: { ...bar, ...patch } });
  const source = barSource(d);
  const feeds = barFeeds(power);
  const branches = barBranches(project, power, d);
  const jumpers = linkedGroundPins(project, `distro:${d.id}`);
  const used = new Set(project.distros.flatMap(b => Object.values(b.busBar?.returns ?? {})));
  const voltage = plan.powerSupply?.voltage ?? plan.autoPsu?.powerSupply?.voltage ?? plan.voltage;
  const minimum = Math.max(2, ...Object.keys(bar.returns ?? {}).map(pin => +pin + 1), ...[...jumpers.keys()].map(pin => pin + 1), ...plan.outputAssignments.map(out => out.output + 1));
  const fields = [
    ['terminals', 'Total terminals'], ['maxVoltage', 'Max DC voltage (V)'], ['continuousAmps', 'Bar / feed (A)'],
    ['terminalAmps', 'Per branch (A)'], ['ratedWatts', 'Max power (W)'],
  ] as const;
  return <div className="my-2 space-y-2 rounded-lg border border-slate-300 p-3 text-xs dark:border-slate-700">
    {switchDialog}
    <strong className={negative ? 'text-blue-500' : 'text-red-500'}>{plan.product?.name} · Unfused</strong>
    <p>1 {negative ? 'return to PSU' : 'supply input'} + {bar.terminals - 1} {negative ? 'negative' : 'positive'} branches. Verify these example ratings against your hardware.</p>
    <div className="grid grid-cols-2 gap-2">{fields.map(([key, label]) =>
      <label key={key} className="min-w-0">{label}
        <input key={`${d.id}:${bar[key]}`} className={field} type="number" min={key === 'terminals' ? minimum : 0.001}
          max={key === 'terminals' ? 129 : undefined} step={key === 'terminals' ? 1 : 'any'} required={key !== 'ratedWatts'}
          defaultValue={bar[key]} placeholder="Optional" onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          onBlur={({ currentTarget: input }) => {
            if (!input.checkValidity()) { input.value = String(bar[key] ?? ''); return; }
            const value = input.value === '' ? undefined : input.valueAsNumber;
            if (value !== bar[key]) update({ [key]: value });
          }} />
      </label>)}</div>
    <p className="font-medium">{plan.totalAmps.toFixed(2)} A used · {voltage ? `${(plan.inputLimitAmps * voltage).toFixed(1)} W limit at ${voltage} V` : 'Connect a supply for the watt limit'}</p>
    {minimum > 2 && <p>Minimum {minimum} terminals with the current wiring. Disconnect high-numbered branches before reducing the count.</p>}
    {plan.inputOverloaded || plan.outputOverloaded || plan.outputCountExceeded || plan.unsupportedVoltage
      ? <p className="text-red-500">Rating exceeded. Check voltage, branch and total load.</p> : null}
    {!negative ? <p>Use external fuses. Negative leads return to the supply unless routed through a negative bar.</p> : <>
      <label className="block">Return PSU or distribution board (-)
        <select className={field} value={source ?? ''} onChange={e => {
          const next = e.target.value;
          const proceed = () => update({ ...barSourceFields(next || undefined), returns: groundOnlyReturns(bar) });
          if (!Object.values(bar.returns ?? {}).some(key => !isPixelGround(key))) return proceed();
          reviewSwitch({
            title: 'Switch the return source?',
            reason: <>The branch returns on <strong>{d.label}</strong> will move back to their original supply.</>,
            detail: { title: 'New return source', content: feeds.get(next)?.label ?? 'Not connected' },
            proceed,
          });
        }}>
          <option value="">Not connected</option>
          {source && !feeds.has(source) && <option value={source}>Missing return source</option>}
          {[...feeds].map(([id, feed]) => <option key={id} value={id}>{feed.label}</option>)}
        </select>
      </label>
      <p>For ground only, drag a free numbered terminal to a GND socket. No positive connection is required.</p>
      <p>For a load return, connect IN - and the load positive to the same supply first.</p>
      {(source || branches.size > 0 || bar.returns || jumpers.size > 0) && Array.from({ length: bar.terminals - 1 }, (_, i) => {
        const pin = i + 1;
        const link = jumpers.get(pin);
        if (link) {
          const from = link.source === `distro:${d.id}`;
          const node = from ? link.target : link.source;
          const name = power.distroPlans.find(board => `distro:${board.distro.id}` === node)?.distro.label
            ?? power.psuInstancePlans.find(s => `psu:${s.psu.id}` === node)?.psu.label ?? node;
          return <div key={pin} className="flex items-center justify-between gap-2">
            <span>Negative {pin} · {name} {groundLabel(from ? link.targetHandle : link.sourceHandle)}</span>
            <button type="button" onClick={() => store.getState().updateProject(project.id, withoutGroundLink(project, link))}>Disconnect</button>
          </div>;
        }
        const value = bar.returns?.[pin] ?? '';
        return <label key={pin} className="block">Negative {pin}
          <select className={field} value={value} onChange={e => {
            if (e.target.value) store.getState().updateProject(project.id, returnPatch(project, e.target.value, undefined, { id: d.id, pin }));
            else {
              const returns = { ...bar.returns };
              delete returns[pin];
              update({ returns });
            }
          }}>
            <option value="">Free</option>
            {value && !branches.has(value) && <option value={value}>Check disconnected load</option>}
            {[...branches].map(([key, load]) => <option key={key} value={key} disabled={key !== value && used.has(key)}>{load.label} · {load.groundPort ? 'Ground only' : `${load.amps.toFixed(2)} A`}</option>)}
          </select>
        </label>;
      })}
    </>}
  </div>;
}
