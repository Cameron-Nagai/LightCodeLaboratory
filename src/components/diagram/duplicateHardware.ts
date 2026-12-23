import type { XYPosition } from '@xyflow/react';
import { appendAcMain, projectMains } from '../../engine/mains';
import type { AppState } from '../../store/useAppStore';
import { nodeId, type DiagramProps, type HardwareNode, type Kind } from './editorGraph';

/** The grabbed module anchors the translation for the entire selection. */
export interface CopyDragState {
  nodeId: string;
  start: XYPosition;
  cancelled: boolean;
}

export function beginCopyDrag(event: { altKey?: boolean }, node: HardwareNode): CopyDragState | undefined {
  return event.altKey ? { nodeId: node.id, start: { ...node.position }, cancelled: false } : undefined;
}

export type CopyDragOutcome = 'copy' | 'cancelled' | 'ignore';

export function settleCopyDrag(drag: CopyDragState | undefined, node: HardwareNode): CopyDragOutcome {
  if (!drag || drag.nodeId !== node.id) return 'ignore';
  if (drag.cancelled) return 'cancelled';
  return node.position.x !== drag.start.x || node.position.y !== drag.start.y ? 'copy' : 'cancelled';
}

function copyLabel(base: string, taken: Iterable<string>) {
  const names = new Set(taken);
  let label = `${base} copy`;
  let suffix = 2;
  while (names.has(label)) {
    label = `${base} copy ${suffix}`;
    suffix += 1;
  }
  return label;
}

function addCopy(store: AppState, { project, plan }: DiagramProps, node: HardwareNode, copiedSenderId?: string): { kind: Kind; key: string } | undefined {
  const { kind, key } = node.data;
  if (node.data.lighting) {
    const modules = project.lightingModules ?? [];
    const source = node.data.lighting;
    const id = crypto.randomUUID();
    const copy = { ...source, id, inputs: [], label: copyLabel(source.label, modules.map(m => m.label)) };
    if (copy.kind === 'decoder') {
      delete copy.psuInstanceId;
      delete copy.psuOutput;
    }
    store.updateProject(project.id, { lightingModules: [...modules, copy] });
    return { kind, key: id };
  }
  if (kind === 'run') {
    const created = store.duplicateRun(project.id, key, { disconnected: project.autoConnectDroppedRuns !== true });
    return created ? { kind, key: created } : undefined;
  }
  if (kind === 'psu') {
    const source = project.psus.find(psu => psu.id === key)
      ?? plan.powerPlan.psuInstancePlans.find(instance => instance.psu.id === key)?.psu;
    if (!source) return undefined;
    const created = store.addProjectPsu(project.id, {
      psuProductId: source.psuProductId,
      label: copyLabel(source.label, project.psus.map(psu => psu.label)),
      notes: source.notes,
      outputCount: source.outputCount,
    }, true);
    return { kind, key: created };
  }
  if (kind === 'distro') {
    const source = project.distros.find(distro => distro.id === key);
    const planned = plan.powerPlan.distroPlans.find(distro => distro.distro.id === key);
    const distroLibraryId = source?.distroLibraryId ?? planned?.distro.distroLibraryId;
    if (!distroLibraryId) return undefined;
    const created = store.addProjectDistro(project.id, {
      distroLibraryId,
      label: copyLabel(source?.label ?? planned?.distro.label ?? 'Distro', project.distros.map(distro => distro.label)),
      notes: source?.notes,
    });
    return { kind, key: created };
  }
  if (kind === 'stepDown') {
    const source = project.stepDowns?.find(stepDown => stepDown.id === key)
      ?? plan.powerPlan.stepDownPlans.find(stage => stage.stepDown.id === key)?.stepDown;
    if (!source) return undefined;
    const created = store.addProjectStepDown(project.id);
    store.updateProjectStepDown(project.id, created, {
      label: copyLabel(source.label, (project.stepDowns ?? []).map(stepDown => stepDown.label)),
      inputVoltage: source.inputVoltage,
      outputVoltage: source.outputVoltage,
      ratedOutputWatts: source.ratedOutputWatts,
      efficiencyPercent: source.efficiencyPercent,
    });
    return { kind, key: created };
  }
  if (kind === 'controller') {
    const source = project.controllers.find(controller => controller.id === key);
    if (!source) return undefined;
    const created = store.addProjectController(project.id, {
      controllerLibraryId: source.controllerLibraryId,
      label: copyLabel(source.label, project.controllers.map(controller => controller.label)),
      protocol: source.protocol,
      ipAddress: '',
      startUniverse: source.startUniverse,
      multicast: source.multicast,
      sacnPriority: source.sacnPriority,
      artNetIndexingOverride: source.artNetIndexingOverride,
      internalSupplyVoltage: source.internalSupplyVoltage,
      expandedMode: source.expandedMode,
      f16v4BoardMode: source.f16v4BoardMode,
      powerDisconnected: true,
      receivers: [],
    }, plan.dataPlan.unassignedRunIds);
    return { kind, key: created };
  }
  if (kind === 'receiver') {
    const sender = node.data.senderId ? project.controllers.find(controller => controller.id === node.data.senderId) : undefined;
    const board = sender?.receivers?.find(receiver => receiver.id === key);
    if (!sender || !board) return undefined;
    const created = store.addReceiver(project.id, copiedSenderId ?? sender.id, {
      receiverProductId: board.receiverProductId, disconnected: project.autoConnectDroppedRuns !== true,
    });
    return created ? { kind, key: created } : undefined;
  }
  if (kind === 'group' || kind === 'dedicated') {
    const supply = kind === 'group'
      ? plan.powerPlan.psuGroups.find(group => group.groupId === key)?.powerSupply
      : plan.powerPlan.distroPlans.find(distro => distro.distro.id === key)?.powerSupply;
    if (!supply) return undefined;
    const created = store.addProjectPsu(project.id, {
      psuProductId: supply.id,
      label: copyLabel(supply.name, project.psus.map(psu => psu.label)),
    }, true);
    return { kind: 'psu', key: created };
  }
  if (kind === 'mains') {
    const source = projectMains(project).find(main => main.id === key);
    if (!source) return undefined;
    const added = appendAcMain(project);
    const acMains = (added.patch.acMains ?? []).map(main => main.id === added.id
      ? { ...main, voltage: source.voltage, breakerRatingAmps: source.breakerRatingAmps }
      : main);
    // Pin every feed to its current main so the new circuit never rebalances existing wiring.
    const mainsAssignments = { ...added.patch.mainsAssignments };
    for (const feed of plan.powerPlan.mains.feeds) if (feed.mainId) mainsAssignments[feed.key] = feed.mainId;
    store.updateProject(project.id, {
      ...added.patch,
      ...(acMains.length ? { acMains } : {}),
      ...(Object.keys(mainsAssignments).length ? { mainsAssignments } : {}),
    });
    return { kind, key: added.id };
  }
  return undefined;
}

/**
 * Run copies follow Project Setup allocation only when auto-connect is enabled.
 * Returns the new diagram node id (`kind:key`), or undefined when the module cannot be copied.
 * Runs inside one batchEdits so undo restores the project and layout together.
 */
export function duplicateDiagramHardware(
  store: AppState,
  props: DiagramProps,
  node: HardwareNode,
  position: XYPosition,
  nodes: HardwareNode[],
): string | undefined {
  return duplicateDiagramSelection(() => store, props, [{ node, position }], nodes)[0];
}

export function duplicateDiagramSelection(
  getState: () => AppState,
  props: DiagramProps,
  copies: { node: HardwareNode; position: XYPosition }[],
  nodes: HardwareNode[],
): string[] {
  const store = getState();
  return store.batchEdits(() => {
    const positions = {
      ...props.project.diagramPositions,
      ...Object.fromEntries(nodes.map(candidate => [candidate.id, candidate.position])),
    };
    const addedIds: string[] = [];
    const senders = new Map<string, string>();
    // Copy hosts first so selected receivers belong to their new sender, not the original.
    const ordered = [...copies].sort((a, b) => Number(a.node.data.kind === 'receiver') - Number(b.node.data.kind === 'receiver'));
    for (const { node, position } of ordered) {
      const project = getState().projects.find(candidate => candidate.id === props.project.id);
      if (!project) break;
      const senderId = node.data.senderId && senders.get(node.data.senderId);
      const added = addCopy(store, { ...props, project }, node, senderId);
      if (!added) continue;
      if (added.kind === 'controller') senders.set(node.data.key, added.key);
      const id = nodeId(added.kind, added.key);
      positions[id] = { ...position };
      addedIds.push(id);
    }
    if (addedIds.length) store.updateProject(props.project.id, { diagramPositions: positions });
    return addedIds;
  });
}
