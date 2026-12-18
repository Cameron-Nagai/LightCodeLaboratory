import type { XYPosition } from '@xyflow/react';
import { usesSeparateAutoOutputs } from '../../engine/autoController';
import { appendAcMain, projectMains, setMainSource } from '../../engine/mains';
import type { AppState } from '../../store/useAppStore';
import type { Run } from '../../types/models';
import { nodeId, type DiagramProps, type HardwareNode, type Kind } from './editorGraph';

/** Latched at drag start: only the grabbed module is ever duplicated, even in a group drag. */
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

// Clone the source run's configuration only: no feed, port, injection, chain or
// supply-group wiring is carried over, and the copy starts fully disconnected —
// except in one-strip-per-output mode with auto-connect on, where data stays
// automatic so the copy takes its own controller output.
function runCopySettings(source: Run, autoData = false): Partial<Run> {
  return {
    group: source.group,
    ledProductId: source.ledProductId,
    ledTypeOverride: source.ledTypeOverride,
    voltageOverride: source.voltageOverride,
    pixelsPerMeterOverride: source.pixelsPerMeterOverride,
    ledsPerPixelOverride: source.ledsPerPixelOverride,
    inputMode: source.inputMode,
    lengthMeters: source.lengthMeters,
    pixelCount: source.pixelCount,
    brightnessCapPercent: source.brightnessCapPercent,
    wattageMode: source.wattageMode,
    wattagePresetId: source.wattagePresetId,
    customWattsPerPixel: source.customWattsPerPixel,
    feedPosition: source.feedPosition,
    feedWireLengthMeters: source.feedWireLengthMeters,
    dataWireLengthMeters: source.dataWireLengthMeters,
    feedWireGaugeAwg: source.feedWireGaugeAwg,
    manualInjectionPositionsMeters: source.manualInjectionPositionsMeters ? [...source.manualInjectionPositionsMeters] : undefined,
    injectionModeOverride: source.injectionModeOverride,
    customInjectionIntervalPixels: source.customInjectionIntervalPixels,
    customInjectionIntervalMeters: source.customInjectionIntervalMeters,
    preferredPsuId: source.preferredPsuId,
    preferredControllerId: source.preferredControllerId,
    notes: source.notes,
    controllerInstanceId: undefined,
    controllerPort: undefined,
    dataDisconnected: autoData ? undefined : true,
    powerDisconnected: true,
    powerInputAtInjection: undefined,
    powerFromRunId: undefined,
    powerReceiverId: undefined,
    receiverPowerOutput: undefined,
    powerControllerId: undefined,
    controllerPowerOutput: undefined,
    powerStepDownId: undefined,
    dataFromRunId: undefined,
    distroInstanceId: undefined,
    distroOutput: undefined,
    psuInstanceId: undefined,
    psuOutput: undefined,
    psuGroupId: undefined,
    injectionOutputs: undefined,
    injectionLengthsMeters: undefined,
    omittedInjectionPixels: undefined,
    pixelSignalGround: undefined,
  };
}

function addCopy(store: AppState, { project, libraries, plan }: DiagramProps, node: HardwareNode): { kind: Kind; key: string } | undefined {
  const { kind, key } = node.data;
  if (kind === 'run') {
    const source = project.runs.find(run => run.id === key);
    if (!source) return undefined;
    const autoData = project.autoConnectDroppedRuns === true && usesSeparateAutoOutputs(project);
    const created = store.addRun(project.id, {
      name: copyLabel(source.name, project.runs.map(run => run.name)),
      ...runCopySettings(source, autoData),
    });
    return { kind, key: created };
  }
  if (kind === 'psu') {
    const source = project.psus.find(psu => psu.id === key);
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
    const source = project.stepDowns?.find(stepDown => stepDown.id === key);
    if (!source) return undefined;
    const created = store.addProjectStepDown(project.id);
    store.updateProjectStepDown(project.id, created, {
      label: copyLabel(source.label, (project.stepDowns ?? []).map(stepDown => stepDown.label)),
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
    const product = libraries.controllers.find(candidate => candidate.id === source.controllerLibraryId);
    if (product?.acInput) store.updateProject(project.id, setMainSource(project, `controller:${created}`, 'off'));
    return { kind, key: created };
  }
  if (kind === 'receiver') {
    const sender = node.data.senderId ? project.controllers.find(controller => controller.id === node.data.senderId) : undefined;
    const board = sender?.receivers?.find(receiver => receiver.id === key);
    if (!sender || !board) return undefined;
    const created = store.addReceiver(project.id, sender.id, { receiverProductId: board.receiverProductId });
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
 * Duplicates a single diagram module from its source configuration without cloning any wiring.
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
  let addedId: string | undefined;
  store.batchEdits(() => {
    const added = addCopy(store, props, node);
    if (!added) return;
    addedId = nodeId(added.kind, added.key);
    const diagramPositions = {
      ...props.project.diagramPositions,
      ...Object.fromEntries(nodes.map(candidate => [candidate.id, candidate.position])),
      [addedId]: { ...position },
    };
    store.updateProject(props.project.id, { diagramPositions });
  });
  return addedId;
}
