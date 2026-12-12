import { useState, type ReactNode } from 'react';
import { ArrowUpRight, Trash2, X } from 'lucide-react';
import { WIRE_SPECS } from '../../engine/constants';
import { feetToMeters, metersToFeet } from '../../engine/units';
import { useAppStore } from '../../store/useAppStore';
import type { Project, ProjectController, Run } from '../../types/models';
import { RunFormModal } from '../runs/RunFormModal';
import { titles, type DiagramProps, type HardwareNode } from './editorGraph';

interface Props extends DiagramProps {
  item: HardwareNode['data'];
  close: () => void;
}

function Field({ name, children }: { name: string; children: ReactNode }) {
  return <label className="block min-w-0 text-xs font-medium text-slate-500 dark:text-slate-400">{name}{children}</label>;
}

function Source({ project, psu, distro, change, fallback }: {
  project: Project; psu?: string; distro?: string; fallback: string;
  change: (psu?: string, distro?: string) => void;
}) {
  return <Field name="Power source">
    <select value={psu ? `p:${psu}` : distro ? `d:${distro}` : ''} onChange={e => {
      const value = e.target.value;
      change(value.startsWith('p:') ? value.slice(2) : undefined, value.startsWith('d:') ? value.slice(2) : undefined);
    }}>
      <option value="">{fallback}</option>
      <optgroup label="Power supplies">{project.psus.map(p => <option key={p.id} value={`p:${p.id}`}>{p.label}</option>)}</optgroup>
      <optgroup label="Distribution boards">{project.distros.map(d => <option key={d.id} value={`d:${d.id}`}>{d.label}</option>)}</optgroup>
    </select>
  </Field>;
}

function RunSettings({ project, libraries, unitSystem, run }: DiagramProps & { run: Run }) {
  const [open, setOpen] = useState(false);
  const update = (patch: Partial<Run>) => useAppStore.getState().updateRun(project.id, run.id, patch);
  const imperial = unitSystem === 'imperial';
  const unit = imperial ? 'ft' : 'm';
  const controller = project.controllers.find(c => c.id === run.controllerInstanceId);
  const product = libraries.controllers.find(c => c.id === controller?.controllerLibraryId);
  return <>
    <Field name="Run name"><input value={run.name} onChange={e => update({ name: e.target.value })} /></Field>
    <Source project={project} psu={run.psuInstanceId} distro={run.distroInstanceId} fallback="Automatic grouping"
      change={(psuInstanceId, distroInstanceId) => update({ psuInstanceId, distroInstanceId })} />
    <Field name="Data controller"><select value={run.controllerInstanceId ?? ''} onChange={e => update({
      controllerInstanceId: e.target.value || undefined, controllerPort: e.target.value ? 1 : undefined,
    })}>
      <option value="">Automatic patch</option>
      {project.controllers.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
    </select></Field>
    {controller && <Field name="Output port"><select value={run.controllerPort ?? ''} onChange={e => update({ controllerPort: Number(e.target.value) })}>
      <option value="" disabled>Choose port</option>
      {Array.from({ length: product?.ports ?? 0 }, (_, i) => <option key={i} value={i + 1}>Port {i + 1}</option>)}
    </select></Field>}
    <div className="grid grid-cols-2 gap-2">
      {(['feedWireLengthMeters', 'dataWireLengthMeters'] as const).map(key => {
        const length = run[key];
        return <Field key={key} name={`${key === 'feedWireLengthMeters' ? 'Feed' : 'Data'} wire (${unit})`}>
          <input type="number" min="0" step="any" placeholder="As feed"
            value={length === undefined ? '' : Number((imperial ? metersToFeet(length) : length).toFixed(4))}
            onChange={e => {
              const n = Math.max(0, Number(e.target.value));
              update({ [key]: !e.target.value && key === 'dataWireLengthMeters' ? undefined : imperial ? feetToMeters(n) : n });
            }} />
        </Field>;
      })}
    </div>
    <Field name="Feed wire gauge"><select value={run.feedWireGaugeAwg ?? ''} onChange={e => update({ feedWireGaugeAwg: Number(e.target.value) || undefined })}>
      <option value="">Automatic sizing</option>
      {WIRE_SPECS.map(w => <option key={w.awg} value={w.awg}>{w.awg} AWG</option>)}
    </select></Field>
    <button className="flex items-center justify-center gap-2 rounded-lg bg-sky-600 p-2 text-sm font-semibold text-white hover:bg-sky-500" onClick={() => setOpen(true)}>
      LED &amp; run settings <ArrowUpRight size={15} />
    </button>
    {open && <RunFormModal open run={run} project={project} libraries={libraries} unitSystem={unitSystem} onClose={() => setOpen(false)} />}
  </>;
}

export function HardwareInspector(props: Props) {
  const { item, project, plan, libraries, close } = props;
  const { kind, key } = item;
  const store = useAppStore.getState();
  const id = project.id;
  const run = kind === 'run' && project.runs.find(r => r.id === key);
  const psu = kind === 'psu' && project.psus.find(p => p.id === key);
  const board = (kind === 'distro' || kind === 'dedicated') && project.distros.find(d => d.id === key);
  const ctrl = kind === 'controller' && project.controllers.find(c => c.id === key);
  const group = kind === 'group' && plan.powerPlan.psuGroups.find(g => g.groupId === key);
  const updateCtrl = (patch: Partial<ProjectController>) => store.updateProjectController(id, key, patch);
  const remove = run ? store.deleteRun : psu ? store.deleteProjectPsu : ctrl ? store.deleteProjectController
    : kind === 'distro' ? store.deleteProjectDistro : undefined;
  return <aside aria-label="Component properties" className="flex max-h-[48%] shrink-0 flex-col border-t border-slate-200 bg-white shadow-lg md:max-h-full md:w-72 md:border-l md:border-t-0 dark:border-slate-700 dark:bg-slate-900">
    <header className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-700">
      <h3 className="font-semibold">{titles[kind]}</h3>
      <button aria-label="Close properties" className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={close}><X size={16}/></button>
    </header>
    <div className="hardware-fields flex flex-col gap-3 overflow-y-auto p-4">
      <div className="rounded-lg bg-slate-100 p-3 text-xs dark:bg-slate-800">
        <div className="break-words font-medium">{item.model}</div>
        <div className="mt-1 font-mono text-slate-500 dark:text-slate-300">{item.detail}</div>
      </div>
      {kind === 'mains' && <>
        <Field name="Mains voltage"><select value={project.mainsVoltage} onChange={e => store.updateProject(id, { mainsVoltage: Number(e.target.value) as Project['mainsVoltage'] })}>
          <option value="120">120 V</option><option value="240">240 V</option>
        </select></Field>
        <Field name="Breaker rating"><select value={project.breakerRatingAmps} onChange={e => store.updateProject(id, { breakerRatingAmps: Number(e.target.value) as Project['breakerRatingAmps'] })}>
          <option value="15">15 A</option><option value="20">20 A</option>
        </select></Field>
        <Field name="DC common ground"><select value={plan.commonGround.topology} onChange={e => store.updateProject(id, { dcGroundTopology: e.target.value as Project['dcGroundTopology'] })}>
          <option value="none">None</option><option value="bridge_psu">Bridge supplies</option><option value="bridge_distro">Bridge boards</option>
          <option value="busbar_psu">Supply busbar</option><option value="busbar_distro">Board busbar</option>
        </select></Field>
      </>}
      {run && <RunSettings {...props} run={run} />}
      {psu && <>
        <Field name="Label"><input value={psu.label} onChange={e => store.updateProjectPsu(id, key, { label: e.target.value })} /></Field>
        <Field name="Supply model"><select value={psu.psuProductId} onChange={e => store.updateProjectPsu(id, key, { psuProductId: e.target.value })}>
          {libraries.powerSupplies.map(p => <option key={p.id} value={p.id}>{p.modelNumber} · {p.voltage} V / {p.wattage} W</option>)}
        </select></Field>
      </>}
      {board && <>
        {kind === 'distro' && <>
          <Field name="Label"><input value={board.label} onChange={e => store.updateProjectDistro(id, key, { label: e.target.value })} /></Field>
          <Field name="Board model"><select value={board.distroLibraryId} onChange={e => store.updateProjectDistro(id, key, { distroLibraryId: e.target.value })}>
            {libraries.distros.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select></Field>
          <Field name="Associated controller"><select value={board.controllerInstanceId ?? ''} onChange={e => store.updateProjectDistro(id, key, { controllerInstanceId: e.target.value || undefined })}>
            <option value="">None</option>{project.controllers.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select></Field>
        </>}
        <Field name="Feeding power supply"><select value={board.psuInstanceId ? `p:${board.psuInstanceId}` : board.psuProductId ? `m:${board.psuProductId}` : ''} onChange={e => {
          const value = e.target.value;
          store.updateProjectDistro(id, key, { psuInstanceId: value.startsWith('p:') ? value.slice(2) : undefined, psuProductId: value.startsWith('m:') ? value.slice(2) : undefined });
        }}>
          <option value="">Not connected</option>
          <optgroup label="Project supplies">{project.psus.map(p => <option key={p.id} value={`p:${p.id}`}>{p.label}</option>)}</optgroup>
          <optgroup label="Dedicated supply">{libraries.powerSupplies.map(p => <option key={p.id} value={`m:${p.id}`}>{p.modelNumber} · {p.voltage} V</option>)}</optgroup>
        </select></Field>
      </>}
      {(psu || (board && kind === 'distro')) && <>
        <Field name="Notes"><textarea rows={2} value={(psu ? psu.notes : board ? board.notes : undefined) ?? ''} onChange={e => {
          const patch = { notes: e.target.value };
          if (psu) store.updateProjectPsu(id, key, patch);
          else store.updateProjectDistro(id, key, patch);
        }} /></Field>
        <Field name="Assign or move a run"><select value="" onChange={e => store.updateRun(id, e.target.value, {
          psuInstanceId: psu ? key : undefined, distroInstanceId: board ? key : undefined,
        })}>
          <option disabled value="">Choose run...</option>
          {project.runs.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select></Field>
      </>}
      {ctrl && <>
        <Field name="Label"><input value={ctrl.label} onChange={e => updateCtrl({ label: e.target.value })} /></Field>
        <Field name="Controller model"><select value={ctrl.controllerLibraryId} onChange={e => {
          const product = libraries.controllers.find(p => p.id === e.target.value);
          if (product) updateCtrl({ controllerLibraryId: product.id, protocol: product.protocolsSupported.includes(ctrl.protocol) ? ctrl.protocol : product.protocolsSupported[0] ?? 'Art-Net' });
        }}>{libraries.controllers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Source project={project} psu={ctrl.powerPsuInstanceId} distro={ctrl.powerDistroInstanceId} fallback="Separate / unassigned"
          change={(powerPsuInstanceId, powerDistroInstanceId) => updateCtrl({ powerPsuInstanceId, powerDistroInstanceId })} />
        <Field name="Protocol"><select value={ctrl.protocol} onChange={e => updateCtrl({ protocol: e.target.value as ProjectController['protocol'] })}>
          {libraries.controllers.find(c => c.id === ctrl.controllerLibraryId)?.protocolsSupported.map(p => <option key={p}>{p}</option>)}
        </select></Field>
        <Field name="IP address"><input value={ctrl.ipAddress} onChange={e => updateCtrl({ ipAddress: e.target.value })} /></Field>
        <Field name="Start universe"><input type="number" min={0} value={ctrl.startUniverse} onChange={e => updateCtrl({ startUniverse: Math.max(0, Math.round(Number(e.target.value))) })} /></Field>
        <Field name="Art-Net indexing"><select value={ctrl.artNetIndexingOverride ?? ''} onChange={e => updateCtrl({ artNetIndexingOverride: (e.target.value || undefined) as ProjectController['artNetIndexingOverride'] })}>
          <option value="">Project default</option><option value="zero_based">0-based</option><option value="one_based">1-based</option>
        </select></Field>
      </>}
      {item.suggested && <button className="text-sm font-medium text-sky-600" onClick={() => { store.applySuggestedControllers(id); close(); }}>Add suggested controllers to edit</button>}
      {group && <>
        <p className="text-xs text-slate-500">Sized automatically for unassigned runs. Override this group's model or connect a run to a project supply.</p>
        <Field name="Preferred model"><select value={project.runs.find(r => group.runIds.includes(r.id))?.preferredPsuId ?? ''} onChange={e => store.bulkUpdateRuns(id, group.runIds, { preferredPsuId: e.target.value || undefined })}>
          <option value="">Automatic</option>{libraries.powerSupplies.map(p => <option key={p.id} value={p.id}>{p.modelNumber}</option>)}
        </select></Field>
      </>}
      {remove && <button className="mt-1 flex items-center justify-center gap-2 rounded-lg border border-red-300 p-2 text-xs font-medium text-red-500" onClick={() => {
        if (!window.confirm(`Remove "${item.label}" from the project and clear its assignments?`)) return;
        remove(id, key);
        close();
      }}><Trash2 size={14}/>Remove from project</button>}
    </div>
  </aside>;
}
