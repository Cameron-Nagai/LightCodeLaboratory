import { createContext, useContext, useId, useLayoutEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { BaseEdge, getBezierPath, Position, type EdgeProps } from '@xyflow/react';
import { Trash2, X } from 'lucide-react';
import { returnPatch } from '../../engine/busBar';
import { groundLabel } from '../../engine/groundLinks';
import { CableGauge, CableLength, PwmLeadReading } from './CableFields';
import { useWorkspaceStore } from '../../store/useAppStore';
import type { Project, UnitSystem } from '../../types/models';
import { canDisconnectCable, injectionColor, wireColors, type CableEdge, type HardwareNode } from './editorGraph';
import { returnKey, returnSourceKinds } from './dcReturns';
import { autoOutputLimit } from './reconnectCable';
import { injectionPairOffsets, routeCable, ROUTING_BLOCKED_MESSAGE, RoutingSceneContext } from './wireRouting';

export const CableBadgeLayerContext = createContext<SVGSVGElement | null>(null);

export function CablePath(props: EdgeProps<CableEdge>) {
  const { sourceX, targetX, sourceY, targetY, sourcePosition, targetPosition, label, style, selected, data } = props;
  const routing = useContext(RoutingSceneContext);
  const badgeLayer = useContext(CableBadgeLayerContext);
  const [hovered, setHovered] = useState(false);
  const crossingMask = useId();
  const negative = data.kind === 'negative';
  const top = targetPosition === Position.Top;
  const gndSource = props.sourceHandleId === 'gnd' || props.sourceHandleId?.startsWith('gnd:');
  const shift = negative && !gndSource ? 9 : 0;
  const shiftX = top ? shift : 0;
  const shiftY = top ? 0 : shift;
  const laneBias = negative && (data.pairedSource || data.pairedStepDown) ? 1 : data.dcGroundBond ? 2 : 0;
  // Board feeds and injections share a socket with their return, unlike custom grounds.
  const boardOutput = props.source.startsWith('distro:') || props.source.startsWith('receiver:')
    || (props.source.startsWith('controller:') && props.target.startsWith('run:'));
  const pairable = data.injectionKey !== undefined || data.primaryInjection
    || (boardOutput && sourcePosition === Position.Bottom && top);
  const pairRole = negative && !gndSource && data.pairedSource === props.source && !data.pairedStepDown && !data.openReturn && pairable
    ? 'negative' as const
    : data.kind === 'power' && pairable ? 'positive' as const : undefined;
  const pairReturnKey = pairRole ? data.returnKey ?? (!negative ? returnKey(props.target, data.injectionKey) : undefined) : undefined;
  const injectionPairKey = pairRole ? JSON.stringify([props.source, props.target, props.sourceHandleId ?? null, props.targetHandleId ?? null, pairReturnKey ?? null]) : undefined;
  // Paired negatives ride the right-side perpendicular of each stub direction; other
  // cables keep the legacy axis-aligned shift (and classic mode stays unchanged).
  const pairOffsets = pairRole === 'negative' && routing.mode !== 'classic' ? injectionPairOffsets(sourcePosition, targetPosition) : undefined;
  const srcOff = pairOffsets?.source ?? { x: shiftX, y: shiftY };
  const tgtOff = pairOffsets?.target ?? { x: shiftX, y: shiftY };
  const request = useMemo(() => ({
    sourceX: sourceX + srcOff.x,
    sourceY: sourceY + srcOff.y,
    targetX: targetX + tgtOff.x,
    targetY: targetY + tgtOff.y,
    sourcePosition,
    targetPosition,
    sourceId: props.source,
    targetId: props.target,
    edgeId: props.id,
    laneBias,
    injectionPairKey,
    injectionPairRole: pairRole,
    isData: data.kind === 'data' || data.kind === 'rj45' || data.kind === 'artnet' || data.kind === 'dmx',
    isDmx: data.kind === 'dmx',
  }), [sourceX, sourceY, targetX, targetY, srcOff.x, srcOff.y, tgtOff.x, tgtOff.y, sourcePosition, targetPosition, props.source, props.target, props.id, laneBias, injectionPairKey, pairRole, data.kind]);
  useLayoutEffect(() => routing.mode === 'classic' ? undefined : routing.register?.(request), [routing.mode, routing.register, request]);
  const routed = routing.mode === 'classic' ? undefined : routing.routes?.get(props.id) ?? routeCable({ ...request, obstacles: routing.obstacles, mode: routing.mode });
  if (routed?.broken) {
    return <g role="img" aria-label={ROUTING_BLOCKED_MESSAGE}>
      <title>{ROUTING_BLOCKED_MESSAGE}</title>
      <BaseEdge id={props.id} path={routed.path} style={{ ...style, strokeDasharray: '6 4' }} interactionWidth={props.interactionWidth} />
    </g>;
  }
  if (data.dcGroundBond || data.controllerGroundPort || data.groundLink) {
    if (routed) return <BaseEdge id={props.id} path={routed.path} style={style} interactionWidth={props.interactionWidth} />;
    // Nearby spans curve to different depths so overlapping bonds stay distinct;
    // cross-tier routes detour around the lower card on a trunk left of both ends.
    const busY = Math.max(sourceY, targetY) + 28;
    const upper = sourceY < targetY ? [sourceX, sourceY] : [targetX, targetY];
    const lower = sourceY < targetY ? [targetX, targetY] : [sourceX, sourceY];
    const trunkX = Math.min(upper[0], lower[0]) - 24;
    const arcY = Math.max(sourceY, targetY) + 34 + Math.min(56, Math.abs(sourceX - targetX) / 12);
    const path = Math.abs(sourceY - targetY) < 20
      ? `M${sourceX},${sourceY} C${sourceX},${arcY} ${targetX},${arcY} ${targetX},${targetY}`
      : `M${upper[0]},${upper[1]} v14 H${trunkX} V${busY} H${lower[0]} V${lower[1]}`;
    return <BaseEdge id={props.id} path={path} style={style} interactionWidth={props.interactionWidth} />;
  }
  // A short straight tail keeps gauge badges aligned at the destination, away from crossings.
  const right = targetPosition === Position.Right;
  const tail = top ? 32 : Math.abs(sourceY - targetY) < 10 && sourceX < targetX ? (targetX - sourceX) / 2 : 32;
  const x = targetX + (top ? 0 : right ? tail : -tail) + tgtOff.x;
  const y = targetY - (top ? tail : 0) + tgtOff.y;
  const color = data.kind === 'power' && (data.injectionKey !== undefined || data.primaryInjection) ? injectionColor : wireColors[data.kind];
  const lines = negative ? [] : [label, data.lengthLabel, data.kind === 'data' && data.feedWarning ? 'Noise risk' : data.currentLabel].filter(Boolean);
  const warning = data.openReturn ? 'Open return' : data.feedWarning ?? data.inputWire?.warning;
  const compact = lines.length === 3;
  const width = 46;
  const height = lines.length > 1 ? 26 : 15;
  const endX = targetX + tgtOff.x;
  const endY = targetY + tgtOff.y;
  const path = routed?.path ?? `${getBezierPath({ ...props, sourceX: sourceX + srcOff.x, sourceY: sourceY + srcOff.y, targetX: x, targetY: y })[0]} L${endX},${endY}`;
  // Keep the same hit area and paired wire offsets, but skip the SVG label portal.
  if (routing.fastEdit && !selected && !warning) {
    return <BaseEdge path={path} style={style} interactionWidth={props.interactionWidth} />;
  }
  const badgeX = routed?.badge.x ?? x;
  const badgeY = routed ? routed.badge.y : y + (top ? 5 : 0);
  const crossings = routed?.crossings;
  const maskBounds = crossings?.length ? {
    x: Math.min(...routed!.points.map((point) => point.x)) - 40,
    y: Math.min(...routed!.points.map((point) => point.y)) - 40,
    width: Math.max(...routed!.points.map((point) => point.x)) - Math.min(...routed!.points.map((point) => point.x)) + 80,
    height: Math.max(...routed!.points.map((point) => point.y)) - Math.min(...routed!.points.map((point) => point.y)) + 80,
  } : undefined;
  return <g onMouseEnter={lines.length ? () => setHovered(true) : undefined} onMouseLeave={() => setHovered(false)}>
    {maskBounds && <mask id={crossingMask} maskUnits="userSpaceOnUse" {...maskBounds}>
      <rect {...maskBounds} fill="white" />
      {crossings!.map((point, index) => <circle key={index} cx={point.x} cy={point.y} r={4} fill="black" />)}
    </mask>}
    <BaseEdge path={path} style={style} interactionWidth={props.interactionWidth}
      mask={maskBounds ? `url(#${crossingMask})` : undefined} />
    {negative && <>
      <text x={sourceX + srcOff.x + (top ? 3 : 4)} y={sourceY + srcOff.y + (top ? 12 : -4)} fontSize="9" fontWeight="700" fill={color} textAnchor="middle">−</text>
      <text x={endX + (top ? 3 : -4)} y={endY + (top ? -5 : 10)} fontSize="9" fontWeight="700" fill={color} textAnchor="middle">−</text>
    </>}
    {data.kind === 'power' && <>
      <text x={sourceX + (top ? -4 : 5)} y={sourceY + (top ? 12 : -4)} fontSize="9" fontWeight="700" fill={color} textAnchor="middle">+</text>
      <text x={endX + (top ? -4 : 5)} y={endY + (top ? -5 : 10)} fontSize="9" fontWeight="700" fill={color} textAnchor="middle">+</text>
    </>}
    {!negative && data.openReturn && <g transform={`translate(${endX + (top ? 10 : 0)},${endY + (top ? 0 : -10)})`}>
      <circle r="6" fill="#f59e0b" />
      <text y="3" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#fff">−</text>
    </g>}
    {/* The portal keeps clicks on this edge while drawing the badge above every cable. */}
    {badgeLayer && lines.length > 0 && createPortal(
      <g className="cable-badge nodrag nopan" data-edge-id={props.id} transform={`translate(${badgeX},${badgeY})`}>
        {warning && <title>{warning}</title>}
        <rect x={-width / 2} y={-height / 2} width={width} height={height} rx="5" stroke={warning ? '#d97706' : color}
          strokeWidth={warning ? 1.75 : 1} strokeOpacity={warning || selected || hovered ? 1 : 0.45} />
        {lines.map((text, i) => <text key={i} y={(compact ? 2.6 : 3.2) + (i - (lines.length - 1) / 2) * (compact ? 8 : 11)} textAnchor="middle"
          fontFamily="monospace" fontSize={compact ? 8 : 9.5} fontWeight={i ? '400' : '600'}
          textLength={String(text).length > 7 ? 40 : undefined} lengthAdjust="spacingAndGlyphs">{text}</text>)}
      </g>, badgeLayer,
    )}
  </g>;
}

interface Props {
  project: Project;
  unitSystem: UnitSystem;
  edge: CableEdge;
  source: HardwareNode['data'];
  target: HardwareNode['data'];
  nodes?: HardwareNode[];
  edges?: CableEdge[];
  onOutput?: (pin: number) => void;
  remove: () => void;
  close: () => void;
}

export function CableInspector({ project, unitSystem, edge, source, target, nodes, edges, onOutput, remove, close }: Props) {
  const store = useWorkspaceStore().getState();
  const cable = edge.data;
  const wire = cable.inputWire;
  const estimate = cable.estimate;
  const run = cable.kind === 'power' && cable.runFeed ? project.runs.find(r => r.id === cable.runFeed) : undefined;
  const canRemove = canDisconnectCable(target, cable);
  const limit = cable.kind === 'power' ? autoOutputLimit(source) : 0;
  const negative = cable.kind === 'negative';
  const editable = !negative || cable.pairedSource !== edge.source;
  const tap = target.injectionTaps?.find((candidate) => candidate.key === cable.injectionKey);
  const injectionLocation = tap ? `${tap.distance} from strip start` : `pixel ${cable.injectionPixel}`;
  const description = negative
    ? cable.groundLink ? `Ground jumper · ${groundLabel(cable.groundLink.sourceHandle)} to ${groundLabel(cable.groundLink.targetHandle)}`
    : cable.controllerGroundPort ? `Ground only · ${cable.output ? `Negative ${cable.output}` : 'Common GND'} to GND ${cable.controllerGroundPort}`
    : cable.pixelSignalGround ? `Pixel signal ground · GND ${cable.output}`
    : cable.dcGroundBond ? (cable.dcGroundBond.automatic ? 'Automatic DC ground bridge' : 'Manual DC ground bond')
    : cable.groundControllerId ? 'Controller signal ground' : cable.injectionKey !== undefined ? `Negative return · injection at ${injectionLocation}` : cable.primaryInjection ? 'Negative return · primary end injection' : 'Negative return'
    : cable.injectionKey !== undefined ? `Injection at ${injectionLocation}`
    : cable.primaryInjection ? `Power input via end injection · Output ${cable.output}`
    : cable.signalInput ? edge.label
    : cable.kind === 'rj45' ? `RJ45 ${cable.output} · Cat cable` : cable.kind === 'data' ? `Data · Port ${cable.output}` : cable.kind === 'ac' ? 'AC mains' : `Power · Output ${cable.output}`;
  const retKey = cable.pairedStepDown || target.barPolarity ? undefined : cable.returnKey ?? (!negative && cable.kind === 'power' ? returnKey(edge.target, cable.injectionKey) : undefined);
  const retOverride = retKey ? project.dcReturns?.[retKey] : undefined;
  const activeBar = retKey && edges?.find(e => e.data.barReturn && e.data.returnKey === retKey);
  const retValue = !retKey ? '' : activeBar ? activeBar.source : retOverride === undefined ? 'follow' : retOverride === null ? 'off' : retOverride;
  const returnSources = (nodes ?? []).flatMap(({ id, data }) => {
    if (!retKey || !returnSourceKinds.includes(data.kind) || id === edge.target) return [];
    let pin: number | undefined;
    if (data.barPolarity) {
      if (!data.barInputs?.includes(retKey)) return [];
      pin = activeBar && activeBar.source === id ? activeBar.data.barReturn?.pin : undefined;
      if (!pin) {
        pin = 1;
        while (data.usedOutputs?.includes(pin)) pin++;
      }
      if (pin > (data.injectionOutputLimit ?? 0)) return [];
    }
    return [{ id, label: data.label || id, terminal: pin ? { id: data.key, pin } : undefined }];
  });
  function setReturn(value: string) {
    if (!retKey) return;
    const terminal = returnSources.find(n => n.id === value)?.terminal;
    const override = value === 'follow' || terminal ? undefined : value === 'off' ? null : value;
    store.updateProject(project.id, returnPatch(project, retKey, override, terminal));
  }
  return <div aria-label="Cable properties" role="region" className="absolute inset-x-2 top-2 z-10 mx-auto flex w-fit max-w-[96%] flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-xl dark:border-slate-600 dark:bg-slate-900">
    <div className="min-w-0">
      <div className="font-semibold" style={{ color: cable.kind === 'power' && (cable.injectionKey !== undefined || cable.primaryInjection) ? injectionColor : wireColors[cable.kind] }}>{description}</div>
      <div className="max-w-72 truncate">{source.label} {cable.dcGroundBond ? '↔' : '→'} {target.label}</div>
      {cable.kind === 'data' && cable.feedWarning && <p className="mt-1 max-w-72 text-amber-700 dark:text-amber-300">{cable.feedWarning}</p>}
      {run && !negative && cable.injectionKey === undefined && target.injectionTaps?.some((tap) => tap.connected) && !run.powerFromRunId &&
        <div className="text-[10px] text-amber-600">Removing the main feed disconnects its injections too.</div>}
      {cable.pairedStepDown && <div className="max-w-52 text-[10px] text-slate-500">+ and − are wired as a pair. Disconnect the positive lead to remove both.</div>}
    </div>
    {limit > 0 && onOutput && <label className="flex flex-col gap-1 font-medium">
      Source output
      <select className="w-52 rounded-md border border-slate-300 bg-white p-2 dark:border-slate-600 dark:bg-slate-800"
        value={cable.output} onChange={event => onOutput(Number(event.target.value))}>
        {Array.from({ length: limit }, (_, i) => {
          const pin = i + 1;
          const other = edges?.find(e => e.source === edge.source && e.data.kind === 'power' && e.data.output === pin);
          const name = nodes?.find(n => n.id === other?.target)?.data.label;
          return <option key={pin} value={pin}>{pin} · {pin === cable.output ? 'Current' : other
            ? `Swap with ${name || other.target}${other.data.injectionKey !== undefined ? ' (injection)' : ''}` : 'Free'}</option>;
        })}
      </select>
    </label>}
    {retKey && !cable.groundControllerId && <label className="flex flex-col gap-1 font-medium">
      Negative return
      <select aria-label="Negative return" className="w-44 rounded-md border border-slate-300 bg-white p-2 dark:border-slate-600 dark:bg-slate-800"
        value={retValue} onChange={event => setReturn(event.target.value)}>
        <option value="follow">Follow +</option>
        {returnSources.map(n => <option key={n.id} value={n.id}>{n.label}{n.terminal && ` · -${n.terminal.pin}`}</option>)}
        {typeof retOverride === 'string' && !returnSources.some(n => n.id === retOverride) &&
          <option value={retOverride}>Missing device</option>}
        <option value="off">Disconnected</option>
      </select>
    </label>}
    {retKey && !activeBar && retValue !== 'follow' && <div className="max-w-52 text-[10px] text-slate-500">Custom returns are diagram-only — verify a common DC reference in the actual install.</div>}
    {editable && <label className="flex flex-col gap-1 font-medium">
      {cable.kind === 'pwm' ? 'PWM lead length' : 'Cable length'} ({unitSystem === 'imperial' ? 'ft' : 'm'})
      <CableLength edge={edge} project={project} run={run} unitSystem={unitSystem}
        className="w-32 rounded-md border border-slate-300 bg-white p-2 dark:border-slate-600 dark:bg-slate-800" />
    </label>}
    {editable && cable.kind !== 'rj45' && cable.kind !== 'artnet' && cable.kind !== 'dmx' && <CableGauge edge={edge} project={project} run={run}
      className="rounded-md border border-slate-300 bg-white p-2 dark:border-slate-600 dark:bg-slate-800" />}
    {run && (estimate || cable.feedWarning) && <div className="max-w-56 text-[11px] tabular-nums">
      {estimate && <>
        <div>{Math.abs(estimate.amps).toFixed(2)} A{estimate.amps < 0 ? ' reverse' : ''} &middot; {estimate.fuse.recommendedAmps} A fuse</div>
        <div>{estimate.wire.feedDropVolts.toFixed(3)} V drop &middot; {estimate.endVoltage >= 0 ? `${estimate.endVoltage.toFixed(2)} V at terminal` : 'Voltage out of range'}</div>
      </>}
      {cable.feedWarning && <div className="text-amber-700 dark:text-amber-300">{cable.feedWarning}</div>}
    </div>}
    {cable.kind === 'pwm' ? <PwmLeadReading edge={edge} /> : wire && <div className="max-w-52 text-[11px] tabular-nums">
      <div>{wire.amps.toFixed(2)} A · {Number(wire.limitPercent.toFixed(2))}% max drop</div>
      {wire.drop !== undefined && <div>{wire.drop.toFixed(3)} V drop ({wire.dropPercent?.toFixed(2)}%)</div>}
      {wire.warning ? <div className="text-amber-700 dark:text-amber-300">{wire.warning}</div>
        : !wire.amps ? <div>{target.kind === 'stepDown' ? 'No estimated converter load.' : target.kind === 'distro' ? 'No estimated distro load.' : 'No pixel load. Board logic draw is not estimated.'}</div>
        : cable.explicitMeters === undefined ? <div>Enter one-way length for automatic wire sizing.</div> : null}
    </div>}
    {canRemove ? <button className="flex items-center gap-1 rounded-md bg-red-50 p-2 font-semibold text-red-600 dark:bg-red-950 dark:text-red-300" onClick={remove}>
      <Trash2 size={14}/>Delete cable
    </button> : target.autoStepDownHardware || (target.kind === 'receiver' && cable.pairedStepDown)
      ? <span className="max-w-48 text-[10px] text-slate-500">Change Automatic Step Downs in Project Setup.</span>
      : cable.pairedStepDown
      ? <span className="max-w-48 text-[10px] text-slate-500">Disconnect the positive lead to remove both.</span>
      : cable.dcGroundBond?.automatic
      ? <span className="max-w-48 text-[10px] text-slate-500">Change the common DC grounding topology in Power Plan to remove this bridge.</span>
      : target.autoGeneratedDistro
        ? <span className="max-w-48 text-[10px] text-slate-500">This feed is part of the automatic distro plan.</span>
        : <span className="max-w-48 text-[10px] text-slate-500">This feed is part of the automatic distro split.</span>}
    <button aria-label="Close cable properties" onClick={close}><X size={15}/></button>
  </div>;
}
