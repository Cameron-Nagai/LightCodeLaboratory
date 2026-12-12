import type { ArtNetIndexing, ControllerProduct, Libraries, Project, ProjectController, ProtocolType, Run } from '../types/models';
import { resolveEffectiveLedProduct, type RunLoad } from './load';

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
}

export interface PortUsage {
  controllerId: string;
  port: number;
  pixelCount: number;
  maxPixelsPerPort: number;
  overloaded: boolean;
  channels: number;
  universesUsed: number;
  maxFps: number;
  lowFpsWarning: boolean;
  runIds: string[];
}

export interface DataPlan {
  assignments: RunAssignment[];
  patchTable: PatchEntry[];
  portUsage: PortUsage[];
  unassignedRunIds: string[];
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

interface PortState {
  controller: ProjectController;
  product: ControllerProduct;
  port: number;
  pixels: number;
  runIds: string[];
  channelsPerPixelMax: number;
  dataRateKhz: number;
  ledProtocol: 'single_wire' | 'spi';
}

function controllerProducts(libraries: Libraries): Map<string, ControllerProduct> {
  return new Map(libraries.controllers.map((controller) => [controller.id, controller]));
}

/** Resolves manual assignments and first-fit auto assignments without splitting runs across ports. */
export function resolvePortAssignments(project: Project, libraries: Libraries, runLoads: RunLoad[]): RunAssignment[] {
  const products = controllerProducts(libraries);
  const loadByRun = new Map(runLoads.map((load) => [load.runId, load]));
  const states = new Map<string, PortState[]>();

  for (const controller of project.controllers) {
    const product = products.get(controller.controllerLibraryId);
    if (!product) continue;
    states.set(
      controller.id,
      Array.from({ length: product.ports }, (_, index) => ({
        controller,
        product,
        port: index + 1,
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

  const addToPort = (run: Run, load: RunLoad, state: PortState, manual: boolean): RunAssignment => {
    state.pixels += load.pixels;
    state.runIds.push(run.id);
    totals.set(state.controller.id, (totals.get(state.controller.id) ?? 0) + load.pixels);
    const baseLed = ledById.get(run.ledProductId);
    const led = baseLed ? resolveEffectiveLedProduct(run, baseLed) : undefined;
    if (led) {
      state.channelsPerPixelMax = Math.max(state.channelsPerPixelMax, led.channelsPerPixel);
      state.dataRateKhz = Math.min(state.dataRateKhz, led.dataRateKhz);
      if (led.protocol === 'spi') state.ledProtocol = 'spi';
    }
    return { runId: run.id, controllerId: state.controller.id, port: state.port, assigned: true, manual };
  };

  for (const run of project.runs) {
    if (run.dataDisconnected && !run.controllerInstanceId) {
      assignments.push({ runId: run.id, assigned: false, manual: true, reason: 'Data cable disconnected' });
      continue;
    }
    const load = loadByRun.get(run.id);
    if (!load) {
      assignments.push({ runId: run.id, assigned: false, manual: Boolean(run.controllerInstanceId), reason: 'Missing LED product or load calculation' });
      continue;
    }

    if (run.controllerInstanceId) {
      const controllerPorts = states.get(run.controllerInstanceId) ?? [];
      if (run.controllerPort !== undefined) {
        const port = controllerPorts.find((candidate) => candidate.port === run.controllerPort);
        if (port) {
          assignments.push(addToPort(run, load, port, true));
        } else {
          assignments.push({ runId: run.id, assigned: false, manual: true, reason: 'Manual controller or port does not exist' });
        }
      } else {
        const controllerTotal = totals.get(run.controllerInstanceId) ?? 0;
        const port = controllerPorts.find((candidate) => candidate.pixels + load.pixels <= candidate.product.maxPixelsPerPort && controllerTotal + load.pixels <= candidate.product.maxPixelsTotal);
        if (port) {
          assignments.push(addToPort(run, load, port, true));
        } else {
          assignments.push({ runId: run.id, assigned: false, manual: true, reason: 'Selected controller has no port with sufficient capacity' });
        }
      }
      continue;
    }

    let selected: PortState | undefined;
    for (const controller of project.controllers) {
      for (const port of states.get(controller.id) ?? []) {
        const controllerTotal = totals.get(controller.id) ?? 0;
        if (
          port.pixels + load.pixels <= port.product.maxPixelsPerPort &&
          controllerTotal + load.pixels <= port.product.maxPixelsTotal &&
          (!selected || controller.id !== selected.controller.id || port.port < selected.port)
        ) {
          selected = port;
          break;
        }
      }
      if (selected) break;
    }

    assignments.push(selected ? addToPort(run, load, selected, false) : { runId: run.id, assigned: false, manual: false, reason: 'No controller port with sufficient pixel capacity' });
  }

  return assignments;
}

/**
 * Builds a sequential channel patch. Channels are 1-based within each universe and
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
  const orderedKeys = [...grouped.keys()].sort((a, b) => {
    const [ac, ap] = a.split(':');
    const [bc, bp] = b.split(':');
    return ac === bc ? Number(ap) - Number(bp) : ac.localeCompare(bc);
  });

  const controllerOffsets = new Map<string, number>();

  for (const key of orderedKeys) {
    const portAssignments = grouped.get(key) ?? [];
    const first = portAssignments[0];
    const controller = controllerById.get(first.controllerId ?? '');
    const product = controller ? products.get(controller.controllerLibraryId) : undefined;
    if (!controller || !product) continue;

    let controllerOffset = controllerOffsets.get(controller.id) ?? 0;
    let portChannelOffset = 0;
    let portPixels = 0;
    let maxChannelsPerPixel = 3;
    let minDataRate = Number.POSITIVE_INFINITY;
    let spi = false;

    for (const assignment of portAssignments) {
      const run = runById.get(assignment.runId);
      const load = loadByRun.get(assignment.runId);
      const baseLed = run ? ledById.get(run.ledProductId) : undefined;
      const led = run && baseLed ? resolveEffectiveLedProduct(run, baseLed) : undefined;
      if (!run || !load || !led) continue;
      const channels = load.pixels * led.channelsPerPixel;
      const cpu = project.assumptions.channelsPerUniverse;
      const absoluteStart = (controller.startUniverse + controllerOffset) * cpu + portChannelOffset;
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
        startUniverse,
        startChannel: (absoluteStart % cpu) + 1,
        endUniverse,
        endChannel: (absoluteEndInclusive % cpu) + 1,
        pixelStart: portPixels + 1,
        pixelEnd: portPixels + load.pixels,
        pixelCount: load.pixels,
        channels,
        protocol: controller.protocol,
        protocolDetail,
        ipAddress: controller.ipAddress,
        artNet,
      });

      portChannelOffset += channels;
      portPixels += load.pixels;
      maxChannelsPerPixel = Math.max(maxChannelsPerPixel, led.channelsPerPixel);
      minDataRate = Math.min(minDataRate, led.dataRateKhz);
      spi ||= led.protocol === 'spi';
    }

    const channels = portChannelOffset;
    const fps = calculatePortFps(portPixels, maxChannelsPerPixel, spi ? 'spi' : 'single_wire', minDataRate);
    const universesUsed = channels === 0 ? 0 : Math.ceil(channels / project.assumptions.channelsPerUniverse);
    portUsage.push({
      controllerId: controller.id,
      port: first.port ?? 0,
      pixelCount: portPixels,
      maxPixelsPerPort: product.maxPixelsPerPort,
      overloaded: portPixels > product.maxPixelsPerPort,
      channels,
      universesUsed,
      maxFps: fps,
      lowFpsWarning: fps < project.assumptions.minFpsWarning,
      runIds: portAssignments.map((assignment) => assignment.runId),
    });
    controllerOffset += universesUsed;
    controllerOffsets.set(controller.id, controllerOffset);
  }

  return {
    assignments,
    patchTable,
    portUsage,
    unassignedRunIds: assignments.filter((assignment) => !assignment.assigned).map((assignment) => assignment.runId),
  };
}
