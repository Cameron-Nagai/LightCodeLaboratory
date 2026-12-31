import { suppliesPower } from '../../engine/busBar';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Pencil, X } from 'lucide-react';
import { receiverPowerSpec } from '../../engine/receiverPower';
import { maxLightingPorts } from '../../types/lighting';
import { useAppStore } from '../../store/useAppStore';
import { PsuModelSelect } from '../LibraryModelSelect';
import { BulkEditModal } from '../runs/BulkEditModal';
import { bulkModulePatch, sharedKind } from './bulkModules';
import { titles, type DiagramProps, type HardwareNode } from './editorGraph';

type Props = DiagramProps & { selection: HardwareNode[] };
const input = 'mt-1 block w-full min-w-0 rounded-md border border-slate-300 bg-white p-2 text-sm font-normal dark:border-slate-700 dark:bg-slate-950';

function Choice({ label, name, children }: { label: string; name: string; children: ReactNode }) {
  return <label>{label}<select className={input} name={name} defaultValue="">
    <option value="">Keep individual values</option>{children}
  </select></label>;
}

function Numeric({ label, name, min = 0, max, integer }: { label: string; name: string; min?: number; max?: number; integer?: boolean }) {
  return <label>{label}<input className={input} type="number" name={name} placeholder="Unchanged"
    min={min} max={max} step={integer ? 1 : 'any'} /></label>;
}

function ModuleFields({ project, libraries, plan, unitSystem, selection }: Props) {
  const [supplyModel, setSupplyModel] = useState('');
  const kind = selection[0].data.kind;
  const manual = selection.every(node => node.data.generatedLabel === undefined);
  const generated = selection.every(node => node.data.generatedLabel !== undefined);
  const ids = new Set(selection.map(node => node.data.key));
  const feedCount = kind === 'pwmLed' ? selection.filter(node => node.data.lighting?.inputs.some(i => i.signal === 'pwm')).length : 0;
  const pwmHeads = kind === 'pwmLed' ? selection.filter(node => node.data.pwmHead?.id === node.data.key).length : 0;
  const outputs = selection.reduce((max, node) => Math.max(max, ...(node.data.usedOutputs ?? [])), 1);
  const protocols = project.controllers.filter(c => kind === 'controller' && ids.has(c.id))
    .map(c => libraries.controllers.find(p => p.id === c.controllerLibraryId)?.protocolsSupported ?? []);
  const specs = kind === 'receiver' ? selection.map(node => receiverPowerSpec(node.data.receiverProductId ?? '')) : [];
  const autoSupply = generated && (kind === 'psu' || kind === 'group');
  const models = libraries.powerSupplies.filter(p => selection.every(({ data }) =>
    data.voltage === p.voltage || (!autoSupply && data.voltage === undefined)));
  return <>
    {selection.every(node => node.data.mainsKey) && <Choice label="AC mains" name="mains">
      <option value="auto">Automatic</option>
      {plan.powerPlan.mains.circuits.map(c => <option key={c.id} value={c.id}>{c.name} · {c.voltage} V</option>)}
      <option value="off">Disconnected</option>
    </Choice>}
    {kind === 'mains' && <>
      <Choice label="Voltage" name="voltage"><option value="120">120 V</option><option value="240">240 V</option></Choice>
      <Choice label="Breaker rating" name="breaker"><option value="15">15 A</option><option value="20">20 A</option></Choice>
    </>}
    {(autoSupply || (manual && kind === 'psu' && models.length > 0)) && <label>Supply model
      <input type="hidden" name="model" value={supplyModel} />
      <PsuModelSelect aria-label="Supply model" className="mt-1" products={models} allowCustom={false}
        emptyLabel="Keep individual values" value={supplyModel} onPick={setSupplyModel}
        extraGroup={autoSupply ? { label: 'Sizing', products: [{ id: 'auto', name: 'Automatic', detail: 'Use project PSU settings', badges: [] }] } : undefined} />
    </label>}
    {manual && kind === 'psu' && <Numeric label="DC outputs" name="outputs" min={outputs} max={10000} integer />}
    {manual && kind === 'distro' && !selection.some(n => n.data.barPolarity) && <>
      <Choice label="Board model" name="model">
        {libraries.distros.filter(p => p.outputCount >= outputs && selection.every(({ data }) =>
          !data.voltage || p.supportedVoltages.includes(data.voltage))).map(p =>
          <option key={p.id} value={p.id}>{p.name} · {p.outputCount} outputs</option>)}
      </Choice>
      <Choice label="Associated controller" name="controller">
        <option value="none">None</option>
        {project.controllers.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
      </Choice>
    </>}
    {manual && (kind === 'psu' || kind === 'distro') && <label>Notes<textarea name="notes" className={input} placeholder="Unchanged" /></label>}
    {manual && kind === 'stepDown' && <>
      <Choice name="inputVoltage" label="Input voltage">
        <option value="auto">Automatic (24 / 48 V)</option>
        {[12, 24, 48].map(v => <option key={v} value={v}>{v} V</option>)}
      </Choice>
      <Choice name="outputVoltage" label="Output voltage">
        {[5, 12, 24].map(v => <option key={v} value={v}>{v} V</option>)}
      </Choice>
      <Numeric name="watts" label="Rated output (W)" min={0.000001} />
      <Numeric name="efficiency" label="Efficiency (%)" min={1} max={100} />
    </>}
    {kind === 'controller' && <>
      <Choice label="Protocol" name="protocol">
        {protocols[0]?.filter(p => protocols.every(list => list.includes(p))).map(p => <option key={p}>{p}</option>)}
      </Choice>
      <Choice label="Art-Net indexing" name="index">
        <option value="default">Project default</option><option value="zero_based">0-based</option><option value="one_based">1-based</option>
      </Choice>
    </>}
    {kind === 'receiver' && specs.every(Boolean) && <Choice label="DC power in" name="source">
      <option value="none">Clear explicit feed</option>
      {project.psus.map(psu => {
        const model = libraries.powerSupplies.find(p => p.id === psu.psuProductId);
        return model && specs.every(spec => spec?.voltages.includes(model.voltage))
          ? <option key={psu.id} value={`psu:${psu.id}`}>PSU: {psu.label} · {model.voltage} V</option> : null;
      })}
      {project.distros.filter(suppliesPower).map(d => <option key={d.id} value={`distro:${d.id}`}>Distro: {d.label}</option>)}
    </Choice>}
    {(kind === 'showPc' || kind === 'gateway' || kind === 'networkSwitch') && <>
      <Numeric name="acWatts" label="Power consumption (W)" min={0.001} />
    </>}
    {kind === 'showPc' && <Numeric name="artnetOut" label="Eth ports" min={1} max={maxLightingPorts} integer />}
    {kind === 'networkSwitch' && <>
      <Numeric name="artnetIn" label="Eth (Art-Net) inputs" min={1} max={maxLightingPorts} integer />
      <Numeric name="artnetOut" label="Eth (Art-Net) outputs" max={maxLightingPorts} integer />
    </>}
    {(kind === 'gateway' || kind === 'decoder') && <>
      {Object.entries({ dmxIn: 'DMX inputs', dmxOut: 'DMX outputs', artnetIn: 'Art-Net inputs', artnetOut: 'Art-Net outputs' })
        .map(([name, label]) => <Numeric key={name} name={name} label={label} max={maxLightingPorts} integer />)}
      {kind === 'decoder' && <>
        <Numeric name="pwmOut" label="PWM outputs" max={maxLightingPorts} integer />
        <Choice name="voltage" label="Input voltage">
          <option value="auto">Auto · Follow PSU</option>
          {[5, 12, 24, 48].map(v => <option key={v} value={v}>{v} V</option>)}
        </Choice>
        <Numeric name="outputVoltage" label="PWM output voltage (V)" min={0.001} />
      </>}
    </>}
    {kind === 'pwmLed' && <>
      {pwmHeads > 0 && <Numeric name="brightness" label="Brightness cap (%)" max={100} />}
      {pwmHeads < selection.length && <p className="text-xs text-slate-500">Brightness is set on the first strip of each chain.</p>}
      <div>
        <Numeric name="feedLength" label={`Feed run length (${unitSystem === 'imperial' ? 'ft' : 'm'})`} />
        <p className="mt-1 font-normal text-slate-500">One-way cable length from the decoder or previous strip to each PWM LED.
          {feedCount < selection.length && ` Only connected LEDs will be updated (${feedCount} of ${selection.length}).`}</p>
      </div>
      <Numeric name="length" label={`Size by length (${unitSystem === 'imperial' ? 'ft' : 'm'})`} min={0.000001} />
      <Numeric name="count" label="Size by LED count" min={1} integer />
      <Numeric name="density" label="LEDs/m" min={0.000001} />
      <Numeric name="wattsPerLed" label="Watts per LED" min={0.000001} />
    </>}
    <label>Numbered label prefix<input className={input} name="prefix" placeholder="Unchanged" />
      <span className="mt-1 block font-normal text-slate-500">For example, Stage becomes Stage 1, Stage 2, in the order shown.</span>
    </label>
  </>;
}

export function ModuleDialog({ close, ...props }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  const update = useAppStore(state => state.updateProject);
  const { selection, project } = props;
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} onClose={close} aria-labelledby="bulk-module-title"
    className="w-[min(32rem,94vw)] rounded-xl bg-white p-0 text-slate-900 shadow-xl backdrop:bg-black/60 dark:bg-slate-900 dark:text-slate-100">
    <form onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      if (![...fields.values()].some(value => String(value).trim())) return setError('Choose at least one change.');
      try {
        update(project.id, bulkModulePatch(props, selection, fields));
        dialog.current?.close();
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not apply these changes.');
      }
    }}>
      <header className="flex items-center justify-between border-b border-slate-200 p-4 dark:border-slate-700">
        <h2 id="bulk-module-title" className="font-semibold">Bulk Edit · {titles[selection[0].data.kind]} ({selection.length})</h2>
        <button type="button" aria-label="Close bulk editor" onClick={() => dialog.current?.close()}><X size={18} /></button>
      </header>
      <div className="grid gap-4 p-4 text-xs font-medium">
        <div className="max-h-24 overflow-y-auto rounded-md bg-slate-100 p-2 dark:bg-slate-800">
          {selection.map(node => <div className="break-words" key={node.id}>{node.data.label}</div>)}
        </div>
        <p>Only filled fields change. Blank fields keep each module's current value.</p>
        <ModuleFields {...props} />
      </div>
      <footer className="sticky bottom-0 flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 bg-white p-4 text-sm dark:border-slate-700 dark:bg-slate-900">
        {error && <p role="alert" className="w-full text-xs text-red-500">{error}</p>}
        <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
        <button className="rounded-md bg-sky-700 px-3 py-2 font-semibold text-white hover:bg-sky-600">Apply to {selection.length} modules</button>
      </footer>
    </form>
  </dialog>;
}

export function BulkModuleEdit(props: Props) {
  const { selection } = props;
  const kind = sharedKind(selection);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return <>
    <div className="pointer-events-none absolute left-1/2 top-3 z-10 flex w-max max-w-[96%] -translate-x-1/2 items-center gap-3 rounded-lg border border-sky-300 bg-white px-3 py-1.5 text-xs font-semibold text-sky-800 shadow dark:border-sky-700 dark:bg-slate-900 dark:text-sky-200">
      <span role="status">{selection.length} selected{selection.length > 1 && !kind
        ? ' · Select one module type to bulk edit'
        : <span className="hidden lg:inline"> · Drag to move · Alt/Option-drag to copy · Esc to clear</span>}</span>
      {kind && <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}
        className="pointer-events-auto inline-flex shrink-0 items-center gap-1 rounded-md bg-sky-700 px-3 py-1.5 text-white hover:bg-sky-600">
        <Pencil size={13} />Bulk Edit
      </button>}
    </div>
    {open && kind && createPortal(kind === 'run'
      ? <BulkEditModal {...props} open onClose={close} selectionOnly initialSelectedRunIds={selection.map(node => node.data.key)} />
      : <ModuleDialog {...props} close={close} />, document.body)}
  </>;
}
