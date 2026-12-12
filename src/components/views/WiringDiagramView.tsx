import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Background, Controls, Handle, Position, ReactFlow, ReactFlowProvider, useReactFlow, useUpdateNodeInternals,
  type Dimensions, type NodeProps, type XYPosition,
} from '@xyflow/react';
import {
  AlertTriangle, Cable, CircuitBoard, Cpu, Expand, FileDown, GripVertical,
  LayoutGrid, Minimize2, PlugZap, Plus, Sparkles, Workflow, Zap,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { HardwareInspector } from '../diagram/HardwareInspector';
import { DiagramDownloads } from '../diagram/DiagramDownloads';
import { SchematicPreview } from '../diagram/SchematicPreview';
import {
  connectionAction, editorGraph, nodeId, titles, wireColors,
  type DiagramProps, type HardwareNode, type Kind,
} from '../diagram/editorGraph';
import '@xyflow/react/dist/style.css';
import '../diagram/editor.css';

const icons = { mains: PlugZap, psu: Zap, dedicated: Zap, group: Zap, controller: Cpu, distro: CircuitBoard, run: Sparkles };
const addKinds = ['psu', 'distro', 'controller', 'run'] as const;
const fitOptions = { padding: 0.16, maxZoom: 1.1 };

function Socket({ type, side, id, left, fixed }: {
  type: 'source' | 'target'; side: Position; id: keyof typeof wireColors | 'chain' | 'through'; left?: string; fixed?: boolean;
}) {
  const role = id === 'chain' || id === 'through' ? 'data' : id;
  return <Handle id={id} type={type} position={side} isConnectable={!fixed && role !== 'ac'}
    title={`${role.toUpperCase()} ${type === 'source' ? 'out' : 'in'}${fixed ? ' (automatic)' : ''}`}
    style={{ left, background: wireColors[role] }} />;
}

function Card({ id, data, selected }: NodeProps<HardwareNode>) {
  const { kind, suggested, label, model, detail, error } = data;
  const refresh = useUpdateNodeInternals();
  useEffect(() => refresh(id), [refresh, id, data.verticalAc, data.chainInput, data.chainOutput]);
  const Icon = icons[kind];
  const supply = kind === 'psu' || kind === 'dedicated' || kind === 'group';
  return <div className={`hardware-card hardware-${kind} ${selected ? 'is-selected' : ''}`}>
    <header className="flex items-center gap-2">
      <Icon size={16} strokeWidth={2.25} />
      <span className="mr-auto text-[10px] font-bold uppercase tracking-[.14em]">{suggested ? 'Suggested controller' : titles[kind]}</span>
      {error && <AlertTriangle size={15} className="text-red-500" aria-label="Check validation" />}
      <GripVertical size={16} className="opacity-50" />
    </header>
    <h3 title={label} className="mt-1.5 truncate text-base font-semibold tracking-tight">{label || 'Untitled'}</h3>
    <p title={model} className="truncate text-xs text-slate-500 dark:text-slate-400">{model}</p>
    <div className="mt-2.5 border-t border-slate-200 pt-2 font-mono text-[11px] font-medium dark:border-slate-700">{detail}</div>
    {kind === 'mains' && <Socket id="ac" side={data.verticalAc ? Position.Bottom : Position.Right} type="source" />}
    {supply && <Socket id="ac" side={data.verticalAc ? Position.Top : Position.Left} type="target" />}
    {(supply || kind === 'distro') && <Socket id="power" side={Position.Bottom} type="source" fixed={kind === 'group' || kind === 'dedicated'} />}
    {(kind === 'distro' || kind === 'controller' || kind === 'run') &&
      <Socket id="power" side={Position.Top} type="target" fixed={suggested} left={kind === 'run' ? '27%' : '50%'} />}
    {kind === 'controller' && <Socket id="data" side={Position.Bottom} type="source" fixed={suggested} />}
    {kind === 'run' && <>
      <Socket id="data" side={Position.Top} type="target" left="73%" />
      {data.chainInput && <Socket id="chain" side={Position.Left} type="target" fixed />}
      {data.chainOutput && <Socket id="through" side={Position.Right} type="source" fixed />}
    </>}
  </div>;
}

const nodeTypes = { hardware: Card };

function Editor(props: DiagramProps) {
  const { project, libraries } = props;
  const store = useAppStore.getState();
  const theme = useAppStore(state => state.theme);
  const flow = useReactFlow<HardwareNode>();
  const [preview, setPreview] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [selected, select] = useState<string>();
  const [drag, setDrag] = useState<Record<string, XYPosition>>({});
  const [sizes, setSizes] = useState<Record<string, Dimensions>>({});
  const canvas = useRef<HTMLDivElement>(null);
  const graph = useMemo(() => editorGraph(props), [props]);
  const active = graph.nodes.find(n => n.id === selected);
  const edges = graph.edges.map(edge => {
    if (!active || (edge.target !== active.id && edge.source !== active.id)) return edge;
    return { ...edge, style: { ...edge.style, strokeWidth: 4 } };
  });
  const nodes = graph.nodes.map(n => ({
    ...n, measured: sizes[n.id], position: drag[n.id] ?? n.position, selected: selected === n.id,
    ariaLabel: `${titles[n.data.kind]}: ${n.data.label}`,
  }));

  function inspect(id?: string) {
    select(id);
    const node = graph.nodes.find(n => n.id === id);
    if (node?.data.kind === 'run') store.setSelectedRunId(node.data.key);
  }

  // Fit after the panel or canvas changes size, never while typing or dragging.
  useEffect(() => {
    if (!canvas.current || preview) return;
    let frame: number;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => void flow.fitView({ ...fitOptions, duration: 200 }));
    });
    observer.observe(canvas.current);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [flow, preview, graph.nodes.length]);

  function add(kind: typeof addKinds[number]) {
    const id = project.id;
    const key = kind === 'run' ? store.addRun(id, { name: `Run ${project.runs.length + 1}` })
      : kind === 'psu' ? store.addProjectPsu(id)
      : kind === 'distro' ? store.addProjectDistro(id)
      : store.addProjectController(id, {
        label: `Controller ${project.controllers.length + 1}`,
        protocol: libraries.controllers[0]?.protocolsSupported[0] ?? 'Art-Net',
      });
    select(nodeId(kind, key));
  }
  const available: Partial<Record<Kind, number>> = {
    run: libraries.leds.length, psu: libraries.powerSupplies.length, distro: libraries.distros.length, controller: libraries.controllers.length,
  };
  function savePositions(updates: Record<string, XYPosition>) {
    const diagramPositions = Object.fromEntries(nodes.map(n => [n.id, updates[n.id] ?? n.position]));
    store.updateProject(project.id, { diagramPositions });
    setDrag({});
  }
  return <div className={`wiring-editor flex flex-col bg-slate-50 dark:bg-slate-950 ${expanded ? 'fixed inset-0 z-40' : 'h-[78dvh] min-h-[520px] lg:h-full lg:min-h-0'}`}>
    <div className="wiring-toolbar flex flex-wrap items-center gap-1 border-b border-slate-200 bg-white p-2 dark:border-slate-700 dark:bg-slate-900">
      <button className="mode" onClick={() => setPreview(!preview)}>
        {preview ? <Workflow size={15}/> : <FileDown size={15}/>}
        {preview ? 'Back to editor' : 'Schematic & SVG'}
      </button>
      {!preview && <>
        <span className="mx-1 hidden h-5 border-l border-slate-300 md:block dark:border-slate-700" />
        {addKinds.map(kind => {
          const Icon = icons[kind];
          return <button key={kind} disabled={!available[kind]} title={available[kind] ? `Add ${titles[kind]}` : 'Add a product in the library first'}
            aria-label={`Add ${titles[kind]}`} onClick={() => add(kind)}>
            <Icon size={15}/>{kind === 'distro' ? 'Distro' : kind === 'psu' ? 'PSU' : titles[kind]}<Plus size={12}/>
          </button>;
        })}
        <button className="ml-auto" title="Reset saved positions and fit diagram" onClick={() => {
          store.updateProject(project.id, { diagramPositions: undefined });
          requestAnimationFrame(() => void flow.fitView({ ...fitOptions, duration: 250 }));
        }}><LayoutGrid size={15}/>Arrange</button>
        <DiagramDownloads projectName={project.name} getSource={() => canvas.current?.querySelector<HTMLElement>('.react-flow__viewport')} />
      </>}
      <button className={preview ? 'ml-auto' : ''} aria-label={expanded ? 'Exit full screen' : 'Full screen'} onClick={() => setExpanded(!expanded)}>
        {expanded ? <Minimize2 size={16}/> : <Expand size={16}/>}
      </button>
    </div>
    {preview ? <SchematicPreview {...props} /> : <>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div ref={canvas} className="wiring-canvas min-h-0 min-w-0 flex-1">
          <ReactFlow<HardwareNode>
            nodes={nodes} edges={edges} nodeTypes={nodeTypes} colorMode={theme}
            fitView fitViewOptions={fitOptions} minZoom={0.05} maxZoom={2.5} snapToGrid snapGrid={[10, 10]}
            deleteKeyCode={null} multiSelectionKeyCode={null} selectionKeyCode={null}
            onNodesChange={changes => {
              const updates: Record<string, XYPosition> = {};
              const measurements: Record<string, Dimensions> = {};
              let moving = false;
              for (const change of changes) {
                if (change.type === 'dimensions' && change.dimensions) measurements[change.id] = change.dimensions;
                if (change.type === 'position' && change.position) {
                  updates[change.id] = change.position;
                  moving ||= !!change.dragging;
                }
                if (change.type === 'select' && change.selected) inspect(change.id);
              }
              if (Object.keys(measurements).length) setSizes(current => ({ ...current, ...measurements }));
              if (Object.keys(updates).length) {
                if (moving) setDrag(updates);
                else savePositions(updates);
              }
            }}
            selectNodesOnDrag={false}
            onNodeClick={(_, node) => inspect(node.id)} onPaneClick={() => inspect()}
            onEdgeClick={(_, edge) => inspect(edge.target)}
            isValidConnection={connection => !!connectionAction(project, graph.nodes, {
              source: connection.source, target: connection.target,
              sourceHandle: connection.sourceHandle ?? null, targetHandle: connection.targetHandle ?? null,
            })}
            onConnect={connection => {
              connectionAction(project, graph.nodes, connection)?.(store);
              inspect(connection.target);
            }}
          >
            <Background gap={20} size={1.2} color={theme === 'dark' ? '#33465c' : '#c0cfdf'} />
            <Controls showInteractive={false} fitViewOptions={fitOptions} />
          </ReactFlow>
        </div>
        {active && <HardwareInspector key={active.id} {...props} item={active.data} close={() => inspect()} />}
      </div>
      <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-200 bg-white px-4 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
        <span className="flex items-center gap-1.5"><Cable size={14}/>Drag cards to move · Click to edit</span>
        <span className="flex items-center gap-2">Connect matching dots
          <i className="h-2 w-2 rounded-full" style={{ background: wireColors.power }}/>Power
          <i className="h-2 w-2 rounded-full" style={{ background: wireColors.data }}/>Data
        </span>
        <span className="ml-auto hidden text-slate-500 xl:block">Layout saves with project</span>
      </footer>
    </>}
  </div>;
}

export function WiringDiagramView(props: DiagramProps) {
  return <ReactFlowProvider key={props.project.id}><Editor {...props}/></ReactFlowProvider>;
}
