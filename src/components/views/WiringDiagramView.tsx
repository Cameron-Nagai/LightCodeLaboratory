import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import {
  Background, Controls, Handle, Position, ReactFlow, ReactFlowProvider, useReactFlow, useStore, useUpdateNodeInternals,
  type Dimensions, type NodeProps, type XYPosition,
} from '@xyflow/react';
import {
  AlertTriangle, Cable, CircuitBoard, Cpu, Expand, FileDown, GripVertical,
  LayoutGrid, Minimize2, Network, PlugZap, Plus, Sparkles, Workflow, Zap,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { CableInspector, CablePath } from '../diagram/Cable';
import { HardwareInspector } from '../diagram/HardwareInspector';
import { AutoSupplyInspector } from '../diagram/AutoSupplyInspector';
import { DiagramDownloads } from '../diagram/DiagramDownloads';
import { DiagramDetails } from '../diagram/DiagramDetails';
import { SchematicPreview } from '../diagram/SchematicPreview';
import {
  cardWidth, connectionAction, droppedRunSettings, editorGraph, nodeId, recordDrop, titles, wireColors,
  type CableEdge, type DiagramProps, type DropSources, type HardwareNode, type Kind, type WireKind,
} from '../diagram/editorGraph';
import '@xyflow/react/dist/style.css';
import '../diagram/editor.css';

const icons = { mains: PlugZap, psu: Zap, dedicated: Zap, group: Zap, controller: Cpu, distro: CircuitBoard, run: Sparkles, receiver: Network };
const addKinds = ['psu', 'distro', 'controller', 'run'] as const;
type AddKind = typeof addKinds[number];
const fitOptions = { padding: 0.16, maxZoom: 1.1 };

function AddButton({ kind, disabled, add, canvas }: {
  kind: AddKind;
  disabled: boolean;
  add: (kind: AddKind, point?: XYPosition) => void;
  canvas: React.RefObject<HTMLDivElement>;
}) {
  const Icon = icons[kind];
  const start = useRef<{ id: number; x: number; y: number }>();
  const moved = useRef(false);
  const [ghost, setGhost] = useState<(XYPosition & { valid: boolean })>();
  const overCanvas = (x: number, y: number) => {
    const rect = canvas.current?.getBoundingClientRect();
    return !!rect && x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
  };
  function cancel() {
    start.current = undefined;
    setGhost(undefined);
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    const origin = start.current;
    if (!origin || origin.id !== event.pointerId) return;
    const { clientX: x, clientY: y } = event;
    if (!moved.current && Math.hypot(x - origin.x, y - origin.y) < 6) return;
    moved.current = true;
    setGhost({ x, y, valid: overCanvas(x, y) });
  }
  return <>
    <button disabled={disabled} className="touch-none select-none cursor-grab active:cursor-grabbing"
      onDragStart={e => e.preventDefault()}
      title={disabled ? 'Add a product in the library first' : `Click to add ${titles[kind]} or drag onto the canvas`}
      aria-label={`Add ${titles[kind]}`}
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return;
        moved.current = false;
        start.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={move}
      onPointerUp={event => {
        if (start.current?.id !== event.pointerId) return;
        move(event);
        cancel();
        if (moved.current && overCanvas(event.clientX, event.clientY)) add(kind, { x: event.clientX, y: event.clientY });
      }}
      onPointerCancel={cancel} onLostPointerCapture={cancel}
      onKeyDown={event => { if (event.key === 'Escape' && start.current) { moved.current = true; cancel(); } }}
      onClick={event => {
        // Captured pointer releases also dispatch a click. Keyboard activation has detail zero.
        if (!moved.current || event.detail === 0) add(kind);
      }}>
      <Icon size={15}/>{kind === 'distro' ? 'Distro' : kind === 'psu' ? 'PSU' : titles[kind]}<Plus size={12}/>
    </button>
    {ghost && <div aria-hidden className={`pointer-events-none fixed z-50 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-xl border border-dashed px-4 py-3 text-sm font-semibold shadow-lg ${ghost.valid ? 'border-sky-400 bg-sky-950/90 text-sky-100' : 'border-slate-400 bg-slate-800/80 text-slate-200'}`}
      style={{ left: ghost.x, top: ghost.y }}>
      <Icon size={18}/>{titles[kind]}{ghost.valid && <Plus size={15}/>}
    </div>}
  </>;
}

function Socket({ type, side, id, left, fixed, index, unused, label }: {
  type: 'source' | 'target'; side: Position; id: string; left?: string; fixed?: boolean; index?: number; unused?: boolean; label?: string;
}) {
  const role = id.startsWith('injection:') ? 'power' : id.split(':')[0] as WireKind;
  return <Handle id={id} type={type} position={side} isConnectable={!fixed}
    className={`${index ? 'numbered' : ''} ${unused ? 'unused' : ''}`}
    title={`${role.toUpperCase()} ${type === 'source' ? 'OUT' : 'IN'} ${index ?? ''}${unused ? ' (free)' : ''}`}
    style={{ left, color: wireColors[role], background: wireColors[role] }}>
    {index && <span className="socket-index">{index}</span>}
    {label && <span className="socket-label">{label}</span>}
  </Handle>;
}

function Card({ id, data, selected }: NodeProps<HardwareNode>) {
  const { kind, label, caption, stats, error } = data;
  const refresh = useUpdateNodeInternals();
  useEffect(() => refresh(id), [refresh, id, data.verticalAc, data.outputCount, data.inputCount, data.isSender]);
  const Icon = icons[kind];
  const supply = kind === 'psu' || kind === 'dedicated' || kind === 'group';
  const role = data.isSender ? 'rj45' : kind === 'receiver' ? 'data' : kind === 'mains' ? 'ac' : kind === 'controller' ? 'data' : 'power';
  const outputs = data.outputCount ?? 0;
  const inputs = Math.max(1, data.inputCount ?? 0);
  const horizontal = kind === 'mains' && !data.verticalAc;
  return <div style={{ width: cardWidth(data), paddingBottom: outputs && !horizontal ? 30 : 12 }} className={`hardware-card hardware-${kind} ${selected ? 'is-selected' : ''}`}>
    <header className="flex items-center gap-2">
      <Icon size={16} strokeWidth={2.25} />
      <span className="mr-auto text-[10px] font-bold uppercase tracking-[.14em]">{titles[kind]}</span>
      {error && <AlertTriangle size={15} className="text-red-500" aria-label="Check validation" />}
      <GripVertical size={16} className="opacity-50" />
    </header>
    <h3 title={label} className="mt-1.5 truncate text-base font-semibold tracking-tight">{label || 'Untitled'}</h3>
    {caption && <p title={caption} className="text-xs text-slate-500 dark:text-slate-400">{caption}</p>}
    {stats && <div className="mt-2.5 border-t border-slate-200 pt-2 font-mono text-[11px] font-medium dark:border-slate-700">{stats}</div>}
    {Array.from({ length: kind === 'run' ? 0 : outputs }, (_, i) => {
      const used = data.usedOutputs?.includes(i + 1);
      return <Socket key={i} id={`${role}:${i + 1}`} type="source" side={horizontal ? Position.Right : Position.Bottom}
        index={horizontal || !data.showPorts ? undefined : i + 1} unused={!used}
        left={horizontal ? undefined : `${(i + 0.5) * 92 / outputs + 4}%`}
        fixed={kind === 'dedicated' || (kind !== 'group' && role !== 'data' && used)} />;
    })}
    {supply && <Socket id="ac" side={data.verticalAc ? Position.Top : Position.Left} type="target" />}
    {(kind === 'distro' || kind === 'controller') && <Socket id="power" side={Position.Top} type="target" />}
    {kind === 'receiver' && <Socket id="rj45" side={Position.Top} type="target" label="RJ45 IN" />}
    {kind === 'run' && <>
      {Array.from({ length: inputs }, (_, i) =>
        <Socket key={i} id={i ? `injection:${i}` : 'power'} side={Position.Top} type="target" fixed={i > 0} unused={data.powerDisconnected}
          label={i ? undefined : 'PWR IN'}
          left={`clamp(32px, ${(i + 0.5) * 94 / (inputs + 1) + 3}%, calc(100% - 32px))`} />)}
      <Socket id="data" side={Position.Top} type="target" label="DATA IN"
        left={`clamp(32px, ${97 - 47 / (inputs + 1)}%, calc(100% - 32px))`} />
      <Socket id="power:1" side={Position.Bottom} type="source" left="26.5%" label="PWR OUT" />
      <Socket id="data:1" side={Position.Bottom} type="source" left="73.5%" label="DATA OUT" />
    </>}
  </div>;
}

const nodeTypes = { hardware: Card };
const edgeTypes = { cable: CablePath };

function Editor(props: DiagramProps) {
  const { project, libraries } = props;
  const store = useAppStore.getState();
  const theme = useAppStore(state => state.theme);
  const flow = useReactFlow<HardwareNode, CableEdge>();
  // Keep grid snapping finer than a small pointer movement when zoomed in.
  const gridStep = useStore(state => state.transform[2] > 2 ? 1 : state.transform[2] > 1 ? 2 : 10);
  const snapGrid = useMemo<[number, number]>(() => [gridStep, gridStep], [gridStep]);
  const [preview, setPreview] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [selected, select] = useState<string>();
  const [cableId, setCableId] = useState<string>();
  const [drag, setDrag] = useState<Record<string, XYPosition>>({});
  const [sizes, setSizes] = useState<Record<string, Dimensions>>({});
  const canvas = useRef<HTMLDivElement>(null);
  const draggingNode = useRef(false);
  const [frontId, setFrontId] = useState<string>();
  const pendingDrop = useRef<string>();
  const dropSources = useRef<DropSources>({});
  const graph = useMemo(() => editorGraph(props), [props]);
  const active = graph.nodes.find(n => n.id === selected);
  const cable = graph.edges.find(e => e.id === cableId);
  const source = graph.nodes.find(n => n.id === cable?.source);
  const target = graph.nodes.find(n => n.id === cable?.target);
  const edges = graph.edges.map(edge => {
    if (edge.id === cableId) return { ...edge, selected: true, style: { ...edge.style, strokeWidth: 4.5 } };
    if (!active || (edge.target !== active.id && edge.source !== active.id)) return edge;
    return { ...edge, style: { ...edge.style, strokeWidth: 4 } };
  });
  const nodes = graph.nodes.map(n => ({
    ...n, measured: sizes[n.id], position: drag[n.id] ?? n.position, selected: selected === n.id,
    zIndex: n.id === frontId ? 1 : 0,
    ariaLabel: `${titles[n.data.kind]}: ${n.data.label}`,
  }));

  function inspect(id?: string) {
    setCableId(undefined);
    select(id);
    if (id !== frontId) setFrontId(undefined);
    const node = graph.nodes.find(n => n.id === id);
    if (node?.data.kind === 'run') store.setSelectedRunId(node.data.key);
  }

  // Fit after the panel or canvas changes size, never while typing or dragging.
  useEffect(() => {
    if (!canvas.current || preview) return;
    let frame: number;
    const observer = new ResizeObserver(() => {
      if (pendingDrop.current) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (pendingDrop.current) return;
        if (!draggingNode.current) void flow.fitView({ ...fitOptions, duration: 200 });
      });
    });
    observer.observe(canvas.current);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [flow, preview, graph.nodes.length]);

  // Once a dropped card has rendered, pan/zoom the viewport just enough to keep it fully visible.
  useEffect(() => {
    const id = pendingDrop.current;
    if (!id || !canvas.current || !sizes[id]) return;
    const frame = requestAnimationFrame(() => {
      const pane = canvas.current;
      const node = flow.getNode(id);
      if (!pane || !node || pendingDrop.current !== id) return;
      pendingDrop.current = undefined;
      const { width, height } = sizes[id];
      const view = flow.getViewport();
      const zoom = Math.min(view.zoom, Math.max(0.05, Math.min((pane.clientWidth - 32) / width, (pane.clientHeight - 32) / height)));
      const axis = (start: number, size: number, offset: number, available: number) => {
        const center = offset + (start + size / 2) * view.zoom;
        const half = size * zoom / 2;
        return Math.max(16 + half, Math.min(available - 16 - half, center)) - (start + size / 2) * zoom;
      };
      const x = axis(node.position.x, width, view.x, pane.clientWidth);
      const y = axis(node.position.y, height, view.y, pane.clientHeight);
      if (zoom !== view.zoom || Math.abs(x - view.x) > 0.5 || Math.abs(y - view.y) > 0.5) void flow.setViewport({ x, y, zoom });
    });
    return () => cancelAnimationFrame(frame);
  }, [flow, sizes, frontId]);

  function add(kind: AddKind, point?: XYPosition) {
    setCableId(undefined);
    const id = project.id;
    const key = kind === 'run' ? store.addRun(id, {
      name: `Run ${project.runs.length + 1}`,
      ...(point ? droppedRunSettings(project, libraries, dropSources.current) : {}),
    })
      : kind === 'psu' ? store.addProjectPsu(id)
      : kind === 'distro' ? store.addProjectDistro(id)
      : store.addProjectController(id, {
        label: `Controller ${project.controllers.length + 1}`,
        protocol: libraries.controllers[0]?.protocolsSupported[0] ?? 'Art-Net',
      });
    const addedId = nodeId(kind, key);
    if (point) dropSources.current = recordDrop(dropSources.current, kind, key);
    if (!point) {
      select(addedId);
      return;
    }
    // Keep the viewport and existing hardware fixed while placing the new card.
    const center = flow.screenToFlowPosition(point, { snapToGrid: false });
    const x = Math.round((center.x - 122) / gridStep) * gridStep;
    const y = Math.round((center.y - (kind === 'run' ? 62 : 71)) / gridStep) * gridStep;
    pendingDrop.current = addedId;
    setFrontId(addedId);
    savePositions({ [addedId]: { x, y } });
    if (active) select(addedId);
  }
  const available: Partial<Record<Kind, number>> = {
    run: libraries.leds.length, psu: libraries.powerSupplies.length, distro: libraries.distros.length, controller: libraries.controllers.length,
  };
  function savePositions(updates: Record<string, XYPosition>) {
    const diagramPositions = { ...Object.fromEntries(nodes.map(n => [n.id, n.position])), ...updates };
    store.updateProject(project.id, { diagramPositions });
    setDrag({});
  }
  return <div className={`wiring-editor flex flex-col bg-slate-50 dark:bg-slate-950 ${expanded ? 'fixed inset-0 z-40' : 'h-[78dvh] min-h-[520px] lg:h-full lg:min-h-0'}`}>
    <div className="wiring-toolbar relative flex flex-wrap items-center gap-1 border-b border-slate-200 bg-white p-2 dark:border-slate-700 dark:bg-slate-900">
      <button className="mode" onClick={() => setPreview(!preview)}>
        {preview ? <Workflow size={15}/> : <FileDown size={15}/>}
        {preview ? 'Back to editor' : 'Schematic & SVG'}
      </button>
      {!preview && <>
        <span className="mx-1 hidden h-5 border-l border-slate-300 md:block dark:border-slate-700" />
        {addKinds.map(kind => <AddButton key={kind} kind={kind} disabled={!available[kind]} canvas={canvas} add={add} />)}
        <label className="flex cursor-pointer select-none items-center gap-2 whitespace-nowrap rounded-lg px-2 py-2 text-xs font-medium text-slate-600 dark:text-slate-300" title="When dragging a new LED run onto the canvas, use the most recently dropped PSU or controller, or chain power and data from the previous dropped run when possible; the first run uses automatic assignment">
          <input type="checkbox" role="switch" className="peer sr-only" checked={project.autoConnectDroppedRuns === true}
            onChange={event => store.updateProject(project.id, { autoConnectDroppedRuns: event.target.checked })} />
          <span aria-hidden="true" className="relative h-4 w-7 rounded-full bg-slate-400 transition-colors after:absolute after:left-0.5 after:top-0.5 after:size-3 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-sky-600 peer-checked:after:translate-x-3 peer-focus-visible:ring-2 peer-focus-visible:ring-sky-400" />
          Auto-connect on drop
        </label>
        <button type="button" aria-pressed={selected==='auto-supply'} onClick={()=>inspect(selected==='auto-supply'?undefined:'auto-supply')}><Zap size={15}/>Auto supply</button>
        <DiagramDetails project={project} />
        <button title="Reset saved positions and fit diagram" onClick={() => {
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
        <div ref={canvas} className="wiring-canvas relative min-h-0 min-w-0 flex-1" onDoubleClick={e => {
            const target = e.target as HTMLElement;
            if (target.classList?.contains('react-flow__pane')) void flow.zoomIn({ duration: 200 });
          }}>
          {cable && source && target && <CableInspector key={`${cable.id}:${props.unitSystem}`} project={project} unitSystem={props.unitSystem} edge={cable} source={source.data} target={target.data} close={() => setCableId(undefined)} />}
          <ReactFlow<HardwareNode, CableEdge> edgeTypes={edgeTypes}
            nodes={nodes} edges={edges} nodeTypes={nodeTypes} colorMode={theme}
            fitView fitViewOptions={fitOptions} minZoom={0.05} maxZoom={2.5} snapToGrid snapGrid={snapGrid} nodeDragThreshold={0} autoPanOnNodeDrag autoPanSpeed={8}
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
            onNodeDragStart={(_, node) => { draggingNode.current = true; setFrontId(node.id); }}
            onNodeDragStop={() => { draggingNode.current = false; }}
            onNodeDoubleClick={(_, node) => inspect(node.id)} zoomOnDoubleClick={false}
            onEdgeClick={(_, edge) => { select(undefined); setCableId(edge.id); }}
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
        {selected==='auto-supply' && <AutoSupplyInspector {...props} close={()=>inspect()} />}
        {active && <HardwareInspector key={active.id} {...props} item={active.data} close={() => inspect()} />}
      </div>
      <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-200 bg-white px-4 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
        <span className="flex items-center gap-1.5"><Cable size={14}/>Click or drag to add · Click cables to edit or delete</span>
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
