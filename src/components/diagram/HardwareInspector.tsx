import { useState, type ReactNode } from 'react';
import { Trash2, X } from 'lucide-react';
import { useWorkspaceStore } from '../../store/useAppStore';
import type { Project, ProjectController } from '../../types/models';
import { LibraryEditorModal } from '../LibraryEditorModal';
import { RunInlineEditor } from '../runs/RunInlineEditor';
import { ControllerPowerSourceSelect } from '../controllers/ControllerPowerSourceSelect';
import { ControllerOptions } from '../controllers/ControllerOptions';
import { confirmAndConvertControllerToReceiver, conversionHosts, isReceiverPick, receiverPickId } from '../controllers/receiverPick';
import { ReceiverSettings } from '../controllers/ReceiverSettings';
import { FalconF16v4Settings } from '../controllers/FalconF16v4Settings';
import { AutoControllerPreferences } from '../controllers/AutoControllerPreferences';
import { titles, type DiagramProps, type HardwareNode } from './editorGraph';
import { bondTargetKinds } from './dcReturns';
import { AutoSupplyGroup, AutoSupplySettings } from './AutoSupplyInspector';
import { autoPsuGroupLabel, autoPsuModuleLabel } from '../../engine/autoPsu';
import { MainFields, MainsSourceSelect } from '../MainsSettings';

interface Props extends DiagramProps {
  item: HardwareNode['data'];
  nodes?: HardwareNode[];
  close: () => void;
}

function Field({ name, children }: { name: string; children: ReactNode }) {
  return <label className="block min-w-0 text-xs font-medium text-slate-500 dark:text-slate-400">{name}{children}</label>;
}


export function HardwareInspector(props: Props) {
  const { item, project, plan, libraries, close } = props;
  const autoOff = project.assumptions.autoPsuEnabled === false;
  const { kind, key } = item;
  const [creating, setCreating] = useState(false);
  const store = useWorkspaceStore().getState();
  const id = project.id;
  const run = kind === 'run' && project.runs.find(r => r.id === key);
  const psu = kind === 'psu' && project.psus.find(p => p.id === key);
  const board = (kind === 'distro' || kind === 'dedicated') && project.distros.find(d => d.id === key);
  const distroPlan = kind === 'distro' ? plan.powerPlan.distroPlans.find((candidate) => candidate.distro.id === key) : undefined;
  const distroSupplyIssues = distroPlan ? plan.validationIssues.filter((issue) => issue.distroId === key && (issue.code === 'multiple-distro-power-sources' || issue.code === 'distro-single-psu-overload')) : [];
  const ctrl = kind === 'controller' && project.controllers.find(c => c.id === key);
  const receiverOwner = kind === 'receiver' ? project.controllers.find(c => (c.receivers ?? []).some(r => r.id === key)) : undefined;
  const group = kind === 'group' && plan.powerPlan.psuGroups.find(g => g.groupId === key);
  const mainsCircuit = kind === 'mains' && plan.powerPlan.mains.circuits.find(main => main.id === key);
  const updateCtrl = (patch: Partial<ProjectController>) => store.updateProjectController(id, key, patch);
  const remove = run ? store.deleteRun : psu ? store.deleteProjectPsu : ctrl ? store.deleteProjectController
    : kind === 'distro' ? store.deleteProjectDistro : undefined;
  return <aside aria-label="Component properties" className={`flex max-h-[48%] shrink-0 flex-col border-t border-slate-200 bg-white shadow-lg md:max-h-full ${run ? 'md:w-[22rem]' : 'md:w-72'} md:border-l md:border-t-0 dark:border-slate-700 dark:bg-slate-900`}>
    <header className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-700">
      <h3 className="font-semibold">{titles[kind]}</h3>
      <button aria-label="Close properties" className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={close}><X size={16}/></button>
    </header>
    <div className="hardware-fields flex flex-col gap-3 overflow-y-auto p-4">
      <div className="rounded-lg bg-slate-100 p-3 text-xs dark:bg-slate-800">
        <div className="break-words font-medium">{item.model}</div>
        <div className="mt-1 font-mono text-slate-500 dark:text-slate-300">{item.detail}</div>
      </div>
      {distroSupplyIssues.map((issue) => <p key={issue.code} className="rounded bg-red-50 p-2 text-xs font-medium text-red-700 dark:bg-red-950 dark:text-red-300">{issue.message} {issue.suggestedFix}</p>)}
      {distroPlan?.autoSplitFrom && <div className="rounded border border-sky-200 p-2 text-xs dark:border-sky-900">
        <p className="font-semibold">Automatically planned board</p>
        <p>This separate board has its own supply. Add project supplies and boards to fix the wiring manually.</p>
        <p className="mt-1">Runs: {distroPlan.runIds.map((runId) => project.runs.find((run) => run.id === runId)?.name ?? runId).join(', ')}</p>
      </div>}
      {item.mainsKey && <Field name="AC mains"><MainsSourceSelect project={project} mains={plan.powerPlan.mains} supplyKey={item.mainsKey} /></Field>}
      {mainsCircuit && <>
        <MainFields project={project} mains={plan.powerPlan.mains} main={mainsCircuit} showAdd />
        <div className="rounded-lg border border-slate-200 p-2.5 dark:border-slate-700">
          <div className="mb-2 text-xs font-semibold text-slate-600 dark:text-slate-300">Supply assignments</div>
          <div className="grid gap-2">
            {plan.powerPlan.mains.feeds.map(feed => <label key={feed.key} className="grid gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <span className="truncate" title={feed.label}>{feed.label}{feed.mainId === key ? '' : feed.mainId ? ` — ${plan.powerPlan.mains.circuits.find(main => main.id === feed.mainId)?.name ?? 'Auto'}` : ' — disconnected'}</span>
              <MainsSourceSelect project={project} mains={plan.powerPlan.mains} supplyKey={feed.key} />
            </label>)}
            {plan.powerPlan.mains.feeds.length === 0 && <p className="text-[11px] text-slate-500">No power supplies yet.</p>}
          </div>
        </div>
        <Field name="DC common ground"><select value={plan.commonGround.topology} onChange={e => store.updateProject(id, { dcGroundTopology: e.target.value as Project['dcGroundTopology'] })}>
          <option value="none">None</option><option value="bridge_psu">Bridge supplies</option><option value="bridge_distro">Bridge boards</option>
          <option value="busbar_psu">Supply busbar</option><option value="busbar_distro">Board busbar</option>
        </select></Field>
      </>}
      {run && <div className="diagram-run-editor min-w-0">
        {!!run.omittedInjectionPixels?.length && <button className="text-xs font-medium text-sky-500" onClick={() => store.updateRun(id, run.id, { omittedInjectionPixels: undefined })}>Restore removed automatic injections ({run.omittedInjectionPixels.length})</button>}
        <RunInlineEditor project={project} run={run} libraries={libraries} unitSystem={props.unitSystem} load={plan.runLoads.find(l => l.runId === run.id)} patch={plan.dataPlan.patchTable.find(p => p.runId === run.id)} defaultOpenSections={['wiring']} />
      </div>}
      {psu && <>
        <Field name="Label"><input value={psu.label} onChange={e => store.updateProjectPsu(id, key, { label: e.target.value })} /></Field>
        <Field name="Supply model"><select value={psu.psuProductId} onChange={e => e.target.value === 'new-model' ? setCreating(true) : store.updateProjectPsu(id, key, { psuProductId: e.target.value })}>
          <option value="new-model">+ Add custom power supply...</option>
          {libraries.powerSupplies.map(p => <option key={p.id} value={p.id}>{p.modelNumber} · {p.voltage} V / {p.wattage} W</option>)}
        </select></Field>
        {(() => {
          const outputCount = item.outputCount ?? 1;
          const usedCount = new Set(item.usedOutputs ?? []).size;
          return <div className="rounded-lg border border-slate-200 p-2.5 dark:border-slate-700">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">DC outputs</div>
                <div className="font-mono text-xs text-slate-700 dark:text-slate-200">{usedCount}/{outputCount} used</div>
              </div>
              <div className="flex items-center gap-1">
                <button className="rounded-md border border-slate-300 px-2 py-1 text-xs font-semibold disabled:opacity-40 dark:border-slate-600" disabled={outputCount <= 1 || (item.usedOutputs ?? []).includes(outputCount)} aria-label="Remove last output" onClick={() => store.updateProjectPsu(id, key, { outputCount: outputCount - 1 })}>−</button>
                <button className="rounded-md border border-slate-300 px-2 py-1 text-xs font-semibold disabled:opacity-40 dark:border-slate-600" disabled={outputCount >= 10000} onClick={() => store.updateProjectPsu(id, key, { outputCount: outputCount + 1 })}>+ Add output</button>
              </div>
            </div>
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">All outputs share the supply rating. Check physical terminals and distribution hardware.</p>
          </div>;
        })()}
      </>}
      {board && <>
        {kind === 'distro' && <>
          <Field name="Label"><input value={board.label} onChange={e => store.updateProjectDistro(id, key, { label: e.target.value })} /></Field>
          <Field name="Board model"><select value={board.distroLibraryId} onChange={e => e.target.value === 'new-model' ? setCreating(true) : store.updateProjectDistro(id, key, { distroLibraryId: e.target.value })}>
            <option value="new-model">+ Add custom distribution board...</option>
            {libraries.distros.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select></Field>
          <Field name="Associated controller"><select value={board.controllerInstanceId ?? ''} onChange={e => store.updateProjectDistro(id, key, { controllerInstanceId: e.target.value || undefined })}>
            <option value="">None</option>{project.controllers.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select></Field>
        </>}
        <Field name="Feeding power supply"><select value={board.psuInstanceId ? `p:${board.psuInstanceId}` : board.psuProductId ? `m:${board.psuProductId}` : board.autoSupply ? `a:${board.autoSupply.groupId}` : ''} onChange={e => {
          const value = e.target.value;
          if (!value.startsWith('a:')) store.updateProjectDistro(id, key, { psuInstanceId: value.startsWith('p:') ? value.slice(2) : undefined, psuProductId: value.startsWith('m:') ? value.slice(2) : undefined, autoSupply: undefined });
        }}>
          <option value="">Not connected</option>
          {board.autoSupply && <option value={`a:${board.autoSupply.groupId}`} disabled={autoOff}>{autoOff ? 'Unassigned (automatic PSUs off)' : `Auto supply — ${distroPlan?.autoPsu ? autoPsuModuleLabel(distroPlan.autoPsu, libraries) : autoPsuGroupLabel(board.autoSupply.groupId, libraries)} (${board.autoSupply.voltage}V)`}</option>}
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
          if (e.target.value === 'new-model') return setCreating(true);
          if (isReceiverPick(e.target.value)) {
            confirmAndConvertControllerToReceiver({ project, libraries, controller: ctrl, receiverProductId: receiverPickId(e.target.value), convertControllerToReceiver: store.convertControllerToReceiver });
            return;
          }
          const product = libraries.controllers.find(p => p.id === e.target.value);
          if (product) updateCtrl({ controllerLibraryId: product.id, protocol: product.protocolsSupported.includes(ctrl.protocol) ? ctrl.protocol : product.protocolsSupported[0] ?? 'Art-Net' });
        }}>
          <option value="new-model">+ Add custom controller...</option>
          <ControllerOptions controllers={libraries.controllers} receivers={libraries.receivers} receiversUnavailableNote={conversionHosts(project, libraries, ctrl.id).length === 0 ? 'needs a free long-range sender' : undefined} />
        </select></Field>
        <Field name="Power source"><ControllerPowerSourceSelect project={project} controller={ctrl} libraries={libraries} /></Field>
        <details className="rounded border border-slate-200 px-2 py-1.5 dark:border-slate-800">
          <summary className="cursor-pointer text-xs font-medium text-slate-500 dark:text-slate-400">Automatic assignment preferences</summary>
          <div className="mt-2"><AutoControllerPreferences project={project} libraries={libraries} plan={plan} /></div>
        </details>
        <Field name="Protocol"><select value={ctrl.protocol} onChange={e => updateCtrl({ protocol: e.target.value as ProjectController['protocol'] })}>
          {libraries.controllers.find(c => c.id === ctrl.controllerLibraryId)?.protocolsSupported.map(p => <option key={p}>{p}</option>)}
        </select></Field>
        <Field name="IP address"><input value={ctrl.ipAddress} onChange={e => updateCtrl({ ipAddress: e.target.value })} /></Field>
        <Field name="Start universe"><input type="number" min={0} value={ctrl.startUniverse} onChange={e => updateCtrl({ startUniverse: Math.max(0, Math.round(Number(e.target.value))) })} /></Field>
        <Field name="Art-Net indexing"><select value={ctrl.artNetIndexingOverride ?? ''} onChange={e => updateCtrl({ artNetIndexingOverride: (e.target.value || undefined) as ProjectController['artNetIndexingOverride'] })}>
          <option value="">Project default</option><option value="zero_based">0-based</option><option value="one_based">1-based</option>
        </select></Field>
        <Field name="Signal ground"><select value={ctrl.signalGround === undefined ? 'off' : 'on'} onChange={e => updateCtrl({ signalGround: e.target.value === 'on' ? null : undefined })}>
          <option value="off">Shared with power feed</option>
          <option value="on">Separate terminal</option>
        </select></Field>
        {ctrl.signalGround !== undefined && <>
          <Field name="Bond signal ground to"><select value={typeof ctrl.signalGround === 'string' ? ctrl.signalGround : ''} onChange={e => updateCtrl({ signalGround: e.target.value || null })}>
            <option value="">Unbonded terminal</option>
            {(props.nodes ?? []).filter(n => bondTargetKinds.includes(n.data.kind) && !(n.data.kind === 'controller' && n.data.key === ctrl.id))
              .map(n => <option key={n.id} value={n.id}>{n.data.label || n.id}</option>)}
            {typeof ctrl.signalGround === 'string' && !(props.nodes ?? []).some(n => n.id === ctrl.signalGround) &&
              <option value={ctrl.signalGround}>Missing device</option>}
          </select></Field>
          <p className="text-[10px] text-slate-500">Independent signal reference only — carries no load current. Diagram-only; verify a common DC reference in the install.</p>
        </>}
        {(() => {
          const product = libraries.controllers.find(c => c.id === ctrl.controllerLibraryId);
          return product?.supportsExpandedMode && (
            <label className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
              <input type="checkbox" checked={ctrl.expandedMode ?? false} onChange={e => updateCtrl({ expandedMode: e.target.checked || undefined })} />
              Expanded mode ({product.ports * 2} outputs)
            </label>
          );
        })()}
        <ReceiverSettings project={project} libraries={libraries} controller={ctrl} />
        <FalconF16v4Settings project={project} libraries={libraries} controller={ctrl} />
      </>}
      {receiverOwner && <ReceiverSettings project={project} libraries={libraries} controller={receiverOwner} receiverId={key} />}
      {group && <>
        <AutoSupplyGroup project={project} libraries={libraries} group={group} powerPlan={plan.powerPlan}/>
        <AutoSupplySettings project={project} libraries={libraries}/>
      </>}
      {remove && <button className="mt-1 flex items-center justify-center gap-2 rounded-lg border border-red-300 p-2 text-xs font-medium text-red-500" onClick={() => {
        if (!window.confirm(`Remove "${item.label}" from the project and clear its assignments?`)) return;
        remove(id, key);
        close();
      }}><Trash2 size={14}/>Remove from project</button>}
    </div>
    {creating && (kind === 'psu' || kind === 'distro' || kind === 'controller') &&
      <LibraryEditorModal open onClose={() => setCreating(false)} createModel={{
        kind, label: item.label,
        onApply: (model, label) => {
          if ('wattage' in model) store.updateProjectPsu(id, key, { label, psuProductId: model.id });
          else if ('outputCount' in model) store.updateProjectDistro(id, key, { label, distroLibraryId: model.id });
          else if (ctrl) updateCtrl({
            label, controllerLibraryId: model.id,
            protocol: model.protocolsSupported.includes(ctrl.protocol) ? ctrl.protocol : model.protocolsSupported[0],
          });
        },
      }} />}
  </aside>;
}
