import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef } from 'react';
import { BaseEdge, getBezierPath, Position, type EdgeProps } from '@xyflow/react';
import { Trash2, X } from 'lucide-react';
import { WIRE_SPECS } from '../../engine/constants';
import { feetToMeters, metersToFeet } from '../../engine/units';
import { useWorkspaceStore } from '../../store/useAppStore';
import type { Project, UnitSystem } from '../../types/models';
import { canDisconnectCable, injectionColor, wireColors, type CableEdge, type HardwareNode } from './editorGraph';
import { returnKey, returnSourceKinds } from './dcReturns';
import { injectionPairOffsets, routeCable, ROUTING_BLOCKED_MESSAGE, RoutingSceneContext } from './wireRouting';

export function CablePath(props: EdgeProps<CableEdge>) {
  const { sourceX, targetX, sourceY, targetY, sourcePosition, targetPosition, label, style, selected, data } = props;
  const routing = useContext(RoutingSceneContext);
  const crossingMask = useId();
  const negative = data.kind === 'negative';
  const top = targetPosition === Position.Top;
  const gndSource = props.sourceHandleId === 'gnd' || props.sourceHandleId?.startsWith('gnd:');
  const shift = negative && !gndSource ? 9 : 0;
  const shiftX = top ? shift : 0;
  const shiftY = top ? 0 : shift;
  const laneBias = negative && (data.pairedSource || data.pairedStepDown) ? 1 : data.dcGroundBond ? 2 : 0;
  // Board feeds and injections share a socket with their return, unlike custom grounds.
  const pairable = data.injectionKey !== undefined || data.primaryInjection
    || ((props.source.startsWith('distro:') || props.source.startsWith('receiver:')) && sourcePosition === Position.Bottom && top);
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
    obstacles: routing.obstacles,
    edgeId: props.id,
    laneBias,
    injectionPairKey,
    injectionPairRole: pairRole,
    isData: data.kind === 'data' || data.kind === 'rj45',
  }), [sourceX, sourceY, targetX, targetY, srcOff.x, srcOff.y, tgtOff.x, tgtOff.y, sourcePosition, targetPosition, props.source, props.target, props.id, routing.obstacles, laneBias, injectionPairKey, pairRole, data.kind]);
  useLayoutEffect(() => routing.mode === 'classic' ? undefined : routing.register?.(request), [routing.mode, routing.register, request]);
  const routed = routing.mode === 'classic' ? undefined : routing.routes?.get(props.id) ?? routeCable({ ...request, mode: routing.mode });
  if (routed?.broken) {
    return <g role="img" aria-label={ROUTING_BLOCKED_MESSAGE}>
      <title>{ROUTING_BLOCKED_MESSAGE}</title>
      <BaseEdge id={props.id} path={routed.path} style={{ ...style, strokeDasharray: '6 4' }} interactionWidth={props.interactionWidth} />
    </g>;
  }
  if (routed && data.dcGroundBond) return <BaseEdge id={props.id} path={routed.path} style={style} interactionWidth={props.interactionWidth} />;
  if (data.dcGroundBond) {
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
  const [curve] = getBezierPath({ ...props, sourceX: sourceX + srcOff.x, sourceY: sourceY + srcOff.y, targetX: x, targetY: y });
  const color = data.kind === 'power' && (data.injectionKey !== undefined || data.primaryInjection) ? injectionColor : wireColors[data.kind];
  const lines = negative ? [] : [label, data.lengthLabel].filter(Boolean);
  const width = 46;
  const height = lines.length === 2 ? 26 : 15;
  const endX = targetX + tgtOff.x;
  const endY = targetY + tgtOff.y;
  const path = routed?.path ?? `${curve} L${endX},${endY}`;
  const badgeX = routed?.badge.x ?? x;
  const badgeY = routed ? routed.badge.y : y + (top ? 5 : 0);
  const crossings = routed?.crossings;
  const maskBounds = crossings?.length ? {
    x: Math.min(...routed!.points.map((point) => point.x)) - 40,
    y: Math.min(...routed!.points.map((point) => point.y)) - 40,
    width: Math.max(...routed!.points.map((point) => point.x)) - Math.min(...routed!.points.map((point) => point.x)) + 80,
    height: Math.max(...routed!.points.map((point) => point.y)) - Math.min(...routed!.points.map((point) => point.y)) + 80,
  } : undefined;
  return <>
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
    {lines.length > 0 && <g className="cable-badge" transform={`translate(${badgeX},${badgeY})`}>
      <rect x={-width / 2} y={-height / 2} width={width} height={height} rx="5" stroke={color} strokeOpacity={selected ? 1 : 0.45} />
      {lines.map((text, i) => <text key={i} y={3.2 + (i - (lines.length - 1) / 2) * 11} textAnchor="middle"
        fontFamily="monospace" fontSize="9.5" fontWeight={i ? '400' : '600'}
        textLength={String(text).length > 7 ? 40 : undefined} lengthAdjust="spacingAndGlyphs">{text}</text>)}
    </g>}
  </>;
}

interface Props {
  project: Project;
  unitSystem: UnitSystem;
  edge: CableEdge;
  source: HardwareNode['data'];
  target: HardwareNode['data'];
  nodes?: HardwareNode[];
  remove: () => void;
  close: () => void;
}

export function CableInspector({ project, unitSystem, edge, source, target, nodes, remove, close }: Props) {
  const store = useWorkspaceStore().getState();
  const cable = edge.data;
  const wire = cable.stepDownWire;
  const run = cable.runFeed ? project.runs.find(r => r.id === cable.runFeed) : undefined;
  const imperial = unitSystem === 'imperial';
  const display = (meters: number) => Number((imperial ? metersToFeet(meters) : meters).toFixed(3));
  const lengthInput = useRef<HTMLInputElement>(null);
  const displayedLength = cable.explicitMeters === undefined ? '' : String(display(cable.explicitMeters));
  useEffect(() => {
    const input = lengthInput.current;
    if (input && document.activeElement !== input) input.value = displayedLength;
  }, [displayedLength]);
  function setLength(value: string) {
    const meters = value === '' ? undefined : imperial ? feetToMeters(Number(value)) : Number(value);
    if (meters !== undefined && (!Number.isFinite(meters) || meters < 0)) return;
    if (cable.kind === 'data') {
      store.updateRun(project.id, target.key, { dataWireLengthMeters: meters });
    } else if (run && cable.injectionKey !== undefined) {
      const injectionLengthsMeters = { ...run.injectionLengthsMeters };
      if (meters === undefined) delete injectionLengthsMeters[cable.injectionKey];
      else injectionLengthsMeters[cable.injectionKey] = meters;
      store.updateRun(project.id, run.id, { injectionLengthsMeters });
    } else if (run) {
      store.updateRun(project.id, run.id, { feedWireLengthMeters: meters ?? 0 });
    } else {
      const cableLengthsMeters = { ...project.cableLengthsMeters };
      if (meters === undefined) delete cableLengthsMeters[edge.id];
      else cableLengthsMeters[edge.id] = meters;
      store.updateProject(project.id, { cableLengthsMeters });
    }
  }
  const canRemove = canDisconnectCable(target, cable);
  function setGauge(value: string) {
    if (run) {
      store.updateRun(project.id, run.id, { feedWireGaugeAwg: Number(value) || undefined });
    } else {
      const cableGauges = { ...project.cableGauges };
      if (value) cableGauges[edge.id] = Number(value);
      else delete cableGauges[edge.id];
      store.updateProject(project.id, { cableGauges });
    }
  }
  const negative = cable.kind === 'negative';
  const tap = target.injectionTaps?.find((candidate) => candidate.key === cable.injectionKey);
  const injectionLocation = tap ? `${tap.distance} from strip start` : `pixel ${cable.injectionPixel}`;
  const description = negative
    ? cable.pixelSignalGround ? 'Pixel signal ground'
    : cable.dcGroundBond ? (cable.dcGroundBond.automatic ? 'Automatic DC ground bridge' : 'Manual DC ground bond')
    : cable.groundControllerId ? 'Controller signal ground' : cable.injectionKey !== undefined ? `Negative return · injection at ${injectionLocation}` : cable.primaryInjection ? 'Negative return · primary end injection' : 'Negative return'
    : cable.injectionKey !== undefined ? `Injection at ${injectionLocation}`
    : cable.primaryInjection ? `Power input via end injection · Output ${cable.output}`
    : cable.kind === 'rj45' ? `RJ45 ${cable.output} · Cat cable` : cable.kind === 'data' ? `Data · Port ${cable.output}` : cable.kind === 'ac' ? 'AC mains' : `Power · Output ${cable.output}`;
  const retKey = cable.pairedStepDown ? undefined : cable.returnKey ?? (!negative && cable.kind === 'power' ? returnKey(edge.target, cable.injectionKey) : undefined);
  const retOverride = retKey ? project.dcReturns?.[retKey] : undefined;
  const retValue = !retKey ? '' : retOverride === undefined ? 'follow' : retOverride === null ? 'off' : retOverride;
  const returnSources = (nodes ?? []).filter(n => returnSourceKinds.includes(n.data.kind) && !(n.data.kind === target.kind && n.data.key === target.key));
  function setReturn(value: string) {
    if (!retKey) return;
    const dcReturns = { ...project.dcReturns };
    if (value === 'follow') delete dcReturns[retKey];
    else dcReturns[retKey] = value === 'off' ? null : value;
    store.updateProject(project.id, { dcReturns });
  }
  return <div aria-label="Cable properties" role="region" className="absolute inset-x-2 top-2 z-10 mx-auto flex w-fit max-w-[96%] flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-xl dark:border-slate-600 dark:bg-slate-900">
    <div className="min-w-0">
      <div className="font-semibold" style={{ color: cable.kind === 'power' && (cable.injectionKey !== undefined || cable.primaryInjection) ? injectionColor : wireColors[cable.kind] }}>{description}</div>
      <div className="max-w-72 truncate">{source.label} {cable.dcGroundBond ? '↔' : '→'} {target.label}</div>
      {run && !negative && <div className="mt-1 text-[10px] text-slate-500">Gauge applies to all feeds on this run.</div>}
      {run && !negative && cable.injectionKey === undefined && target.injectionTaps?.some((tap) => tap.connected) && !run.powerFromRunId &&
        <div className="text-[10px] text-amber-600">Removing the main feed disconnects its injections too.</div>}
      {cable.pairedStepDown && <div className="max-w-52 text-[10px] text-slate-500">+ and − are wired as a pair. Disconnect the positive lead to remove both.</div>}
    </div>
    {retKey && !cable.groundControllerId && <label className="flex flex-col gap-1 font-medium">
      Negative return
      <select aria-label="Negative return" className="w-44 rounded-md border border-slate-300 bg-white p-2 dark:border-slate-600 dark:bg-slate-800"
        value={retValue} onChange={event => setReturn(event.target.value)}>
        <option value="follow">Follow +</option>
        {returnSources.map(n => <option key={n.id} value={n.id}>{n.data.label || n.id}</option>)}
        {typeof retOverride === 'string' && !returnSources.some(n => n.id === retOverride) &&
          <option value={retOverride}>Missing device</option>}
        <option value="off">Disconnected</option>
      </select>
    </label>}
    {retKey && retValue !== 'follow' && <div className="max-w-52 text-[10px] text-slate-500">Custom returns are diagram-only — verify a common DC reference in the actual install.</div>}
    {!negative && <label className="flex flex-col gap-1 font-medium">
      Cable length ({imperial ? 'ft' : 'm'})
      <input type="number" step="any" min="0" className="w-32 rounded-md border border-slate-300 bg-white p-2 dark:border-slate-600 dark:bg-slate-800"
        ref={lengthInput}
        defaultValue={displayedLength}
        placeholder={cable.inheritedMeters === undefined ? 'Not set' : `Feed: ${display(cable.inheritedMeters)}`}
        onChange={event => setLength(event.target.value)}
        onBlur={event => { event.target.value = displayedLength; }} />
    </label>}
    {!negative && cable.kind !== 'rj45' && <select aria-label="Cable gauge" className="rounded-md border border-slate-300 bg-white p-2 dark:border-slate-600 dark:bg-slate-800"
      value={(run ? run.feedWireGaugeAwg : project.cableGauges?.[edge.id]) ?? ''} onChange={event => setGauge(event.target.value)}>
      <option value="">{wire ? wire.autoAwg ? `Auto · ${wire.autoAwg} AWG` : 'Auto' : run ? `Auto · ${cable.gauge} AWG` : 'Set AWG'}</option>
      {(run ? WIRE_SPECS.map(w => w.awg) : Array.from({ length: 32 }, (_, i) => i + 1)).map(awg => <option key={awg} value={awg}>{awg} AWG</option>)}
    </select>}
    {wire && <div className="max-w-52 text-[11px] tabular-nums">
      <div>{wire.amps.toFixed(2)} A · {wire.limitPercent}% max drop</div>
      {wire.drop !== undefined && <div>{wire.drop.toFixed(3)} V drop ({wire.dropPercent?.toFixed(2)}%)</div>}
      {wire.warning ? <div className="text-amber-700 dark:text-amber-300">{wire.warning}</div>
        : !wire.amps ? <div>{target.kind === 'stepDown' ? 'No estimated converter load.' : 'No pixel load. Board logic draw is not estimated.'}</div>
        : cable.explicitMeters === undefined ? <div>Enter one-way length for Auto AWG.</div> : null}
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
