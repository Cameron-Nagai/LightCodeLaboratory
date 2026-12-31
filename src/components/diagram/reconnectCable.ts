import type { Connection } from '@xyflow/react';
import { calculateProjectPlan } from '../../engine';
import { capturePowerOverride, outputKey } from '../../engine/autoOutputPins';
import type { MainsFeed } from '../../engine/mains';
import type { StorageRepository } from '../../data/repository';
import { createAppStore } from '../../store/useAppStore';
import type { Libraries, Project, UnitSystem } from '../../types/models';
import type { SenderPatch } from '../controllers/senderChoices';
import {
  canDisconnectCable, connectionAction, disconnectCable, editorGraph,
  type ApproveNormalMode, type CableEdge, type DiagramProps, type HardwareNode,
} from './editorGraph';
import { returnKey, RUN_GROUND_INPUT } from './dcReturns';

export interface CableReconnectInput {
  project: Project;
  libraries: Libraries;
  unitSystem: UnitSystem;
  nodes: HardwareNode[];
  edges: CableEdge[];
  edgeId: string;
  connection: Connection;
  mainsFeeds?: readonly MainsFeed[];
}

export interface PreparedCableReconnect {
  edge: CableEdge;
  changedEnd: 'source' | 'target';
  targetChanged: boolean;
  sameDestination: boolean;
  applyConnection: Connection;
  primaryInjectionSourceMove: boolean;
}

export interface CableReconnectResult {
  patch: Partial<Project>;
  edgeId: string;
  targetId: string;
}

export interface CableSocketGrab {
  edgeId: string;
  nodeId: string;
  handleId: string | null;
  handleType: 'source' | 'target';
}

const handle = (value: string | null | undefined) => value ?? '';

function sameEndpoint(nodeA: string, handleA: string | null | undefined, nodeB: string, handleB: string | null | undefined) {
  return nodeA === nodeB && handle(handleA) === handle(handleB);
}

function independentGround(edge: CableEdge) {
  return edge.data.kind === 'negative' && Boolean(edge.data.dcGroundBond || edge.data.groundControllerId);
}

/** Resolves the drag connection against the canonical edge and normalizes derived returns. */
export function prepareCableReconnect(edges: CableEdge[], edgeId: string, connection: Connection): PreparedCableReconnect | undefined {
  const edge = edges.find(candidate => candidate.id === edgeId);
  if (!edge) return undefined;
  const sourceChanged = !sameEndpoint(edge.source, edge.sourceHandle, connection.source, connection.sourceHandle);
  const targetChanged = !sameEndpoint(edge.target, edge.targetHandle, connection.target, connection.targetHandle);
  if (sourceChanged === targetChanged) return undefined;

  const applyConnection: Connection = {
    source: connection.source,
    target: connection.target,
    sourceHandle: connection.sourceHandle ?? null,
    targetHandle: connection.targetHandle ?? null,
  };
  const sourceHandle = handle(applyConnection.sourceHandle);
  const targetHandle = handle(applyConnection.targetHandle);

  if (edge.data.kind === 'negative') {
    if (edge.data.groundLink) {
      if (![sourceHandle, targetHandle].every(h => /^gnd(?::\d+|-in)?$/.test(h))) return;
    } else if (edge.data.controllerGroundPort) {
      if (!applyConnection.source.startsWith('distro:') || !/^gnd(?::\d+)?$/.test(sourceHandle)
        || !/^(controller|receiver):/.test(applyConnection.target) || !/^gnd:\d+$/.test(targetHandle)) return;
    } else if (edge.data.barReturn?.pin) {
      if (!/^gnd:\d+$/.test(sourceHandle) || !applyConnection.source.startsWith('distro:')) return;
      // A reference lead must not become a load return (or vice versa) on a move.
      const outputGround = /^(controller|receiver):/.test(applyConnection.target) && /^gnd:\d+$/.test(targetHandle);
      if (outputGround) return;
    } else if (edge.data.pixelSignalGround) {
      if (!/^(controller|receiver):/.test(applyConnection.source) || !/^gnd:\d+$/.test(sourceHandle) || targetHandle !== RUN_GROUND_INPUT) return;
    } else if (independentGround(edge)) {
      const expectedTargetHandle = connection.target.startsWith('run:') ? RUN_GROUND_INPUT : 'gnd';
      if (sourceHandle !== 'gnd' || targetHandle !== expectedTargetHandle) return undefined;
    } else {
      // Follow-the-positive returns are rendered from the positive output for routing,
      // but electrically their movable end belongs on a GND terminal.
      if (targetChanged && sourceHandle.startsWith('power:')) applyConnection.sourceHandle = 'gnd';
      if (handle(applyConnection.sourceHandle) !== 'gnd') return undefined;
    }
  } else if (sourceHandle.split(':')[0] !== edge.data.kind) {
    return undefined;
  }

  // Main assignment is persisted, not the derived numbered mains pin. Moving between
  // two pins of the same mains would therefore be a misleading no-op.
  if (edge.data.kind === 'ac' && sourceChanged && connection.source === edge.source) return undefined;

  const primaryInjectionSourceMove = edge.data.kind === 'power' && edge.targetHandle === 'injection:primary' && !targetChanged;
  if (primaryInjectionSourceMove) {
    // Keeping the same feeding end means reconnecting the logical primary input;
    // target moves instead use the exact socket the user dropped onto.
    applyConnection.targetHandle = 'power';
  }

  return {
    edge,
    changedEnd: targetChanged ? 'target' : 'source',
    targetChanged,
    sameDestination: !targetChanged,
    applyConnection,
    primaryInjectionSourceMove,
  };
}

export function autoOutputLimit(source: HardwareNode['data']) {
  if (source.kind === 'group') return source.outputCount ?? 0;
  return source.autoGeneratedDistro || source.autoSplitFrom ? source.injectionOutputLimit ?? 0 : 0;
}

function outputMove(input: Omit<CableReconnectInput, 'unitSystem'>, prepared: PreparedCableReconnect) {
  const { edge, targetChanged } = prepared;
  if (targetChanged || edge.data.kind !== 'power') return;
  const source = input.nodes.find(node => node.id === edge.source)?.data;
  const dest = input.nodes.find(node => node.id === input.connection.source)?.data;
  if (!source || !dest || !autoOutputLimit(source)) return;
  const limit = autoOutputLimit(dest);
  if (!limit) return;
  const output = Number(input.connection.sourceHandle?.match(/^power:(\d+)$/)?.[1]);
  if (!Number.isInteger(output) || output < 1 || output > limit || edge.data.output > autoOutputLimit(source)) return false;
  // There is no unique swap partner at a split. Move only the selected strip feed.
  if (source.kind === 'group' && !source.splitSupply && edge.source === input.connection.source) {
    const shared = (pin: number) => input.edges.filter(e => e.source === edge.source && e.data.kind === 'power' && e.data.output === pin).length > 1;
    if (shared(edge.data.output) || shared(output)) return;
  }
  if (input.connection.source !== edge.source) {
    if (edge.target.startsWith('controller:')) return;
    if (source.kind !== dest.kind || source.autoSplitFrom || dest.autoSplitFrom || !source.voltage || source.voltage !== dest.voltage) return false;
    const movable = (feed: CableEdge) => {
      if (input.nodes.find(node => node.id === feed.target)?.data.autoGeneratedDistro) return true;
      if (!feed.data.runFeed || feed.data.injectionKey !== undefined) return false;
      return !input.edges.some(e => e.data.kind === 'power' && (e.source === feed.target || (e.target === feed.target && e.id !== feed.id)));
    };
    const other = input.edges.find(e => e.source === input.connection.source && e.data.kind === 'power' && e.data.output === output);
    if (!movable(edge) || (other && !movable(other))) return false;
  }
  return output;
}

/** Reordering an automatic feed does not require permission to delete the feed. */
export function canReconnectCable(edge: CableEdge, nodes: HardwareNode[], allowReorder = true): boolean {
  const source = nodes.find(node => node.id === edge.source)?.data;
  const target = nodes.find(node => node.id === edge.target)?.data;
  if (!source || !target) return false;
  if (allowReorder && edge.data.kind === 'power' && autoOutputLimit(source)) return true;
  if (!canDisconnectCable(target, edge.data)) return false;
  if (edge.data.kind !== 'power') return true;
  // A dedicated PSU card represents the distro's own fixed supply input, not a separable cable.
  if (source.kind === 'dedicated') return false;
  // An explicit controller power feed may leave a generated board or a split supply group;
  // every other endpoint on automatic wiring stays fixed.
  const controllerFeed = target.kind === 'controller'
    && !target.autoGeneratedDistro && !target.autoSplitFrom
    && (source.autoGeneratedDistro === true || source.splitSupply === true);
  if (source.autoGeneratedDistro || target.autoGeneratedDistro || source.autoSplitFrom || target.autoSplitFrom || source.splitSupply) {
    return controllerFeed;
  }
  return true;
}

export function cableGrabAtSocket(edges: CableEdge[], nodeId: string | null, handleId: string | null, handleType: 'source' | 'target' | null): CableSocketGrab | undefined {
  if (!nodeId || !handleType) return undefined;
  // A converter output is a shared bus. Drag its socket to add a branch;
  // drag a specific cable endpoint to move an existing branch.
  if (handleType === 'source' && nodeId.startsWith('stepDown:') && handleId === 'power:1') return undefined;
  // Both ends of a ground jumper may be drawn as output sockets in loose mode.
  if (handleType === 'source' && handleId?.startsWith('gnd:')) {
    const ground = edges.find(e => (e.data.groundLink || e.data.controllerGroundPort) && e.target === nodeId && e.targetHandle === handleId);
    if (ground) return { edgeId: ground.id, nodeId, handleId, handleType };
  }
  const matches = edges.filter(edge => handleType === 'source'
    ? edge.source === nodeId && handle(edge.sourceHandle) === handle(handleId)
    : edge.target === nodeId && handle(edge.targetHandle) === handle(handleId));
  // A shared dot starts another branch. Moving a cable requires picking that cable.
  if (handleType === 'source' && matches.filter(edge => edge.data.kind === 'power' || edge.data.kind === 'data' || edge.data.pixelSignalGround).length > 1) return;
  // A supply or board can feed several bars from one shared negative socket.
  if (handleType === 'source' && handleId === 'gnd' && matches.some(edge => edge.data.barReturn || edge.data.controllerGroundPort || edge.data.groundLink)) return;
  const edge = [...matches].sort((a, b) => (
    Number(b.data.pixelSignalGround === true) - Number(a.data.pixelSignalGround === true)
    || Number(a.data.kind === 'negative') - Number(b.data.kind === 'negative')
  ))[0];
  return edge ? { edgeId: edge.id, nodeId, handleId, handleType } : undefined;
}

export function connectionForCableSocketGrab(edges: CableEdge[], grab: CableSocketGrab, connection: Connection): Connection | undefined {
  const edge = edges.find(candidate => candidate.id === grab.edgeId);
  if (!edge) return undefined;
  if (grab.handleType === 'target') {
    if (!sameEndpoint(connection.target, connection.targetHandle, grab.nodeId, grab.handleId)) return undefined;
    return {
      source: edge.source,
      sourceHandle: edge.sourceHandle ?? null,
      target: connection.source,
      targetHandle: connection.sourceHandle ?? null,
    };
  }
  if (!sameEndpoint(connection.source, connection.sourceHandle, grab.nodeId, grab.handleId)) return undefined;
  if ((edge.data.kind === 'data' || edge.data.kind === 'power') && !connection.targetHandle?.startsWith(`${edge.data.kind}:`)) return;
  if ((edge.data.controllerGroundPort || edge.data.groundLink) && grab.nodeId === edge.target) {
    return { source: edge.source, sourceHandle: edge.sourceHandle ?? null, target: connection.target, targetHandle: connection.targetHandle };
  }
  return {
    source: connection.target,
    sourceHandle: connection.targetHandle ?? null,
    target: edge.target,
    targetHandle: edge.targetHandle ?? null,
  };
}

function injectionCable(edge: CableEdge) {
  return edge.data.injectionKey !== undefined || edge.data.primaryInjection === true;
}

function pairedInjectionPositive(edges: CableEdge[], negative: CableEdge) {
  return edges.find(candidate => candidate.data.kind === 'power'
    && candidate.target === negative.target
    && candidate.data.injectionKey === negative.data.injectionKey
    && Boolean(candidate.data.primaryInjection) === Boolean(negative.data.primaryInjection));
}

function pairedInjectionProxy(input: Omit<CableReconnectInput, 'unitSystem'>): { edgeId: string; connection: Connection } | undefined {
  const negative = input.edges.find(candidate => candidate.id === input.edgeId);
  if (!negative || negative.data.kind !== 'negative' || negative.data.barReturn || independentGround(negative) || !injectionCable(negative)) return undefined;
  if (!canReconnectCable(negative, input.nodes)) return undefined;
  const sourceChanged = !sameEndpoint(negative.source, negative.sourceHandle, input.connection.source, input.connection.sourceHandle);
  const targetChanged = !sameEndpoint(negative.target, negative.targetHandle, input.connection.target, input.connection.targetHandle);
  if (sourceChanged === targetChanged) return undefined;
  const positive = pairedInjectionPositive(input.edges, negative);
  if (!positive) return undefined;
  if (targetChanged) {
    const prepared = prepareCableReconnect(input.edges, input.edgeId, input.connection);
    if (!prepared) return undefined;
    return {
      edgeId: positive.id,
      connection: {
        source: positive.source,
        sourceHandle: positive.sourceHandle ?? null,
        target: prepared.applyConnection.target,
        targetHandle: prepared.applyConnection.targetHandle ?? null,
      },
    };
  }
  const droppedSourceHandle = handle(input.connection.sourceHandle);
  if (!droppedSourceHandle.startsWith('power:')) return undefined;
  return {
    edgeId: positive.id,
    connection: {
      source: input.connection.source,
      sourceHandle: droppedSourceHandle,
      target: positive.target,
      targetHandle: positive.targetHandle ?? null,
    },
  };
}

function destinationInputOccupied(edges: CableEdge[], edge: CableEdge, connection: Connection) {
  if (independentGround(edge) || edge.data.groundLink) return false;
  // The strip-end primary input is the same logical feed as the ordinary PWR IN socket;
  // secondary injection handles remain distinct inputs.
  const logicalHandle = (value: string | null | undefined) => {
    const targetHandle = handle(value);
    return targetHandle === 'injection:primary' ? 'power' : targetHandle;
  };
  const targetHandle = logicalHandle(connection.targetHandle);
  const pixelGround = Boolean(edge.data.pixelSignalGround);
  return edges.some(candidate => candidate.id !== edge.id
    && candidate.data.kind === edge.data.kind
    && Boolean(candidate.data.pixelSignalGround) === pixelGround
    && candidate.target === connection.target
    && logicalHandle(candidate.targetHandle) === targetHandle);
}

/**
 * Release only the moving cable. The remaining branches still occupy the source,
 * and the old input must not be pinned again when adding its replacement.
 */
export function reconnectValidationNodes(nodes: HardwareNode[], edges: CableEdge[], edge: CableEdge, connection: Connection): HardwareNode[] {
  const sourceUnchanged = sameEndpoint(edge.source, edge.sourceHandle, connection.source, connection.sourceHandle);
  if (!sourceUnchanged || edge.data.kind === 'negative') return nodes;
  const pin = Number(handle(edge.sourceHandle).split(':')[1]);
  if (!Number.isInteger(pin)) return nodes;
  const exclusive = !edges.some(candidate => candidate.id !== edge.id
    && candidate.data.kind === edge.data.kind
    && candidate.source === edge.source
    && handle(candidate.sourceHandle) === handle(edge.sourceHandle));
  return nodes.map(node => {
    if (node.id === edge.target && node.data.kind === 'run') {
      if (edge.data.kind === 'data') return { ...node, data: { ...node.data, pixelInput: undefined } };
      if (edge.data.kind === 'power' && edge.data.injectionKey === undefined) return { ...node, data: { ...node.data, primaryFeed: undefined } };
    }
    if (!exclusive || node.id !== edge.source) return node;
    const data = { ...node.data };
    if (edge.data.kind === 'ac') {
      if (data.acOutputTargets?.[pin] === edge.target) {
        const acOutputTargets = { ...data.acOutputTargets };
        delete acOutputTargets[pin];
        data.acOutputTargets = acOutputTargets;
      }
    } else if (data.usedOutputs?.includes(pin)) {
      data.usedOutputs = data.usedOutputs.filter(output => output !== pin);
    }
    return { ...node, data };
  });
}

/** Compatibility probe used both for live handle highlighting and final drops. */
export function validateCableReconnect(input: Omit<CableReconnectInput, 'unitSystem'>): boolean {
  const pairedProxy = pairedInjectionProxy(input);
  if (pairedProxy) {
    return validateCableReconnect({ ...input, edgeId: pairedProxy.edgeId, connection: pairedProxy.connection });
  }
  const prepared = prepareCableReconnect(input.edges, input.edgeId, input.connection);
  if (!prepared || !canReconnectCable(prepared.edge, input.nodes)) return false;
  const output = outputMove(input, prepared);
  if (output !== undefined) return Boolean(output);
  if (!canReconnectCable(prepared.edge, input.nodes, false)) return false;
  if (prepared.targetChanged && destinationInputOccupied(input.edges, prepared.edge, input.connection)) return false;
  const source = input.nodes.find(node => node.id === prepared.applyConnection.source)?.data;
  const target = input.nodes.find(node => node.id === prepared.applyConnection.target)?.data;
  if (!source || !target) return false;
  if (prepared.primaryInjectionSourceMove) {
    if ((source.kind !== 'psu' && source.kind !== 'distro')
      || source.injectionSupplyVoltage === undefined
      || source.injectionSupplyVoltage !== target.voltage) return false;
  }
  const nodes = reconnectValidationNodes(input.nodes, input.edges, prepared.edge, input.connection);
  let project = input.project;
  if (prepared.targetChanged || independentGround(prepared.edge) || prepared.edge.data.barReturn?.pin || prepared.edge.data.controllerGroundPort || prepared.edge.data.groundLink) {
    // Moving an input can free chain slots/capacity or break cycles before the new
    // connection is judged. Replay that removal in a disposable workspace only.
    const scratch = createReconnectScratch(input.project, input.libraries);
    const scratchProject = scratch.getState().projects.find(candidate => candidate.id === input.project.id);
    const oldTarget = input.nodes.find(node => node.id === prepared.edge.target)?.data;
    if (!scratchProject || !oldTarget) return false;
    disconnectCable(scratch.getState(), scratchProject, oldTarget, prepared.edge.data, input.mainsFeeds);
    project = scratch.getState().projects.find(candidate => candidate.id === input.project.id) ?? scratchProject;
  }
  return Boolean(connectionAction(project, nodes, prepared.applyConnection, input.mainsFeeds));
}

function canonicalTargetHandle(nodes: HardwareNode[], connection: Connection, fallback: string | null | undefined) {
  const targetHandle = handle(connection.targetHandle ?? fallback);
  const target = nodes.find(node => node.id === connection.target)?.data;
  const firstFeedEndTap = target?.newInjection?.firstFeed && target.injectionTaps?.some((tap) => tap.end && targetHandle === `injection:${String(tap.key)}`);
  if (target?.newInjection?.firstFeed && (targetHandle === 'injection:add' || firstFeedEndTap)) return 'injection:primary';
  if (targetHandle !== 'injection:add') return targetHandle;
  return target?.newInjection?.key === undefined ? targetHandle : `injection:${String(target.newInjection.key)}`;
}

function endpointsMatch(edge: CableEdge, source: string, target: string, sourceHandle: string, targetHandle: string, unorderedGround: boolean) {
  if (edge.data.kind === 'ac') {
    return edge.source === source && edge.target === target && edge.targetHandle === targetHandle;
  }
  if (unorderedGround) {
    const forward = edge.source === source && edge.target === target;
    const reverse = edge.source === target && edge.target === source;
    const edgeTargetHandle = edge.target.startsWith('run:') ? RUN_GROUND_INPUT : 'gnd';
    return (forward || reverse) && edge.sourceHandle === 'gnd' && edge.targetHandle === edgeTargetHandle;
  }
  return edge.source === source && edge.target === target
    && edge.sourceHandle === sourceHandle
    && edge.targetHandle === targetHandle;
}

function oldEndpointDetached(edges: CableEdge[], moved: CableEdge, original: CableEdge, changedEnd: 'source' | 'target') {
  return !edges.some(candidate => {
    if (candidate.id === moved.id || candidate.data.kind !== original.data.kind) return false;
    if (changedEnd === 'source') {
      return candidate.source === original.source
        && candidate.target === original.target
        && candidate.targetHandle === original.targetHandle
        && (original.data.kind === 'ac' || candidate.sourceHandle === original.sourceHandle);
    }
    return candidate.source === original.source
      && candidate.target === original.target
      && candidate.targetHandle === original.targetHandle;
  });
}

function moveKeyedCableMetadata(project: Project, oldEdgeId: string, newEdgeId: string): Project {
  if (oldEdgeId === newEdgeId) return project;
  let next = project;
  const move = <T>(values: Record<string, T> | undefined) => {
    if (!values || values[oldEdgeId] === undefined || values[newEdgeId] !== undefined) return values;
    const copy = { ...values };
    copy[newEdgeId] = copy[oldEdgeId];
    delete copy[oldEdgeId];
    return copy;
  };
  const cableGauges = move(next.cableGauges);
  const cableLengthsMeters = move(next.cableLengthsMeters);
  if (cableGauges !== next.cableGauges || cableLengthsMeters !== next.cableLengthsMeters) {
    next = { ...next, cableGauges, cableLengthsMeters };
  }
  return next;
}

function projectPatch(before: Project, after: Project): Partial<Project> {
  const patch: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    if (key === 'assumptions' || key === 'updatedAt') continue;
    const oldValue = (before as unknown as Record<string, unknown>)[key];
    const newValue = (after as unknown as Record<string, unknown>)[key];
    if (oldValue !== newValue) patch[key] = newValue;
  }
  return patch as Partial<Project>;
}

function scratchRepository(libraries: Libraries, unitSystem: UnitSystem): StorageRepository {
  return {
    loadProjects: () => [],
    saveProjects: () => undefined,
    loadLibraries: () => libraries,
    saveLibraries: () => undefined,
    loadUiPrefs: () => ({ theme: 'light', unitSystem }),
    saveUiPrefs: () => undefined,
  };
}

function createReconnectScratch(project: Project, libraries: Libraries, unitSystem: UnitSystem = 'metric') {
  const scratchSeed: Project = {
    ...project,
    assumptions: { ...project.assumptions, autoMainsEnabled: false },
  };
  const scratch = createAppStore(scratchRepository(libraries, unitSystem));
  scratch.setState({
    projects: [scratchSeed],
    activeProjectId: project.id,
    libraries,
  });
  return scratch;
}

/** Replay the drop against the replacement's real sockets. Commit neither the
 * hardware nor the cable if the requested endpoints no longer match. */
export function hardwareCablePatch({ project, libraries, unitSystem }: DiagramProps, hardware: SenderPatch,
  connection: Connection, previous?: CableEdge): Partial<Project> | undefined {
  let next = { ...project, ...hardware };
  const graphFor = (project: Project) => {
    const plan = calculateProjectPlan(project, libraries);
    return { plan, ...editorGraph({ project, plan, libraries, unitSystem }, { connectionsOnly: true }) };
  };
  let graph = graphFor(next);
  // RJ45 choices already include the selected jack. Data connections still need
  // the ordinary branch freezing, input detachment and cable move logic.
  if (connection.targetHandle === 'data') {
    if (previous && graph.edges.some(edge => edge.id === previous.id)) {
      const result = reconnectCable({ project: next, libraries, unitSystem, nodes: graph.nodes, edges: graph.edges,
        edgeId: previous.id, connection, mainsFeeds: graph.plan.powerPlan.mains.feeds });
      return result && { ...hardware, ...result.patch };
    }
    if (previous && previous.target !== connection.target) return;
    const action = connectionAction(next, graph.nodes, connection, graph.plan.powerPlan.mains.feeds);
    const scratch = createReconnectScratch(next, libraries, unitSystem);
    if (!action || action(scratch.getState()) === false) return;
    next = scratch.getState().projects[0];
    graph = graphFor(next);
  }
  const cable = graph.edges.find(edge => endpointsMatch(edge, connection.source, connection.target,
    handle(connection.sourceHandle), handle(connection.targetHandle), false));
  if (!cable) return;
  if (previous) next = moveKeyedCableMetadata(next, previous.id, cable.id);
  return projectPatch(project, next);
}

function reconnectPairedInjectionNegative(input: CableReconnectInput, proxy: { edgeId: string; connection: Connection }): CableReconnectResult | undefined {
  const positiveResult = reconnectCable({ ...input, edgeId: proxy.edgeId, connection: proxy.connection });
  if (!positiveResult) return undefined;
  let patch = positiveResult.patch;
  let wired: Project = { ...input.project, ...patch };
  const graphFor = (project: Project) => {
    const plan = calculateProjectPlan(project, input.libraries);
    return editorGraph({ project, plan, libraries: input.libraries, unitSystem: input.unitSystem });
  };
  let movedPositive = graphFor(wired).edges.find(candidate => candidate.id === positiveResult.edgeId);
  if (!movedPositive) return undefined;
  const key = movedPositive.data.returnKey ?? returnKey(movedPositive.target, movedPositive.data.injectionKey);
  if (wired.dcReturns?.[key] !== undefined) {
    const dcReturns = { ...wired.dcReturns };
    delete dcReturns[key];
    patch = { ...patch, dcReturns };
    wired = { ...input.project, ...patch };
  }
  const wiredGraph = graphFor(wired);
  movedPositive = wiredGraph.edges.find(candidate => candidate.id === positiveResult.edgeId);
  const movedNegative = movedPositive && wiredGraph.edges.find(candidate => candidate.data.kind === 'negative'
    && candidate.target === movedPositive.target
    && candidate.data.injectionKey === movedPositive.data.injectionKey
    && Boolean(candidate.data.primaryInjection) === Boolean(movedPositive.data.primaryInjection)
    && candidate.data.pairedSource === movedPositive.source);
  if (!movedNegative) return undefined;
  return { patch, edgeId: movedNegative.id, targetId: movedNegative.target };
}

/**
 * Validates and applies a cable move in a disposable workspace, then returns one project
 * patch. The real workspace is never touched by this helper; callers commit patch once.
 */
export function reconnectCable(input: CableReconnectInput, approveNormalMode?: ApproveNormalMode): CableReconnectResult | undefined {
  const pairedProxy = pairedInjectionProxy(input);
  if (pairedProxy) return reconnectPairedInjectionNegative(input, pairedProxy);
  if (!validateCableReconnect(input)) return undefined;
  const prepared = prepareCableReconnect(input.edges, input.edgeId, input.connection);
  if (!prepared) return undefined;
  const { edge } = prepared;
  const output = outputMove(input, prepared);
  if (output) {
    const powerOverride = input.project.powerOverride
      ?? capturePowerOverride(input.project, calculateProjectPlan(input.project, input.libraries).powerPlan);
    const dest = input.connection.source;
    const other = input.edges.find(candidate => candidate.source === dest && candidate.data.kind === 'power'
      && candidate.data.output === output);
    const autoOutputPins = { ...input.project.autoOutputPins };
    if (!input.project.powerOverride) {
      const automatic = new Set(input.nodes.filter(n => autoOutputLimit(n.data)).map(n => n.id));
      for (const feed of input.edges) {
        if (feed.data.kind !== 'power' || !automatic.has(feed.source)) continue;
        autoOutputPins[feed.source] = { ...autoOutputPins[feed.source], [outputKey(feed.target, feed.data.injectionKey)]: feed.data.output };
      }
    }
    const pinAt = (source: string, pin: number, feed?: CableEdge) => {
      const pins = { ...autoOutputPins[source] };
      for (const [key, value] of Object.entries(pins)) if (value === pin) delete pins[key];
      if (feed) pins[outputKey(feed.target, feed.data.injectionKey)] = pin;
      autoOutputPins[source] = pins;
    };
    pinAt(edge.source, edge.data.output, other);
    pinAt(dest, output, edge);
    if (dest === edge.source) {
      const patch: Partial<Project> = { autoOutputPins, powerOverride };
      if (dest.startsWith('distro:') && [edge, other].some(e => e?.target.startsWith('controller:'))) {
        patch.controllers = input.project.controllers.map(controller => {
          if (`distro:${controller.powerDistroInstanceId}` !== dest) return controller;
          const target = `controller:${controller.id}`;
          if (target === edge.target) return { ...controller, distroOutput: output };
          if (target === other?.target) return { ...controller, distroOutput: edge.data.output };
          return controller;
        });
      }
      return { patch, edgeId: edge.id, targetId: edge.target };
    }

    // Moving between modules changes the allocator's feed order. Keep unrelated
    // cables in their current sockets instead of renumbering both modules.
    for (const feed of input.edges) {
      if (feed.data.kind !== 'power' || feed === edge || feed === other) continue;
      if (feed.source !== dest && feed.source !== edge.source) continue;
      autoOutputPins[feed.source][outputKey(feed.target, feed.data.injectionKey)] = feed.data.output;
    }
    const autoFeedSources = { ...input.project.autoFeedSources, [edge.target]: dest };
    if (other) autoFeedSources[other.target] = edge.source;
    let next: Project = { ...input.project, autoOutputPins, autoFeedSources, powerOverride };
    const movedId = JSON.stringify([dest, edge.target, 'power', null]);
    next = moveKeyedCableMetadata(next, edge.id, movedId);
    if (other) next = moveKeyedCableMetadata(next, other.id, JSON.stringify([edge.source, other.target, 'power', null]));
    const plan = calculateProjectPlan(next, input.libraries);
    // Manual overrides may exceed ratings. Validation reports those loads; only
    // reject the move if the planner cannot represent the requested wiring.
    const graph = editorGraph({ project: next, libraries: input.libraries, plan, unitSystem: input.unitSystem });
    const matches = (source: string, pin: number, target: string) => graph.edges.some(e =>
      e.source === source && e.data.kind === 'power' && e.data.output === pin && e.target === target);
    if (!matches(dest, output, edge.target) || (other && !matches(edge.source, edge.data.output, other.target))) return;
    // Keep this placement even if a later length change adds injection taps.
    next.powerOverride = capturePowerOverride(next, plan.powerPlan);
    return { patch: projectPatch(input.project, next), edgeId: movedId, targetId: edge.target };
  }
  const scratch = createReconnectScratch(input.project, input.libraries, input.unitSystem);
  const current = () => scratch.getState().projects.find(project => project.id === input.project.id);
  if (!current()) return undefined;
  const validationNodes = reconnectValidationNodes(input.nodes, input.edges, edge, input.connection);
  const connect = () => {
    const project = current();
    if (!project) return false;
    const action = connectionAction(project, validationNodes, prepared.applyConnection, input.mainsFeeds);
    if (!action) return false;
    return action(scratch.getState(), approveNormalMode) !== false;
  };

  const oldTarget = input.nodes.find(node => node.id === edge.target)?.data;
  if (!oldTarget) return undefined;
  // Ground bonds and numbered returns must release their old assignment even on a source-only move.
  if (prepared.targetChanged || independentGround(edge) || edge.data.barReturn?.pin || edge.data.controllerGroundPort || edge.data.groundLink) {
    const project = current();
    if (!project) return undefined;
    disconnectCable(scratch.getState(), project, oldTarget, edge.data, input.mainsFeeds);
  }
  if (!connect()) return undefined;
  if (prepared.primaryInjectionSourceMove) {
    scratch.getState().updateRun(input.project.id, edge.target.slice(4), { feedPosition: 'end', powerInputAtInjection: true });
  }

  const wired = current();
  if (!wired) return undefined;
  const plan = calculateProjectPlan(wired, input.libraries);
  const graph = editorGraph({ project: wired, plan, libraries: input.libraries, unitSystem: input.unitSystem });
  const unorderedGround = independentGround(edge);
  const expectedSourceHandle = edge.data.kind === 'negative' && edge.data.returnKey && !edge.data.barReturn ? 'gnd' : handle(prepared.applyConnection.sourceHandle);
  const expectedTargetHandle = prepared.targetChanged
    ? canonicalTargetHandle(input.nodes, input.connection, input.connection.targetHandle)
    : handle(edge.targetHandle);
  const moved = graph.edges.find(candidate => candidate.data.kind === edge.data.kind
    && (endpointsMatch(candidate, prepared.applyConnection.source, prepared.applyConnection.target, expectedSourceHandle, expectedTargetHandle, unorderedGround)
      || (edge.data.groundLink && endpointsMatch(candidate, prepared.applyConnection.target, prepared.applyConnection.source, expectedTargetHandle, expectedSourceHandle, false))));
  if (!moved || !oldEndpointDetached(graph.edges, moved, edge, prepared.changedEnd)) return undefined;

  let pairedWired = wired;
  if (edge.data.kind === 'power' && injectionCable(moved)) {
    const key = moved.data.returnKey ?? returnKey(moved.target, moved.data.injectionKey);
    if (wired.dcReturns?.[key] !== undefined) {
      const dcReturns = { ...wired.dcReturns };
      delete dcReturns[key];
      pairedWired = { ...wired, dcReturns };
    }
  }
  const finalProject = moveKeyedCableMetadata(pairedWired, edge.id, moved.id);
  const patch = projectPatch(input.project, finalProject);
  if (!Object.keys(patch).length) return undefined;
  return { patch, edgeId: moved.id, targetId: moved.target };
}
