import type { ArtNetIndexing, ControllerProduct, Libraries, Project, ProjectController, ProtocolType, Run } from '../types/models';
import { resolveEffectiveLedProduct, type RunLoad } from './load';
import { controllerMaxPixelsPerPort, controllerOutputs, controllerPortCount, type ControllerOutput } from './receivers';
import { linkedRunGroups, validUpstreamId } from './runChains';
import { autoControllerPortMode, preferredControllerId } from './autoController';

export interface ArtNetAddress {
  displayUniverse: number;
  wireUniverse: number;
  net: number;
  subnet: number;
  universe: number;
}

export interface RunAssignment {
  runId: string;
  controllerId?: string;
  port?: number;
  assigned: boolean;
  manual: boolean;
  reason?: string;
}

export interface PatchEntry {
  runId: string;
  runName: string;
  controllerId?: string;
  controllerLabel?: string;
  port?: number;
  startUniverse: number;
  startChannel: number;
  endUniverse: number;
  endChannel: number;
  pixelStart: number;
  pixelEnd: number;
  pixelCount: number;
  channels: number;
  protocol?: ProtocolType;
  protocolDetail?: string;
  ipAddress?: string;
  artNet: ArtNetAddress;
  /** Receiver board label when the port is a receiver local output of a long-range sender. */
  receiverLabel?: string;
  /** RJ45 output number on the sender feeding the receiver. */
  senderPort?: number;
  /** Local output number on the receiver board. */
  receiverOutput?: number;
  hardwareAddress?: ControllerOutput['hardwareAddress'];
}

export interface PortUsage {
  controllerId: string;
  /** Physical board driving the pixels, absent for local controller outputs. */
  receiverId?: string;
  port: number;
  pixelCount: number;
  maxPixelsPerPort: number;
  overloaded: boolean;
  channels: number;
  universesUsed: number;
  maxFps: number;
  lowFpsWarning: boolean;
  runIds: string[];
  branched?: boolean;
  hardwareAddress?: ControllerOutput['hardwareAddress'];
}

/** Physical source of a strip's DIN, independent of its logical patch address. */
export interface PixelDataCable {
  sourceKind: 'controller' | 'receiver' | 'run';
  sourceId: string;
  output: number;
  runId: string;
  controllerId?: string;
  port?: number;
}

export interface DataPlan {
  assignments: RunAssignment[];
  patchTable: PatchEntry[];
  portUsage: PortUsage[];
  cables: PixelDataCable[];
  /** One group per physical data socket with more than one outgoing cable. */
  splitOutputs: PixelDataCable[][];
  unassignedRunIds: string[];
}

export const SPLIT_DATA_WARNING = 'Multiple data cables from one output can cause noise or flicker. All branches receive the same pixel data.';

function splitDataOutputs(cables: PixelDataCable[]): PixelDataCable[][] {
  const outputs = new Map<string, PixelDataCable[]>();
  for (const cable of cables) {
    const key = `${cable.sourceKind}:${cable.sourceId}:${cable.output}`;
    const feeds = outputs.get(key) ?? [];
    feeds.push(cable);
    outputs.set(key, feeds);
  }
  return [...outputs.values()].filter(feeds => feeds.length > 1);
}

/**
 * Converts a displayed absolute universe number to the 15-bit Art-Net wire address.
 * Zero-based display uses the number directly; one-based display subtracts one so
 * displayed universe 1 is wire universe 0 (Net 0, Subnet 0, Universe 0).
 */
export function toArtNetAddress(absUniverse: number, indexing: ArtNetIndexing): ArtNetAddress {
  const wireUniverse = indexing === 'one_based' ? absUniverse - 1 : absUniverse;
  return {
    displayUniverse: absUniverse,
    wireUniverse,
    net: Math.floor(wireUniverse / 256),
    subnet: Math.floor((wireUniverse % 256) / 16),
    universe: wireUniverse % 16,
  };
}

/**
 * Estimates maximum refresh rate. Single-wire pixels transmit 8 bits per channel
 * at dataRateKhz plus a 50 µs reset latch; SPI pixels use a 32-bit frame per pixel
 * plus 32 bits of start frame and ceil(pixels/16) end-frame bits.
 */
export function calculatePortFps(
  pixels: number,
  channelsPerPixel: number,
  protocol: 'single_wire' | 'spi' | ProtocolType,
  dataRateKhz: number,
): number {
  if (pixels <= 0 || dataRateKhz <= 0) return 0;
  const rate = dataRateKhz * 1000;
  if (protocol === 'spi') {
    const bits = 32 + pixels * 32 + Math.ceil(pixels / 16);
    return rate / bits;
  }
  const dataSeconds = (pixels * channelsPerPixel * 8) / rate;
  return 1 / (dataSeconds + 0.00005);
}

interface PortState extends ControllerOutput {
  controller: ProjectController;
  product: ControllerProduct;
  pixels: number;
  runIds: string[];
  channelsPerPixelMax: number;
  dataRateKhz: number;
  ledProtocol: 'single_wire' | 'spi';
}

export { controllerPortCount, controllerMaxPixelsPerPort };

// Use the four-channel limit for the whole output if any strip on it requires RGBW.
function pixelLimit(output: ControllerOutput, rgbw: boolean): number {
  return rgbw ? output.maxRgbwPixelsPerPort ?? output.maxPixelsPerPort : output.maxPixelsPerPort;
}

/** Estimate idle ports in the active format for all-RGBW projects; otherwise show RGB headroom. */
export function controllerPixelBudget(product: ControllerProduct | undefined, instance: ProjectController, ports: PortUsage[]) {
  const rgbwOnly = ports.length > 0 && ports.every(port => port.channels === 4 * port.pixelCount);
  const idle = controllerMaxPixelsPerPort(product, instance, rgbwOnly ? 4 : 3);
  if (!product?.maxRgbwPixelsPerPort || !ports.length) return { idle, total: product?.maxPixelsTotal ?? 0 };
  const active = ports.reduce((sum, port) => sum + port.maxPixelsPerPort, 0);
  const unused = controllerPortCount(product, instance) - ports.length;
  return { idle, total: Math.min(product.maxPixelsTotal, active + unused * idle) };
}

function controllerProducts(libraries: Libraries): Map<string, ControllerProduct> {
  return new Map(libraries.controllers.map((controller) => [controller.id, controller]));
}

function directCable(run: Run) {
  return run.dataDirect && run.controllerInstanceId && run.controllerPort !== undefined;
}

/** Resolves manual assignments and first-fit auto assignments without splitting runs or explicit chains across ports. */
export function resolvePortAssignments(project: Project, libraries: Libraries, runLoads: RunLoad[]): RunAssignment[] {
  const products = controllerProducts(libraries);
  const loadByRun = new Map(runLoads.map((load) => [load.runId, load]));
  const states = new Map<string, PortState[]>();

  for (const controller of project.controllers) {
    const product = products.get(controller.controllerLibraryId);
    if (!product) continue;
    states.set(
      controller.id,
      controllerOutputs(controller, libraries).map((output) => ({
        ...output,
        controller,
        product,
        pixels: 0,
        runIds: [],
        channelsPerPixelMax: 3,
        dataRateKhz: 800,
        ledProtocol: 'single_wire' as const,
      })),
    );
  }

  const assignments: RunAssignment[] = [];
  const totals = new Map<string, number>();
  const ledById = new Map(libraries.leds.map((led) => [led.id, led]));

  // Shared pixel-budget totals: Falcon chain outputs share the budget of their group —
  // the whole RJ45 chain on generic senders, the individual numbered firmware port on the
  // F16v4 (whose A–F receivers share each numbered port, not the whole chain).
  const chainPixels = new Map<string, number>();
  const chainKey = (state: PortState) => (
    state.sharedPixelBudgetPort === undefined ? undefined : `${state.controller.id}:${state.sharedPixelBudgetPort}`
  );

  const addToPort = (run: Run, state: PortState, manual: boolean): RunAssignment => {
    state.runIds.push(run.id);
    const baseLed = ledById.get(run.ledProductId);
    const led = baseLed ? resolveEffectiveLedProduct(run, baseLed) : undefined;
    if (led) {
      state.channelsPerPixelMax = Math.max(state.channelsPerPixelMax, led.channelsPerPixel);
      state.dataRateKhz = Math.min(state.dataRateKhz, led.dataRateKhz);
      if (led.protocol === 'spi') state.ledProtocol = 'spi';
    }
    return { runId: run.id, controllerId: state.controller.id, port: state.port, assigned: true, manual };
  };

  type AllocationUnit = { root: Run; runs: Run[]; pixels: number; missingLoad: boolean };
  const units: AllocationUnit[] = [];
  for (const runs of linkedRunGroups(project.runs, 'dataFromRunId')) {
    // Each branch sees the same stream after its parent. Only the longest path
    // consumes addresses, even though every strip still contributes to power.
    const ends = new Map<string, number>();
    let pixels = 0;
    for (const run of runs) {
      const end = (ends.get(run.dataFromRunId ?? '') ?? 0) + (loadByRun.get(run.id)?.pixels ?? 0);
      ends.set(run.id, end);
      pixels = Math.max(pixels, end);
    }
    units.push({ root: runs[0], runs, pixels, missingLoad: runs.some(run => !loadByRun.has(run.id)) });
  }

  const requiresClock = (unit: AllocationUnit) => unit.runs.some((r) => ledById.get(r.ledProductId)?.protocol === 'spi');
  const DATA_ONLY_SPI_REASON = 'Clocked SPI pixels require a data + clock output, not a data-only port';
  const AUTO_OFF_REASON = 'Automatic controller assignment is off. Select a controller and port.';
  const autoEnabled = project.assumptions.autoControllerEnabled !== false;
  const onePerOutput = autoControllerPortMode(project) === 'onePerOutput';
  const NO_UNUSED_OUTPUT_REASON = 'No unused compatible output with enough pixel capacity';

  const fits = (unit: AllocationUnit, port: PortState) => {
    const controllerTotal = totals.get(port.controller.id) ?? 0;
    const rgbw = port.channelsPerPixelMax === 4 || unit.runs.some(run => ledById.get(run.ledProductId)?.channelsPerPixel === 4);
    const key = chainKey(port);
    const chainFits = key === undefined || (chainPixels.get(key) ?? 0) + unit.pixels <= controllerMaxPixelsPerPort(port.product, port.controller);
    return !(requiresClock(unit) && port.dataOnly)
      && port.pixels + unit.pixels <= pixelLimit(port, rgbw)
      && controllerTotal + unit.pixels <= port.product.maxPixelsTotal
      && chainFits;
  };

  const firstFit = (unit: AllocationUnit, controllerIds: string[]): PortState | undefined => {
    for (const controllerId of controllerIds) {
      const port = (states.get(controllerId) ?? []).find((candidate) => (!onePerOutput || candidate.runIds.length === 0) && fits(unit, candidate));
      if (port) return port;
    }
    return undefined;
  };

  const controllerOrder = project.controllers.map((controller) => controller.id);

  // Process in priority buckets — exact pins first so automatic runs can never crowd
  // explicit wiring, then controller-only units, then preference-constrained automatic
  // units, then unconstrained automatic units. Emission below restores original order.
  const buckets = {
    direct: [] as AllocationUnit[],
    exactPin: [] as AllocationUnit[],
    controllerOnly: [] as AllocationUnit[],
    preferred: [] as AllocationUnit[],
    unconstrained: [] as AllocationUnit[],
  };
  for (const unit of units) {
    if (directCable(unit.root)) buckets.direct.push(unit);
    else if (unit.root.controllerInstanceId && unit.root.controllerPort !== undefined) buckets.exactPin.push(unit);
    else if (unit.root.controllerInstanceId) buckets.controllerOnly.push(unit);
    else if (preferredControllerId(project, unit.root)) buckets.preferred.push(unit);
    else buckets.unconstrained.push(unit);
  }

  const results = new Map<AllocationUnit, RunAssignment[]>();
  const record = (unit: AllocationUnit, manual: boolean, reason: string) => {
    results.set(unit, unit.runs.map((run) => ({ runId: run.id, assigned: false, manual, reason })));
  };
  const recordAssign = (unit: AllocationUnit, state: PortState, manual: boolean) => {
    const added = directCable(unit.root) ? Math.max(0, unit.pixels - state.pixels) : unit.pixels;
    state.pixels += added;
    totals.set(state.controller.id, (totals.get(state.controller.id) ?? 0) + added);
    const key = chainKey(state);
    if (key) chainPixels.set(key, (chainPixels.get(key) ?? 0) + added);
    results.set(unit, unit.runs.map(run => addToPort(run, state, manual)));
  };

  const processUnit = (unit: AllocationUnit) => {
    const run = unit.root;
    if (run.dataDisconnected && !run.controllerInstanceId) {
      record(unit, true, 'Data cable disconnected');
      return;
    }
    if (unit.missingLoad) {
      record(unit, Boolean(run.controllerInstanceId), 'Missing LED product or load calculation');
      return;
    }

    if (run.controllerInstanceId && run.controllerPort !== undefined) {
      const controllerPorts = states.get(run.controllerInstanceId) ?? [];
      const port = controllerPorts.find((candidate) => candidate.port === run.controllerPort);
      if (port?.dataOnly && requiresClock(unit)) {
        record(unit, true, DATA_ONLY_SPI_REASON);
      } else if (port) {
        recordAssign(unit, port, true);
      } else {
        record(unit, true, 'Manual controller or port does not exist');
      }
      return;
    }

    if (!autoEnabled) {
      // Explicit pins above remain manual; everything else needs an exact manual choice.
      record(unit, Boolean(run.controllerInstanceId), AUTO_OFF_REASON);
      return;
    }

    if (run.controllerInstanceId) {
      const port = firstFit(unit, [run.controllerInstanceId]);
      if (port) {
        recordAssign(unit, port, true);
      } else {
        record(unit, true, onePerOutput
          ? `${NO_UNUSED_OUTPUT_REASON} on the selected controller — choose another controller or port`
          : 'Selected controller has no port with sufficient capacity — choose another controller or port');
      }
      return;
    }

    const preferredId = preferredControllerId(project, run);
    if (preferredId) {
      const preferredProduct = products.get(preferredId);
      if (!preferredProduct) {
        record(unit, false, 'Preferred controller model is missing from the controller library — update the preference');
        return;
      }
      const instanceIds = project.controllers
        .filter((instance) => instance.controllerLibraryId === preferredId && states.has(instance.id))
        .map((instance) => instance.id);
      if (instanceIds.length === 0) {
        record(unit, false, `No ${preferredProduct.name} controller added to this project — add one or change the preference`);
        return;
      }
      const port = firstFit(unit, instanceIds);
      if (port) {
        recordAssign(unit, port, false);
      } else {
        record(unit, false, onePerOutput
          ? `${NO_UNUSED_OUTPUT_REASON} on any ${preferredProduct.name} — add another or allow daisy chaining`
          : `All ${preferredProduct.name} ports are full or incompatible — add another ${preferredProduct.name} or free capacity`);
      }
      return;
    }

    const port = firstFit(unit, controllerOrder);
    if (port) recordAssign(unit, port, false);
    else record(unit, false, onePerOutput
      ? `${NO_UNUSED_OUTPUT_REASON} — add controller capacity or allow daisy chaining`
      : 'No controller port with sufficient pixel capacity — add a controller or free capacity');
  };

  for (const unit of buckets.direct) processUnit(unit);
  for (const unit of buckets.exactPin) processUnit(unit);
  for (const unit of buckets.controllerOnly) processUnit(unit);
  for (const unit of buckets.preferred) processUnit(unit);
  for (const unit of buckets.unconstrained) processUnit(unit);

  for (const unit of units) {
    assignments.push(...(results.get(unit) ?? []));
  }

  return assignments;
}

/**
 * Builds a channel patch. Channels are 1-based within each universe and
 * universes contain assumptions.channelsPerUniverse channels (512 or 510). Ports on
 * a controller are laid out consecutively after prior ports' actual channel use.
 */
export function calculateDataPlan(project: Project, libraries: Libraries, runLoads: RunLoad[]): DataPlan {
  const assignments = resolvePortAssignments(project, libraries, runLoads);
  const products = controllerProducts(libraries);
  const runById = new Map(project.runs.map((run) => [run.id, run]));
  const loadByRun = new Map(runLoads.map((load) => [load.runId, load]));
  const ledById = new Map(libraries.leds.map((led) => [led.id, led]));
  const controllerById = new Map(project.controllers.map((controller) => [controller.id, controller]));

  const grouped = new Map<string, RunAssignment[]>();
  for (const assignment of assignments) {
    if (!assignment.controllerId || !assignment.port) continue;
    const key = `${assignment.controllerId}:${assignment.port}`;
    grouped.set(key, [...(grouped.get(key) ?? []), assignment]);
  }

  const patchTable: PatchEntry[] = [];
  const portUsage: PortUsage[] = [];
  const cables: PixelDataCable[] = [];
  const orderedKeys = [...grouped.keys()].sort((a, b) => {
    const [ac, ap] = a.split(':');
    const [bc, bp] = b.split(':');
    return ac === bc ? Number(ap) - Number(bp) : ac.localeCompare(bc);
  });

  const controllerOffsets = new Map<string, number>();
  const outputLookup = new Map<string, ReturnType<typeof controllerOutputs>>();
  const outputFor = (controllerId: string, port: number) => {
    let list = outputLookup.get(controllerId);
    if (!list) {
      const instance = controllerById.get(controllerId);
      list = instance ? controllerOutputs(instance, libraries) : [];
      outputLookup.set(controllerId, list);
    }
    return list.find((output) => output.port === port);
  };

  // Within a shared port, manual wiring leads the physical channel layout: exact-pin
  // units first, then controller-only manual units, then automatic units. Stable within
  // each rank so chain member order is never disturbed.
  const chainRootCache = new Map<string, Run | undefined>();
  const chainRootOf = (runId: string): Run | undefined => {
    if (chainRootCache.has(runId)) return chainRootCache.get(runId);
    let run = runById.get(runId);
    const seen = new Set<string>();
    while (run && run.dataFromRunId && !seen.has(run.id)) {
      seen.add(run.id);
      run = runById.get(run.dataFromRunId) ?? run;
    }
    chainRootCache.set(runId, run);
    return run;
  };
  const patchRank = (assignment: RunAssignment): number => {
    const root = chainRootOf(assignment.runId);
    if (root && directCable(root)) return -1;
    if (root?.controllerInstanceId && root.controllerPort !== undefined) return 0;
    if (root?.controllerInstanceId) return 1;
    return 2;
  };

  for (const key of orderedKeys) {
    const portAssignments = [...(grouped.get(key) ?? [])].sort((a, b) => patchRank(a) - patchRank(b));
    const first = portAssignments[0];
    const controller = controllerById.get(first.controllerId ?? '');
    const product = controller ? products.get(controller.controllerLibraryId) : undefined;
    if (!controller || !product) continue;
    const portOutput = outputFor(controller.id, first.port ?? 0);

    let controllerOffset = controllerOffsets.get(controller.id) ?? 0;
    let portChannelOffset = 0;
    let portPixels = 0;
    const ends = new Map<string, { pixels: number; channels: number }>();
    let tail: string | undefined;
    let maxChannelsPerPixel = 3;
    let minDataRate = Number.POSITIVE_INFINITY;
    let spi = false;

    for (const assignment of portAssignments) {
      const run = runById.get(assignment.runId);
      const load = loadByRun.get(assignment.runId);
      const baseLed = run ? ledById.get(run.ledProductId) : undefined;
      const led = run && baseLed ? resolveEffectiveLedProduct(run, baseLed) : undefined;
      if (!run || !load || !led) continue;
      // Ordinary shared-port assignments still daisy-chain. Explicit connections
      // start at the socket they were drawn from, regardless of project order.
      const parent = run.dataFromRunId && ends.has(run.dataFromRunId) ? run.dataFromRunId
        : directCable(run) ? undefined : tail;
      const previous = parent ? ends.get(parent) : undefined;
      const startPixels = previous?.pixels ?? 0;
      const startChannels = previous?.channels ?? 0;
      cables.push({
        runId: run.id, controllerId: controller.id, port: assignment.port,
        sourceKind: parent ? 'run' : portOutput?.receiver ? 'receiver' : 'controller',
        sourceId: parent ?? portOutput?.receiver?.id ?? controller.id,
        output: parent ? 1 : portOutput?.receiver ? portOutput.output : assignment.port!,
      });
      const channels = load.pixels * led.channelsPerPixel;
      const cpu = project.assumptions.channelsPerUniverse;
      const absoluteStart = (controller.startUniverse + controllerOffset) * cpu + startChannels;
      const absoluteEndInclusive = absoluteStart + channels - 1;
      const startUniverse = Math.floor(absoluteStart / cpu);
      const endUniverse = Math.floor(absoluteEndInclusive / cpu);
      const indexing = controller.artNetIndexingOverride ?? project.assumptions.artNetUniverseIndexing;

      const artNet = toArtNetAddress(startUniverse, indexing);
      let protocolDetail: string;
      switch (controller.protocol) {
        case 'sACN':
        case 'E1.31':
          protocolDetail = controller.multicast !== false ? `Multicast U${startUniverse}` : `Unicast ${controller.ipAddress}`;
          break;
        case 'Art-Net':
          protocolDetail = `Net ${artNet.net} / Subnet ${artNet.subnet} / Universe ${artNet.universe}`;
          break;
        case 'DDP':
          protocolDetail = 'Raw pixel stream (no universes)';
          break;
        case 'WLED':
          protocolDetail = 'Native WLED segment';
          break;
      }

      patchTable.push({
        runId: run.id,
        runName: run.name,
        controllerId: controller.id,
        controllerLabel: controller.label,
        port: assignment.port,
        receiverLabel: portOutput?.receiver?.label,
        senderPort: portOutput?.receiver?.senderPort,
        receiverOutput: portOutput?.receiver ? portOutput.output : undefined,
        hardwareAddress: portOutput?.hardwareAddress,
        startUniverse,
        startChannel: (absoluteStart % cpu) + 1,
        endUniverse,
        endChannel: (absoluteEndInclusive % cpu) + 1,
        pixelStart: startPixels + 1,
        pixelEnd: startPixels + load.pixels,
        pixelCount: load.pixels,
        channels,
        protocol: controller.protocol,
        protocolDetail,
        ipAddress: controller.ipAddress,
        artNet,
      });

      const end = { pixels: startPixels + load.pixels, channels: startChannels + channels };
      ends.set(run.id, end);
      if (end.pixels >= portPixels) tail = run.id;
      portPixels = Math.max(portPixels, end.pixels);
      portChannelOffset = Math.max(portChannelOffset, end.channels);
      maxChannelsPerPixel = Math.max(maxChannelsPerPixel, led.channelsPerPixel);
      minDataRate = Math.min(minDataRate, led.dataRateKhz);
      spi ||= led.protocol === 'spi';
    }

    const channels = portChannelOffset;
    const fps = calculatePortFps(portPixels, maxChannelsPerPixel, spi ? 'spi' : 'single_wire', minDataRate);
    const universesUsed = channels === 0 ? 0 : Math.ceil(channels / project.assumptions.channelsPerUniverse);
    const usageMax = portOutput ? pixelLimit(portOutput, maxChannelsPerPixel === 4) : controllerMaxPixelsPerPort(product, controller, maxChannelsPerPixel);
    portUsage.push({
      controllerId: controller.id,
      receiverId: portOutput?.receiver?.id,
      port: first.port ?? 0,
      pixelCount: portPixels,
      maxPixelsPerPort: usageMax,
      overloaded: portPixels > usageMax,
      channels,
      universesUsed,
      maxFps: fps,
      lowFpsWarning: fps < project.assumptions.minFpsWarning,
      runIds: portAssignments.map((assignment) => assignment.runId),
      hardwareAddress: portOutput?.hardwareAddress,
    });
    controllerOffset += universesUsed;
    controllerOffsets.set(controller.id, controllerOffset);
  }

  // Keep physical strip jumpers visible even when the head is disconnected.
  for (const assignment of assignments) {
    if (assignment.assigned) continue;
    const run = runById.get(assignment.runId);
    const sourceId = run && validUpstreamId(project.runs, run, 'dataFromRunId');
    if (sourceId) cables.push({ runId: assignment.runId, sourceKind: 'run', sourceId, output: 1 });
  }
  const splitOutputs = splitDataOutputs(cables);
  const splitPorts = new Set(splitOutputs.map(([cable]) => `${cable.controllerId}:${cable.port}`));
  for (const usage of portUsage) usage.branched = splitPorts.has(`${usage.controllerId}:${usage.port}`);
  return {
    assignments,
    patchTable,
    portUsage,
    cables,
    splitOutputs,
    unassignedRunIds: assignments.filter((assignment) => !assignment.assigned).map((assignment) => assignment.runId),
  };
}
