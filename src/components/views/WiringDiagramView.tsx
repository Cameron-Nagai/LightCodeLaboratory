import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import {
  Background, ConnectionMode, Controls, EdgeLabelRenderer, Handle, Position, ReactFlow, ReactFlowProvider, SelectionMode, useReactFlow, useStore, useStoreApi, useUpdateNodeInternals, ViewportPortal,
  type Connection, type Dimensions, type NodeProps, type OnConnectEnd, type OnConnectStartParams, type OnNodeDrag, type Rect, type Viewport, type XYPosition,
} from '@xyflow/react';
import {
  AlertTriangle, ArrowDownToLine, ArrowRight, Cable, ChevronDown, CircuitBoard, Cpu, Expand, GripVertical,
  Copy, LayoutGrid, Minimize2, Monitor, Network, PlugZap, Plus, RefreshCw, Server, Settings2, Sparkles, SquareMousePointer, Trash2, Workflow, Zap,
} from 'lucide-react';
import { useAppStore, useWorkspaceStore } from '../../store/useAppStore';
import { usePixelClock } from '../controllers/PixelClockDialog';
import type { SenderPatch } from '../controllers/senderChoices';
import { usePhoneLayout } from '../layout/usePhoneLayout';
import { SwitchDialog } from '../common/SwitchDialog';
import { hint, ToolbarHint } from '../common/ToolbarHint';
import { CableBadgeLayerContext, CableInspector, CablePath } from '../diagram/Cable';
import { HardwareInspector } from '../diagram/HardwareInspector';
import { PhoneCablePicker } from '../diagram/PhoneCablePicker';
import { useEditorPinch } from '../diagram/useEditorPinch';
import { BulkModuleEdit } from '../diagram/BulkModuleEdit';
import { lightingPorts, signalNames } from '../../engine/lighting';
import { SPLIT_DATA_WARNING } from '../../engine/dataPlan';
import { AutoSettingsInspector } from '../diagram/AutoSupplyInspector';
import { RecalculateAutoPower } from '../diagram/RecalculateAutoPower';
import { DiagramDownloads } from '../diagram/DiagramDownloads';
import { DiagramDetails } from '../diagram/DiagramDetails';
import { occupiedPages, pageAt, PageGuides, PageGuideSettings, usePageGuides } from '../diagram/PageGuides';
import { prepareDiagramPrint } from '../../export/diagramPages';
import { designDraft, exportNotice } from '../../export/notice';
import { DraftWarning } from '../DraftWarning';
import { flushSync } from 'react-dom';
import { SchematicPreview } from '../diagram/SchematicPreview';
import { focusPhoneAddition, placeDrop, revealDrop } from '../diagram/dropPlacement';
import {
  canDisconnectCable, cardWidth, connectionAction, disconnectCable, editorGraph, injectionColor, pixelClockCheck, receiverCableWarning, receiverSocketSlots, nodeId, recordDrop, titles, wireColors,
  type ApproveNormalMode, type CableEdge, type DiagramProps, type DropSources, type HardwareNode, type Kind, type WireKind,
} from '../diagram/editorGraph';
import { commonGroundColor, RUN_GROUND_INPUT } from '../diagram/dcReturns';
import { cableGrabAtSocket, canReconnectCable, connectionForCableSocketGrab, hardwareCablePatch, reconnectCable, validateCableReconnect, type CableSocketGrab } from '../diagram/reconnectCable';
import { DEFAULT_ROUTING, routeCables, RoutingSceneContext, type CableEndpoints, type DiagramRouting, type RoutingScene } from '../diagram/wireRouting';
import { arrangeDiagram, type DiagramLayout } from '../diagram/arrangeDiagram';
import { beginCopyDrag, duplicateDiagramSelection, settleCopyDrag, type CopyDragState } from '../diagram/duplicateHardware';
import { trackToolbarDrag } from '../diagram/toolbarDrag';
import { addDiagramHardware } from '../diagram/addHardware';
import { hardwareRemoval, isRemovableHardware } from '../diagram/deleteHardware';
import type { DiagramDropCorrections } from '../../store/workspaceHistory';
import '@xyflow/react/dist/style.css';
import '../diagram/editor.css';

const icons = { mains: PlugZap, psu: Zap, dedicated: Zap, group: Zap, controller: Cpu, distro: CircuitBoard, run: Sparkles, receiver: Network, stepDown: ArrowDownToLine,
  showPc: Monitor, networkSwitch: Server, gateway: Network, decoder: CircuitBoard, pwmLed: Sparkles };
const hardwareGroups = [
  { label: 'Power', kinds: ['mains', 'psu', 'stepDown', 'distro'] },
  { label: 'Control & network', kinds: ['controller', 'showPc', 'networkSwitch', 'gateway'] },
  { label: 'Lighting', kinds: ['run', 'decoder', 'pwmLed'] },
] as const;
type AddKind = typeof hardwareGroups[number]['kinds'][number];
const hardwareHelp: Record<AddKind, string> = {
  mains: 'Add an AC circuit and set its voltage and breaker rating.',
  psu: 'Convert AC mains to DC power for your installation.',
  stepDown: 'Reduce DC voltage between a power supply and lower-voltage equipment.',
  distro: 'Add a fused distribution board or a positive or negative DC bus bar.',
  controller: 'Connect an Ethernet-capable controller to a Show PC or switch and send pixel data to strips or receivers.',
  showPc: 'Connect an AC-powered show computer to controllers and switches over Ethernet.',
  networkSwitch: 'Connect Ethernet devices using configurable Eth ports.',
  gateway: 'Connect an Art-Net network to DMX devices.',
  run: 'Add an addressable LED strip with pixel data and power connections.',
  decoder: 'Convert DMX or Art-Net control into PWM outputs for non-addressable LEDs.',
  pwmLed: 'Add a PWM LED or strip. Connect it to a decoder or chain it from another PWM strip.',
};
const fitOptions = { padding: 0.16, maxZoom: 1.1 };
const layoutNames: Record<DiagramLayout, string> = { classic: 'Classic', circuit: 'Circuit banks', controller: 'Controller stacks' };
const fallbackCardHeight = (kind: Kind) => kind === 'run' ? 124 : 142;
const estimatedDropSize = (kind: Kind): Dimensions => ({ width: 244, height: fallbackCardHeight(kind) });

// Collects measured edge endpoints after layout, then spaces overlapping cables in one batch.
// Layout effects update one registry in place. React batches their revision bumps,
// so we snapshot the requests once per batch instead of copying a Map per edge.
function CableRoutingProvider({ scene, children }: { scene: RoutingScene; children: React.ReactNode }) {
  const requests = useRef(new Map<string, CableEndpoints>());
  const [revision, setRevision] = useState(0);
  const [badgeLayer, setBadgeLayer] = useState<SVGSVGElement | null>(null);
  const register = useCallback((request: CableEndpoints) => {
    requests.current.set(request.edgeId, request);
    setRevision(value => value + 1);
    return () => {
      if (requests.current.get(request.edgeId) !== request) return;
      requests.current.delete(request.edgeId);
      setRevision(value => value + 1);
    };
  }, []);
  // Apply obstacle changes in the same layout-effect batch as moved endpoints.
  // A drag should not unregister and re-register every stationary cable.
  const [obstacles, setObstacles] = useState(scene.obstacles);
  useLayoutEffect(() => {
    if (scene.mode === 'classic') return;
    setObstacles(previous => previous.length === scene.obstacles.length && previous.every((rect, i) => {
      const next = scene.obstacles[i];
      return rect.id === next.id && rect.x === next.x && rect.y === next.y && rect.width === next.width && rect.height === next.height;
    }) ? previous : scene.obstacles);
  }, [scene.mode, scene.obstacles]);
  const routes = useMemo(
    () => scene.mode === 'classic' ? undefined : routeCables(Array.from(requests.current.values(), request => ({ ...request, obstacles })), scene.mode),
    [revision, scene.mode, obstacles],
  );
  const value = useMemo<RoutingScene>(() => ({ mode: scene.mode, obstacles, routes, register }), [scene.mode, obstacles, routes, register]);
  return <RoutingSceneContext.Provider value={scene.mode === 'classic' ? scene : value}>
    <CableBadgeLayerContext.Provider value={badgeLayer}>
      {children}
      <EdgeLabelRenderer>
        <svg ref={setBadgeLayer} className="cable-badge-layer" width="100%" height="100%" />
      </EdgeLabelRenderer>
    </CableBadgeLayerContext.Provider>
  </RoutingSceneContext.Provider>;
}

function AddButton({ kind, disabled, add, canvas }: {
  kind: AddKind;
  disabled: boolean;
  add: (kind: AddKind, point?: XYPosition) => void;
  canvas: React.RefObject<HTMLDivElement>;
}) {
  const Icon = icons[kind];
  const start = useRef<{ id: number; x: number; y: number }>();
  const moved = useRef(false);
  const stopTracking = useRef<() => void>();
  const latestAdd = useRef(add);
  latestAdd.current = add;
  const [ghost, setGhost] = useState<(XYPosition & { valid: boolean })>();
  const overCanvas = (x: number, y: number) => {
    const rect = canvas.current?.getBoundingClientRect();
    return !!rect && x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
  };
  function cancel() {
    stopTracking.current?.();
    stopTracking.current = undefined;
    start.current = undefined;
    setGhost(undefined);
  }
  function move({ x, y }: XYPosition) {
    const origin = start.current;
    if (!origin) return;
    if (!moved.current && Math.hypot(x - origin.x, y - origin.y) < 6) return;
    moved.current = true;
    setGhost({ x, y, valid: overCanvas(x, y) });
  }
  function drop(point: XYPosition) {
    if (!start.current) return;
    move(point);
    const shouldAdd = moved.current && overCanvas(point.x, point.y);
    cancel();
    if (shouldAdd) latestAdd.current(kind, point);
  }
  useEffect(() => () => stopTracking.current?.(), []);
  return <>
    <button disabled={disabled} className="touch-none select-none cursor-grab active:cursor-grabbing"
      onDragStart={e => e.preventDefault()}
      data-kind={kind}
      {...hint(titles[kind], disabled ? 'Add a product in the library first.' : `${hardwareHelp[kind]} Select to add or drag onto the canvas.`)}
      aria-label={`Add ${titles[kind]}`}
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return;
        cancel();
        moved.current = false;
        const pointerId = event.pointerId;
        start.current = { id: pointerId, x: event.clientX, y: event.clientY };
        stopTracking.current = trackToolbarDrag(window, pointerId, { move, drop, cancel });
        try {
          event.currentTarget.setPointerCapture(pointerId);
        } catch {
        }
      }}
      onKeyDown={event => { if (event.key === 'Escape' && start.current) { moved.current = true; cancel(); } }}
      onClick={event => {
        // Captured pointer releases also dispatch a click. Keyboard activation has detail zero.
        if (!moved.current || event.detail === 0) latestAdd.current(kind);
      }}>
      <Icon size={15}/>{kind === 'distro' ? 'Distro' : kind === 'psu' ? 'PSU' : titles[kind]}
    </button>
    {ghost && <div aria-hidden className={`hardware-drag-preview pointer-events-none fixed z-50 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-xl border border-dashed px-4 py-3 text-sm font-semibold shadow-lg ${ghost.valid ? 'border-sky-400 bg-sky-950/90 text-sky-100' : 'border-slate-400 bg-slate-800/80 text-slate-200'}`}
      style={{ left: ghost.x, top: ghost.y }}>
      <Icon size={18}/>{titles[kind]}{ghost.valid && <Plus size={15}/>}
    </div>}
  </>;
}

function Socket({ type, side, id, left, fixed, index, unused, label, title }: {
  type: 'source' | 'target'; side: Position; id: string; left?: string; fixed?: boolean; index?: number; unused?: boolean; label?: string; title?: string;
}) {
  const injection = id.startsWith('injection:');
  const role = id === 'gnd' || id === RUN_GROUND_INPUT || id.startsWith('gnd:') || id === 'dc-in-negative' ? 'negative' : injection ? 'power' : id.split(':')[0] as WireKind;
  const color = injection ? injectionColor : wireColors[role];
  const nodesConnectable = useStore(state => state.nodesConnectable);
  return <Handle id={id} type={type} position={side} isConnectable={nodesConnectable && !fixed}
    isConnectableStart={nodesConnectable} isConnectableEnd={nodesConnectable}
    className={`${index ? 'numbered' : ''} ${unused ? 'unused' : ''}`}
    title={title ?? `${role === 'negative' ? 'GND' : role.toUpperCase()} ${type === 'source' ? 'OUT' : 'IN'} ${index ?? ''}${unused ? ' (free)' : ''}`}
    style={{ left, color, background: color }}>
    {index && <span className="socket-index">{index}</span>}
    {label && <span className="socket-label">{label}</span>}
  </Handle>;
}

function LightingSockets({ data }: { data: HardwareNode['data'] }) {
  const module = data.lighting;
  if (!module) return null;
  return <>{(['In', 'Out'] as const).map(side => {
    const sockets = lightingPorts(module, side);
    const input = side === 'In';
    const power = input && module.kind !== 'pwmLed';
    const powerPins = power && module.kind === 'decoder' ? 2 : Number(power);
    const count = sockets.length + powerPins;
    const left = (index: number) => `${(index + 0.5) * 100 / count}%`;
    return <div key={side}>
      {power && module.kind === 'decoder' && <Socket id="power" side={Position.Top} type="target" label={`${module.voltage}V DC`} left={left(0)} />}
      {power && module.kind === 'decoder' && <Socket id="gnd" side={Position.Top} type="target" label="IN −" left={left(1)} title="DC input return to a negative bus bar" />}
      {power && data.mainsKey && <Socket id="ac" side={Position.Top} type="target" label="AC IN" left={left(0)} />}
      {sockets.map(({ signal, port }, index) => {
        const handle = input ? `${signal}:in:${port}` : `${signal}:${port}`;
        const name = signal === 'dmx' ? `DMX ${side.toUpperCase()}` : signal === 'artnet' ? 'Eth' : signalNames[signal];
        return <Socket key={handle} id={handle} left={left(index + powerPins)}
          side={input ? Position.Top : Position.Bottom} type={input ? 'target' : 'source'}
          label={module.kind === 'pwmLed' ? `PWM ${side.toUpperCase()}` : `${name} ${port}`} title={`${signal === 'artnet' && (module.kind === 'showPc' || module.kind === 'networkSwitch') ? 'Ethernet' : signalNames[signal]} ${side} ${port}`} />;
      })}
    </div>;
  })}</>;
}

function Card({ id, data, selected }: NodeProps<HardwareNode>) {
  const { kind, label, caption, stats, error } = data;
  const refresh = useUpdateNodeInternals();
  useEffect(() => { if (data.lighting) refresh(id); }, [refresh, id, data.lighting]);
  useEffect(() => refresh(id), [refresh, id, data.barPolarity, data.ethernetEnabled, data.verticalAc, data.outputCount, data.injectionTaps, data.newInjection, data.primaryInjection, data.isSender, data.signalGroundEnabled, data.receiverPowerCount, data.receiverStepDown, data.controllerPowerCount, data.pixelGroundPortCount, data.controllerLocalPorts, data.controllerChainSockets, data.dcGroundNode]);
  const Icon = icons[kind];
  const supply = kind === 'psu' || kind === 'dedicated' || kind === 'group';
  const role = data.barPolarity === 'negative' ? 'gnd' : data.isSender ? 'rj45' : kind === 'receiver' ? 'data' : kind === 'mains' ? 'ac' : kind === 'controller' ? 'data' : 'power';
  const outputs = data.outputCount ?? 0;
  const distroPins = kind === 'distro' && !data.barPolarity ? data.injectionOutputLimit ?? 0 : 0;
  const horizontal = kind === 'mains' && !data.verticalAc;
  const powerCount = data.receiverPowerCount ?? data.controllerPowerCount ?? 0;
  const groundCount = data.pixelGroundPortCount ?? 0;
  const pixelSockets = kind === 'receiver' || (kind === 'controller' && (powerCount > 0 || groundCount > 0 || data.controllerLocalPorts !== undefined));
  const bottomSockets = outputs + powerCount + groundCount + (data.chainOut ? 1 : 0);
  const addInjectionDragBlocked = !data.newInjection || data.newInjection.spareOutput === false;
  const addInjectionHint = !data.newInjection
    ? 'Drag unavailable'
    : data.newInjection.spareOutput === false
      ? data.newInjection.firstFeed ? 'No compatible spare output' : 'No spare output'
      : undefined;
  const addInjectionSocketTitle = !data.newInjection
    ? 'No automatic drag target is currently available. Use the button to add a manual injection distance in strip settings.'
    : data.newInjection.firstFeed
      ? `Drop a compatible spare PSU/distro output here to power the strip end at ${data.newInjection.distance}${data.newInjection.spareOutput === false ? ' — no compatible spare output' : ''}`
      : `Drop a spare output from this strip's feeding PSU/distro here to add injection at ${data.newInjection.distance}${data.newInjection.spareOutput === false ? ' — no spare output' : ''}`;
  const lightingOutputs = data.lighting && lightingPorts(data.lighting, 'Out').length;
  return <div style={{ width: cardWidth(data), paddingBottom: lightingOutputs || (bottomSockets && !horizontal) ? 30 : 12 }} className={`hardware-card hardware-${kind} ${selected ? 'is-selected' : ''}`}>
    {data.lighting && <LightingSockets data={data} />}
    <header className="flex items-center gap-2">
      <Icon size={16} strokeWidth={2.25} />
      <span className="mr-auto text-[10px] font-bold uppercase tracking-[.14em]">{titles[kind]}</span>
      {error && <AlertTriangle size={15} className="text-red-500" aria-label="Check validation" />}
      <GripVertical size={16} className="opacity-50" />
    </header>
    <h3 title={label} className="mt-1.5 truncate text-base font-semibold tracking-tight">{label || 'Untitled'}</h3>
    {caption && <p title={caption} className="text-xs text-slate-500 dark:text-slate-400">{caption}</p>}
    {stats && <div className="mt-2.5 border-t border-slate-200 pt-2 font-mono text-[11px] font-medium dark:border-slate-700">{stats}</div>}
    {Array.from({ length: kind === 'run' || kind === 'stepDown' || pixelSockets ? 0 : outputs }, (_, i) => {
      const used = data.usedOutputs?.includes(i + 1);
      // Hybrid chain senders socket their direct local outputs first (plain data), then
      // the RJ45 chain ports — matching the logical address space the data plan uses.
      const socketRole = data.chainSender && (data.localOutputCount ?? 0) > 0 && i < (data.localOutputCount ?? 0) ? 'data' : role;
      return <Socket key={i} id={`${socketRole}:${i + 1}`} type="source" side={horizontal ? Position.Right : Position.Bottom}
        label={data.barPolarity ? `${role === 'gnd' ? '-' : '+'}${i + 1}` : undefined}
        title={role === 'gnd' ? `Negative ${i + 1} - connect a pixel output GND or a load return from the same source` : undefined}
        index={horizontal || !data.showPorts || data.barPolarity ? undefined : i + 1} unused={!used}
        left={horizontal ? undefined : distroPins ? `${(i + 0.28) * 90 / outputs + 7}%` : `${(i + 0.5) * 92 / outputs + 4}%`}
        fixed={kind === 'dedicated'} />;
    })}
    {Array.from({ length: distroPins }, (_, i) => (
      <Socket key={`gnd:${i + 1}`} id={`gnd:${i + 1}`} type="source" side={Position.Bottom}
        title={`Output ${i + 1} negative - connect a pixel GND without routing power`}
        label={data.showPorts ? `-${i + 1}` : undefined} left={`${(i + 0.72) * 90 / outputs + 7}%`}
        unused={!data.usedPixelGroundOutputs?.includes(i + 1)} />
    ))}
    {pixelSockets && (() => {
      // F16v4 boards keep the first 16 onboard data ports paired with the fused PWR
      // rows, then render any active expansion locals by their sparse firmware port
      // numbers and the active SmartReceiver jacks with their physical short labels.
      const f16 = data.controllerLocalPorts !== undefined;
      const localDataCount = data.isSender ? data.localOutputCount ?? 0 : outputs;
      const slots = receiverSocketSlots(f16 ? 16 : localDataCount, powerCount, groundCount);
      for (const port of data.controllerLocalPorts ?? []) {
        if (port > 16) slots.push({ role: 'data', n: port });
      }
      const chainSockets = data.chainOut ? [{ pin: 1, label: 'CHAIN' }] : data.controllerChainSockets
        ?? Array.from({ length: data.chainSender ? (data.outputCount ?? 0) - (data.localOutputCount ?? 0) : 0 }, (_, index) => ({
          pin: (data.localOutputCount ?? 0) + index + 1,
          label: `RJ45 ${index + 1}`,
        }));
      const total = slots.length + chainSockets.length || 1;
      return <>
        {slots.map((slot, index) => {
          const used = slot.role === 'data' ? data.usedOutputs?.includes(slot.n)
            : slot.role === 'gnd' ? data.usedPixelGroundOutputs?.includes(slot.n)
            : data.usedPowerOutputs?.includes(slot.n);
          const label = slot.role === 'data' ? 'DATA' : slot.role === 'gnd' ? 'GND' : 'PWR';
          return <Socket key={`${slot.role}${slot.n}`} id={`${slot.role}:${slot.n}`} type="source" side={Position.Bottom}
            label={`${label} ${slot.n}`} unused={!used}
            title={slot.role === 'gnd' ? `GND ${slot.n} - connect to a distro negative, negative bus bar terminal or strip GND` : undefined}
            left={`${(index + 0.5) * 92 / total + 4}%`} />;
        })}
        {chainSockets.map((socket, index) => {
          const used = data.chainOut ? data.usedChainOut : data.usedOutputs?.includes(socket.pin);
          return <Socket key={`rj45${socket.pin}`} id={`rj45:${socket.pin}`} type="source" side={Position.Bottom}
            label={socket.label} unused={!used}
            left={`${(slots.length + index + 0.5) * 92 / total + 4}%`} />;
        })}
      </>;
    })()}
    {kind === 'stepDown' && <>
      <Socket id="power" side={Position.Top} type="target" label="IN +" left="70%" title={`${data.stepDownInput ?? '24 or 48'} V DC input (+)`} />
      <Socket id="dc-in-negative" side={Position.Top} type="target" label="IN −" left="30%" title="DC input return to the feeding PSU or its negative bus bar" />
      <Socket id="power:1" side={Position.Bottom} type="source" label={`${data.voltage} V +`} left="30%" title={`Drag to each ${data.voltage} V strip to add a parallel feed`} unused={!data.usedOutputs?.length} />
      <Socket id="gnd" side={Position.Bottom} type="source" label="OUT −" left="70%" title={`${data.voltage} V output return (−) / signal reference`} />
    </>}
    {data.ethernetEnabled && <Socket id="artnet:in:1" side={Position.Top} type="target" left="27%" label="Eth" title="Ethernet input from Show PC or network switch" />}
    {(supply || (kind === 'controller' && data.mainsKey)) && <Socket id="ac" side={data.verticalAc ? Position.Top : Position.Left} left={data.ethernetEnabled && data.verticalAc ? '70%' : undefined} type="target" label={kind === 'controller' ? 'AC IN' : undefined} />}
    {data.barPolarity && <Socket id={data.barPolarity === 'negative' ? 'gnd' : 'power'} side={Position.Top} type="target" label={data.barPolarity === 'negative' ? 'IN -' : 'PSU +'}
      title={data.barPolarity === 'negative' ? 'Return to PSU or distribution board negative' : undefined} />}
    {((kind === 'distro' && !data.barPolarity) || (kind === 'controller' && !data.mainsKey)) && <Socket id="power" side={Position.Top} type="target" left={data.ethernetEnabled ? '70%' : undefined} label={data.ethernetEnabled ? 'DC IN' : undefined} />}
    {kind === 'receiver' && <>
      {(data.receiverPowerCount ?? 0) > 0 && <Socket id="power" side={Position.Top} type="target" label={data.receiverStepDown ? 'IN +' : 'PWR IN'} left={data.receiverStepDown ? '18%' : '30%'} />}
      <Socket id="rj45" side={Position.Top} type="target" label="RJ45 IN" left={(data.receiverPowerCount ?? 0) > 0 ? '70%' : '50%'} />
      {(data.receiverPowerCount ?? 0) > 0 && <>
        <Socket id="gnd" side={Position.Bottom} type="source" left="3%" label="−" />
        <Socket id="gnd" side={Position.Top} type="target" left={data.receiverStepDown ? '42%' : '97%'} label={data.receiverStepDown ? 'IN −' : '−'} />
      </>}
    </>}
    {data.dcGroundNode && kind !== 'stepDown' ? <Socket id="gnd" side={Position.Bottom} type="source" left="3%" label="−"
      title="DC negative — connect to another power device's negative terminal" />
    : !data.barPolarity && (kind === 'psu' || kind === 'dedicated' || kind === 'group' || kind === 'distro' || kind === 'run' || kind === 'controller') && <>
      {(kind !== 'controller' || data.signalGroundEnabled) && <Socket id="gnd" side={Position.Bottom} type="source" left="3%" label="−" />}
      <Socket id={kind === 'run' ? RUN_GROUND_INPUT : 'gnd'} side={Position.Top} type="target" left="97%" label="−" title={kind === 'run' ? 'Strip GND — DC return / pixel signal reference' : undefined} />
    </>}
    {kind === 'run' && <>
      <Socket id="power" side={Position.Top} type="target" unused={data.powerDisconnected || !!data.primaryInjection} label="PWR IN" left="26.5%" />
      <Socket id="data" side={Position.Top} type="target" label="DATA IN" left="73.5%" />
      <div className="-mx-4 mt-2.5 border-y border-slate-200 dark:border-slate-700">
        {data.primaryInjection && <div className="relative flex min-h-7 items-center px-4 font-mono text-[10px] font-semibold text-violet-700 dark:text-violet-300">
          <Socket id="injection:primary" side={Position.Right} type="target"
            title={`Primary power input via injection at ${data.primaryInjection.distance} from strip start`} />
          <span>Power input via injection at {data.primaryInjection.distance}</span>
        </div>}
        {data.injectionTaps?.map(({ key, distance, connected, stats }) => <div key={key} className="relative flex min-h-7 items-center px-4 font-mono text-[10px] font-semibold text-violet-700 dark:text-violet-300">
          <Socket id={`injection:${key}`} side={Position.Right} type="target" unused={!connected}
            title={`Power injection at ${distance} from strip start${connected ? '' : ' (no cable)'}`} />
          <span>Injection at {distance}</span>
          {connected && stats && <span className="ml-auto pl-1 text-right">{stats}</span>}
          {!connected && <span className="ml-auto text-slate-500">No cable</span>}
        </div>)}
        <div className="relative flex min-h-7 items-center gap-2 px-4 font-mono text-[10px] font-semibold text-violet-700 dark:text-violet-300">
          <Socket id="injection:add" side={Position.Right} type="target" unused fixed={addInjectionDragBlocked} title={addInjectionSocketTitle} />
          <button type="button" aria-label="+ Add injection" title="Open manual injection settings for this strip"
            className="nodrag nopan inline-flex shrink-0 items-center gap-1 rounded px-1 py-0.5 text-violet-700 hover:bg-violet-100 dark:text-violet-300 dark:hover:bg-violet-950"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              data.onAddInjection?.();
            }}>
            <Plus size={11} />Add injection
          </button>
          {data.newInjection && <span className="min-w-0 truncate text-slate-500 dark:text-slate-400">
            {data.newInjection.firstFeed ? `Power input at ${data.newInjection.distance}` : `Suggested ${data.newInjection.distance}`}
          </span>}
          {addInjectionHint && <span className="injection-hint ml-auto shrink-0 text-slate-500">{addInjectionHint}</span>}
        </div>
      </div>
      <Socket id="power:1" side={Position.Bottom} type="source" left="26.5%" label="PWR OUT" />
      <Socket id="data:1" side={Position.Bottom} type="source" left="73.5%" label="DATA OUT" />
    </>}
  </div>;
}

const nodeTypes = { hardware: memo(Card, (a, b) => a.id === b.id && a.data === b.data && a.selected === b.selected) };
const edgeTypes = { cable: memo(CablePath) };
const fastEditKey = 'led-install-planner:fast-edit';
const routingOptions = [
  { value: 'orthogonal', label: 'Orthogonal', path: 'M5 4 V16 H47 V28' },
  { value: 'rounded', label: 'Rounded', path: 'M5 4 V9 Q5 16 12 16 H40 Q47 16 47 23 V28' },
  { value: 'classic', label: 'Classic', path: 'M5 4 C5 24 47 8 47 28' },
] as const;
const fastScene: RoutingScene = { mode: 'classic', obstacles: [], fastEdit: true };
const classicScene: RoutingScene = { mode: 'classic', obstacles: [] };

// React Flow reuses cached handles with measured cards. A mode switch or Undo
// can restore a cable and its socket together, before the next resize.
function portLayout(data?: HardwareNode['data']) {
  const module = data?.lighting;
  if (module && module.kind !== 'pwmLed') {
    return [module.artnetIn, module.artnetOut, 'dmxIn' in module && module.dmxIn,
      'dmxOut' in module && module.dmxOut, module.kind === 'decoder' && module.pwmOut].join(':');
  }
  return data && [data.outputCount, data.barPolarity, data.isSender, data.ethernetEnabled, data.controllerLocalPorts,
    data.controllerChainSockets?.map(socket => socket.pin), data.controllerPowerCount, data.receiverPowerCount, data.pixelGroundPortCount].join(':');
}

function copyTargets(copy: { start: XYPosition; sources: HardwareNode[] }, drop: XYPosition) {
  const dx = drop.x - copy.start.x;
  const dy = drop.y - copy.start.y;
  return copy.sources.map(node => ({
    node, position: { x: node.position.x + dx, y: node.position.y + dy },
  }));
}

function DiagramSettings({ children }: { children: ReactNode }) {
  return usePhoneLayout() ? <div className="phone-diagram-settings">{children}</div> : <>{children}</>;
}

function Editor(props: DiagramProps) {
  const phone = usePhoneLayout();
  const [tray, setTray] = useState<'add' | 'tools' | 'select'>();
  const [picked, setPicked] = useState<string[]>();
  const connecting = phone && !!picked;
  const { project, libraries } = props;
  const [recalculating, setRecalculating] = useState(false);
  const [fastEdit, setFastEdit] = useState(() => {
    try { return localStorage.getItem(fastEditKey) === 'true'; } catch { return false; }
  });
  const [pendingRouting, setPendingRouting] = useState<DiagramRouting>();
  const routingSelect = useRef<HTMLSelectElement>(null);
  function changeDetail(fast: boolean) {
    setFastEdit(fast);
    try { localStorage.setItem(fastEditKey, String(fast)); } catch { /* Session only. */ }
  }
  function changeRouting(value: DiagramRouting) {
    if (value !== routingMode) store.updateProject(project.id, { diagramRouting: value === DEFAULT_ROUTING ? undefined : value });
  }
  const [exporting, setExporting] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [confirmPrint, setConfirmPrint] = useState(false);
  const draft = useMemo(() => designDraft(props.plan), [props.plan]);
  const splitWarnings = props.plan.validationIssues.filter(issue => issue.code === 'split-data-output');
  const notice = exportNotice(props.plan);
  const simplified = fastEdit && !exporting && !printing;
  const workspaceStore = useWorkspaceStore();
  const store = workspaceStore.getState();
  const theme = useAppStore(state => state.theme);
  const flow = useReactFlow<HardwareNode, CableEdge>();
  const guides = usePageGuides(project.id);
  const getPages = useCallback(() => occupiedPages(guides.guide,
    flow.getNodes().map(node => flow.getNodesBounds([node.id]))), [flow, guides.guide]);
  function fitPage() {
    const bounds = canvas.current?.getBoundingClientRect();
    if (!bounds) return;
    const center = flow.screenToFlowPosition({ x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }, { snapToGrid: false });
    const page = pageAt(guides.guide, center);
    if (page) void flow.fitBounds(page, { padding: 0.06, duration: 250 });
  }
  const refreshInternals = useUpdateNodeInternals();
  const flowState = useStoreApi<HardwareNode, CableEdge>();
  const selectionBeforeBox = useRef(new Set<string>());
  // Keep grid snapping finer than a small pointer movement when zoomed in.
  const gridStep = useStore(state => state.transform[2] > 2 ? 1 : state.transform[2] > 1 ? 2 : 10);
  const snapGrid = useMemo<[number, number]>(() => [gridStep, gridStep], [gridStep]);
  const [preview, setPreview] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [selected, select] = useState<string>();
  const [cableId, setCableId] = useState<string>();
  const [boxSelection, setBoxSelection] = useState<Set<string> | null>(null);
  const boxSelectionRef = useRef<Set<string> | null>(null);
  const reconnectEdgeId = useRef<string>();
  const socketCableGrab = useRef<CableSocketGrab>();
  const rejectedCable = useRef<{ connection: Connection; edgeId?: string }>();
  const reconnectCancelled = useRef(false);
  const drawingBox = useRef(false);
  const [drag, setDrag] = useState<Record<string, XYPosition>>({});
  const [sizes, setSizes] = useState<Record<string, Dimensions & { ports?: string }>>({});
  const canvas = useRef<HTMLDivElement>(null);
  const schematic = useRef<SVGSVGElement>(null);
  const draggingNode = useRef(false);
  const [frontId, setFrontId] = useState<string>();
  const pendingDrops = useRef(new Map<string, { center: XYPosition; step: number; estimated: XYPosition; tapped: boolean }>());
  const dropSources = useRef<DropSources>({});
  const [dropNotice, setDropNotice] = useState<'placed' | 'copied' | 'copy-failed' | 'move-failed' | 'connected' | 'connect-failed' | 'bar-source-failed' | 'bar-load-failed' | 'bar-return-failed' | 'bar-ground-failed'>();
  const dropNoticeTimer = useRef<number>();
  const clipboard = useRef<{ original: DiagramProps; sources: HardwareNode[]; start: XYPosition }>();
  const pastePoint = useRef<XYPosition>();
  const copyDrag = useRef<CopyDragState & { sources: HardwareNode[] }>();
  const [copyGhosts, setCopyGhosts] = useState<{ node: HardwareNode; position: XYPosition }[]>([]);
  const cancelTouchDrag = useCallback(() => {
    if (draggingNode.current) {
      draggingNode.current = false;
      setDrag({});
      setFrontId(undefined);
    }
    if (reconnectEdgeId.current) reconnectCancelled.current = true;
  }, []);
  const pinching = useEditorPinch(canvas, phone && !preview, cancelTouchDrag);
  const [returnViewport, setReturnViewport] = useState<Viewport>();
  const [injectionFocusRequest, setInjectionFocusRequest] = useState<{ runId: string; count: number }>();
  const clearInjectionFocusRequest = useCallback(() => setInjectionFocusRequest(undefined), []);
  const [pendingLayout, setPendingLayout] = useState<DiagramLayout>();
  const initialFitPending = useRef(true);
  const graph = useMemo(() => editorGraph(props), [project, libraries, props.plan, props.unitSystem]);
  const selectedModules = useMemo(() => boxSelection ? graph.nodes.filter(node => boxSelection.has(node.id)) : [], [graph.nodes, boxSelection]);
  const selectingModules = boxSelection !== null;
  const active = graph.nodes.find(n => n.id === selected);
  const canRemoveActive = !!active && active.data.kind !== 'mains' && active.data.kind !== 'receiver' && isRemovableHardware(project, active.data);
  const cable = graph.edges.find(e => e.id === cableId);
  const source = graph.nodes.find(n => n.id === cable?.source);
  const target = graph.nodes.find(n => n.id === cable?.target);
  const canReconnectSelected = !!cable && !selectingModules && canReconnectCable(cable, graph.nodes);
  const edges = useMemo(() => graph.edges.map(edge => {
    if (edge.id === cableId) return { ...edge, selected: true, reconnectable: canReconnectSelected, style: { ...edge.style, strokeWidth: 4.5 } };
    if (!active || (edge.target !== active.id && edge.source !== active.id)) return edge;
    const followsPositive = edge.data.kind === 'negative' && edge.data.pairedSource === edge.source;
    const reconnectable = !selectingModules && !followsPositive && canReconnectCable(edge, graph.nodes);
    return { ...edge, reconnectable, style: { ...edge.style, strokeWidth: 4 } };
  }), [graph, cableId, canReconnectSelected, active, selectingModules]);
  const interactiveNodes = useMemo(() => graph.nodes.map(n => ({
    ...n,
    data: n.data.kind === 'run' ? {
      ...n.data,
      onAddInjection: () => {
        inspect(n.id);
        setInjectionFocusRequest((current) => ({
          runId: n.data.key,
          count: (current?.runId === n.data.key ? current.count : 0) + 1,
        }));
      },
    } : n.data,
  })), [graph.nodes, frontId, store]);
  const cards = useMemo(() => interactiveNodes.map(n => ({
    ...n,
    // React Flow's nokey class prevents Shift + pointer jitter starting a marquee on a card.
    className: connecting && picked.includes(n.id) ? 'nokey cable-endpoint' : 'nokey',
    measured: sizes[n.id]?.ports === portLayout(n.data) ? sizes[n.id] : undefined,
    selected: boxSelection?.has(n.id) ?? (selected === n.id),
    zIndex: n.id === frontId ? 1 : 0,
    ariaLabel: `${titles[n.data.kind]}: ${n.data.label}`,
  })), [interactiveNodes, sizes, boxSelection, selected, frontId, connecting, picked]);
  const nodes = useMemo(() => cards.map(node => drag[node.id] ? { ...node, position: drag[node.id] } : node), [cards, drag]);
  const nodePresence = graph.nodes.map(node => node.id).join('|');
  useEffect(() => {
    if (picked && (!phone || picked.some(id => !graph.nodes.some(node => node.id === id)))) setPicked(undefined);
  }, [phone, graph.nodes, picked]);
  const routingMode = project.diagramRouting ?? DEFAULT_ROUTING;
  const layoutMode = project.diagramLayout ?? 'classic';
  // Keep cables attached under the finger; resolve crossings and labels once on release.
  const previewDrag = phone && Object.keys(drag).length > 0 && !exporting && !printing;
  const routingScene = useMemo<RoutingScene>(() => simplified || previewDrag ? fastScene : routingMode === 'classic' ? classicScene : ({
    mode: routingMode,
    obstacles: graph.nodes.map(node => {
      const dimensions = sizes[node.id] ?? { width: cardWidth(node.data), height: fallbackCardHeight(node.data.kind) };
      const position = drag[node.id] ?? node.position;
      return { id: node.id, x: position.x, y: position.y, width: dimensions.width, height: dimensions.height };
    }),
  }), [simplified, previewDrag, routingMode, graph.nodes, sizes, drag]);

  useEffect(() => () => window.clearTimeout(dropNoticeTimer.current), []);

  useEffect(() => {
    const cancelReconnect = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && reconnectEdgeId.current) reconnectCancelled.current = true;
      if (event.key === 'Escape' && copyDrag.current) {
        copyDrag.current = { ...copyDrag.current, cancelled: true };
        setCopyGhosts([]);
      }
    };
    window.addEventListener('keydown', cancelReconnect, true);
    return () => window.removeEventListener('keydown', cancelReconnect, true);
  }, []);

  useEffect(() => flowState.subscribe((state, previous) => {
    const rect = state.userSelectionRect;
    if (!drawingBox.current || !state.userSelectionActive || !rect || rect === previous.userSelectionRect) return;
    const [x, y, zoom] = state.transform;
    const hits = rect.width && rect.height ? flow.getIntersectingNodes({
      x: (rect.x - x) / zoom, y: (rect.y - y) / zoom,
      width: rect.width / zoom, height: rect.height / zoom,
    }, true) : [];
    // Toggle against the gesture's starting selection, not the previous pointer frame.
    const next = new Set(selectionBeforeBox.current);
    for (const { id } of hits) {
      if (!next.delete(id)) next.add(id);
    }
    const current = boxSelectionRef.current;
    if (!current || current.size !== next.size || [...current].some(id => !next.has(id))) updateBoxSelection(next);
  }), [flowState, flow]);

  useLayoutEffect(() => {
    const live = new Set(graph.nodes.map(node => node.id));
    const selection = boxSelectionRef.current;
    if (selection && !drawingBox.current) {
      const remaining = new Set([...selection].filter(id => live.has(id)));
      if (remaining.size !== selection.size) updateBoxSelection(remaining.size ? remaining : null);
    }
    setSizes(current => {
      const stale = Object.keys(current).filter(id => !live.has(id));
      if (!stale.length) return current;
      const next = { ...current };
      for (const id of stale) delete next[id];
      return next;
    });
  }, [graph.nodes]);

  useLayoutEffect(() => {
    if (preview || !nodePresence) return;
    refreshInternals(nodePresence.split('|'));
  }, [refreshInternals, nodePresence, preview]);

  useEffect(() => {
    if (!initialFitPending.current || preview || returnViewport) return;
    if (!graph.nodes.length || graph.nodes.some(node => !sizes[node.id])) return;
    const frame = requestAnimationFrame(() => {
      initialFitPending.current = false;
      void flow.fitView(fitOptions);
    });
    return () => cancelAnimationFrame(frame);
  }, [flow, preview, returnViewport, graph.nodes, sizes]);

  useEffect(() => {
    if (!phone || preview) return;
    // Keep the same point under the center of the canvas when the phone rotates.
    return flowState.subscribe(({ width, height, transform }, previous) => {
      if (width === previous.width && height === previous.height) return;
      if (initialFitPending.current || !previous.width || !previous.height || !width || !height) return;
      const [x, y, zoom] = transform;
      void flow.setViewport({ x: x + (width - previous.width) / 2, y: y + (height - previous.height) / 2, zoom });
    });
  }, [phone, preview, flowState, flow]);

  function showDropNotice(kind: NonNullable<typeof dropNotice> = 'placed') {
    setDropNotice(kind);
    window.clearTimeout(dropNoticeTimer.current);
    dropNoticeTimer.current = window.setTimeout(() => setDropNotice(undefined), 2400);
  }

  function updateBoxSelection(next: Set<string> | null) {
    boxSelectionRef.current = next;
    setBoxSelection(next);
  }

  function finishBoxSelection() {
    drawingBox.current = false;
    if (!boxSelectionRef.current?.size) updateBoxSelection(null);
    focusCanvas();
  }

  function inspect(id?: string) {
    drawingBox.current = false;
    updateBoxSelection(null);
    setCableId(undefined);
    setInjectionFocusRequest(undefined);
    select(id);
    if (id !== frontId) setFrontId(undefined);
    const node = graph.nodes.find(n => n.id === id);
    if (node?.data.kind === 'run') store.setSelectedRunId(node.data.key);
  }

  function inspectCable(id: string) {
    if (connecting) return;
    setFrontId(undefined);
    select(undefined);
    setCableId(id);
  }

  function selectModule(id: string, additive: boolean) {
    if (connecting) {
      pickEndpoint(id);
      return;
    }
    if (!additive) {
      inspect(id);
      return;
    }
    const next = new Set(boxSelectionRef.current ?? (active ? [active.id] : []));
    if (!next.delete(id)) next.add(id);
    select(undefined);
    setFrontId(undefined);
    setCableId(undefined);
    setInjectionFocusRequest(undefined);
    updateBoxSelection(next.size ? next : null);
  }

  function startCable(id?: string) {
    inspect();
    setTray(undefined);
    setDropNotice(undefined);
    setPicked(id ? [id] : []);
  }

  function pickEndpoint(id: string) {
    setPicked(current => current?.[0] === id ? [] : [...(current ?? []), id]);
  }

  const { reviewClock, reviewClockEdit, reviewHardware, clockDialog } = usePixelClock(project, libraries);

  // React Flow probes connections while dragging. Only ask on the final drop, before
  // writing anything, and resume the same action if the user accepts the dialog.
  const reviewMode = (connection: Connection, proceed: () => void, edgeId?: string): ApproveNormalMode => request => {
    if ('receiver' in request) reviewReceiverCable(connection, edgeId);
    else if (connection.targetHandle === 'data') reviewDataCable(connection, edgeId, proceed);
    else if (request.issue.kind === 'blocked') reviewReceiverCable(connection, edgeId, request.issue.reason);
    else reviewClock([request], proceed);
    return false;
  };

  function finishConnection() {
    setPicked(undefined);
    const updated = workspaceStore.getState().projects.find(item => item.id === project.id);
    if (updated && updated !== project) store.insights?.connected(updated);
    inspect();
    showDropNotice('connected');
  }

  function applyHardwareCable(connection: Connection, previous?: CableEdge) {
    return (hardware: SenderPatch) => {
      const patch = hardwareCablePatch(props, hardware, connection, previous);
      if (!patch) return showDropNotice(previous ? 'move-failed' : 'connect-failed');
      store.updateProject(project.id, patch);
      finishConnection();
    };
  }

  function reviewReceiverCable(connection: Connection, edgeId?: string, clockWarning?: string) {
    const warning = receiverCableWarning(props, graph.nodes, connection.source, connection.target, clockWarning);
    if (!warning) return;
    const { controller, receiver, expanded, message } = warning;
    const port = Number(connection.sourceHandle?.slice(5));
    const previous = graph.edges.find(edge => edgeId ? edge.id === edgeId : edge.target === connection.target && edge.data.kind === 'rj45');
    const disconnect = previous && previous.target !== connection.target && previous.source === connection.source
      ? controller.receivers?.find(board => nodeId('receiver', board.id) === previous.target && board.senderPort === port) : undefined;
    if (disconnect && receiver.senderPort !== undefined) return showDropNotice('move-failed');
    const occupied = !disconnect && !warning.ports.includes(port);
    reviewHardware({ controller, receiver, expanded, port, disconnect },
      occupied ? `RJ45 ${port} is unavailable. Choose a free jack on a compatible sender.` : message,
      applyHardwareCable(connection, previous));
  }

  function reviewDataCable(connection: Connection, edgeId?: string, proceed?: () => void) {
    const source = graph.nodes.find(node => node.id === connection.source)?.data;
    const target = graph.nodes.find(node => node.id === connection.target)?.data;
    const pin = Number(connection.sourceHandle?.slice(5));
    const check = source && target && pixelClockCheck(source, pin, target);
    const run = project.runs.find(item => item.id === check?.runId);
    if (!source || !check || !run || (!proceed && check.issue.kind !== 'blocked')) return;
    if (source.kind === 'run') return reviewClock([check]);
    const previous = graph.edges.find(edge => edge.id === edgeId);
    if (previous && previous.target !== connection.target && target?.pixelInput) return showDropNotice('move-failed');
    const updates = { controllerInstanceId: source.senderId ?? source.key,
      controllerPort: source.receiverPorts?.[pin - 1] ?? pin, dataDirect: true };
    reviewClockEdit([check], [run], updates, applyHardwareCable(connection, previous), proceed);
  }

  function connectCable(connection: Connection, approved = false) {
    const action = connectionAction(project, graph.nodes, connection, props.plan.powerPlan.mains.feeds);
    if (!action && connection.targetHandle === 'rj45') return reviewReceiverCable(connection);
    if (!action && connection.targetHandle === 'data') return reviewDataCable(connection);
    if (!action) {
      setPicked(undefined);
      return showDropNotice('connect-failed');
    }
    const approve = approved ? () => true : reviewMode(connection, () => connectCable(connection, true));
    if (action(store, approve) !== false) finishConnection();
  }

  // Once dropped cards have rendered, correct their estimated positions using measured dimensions
  // and reveal the newest card without fitting or moving the rest of the graph.
  useEffect(() => {
    if (!pendingDrops.current.size) return;
    const frame = requestAnimationFrame(() => {
      const pane = canvas.current;
      if (!pane) return;
      const flowNodes = flow.getNodes();
      for (const pendingId of [...pendingDrops.current.keys()]) {
        if (!flowNodes.some(node => node.id === pendingId)) pendingDrops.current.delete(pendingId);
      }
      if (!pendingDrops.current.size) return;

      const measuredSize = (node: HardwareNode): Dimensions | undefined => {
        const stateSize = sizes[node.id];
        if (stateSize?.width && stateSize.height) return stateSize;
        const measured = node.measured;
        return measured?.width && measured.height ? { width: measured.width, height: measured.height } : undefined;
      };
      const sizeFor = (node: HardwareNode): Dimensions => measuredSize(node) ?? { width: cardWidth(node.data), height: fallbackCardHeight(node.data.kind) };
      const rectFor = (node: HardwareNode, position = node.position): Rect => {
        const dimensions = sizeFor(node);
        return { x: position.x, y: position.y, width: dimensions.width, height: dimensions.height };
      };

      const pendingIds = [...pendingDrops.current.keys()];
      const newestId = pendingIds[pendingIds.length - 1];
      const corrections: DiagramDropCorrections = {};
      const settled = new Map<string, XYPosition>();
      let reveal: (Rect & { tapped: boolean }) | undefined;
      let relocated = false;
      for (const [pendingId, pending] of pendingDrops.current) {
        // The chosen model and port count can radically change the card's size.
        if (pending.tapped && pendingId === selected) continue;
        const node = flowNodes.find(candidate => candidate.id === pendingId);
        if (!node) continue;
        const dimensions = measuredSize(node);
        if (!dimensions) continue;
        const occupied = flowNodes
          .filter(candidate => candidate.id !== pendingId)
          .map(candidate => rectFor(candidate, settled.get(candidate.id) ?? candidate.position));
        const position = placeDrop(pending.center, dimensions, occupied, pending.step);
        settled.set(pendingId, position);
        const ideal = {
          x: Math.round((pending.center.x - dimensions.width / 2) / pending.step) * pending.step,
          y: Math.round((pending.center.y - dimensions.height / 2) / pending.step) * pending.step,
        };
        relocated ||= !pending.tapped && (position.x !== ideal.x || position.y !== ideal.y);
        if (Math.abs(position.x - node.position.x) > 0.5 || Math.abs(position.y - node.position.y) > 0.5) corrections[pendingId] = { expected: pending.estimated, position };
        if (pendingId === newestId) reveal = { ...position, ...dimensions, tapped: pending.tapped };
        pendingDrops.current.delete(pendingId);
      }

      if (Object.keys(corrections).length) workspaceStore.getState().settleDiagramDrop(project.id, corrections);
      if (reveal) {
        const current = flow.getViewport();
        const revealCard = reveal.tapped ? focusPhoneAddition : revealDrop;
        // Keep the bottom sockets and injection action clear of the zoom controls.
        const controls = phone && pane.clientWidth < 540 && pane.querySelector<HTMLElement>('.react-flow__controls');
        const height = (controls && controls.offsetTop) || pane.clientHeight;
        const next = revealCard(reveal, { width: pane.clientWidth, height }, current);
        if (next.zoom !== current.zoom || Math.abs(next.x - current.x) > 0.5 || Math.abs(next.y - current.y) > 0.5) void flow.setViewport(next);
      }
      if (relocated) showDropNotice();
    });
    return () => cancelAnimationFrame(frame);
  }, [flow, sizes, nodePresence, project.id, selected, phone]);

  const add = (kind: AddKind, point?: XYPosition) => store.batchEdits(() => {
    setTray(undefined);
    drawingBox.current = false;
    updateBoxSelection(null);
    setCableId(undefined);
    const key = addDiagramHardware(store, props, kind, point ? dropSources.current : undefined);
    store.recordUsage('diagram_hardware_added');
    if (kind === 'pwmLed') store.recordUsage('strip_added');
    const addedId = nodeId(kind, key);
    const tapped = !point;
    if (point) dropSources.current = recordDrop(dropSources.current, kind, key);
    if (!point) {
      select(addedId);
      if (!phone || !canvas.current) return;
      // A tap still opens properties, but place the module in the current view
      // instead of adding it to a potentially off-screen row.
      const bounds = canvas.current.getBoundingClientRect();
      point = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
    }
    // Keep the viewport and existing hardware fixed while placing the new card.
    const center = flow.screenToFlowPosition(point, { snapToGrid: false });
    const dimensions = estimatedDropSize(kind);
    const occupied = nodes.map(node => ({
      x: node.position.x,
      y: node.position.y,
      width: sizes[node.id]?.width ?? cardWidth(node.data),
      height: sizes[node.id]?.height ?? fallbackCardHeight(node.data.kind),
    }));
    const position = placeDrop(center, dimensions, occupied, gridStep);
    pendingDrops.current.set(addedId, { center, step: gridStep, estimated: position, tapped });
    setFrontId(addedId);
    savePositions({ [addedId]: position });
    if (active) select(addedId);
  });
  const available: Partial<Record<Kind, number>> = {
    showPc: 1, networkSwitch: 1, gateway: 1, decoder: 1, pwmLed: 1,
    run: libraries.leds.length, psu: libraries.powerSupplies.length, distro: libraries.distros.length, controller: libraries.controllers.length, mains: 1, stepDown: 1,
  };
  function savePositions(updates: Record<string, XYPosition>) {
    const diagramPositions = { ...Object.fromEntries(nodes.map(n => [n.id, n.position])), ...updates };
    store.updateProject(project.id, { diagramPositions });
    setDrag({});
  }

  // On phones Flow starts tracking at touch-down. Wait for actual movement
  // before changing selection, so a tap can still add to a multi-selection.
  const startMoving: OnNodeDrag<HardwareNode> = (event, node, movingNodes) => {
    if (draggingNode.current || pinching.current) return;
    if (boxSelectionRef.current && !boxSelectionRef.current.has(node.id)) inspect();
    for (const movingNode of movingNodes) pendingDrops.current.delete(movingNode.id);
    draggingNode.current = true;
    const copy = beginCopyDrag(event, node);
    if (copy) {
      copyDrag.current = { ...copy, sources: movingNodes };
      setCopyGhosts(copyTargets(copyDrag.current, node.position));
    }
    setFrontId(node.id);
  };

  function applyArrangement() {
    setTray(undefined);
    const mode = pendingLayout ?? layoutMode;
    setPendingLayout(undefined);
    setDrag({});
    store.updateProject(project.id, {
      diagramLayout: mode === 'classic' ? undefined : mode,
      diagramPositions: mode === 'classic'
        ? undefined
        : arrangeDiagram(graph.nodes, graph.edges, sizes, mode),
    });
    requestAnimationFrame(() => void flow.fitView({ ...fitOptions, duration: 250 }));
  }

  function focusCanvas() {
    if (!canvas.current?.contains(document.activeElement)) canvas.current?.focus({ preventScroll: true });
  }

  function duplicateAt(targets: ReturnType<typeof copyTargets>, original?: DiagramProps) {
    const added = duplicateDiagramSelection(workspaceStore.getState, props, targets, nodes, original);
    if (added.length !== targets.length) showDropNotice('copy-failed');
    else setDropNotice(undefined);
    if (!added.length) return false;
    // Do not open an inspector over the clicked destination on keyboard paste.
    if (targets.length === 1 && (!original || active)) {
      inspect(added[0]);
      setFrontId(added[0]);
    } else {
      inspect();
      updateBoxSelection(new Set(added));
    }
    focusCanvas();
    return true;
  }

  function clipboardShortcut(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.shiftKey || draggingNode.current || reconnectEdgeId.current || socketCableGrab.current) return;
    const key = event.key.toLowerCase();
    if (key === 'c') {
      const sources = active ? [active] : selectedModules;
      if (!sources.length || window.getSelection()?.toString()) return;
      const bounds = flow.getNodesBounds(sources.map(node => node.id));
      clipboard.current = {
        original: props, sources,
        start: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
      };
      showDropNotice('copied');
    } else if (key === 'v' && clipboard.current) {
      const copy = clipboard.current;
      const offset = (point: XYPosition) => ({ x: point.x + 40, y: point.y + 40 });
      const destination = pastePoint.current ?? offset(copy.start);
      if (duplicateAt(copyTargets(copy, destination), copy.original)) {
        // Repeated pastes without a new click should not hide the previous copy.
        pastePoint.current = offset(destination);
      }
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  function deleteSelected() {
    if (draggingNode.current || drawingBox.current || reconnectEdgeId.current) return;
    if (cable && target && canDisconnectCable(target.data, cable.data)) {
      store.batchEdits(() => disconnectCable(store, project, target.data, cable.data, props.plan.powerPlan.mains.feeds));
      canvas.current?.focus({ preventScroll: true });
      inspect();
      return;
    }
    const selectedHardware = boxSelectionRef.current;
    const items = selectedHardware
      ? graph.nodes.filter(node => selectedHardware.has(node.id)).map(node => node.data)
      : active ? [active.data] : [];
    const removal = items.length ? hardwareRemoval(workspaceStore, project.id, items) : undefined;
    if (removal && window.confirm(removal.message)) {
      removal.apply();
      canvas.current?.focus({ preventScroll: true });
      inspect();
    }
  }

  function startSocketCableGrab(params: OnConnectStartParams) {
    rejectedCable.current = undefined;
    socketCableGrab.current = undefined;
    if (boxSelectionRef.current || drawingBox.current || reconnectEdgeId.current) return;
    const grab = cableGrabAtSocket(graph.edges, params.nodeId, params.handleId, params.handleType);
    const edge = grab && graph.edges.find(candidate => candidate.id === grab.edgeId);
    if (!grab || !edge || !canReconnectCable(edge, graph.nodes)) return;
    socketCableGrab.current = grab;
    reconnectCancelled.current = false;
    reconnectEdgeId.current = grab.edgeId;
  }

  function grabbedSocketConnection(connection: Connection) {
    const grab = socketCableGrab.current;
    if (!grab || grab.edgeId !== reconnectEdgeId.current) return undefined;
    return connectionForCableSocketGrab(graph.edges, grab, connection);
  }

  const finishSocketCableGrab: OnConnectEnd = (event, state) => {
    // React Flow omits both handles on click-to-connect. Keep the rejected candidate
    // from validation, but never warn for a hover followed by a drop on empty space.
    const attempt = rejectedCable.current?.connection;
    const edgeId = rejectedCable.current?.edgeId;
    rejectedCable.current = undefined;
    if (attempt && (state.toHandle || event.type === 'click') && !reconnectCancelled.current && !pinching.current) {
      if (attempt.sourceHandle?.startsWith('rj45:') && attempt.targetHandle === 'rj45') {
        reviewReceiverCable(attempt, edgeId);
      }
      if (attempt.sourceHandle?.startsWith('data:') && attempt.targetHandle === 'data') {
        reviewDataCable(attempt, edgeId);
      }
    }
    if (state.isValid === false && state.fromHandle && state.toHandle) {
      const fromBar = state.fromNode.data.barPolarity === 'negative' && state.fromHandle.id?.startsWith('gnd:');
      const toBar = state.toNode?.data.barPolarity === 'negative' && state.toHandle.id?.startsWith('gnd:');
      if (fromBar || toBar) {
        const [bar, other] = fromBar ? [state.fromNode, state.toNode] : [state.toNode, state.fromNode];
        const otherHandle = fromBar ? state.toHandle : state.fromHandle;
        if (other?.data.kind === 'distro' || (other?.data.pixelGroundPortCount && /^(gnd|power):/.test(otherHandle.id ?? ''))) showDropNotice('bar-ground-failed');
        else if (!bar?.data.barInputs) showDropNotice('bar-source-failed');
        else if (!other?.data.returnKeys) showDropNotice('bar-load-failed');
        else showDropNotice('bar-return-failed');
      }
    }
    socketCableGrab.current = undefined;
    reconnectEdgeId.current = undefined;
    reconnectCancelled.current = false;
  };

  function applyCableReconnect(edgeId: string, connection: Connection, approved = false) {
    let cancelled = false;
    const approve = approved ? () => true : reviewMode(connection, () => applyCableReconnect(edgeId, connection, true), edgeId);
    const result = reconnectCable({
      project, libraries, unitSystem: props.unitSystem, nodes: graph.nodes, edges: graph.edges,
      edgeId,
      connection: {
        source: connection.source, target: connection.target,
        sourceHandle: connection.sourceHandle ?? null, targetHandle: connection.targetHandle ?? null,
      },
      mainsFeeds: props.plan.powerPlan.mains.feeds,
    }, request => {
      cancelled = !approve(request);
      return !cancelled;
    });
    if (!result) {
      if (!cancelled) showDropNotice('move-failed');
      return false;
    }
    store.updateProject(project.id, result.patch);
    select(undefined);
    setCableId(cableId === edgeId ? result.edgeId : undefined);
    focusCanvas();
    return true;
  }

  useEffect(() => {
    if (preview || guides.guide.paper === 'none' || !graph.nodes.length) return;
    let removeSheets: (() => void) | undefined;
    function beforePrint() {
      const viewport = canvas.current?.querySelector<HTMLElement>('.react-flow__viewport');
      if (!viewport || removeSheets) return;
      // Browser menu, keyboard shortcut and Print pages all use the same snapshot.
      if (fastEdit) flushSync(() => setPrinting(true));
      removeSheets = prepareDiagramPrint(viewport, getPages(), notice);
    }
    function afterPrint() {
      removeSheets?.();
      removeSheets = undefined;
      setPrinting(false);
    }
    window.addEventListener('beforeprint', beforePrint);
    window.addEventListener('afterprint', afterPrint);
    return () => {
      window.removeEventListener('beforeprint', beforePrint);
      window.removeEventListener('afterprint', afterPrint);
      afterPrint();
    };
  }, [preview, guides.guide.paper, graph.nodes.length, getPages, fastEdit, notice]);

  function onEditorKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (preview || event.defaultPrevented || event.nativeEvent.isComposing || event.repeat || event.altKey) return;
    if (connecting && !clockDialog && event.key === 'Escape') {
      setPicked(undefined);
      return;
    }
    const shortcut = event.metaKey || event.ctrlKey;
    if (!shortcut && (event.key === 'Enter' || event.key === ' ') && event.target instanceof HTMLElement
      && event.target.matches('.react-flow__node-hardware') && event.target.dataset.id) {
      event.preventDefault();
      event.stopPropagation();
      selectModule(event.target.dataset.id, event.shiftKey);
      return;
    }
    if (!shortcut && event.key !== 'Escape' && event.key !== 'Delete' && event.key !== 'Backspace') return;
    if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
    const origin = event.nativeEvent.composedPath()[0] ?? event.target;
    if (origin instanceof HTMLElement && origin.isContentEditable) return;
    if (!(origin instanceof Element) || origin.closest('input,textarea,select,[role="textbox"],[aria-haspopup="listbox"][aria-expanded="true"]')) return;
    if (!origin.closest('.wiring-canvas,[aria-label="Component properties"]')) return;
    if (drawingBox.current || (event.shiftKey && event.key === 'Backspace')) return;
    if (shortcut) return clipboardShortcut(event);
    if (event.key === 'Escape') {
      if (reconnectEdgeId.current) {
        reconnectCancelled.current = true;
        event.stopPropagation();
        return;
      }
      if (selected || cableId || boxSelectionRef.current) {
        event.stopPropagation();
        canvas.current?.focus({ preventScroll: true });
        inspect();
      }
      return;
    }
    if (reconnectEdgeId.current) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (selected || cableId || boxSelectionRef.current) {
      event.preventDefault();
      deleteSelected();
    }
  }

  return <div onKeyDownCapture={onEditorKeyDown} className={`wiring-editor flex flex-col bg-slate-50 dark:bg-slate-950 ${expanded ? 'fixed inset-0 z-40' : 'h-[78dvh] min-h-[680px] sm:min-h-[520px] lg:h-full lg:min-h-0'}`}>
    <div data-tray={phone ? tray : undefined} className="wiring-toolbar diagram-tools relative flex flex-wrap items-center gap-x-1 border-b border-slate-200 bg-white px-2 py-1 dark:border-slate-700 dark:bg-slate-900">
      <ToolbarHint />
      <div role="group" aria-label="Diagram view" className="diagram-switch">
        <button type="button" aria-pressed={!preview} disabled={exporting} className={!preview ? 'mode' : ''}
          {...hint('Editor', 'Place modules and edit wiring on the canvas.')} onClick={() => setPreview(false)}>
          <Workflow size={14}/>Editor
        </button>
        <button type="button" aria-pressed={preview} disabled={exporting} className={preview ? 'mode' : ''}
          {...hint('Schematic', 'View the automatic schematic. Download it from Export.')} onClick={() => {
            if (preview) return;
            setTray(undefined);
            setPicked(undefined);
            setReturnViewport(flow.getViewport());
            inspect();
            setPreview(true);
          }}>
          <CircuitBoard size={14}/>Schematic
        </button>
      </div>
      {!preview && <>
        {phone && <div className="phone-diagram-actions">
          {picked ? <PhoneCablePicker diagram={props} nodes={graph.nodes} edges={graph.edges} picked={picked}
            pick={pickEndpoint} back={() => setPicked(picked.slice(0, -1))} cancel={() => setPicked(undefined)} connect={connectCable} />
          : tray === 'select' ? <>
            <button type="button" className="mode" onClick={() => { inspect(); setTray(undefined); }}>Done</button>
            <button type="button" disabled={!selectedModules.length} onClick={() => {
              duplicateAt(copyTargets({ sources: selectedModules, start: { x: 0, y: 0 } }, { x: 40, y: 40 }));
            }}><Copy size={15} />Duplicate</button>
            <button type="button" disabled={!selectedModules.length} onClick={deleteSelected}><Trash2 size={15} />Remove</button>
          </> : <>
            <button type="button" aria-expanded={tray === 'add'} aria-label="Add hardware" className="mode"
              onClick={() => { inspect(); setTray(tray === 'add' ? undefined : 'add'); }}><Plus size={16} />Add</button>
            <button type="button" disabled={graph.nodes.length < 2} onClick={() => startCable()}><Cable size={16} />Connect</button>
            <button type="button" aria-expanded={tray === 'tools'}
              onClick={() => { inspect(); setTray(tray === 'tools' ? undefined : 'tools'); }}><Settings2 size={16} />Tools</button>
            <button type="button" onClick={() => { inspect(); setTray('select'); }}><SquareMousePointer size={16} />Select</button>
          </>}
        </div>}
        <DiagramSettings>
        <div role="group" aria-label="Automation" className="diagram-group automation">
        <span className="tool-heading">Automation</span>
        <label className="flex cursor-pointer select-none items-center gap-2 whitespace-nowrap rounded-lg px-2 py-2 text-xs font-medium text-slate-600 dark:text-slate-300" {...hint('Auto-connect', 'Automatically wire new hardware when dropped. Turn off to place modules without automatic connections.')}>
          <input type="checkbox" role="switch" className="peer sr-only" checked={project.autoConnectDroppedRuns === true}
            onChange={event => store.updateProject(project.id, { autoConnectDroppedRuns: event.target.checked })} />
          <span aria-hidden="true" className="relative h-4 w-7 rounded-full bg-slate-400 transition-colors after:absolute after:left-0.5 after:top-0.5 after:size-3 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-sky-600 peer-checked:after:translate-x-3 peer-focus-visible:ring-2 peer-focus-visible:ring-sky-400" />
          <span>Auto-connect</span>
        </label>
        <button type="button" {...hint('Auto settings', 'Set automatic connections, power, controller and strip preferences for this project.')}
          aria-pressed={selected === 'auto-settings'} className={selected === 'auto-settings' ? 'mode' : ''}
          onClick={() => { setTray(undefined); inspect(selected === 'auto-settings' ? undefined : 'auto-settings'); }}><Settings2 size={15}/>Auto settings</button>
        {project.powerOverride && <span role="status" title="Power assignments are paused. Recalculate Auto Assignment to resume."
          className="rounded-md border border-amber-400 bg-amber-100 px-2 py-1.5 text-xs font-bold tracking-wide text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
          AUTO OVERRIDDEN
        </span>}
        <button type="button" aria-label="Recalculate Auto Assignment" {...hint('Recalculate auto assignment', 'Preview changes to automatic supplies, distribution and mains assignments before applying them.')} onClick={() => setRecalculating(true)}><RefreshCw size={15}/>Recalculate…</button>
        </div>
        <div role="group" aria-label="Display" className="diagram-group diagram-display">
        <span className="tool-heading">Display</span>
        <div role="group" aria-label="Diagram detail" className="diagram-switch">
          {[true, false].map(fast => <button key={String(fast)} type="button" aria-pressed={fastEdit === fast}
            disabled={exporting} className={fastEdit === fast ? 'mode' : ''}
            {...(fast ? hint('Fast Edit', 'Use simple curves for smoother editing. Exports keep full detail.') : hint('Full Detail', 'Restore configured routing, wire crossings and cable labels.'))}
            onClick={() => changeDetail(fast)}>{fast ? 'Fast Edit' : 'Full Detail'}</button>)}
        </div>
        <DiagramDetails project={project} />
        {confirmPrint && draft && <DraftWarning draft={draft} action="Print" cancel={() => setConfirmPrint(false)}
          proceed={() => { flushSync(() => setConfirmPrint(false)); window.print(); }} />}
        <PageGuideSettings {...guides} fit={fitPage} print={graph.nodes.length ? () => draft ? setConfirmPrint(true) : window.print() : undefined} disabled={exporting} />
        <label className="diagram-picker">
          <span className="routing-caption">Routing</span>
          {fastEdit ? <button type="button" aria-haspopup="dialog" aria-label="Simple curves: change wire routing"
            {...hint('Simple curves', 'Choose another routing style and switch to Full Detail.')}
            className="border border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-800"
            disabled={exporting} onClick={() => setPendingRouting(routingMode)}>
            Simple curves
          </button> : <select ref={routingSelect} aria-label="Wire routing" {...hint('Wire routing', 'Change how cables are drawn without moving hardware or changing connections.')} className="rounded-md border border-slate-300 bg-white p-2 text-xs font-medium text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
            value={routingMode} onChange={event => changeRouting(event.target.value as DiagramRouting)}>
            {routingOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>}
          <ChevronDown size={14} aria-hidden="true" />
        </label>
        </div>
        <div role="group" aria-label="Auto-arrange" className="diagram-group diagram-arrange">
          <span className="tool-heading">Auto-arrange</span>
          <div className="diagram-switch">
            {(['classic', 'circuit', 'controller'] as const).map(mode =>
              <button key={mode} type="button" aria-pressed={(pendingLayout ?? layoutMode) === mode}
                className={(pendingLayout ?? layoutMode) === mode ? 'mode' : ''}
                {...hint(layoutNames[mode], 'Select a layout, then press Apply to move modules.')}
                onClick={() => setPendingLayout(mode === layoutMode ? undefined : mode)}>{layoutNames[mode]}</button>)}
          </div>
          <button type="button" className="apply-layout" data-pending={!!pendingLayout} aria-label="Apply layout"
            {...hint('Apply layout', 'Move modules into the selected layout and fit the diagram. Undo restores their positions.')}
            onClick={applyArrangement}><LayoutGrid size={14}/>Apply</button>
        </div>
        </DiagramSettings>
      </>}
      <DiagramDownloads diagram={props} preview={preview} expanded={expanded} onExporting={setExporting} canvas={canvas} schematic={schematic}
        getPages={!preview && guides.guide.paper !== 'none' ? getPages : undefined} />
      <button className={preview ? 'ml-auto' : ''} aria-label={expanded ? 'Exit full screen' : 'Full screen'}
        {...(expanded ? hint('Exit full screen', 'Return to the workspace.') : hint('Full screen', 'Use the full browser window for the diagram.'))}
        onClick={() => setExpanded(!expanded)}>
        {expanded ? <Minimize2 size={16}/> : <Expand size={16}/>}
      </button>
      {!preview && <div role="group" aria-label="Add hardware" className="hardware-palette">
        {phone ? <p className="phone-add-hint">Tap to configure or drag onto the diagram</p> : <h3 className="hardware-heading">
          <span className="flex flex-col">
            <span className="font-semibold uppercase tracking-wider">Add</span>
            <span className="text-slate-600 dark:text-slate-400">Click or drag</span>
          </span>
          <ArrowRight size={16} aria-hidden="true" />
        </h3>}
        {hardwareGroups.map(group => <div key={group.label} role="group" aria-label={group.label} className="hardware-category">
          <h4>{group.label}</h4>
          {group.kinds.map(kind => <AddButton key={kind} kind={kind} disabled={!available[kind]} canvas={canvas} add={add} />)}
        </div>)}
      </div>}
    </div>
    {splitWarnings.length > 0 && <div role="status" className="flex shrink-0 items-start gap-2 border-b border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
      <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{splitWarnings.length === 1 ? splitWarnings[0].message
        : `${splitWarnings.length} split outputs. ${SPLIT_DATA_WARNING}`}</span>
    </div>}
    {preview ? <SchematicPreview {...props} svgRef={schematic} /> : <>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row"
        onPointerDownCapture={() => { if (phone && tray && tray !== 'select') setTray(undefined); }}>
        <div ref={canvas} tabIndex={-1} data-connecting={connecting || undefined} className={`wiring-canvas relative min-h-0 min-w-0 flex-1 ${simplified ? 'fast-edit' : ''}`} onDoubleClick={e => {
            const target = e.target as HTMLElement;
            if (target.classList?.contains('react-flow__pane')) void flow.zoomIn({ duration: 200 });
          }}>
          {dropNotice && <div role="status" className={`pointer-events-none absolute left-1/2 top-3 z-20 w-max max-w-[94%] -translate-x-1/2 rounded-full border px-3 py-1.5 text-center text-xs font-semibold shadow-lg ${dropNotice.endsWith('failed') ? 'border-amber-300 bg-amber-950/90 text-amber-100' : 'border-sky-300 bg-sky-950/90 text-sky-100'}`}>
            {dropNotice === 'connected' ? 'Cable connected'
              : dropNotice === 'bar-ground-failed' ? 'Use a ground socket and a free negative terminal. Numbered terminals accept one ground jumper each.'
              : dropNotice === 'bar-source-failed' ? 'Connect IN − to the PSU or distribution board negative first.'
              : dropNotice === 'bar-load-failed' ? 'Connect the module’s DC positive input first, then connect its negative input.'
              : dropNotice === 'bar-return-failed' ? 'Use a free negative terminal and a load on the same supply with no other bar return.'
              : dropNotice === 'connect-failed' ? 'Connection unavailable. Check the ports.'
              : dropNotice === 'move-failed' ? 'Cable not moved. Check the connection type, voltage and output.'
              : dropNotice === 'copied' ? 'Copied. Click the canvas and press Cmd/Ctrl+V to paste.'
              : dropNotice === 'copy-failed' ? "Couldn't duplicate one or more modules" : 'Placed nearby to avoid overlap'}
          </div>}
          {!dropNotice && selectedModules.length > 0 && <BulkModuleEdit {...props} selection={selectedModules} />}
          {cable && source && target && <CableInspector key={`${cable.id}:${props.unitSystem}`} project={project} unitSystem={props.unitSystem} edge={cable} source={source.data} target={target.data} nodes={graph.nodes} edges={graph.edges}
            onOutput={pin => applyCableReconnect(cable.id, {
              source: source.id, sourceHandle: `power:${pin}`, target: target.id, targetHandle: cable.targetHandle ?? null,
            })} remove={deleteSelected} close={() => setCableId(undefined)} />}
          <CableRoutingProvider scene={routingScene}>
          <ReactFlow<HardwareNode, CableEdge> edgeTypes={edgeTypes} connectionMode={ConnectionMode.Loose}
            nodes={nodes} edges={edges} nodeTypes={nodeTypes} colorMode={theme}
            defaultViewport={returnViewport} fitViewOptions={fitOptions} minZoom={0.05} maxZoom={2.5} snapToGrid snapGrid={snapGrid}
            nodeDragThreshold={phone ? 0 : 4} nodeClickDistance={4} autoPanOnNodeDrag autoPanSpeed={phone ? 4 : 8}
            selectionKeyCode={connecting ? null : 'Shift'} selectionMode={SelectionMode.Partial}
            multiSelectionKeyCode="Shift" deleteKeyCode={null}
            nodesDraggable={!connecting} nodesConnectable={!selectingModules && !connecting} autoPanOnNodeFocus={false} connectOnClick={!selectingModules && !connecting}
            edgesReconnectable={false}
            onMouseDownCapture={event => {
              // Stop only the downstream mouse gesture used by D3 node dragging/panning;
              // React Flow's separate pointer capture still draws its native Shift box.
              if (event.shiftKey && event.button === 0 && event.target instanceof Element && event.target.closest('.react-flow__pane')) event.stopPropagation();
            }}
            onSelectionStart={() => {
              selectionBeforeBox.current = new Set(boxSelectionRef.current ?? nodes.filter(node => node.selected).map(node => node.id));
              drawingBox.current = true;
              setCableId(undefined);
              select(undefined);
              setFrontId(undefined);
              updateBoxSelection(selectionBeforeBox.current);
            }}
            onSelectionEnd={finishBoxSelection}
            onPointerCancelCapture={() => { if (drawingBox.current) finishBoxSelection(); }}
            onNodesChange={changes => {
              const updates: Record<string, XYPosition> = {};
              const measurements: typeof sizes = {};
              // Clicks and marquee gestures own selection. React Flow also emits
              // select changes before onNodeClick, which would toggle a card twice.
              let moving = false;
              for (const change of changes) {
                if (change.type === 'dimensions' && change.dimensions) {
                  measurements[change.id] = { ...change.dimensions, ports: portLayout(flow.getNode(change.id)?.data) };
                }
                if (change.type === 'position' && change.position && !pinching.current) {
                  // An Option/Alt-drag copies instead of moving: suppress every position
                  // update (including the final dragging:false emitted before drag stop)
                  // and track the snapped drop point with the ghost footprint instead.
                  if (copyDrag.current) {
                    const copy = copyDrag.current;
                    if (change.id === copy.nodeId && !copy.cancelled) {
                      setCopyGhosts(copyTargets(copy, change.position));
                    }
                  } else {
                    updates[change.id] = change.position;
                    moving ||= !!change.dragging;
                  }
                }
              }
              if (Object.keys(measurements).length) setSizes(current => {
                const changed = Object.entries(measurements).some(([id, size]) =>
                  current[id]?.width !== size.width || current[id]?.height !== size.height || current[id]?.ports !== size.ports);
                return changed ? { ...current, ...measurements } : current;
              });
              if (Object.keys(updates).length) {
                if (moving) setDrag(updates);
                else savePositions(updates);
              }
            }}
            onEdgesChange={changes => {
              if (drawingBox.current || boxSelectionRef.current) return;
              for (const change of changes) {
                if (change.type === 'select' && change.selected) inspectCable(change.id);
              }
            }}
            selectNodesOnDrag={false}
            onNodeClick={(event, node) => {
              // Socket taps bubble through the card, but are wiring actions, not requests to edit it.
              if (event.target instanceof Element && event.target.closest('.react-flow__handle.connectable')) return;
              selectModule(node.id, event.shiftKey || (phone && tray === 'select'));
              focusCanvas();
            }}
            onPaneClick={event => {
              pastePoint.current = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false });
              if (dropNotice === 'copied') setDropNotice(undefined);
              if (!event.shiftKey) inspect();
              focusCanvas();
            }}
            onNodeDragStart={phone ? undefined : startMoving}
            onNodeDrag={phone ? startMoving : undefined}
            onNodeDragStop={(_, node) => {
              if (!draggingNode.current) return;
              draggingNode.current = false;
              const copy = copyDrag.current;
              copyDrag.current = undefined;
              setCopyGhosts([]);
              if (!copy || settleCopyDrag(copy, node) !== 'copy') return;
              duplicateAt(copyTargets(copy, node.position));
            }}
            zoomOnDoubleClick={false}
            onEdgeClick={(_, edge) => {
              if (!drawingBox.current && !boxSelectionRef.current) inspectCable(edge.id);
              focusCanvas();
            }}
            onConnectStart={(_, params) => startSocketCableGrab(params)}
            onClickConnectStart={(_, params) => startSocketCableGrab(params)}
            onConnectEnd={finishSocketCableGrab}
            onClickConnectEnd={finishSocketCableGrab}
            isValidConnection={connection => {
              rejectedCable.current = undefined;
              if (boxSelectionRef.current || drawingBox.current) return false;
              const candidate = {
                source: connection.source, target: connection.target,
                sourceHandle: connection.sourceHandle ?? null, targetHandle: connection.targetHandle ?? null,
              };
              const edgeId = reconnectEdgeId.current;
              if (edgeId && reconnectCancelled.current) return false;
              const grabbed = grabbedSocketConnection(candidate);
              const mainsFeeds = props.plan.powerPlan.mains.feeds;
              if (edgeId && (grabbed || !socketCableGrab.current) && validateCableReconnect({
                project, libraries, nodes: graph.nodes, edges: graph.edges, edgeId, connection: grabbed ?? candidate, mainsFeeds,
              })) return true;
              if ((!edgeId || socketCableGrab.current) && connectionAction(project, graph.nodes, candidate, mainsFeeds)) return true;
              // Moving a cable between two outputs (or two inputs) keeps the opposite end.
              rejectedCable.current = grabbed?.sourceHandle?.startsWith(`${grabbed.targetHandle}:`)
                ? { connection: grabbed, edgeId } : { connection: candidate, edgeId: socketCableGrab.current ? undefined : edgeId };
              return false;
            }}
            onReconnectStart={(_, edge) => {
              if (!canReconnectCable(edge, graph.nodes)) return;
              reconnectCancelled.current = false;
              reconnectEdgeId.current = edge.id;
            }}
            onReconnectEnd={(_, edge) => {
              if (reconnectEdgeId.current === edge.id) reconnectEdgeId.current = undefined;
              reconnectCancelled.current = false;
            }}
            onReconnect={(oldEdge, connection) => {
              if (pinching.current || reconnectCancelled.current || reconnectEdgeId.current !== oldEdge.id || boxSelectionRef.current || drawingBox.current) return;
              applyCableReconnect(oldEdge.id, connection);
            }}
            onConnect={connection => {
              if (pinching.current || boxSelectionRef.current || drawingBox.current) return;
              if (reconnectEdgeId.current) {
                if (reconnectCancelled.current) return;
                const grabbed = grabbedSocketConnection(connection);
                if (grabbed && validateCableReconnect({
                  project, libraries, nodes: graph.nodes, edges: graph.edges,
                  edgeId: reconnectEdgeId.current, connection: grabbed,
                  mainsFeeds: props.plan.powerPlan.mains.feeds,
                })) {
                  applyCableReconnect(reconnectEdgeId.current, grabbed);
                  return;
                }
              }
              connectCable(connection);
            }}
          >
            {!simplified && <Background gap={20} size={1.2} color={theme === 'dark' ? '#33465c' : '#c0cfdf'} />}
            {guides.guide.paper !== 'none' && <PageGuides guide={guides.guide} />}
            <Controls showInteractive={false} orientation={phone ? 'horizontal' : 'vertical'} fitViewOptions={fitOptions} />
            {copyGhosts.length > 0 && <ViewportPortal>
              {copyGhosts.map(copyGhost => <div key={copyGhost.node.id} aria-hidden className="pointer-events-none absolute rounded-xl border-2 border-dashed border-sky-400 bg-sky-200/40 dark:bg-sky-800/30"
                style={{
                  left: copyGhost.position.x,
                  top: copyGhost.position.y,
                  width: sizes[copyGhost.node.id]?.width ?? cardWidth(copyGhost.node.data),
                  height: sizes[copyGhost.node.id]?.height ?? fallbackCardHeight(copyGhost.node.data.kind),
                }}>
                <div className="absolute -top-6 left-0 flex items-center gap-1 whitespace-nowrap rounded-md bg-sky-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  <Plus size={11}/>{copyGhost.node.data.label}
                </div>
              </div>)}
            </ViewportPortal>}
          </ReactFlow>
          </CableRoutingProvider>
        </div>
        {selected === 'auto-settings' && <AutoSettingsInspector {...props} close={() => inspect()} />}
        {active && <HardwareInspector key={active.id} {...props} item={active.data} nodes={graph.nodes} close={() => inspect()} remove={canRemoveActive ? deleteSelected : undefined}
          connect={phone && graph.nodes.length > 1 ? () => startCable(active.id) : undefined}
          pwmLead={active.data.kind === 'pwmLed' ? graph.edges.find(e => e.target === active.id && e.data.kind === 'pwm') : undefined}
          injectionFocusRequest={active.data.kind === 'run' && injectionFocusRequest?.runId === active.data.key ? injectionFocusRequest.count : undefined}
          onInjectionFocusHandled={clearInjectionFocusRequest} />}
      </div>
      {phone && tray === 'select' && <p className="py-1 text-center text-xs">Tap modules to select. Tap empty space to clear.</p>}
      <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-200 bg-white px-4 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
        {phone ? <span>Pinch to zoom. Tap a module to edit it or drag to move it.</span> :
          <span className="flex items-center gap-1.5"><Cable size={14}/>Shift-click or Shift-drag to toggle modules · Option/Alt-drag to copy · Cmd/Ctrl+C, click canvas, Cmd/Ctrl+V to paste · Backspace/Delete to remove</span>}
        {canReconnectSelected && <span className="font-medium text-sky-700 dark:text-sky-300">
          {cable?.data.kind === 'power' && (source?.data.kind === 'group' || source?.data.autoGeneratedDistro || source?.data.autoSplitFrom)
            ? 'Drag the source to a free output to move, or an occupied output to swap.'
            : 'Drag either end grip of the selected cable to a compatible socket.'}
        </span>}
        <span>{phone ? 'Choose an in-use output to branch to another strip.' : 'Drag from the same power or data output to another strip to add a branch. Select a cable to move it.'}</span>
        <span className="flex flex-wrap items-center gap-2">
          {Object.entries({
            'DC +': wireColors.power, Data: wireColors.data, 'DC −': wireColors.negative,
            'Common GND': commonGroundColor, Injection: injectionColor,
            ...(project.lightingModules?.length ? { 'Ethernet / Art-Net': wireColors.artnet, DMX: wireColors.dmx, PWM: wireColors.pwm } : {}),
          }).map(([label, color]) => <span key={label} className="inline-flex items-center gap-1 whitespace-nowrap">
            <i className="h-2 w-2 rounded-full" style={{ background: color }} />{label}
          </span>)}
        </span>
        <span>Drag between blue − terminals to bond supplies or distros.</span>
        <span>Powered strips accept injections only from their feeding supply. Unpowered strips can take a compatible spare PSU/distro output at strip end.</span>
        <span className="ml-auto hidden text-slate-500 xl:block">{pendingLayout ? 'Press Apply to move modules' : 'Layout saves with project'}</span>
      </footer>
    </>}
    {clockDialog}
    {recalculating && <RecalculateAutoPower {...props} close={() => setRecalculating(false)} />}
    {fastEdit && pendingRouting && <SwitchDialog title="Switch to Full Detail?"
      reason="Fast Edit uses simple curves to keep large diagrams responsive. Full Detail shows cable labels and lets you choose how wires are drawn."
      close={() => setPendingRouting(undefined)}
      proceed={() => {
        changeRouting(pendingRouting);
        changeDetail(false);
        requestAnimationFrame(() => routingSelect.current?.focus({ preventScroll: true }));
      }}
      detail={{
        title: 'Wire routing',
        content: <fieldset aria-label="Wire routing" className="grid gap-1">
          {routingOptions.map(option => <label key={option.value} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-transparent px-2 font-medium has-[:checked]:border-sky-500 has-[:checked]:bg-white dark:has-[:checked]:bg-slate-900">
            <input type="radio" name="routing" value={option.value} checked={pendingRouting === option.value}
              onChange={() => setPendingRouting(option.value)} className="accent-sky-600" />
            {option.label}
            <svg aria-hidden="true" viewBox="0 0 52 32" className="ml-auto h-7 w-12 text-sky-600 dark:text-sky-400">
              <path d={option.path} stroke="currentColor" strokeWidth="2" fill="none" />
              <circle cx="5" cy="4" r="3" fill="currentColor" /><circle cx="47" cy="28" r="3" fill="currentColor" />
            </svg>
          </label>)}
        </fieldset>,
      }} />}
  </div>;
}

export function WiringDiagramView(props: DiagramProps) {
  return <ReactFlowProvider key={props.project.id}><Editor {...props}/></ReactFlowProvider>;
}
