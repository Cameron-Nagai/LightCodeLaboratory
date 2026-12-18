import type { Connection } from '@xyflow/react';
import { calculateProjectPlan } from '../../engine';
import type { MainsFeed } from '../../engine/mains';
import type { StorageRepository } from '../../data/repository';
import { createAppStore } from '../../store/useAppStore';
import type { Libraries, Project, UnitSystem } from '../../types/models';
import {
  canDisconnectCable, connectionAction, disconnectCable, editorGraph,
  type CableEdge, type HardwareNode,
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
    if (edge.data.pixelSignalGround) {
      // Pixel signal grounds move only between real numbered controller GND pins and run GND sockets.
      if (!/^gnd:\d+$/.test(sourceHandle) || targetHandle !== RUN_GROUND_INPUT) return undefined;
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

/** Automatic/paired wiring remains fixed; ordinary cables use the existing delete lock rules. */
export function canReconnectCable(edge: CableEdge, nodes: HardwareNode[]): boolean {
  const source = nodes.find(node => node.id === edge.source)?.data;
  const target = nodes.find(node => node.id === edge.target)?.data;
  if (!source || !target || !canDisconnectCable(target, edge.data)) return false;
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
  const matches = edges.filter(edge => handleType === 'source'
    ? edge.source === nodeId && handle(edge.sourceHandle) === handle(handleId)
    : edge.target === nodeId && handle(edge.targetHandle) === handle(handleId));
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
  if (!negative || negative.data.kind !== 'negative' || independentGround(negative) || !injectionCable(negative)) return undefined;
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
  if (independentGround(edge)) return false;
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
 * Clones only the unchanged source node's occupancy metadata so the cable being moved
 * does not occupy its own existing output. Every other cable remains protected.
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
  if (!exclusive) return nodes;
  return nodes.map(node => {
    if (node.id !== edge.source) return node;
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
  if (prepared.targetChanged || independentGround(prepared.edge)) {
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
export function reconnectCable(input: CableReconnectInput): CableReconnectResult | undefined {
  const pairedProxy = pairedInjectionProxy(input);
  if (pairedProxy) return reconnectPairedInjectionNegative(input, pairedProxy);
  if (!validateCableReconnect(input)) return undefined;
  const prepared = prepareCableReconnect(input.edges, input.edgeId, input.connection);
  if (!prepared) return undefined;
  const { edge } = prepared;
  const scratch = createReconnectScratch(input.project, input.libraries, input.unitSystem);
  const current = () => scratch.getState().projects.find(project => project.id === input.project.id);
  if (!current()) return undefined;
  const validationNodes = reconnectValidationNodes(input.nodes, input.edges, edge, input.connection);
  const connect = () => {
    const project = current();
    if (!project) return false;
    const action = connectionAction(project, validationNodes, prepared.applyConnection, input.mainsFeeds);
    if (!action) return false;
    action(scratch.getState());
    return true;
  };

  const oldTarget = input.nodes.find(node => node.id === edge.target)?.data;
  if (!oldTarget) return undefined;
  // Ground-bond identity is its source/pair, so even a source-only move must remove the
  // old record before the ordinary connection action can create the replacement.
  if (prepared.targetChanged || independentGround(edge)) {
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
  const expectedSourceHandle = edge.data.kind === 'negative' && edge.data.returnKey ? 'gnd' : handle(prepared.applyConnection.sourceHandle);
  const expectedTargetHandle = prepared.targetChanged
    ? canonicalTargetHandle(input.nodes, input.connection, input.connection.targetHandle)
    : handle(edge.targetHandle);
  const moved = graph.edges.find(candidate => candidate.data.kind === edge.data.kind
    && endpointsMatch(candidate, prepared.applyConnection.source, prepared.applyConnection.target, expectedSourceHandle, expectedTargetHandle, unorderedGround));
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
