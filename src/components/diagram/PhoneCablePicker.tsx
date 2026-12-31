import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, type Connection } from '@xyflow/react';
import { ArrowDownUp, Cable, ChevronLeft, List, X } from 'lucide-react';
import { SPLIT_DATA_WARNING } from '../../engine/dataPlan';
import { cableChoices, type CableChoice } from './cableChoices';
import { pixelClockCheck, receiverCableWarning, titles, type CableEdge, type DiagramProps, type HardwareNode } from './editorGraph';

interface Props {
  diagram: DiagramProps;
  nodes: HardwareNode[];
  edges: CableEdge[];
  picked: string[];
  pick: (id: string) => void;
  back: () => void;
  cancel: () => void;
  connect: (connection: Connection) => void;
}

export function PhoneCablePicker(props: Props) {
  const { nodes, picked, pick, cancel, back } = props;
  const first = nodes.find(node => node.id === picked[0]);
  const second = nodes.find(node => node.id === picked[1]);
  return <div className="phone-cable-picker">
    {first && <button type="button" aria-label="Change first module" onClick={back}><ChevronLeft size={20} /></button>}
    <div role="status" className="min-w-0 flex-1 text-xs">
      <strong className="block text-sm">{first ? 'Tap next module' : 'Tap first module'}</strong>
      <span className="block truncate">{first ? first.data.label : 'Or choose from List'}</span>
    </div>
    <label className="relative flex items-center gap-1">
      <List size={16} /> List
      <select className="absolute inset-0 h-full w-full opacity-0" aria-label={first ? 'Second module' : 'First module'}
        value="" onChange={event => pick(event.target.value)}>
        <option value="" disabled>Choose a module</option>
        {nodes.filter(node => node !== first).map(node =>
          <option key={node.id} value={node.id}>{node.data.label} ({titles[node.data.kind]})</option>)}
      </select>
    </label>
    <button type="button" aria-label="Cancel connection" onClick={cancel}><X size={19} /></button>
    {first && second && <CableDialog {...props} first={first} second={second} />}
  </div>;
}

function useSockets(node: HardwareNode) {
  const handles = useStore(state => state.nodeLookup.get(node.id)?.internals.handleBounds);
  return useMemo(() => ({
    node,
    outputs: handles?.source?.flatMap(handle => handle.id || []) ?? [],
    inputs: handles?.target?.flatMap(handle => handle.id || []) ?? [],
  }), [node, handles]);
}

function CableDialog({ first, second, diagram, nodes, edges, cancel, back, connect }: Props & {
  first: HardwareNode; second: HardwareNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const a = useSockets(first), b = useSockets(second);
  const feeds = diagram.plan.powerPlan.mains.feeds;
  const receiver = useMemo(() => receiverCableWarning(diagram, nodes, first.id, second.id), [diagram, nodes, first.id, second.id]);
  const choices = useMemo(() => cableChoices(diagram.project, nodes, edges, feeds, a, b, (from, to, output) => {
    const pin = Number(output.split(':')[1]);
    if (output.startsWith('rj45:')) return !!receiver?.ports.includes(pin);
    return output.startsWith('data:') && from.data.kind !== 'run' && pixelClockCheck(from.data, pin, to.data)?.issue.kind === 'blocked';
  }), [diagram.project, nodes, edges, feeds, a, b, receiver]);
  const [selection, setSelection] = useState<CableChoice>();
  const choice = choices.find(item => item.source === selection?.source && item.sourceHandle === selection.sourceHandle
    && item.targetHandle === selection.targetHandle) ?? choices[0];
  const [from, to] = choice?.source === second.id ? [second, first] : [first, second];
  const clock = choice?.type === 'Data'
    ? pixelClockCheck(from.data, Number(choice.sourceHandle.split(':')[1]), to.data)
    : choices.some(item => item.type === 'Data') ? undefined
    : pixelClockCheck(first.data, 1, second.data) ?? pixelClockCheck(second.data, 1, first.data);
  const modeWarning = clock?.issue.kind === 'blocked'
    ? `${clock.strip} needs a clock signal. ${clock.issue.reason}`
    : !choice || choice.type === 'RJ45' ? receiver?.message : undefined;
  const reverse = choices.find(item => item.source === to.id);
  const direction = choices.filter(item => item.source === from.id);
  const types = [...new Set(direction.map(item => item.type))];
  const ports = direction.filter(item => item.type === choice?.type);
  const outputs = [...new Map(ports.map(port => [port.sourceHandle, port])).values()];
  const inputs = ports.filter(item => item.sourceHandle === choice?.sourceHandle);
  useEffect(() => { dialog.current?.showModal(); }, []);

  return <dialog ref={dialog} aria-label="Connect modules" onCancel={cancel} className="phone-cable-dialog">
    <header className="flex items-center gap-2">
      <Cable size={20} /><h3 className="mr-auto text-base font-semibold">Connect modules</h3>
      <button type="button" onClick={cancel} aria-label="Close connection"><X size={20} /></button>
    </header>
    <div className="flex items-center gap-3 rounded-xl bg-slate-100 px-3 py-2 dark:bg-slate-950">
      <div className="min-w-0 flex-1 space-y-2">
        <p><span>From</span>{from.data.label}</p>
        <p><span>To</span>{to.data.label}</p>
      </div>
      {reverse && <button type="button" onClick={() => setSelection(reverse)} aria-label="Reverse cable direction">
        <ArrowDownUp size={16} />Swap
      </button>}
    </div>
    {modeWarning && <p role="alert" className="whitespace-pre-line text-amber-700 dark:text-amber-300">{modeWarning}</p>}
    {choice ? <>
      <fieldset>
        <legend>Cable type</legend>
        <div className="flex flex-wrap gap-1.5">
          {types.map(type => <button type="button" key={type} aria-pressed={type === choice.type}
            onClick={() => setSelection(direction.find(item => item.type === type))}>{type}</button>)}
        </div>
      </fieldset>
      <label>{choice.type !== 'Ground only' ? 'Output' : from.data.barPolarity ? 'Bus bar terminal' : from.data.kind === 'distro' ? 'Distro ground' : 'From ground'}
        <select disabled={outputs.length === 1} value={choice.sourceHandle} onChange={event => {
          const matches = ports.filter(item => item.sourceHandle === event.target.value);
          setSelection(matches.find(item => item.targetHandle === choice.targetHandle) ?? matches[0]);
        }}>
          {outputs.map(item => <option key={item.sourceHandle} value={item.sourceHandle}>{item.output}{item.inUse ? ' (in use)' : ''}</option>)}
        </select>
      </label>
      <label>{choice.type !== 'Ground only' ? 'Input' : to.data.kind === 'controller' ? 'Controller ground' : to.data.kind === 'receiver' ? 'Receiver ground' : 'To ground'}
        <select disabled={inputs.length === 1} value={choice.targetHandle} onChange={event => setSelection(inputs.find(item => item.targetHandle === event.target.value))}>
          {inputs.map(item => <option key={item.targetHandle} value={item.targetHandle}>{item.input}</option>)}
        </select>
      </label>
      {choice.inUse && choice.type === 'Data' && <p role="status" className="text-amber-700 dark:text-amber-300">{SPLIT_DATA_WARNING}</p>}
      {choice.type === 'Data' && clock?.issue.kind === 'switch' && <p role="status">Clocked LEDs require Normal Mode. You will be asked before switching.</p>}
      {choice.replaces && <p role="status" className="text-amber-700 dark:text-amber-300">Replaces: {choice.replaces}</p>}
    </> : !modeWarning && <p role="status">{[first, second].some(n => n.data.barPolarity === 'negative') && [first, second].some(n => n.data.pixelGroundPortCount)
      ? 'Use a free numbered negative terminal and a pixel output GND that is not already on a bus bar.'
      : [first, second].some(n => n.data.barPolarity === 'negative')
      ? 'Use a free negative terminal for a ground jumper. For a load return, connect the load and bar to the same supply.'
      : 'No new cable available between these modules. Check for an existing cable, matching voltage and a free port, or choose another module.'}</p>}
    <footer className="flex gap-2">
      <button type="button" onClick={back}><ChevronLeft size={16} />Back</button>
      {choice && <button type="button" className="mode flex-1" onClick={() => connect(choice)}>
        <Cable size={17} />{modeWarning && (choice.type === 'Data' || choice.type === 'RJ45') ? 'Review options' : choice.replaces ? 'Replace cable' : 'Connect cable'}
      </button>}
    </footer>
  </dialog>;
}
