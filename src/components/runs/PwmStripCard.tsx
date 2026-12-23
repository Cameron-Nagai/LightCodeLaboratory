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
  const load = pwmLoad(module);
  const decoder = modules.find(m => `decoder:${m.id}` === lead?.source);
  const voltage = lead?.data.inputWire?.voltage;
  const assigned = lead ? JSON.stringify([lead.source, lead.data.output]) : '';
  const summary = [
    decoder ? `${decoder.label} · PWM ${lead?.data.output}` : 'No decoder assigned',
    voltage && `${voltage} V`, formatLength(load.meters, unitSystem), `${load.count} LEDs`,
    `${module.brightness}%`, `${load.watts.toFixed(1)} W`, voltage && `${(load.watts / voltage).toFixed(2)} A avg`,
  ].filter(Boolean).join(' · ');
  const save = (lightingModules: typeof modules) => workspace.getState().updateProject(project.id, { lightingModules });
  function assign(value: string) {
    const state = workspace.getState();
    if (!value) {
      if (lead) disconnectCable(state, project, node.data, lead.data);
      return;
    }
    const [source, output] = JSON.parse(value) as [string, number];
    const connection = { source, sourceHandle: `pwm:${output}`, target: node.id, targetHandle: 'pwm:in:1' };
    if (lead) {
      const moved = reconnectCable({ ...diagram, ...graph, edgeId: lead.id, connection });
      if (moved) state.updateProject(project.id, moved.patch);
    } else {
      connectionAction(project, graph.nodes, connection)?.(state);
    }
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
      <label className="min-w-0 text-xs font-medium text-slate-500 dark:text-slate-400">Decoder output
        <select value={assigned} onChange={e => assign(e.target.value)}>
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
        </select>
      </label>
      <LightingSettings setup project={project} module={module} unitSystem={unitSystem} pwmLead={lead} />
    </div>}
  </StripCard>;
}
