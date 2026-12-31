import { createContext, useContext } from 'react';
import { create, useStore } from 'zustand';
import type { WorkspaceUsage } from '../analytics/designs';
import type { RecordUsage, Usage } from '../analytics/schema';
import { usage } from '../analytics/usage';
import { nextDuplicateName } from './nextDuplicateName';
import { DEFAULT_ASSUMPTIONS } from '../engine/constants';
import { groundOnlyReturns, trimControllerGrounds } from '../engine/busBar';
import { pixelGroundPortCount } from '../engine/controllerPower';
import { DEFAULT_AUTO_STEP_DOWN } from '../engine/stepDown';
import { hasControllerEthernet, lostEthernetInputs } from '../engine/controllerEthernet';
import { pruneGroundLinks, withoutDcGroundBonds } from '../engine/dcGround';
import { calculateRunLoad, resolveEffectiveLedProduct } from '../engine/load';
import { withDecoderVoltages } from '../engine/lighting';
import { receiverPowerSpec } from '../engine/receiverPower';
import { boardFitsOnPort, chainPortCount, compatibleReceivers, controllerOutputs, firstChainPortWithCapacity, isChainSender, localOutputCount, senderHasCapacityFor, senderPortNumbers, senderWidth } from '../engine/receivers';
import { FALCON_F16V4_ID, falconF16v4Layout } from '../engine/falconF16v4';
import { conversionHostFor } from '../components/controllers/receiverPick';
import { autoPsuScope, preferredGroupKey } from '../engine/autoPsu';
import { preferredControllerId, usesSeparateAutoOutputs } from '../engine/autoController';
import { resolvePortAssignments } from '../engine/dataPlan';
import { chainRoot, sanitizeRunLinks } from '../engine/runChains';
import { newStripInjection, runConfiguration } from '../engine/runConfiguration';
import { editMains, projectMains, setMainSource } from '../engine/mains';
import { calculateProjectPlan, configuredInjections, editableInjectionGauges } from '../engine';
import { defaultAutoDistro, withDefaultDistroForNewRun } from '../engine/autoDistro';
import type {
  AcMain,
  AccessoryProduct,
  BomLineOverride,
  ControllerProduct,
  CustomBomLine,
  DistroProduct,
  LedProduct,
  Libraries,
  PowerSupplyProduct,
  Project,
  ProjectController,
  ProjectDistro,
  ProjectPsu,
  ProjectReceiver,
  ProjectStepDown,
  ReceiverProduct,
  Run,
  UnitSystem,
} from '../types/models';
import { librariesSchema, projectBackupSchema, projectSchema, projectStepDownSchema } from '../types/schemas';
import { createExampleProject, isExampleProject } from '../data/exampleProject';
import { localStorageRepository, normalizeImportedLibraries, refreshAuditedControllerSpecs, withLegacyControllerModes, withStockCatalogAdditions, type StorageRepository } from '../data/repository';
import { createSeedLibraries } from '../data/seedLibraries';
import { correctDroppedPositions, editSnapshot, sameWorkspaceValue, workspaceEdited, type DiagramDropCorrections, type WorkspaceEdit } from './workspaceHistory';

export type AppTab = 'setup' | 'data' | 'power' | 'controllers' | 'bom' | 'diagram';
export type Theme = 'dark' | 'light';

export interface ImportResult {
  success: boolean;
  projectId?: string;
  error?: string;
  confirmation?: string;
}

export interface AppState {
  insights?: WorkspaceUsage;
  recordUsage: (event: Usage['event'], exportedProjectId?: string) => void;
  projects: Project[];
  activeProjectId?: string;
  libraries: Libraries;
  theme: Theme;
  unitSystem: UnitSystem;
  activeTab: AppTab;
  selectedRunId?: string;

  createProject: (partial?: Partial<Project>) => string;
  duplicateProject: (projectId: string) => string | undefined;
  loadExampleProject: () => string;
  updateProject: (projectId: string, updates: Partial<Project>) => void;
  recalculateAutoPower: (projectId: string, options: RecalculationOptions) => void;
  deleteProject: (projectId: string) => void;
  setActiveProject: (projectId?: string) => void;
  importProjectJson: (json: string, confirmed?: boolean) => ImportResult;
  exportProjectJson: (projectId?: string) => string | undefined;

  addRun: (projectId: string, run?: Partial<Run>) => string;
  updateRun: (projectId: string, runId: string, updates: Partial<Run>) => void;
  duplicateRun: (projectId: string, runId: string, options?: { disconnected: boolean; name?: string; source?: Run }) => string | undefined;
  deleteRun: (projectId: string, runId: string) => void;
  reorderRuns: (projectId: string, fromIndex: number, toIndex: number) => void;
  bulkUpdateRuns: (projectId: string, runIds: string[], updates: Partial<Run>) => void;

  addProjectController: (projectId: string, controller?: Partial<ProjectController>, keepUnassignedRunIds?: string[]) => string;
  updateProjectController: (projectId: string, controllerId: string, updates: Partial<ProjectController>) => void;
  deleteProjectController: (projectId: string, controllerId: string) => void;

  addReceiver: (projectId: string, controllerId: string, options?: { receiverProductId?: string; disconnected?: boolean; label?: string }) => string | undefined;
  convertControllerToReceiver: (projectId: string, controllerId: string, receiverProductId: string) => string | undefined;
  updateReceiver: (projectId: string, controllerId: string, receiverId: string, updates: Partial<ProjectReceiver>, targetControllerId?: string) => void;
  reorderChainReceiver: (projectId: string, controllerId: string, receiverId: string, delta: -1 | 1) => void;
  cableReceiverAfter: (projectId: string, upstreamReceiverId: string, receiverId: string) => void;
  deleteReceiver: (productId: string) => void;
  deleteProjectReceiver: (projectId: string, controllerId: string, receiverId: string) => void;

  addProjectDistro: (projectId: string, distro?: Partial<ProjectDistro>) => string;
  updateProjectDistro: (projectId: string, distroId: string, updates: Partial<ProjectDistro>) => void;
  deleteProjectDistro: (projectId: string, distroId: string) => void;

  addProjectPsu: (projectId: string, psu?: Partial<ProjectPsu>, disconnectMains?: boolean) => string;
  updateProjectPsu: (projectId: string, psuId: string, updates: Partial<ProjectPsu>) => void;
  deleteProjectPsu: (projectId: string, psuId: string) => void;

  addProjectStepDown: (projectId: string) => string;
  updateProjectStepDown: (projectId: string, stepDownId: string, updates: Partial<Omit<ProjectStepDown, 'id'>>) => void;
  deleteProjectStepDown: (projectId: string, stepDownId: string) => void;

  setBomOverride: (projectId: string, lineId: string, override: BomLineOverride) => void;
  clearBomOverride: (projectId: string, lineId: string) => void;
  addCustomBomLine: (projectId: string, line?: Partial<CustomBomLine>) => string;
  updateCustomBomLine: (projectId: string, lineId: string, updates: Partial<CustomBomLine>) => void;
  deleteCustomBomLine: (projectId: string, lineId: string) => void;

  upsertLed: (product: LedProduct) => void;
  deleteLed: (productId: string) => void;
  upsertController: (product: ControllerProduct) => void;
  deleteController: (productId: string) => void;
  upsertPowerSupply: (product: PowerSupplyProduct) => void;
  deletePowerSupply: (productId: string) => void;
  upsertDistro: (product: DistroProduct) => void;
  deleteDistro: (productId: string) => void;
  upsertAccessory: (product: AccessoryProduct) => void;
  deleteAccessory: (productId: string) => void;
  upsertReceiver: (product: ReceiverProduct) => void;
  resetLibrariesToDefaults: () => void;

  setTheme: (theme: Theme) => void;
  setUnitSystem: (unitSystem: UnitSystem) => void;
  setWireStandard: (projectId: string, standard: 'awg' | 'metric') => void;
  setActiveTab: (tab: AppTab) => void;
  setSelectedRunId: (runId?: string) => void;

  canUndo: boolean;
  canRedo: boolean;
  undo: () => boolean;
  redo: () => boolean;
  clearHistory: () => void;
  batchEdits: <T>(edit: () => T) => T;
  settleDiagramDrop: (projectId: string, corrections: DiagramDropCorrections) => void;
  restoreWorkspace: (workspace: WorkspaceEdit) => void;
}

function id(): string {
  return crypto.randomUUID();
}

function timestamp(): string {
  return new Date().toISOString();
}

function replaceProject(projects: Project[], projectId: string, update: (project: Project) => Project): Project[] {
  const index = projects.findIndex((project) => project.id === projectId);
  if (index === -1) return projects;
  const project = projects[index];
  const updated = update(project);
  if (sameWorkspaceValue(project, updated)) return projects;
  const next = projects.slice();
  next[index] = { ...updated, updatedAt: timestamp() };
  return next;
}

function upsertById<T extends { id: string }>(items: T[], item: T): T[] {
  return items.some((candidate) => candidate.id === item.id)
    ? items.map((candidate) => candidate.id === item.id ? item : candidate)
    : [...items, item];
}

function createBlankProject(partial: Partial<Project> = {}): Project {
  const now = timestamp();
  return {
    id: id(),
    schemaVersion: 1,
    name: 'Untitled LED Install',
    client: '',
    siteNotes: '',
    mainsVoltage: 120,
    breakerRatingAmps: 15,
    currency: 'USD',
    markupPercent: 20,
    laborHours: 0,
    laborRate: 85,
    taxPercent: 0,
    depositPercent: 0,
    assumptions: {
      ...DEFAULT_ASSUMPTIONS,
      autoDistroEnabled: false,
      autoControllerEnabled: false,
      autoPsuEnabled: false,
      autoStepDown: { ...DEFAULT_AUTO_STEP_DOWN },
    },
    controllers: [],
    psus: [],
    distros: [],
    runs: [],
    bomOverrides: {},
    customBomLines: [],
    createdAt: now,
    updatedAt: now,
    ...partial,
  };
}

function defaultRun(projectId: string, libraries: Libraries, partial: Partial<Run> = {}): Run {
  return {
    id: id(),
    projectId,
    name: `Strip ${new Date().toLocaleTimeString()}`,
    ledProductId: libraries.leds[0]?.id ?? '',
    inputMode: 'length',
    lengthMeters: 5,
    pixelCount: 0,
    brightnessCapPercent: 100,
    wattageMode: 'product_default',
    feedPosition: 'start',
    feedWireLengthMeters: 3,
    ...(partial.feedWireGaugeAwg !== undefined ? { injectionGaugesAwg: {} } : {}),
    ...partial,
  };
}

function patchRun(run: Run, updates: Partial<Run>, project: Project, libraries: Libraries): Run {
  const next = { ...run, ...updates, id: run.id, projectId: run.projectId };
  if (next.stripCopperOzOverride !== undefined) {
    const type = next.ledTypeOverride ?? libraries.leds.find(led => led.id === next.ledProductId)?.type;
    if (type && type !== 'strip') delete next.stripCopperOzOverride;
  }
  const inputGaugeChanged = 'feedWireGaugeAwg' in updates && updates.feedWireGaugeAwg !== run.feedWireGaugeAwg;
  const tapsChanged = 'manualInjectionPositionsMeters' in updates && !sameWorkspaceValue(run.manualInjectionPositionsMeters, next.manualInjectionPositionsMeters);
  if (next.injectionGaugesAwg === undefined && (inputGaugeChanged || (tapsChanged && run.feedWireGaugeAwg !== undefined))) {
    next.injectionGaugesAwg = editableInjectionGauges(run, project, libraries);
  }
  if (updates.psuInstanceId || updates.distroInstanceId || updates.powerFromRunId || updates.powerReceiverId || updates.powerControllerId || updates.powerDisconnected) next.powerStepDownId = undefined;
  if (updates.psuInstanceId || updates.distroInstanceId || updates.powerDisconnected) {
    next.powerFromRunId = undefined;
    next.powerReceiverId = undefined;
    next.receiverPowerOutput = undefined;
    next.powerControllerId = undefined;
    next.controllerPowerOutput = undefined;
  }
  if (updates.controllerInstanceId || updates.dataDisconnected) next.dataFromRunId = undefined;
  if (updates.powerFromRunId) {
    next.psuInstanceId = undefined;
    next.distroInstanceId = undefined;
    next.distroOutput = undefined;
    next.powerReceiverId = undefined;
    next.receiverPowerOutput = undefined;
    next.powerControllerId = undefined;
    next.controllerPowerOutput = undefined;
    next.powerDisconnected = undefined;
  }
  // Selecting a receiver power feed is exclusive with every other power source.
  if (updates.powerReceiverId) {
    next.psuInstanceId = undefined;
    next.distroInstanceId = undefined;
    next.distroOutput = undefined;
    next.psuOutput = undefined;
    next.powerFromRunId = undefined;
    next.powerControllerId = undefined;
    next.controllerPowerOutput = undefined;
    next.powerDisconnected = undefined;
  }
  // Selecting a controller power feed is exclusive with every other power source.
  if (updates.powerControllerId) {
    next.psuInstanceId = undefined;
    next.distroInstanceId = undefined;
    next.distroOutput = undefined;
    next.psuOutput = undefined;
    next.powerFromRunId = undefined;
    next.powerReceiverId = undefined;
    next.receiverPowerOutput = undefined;
    next.powerDisconnected = undefined;
  }
  if (next.powerControllerId !== run.powerControllerId) next.controllerPowerOutput = updates.controllerPowerOutput;
  if (!next.powerControllerId) delete next.controllerPowerOutput;
  if (next.powerControllerId) delete next.powerDisconnected;
  if (next.powerReceiverId !== run.powerReceiverId) next.receiverPowerOutput = updates.receiverPowerOutput;
  if (!next.powerReceiverId) delete next.receiverPowerOutput;
  if (next.powerReceiverId) delete next.powerDisconnected;
  if (updates.dataFromRunId) {
    next.controllerInstanceId = undefined;
    next.controllerPort = undefined;
    next.dataDisconnected = undefined;
  }
  if (next.psuInstanceId || next.distroInstanceId) delete next.powerDisconnected;
  if (next.controllerInstanceId || ('controllerInstanceId' in updates && !updates.dataDisconnected)) delete next.dataDisconnected;
  if (next.distroInstanceId !== run.distroInstanceId) next.distroOutput = updates.distroOutput;
  if (!next.distroInstanceId) delete next.distroOutput;
  if (next.psuInstanceId !== run.psuInstanceId) next.psuOutput = updates.psuOutput;
  if (!next.psuInstanceId) delete next.psuOutput;
  if (updates.powerStepDownId) {
    Object.assign(next, {
      psuInstanceId: undefined,
      psuOutput: undefined,
      distroInstanceId: undefined,
      distroOutput: undefined,
      psuGroupId: undefined,
      preferredPsuId: undefined,
      powerFromRunId: undefined,
      powerReceiverId: undefined,
      receiverPowerOutput: undefined,
      powerControllerId: undefined,
      controllerPowerOutput: undefined,
      powerDisconnected: undefined,
    });
  }
  const primarySourceTouched = ['psuInstanceId', 'distroInstanceId', 'powerFromRunId', 'powerReceiverId', 'powerControllerId', 'powerStepDownId', 'powerDisconnected', 'psuGroupId']
    .some((key) => key in updates);
  if (next.powerInputAtInjection && updates.powerInputAtInjection !== true
    && (primarySourceTouched || ('feedPosition' in updates && next.feedPosition !== 'end'))) {
    next.powerInputAtInjection = undefined;
  }
  return next;
}

function patchProjectRuns(project: Project, ids: ReadonlySet<string>, updates: Partial<Run>, libraries: Libraries) {
  let dcReturns = project.dcReturns;
  const patched = project.runs.map(run => {
    if (!ids.has(run.id)) return run;
    const next = patchRun(run, updates, project, libraries);
    if (!('manualInjectionPositionsMeters' in updates || 'omittedInjectionPixels' in updates)) return next;
    const removedPositions = new Set(run.manualInjectionPositionsMeters?.filter(meters => !next.manualInjectionPositionsMeters?.includes(meters)));
    const removed = new Set<string | number>();
    for (const meters of removedPositions) removed.add(`manual:${meters}`);
    // A measured tap that coincides with a suggested pixel retains its numeric cable key.
    if (removedPositions.size && (run.injectionModeOverride ?? project.assumptions.injectionMode) !== 'manual') {
      const injection = configuredInjections(run, project, libraries);
      injection?.positionsMeters.forEach((meters, i) => {
        if (removedPositions.has(meters)) removed.add(injection.pointKeys[i]);
      });
    }
    for (const pixel of next.omittedInjectionPixels ?? []) {
      if (!run.omittedInjectionPixels?.includes(pixel)) removed.add(pixel);
    }
    if (!removed.size) return next;
    const lengths = { ...next.injectionLengthsMeters };
    const gauges = editableInjectionGauges(next, project, libraries);
    const outputs = { ...next.injectionOutputs };
    for (const key of removed) {
      delete lengths[key];
      delete gauges[key];
      delete outputs[key];
      const returnId = JSON.stringify([`run:${run.id}`, key]);
      if (dcReturns?.[returnId] !== undefined) {
        if (dcReturns === project.dcReturns) dcReturns = { ...dcReturns };
        delete dcReturns[returnId];
      }
    }
    next.injectionLengthsMeters = Object.keys(lengths).length ? lengths : undefined;
    next.injectionGaugesAwg = gauges; // An empty map keeps Auto independent of the input gauge.
    next.injectionOutputs = Object.keys(outputs).length ? outputs : undefined;
    return next;
  });
  return { runs: sanitizeProjectRuns(patched, libraries), dcReturns };
}

function automaticGroupKey(run: Run, libraries: Libraries, project?: Project): string | undefined {
  if (run.powerStepDownId) return undefined;
  if (run.psuGroupId) return `manual:${run.psuGroupId}`;
  if (run.psuInstanceId || run.distroInstanceId || run.powerDisconnected || run.powerFromRunId || run.powerReceiverId || run.powerControllerId) return undefined;
  const product = libraries.leds.find((candidate) => candidate.id === run.ledProductId);
  const voltage = product ? resolveEffectiveLedProduct(run, product).voltage : undefined;
  if (voltage === undefined) return undefined;
  // Mirror engine grouping so pin cleanup tracks preferred-model group moves.
  // Mirror engine grouping so pin cleanup tracks preferred-model group moves —
  // including missing/removed models, which still group by their own key in the engine.
  if (project && run.preferredPsuId && autoPsuScope(project) === 'perRun') {
    return preferredGroupKey(voltage, run.preferredPsuId);
  }
  return `voltage:${voltage}`;
}

function withoutAutoSupplyPins(project: Project, targetNodeIds: string[]): Pick<Project, 'autoSupplyPins'> {
  if (!project.autoSupplyPins) return { autoSupplyPins: project.autoSupplyPins };
  const targets = new Set(targetNodeIds);
  let changed = false;
  const nextPins: NonNullable<Project['autoSupplyPins']> = {};
  for (const [groupId, pins] of Object.entries(project.autoSupplyPins)) {
    const groupPins = Object.fromEntries(Object.entries(pins).filter(([target]) => {
      const keep = !targets.has(target);
      if (!keep) changed = true;
      return keep;
    }));
    if (Object.keys(groupPins).length > 0) nextPins[groupId] = groupPins;
    else if (Object.keys(pins).length > 0) changed = true;
  }
  return { autoSupplyPins: changed ? (Object.keys(nextPins).length ? nextPins : undefined) : project.autoSupplyPins };
}

function controllerPowerPatch(controller: ProjectController, updates: Partial<ProjectController>): ProjectController {
  const next = { ...controller, ...updates, id: controller.id };
  if (updates.autoSupply) {
    next.powerPsuInstanceId = undefined;
    next.powerDistroInstanceId = undefined;
    next.powerDisconnected = undefined;
    next.distroOutput = undefined;
    next.psuOutput = undefined;
  }
  if (updates.powerDisconnected) {
    next.powerPsuInstanceId = undefined;
    next.powerDistroInstanceId = undefined;
    next.autoSupply = undefined;
    next.distroOutput = undefined;
    next.psuOutput = undefined;
  }
  if (updates.powerPsuInstanceId || updates.powerDistroInstanceId) {
    next.autoSupply = undefined;
    next.powerDisconnected = undefined;
  }
  if (next.powerDistroInstanceId !== controller.powerDistroInstanceId) next.distroOutput = updates.distroOutput;
  if (!next.powerDistroInstanceId) delete next.distroOutput;
  if (next.powerPsuInstanceId !== controller.powerPsuInstanceId) next.psuOutput = updates.psuOutput;
  if (!next.powerPsuInstanceId) delete next.psuOutput;
  return next;
}

function controllerPowerChanged(before: ProjectController, after: ProjectController): boolean {
  return before.controllerLibraryId !== after.controllerLibraryId
    || before.powerPsuInstanceId !== after.powerPsuInstanceId
    || before.powerDistroInstanceId !== after.powerDistroInstanceId
    || before.powerDisconnected !== after.powerDisconnected
    || before.autoSupply?.groupId !== after.autoSupply?.groupId;
}

function distroPowerChanged(before: ProjectDistro, after: ProjectDistro): boolean {
  return before.psuInstanceId !== after.psuInstanceId
    || before.psuProductId !== after.psuProductId
    || before.autoSupply?.groupId !== after.autoSupply?.groupId;
}

function trimDistroGrounds(controller: ProjectController, distroId: string, outputs?: number): ProjectController {
  if (!controller.distroGrounds) return controller;
  const kept = Object.entries(controller.distroGrounds).filter(([, ground]) =>
    ground.distroId !== distroId || (outputs !== undefined && (ground.output ?? 0) <= outputs));
  return { ...controller, distroGrounds: kept.length ? Object.fromEntries(kept) : undefined };
}

function sanitizeProjectRuns(runs: Run[], libraries: Libraries): Run[] {
  return sanitizeRunLinks(runs, (run) => {
    const led = libraries.leds.find((product) => product.id === run.ledProductId);
    return led ? resolveEffectiveLedProduct(run, led).voltage : undefined;
  });
}

function longRangeProductOf(controller: ProjectController, libraries: Libraries): ControllerProduct | undefined {
  const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
  return product?.longRange ? product : undefined;
}

function receiverLabels(project: Project): Set<string> {
  return new Set(project.controllers.flatMap(controller => controller.receivers?.map(board => board.label) ?? []));
}

/** Reserve names across senders, including boards created together before the project is updated. */
function nextReceiverLabel(used: Set<string>): string {
  let index = 1;
  while (used.has(`Receiver ${index}`)) index += 1;
  const label = `Receiver ${index}`;
  used.add(label);
  return label;
}

/**
 * Builds starter boards for receiver-only senders and explicitly opted-in hybrids.
 * Manual run ports already pointing at the sender are covered by boards at the RJ45
 * positions those ports map to; otherwise a single board on RJ45 1 is created.
 */
function createInitialReceivers(controller: ProjectController, product: ControllerProduct, libraries: Libraries, labels: Set<string>, project?: Project, preferredId?: string): ProjectReceiver[] {
  if (!product.longRange) return [];
  const compatible = compatibleReceivers(product, controller, libraries);
  const preferred = compatible.find(receiver => receiver.id === preferredId);
  if (!preferred && localOutputCount(product) > 0) return [];
  const receiverProduct = preferred ?? compatible[0];
  if (!receiverProduct) return [];
  const width = Math.max(1, senderWidth(product, controller));
  const needed = new Set<number>();
  // Chain senders have no fixed output-per-port stride, so manual ports cannot be mapped
  // back to a chain position — a single starter board on chain 1 is always enough.
  if (project && !isChainSender(product)) {
    for (const run of project.runs) {
      if (run.controllerInstanceId !== controller.id || run.controllerPort === undefined) continue;
      const senderPort = Math.ceil(run.controllerPort / width);
      if (senderPort >= 1 && senderPort <= product.longRange.maxReceivers) needed.add(senderPort);
    }
  }
  if (needed.size === 0) needed.add(1);
  return [...needed].sort((a, b) => a - b).map(senderPort => ({
    id: id(),
    label: nextReceiverLabel(labels),
    receiverProductId: receiverProduct.id,
    senderPort,
  }));
}

/**
 * Auto-creates project controller instances for automatically assigned runs that no existing
 * instance can fit. Controllers are configuration-bearing hardware (IP, universes, receivers),
 * so unlike automatic PSUs and distros they persist as real instances — exactly what manually
 * clicking "Add controller" would produce, and the BOM/patch/power flow needs no special cases.
 * Creation needs a resolvable model (run or project preferred controller); hardware is never
 * guessed. A candidate instance that absorbs nothing — incompatible or oversized units — is
 * discarded so impossible assignments never leave phantom controllers behind.
 */
function withAutoControllers(project: Project, libraries: Libraries): Project {
  if (project.assumptions.autoControllerEnabled === false) return project;
  const runLoads = project.runs.flatMap((run) => {
    const led = libraries.leds.find((product) => product.id === run.ledProductId);
    return led ? [calculateRunLoad(run, led)] : [];
  });
  let next = project;
  let assignments = resolvePortAssignments(next, libraries, runLoads);
  allocate: for (let iteration = 0; iteration < 200; iteration += 1) {
    const failing = assignments.find((assignment) => !assignment.assigned && !assignment.manual);
    if (!failing) return next;
    const root = chainRoot(next.runs, failing.runId, 'dataFromRunId') ?? next.runs.find((run) => run.id === failing.runId);
    const modelId = (root ? preferredControllerId(next, root) : undefined) ?? next.assumptions.preferredControllerId;
    const product = modelId ? libraries.controllers.find((candidate) => candidate.id === modelId) : undefined;
    if (!product) return next;
    const expanded = Boolean(product.supportsExpandedMode && next.assumptions.autoControllerExpandedMode);
    const preferredReceiver = next.assumptions.preferredReceiverBySender?.[product.id];
    // Point-to-point senders expose ports only for installed receivers. Try the
    // next empty jack before buying another sender, without moving existing boards.
    if (product.longRange && !isChainSender(product) && !localOutputCount(product)) {
      for (const sender of next.controllers) {
        if (sender.controllerLibraryId !== product.id || Boolean(sender.expandedMode) !== expanded) continue;
        const boards = sender.receivers ?? [];
        const compatible = compatibleReceivers(product, sender, libraries);
        const receiver = compatible.find(board => board.id === preferredReceiver) ?? compatible[0];
        if (!receiver) continue;
        const senderPort = firstChainPortWithCapacity(sender, product, receiver, libraries);
        if (senderPort === undefined) continue;
        const board = { id: id(), label: nextReceiverLabel(receiverLabels(next)), receiverProductId: receiver.id, senderPort };
        const updated = { ...sender, receivers: [...boards, board] };
        const candidate = { ...next, controllers: next.controllers.map(c => c === sender ? updated : c) };
        const proposed = resolvePortAssignments(candidate, libraries, runLoads);
        // A free jack cannot bypass the sender pixel limit or clock requirements.
        if (!proposed.some(a => a.runId === failing.runId && a.assigned)) continue;
        next = candidate;
        assignments = proposed;
        continue allocate;
      }
    }
    const sameModel = next.controllers.filter((controller) => controller.controllerLibraryId === product.id).length;
    const instance: ProjectController = {
      id: id(),
      controllerLibraryId: product.id,
      label: sameModel === 0 ? product.name : `${product.name} ${sameModel + 1}`,
      protocol: product.protocolsSupported[0] ?? 'Art-Net',
      ipAddress: '',
      startUniverse: next.assumptions.defaultStartUniverse,
      ...(expanded ? { expandedMode: true } : {}),
    };
    const longRange = longRangeProductOf(instance, libraries);
    if (longRange) {
      const receivers = createInitialReceivers(instance, longRange, libraries, receiverLabels(next), next, preferredReceiver);
      if (receivers.length > 0) instance.receivers = receivers;
    }
    const candidate = { ...next, controllers: [...next.controllers, instance] };
    assignments = resolvePortAssignments(candidate, libraries, runLoads);
    const absorbed = assignments.some((assignment) => assignment.assigned && assignment.controllerId === instance.id);
    if (!absorbed) return next;
    next = candidate;
  }
  return next;
}

/**
 * Auto-creates real AC mains entries when automatic assignment cannot fit the supplies within
 * the continuous capacity of configured circuits. Panel circuits are configuration-bearing
 * hardware an electrician labels — like controllers they persist as real entries the user can
 * rename, reposition, and pin supplies to, so no diagram/assignment special cases are needed.
 * Only the count is automatic: specs come from the preferred voltage/breaker assumptions,
 * existing entries are never retroactively changed, and emptied circuits are left for the
 * user to remove. The needed count is computed in a single bin-packing simulation pass, so
 * oversized single feeds (which even a fresh circuit cannot hold) surface as overload
 * validation instead of spawning phantom circuits forever.
 */
function withAutoMains(project: Project, libraries: Libraries): Project {
  if (project.powerOverride || !project.assumptions.autoMainsEnabled) return project;
  const needed = calculateProjectPlan(project, libraries).powerPlan.mains.autoCircuitsNeeded;
  if (needed <= 0) return project;
  const existing = projectMains(project);
  const usedNames = new Set(existing.map((main) => main.name));
  const voltage = project.assumptions.autoMainsVoltage ?? project.mainsVoltage;
  const breakerRatingAmps = project.assumptions.autoMainsBreakerAmps ?? project.breakerRatingAmps;
  const added: AcMain[] = [];
  let suffix = existing.length + 1;
  for (let count = 0; count < needed; count += 1) {
    while (usedNames.has(`AC mains ${suffix}`)) suffix += 1;
    usedNames.add(`AC mains ${suffix}`);
    added.push({ id: id(), name: `AC mains ${suffix}`, voltage, breakerRatingAmps, autoGenerated: true });
    suffix += 1;
  }
  return { ...project, ...editMains(project, [...existing, ...added]) };
}

export interface RecalculationOptions {
  releasePins: boolean;
  reassignCables?: boolean;
  includeLegacyMains: boolean;
  enableAll: boolean;
}

// Before origin tracking, manually added and automatically added circuits shared a name.
export function legacyMain(main: AcMain) {
  return main.autoGenerated === undefined && /^AC mains \d+$/.test(main.name);
}

export function recalculateAutoPower(project: Project, libraries: Libraries, options: RecalculationOptions): Project {
  const assumptions = options.enableAll
    ? { ...project.assumptions, autoPsuEnabled: true, autoDistroEnabled: true, autoMainsEnabled: true }
    : project.assumptions;
  let next: Project = { ...project, assumptions, optimizeAutoPower: true };
  if (options.reassignCables || options.releasePins) {
    next.powerOverride = undefined;
    next.autoOutputPins = undefined;
    next.autoFeedSources = undefined;
  }
  if (options.releasePins && assumptions.autoPsuEnabled !== false) {
    next.autoSupplyPins = undefined;
    next.autoPsuOverrides = Object.fromEntries(Object.entries(project.autoPsuOverrides ?? {})
      .filter(([key]) => !key.startsWith('group:')));
    next.mainsAssignments = Object.fromEntries(Object.entries(project.mainsAssignments ?? {})
      .filter(([key]) => !/^(voltage|preferred|manual|auto-unit):/.test(key)));
  }
  if (next.powerOverride || !assumptions.autoMainsEnabled) return next;
  if (next.disconnectedMains?.length) {
    const psuKeys = new Set(next.psus.map((psu) => `instance:${psu.id}`));
    const remaining = next.disconnectedMains.filter((key) => !psuKeys.has(key));
    next.disconnectedMains = remaining.length ? remaining : undefined;
  }
  const mains = projectMains(next);
  const pinned = new Set(Object.values(next.mainsAssignments ?? {}));
  const spare = mains.filter((main, index) => index > 0 && !pinned.has(main.id)
    && (main.autoGenerated || (options.includeLegacyMains && legacyMain(main)))
    && /^AC mains \d+$/.test(main.name)
    && main.voltage === (assumptions.autoMainsVoltage ?? project.mainsVoltage)
    && main.breakerRatingAmps === (assumptions.autoMainsBreakerAmps ?? project.breakerRatingAmps));
  if (spare.length) {
    const fixed = mains.filter(main => !spare.includes(main));
    const needed = calculateProjectPlan({ ...next, acMains: fixed }, libraries).powerPlan.mains.autoCircuitsNeeded;
    // Reuse existing circuit IDs and positions before adding any new hardware.
    const removed = new Set(spare.slice(needed));
    if (removed.size) next = { ...next, ...editMains(next, mains.filter(main => !removed.has(main))) };
  }
  return withAutoMains(next, libraries);
}

/** Reference-equality guard: automatic mains materialization only needs recomputation when AC loads or capacities could have changed. */
function acPowerRelevant(before: Project, after: Project): boolean {
  return before.optimizeAutoPower !== after.optimizeAutoPower
    || before.autoFeedSources !== after.autoFeedSources
    || before.runs !== after.runs
    || before.psus !== after.psus
    || before.distros !== after.distros
    || before.controllers !== after.controllers
    || before.stepDowns !== after.stepDowns
    || before.lightingModules !== after.lightingModules
    || before.assumptions !== after.assumptions
    || before.acMains !== after.acMains
    || before.mainsAssignments !== after.mainsAssignments
    || before.disconnectedMains !== after.disconnectedMains;
}

/** Initializes receiver arrays for legacy long-range senders missing them; explicit arrays (including empty) are preserved. */
function initializeLegacyReceivers(project: Project, libraries: Libraries): Project {
  let changed = false;
  const labels = receiverLabels(project);
  const controllers = project.controllers.map((controller) => {
    if (controller.receivers !== undefined) return controller;
    const product = longRangeProductOf(controller, libraries);
    if (!product?.longRange) return controller;
    // Legacy Mk2 projects predate mode tracking: they treated the sender as 32 outputs
    // at 510 px. When high ports (17+) are still assigned, preserve them by initializing
    // in expanded mode instead of dropping the assignments.
    let initialized = controller;
    if (controller.expandedMode === undefined && product.supportsExpandedMode) {
      const hasHighPorts = project.runs.some((run) => run.controllerInstanceId === controller.id && (run.controllerPort ?? 0) > product.ports);
      if (hasHighPorts) initialized = { ...controller, expandedMode: true };
    }
    const receivers = createInitialReceivers(initialized, product, libraries, labels, project);
    if (receivers.length === 0) return controller;
    changed = true;
    return { ...initialized, receivers };
  });
  return changed ? { ...project, controllers } : project;
}

/**
 * Re-maps manual run port assignments that reference receiver outputs after receiver
 * boards move, change model, or are removed. Runs follow their receiver id + local
 * output to the new global port (or owning controller); outputs that vanish leave the
 * run data-disconnected instead of silently repatching elsewhere.
 */
function reconcileReceiverRunPorts(before: Project, next: Project, libraries: Libraries): Project {
  const outputsBefore = new Map(before.controllers.map((controller) => [controller.id, controllerOutputs(controller, libraries)]));
  const outputsAfter = new Map(next.controllers.map((controller) => [controller.id, controllerOutputs(controller, libraries)]));
  const ownerAfter = new Map<string, string>();
  for (const controller of next.controllers) {
    for (const board of controller.receivers ?? []) ownerAfter.set(board.id, controller.id);
  }
  let changed = false;
  // Power output loss: a removed board or a model change shrinking the physical power
  // connectors invalidates the feed — disconnect explicitly, never silently re-power.
  // Runs merely moving between senders keep their feed; stale imports are left for validation.
  const boardAfter = new Map<string, ProjectReceiver>();
  for (const controller of next.controllers) {
    for (const board of controller.receivers ?? []) boardAfter.set(board.id, board);
  }
  const powerPatched = new Map<string, Run>();
  for (const run of next.runs) {
    if (!run.powerReceiverId) continue;
    const beforeBoard = before.controllers.flatMap((controller) => controller.receivers ?? []).find((board) => board.id === run.powerReceiverId);
    const afterBoard = boardAfter.get(run.powerReceiverId);
    if (!beforeBoard) continue;
    const output = run.receiverPowerOutput ?? 1;
    const beforeCount = receiverPowerSpec(beforeBoard.receiverProductId)?.outputs ?? 0;
    // Only act on outputs that were valid before — pre-existing invalid imports stay for validation.
    if (output > beforeCount) continue;
    const afterCount = afterBoard ? receiverPowerSpec(afterBoard.receiverProductId)?.outputs ?? 0 : 0;
    if (output > afterCount) {
      changed = true;
      powerPatched.set(run.id, { ...run, powerReceiverId: undefined, receiverPowerOutput: undefined, powerDisconnected: true });
    }
  }
  // Controller model loss/shrink invalidates physical fused outputs. Expanded DATA mode
  // never changes this count; invalid stale imports remain for validation.
  for (const run of next.runs) {
    if (!run.powerControllerId || powerPatched.has(run.id)) continue;
    const beforeController = before.controllers.find((controller) => controller.id === run.powerControllerId);
    const afterController = next.controllers.find((controller) => controller.id === run.powerControllerId);
    if (!beforeController) continue;
    const output = run.controllerPowerOutput ?? 1;
    const beforeProduct = libraries.controllers.find((product) => product.id === beforeController.controllerLibraryId);
    const beforeCount = beforeProduct?.pixelPower?.outputs ?? 0;
    if (output > beforeCount) continue;
    const afterProduct = afterController ? libraries.controllers.find((product) => product.id === afterController.controllerLibraryId) : undefined;
    const afterCount = afterProduct?.pixelPower?.outputs ?? 0;
    if (output > afterCount) {
      changed = true;
      powerPatched.set(run.id, { ...run, powerControllerId: undefined, controllerPowerOutput: undefined, powerDisconnected: true });
    }
  }
  const runs = next.runs.map((run) => {
    const powerPatch = powerPatched.get(run.id);
    const base = powerPatch ?? run;
    if (!run.controllerInstanceId || run.controllerPort === undefined || run.dataFromRunId) return base;
    const beforeEntry = outputsBefore.get(run.controllerInstanceId)?.find((output) => output.port === run.controllerPort);
    if (!beforeEntry) {
      // F16v4 Board Configuration changes re-purpose logical port numbers: a previously
      // invalid manual port can suddenly collide with a real output (e.g. chain address 17
      // becoming a live local expansion port). Never silently rebind those runs.
      const beforeController = before.controllers.find((candidate) => candidate.id === run.controllerInstanceId);
      const afterController = next.controllers.find((candidate) => candidate.id === run.controllerInstanceId);
      const beforeProduct = beforeController ? libraries.controllers.find((product) => product.id === beforeController.controllerLibraryId) : undefined;
      const afterProduct = afterController ? libraries.controllers.find((product) => product.id === afterController.controllerLibraryId) : undefined;
      const beforeLayout = falconF16v4Layout(beforeProduct, beforeController);
      const afterLayout = falconF16v4Layout(afterProduct, afterController);
      if (beforeLayout && afterLayout && beforeLayout.mode !== afterLayout.mode
        && outputsAfter.get(run.controllerInstanceId)?.some((output) => output.port === run.controllerPort)) {
        changed = true;
        return { ...base, controllerInstanceId: undefined, controllerPort: undefined, dataDisconnected: true };
      }
      return base;
    }
    if (!beforeEntry.receiver) {
      const afterEntry = outputsAfter.get(run.controllerInstanceId)?.find((output) => output.port === run.controllerPort && !output.receiver);
      if (afterEntry) return base;
      changed = true;
      return { ...base, controllerInstanceId: undefined, controllerPort: undefined, dataDisconnected: true };
    }
    const receiverId = beforeEntry.receiver.id;
    const ownerId = ownerAfter.get(receiverId);
    const afterEntry = ownerId ? outputsAfter.get(ownerId)?.find((output) => output.receiver?.id === receiverId && output.output === beforeEntry.output) : undefined;
    if (!ownerId || !afterEntry) {
      changed = true;
      return { ...base, controllerInstanceId: undefined, controllerPort: undefined, dataDisconnected: true };
    }
    if (!powerPatch && ownerId === run.controllerInstanceId && afterEntry.port === run.controllerPort) return run;
    changed = true;
    return { ...base, controllerInstanceId: ownerId, controllerPort: afterEntry.port };
  });
  return changed ? { ...next, runs } : next;
}

function initialState(repository: StorageRepository) {
  const prefs = repository.loadUiPrefs();
  const libraries = repository.loadLibraries();
  const projects = repository.loadProjects().map((project) => initializeLegacyReceivers(project, libraries));
  return {
    projects,
    activeProjectId: projects.some((project) => project.id === prefs.activeProjectId) ? prefs.activeProjectId : projects[0]?.id,
    libraries,
    theme: prefs.theme,
    unitSystem: prefs.unitSystem,
    activeTab: 'setup' as AppTab,
    selectedRunId: undefined,
  };
}

export function createAppStore(repository: StorageRepository = localStorageRepository, insights?: WorkspaceUsage) {
  const recordUsage: RecordUsage = insights?.record ?? (() => {});
  return create<AppState>()((set, get) => {
    const past: WorkspaceEdit[] = [];
    const future: WorkspaceEdit[] = [];
    let batching = false;
    const availability = () => ({ canUndo: past.length > 0, canRedo: future.length > 0 });
    const record = (before: WorkspaceEdit) => {
      past.push(editSnapshot(before));
      if (past.length > 100) past.shift();
      future.length = 0;
      return availability();
    };
    const persist = () => {
      if (batching) return;
      const state = get();
      repository.saveProjects(state.projects);
      repository.saveLibraries(state.libraries);
      repository.saveUiPrefs({ theme: state.theme, unitSystem: state.unitSystem, activeProjectId: state.activeProjectId });
    };
    const mutate = (updater: (state: AppState) => Partial<AppState>) => {
      const before = get();
      const patch = updater(before);
      if (!batching && workspaceEdited(before, { ...editSnapshot(before), ...patch })) {
        set({ ...patch, ...record(before) });
      } else {
        set(patch);
      }
      persist();
    };
    const batchEdits = <T>(edit: () => T): T => {
      if (batching) return edit();
      const before = get();
      batching = true;
      try {
        return edit();
      } finally {
        batching = false;
        const after = get();
        if (workspaceEdited(before, after)) set(record(before));
        if (before !== after) persist();
      }
    };
    const moveHistory = (from: WorkspaceEdit[], to: WorkspaceEdit[]): boolean => {
      if (batching) return false;
      const snapshot = from.pop();
      if (!snapshot) return false;
      const current = get();
      to.push(editSnapshot(current));
      const activeProject = snapshot.projects.find((project) => project.id === current.activeProjectId)
        ?? snapshot.projects.find((project) => project.id === snapshot.activeProjectId)
        ?? snapshot.projects[0];
      set({
        ...snapshot,
        ...availability(),
        activeProjectId: activeProject?.id,
        selectedRunId: activeProject?.id === current.activeProjectId && activeProject?.runs.some((run) => run.id === current.selectedRunId)
          ? current.selectedRunId : undefined,
      });
      persist();
      return true;
    };
    const mutateProject = (projectId: string, update: (project: Project) => Project) => {
      const before = insights && get().projects.find(project => project.id === projectId);
      mutate((state) => ({
        projects: replaceProject(state.projects, projectId, (project) => {
          const next = update(project);
          const resolved = next.psus !== project.psus || next.lightingModules !== project.lightingModules
            ? withDecoderVoltages(next, state.libraries) : next;
          const updated = pruneGroundLinks(project, resolved, state.libraries);
          // Runs after the mutation's own materializers (auto controllers), so controller
          // AC feeds are already present when circuit needs are computed.
          return acPowerRelevant(project, updated) ? withAutoMains(updated, state.libraries) : updated;
        }),
      }));
      if (before) {
        const after = get().projects.find(project => project.id === projectId);
        if (after && after !== before) insights?.edited(before, after);
      }
    };

    return {
      ...initialState(repository),
      ...availability(),
      insights,
      recordUsage: (event, exportedProjectId) => {
        recordUsage(event);
        // Exports can finish after switching projects. Resolve the original
        // project locally, independently of per-tab export counter deduplication.
        if (!insights || !exportedProjectId || event === 'backup_exported' || !event.endsWith('_exported')) return;
        const project = get().projects.find(item => item.id === exportedProjectId);
        if (project) insights.exported(project, event);
      },
      undo: () => moveHistory(past, future),
      redo: () => moveHistory(future, past),
      clearHistory: () => {
        if (!past.length && !future.length) return;
        past.length = future.length = 0;
        set(availability());
      },
      batchEdits,
      settleDiagramDrop: (projectId, corrections) => {
        const current = get().projects;
        const projects = correctDroppedPositions(current, projectId, corrections);
        if (projects === current) return;
        // Geometry measured after render belongs to the original drop, not a second user edit.
        for (const stack of [past, future]) {
          for (let i = 0; i < stack.length; i++) {
            stack[i] = { ...stack[i], projects: correctDroppedPositions(stack[i].projects, projectId, corrections) };
          }
        }
        set({ projects });
        persist();
      },
      restoreWorkspace: (workspace) => mutate(() => {
        const projects = workspace.projects.map((project) => withLegacyControllerModes(project, workspace.libraries));
        return {
          ...workspace,
          projects,
          libraries: withStockCatalogAdditions(refreshAuditedControllerSpecs(workspace.libraries)),
          activeProjectId: projects.find((project) => project.id === workspace.activeProjectId)?.id ?? projects[0]?.id,
          activeTab: 'setup',
          selectedRunId: undefined,
        };
      }),

      createProject: (partial = {}) => {
        const project = createBlankProject(partial);
        const { projects, activeProjectId } = get();
        const standard = projects.find(p => p.id === activeProjectId)?.assumptions.wireStandard;
        if (!partial.assumptions && standard) project.assumptions.wireStandard = standard;
        mutate((state) => ({ projects: [...state.projects, project], activeProjectId: project.id, selectedRunId: undefined }));
        recordUsage('project_created');
        if (projects.length === 1) recordUsage('second_project_created');
        return project.id;
      },

      duplicateProject: (projectId) => {
        const { projects } = get();
        const source = projects.find(project => project.id === projectId);
        if (!source) return undefined;
        const base = source.name.trim().replace(/ \(Copy(?: \d+)?\)$/, '') || 'Project';
        const names = new Set(projects.map(project => project.name.trim()));
        let name = `${base} (Copy)`;
        for (let n = 2; names.has(name); n++) name = `${base} (Copy ${n})`;

        const copy = structuredClone(source);
        if (isExampleProject(source)) copy.isExample = false;
        const now = timestamp();
        copy.id = id();
        copy.name = name;
        copy.createdAt = now;
        copy.updatedAt = now;
        // Keep project-local IDs so wiring, layout and BOM references still resolve.
        for (const run of copy.runs) run.projectId = copy.id;
        mutate(state => ({ projects: [...state.projects, copy], activeProjectId: copy.id, selectedRunId: undefined }));
        insights?.copied(copy);
        recordUsage('project_duplicated');
        if (projects.length === 1) recordUsage('second_project_created');
        return copy.id;
      },

      loadExampleProject: () => {
        const project = createExampleProject();
        mutate((state) => ({ projects: [...state.projects, project], activeProjectId: project.id }));
        recordUsage('example_loaded');
        return project.id;
      },

      recalculateAutoPower: (projectId, options) => mutate(state => ({
        projects: replaceProject(state.projects, projectId, project => recalculateAutoPower(project, state.libraries, options)),
      })),

      updateProject: (projectId, updates) => {
        mutateProject(projectId, (project) => {
          const merged = { ...project, ...updates };
          if (updates.name !== undefined && updates.name !== project.name && isExampleProject(project)) merged.isExample = false;
          if (updates.lightingModules) {
            const lost = lostEthernetInputs(merged.controllers, updates.lightingModules);
            if (lost.length) merged.controllers = merged.controllers.map(c => lost.includes(c) ? { ...c, ethernetInput: undefined } : c);
          }
          return updates.assumptions ? withAutoControllers(merged, get().libraries) : merged;
        });
      },

      deleteProject: (projectId) => {
        mutate((state) => {
          const projects = state.projects.filter((project) => project.id !== projectId);
          return {
            projects,
            activeProjectId: state.activeProjectId === projectId ? projects[0]?.id : state.activeProjectId,
            selectedRunId: state.activeProjectId === projectId ? undefined : state.selectedRunId,
          };
        });
      },

      setActiveProject: (projectId) => {
        mutate(() => ({ activeProjectId: projectId, selectedRunId: undefined }));
      },

      importProjectJson: (json, confirmed) => {
        try {
          const { backup, ...rawProject } = projectBackupSchema.parse(JSON.parse(json.replace(/^\uFEFF/, '')));
          const project = backup ? withLegacyControllerModes(rawProject as Project, backup.libraries as Libraries) : rawProject;
          const state = get();
          const previous = state.projects.find((candidate) => candidate.id === project.id);
          const warnings: string[] = [];
          if (previous && !sameWorkspaceValue(projectSchema.parse(previous), project)) {
            warnings.push(`Replace the local project "${previous.name}" with the imported version?`);
          }
          let libraries = state.libraries;
          if (backup) {
            backup.libraries = normalizeImportedLibraries(backup.libraries as Libraries) as typeof backup.libraries;
            const localParsed = librariesSchema.safeParse(state.libraries);
            const local = localParsed.success ? localParsed.data : state.libraries;
            const seedParsed = librariesSchema.safeParse(createSeedLibraries());
            const pristine = !state.projects.length && localParsed.success && seedParsed.success
              && sameWorkspaceValue(local, seedParsed.data);
            if (pristine) {
              libraries = backup.libraries;
            } else {
              let conflicts = 0;
              function merge<T extends { id: string }>(current: T[], incoming: T[]) {
                const byId = new Map(current.map((item) => [item.id, item]));
                for (const item of incoming) {
                  const old = byId.get(item.id);
                  if (old && !sameWorkspaceValue(old, item)) conflicts += 1;
                  byId.set(item.id, item);
                }
                return [...byId.values()];
              }
              libraries = {
                leds: merge(local.leds, backup.libraries.leds),
                controllers: merge(local.controllers, backup.libraries.controllers),
                distros: merge(local.distros, backup.libraries.distros),
                powerSupplies: merge(local.powerSupplies, backup.libraries.powerSupplies),
                receivers: merge(local.receivers, backup.libraries.receivers),
                accessories: merge(local.accessories, backup.libraries.accessories),
              };
              if (conflicts) warnings.push(`Replace ${conflicts} differing shared library items? This may change calculations for other projects.`);
            }
          }
          if (warnings.length && !confirmed) return { success: false, confirmation: warnings.join('\n\n') };
          const sanitizedProject = initializeLegacyReceivers({
            ...project,
            runs: sanitizeProjectRuns(project.runs, backup?.libraries ?? libraries),
          } as Project, backup?.libraries ?? libraries);
          mutate(() => ({
            projects: upsertById(state.projects, sanitizedProject),
            activeProjectId: project.id,
            selectedRunId: undefined,
            libraries,
            unitSystem: backup?.unitSystem ?? state.unitSystem,
          }));
          recordUsage('project_imported');
          return { success: true, projectId: project.id };
        } catch (error) {
          return { success: false, error: error instanceof Error ? error.message : 'Invalid JSON' };
        }
      },

      exportProjectJson: (projectId) => {
        const state = get();
        const idToExport = projectId ?? state.activeProjectId;
        const project = state.projects.find((candidate) => candidate.id === idToExport);
        return project
          ? JSON.stringify(projectBackupSchema.parse({
            ...project,
            backup: { version: 1, libraries: state.libraries, unitSystem: state.unitSystem },
          }), null, 2)
          : undefined;
      },

      addRun: (projectId, run = {}) => {
        const runId = id();
        mutateProject(projectId, (project) => {
          const { libraries } = get();
          const defaults = 'injectionModeOverride' in run ? {} : newStripInjection(project.assumptions);
          const added = defaultRun(projectId, libraries, { ...defaults, ...run, id: runId });
          const runs = sanitizeProjectRuns([...project.runs, added], libraries);
          return withAutoControllers(withDefaultDistroForNewRun(project, runs, runId, libraries), libraries);
        });
        set({ selectedRunId: runId });
        persist();
        recordUsage('strip_added');
        return runId;
      },

      updateRun: (projectId, runId, updates) => {
        mutateProject(projectId, (project) => {
          const before = project.runs.find((run) => run.id === runId);
          const { runs, dcReturns } = patchProjectRuns(project, new Set([runId]), updates, get().libraries);
          const after = runs.find((run) => run.id === runId);
          // Only actual template-field edits mark the run as the drop template —
          // selection, name, wiring, notes, and no-ops don't count.
          const configChanged = before && after && !sameWorkspaceValue(runConfiguration(before), runConfiguration(after));
          const powerChanged = before && after && (
            before.psuInstanceId !== after.psuInstanceId || before.distroInstanceId !== after.distroInstanceId
            || before.powerDisconnected !== after.powerDisconnected || before.powerFromRunId !== after.powerFromRunId
            || before.powerReceiverId !== after.powerReceiverId || before.powerControllerId !== after.powerControllerId
            || before.powerStepDownId !== after.powerStepDownId
            || before.controllerPowerOutput !== after.controllerPowerOutput
            || before.psuGroupId !== after.psuGroupId
            || automaticGroupKey(before, get().libraries, project) !== automaticGroupKey(after, get().libraries, project)
          );
          return withAutoControllers({ ...project, runs, dcReturns, ...(configChanged ? { lastConfiguredRunId: runId } : {}), ...(powerChanged ? withoutAutoSupplyPins(project, [`run:${runId}`]) : {}) }, get().libraries);
        });
      },

      duplicateRun: (projectId, runId, options) => {
        const source = options?.source ?? get().projects.find((project) => project.id === projectId)?.runs.find((run) => run.id === runId);
        if (!source) return undefined;
        const copyId = id();
        mutateProject(projectId, (project) => {
          const name = options?.name ?? nextDuplicateName(source.name.trim() || 'Strip', new Set(project.runs.map(run => run.name.trim())));
          if (options?.disconnected) {
            // Copy configuration only, before any automatic hardware can be allocated.
            const copy = defaultRun(projectId, get().libraries, {
              ...runConfiguration(source), id: copyId, name, group: source.group, notes: source.notes,
              preferredControllerId: source.preferredControllerId, preferredPsuId: source.preferredPsuId,
              powerDisconnected: true, dataDisconnected: true,
            });
            return { ...project, runs: [...project.runs, copy] };
          }
          const defaultDistro = defaultAutoDistro(project);
          const copy = {
            ...source,
            distroInstanceId: defaultDistro && source.distroInstanceId === defaultDistro.id ? undefined : source.distroInstanceId,
            id: copyId,
            name,
            distroOutput: undefined,
            psuOutput: undefined,
            injectionOutputs: undefined,
            powerInputAtInjection: undefined,
            powerFromRunId: undefined,
            dataFromRunId: undefined,
            pixelSignalGround: undefined,
            // One-strip-per-output mode: the copy must not inherit the source's manual
            // pin or disconnect, or it would silently share/bypass the port allocator.
            ...(usesSeparateAutoOutputs(project) ? {
              controllerInstanceId: undefined,
              controllerPort: undefined,
              dataDisconnected: undefined,
            } : {}),
          };
          return withAutoControllers(withDefaultDistroForNewRun(project, [...project.runs, copy], copyId, get().libraries), get().libraries);
        });
        set({ selectedRunId: copyId });
        return copyId;
      },

      deleteRun: (projectId, runId) => {
        mutateProject(projectId, (project) => ({
          ...project,
          ...(project.lastConfiguredRunId === runId ? { lastConfiguredRunId: undefined } : {}),
          ...withoutAutoSupplyPins(project, [`run:${runId}`]),
          runs: project.runs.filter((run) => run.id !== runId).map((run) => ({
            ...run,
            powerDisconnected: run.powerFromRunId === runId ? true : run.powerDisconnected,
            powerFromRunId: run.powerFromRunId === runId ? undefined : run.powerFromRunId,
            dataDisconnected: run.dataFromRunId === runId ? true : run.dataDisconnected,
            dataFromRunId: run.dataFromRunId === runId ? undefined : run.dataFromRunId,
          })),
        }));
        if (get().selectedRunId === runId) {
          set({ selectedRunId: undefined });
          persist();
        }
      },

      reorderRuns: (projectId, fromIndex, toIndex) => {
        const project = get().projects.find((candidate) => candidate.id === projectId);
        if (!project || fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= project.runs.length || toIndex >= project.runs.length) return;
        mutateProject(projectId, (current) => {
          const runs = [...current.runs];
          const [moved] = runs.splice(fromIndex, 1);
          runs.splice(toIndex, 0, moved);
          return { ...current, runs };
        });
      },

      bulkUpdateRuns: (projectId, runIds, updates) => {
        const ids = new Set(runIds);
        mutateProject(projectId, (project) => {
          const { runs, dcReturns } = patchProjectRuns(project, ids, updates, get().libraries);
          let lastConfigured: string | undefined;
          const changedTargets = runIds.flatMap((runId) => {
            const before = project.runs.find((run) => run.id === runId);
            const after = runs.find((run) => run.id === runId);
            if (!before || !after) return [];
            if (!sameWorkspaceValue(runConfiguration(before), runConfiguration(after))) lastConfigured = runId;
            return (
              before.psuInstanceId !== after.psuInstanceId || before.distroInstanceId !== after.distroInstanceId
              || before.powerDisconnected !== after.powerDisconnected || before.powerFromRunId !== after.powerFromRunId
              || before.powerStepDownId !== after.powerStepDownId
              || before.psuGroupId !== after.psuGroupId
              || automaticGroupKey(before, get().libraries, project) !== automaticGroupKey(after, get().libraries, project)
            ) ? [`run:${runId}`] : [];
          });
          return withAutoControllers({ ...project, runs, dcReturns, ...(lastConfigured ? { lastConfiguredRunId: lastConfigured } : {}), ...(changedTargets.length ? withoutAutoSupplyPins(project, changedTargets) : {}) }, get().libraries);
        });
      },

      addProjectController: (projectId, controller = {}, keepUnassignedRunIds) => {
        const controllerId = id();
        mutateProject(projectId, (project) => {
          const instance: ProjectController = {
            id: controllerId,
            controllerLibraryId: get().libraries.controllers[0]?.id ?? '',
            label: 'New Controller',
            protocol: 'Art-Net',
            ipAddress: '',
            startUniverse: project.assumptions.defaultStartUniverse,
            ...controller,
          };
          const product = longRangeProductOf(instance, get().libraries);
          if (product && instance.receivers === undefined) {
            const receivers = createInitialReceivers(instance, product, get().libraries, receiverLabels(project), project, project.assumptions.preferredReceiverBySender?.[product.id]);
            if (receivers.length > 0) instance.receivers = receivers;
          }
          // Manual diagram additions must not claim orphan automatic data roots; explicitly assigned runs are untouched.
          const runs = keepUnassignedRunIds?.length
            ? project.runs.map((run) => keepUnassignedRunIds.includes(run.id) && !run.controllerInstanceId && !run.dataFromRunId && !run.dataDisconnected
              ? { ...run, dataDisconnected: true }
              : run)
            : project.runs;
          const disconnectAc = instance.powerDisconnected && get().libraries.controllers.find(p => p.id === instance.controllerLibraryId)?.acInput;
          return {
            ...project, runs, controllers: [...project.controllers, instance],
            ...(disconnectAc ? setMainSource(project, `controller:${controllerId}`, 'off') : {}),
          };
        });
        return controllerId;
      },

      updateProjectController: (projectId, controllerId, updates) => {
        mutateProject(projectId, (project) => {
          const libraries = get().libraries;
          const patchOne = (controller: ProjectController): ProjectController => {
            if (controller.id !== controllerId) return controller;
            let next = controllerPowerPatch(controller, updates);
            const modelChanged = updates.controllerLibraryId !== undefined && updates.controllerLibraryId !== controller.controllerLibraryId;
            const nextProduct = libraries.controllers.find((product) => product.id === next.controllerLibraryId);
            if (modelChanged) {
              next = { ...next, ethernetEnabled: undefined };
              // A stale F16v4 Board Configuration must never carry across model changes —
              // not even away and back, since modes are controller firmware state.
              if (nextProduct?.id !== FALCON_F16V4_ID && next.f16v4BoardMode !== undefined) next = { ...next, f16v4BoardMode: undefined };
              if (nextProduct?.acInput) {
                next = {
                  ...next,
                  powerPsuInstanceId: undefined,
                  powerDistroInstanceId: undefined,
                  psuOutput: undefined,
                  distroOutput: undefined,
                  autoSupply: undefined,
                  powerDisconnected: undefined,
                };
              }
              const product = longRangeProductOf(next, libraries);
              if (product) {
                if (next.receivers === undefined) {
                  const receivers = createInitialReceivers(next, product, libraries, receiverLabels(project));
                  if (receivers.length > 0) next = { ...next, receivers };
                }
              } else if (next.receivers !== undefined) {
                next = { ...next, receivers: undefined };
              }
            }
            if (next.ethernetInput && !hasControllerEthernet(next)) next = { ...next, ethernetInput: undefined };
            // The UI unchecks expanded mode by passing undefined, so compare effective values.
            const modeChanged = Boolean(next.expandedMode) !== Boolean(controller.expandedMode);
            const f16ModeChanged = falconF16v4Layout(nextProduct, next)?.mode !== falconF16v4Layout(nextProduct, controller)?.mode;
            if (modeChanged || modelChanged || f16ModeChanged) {
              const product = longRangeProductOf(next, libraries);
              if (product?.longRange && next.receivers?.length) {
                const compatible = compatibleReceivers(product, next, libraries);
                next = {
                  ...next,
                  receivers: next.receivers.map((board) => {
                    let patched = board;
                    // Swap receiver models that are incompatible in the new mode/model
                    // to the first compatible model (e.g. T8-S R2F-S <-> R4D-S). An F16
                    // layout-only change never substitutes models: its receiver matrix
                    // is constant across board configurations.
                    if ((modeChanged || modelChanged) && !compatible.some((receiver) => receiver.id === patched.receiverProductId) && compatible.length > 0) {
                      patched = { ...patched, receiverProductId: compatible[0].id };
                    }
                    // Never leave boards connected to sockets inactive in the new configuration.
                    // Board id, DC feed and chain order are retained for reconnection.
                    if (patched.senderPort !== undefined && !senderPortNumbers(product, next).includes(patched.senderPort)) {
                      patched = { ...patched, senderPort: undefined };
                    }
                    return patched;
                  }),
                };
              }
            }
            return next;
          };
          // Compute the patched controller once so generated receiver ids are stable.
          const before = project.controllers.find((controller) => controller.id === controllerId);
          const patchedById = new Map(project.controllers.map((controller) => [controller.id, patchOne(controller)]));
          const after = before ? patchedById.get(before.id) : undefined;
          const modelChanged = before && after && before.controllerLibraryId !== after.controllerLibraryId;
          const outputs = modelChanged ? pixelGroundPortCount(libraries.controllers.find(p => p.id === after.controllerLibraryId)) : 0;
          if (modelChanged && after.distroGrounds) {
            after.distroGrounds = Object.fromEntries(Object.entries(after.distroGrounds).filter(([port]) => +port <= outputs));
          }
          const nextProject = {
            ...project,
            ...(modelChanged && { distros: project.distros.map(d => trimControllerGrounds(d, controllerId, outputs)) }),
            controllers: project.controllers.map((controller) => patchedById.get(controller.id) ?? controller),
            ...(before && after && controllerPowerChanged(before, after) ? withoutAutoSupplyPins(project, [`controller:${controllerId}`]) : {}),
          };
          return reconcileReceiverRunPorts(project, nextProject, libraries);
        });
      },

      deleteProjectController: (projectId, controllerId) => {
        mutateProject(projectId, (project) => {
          const receiverIds = new Set((project.controllers.find((controller) => controller.id === controllerId)?.receivers ?? []).map((receiver) => receiver.id));
          return {
            ...project,
            ...withoutAutoSupplyPins(project, [`controller:${controllerId}`]),
            controllers: project.controllers.filter((controller) => controller.id !== controllerId),
            distros: project.distros.map(distro => trimControllerGrounds(
              distro.controllerInstanceId === controllerId ? { ...distro, controllerInstanceId: undefined } : distro, controllerId, 0,
            )),
            runs: project.runs.map((run) => {
              let next = run;
              if (next.controllerInstanceId === controllerId) next = { ...next, controllerInstanceId: undefined, controllerPort: undefined };
              if (next.powerReceiverId && receiverIds.has(next.powerReceiverId)) next = { ...next, powerReceiverId: undefined, receiverPowerOutput: undefined, powerDisconnected: true };
              if (next.powerControllerId === controllerId) next = { ...next, powerControllerId: undefined, controllerPowerOutput: undefined, powerDisconnected: true };
              if (next.pixelSignalGround?.controllerId === controllerId) next = { ...next, pixelSignalGround: undefined };
              return next;
            }),
          };
        });
      },

      addReceiver: (projectId, controllerId, options) => {
        const state = get();
        const project = state.projects.find((candidate) => candidate.id === projectId);
        const controller = project?.controllers.find((candidate) => candidate.id === controllerId);
        const product = controller ? longRangeProductOf(controller, state.libraries) : undefined;
        if (!project || !controller || !product?.longRange) return undefined;
        // An explicitly requested model is honored even when incompatible in the sender's
        // current mode — receiver settings surface the wrong-mode warning and mode-switch
        // flow. A requested model missing from the library is never silently substituted.
        let receiverProduct: ReceiverProduct | undefined;
        if (options?.receiverProductId) {
          receiverProduct = state.libraries.receivers.find((receiver) => receiver.id === options.receiverProductId);
        } else {
          receiverProduct = compatibleReceivers(product, controller, state.libraries)[0];
        }
        if (!receiverProduct) return undefined;
        // Chain-aware capacity: point-to-point senders need a completely free RJ45 port,
        // chain senders need a chain with enough free slots for the board.
        const senderPort = options?.disconnected ? undefined : firstChainPortWithCapacity(controller, product, receiverProduct, state.libraries);
        if (!options?.disconnected && senderPort === undefined) return undefined;
        const receiverId = id();
        mutateProject(projectId, (current) => ({
          ...current,
          controllers: current.controllers.map((candidate) => {
            if (candidate.id !== controllerId) return candidate;
            const boards = candidate.receivers ?? [];
            return {
              ...candidate,
              receivers: [...boards, {
                id: receiverId,
                label: options?.label ?? nextReceiverLabel(receiverLabels(current)),
                receiverProductId: receiverProduct.id,
                senderPort,
              }],
            };
          }),
        }));
        return receiverId;
      },

      convertControllerToReceiver: (projectId, controllerId, receiverProductId) => {
        const state = get();
        const project = state.projects.find((candidate) => candidate.id === projectId);
        const controller = project?.controllers.find((candidate) => candidate.id === controllerId);
        const receiverProduct = state.libraries.receivers.find((candidate) => candidate.id === receiverProductId);
        if (!project || !controller || !receiverProduct) return undefined;
        // The host must be a different long-range sender with a free board slot —
        // the converted controller ceases to exist, so it can never host the board
        // on itself. Senders supporting the model in either mode are preferred.
        const host = conversionHostFor(project, state.libraries, controllerId, receiverProductId);
        if (!host) return undefined;
        const receiverId = id();
        mutateProject(projectId, (current) => {
          const nestedBoardIds = new Set((current.controllers.find((candidate) => candidate.id === controllerId)?.receivers ?? []).map((receiver) => receiver.id));
          return {
            ...current,
            ...withoutAutoSupplyPins(current, [`controller:${controllerId}`]),
            controllers: current.controllers
              .filter((candidate) => candidate.id !== controllerId)
              .map((candidate) => {
                if (candidate.id !== host.instance.id) return candidate;
                const boards = candidate.receivers ?? [];
                return {
                  ...candidate,
                  receivers: [...boards, {
                    id: receiverId,
                    label: nextReceiverLabel(receiverLabels(current)),
                    receiverProductId,
                    senderPort: firstChainPortWithCapacity(candidate, host.product, receiverProduct, state.libraries),
                    // The receiver inherits the removed controller's DC power feed —
                    // receiver boards need local power and this is almost always the
                    // supply the user already wired for the hardware at this spot.
                    powerPsuInstanceId: controller.powerPsuInstanceId,
                    powerDistroInstanceId: controller.powerDistroInstanceId,
                    psuOutput: controller.psuOutput,
                    distroOutput: controller.distroOutput,
                  }],
                };
              }),
            distros: current.distros.map((distro) => distro.controllerInstanceId === controllerId ? { ...distro, controllerInstanceId: undefined } : distro),
            runs: current.runs.map((run) => {
              let next = run;
              if (next.controllerInstanceId === controllerId) next = { ...next, controllerInstanceId: undefined, controllerPort: undefined };
              if (next.powerReceiverId && nestedBoardIds.has(next.powerReceiverId)) next = { ...next, powerReceiverId: undefined, receiverPowerOutput: undefined, powerDisconnected: true };
              if (next.powerControllerId === controllerId) next = { ...next, powerControllerId: undefined, controllerPowerOutput: undefined, powerDisconnected: true };
              return next;
            }),
          };
        });
        return receiverId;
      },

      updateReceiver: (projectId, controllerId, receiverId, updates, targetControllerId) => {
        mutateProject(projectId, (project) => {
          const libraries = get().libraries;
          const source = project.controllers.find((candidate) => candidate.id === controllerId);
          const board = (source?.receivers ?? []).find((candidate) => candidate.id === receiverId);
          if (!source || !board) return project;
          const targetId = targetControllerId ?? controllerId;
          const target = project.controllers.find((candidate) => candidate.id === targetId);
          const targetProduct = target ? longRangeProductOf(target, libraries) : undefined;
          if (!target || !targetProduct?.longRange) return project;

          const crossOwner = targetId !== controllerId;
          const movedProduct = libraries.receivers.find((candidate) => candidate.id === (updates.receiverProductId ?? board.receiverProductId));
          // Reject cross-owner moves onto a sender without chain capacity for the board.
          if (crossOwner && !senderHasCapacityFor(target, targetProduct, movedProduct, libraries)) return project;
          const nextBoard: ProjectReceiver = { ...board, ...updates, id: board.id };
          if (updates.powerStepDownId) {
            nextBoard.powerPsuInstanceId = nextBoard.powerDistroInstanceId = undefined;
            nextBoard.psuOutput = nextBoard.distroOutput = undefined;
          } else if ('powerPsuInstanceId' in updates || 'powerDistroInstanceId' in updates) {
            nextBoard.powerStepDownId = undefined;
          }
          // Enforce a compatible target: the board model must be compatible with the owning sender.
          if (!compatibleReceivers(targetProduct, target, libraries).some((receiver) => receiver.id === nextBoard.receiverProductId)) {
            if (crossOwner) return project;
            if (updates.receiverProductId) nextBoard.receiverProductId = board.receiverProductId;
          }
          const nextProduct = libraries.receivers.find((candidate) => candidate.id === nextBoard.receiverProductId);
          // Moves through the sender dropdown carry no explicit RJ45 port: pick the first one with capacity.
          if (crossOwner && !('senderPort' in updates)) {
            nextBoard.senderPort = firstChainPortWithCapacity(target, targetProduct, nextProduct, libraries);
          }
          // F16v4: an explicitly targeted RJ45 jack that cannot host the board rejects the
          // move outright — silently falling back to another jack or the old position would
          // re-cable hardware the user did not choose. Same-owner model swaps onto a chain
          // the larger board no longer fits are reverted the same way.
          const f16Target = falconF16v4Layout(targetProduct, target) !== undefined;
          // Enforce the RJ45/chain assignment. Point-to-point senders require unique ports;
          // chain senders allow sharing within the chain slot capacity.
          if (nextBoard.senderPort !== undefined) {
            const valid = isChainSender(targetProduct)
              ? boardFitsOnPort(target, targetProduct, nextBoard.senderPort, nextProduct, libraries, receiverId)
              : (() => {
                  const max = chainPortCount(targetProduct);
                  const occupied = (target.receivers ?? []).some((candidate) => candidate.id !== receiverId && candidate.senderPort === nextBoard.senderPort);
                  return Number.isInteger(nextBoard.senderPort) && nextBoard.senderPort >= 1 && nextBoard.senderPort <= max && !occupied;
                })();
            if (!valid) {
              // F16v4: never silently re-cable onto a jack the user did not choose or apply a
              // model change the chain cannot host. Power-only edits on an existing invalid
              // imported board carry neither field and still fall through to the fallback.
              if (f16Target && (updates.senderPort !== undefined || updates.receiverProductId !== undefined)) return project;
              nextBoard.senderPort = crossOwner ? firstChainPortWithCapacity(target, targetProduct, nextProduct, libraries, receiverId) : board.senderPort;
            }
          }

          const controllers = project.controllers.flatMap((candidate) => {
            if (candidate.id === controllerId && targetId !== controllerId) {
              return [{ ...candidate, receivers: (candidate.receivers ?? []).filter((receiver) => receiver.id !== receiverId) }];
            }
            if (candidate.id === targetId) {
              const boards = targetId === controllerId
                ? (candidate.receivers ?? []).map((receiver) => receiver.id === receiverId ? nextBoard : receiver)
                : [...(candidate.receivers ?? []), nextBoard];
              return [{ ...candidate, receivers: boards }];
            }
            return [candidate];
          });
          const nextProject = { ...project, controllers };
          return reconcileReceiverRunPorts(project, nextProject, libraries);
        });
      },

      cableReceiverAfter: (projectId, upstreamReceiverId, receiverId) => {
        mutateProject(projectId, (project) => {
          const libraries = get().libraries;
          const ownerOf = (boardId: string) => project.controllers.find((candidate) => (candidate.receivers ?? []).some((board) => board.id === boardId));
          const upstreamOwner = ownerOf(upstreamReceiverId);
          const upstream = (upstreamOwner?.receivers ?? []).find((board) => board.id === upstreamReceiverId);
          const boardOwner = ownerOf(receiverId);
          const board = (boardOwner?.receivers ?? []).find((candidate) => candidate.id === receiverId);
          if (!upstreamOwner || !upstream || !boardOwner || !board || upstream.senderPort === undefined) return project;
          if (upstreamOwner.id !== boardOwner.id) return project;
          const product = longRangeProductOf(upstreamOwner, libraries);
          if (!product || !isChainSender(product)) return project;
          const receiverProduct = libraries.receivers.find((candidate) => candidate.id === board.receiverProductId);
          // The chain must have room for the board beyond the upstream position — physically
          // slots are positional across the whole chain, so check total chain capacity.
          if (!boardFitsOnPort(upstreamOwner, product, upstream.senderPort, receiverProduct, libraries, receiverId)) return project;
          const boards = (upstreamOwner.receivers ?? []).filter((candidate) => candidate.id !== receiverId);
          const upstreamIndex = boards.findIndex((candidate) => candidate.id === upstreamReceiverId);
          const nextBoard = { ...board, senderPort: upstream.senderPort };
          boards.splice(upstreamIndex + 1, 0, nextBoard);
          const nextProject = {
            ...project,
            controllers: project.controllers.map((candidate) => candidate.id === upstreamOwner.id ? { ...candidate, receivers: boards } : candidate),
          };
          return reconcileReceiverRunPorts(project, nextProject, libraries);
        });
      },

      reorderChainReceiver: (projectId, controllerId, receiverId, delta) => {
        // Chain order is the physical daisy-chain order — swapping positions in the
        // receivers array re-cables the chain and re-addresses downstream strings.
        // Runs follow their physical receiver output: slot addressing renumbers logical
        // ports, so the run-port reconciliation remaps affected assignments.
        mutateProject(projectId, (project) => {
          const nextProject = {
            ...project,
            controllers: project.controllers.map((candidate) => {
              if (candidate.id !== controllerId) return candidate;
              const boards = [...(candidate.receivers ?? [])];
              const index = boards.findIndex((board) => board.id === receiverId);
              if (index < 0) return candidate;
              const port = boards[index].senderPort;
              const samePort = boards.map((board, boardIndex) => ({ board, boardIndex })).filter((entry) => entry.board.senderPort === port);
              const position = samePort.findIndex((entry) => entry.board.id === receiverId);
              const swapEntry = samePort[position + delta];
              if (!swapEntry) return candidate;
              [boards[index], boards[swapEntry.boardIndex]] = [boards[swapEntry.boardIndex], boards[index]];
              return { ...candidate, receivers: boards };
            }),
          };
          return reconcileReceiverRunPorts(project, nextProject, get().libraries);
        });
      },

      deleteReceiver: (productId) => {
        mutate((state) => ({ libraries: { ...state.libraries, receivers: state.libraries.receivers.filter((product) => product.id !== productId) } }));
      },

      deleteProjectReceiver: (projectId, controllerId, receiverId) => {
        mutateProject(projectId, (project) => {
          const nextProject = {
            ...project,
            controllers: project.controllers.map((candidate) => candidate.id === controllerId
              ? { ...candidate, receivers: (candidate.receivers ?? []).filter((receiver) => receiver.id !== receiverId) }
              : candidate),
            // Removing the board removes the feed — runs become explicitly unpowered rather
            // than silently falling back to automatic supplies.
            runs: project.runs.map((run) => run.powerReceiverId === receiverId
              ? { ...run, powerReceiverId: undefined, receiverPowerOutput: undefined, powerDisconnected: true }
              : run),
          };
          return reconcileReceiverRunPorts(project, nextProject, get().libraries);
        });
      },

      addProjectPsu: (projectId, psu = {}, disconnectMains = false) => {
        const psuId = id();
        mutateProject(projectId, (project) => ({
          ...project,
          psus: [...project.psus, {
            id: psuId,
            psuProductId: get().libraries.powerSupplies[0]?.id ?? '',
            label: `PSU ${project.psus.length + 1}`,
            ...psu,
          }],
          ...(disconnectMains ? setMainSource(project, `instance:${psuId}`, 'off') : {}),
        }));
        return psuId;
      },

      updateProjectPsu: (projectId, psuId, updates) => {
        mutateProject(projectId, (project) => ({
          ...project,
          psus: project.psus.map((psu) => psu.id === psuId ? { ...psu, ...updates, id: psu.id } : psu),
        }));
      },

      deleteProjectPsu: (projectId, psuId) => {
        mutateProject(projectId, (project) => ({
          ...project,
          ...withoutDcGroundBonds(project, `psu:${psuId}`),
          ...(project.distros.some((board) => board.id === project.autoAssignDistroId && board.psuInstanceId === psuId) ? { autoAssignDistroId: undefined } : {}),
          psus: project.psus.filter((psu) => psu.id !== psuId),
          lightingModules: project.lightingModules?.map(module => module.kind === 'decoder' && module.psuInstanceId === psuId
            ? { ...module, psuInstanceId: undefined, psuOutput: undefined } : module),
          runs: project.runs.map((run) => run.psuInstanceId === psuId ? { ...run, psuInstanceId: undefined, psuOutput: undefined, powerInputAtInjection: undefined } : run),
          distros: project.distros.map((distro) => distro.busBar?.returnPsuId === psuId
            ? { ...distro, busBar: { ...distro.busBar, returnPsuId: undefined, returns: groundOnlyReturns(distro.busBar) } }
            : distro.psuInstanceId === psuId ? { ...distro, psuInstanceId: undefined, psuOutput: undefined } : distro),
          controllers: project.controllers.map((controller) => ({
            ...(controller.powerPsuInstanceId === psuId ? { ...controller, powerPsuInstanceId: undefined, psuOutput: undefined } : controller),
            receivers: controller.receivers?.map((receiver) => receiver.powerPsuInstanceId === psuId ? { ...receiver, powerPsuInstanceId: undefined, psuOutput: undefined } : receiver),
          })),
          ...(project.stepDowns ? {
            stepDowns: project.stepDowns.map((stepDown) => stepDown.psuInstanceId === psuId
              ? { ...stepDown, psuInstanceId: undefined, psuOutput: undefined }
              : stepDown),
          } : {}),
        }));
      },

      addProjectStepDown: (projectId) => {
        const stepDownId = id();
        mutateProject(projectId, (project) => ({
          ...project,
          stepDowns: [...(project.stepDowns ?? []), {
            id: stepDownId,
            label: `Step Down ${(project.stepDowns?.length ?? 0) + 1}`,
            ratedOutputWatts: 120,
            efficiencyPercent: 90,
          }],
        }));
        return stepDownId;
      },

      updateProjectStepDown: (projectId, stepDownId, updates) => {
        mutateProject(projectId, (project) => ({
          ...project,
          stepDowns: project.stepDowns?.map((unit) => {
            if (unit.id !== stepDownId) return unit;
            const next = { ...unit, ...updates, id: unit.id };
            if (next.psuInstanceId !== unit.psuInstanceId) next.psuOutput = updates.psuOutput;
            if (!next.psuInstanceId) delete next.psuOutput;
            return projectStepDownSchema.safeParse(next).success ? next : unit;
          }),
        }));
      },

      deleteProjectStepDown: (projectId, stepDownId) => {
        mutateProject(projectId, (project) => {
          const diagramPositions = project.diagramPositions && Object.fromEntries(Object.entries(project.diagramPositions).filter(([key]) => key !== `stepDown:${stepDownId}`));
          return {
            ...project,
            ...withoutDcGroundBonds(project, `stepDown:${stepDownId}`),
            stepDowns: project.stepDowns?.filter((stepDown) => stepDown.id !== stepDownId),
            runs: project.runs.map((run) => run.powerStepDownId === stepDownId
              ? { ...run, powerStepDownId: undefined, powerDisconnected: true }
              : run),
            controllers: project.controllers.map(controller => ({
              ...controller,
              signalGround: controller.signalGround === `stepDown:${stepDownId}` ? null : controller.signalGround,
              receivers: controller.receivers?.map(board => board.powerStepDownId === stepDownId
                ? { ...board, powerStepDownId: undefined } : board),
            })),
            ...(diagramPositions ? { diagramPositions: Object.keys(diagramPositions).length ? diagramPositions : undefined } : {}),
          };
        });
      },

      addProjectDistro: (projectId, distro = {}) => {
        const distroId = id();
        mutateProject(projectId, (project) => ({
          ...project,
          distros: [...project.distros, {
            id: distroId,
            distroLibraryId: get().libraries.distros[0]?.id ?? '',
            label: `Distro ${project.distros.length + 1}`,
            ...distro,
          }],
        }));
        return distroId;
      },

      updateProjectDistro: (projectId, distroId, updates) => {
        mutateProject(projectId, (project) => ({
          ...project,
          distros: project.distros.map((distro) => {
            if (distro.id !== distroId) return distro;
            const next = { ...distro, ...updates, id: distro.id };
            if (updates.autoSupply) {
              next.psuInstanceId = undefined;
              next.psuProductId = undefined;
              next.psuOutput = undefined;
            } else if (updates.psuInstanceId) {
              next.psuProductId = undefined;
              next.autoSupply = undefined;
            } else if (updates.psuProductId) {
              next.psuInstanceId = undefined;
              next.autoSupply = undefined;
            }
            if (next.psuInstanceId !== distro.psuInstanceId) next.psuOutput = updates.psuOutput;
            if (!next.psuInstanceId) delete next.psuOutput;
            return next;
          }),
          ...(() => {
            const before = project.distros.find((distro) => distro.id === distroId);
            if (!before) return {};
            const afterBase = { ...before, ...updates, id: before.id };
            const modelChanged = afterBase.distroLibraryId !== before.distroLibraryId;
            const outputs = modelChanged ? get().libraries.distros.find(d => d.id === afterBase.distroLibraryId)?.outputCount : undefined;
            const grounds = modelChanged ? { controllers: project.controllers.map(c => trimDistroGrounds(c, distroId, outputs)) } : {};
            if (!distroPowerChanged(before, afterBase)) return grounds;
            const unpluggedDefault = project.autoAssignDistroId === distroId && !afterBase.psuInstanceId && !afterBase.psuProductId && !afterBase.autoSupply;
            return { ...grounds, ...withoutAutoSupplyPins(project, [`distro:${distroId}`]), ...(unpluggedDefault ? { autoAssignDistroId: undefined } : {}) };
          })(),
        }));
      },

      deleteProjectDistro: (projectId, distroId) => {
        mutateProject(projectId, (project) => ({
          ...project,
          ...withoutDcGroundBonds(project, `distro:${distroId}`, `dedicated:${distroId}`),
          ...(project.autoAssignDistroId === distroId ? { autoAssignDistroId: undefined } : {}),
          ...withoutAutoSupplyPins(project, [`distro:${distroId}`]),
          distros: project.distros.filter((distro) => distro.id !== distroId).map(distro => {
            const bar = distro.busBar;
            if (!bar) return distro;
            if (bar.returnSource === `distro:${distroId}` || bar.returnSource === `dedicated:${distroId}`) {
              return { ...distro, busBar: { ...bar, returnSource: undefined, returns: groundOnlyReturns(bar) } };
            }
            const key = JSON.stringify([`distro:${distroId}`, null]);
            if (!bar.returns || !Object.values(bar.returns).includes(key)) return distro;
            const returns = Object.fromEntries(Object.entries(bar.returns).filter(([, value]) => value !== key));
            return { ...distro, busBar: { ...bar, returns } };
          }),
          runs: project.runs.map((run) => run.distroInstanceId === distroId ? { ...run, distroInstanceId: undefined, distroOutput: undefined, powerInputAtInjection: undefined } : run),
          controllers: project.controllers.map((controller) => ({
            ...trimDistroGrounds(controller, distroId),
            ...(controller.powerDistroInstanceId === distroId && { powerDistroInstanceId: undefined, distroOutput: undefined }),
            receivers: controller.receivers?.map((receiver) => receiver.powerDistroInstanceId === distroId ? { ...receiver, powerDistroInstanceId: undefined, distroOutput: undefined } : receiver),
          })),
        }));
      },

      setBomOverride: (projectId, lineId, override) => {
        mutateProject(projectId, (project) => ({ ...project, bomOverrides: { ...project.bomOverrides, [lineId]: override } }));
      },

      clearBomOverride: (projectId, lineId) => {
        mutateProject(projectId, (project) => {
          const bomOverrides = { ...project.bomOverrides };
          delete bomOverrides[lineId];
          return { ...project, bomOverrides };
        });
      },

      addCustomBomLine: (projectId, line = {}) => {
        const lineId = id();
        mutateProject(projectId, (project) => ({
          ...project,
          customBomLines: [...project.customBomLines, { id: lineId, item: 'Custom Item', spec: '', quantity: 1, unitPrice: 0, ...line }],
        }));
        return lineId;
      },

      updateCustomBomLine: (projectId, lineId, updates) => {
        mutateProject(projectId, (project) => ({
          ...project,
          customBomLines: project.customBomLines.map((line) => line.id === lineId ? { ...line, ...updates, id: line.id } : line),
        }));
      },

      deleteCustomBomLine: (projectId, lineId) => {
        mutateProject(projectId, (project) => ({ ...project, customBomLines: project.customBomLines.filter((line) => line.id !== lineId) }));
      },

      upsertLed: (product) => mutate((state) => ({ libraries: { ...state.libraries, leds: upsertById(state.libraries.leds, product) } })),
      deleteLed: (productId) => mutate((state) => ({ libraries: { ...state.libraries, leds: state.libraries.leds.filter((product) => product.id !== productId) } })),
      upsertController: (product) => mutate((state) => ({ libraries: { ...state.libraries, controllers: upsertById(state.libraries.controllers, product) } })),
      deleteController: (productId) => mutate((state) => ({ libraries: { ...state.libraries, controllers: state.libraries.controllers.filter((product) => product.id !== productId) } })),
      upsertPowerSupply: (product) => mutate((state) => ({ libraries: { ...state.libraries, powerSupplies: upsertById(state.libraries.powerSupplies, product) } })),
      deletePowerSupply: (productId) => mutate((state) => ({ libraries: { ...state.libraries, powerSupplies: state.libraries.powerSupplies.filter((product) => product.id !== productId) } })),
      upsertDistro: (product) => mutate((state) => ({ libraries: { ...state.libraries, distros: upsertById(state.libraries.distros, product) } })),
      deleteDistro: (productId) => mutate((state) => ({ libraries: { ...state.libraries, distros: state.libraries.distros.filter((product) => product.id !== productId) } })),
      upsertAccessory: (product) => mutate((state) => ({ libraries: { ...state.libraries, accessories: upsertById(state.libraries.accessories, product) } })),
      deleteAccessory: (productId) => mutate((state) => ({ libraries: { ...state.libraries, accessories: state.libraries.accessories.filter((product) => product.id !== productId) } })),
      upsertReceiver: (product) => mutate((state) => ({ libraries: { ...state.libraries, receivers: upsertById(state.libraries.receivers, product) } })),
      resetLibrariesToDefaults: () => mutate(() => ({ libraries: createSeedLibraries() })),

      setTheme: (theme) => mutate(() => ({ theme })),
      setUnitSystem: (unitSystem) => mutate(() => ({ unitSystem })),
      // Sizing may change drop and injection estimates, but must not provision controllers or mains.
      setWireStandard: (projectId, wireStandard) => mutate(state => ({
        projects: replaceProject(state.projects, projectId, project => ({
          ...project, assumptions: { ...project.assumptions, wireStandard },
        })),
      })),
      setActiveTab: (activeTab) => mutate(() => ({ activeTab })),
      setSelectedRunId: (selectedRunId) => mutate(() => ({ selectedRunId })),
    };
  });
}

export type AppStore = ReturnType<typeof createAppStore>;

export function openGuestProject(state: AppState, start: 'design' | 'example') {
  const matches = (project: Project) => isExampleProject(project) === (start === 'example');
  const existing = state.projects.find(project => project.id === state.activeProjectId && matches(project))
    ?? state.projects.find(matches);
  if (existing) {
    if (existing.id !== state.activeProjectId) state.setActiveProject(existing.id);
    if (start === 'example') state.recordUsage('example_loaded');
  } else if (start === 'example') {
    state.loadExampleProject();
  } else {
    state.createProject();
  }
}

export const guestStore = createAppStore(localStorageRepository, usage.workspace('guest'));
export const AppStoreContext = createContext<AppStore>(guestStore);

export function useWorkspaceStore(): AppStore {
  return useContext(AppStoreContext);
}

export function useAppStore<T>(selector: (state: AppState) => T): T {
  return useStore(useWorkspaceStore(), selector);
}
