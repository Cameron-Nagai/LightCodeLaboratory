import { LibraryModelSelect } from '../LibraryModelSelect';
import type { ReactNode } from 'react';
import { Cable, Trash2, X } from 'lucide-react';
import { useWorkspaceStore } from '../../store/useAppStore';
import type { Project, ProjectController } from '../../types/models';
import { ProductPicker, type PickerProduct } from '../runs/LedProductPicker';
import { RunInlineEditor } from '../runs/RunInlineEditor';
import { ControllerPowerSourceSelect } from '../controllers/ControllerPowerSourceSelect';
import { receiverBrand } from '../controllers/ControllerOptions';
import { confirmAndConvertControllerToReceiver, conversionHosts, isReceiverPick, receiverPickId, receiverPickValue } from '../controllers/receiverPick';
import { ReceiverSettings } from '../controllers/ReceiverSettings';
import { FalconF16v4Settings } from '../controllers/FalconF16v4Settings';
import { AutoControllerPreferences } from '../controllers/AutoControllerPreferences';
import { nodeId, titles, type CableEdge, type DiagramProps, type HardwareNode } from './editorGraph';
import { bondTargetKinds } from './dcReturns';
import { AutoSupplyGroup, AutoSupplySettings } from './AutoSupplyInspector';
import { InspectorPanel } from './InspectorPanel';
import { LightingSettings } from './LightingSettings';
import { autoPsuGroupLabel, autoPsuModuleLabel } from '../../engine/autoPsu';
import { MainFields, MainsSourceSelect } from '../MainsSettings';
import { groupControllersByBrand } from '../controllers/controllerGroups';

interface Props extends DiagramProps {
  pwmLead?: CableEdge;
  item: HardwareNode['data'];
  nodes?: HardwareNode[];
  close: () => void;
  connect?: () => void;
  remove?: () => void;
  injectionFocusRequest?: number;
  onInjectionFocusHandled?: () => void;
}

function groupProducts(products: (PickerProduct & { group: string })[]) {
  const groups = new Map<string, PickerProduct[]>();
  for (const product of products) {
    if (!groups.has(product.group)) groups.set(product.group, []);
    groups.get(product.group)!.push(product);
  }
  return Array.from(groups, ([label, products]) => ({ id: label, label, products }));
}

function controllerPickerGroups(libraries: Props['libraries'], unavailable: boolean) {
  const brands = groupControllersByBrand(libraries.controllers);
  const names = brands.map(group => group.brand);
  return groupProducts([
    ...brands.flatMap(({ brand, controllers }) => controllers.map(p => ({
      id: p.id, name: p.name, group: brand, detail: `${p.ports} ports · ${p.protocolsSupported.join(', ')}`,
      badges: [`${p.ports} ports`, ...p.protocolsSupported],
    }))),
    ...libraries.receivers.map(p => ({
      id: receiverPickValue(p.id), name: p.name, group: `${receiverBrand(p, names)} receivers`, disabled: unavailable,
      detail: unavailable ? 'Needs a free long-range sender' : 'Receiver board', badges: ['Receiver'],
    })),
  ]);
}

function Field({ name, children }: { name: string; children: ReactNode }) {
  return <label className="block min-w-0 text-xs font-medium text-slate-500 dark:text-slate-400">{name}{children}</label>;
}


export function HardwareInspector(props: Props) {
  const { item, project, plan, libraries, close, remove } = props;
  const autoOff = project.assumptions.autoPsuEnabled === false;
  const { kind, key } = item;
  const labelKey = nodeId(kind, key);
  const workspace = useWorkspaceStore();
  const store = workspace.getState();
  const id = project.id;
  const run = kind === 'run' && project.runs.find(r => r.id === key);
  const psu = kind === 'psu' && project.psus.find(p => p.id === key);
  const board = (kind === 'distro' || kind === 'dedicated') && project.distros.find(d => d.id === key);
  const distroPlan = kind === 'distro' ? plan.powerPlan.distroPlans.find((candidate) => candidate.distro.id === key) : undefined;
  const distroSupplyIssues = distroPlan ? plan.validationIssues.filter((issue) => issue.distroId === key && (issue.code === 'multiple-distro-power-sources' || issue.code === 'distro-single-psu-overload')) : [];
  const ctrl = kind === 'controller' && project.controllers.find(c => c.id === key);
  const receiverOwner = kind === 'receiver' ? project.controllers.find(c => (c.receivers ?? []).some(r => r.id === key)) : undefined;
  const group = kind === 'group' ? plan.powerPlan.psuGroups.find(g => g.groupId === key) : undefined;
  const autoVoltage = group ? group.voltage : kind === 'psu' && item.autoStepDownHardware ? item.voltage : undefined;
  const overrideId = project.autoPsuOverrides?.[labelKey];
  const mainsCircuit = kind === 'mains' && plan.powerPlan.mains.circuits.find(main => main.id === key);
  const stepDown = kind === 'stepDown' ? project.stepDowns?.find(candidate => candidate.id === key) : undefined;
  const stepDownPlan = kind === 'stepDown' ? plan.powerPlan.stepDownPlans.find(candidate => candidate.stepDown.id === key) : undefined;
  const updateCtrl = (patch: Partial<ProjectController>) => store.updateProjectController(id, key, patch);
  return <InspectorPanel label="Component properties">
    <header className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-700">
      <h3 className="mr-auto font-semibold">{titles[kind]}</h3>
      {props.connect && <button type="button" className="phone-connect" onClick={props.connect}><Cable size={16} />Connect</button>}
      <button aria-label="Close properties" className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={close}><X size={16}/></button>
    </header>
    <div className="hardware-fields flex flex-col gap-3 overflow-y-auto p-4">
      <div className="rounded-lg bg-slate-100 p-3 text-xs dark:bg-slate-800">
        <div className="break-words font-medium">{item.model}</div>
        <div className="mt-1 font-mono text-slate-500 dark:text-slate-300">{item.detail}</div>
      </div>
      {item.lighting && <LightingSettings key={key} project={project} module={item.lighting} unitSystem={props.unitSystem} pwmLead={props.pwmLead} />}
      {item.generatedLabel !== undefined && <Field name="Label">
        <input value={project.diagramLabels?.[labelKey] ?? ''} placeholder={item.generatedLabel} onChange={event => {
          const labels = { ...project.diagramLabels };
          if (event.target.value) labels[labelKey] = event.target.value;
          else delete labels[labelKey];
          store.updateProject(id, { diagramLabels: Object.keys(labels).length ? labels : undefined });
        }} />
        <span className="text-[11px] font-normal">Leave blank to use the automatic name.</span>
      </Field>}
      {distroSupplyIssues.map((issue) => <p key={issue.code} className="rounded bg-red-50 p-2 text-xs font-medium text-red-700 dark:bg-red-950 dark:text-red-300">{issue.message} {issue.suggestedFix}</p>)}
      {(distroPlan?.autoGenerated || distroPlan?.autoSplitFrom) && <div className="rounded border border-sky-200 p-2 text-xs dark:border-sky-900">
        <p className="font-semibold">Automatically planned board</p>
        {distroPlan.autoGenerated
          ? <p>Planned from the Automatic Distros setting. Each board has one supply; several boards may share that supply.{distroPlan.autoPsu ? ` Feeding supply: ${autoPsuModuleLabel(distroPlan.autoPsu, libraries)}.` : ''}</p>
          : <p>This separate board has its own supply. Add project supplies and boards to fix the wiring manually.</p>}
        <p className="mt-1">Strips: {distroPlan.runIds.map((id) => project.runs.find((run) => run.id === id)?.name ?? id).join(', ')}</p>
      </div>}
      {autoVoltage && !group?.mixedVoltage && (() => {
        const compatible = libraries.powerSupplies.filter(p => p.voltage === autoVoltage);
        const active = compatible.some(p => p.id === overrideId);
        return <div className="space-y-1.5">
          <Field name="Supply model">
            <ProductPicker kind="psu" ariaLabel="Supply model" value={active ? overrideId! : 'auto'}
              groups={groupProducts([
                { id: 'auto', name: 'Automatic', group: `${autoVoltage}V`, detail: 'Use project PSU settings', badges: [`${autoVoltage}V`] },
                ...compatible.map(p => ({
                  id: p.id, name: p.modelNumber, group: `${autoVoltage}V`, keywords: p.name,
                  detail: `${p.manufacturer} · ${p.voltage}V · ${p.wattage}W`, badges: ['Manual', `${p.voltage}V`, `${p.wattage}W`],
                })),
              ])}
              onChange={picked => {
                const overrides = { ...project.autoPsuOverrides };
                if (picked === 'auto') delete overrides[labelKey];
                else overrides[labelKey] = picked;
                store.updateProject(id, { autoPsuOverrides: Object.keys(overrides).length ? overrides : undefined });
              }}
            />
          </Field>
          <p className="text-xs text-slate-500">
            {overrideId && !active ? 'Saved model missing or incompatible. Using automatic sizing.' : active
              ? 'Manual override for this supply only. Choose Automatic to restore project settings.'
              : 'Choose a model to override automatic sizing for this supply only.'}
          </p>
        </div>;
      })()}
      {item.autoStepDownHardware && !autoVoltage && <p className="text-xs">Automatically planned in Project Setup. Alt/Option-drag to make a manual copy without wiring.</p>}
      {item.mainsKey && kind !== 'controller' && <Field name="AC mains"><MainsSourceSelect project={project} mains={plan.powerPlan.mains} supplyKey={item.mainsKey} /></Field>}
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
        <RunInlineEditor project={project} run={run} libraries={libraries} unitSystem={props.unitSystem} load={plan.runLoads.find(l => l.runId === run.id)} patch={plan.dataPlan.patchTable.find(p => p.runId === run.id)} defaultOpenSections={['wiring']}
          injectionFocusRequest={props.injectionFocusRequest} onInjectionFocusHandled={props.onInjectionFocusHandled} />
      </div>}
      {psu && <>
        <Field name="Label"><input value={psu.label} onChange={e => store.updateProjectPsu(id, key, { label: e.target.value })} /></Field>
        <Field name="Supply model"><ProductPicker kind="psu" ariaLabel="Supply model" projectLabel={psu.label} value={psu.psuProductId}
          groups={groupProducts(libraries.powerSupplies.map(p => ({
            id: p.id, name: p.modelNumber, group: `${p.voltage}V`, keywords: p.name,
            detail: `${p.manufacturer} · ${p.voltage}V · ${p.wattage}W`, badges: [`${p.voltage}V`, `${p.wattage}W`],
          })))}
          onChange={(psuProductId, label) => store.updateProjectPsu(id, key, { psuProductId, label: label ?? psu.label })}
        /></Field>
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
          <Field name="Board model"><ProductPicker kind="distro" ariaLabel="Board model"
            groups={groupProducts(libraries.distros.map(p => ({
              id: p.id, name: p.name, group: `${p.outputCount} outputs`,
              detail: `${p.supportedVoltages.join('/')}V · ${p.continuousAmps}A`, badges: [`${p.outputCount} outputs`, `${p.continuousAmps}A`],
            })))}
            value={board.distroLibraryId}
            projectLabel={board.label}
            onChange={(productId, label) => store.updateProjectDistro(id, key, { distroLibraryId: productId, ...(label !== undefined ? { label } : {}) })}
          /></Field>
          <Field name="Associated controller"><select value={board.controllerInstanceId ?? ''} onChange={e => store.updateProjectDistro(id, key, { controllerInstanceId: e.target.value || undefined })}>
            <option value="">None</option>{project.controllers.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select></Field>
        </>}
        <Field name="Feeding power supply"><LibraryModelSelect kind="psu" productPrefix="m:" value={board.psuInstanceId ? `p:${board.psuInstanceId}` : board.psuProductId ? `m:${board.psuProductId}` : board.autoSupply ? `a:${board.autoSupply.groupId}` : ''} onPick={picked => {
          const value = picked;
          if (!value.startsWith('a:')) store.updateProjectDistro(id, key, { psuInstanceId: value.startsWith('p:') ? value.slice(2) : undefined, psuProductId: value.startsWith('m:') ? value.slice(2) : undefined, autoSupply: undefined });
        }}>
          <option value="">Not connected</option>
          {board.autoSupply && <option value={`a:${board.autoSupply.groupId}`} disabled={autoOff}>{autoOff ? 'Unassigned (automatic PSUs off)' : `Auto supply — ${distroPlan?.autoPsu ? autoPsuModuleLabel(distroPlan.autoPsu, libraries) : autoPsuGroupLabel(board.autoSupply.groupId, libraries)} (${board.autoSupply.voltage}V)`}</option>}
          <optgroup label="Project supplies">{project.psus.map(p => <option key={p.id} value={`p:${p.id}`}>{p.label}</option>)}</optgroup>
          <optgroup label="Dedicated supply">{libraries.powerSupplies.map(p => <option key={p.id} value={`m:${p.id}`}>{p.modelNumber} · {p.voltage} V</option>)}</optgroup>
        </LibraryModelSelect></Field>
      </>}
      {(psu || (board && kind === 'distro')) && <>
        <Field name="Notes"><textarea rows={2} value={(psu ? psu.notes : board ? board.notes : undefined) ?? ''} onChange={e => {
          const patch = { notes: e.target.value };
          if (psu) store.updateProjectPsu(id, key, patch);
          else store.updateProjectDistro(id, key, patch);
        }} /></Field>
        <Field name="Assign or move a strip"><select value="" onChange={e => store.updateRun(id, e.target.value, {
          psuInstanceId: psu ? key : undefined, distroInstanceId: board ? key : undefined,
        })}>
          <option disabled value="">Choose strip...</option>
          {project.runs.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select></Field>
      </>}
      {stepDownPlan && (() => {
        const connected = project.runs.filter(run => stepDownPlan.runIds.includes(run.id) && !run.powerFromRunId);
        const available = plan.runLoads.filter(load => load.voltage === stepDownPlan.outputVoltage && !stepDownPlan.runIds.includes(load.runId));
        return <div className="space-y-2">
          <Field name={`Feed a ${stepDownPlan.outputVoltage} V strip`}><select value="" onChange={e => {
            if (e.target.value) store.updateRun(id, e.target.value, { powerStepDownId: key });
          }}>
            <option value="">Add another strip...</option>
            {available.map(load => <option key={load.runId} value={load.runId}>{project.runs.find(r => r.id === load.runId)?.name} · {load.watts.toFixed(1)} W</option>)}
          </select></Field>
          {connected.map(r => <div key={r.id} className="flex items-center justify-between gap-2 text-xs">
            <span>{r.name}</span>
            <button className="text-red-500 hover:underline" onClick={() => store.updateRun(id, r.id, { powerStepDownId: undefined, powerDisconnected: true })}>Disconnect</button>
          </div>)}
          <p className="text-xs text-slate-500">Parallel feeds share the output rating. Fuse each branch separately.</p>
          {stepDownPlan.automatic && plan.validationIssues.filter(issue => issue.stepDownId === key).map(issue => <p key={issue.message} className="text-xs text-red-500">{issue.message}</p>)}
        </div>;
      })()}
      {stepDown && stepDownPlan && (() => {
        const sourcePsu = stepDown.psuInstanceId ? project.psus.find(candidate => candidate.id === stepDown.psuInstanceId) : undefined;
        const sourceProduct = sourcePsu ? libraries.powerSupplies.find(candidate => candidate.id === sourcePsu.psuProductId) : undefined;
        const compatiblePsus = project.psus.filter(candidate => {
          const product = libraries.powerSupplies.find(item => item.id === candidate.psuProductId);
          return stepDown.inputVoltage ? product?.voltage === stepDown.inputVoltage : product?.voltage === 24 || product?.voltage === 48;
        });
        const numericCommit = (field: 'ratedOutputWatts' | 'efficiencyPercent', input: HTMLInputElement) => {
          const value = input.valueAsNumber;
          const valid = Number.isFinite(value) && (field === 'ratedOutputWatts' ? value > 0 : value >= 1 && value <= 100);
          if (valid) store.updateProjectStepDown(id, key, { [field]: value });
          else input.value = String(stepDown[field]);
        };
        const warnings = plan.validationIssues.filter(issue => issue.stepDownId === key);
        return <>
          <Field name="Label"><input value={stepDown.label} onChange={e => store.updateProjectStepDown(id, key, { label: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-2 tabular-nums">
            <Field name="Input voltage"><select value={stepDown.inputVoltage ?? ''} onChange={e => {
              const inputVoltage = e.target.value === '48' ? 48 : e.target.value === '24' ? 24 : e.target.value === '12' ? 12 : undefined;
              store.updateProjectStepDown(id, key, {
                inputVoltage,
                ...(inputVoltage === 12 ? { outputVoltage: 5 as const } : {}),
                ...(inputVoltage && sourceProduct && sourceProduct.voltage !== inputVoltage
                  ? { psuInstanceId: undefined, psuOutput: undefined } : {}),
              });
            }}>
              <option value="" disabled={stepDownPlan.outputVoltage === 24}>Auto (24 / 48 V)</option>
              <option value="12">12 V</option>
              <option value="24" disabled={stepDownPlan.outputVoltage === 24}>24 V</option>
              <option value="48">48 V</option>
            </select></Field>
            <Field name="Output voltage"><select value={stepDownPlan.outputVoltage} onChange={e => {
              const outputVoltage = e.target.value === '5' ? 5 : e.target.value === '24' ? 24 : 12;
              store.updateProjectStepDown(id, key, { outputVoltage });
            }}>
              <option value="5">5 V</option>
              <option value="12" disabled={stepDown.inputVoltage === 12}>12 V</option>
              <option value="24" disabled={stepDown.inputVoltage !== 48}>24 V (48 V in)</option>
            </select></Field>
            <Field name="Rated output (W)"><input key={`w-${stepDown.ratedOutputWatts}`} type="number" min={0} step="any" defaultValue={stepDown.ratedOutputWatts} onBlur={e => numericCommit('ratedOutputWatts', e.currentTarget)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></Field>
            <Field name="Estimated efficiency (%)"><input key={`e-${stepDown.efficiencyPercent}`} type="number" min={1} max={100} step="any" defaultValue={stepDown.efficiencyPercent} onBlur={e => numericCommit('efficiencyPercent', e.currentTarget)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></Field>
          </div>
          <Field name="Input PSU"><select value={stepDown.psuInstanceId ?? ''} onChange={e => store.updateProjectStepDown(id, key, { psuInstanceId: e.target.value || undefined, psuOutput: undefined })}>
            <option value="">No input</option>
            {compatiblePsus.map(candidate => {
              const product = libraries.powerSupplies.find(item => item.id === candidate.psuProductId);
              return <option key={candidate.id} value={candidate.id}>{candidate.label} · {product?.voltage ?? '?'} V</option>;
            })}
            {sourcePsu && !compatiblePsus.some(candidate => candidate.id === sourcePsu.id) && <option value={sourcePsu.id} disabled>{sourcePsu.label} · incompatible {sourceProduct?.voltage ?? '?'} V</option>}
          </select></Field>
          <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 p-2.5 text-xs tabular-nums dark:border-slate-700">
            <div><span className="text-slate-500">Input</span><div>{sourcePsu ? `${sourcePsu.label} · ${sourceProduct?.voltage ?? '?'} V` : 'Not connected'}</div></div>
            <div><span className="text-slate-500">Output</span><div>{stepDownPlan.outputWatts.toFixed(1)} / {stepDown.ratedOutputWatts} W</div></div>
            <div><span className="text-slate-500">Output current</span><div>{stepDownPlan.outputAmps.toFixed(2)} A</div></div>
            <div><span className="text-slate-500">Estimated input</span><div>{stepDownPlan.inputWatts.toFixed(1)} W{stepDownPlan.inputAmps !== undefined ? ` · ${stepDownPlan.inputAmps.toFixed(2)} A` : ''}</div></div>
          </div>
          {warnings.map(issue => <p key={issue.code} className={`rounded p-2 text-xs font-medium ${issue.severity === 'error' ? 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300' : 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300'}`}>{issue.message} {issue.suggestedFix}</p>)}
          <div className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            Positive and negative leads are wired as pairs. Use one {stepDown.inputVoltage ?? '24 or 48'} V input PSU. Verify the continuous rating at the actual voltage and temperature, and check output-return isolation before bonding grounds.
          </div>
        </>;
      })()}
      {ctrl && <>
        <Field name="Label"><input value={ctrl.label} onChange={e => updateCtrl({ label: e.target.value })} /></Field>
        <Field name="Controller model"><ProductPicker kind="controller" ariaLabel="Controller model" projectLabel={ctrl.label} value={ctrl.controllerLibraryId}
          groups={controllerPickerGroups(libraries, conversionHosts(project, libraries, ctrl.id).length === 0)}
          onChange={(picked, label) => {
            if (isReceiverPick(picked)) {
              confirmAndConvertControllerToReceiver({ project, libraries, controller: ctrl, receiverProductId: receiverPickId(picked), convertControllerToReceiver: store.convertControllerToReceiver });
              return;
            }
            const product = (label === undefined ? libraries : workspace.getState().libraries).controllers.find(p => p.id === picked);
            if (product) updateCtrl({ label: label ?? ctrl.label, controllerLibraryId: product.id, protocol: product.protocolsSupported.includes(ctrl.protocol) ? ctrl.protocol : product.protocolsSupported[0] ?? 'Art-Net' });
          }}
        /></Field>
        <Field name="Power source"><ControllerPowerSourceSelect project={project} controller={ctrl} libraries={libraries} mains={plan.powerPlan.mains} /></Field>
        <div className="space-y-1 text-xs">
          <label className="flex items-center gap-2 font-medium">
            <input type="checkbox" checked={!!item.ethernetEnabled} onChange={event => {
              const ethernetEnabled = event.target.checked;
              if (!ethernetEnabled && ctrl.ethernetInput && !window.confirm('Remove the Ethernet cable and disable the Eth input?')) return;
              updateCtrl({ ethernetEnabled });
            }}/>
            Eth input (Ethernet)
          </label>
          <p className="text-slate-500 dark:text-slate-400">{ctrl.ethernetInput
            ? `Connected to ${project.lightingModules?.find(m => m.id === ctrl.ethernetInput?.source)?.label ?? 'Unknown source'} · Eth ${ctrl.ethernetInput.output}`
            : 'Enable only for wired hardware. LAN connects to a Show PC or switch, not a pixel receiver.'}</p>
        </div>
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
              Expanded mode ({product.ports * 2} data outputs)
              <span className="text-[10px] font-normal text-slate-500">Half the pixels per output; data-only; physical power outputs do not increase.</span>
            </label>
          );
        })()}
        <FalconF16v4Settings project={project} libraries={libraries} controller={ctrl} />
        <ReceiverSettings project={project} libraries={libraries} controller={ctrl} receiverPlans={plan.powerPlan.receiverPlans} />
      </>}
      {receiverOwner && <ReceiverSettings project={project} libraries={libraries} controller={receiverOwner} receiverId={key} receiverPlans={plan.powerPlan.receiverPlans} />}
      {group && <>
        <AutoSupplyGroup project={project} libraries={libraries} group={group} powerPlan={plan.powerPlan}/>
        <AutoSupplySettings project={project} libraries={libraries}/>
      </>}
      {remove && <button className="mt-1 flex items-center justify-center gap-2 rounded-lg border border-red-300 p-2 text-xs font-medium text-red-500" onClick={remove}><Trash2 size={14}/>Remove from project</button>}
    </div>
  </InspectorPanel>;
}
