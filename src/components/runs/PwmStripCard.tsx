import { pwmLoad } from '../../engine/lighting';
import { formatLength } from '../../engine/units';
import { nextDuplicateName } from '../../store/nextDuplicateName';
import { useWorkspaceStore } from '../../store/useAppStore';
import { hardwareRemoval } from '../diagram/deleteHardware';
import { connectionAction, disconnectCable, type CableEdge, type DiagramProps, type HardwareNode } from '../diagram/editorGraph';
import { LightingSettings } from '../diagram/LightingSettings';
import { reconnectCable } from '../diagram/reconnectCable';
import { StripCard, type RunCardProps } from './RunCard';
import '../diagram/editor.css';

type Props = Pick<RunCardProps, 'selected' | 'expanded' | 'onToggleExpanded' | 'onSelect'> & {
  diagram: DiagramProps;
  graph: { nodes: HardwareNode[]; edges: CableEdge[] };
  node: HardwareNode;
  lead?: CableEdge;
  usedOutputs: Set<string>;
  onAdded: (id: string) => void;
};

export function PwmStripCard({ diagram, graph, node, lead, usedOutputs, onAdded, ...card }: Props) {
  const workspace = useWorkspaceStore();
  const { project, unitSystem } = diagram;
  const module = node.data.lighting;
  if (module?.kind !== 'pwmLed') return null;
  const modules = project.lightingModules ?? [];
  const head = node.data.pwmHead ?? module;
  const load = pwmLoad(module, head.brightness);
  const sourceNode = graph.nodes.find(n => n.id === lead?.source);
  const outgoing = graph.edges.find(e => e.source === node.id && e.data.kind === 'pwm');
  const next = graph.nodes.find(n => n.id === outgoing?.target);
  const voltage = lead?.data.inputWire?.voltage;
  const assigned = lead ? JSON.stringify([lead.source, lead.data.output]) : '';
  const summary = [
    sourceNode?.data.kind === 'pwmLed' ? `From ${sourceNode.data.label}` : sourceNode && `${sourceNode.data.label} · PWM ${lead?.data.output}`,
    next && `To ${next.data.label}`, !voltage && 'No decoder assigned',
    voltage && `${voltage} V`, formatLength(load.meters, unitSystem), `${load.count} LEDs`,
    `${head.brightness}%`, `${load.watts.toFixed(1)} W`, voltage && `${(load.watts / voltage).toFixed(2)} A avg`,
  ].filter(Boolean).join(' · ');
  const save = (lightingModules: typeof modules) => workspace.getState().updateProject(project.id, { lightingModules });
  function assign(side: 'in' | 'out', value: string) {
    const state = workspace.getState();
    const edge = side === 'in' ? lead : outgoing;
    if (!value) {
      const target = side === 'in' ? node : next;
      if (edge && target) disconnectCable(state, project, target.data, edge.data);
      return;
    }
    const [source, output] = side === 'in' ? JSON.parse(value) as [string, number] : [node.id, 1];
    const target = side === 'in' ? node.id : value;
    const connection = { source, sourceHandle: `pwm:${output}`, target, targetHandle: 'pwm:in:1' };
    if (edge) {
      const moved = reconnectCable({ ...diagram, ...graph, edgeId: edge.id, connection });
      if (moved) state.updateProject(project.id, moved.patch);
    } else {
      connectionAction(project, graph.nodes, connection)?.(state);
    }
  }
  function stripOptions(side: 'in' | 'out') {
    const current = side === 'in' ? lead?.source : outgoing?.target;
    return graph.nodes.map(other => {
      if (other.data.kind !== 'pwmLed' || other.id === node.id) return null;
      if (other.id !== current && other.data.pwmHead?.id === head.id) return null;
      const socket = JSON.stringify([other.id, 1]);
      const used = other.id !== current && (side === 'in' ? usedOutputs.has(socket) : !!other.data.lighting?.inputs.length);
      return <option key={other.id} value={side === 'in' ? socket : other.id} disabled={used}>
        {other.data.label}{used ? ' (in use)' : ''}
      </option>;
    });
  }
  return <StripCard {...card} name={module.label} summary={summary}
    badges={<span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">PWM LED</span>}
    onRename={label => save(modules.map(m => m.id === module.id ? { ...m, label } : m))}
    onDuplicate={() => {
      const label = nextDuplicateName(module.label.trim() || 'PWM LED', new Set(modules.map(m => m.label.trim())));
      const id = crypto.randomUUID();
      save([...modules, { ...module, id, label, inputs: [] }]);
      onAdded(id);
    }}
    onDelete={() => {
      const removal = hardwareRemoval(workspace, project.id, [node.data]);
      if (removal && window.confirm(removal.message)) removal.apply();
    }}>
    {card.expanded && <div id={`pwm-settings-${module.id}`} className="hardware-fields mt-3 grid gap-3 border-t border-slate-200 pt-3 sm:grid-cols-2 sm:[&>*:not(label)]:col-span-2 dark:border-slate-800">
      <label className="min-w-0 text-xs font-medium text-slate-500 dark:text-slate-400">PWM IN
        <select value={assigned} onChange={e => assign('in', e.target.value)}>
          <option value="">Disconnected</option>
          {modules.map(m => m.kind === 'decoder' && <optgroup key={m.id} label={m.label}>
            {Array.from({ length: m.pwmOut }, (_, index) => {
              const source = `decoder:${m.id}`;
              const output = index + 1;
              const value = JSON.stringify([source, output]);
              const used = value !== assigned && usedOutputs.has(value);
              return <option key={output} value={value} disabled={used}>
                {m.label} · PWM {output}{used ? ' (in use)' : ''}
              </option>;
            })}
          </optgroup>)}
          <optgroup label="PWM strips">{stripOptions('in')}</optgroup>
        </select>
      </label>
      <label className="min-w-0 text-xs font-medium text-slate-500 dark:text-slate-400">PWM OUT
        <select value={outgoing?.target ?? ''} onChange={e => assign('out', e.target.value)}>
          <option value="">End of chain</option>
          {stripOptions('out')}
        </select>
      </label>
      <LightingSettings setup project={project} module={module} unitSystem={unitSystem} pwmLead={lead} pwmHead={head} />
    </div>}
  </StripCard>;
}
