import { barBranches, barSettings, barSource, isBusBar, negativeBar, positiveBar } from '../../engine/busBar';
import type { Ref } from 'react';
import type { ProjectPlan } from '../../engine';
import { resolveEffectiveLedProduct } from '../../engine/load';
import { groundLabel, pixelSignalSource } from '../../engine/groundLinks';
import { decoderLoads, networkPowerLabel, pwmLoad, pwmStripPlan, signalNames } from '../../engine/lighting';
import { ethernetSource, hasControllerEthernet } from '../../engine/controllerEthernet';
import { validUpstreamId } from '../../engine/runChains';
import { controllerPortCount, SPLIT_DATA_WARNING } from '../../engine/dataPlan';
import { chainPortCount, controllerMaxPixelsPerPort, controllerOutputs, isChainSender, receiverDataLabel, senderPortNumbers, type ControllerOutput } from '../../engine/receivers';
import { falconF16v4ChainPorts, falconF16v4Layout } from '../../engine/falconF16v4';
import { receiverFedRuns, receiverPowerSpec } from '../../engine/receiverPower';
import { pwmLeadEstimates, type InjectionPointKey, type PsuGroupPlan } from '../../engine/powerPlan';
import { runFeedWarning } from '../../engine/powerNetwork';
import { formatLength, formatWireGauge, metersToFeet } from '../../engine/units';
import type { DcGroundNodeId, Libraries, PowerSupplyProduct, Project, UnitSystem } from '../../types/models';
import { disclaimer, draftNotice } from '../../export/notice';
import { commonGroundColor, returnKey } from './dcReturns';
import { distroGroundLinks, resolvePixelSignalGround } from './pixelSignalGround';

interface WiringDiagramSvgProps {
  project: Project;
  plan: ProjectPlan;
  libraries: Libraries;
  unitSystem: UnitSystem;
  svgRef?: Ref<SVGSVGElement>;
  forPrint?: boolean;
  forSharing?: boolean;
  onRunClick?: (runId: string) => void;
}

interface ChainInfo {
  port: number;
  chainIndex: number;
  chainLength: number;
  branched?: boolean;
}

interface ChainHop {
  runId: string;
  prevRunId: string;
  port: number;
  adjacent: boolean;
  laneIndex?: number;
}

interface PowerChainHop {
  runId: string;
  prevRunId: string;
  adjacent: boolean;
  laneIndex?: number;
}

interface RunPosition {
  x: number;
  groupId?: string;
}

interface AcRoute {
  groupId: string;
  mainId: string;
  psuX: number;
  exitX: number;
  side: 'left' | 'center' | 'right';
  laneIndex: number;
}

interface PsuOutputRoute {
  targetId: string;
  targetKind: 'run' | 'distro' | 'stepDown';
  groupId: string;
  targetX: number;
  sourcePosX: number;
  sourceNegX: number;
  posX: number;
  negX: number;
  side: 'left' | 'center' | 'right';
  laneIndex: number;
}

interface DistroOutputRoute {
  distroId: string;
  runId: string;
  runX: number;
  hasPrimary: boolean;
  sourcePosX: number;
  sourceNegX: number;
  sourceInjX?: number;
  posX: number;
  negX: number;
  injX?: number;
  side: 'left' | 'center' | 'right';
  laneIndex: number;
}

interface PsuCardGroup {
  groupId: string;
  module?: PsuGroupPlan['module'];
  voltage?: number;
  runIds: string[];
  directRunIds: string[];
  fedDistroIds: string[];
  fedStepDownIds?: string[];
  groupWatts: number;
  mixedVoltage: boolean;
  powerSupply?: PowerSupplyProduct;
  count: number;
  loadPercent: number;
  overloaded: boolean;
  reason?: string;
}

interface ControllerPowerRoute {
  controllerId: string;
  sourceKey: string;
  sourceKind: 'psu' | 'distro' | 'stepDown';
  output?: number;
  sourceX: number;
  sourceY: number;
  ctrlX: number;
  laneIndex: number;
  label: string;
}

interface ControllerFeed {
  key: string;
  runId: string;
  controllerId: string;
  port: number;
  targetX: number;
  endX: number;
  startY?: number;
  receiverId?: string;
  receiverOutput?: number;
  label: string;
  dataColor: string;
  startX: number;
  bypass?: { x: number; lane: number };
  lane: number;
}

const colors = {
  background: '#f8fafc',
  panel: '#ffffff',
  panelStroke: '#94a3b8',
  text: '#0f172a',
  muted: '#475569',
  faint: '#64748b',
  mainsL: '#92400e',
  mainsN: '#1d4ed8',
  mainsG: '#15803d',
  dcPositive: '#dc2626',
  dcGround: '#18181b',
  dataA: '#16a34a',
  dataB: '#2563eb',
  warning: '#d97706',
  danger: '#dc2626',
  ok: '#059669',
  injection: '#7c3aed',
};

const LABEL_MARGIN = 128;
const RIGHT_MARGIN = 56;
const RUN_W = 240;
const RUN_H = 158;
const injectionTrunkX = (runX: number) => runX + RUN_W / 2 + 16;
const PITCH = 344;
const PSU_H = 114;
const DISTRO_H = 122;
const MIN_CTRL_W = 256;
const CTRL_H = 98;
const MAINS_W = 320;
const MAINS_Y = 64;
const MAINS_H = 92;
const FUSE_BAND_H = 78;

function fusedOutputs(outputs: { output: number }[]): string {
  const ranges: string[] = [];
  for (let i = 0; i < outputs.length; i++) {
    const start = outputs[i].output;
    while (outputs[i + 1]?.output === outputs[i].output + 1) i++;
    ranges.push(start === outputs[i].output ? `O${start}` : `O${start}–O${outputs[i].output}`);
  }
  return ranges.join(',');
}

function truncate(value: string, length: number): string {
  return value.length > length ? `${value.slice(0, Math.max(0, length - 1))}…` : value;
}

function pathFrom(points: Array<[number, number]>): string {
  return points.map(([x, y], index) => `${index === 0 ? 'M' : 'L'} ${round(x)} ${round(y)}`).join(' ');
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function orthogonalDrop(x1: number, y1: number, x2: number, y2: number, laneY: number): string {
  if (Math.abs(x1 - x2) < 0.5) return pathFrom([[x1, y1], [x2, y2]]);
  return pathFrom([[x1, y1], [x1, laneY], [x2, laneY], [x2, y2]]);
}

// A lead that skips a tier needs a clear vertical corridor beside its cards.
function tierBypass(cards: { x: number; width: number }[], occupied: number[], min: number, max: number) {
  const clear = (x: number) => cards.every(card => Math.abs(card.x - x) >= card.width / 2 + 6);
  const detours = new Map<number, { x: number; lane: number }>();
  for (const pin of occupied.slice()) {
    if (clear(pin) || detours.has(pin)) continue;
    for (let distance = 6; distance < max - min; distance += 6) {
      const x = [pin - distance, pin + distance].find(candidate =>
        candidate >= min && candidate <= max && clear(candidate)
        && occupied.every(other => Math.abs(candidate - other) >= 5));
      if (x === undefined) continue;
      occupied.push(x);
      detours.set(pin, { x, lane: detours.size });
      break;
    }
  }
  return detours;
}

function terminalBadge(x: number, y: number, label: string, fill: string, width = 16, height = 14, stroke?: string, textFill = '#ffffff') {
  return (
    <g>
      <rect x={round(x - width / 2)} y={round(y - height / 2)} width={width} height={height} rx="3" fill={fill} stroke={stroke ?? fill} strokeWidth="1" />
      <text x={round(x)} y={round(y + 3.2)} fill={textFill} fontFamily="monospace" fontSize="9" fontWeight="700" textAnchor="middle">{label}</text>
    </g>
  );
}

function centeredPill(x: number, y: number, text: string, stroke: string, fontSize = 8.5, width?: number) {
  const pillWidth = width ?? Math.max(42, text.length * fontSize * 0.62 + 14);
  const pillHeight = fontSize + 9;
  return (
    <g>
      <rect x={round(x - pillWidth / 2)} y={round(y - pillHeight / 2)} width={round(pillWidth)} height={round(pillHeight)} rx="5" fill="#ffffff" stroke={stroke} strokeWidth="1.2" />
      <text x={round(x)} y={round(y + fontSize * 0.34)} fill={stroke} fontFamily="monospace" fontSize={fontSize} fontWeight="700" textAnchor="middle">{text}</text>
    </g>
  );
}

function spreadPositions(entries: Array<{ id: string; desired: number }>, minimumSpacing: number, minimumCenter: number, maximumCenter: number): Map<string, number> {
  const result = new Map<string, number>();
  if (entries.length === 0) return result;
  const sorted = [...entries].sort((a, b) => a.desired - b.desired || a.id.localeCompare(b.id));
  const available = maximumCenter - minimumCenter;
  const required = minimumSpacing * (sorted.length - 1);
  if (required >= available) {
    sorted.forEach((entry, index) => {
      result.set(entry.id, sorted.length === 1 ? (minimumCenter + maximumCenter) / 2 : minimumCenter + (available * index) / (sorted.length - 1));
    });
    return result;
  }

  const positions = sorted.map((entry) => Math.max(minimumCenter, Math.min(maximumCenter, entry.desired)));
  for (let iteration = 0; iteration < sorted.length * 4; iteration += 1) {
    for (let index = 1; index < positions.length; index += 1) {
      positions[index] = Math.max(positions[index], positions[index - 1] + minimumSpacing);
    }
    positions[positions.length - 1] = Math.min(positions[positions.length - 1], maximumCenter);
    for (let index = positions.length - 2; index >= 0; index -= 1) {
      positions[index] = Math.min(positions[index], positions[index + 1] - minimumSpacing);
    }
    positions[0] = Math.max(positions[0], minimumCenter);
  }
  for (let index = 1; index < positions.length; index += 1) {
    positions[index] = Math.max(positions[index], positions[index - 1] + minimumSpacing);
  }
  sorted.forEach((entry, index) => result.set(entry.id, positions[index]));
  return result;
}

export function WiringDiagramSvg({ project, plan, libraries, unitSystem, svgRef, forPrint = false, forSharing = false, onRunClick }: WiringDiagramSvgProps) {
  const distroPlans = plan.powerPlan.distroPlans;
  const stepDownPlans = plan.powerPlan.stepDownPlans;
  const stageByController = new Map(stepDownPlans.flatMap(stage => stage.controllerIds.map(id => [id, stage] as const)));
  const stageByReceiver = new Map(stepDownPlans.flatMap(stage => stage.receiverIds.map(id => [id, stage] as const)));
  const hasDistros = distroPlans.length > 0;
  const hasPowerModules = hasDistros || stepDownPlans.length > 0;
  const groundTopology = plan.commonGround.topology;
  const hasGroundBusbar = (groundTopology === 'busbar_psu' && plan.commonGround.participatingPsuIds.length >= 2)
    || (groundTopology === 'busbar_distro' && plan.commonGround.participatingDistroIds.length >= 2);
  const groundBonds = plan.commonGround.bonds;
  const psuGroundSpacing = groundTopology === 'bridge_psu' ? 96 : groundTopology === 'busbar_psu' ? 220 : 32;
  const distroGroundSpacing = groundTopology === 'bridge_distro' ? 96 : groundTopology === 'busbar_distro' ? 220 : 32;
  const distroPlanById = new Map(distroPlans.map((distro) => [distro.distro.id, distro]));
  const instanceFedDistroIds = new Set(plan.powerPlan.psuInstancePlans.flatMap((instance) => instance.fedDistroIds));
  const negativeBars = project.distros.filter(d => d.distroLibraryId === negativeBar);
  const returnBoards = (source: string) => negativeBars.filter(d => barSource(d) === source).map(d => d.id);

  const instanceGroups: PsuCardGroup[] = plan.powerPlan.psuInstancePlans.map((instance) => {
    const distroRunIds = instance.fedDistroIds.flatMap((distroId) => distroPlanById.get(distroId)?.runIds ?? []);
    return {
      groupId: `instance:${instance.psu.id}`,
      voltage: instance.voltage ?? instance.product?.voltage,
      runIds: [...new Set([...instance.directRunIds, ...distroRunIds, ...instance.stepDownRunIds])],
      directRunIds: instance.directRunIds,
      fedDistroIds: [...instance.fedDistroIds, ...returnBoards(`psu:${instance.psu.id}`)],
      fedStepDownIds: instance.fedStepDownIds,
      groupWatts: instance.totalWatts,
      mixedVoltage: instance.mixedVoltage,
      powerSupply: instance.product,
      count: instance.product ? 1 : 0,
      loadPercent: instance.loadPercent,
      overloaded: instance.overloaded || instance.voltageMismatch,
      reason: instance.voltageMismatch ? 'PSU voltage does not match its load' : undefined,
    };
  });
  const autoGroups: PsuCardGroup[] = plan.powerPlan.psuGroups.map((group) => ({
    ...group,
    runIds: [...new Set([...group.runIds, ...group.fedDistroIds.flatMap((id) => distroPlanById.get(id)?.runIds ?? [])])],
    directRunIds: group.powerSupply ? group.runIds : [],
    fedDistroIds: group.powerSupply ? [...group.fedDistroIds, ...returnBoards(`group:${group.groupId}`)] : [],
    fedStepDownIds: [],
  }));
  const standaloneDistroGroups: PsuCardGroup[] = distroPlans
    .filter((distro) => !distro.distro.psuInstanceId && distro.powerSupply && !instanceFedDistroIds.has(distro.distro.id))
    .map((distro) => ({
      groupId: `distro:${distro.distro.id}`,
      voltage: distro.voltage ?? distro.powerSupply?.voltage,
      runIds: distro.runIds,
      directRunIds: [],
      fedDistroIds: [distro.distro.id, ...returnBoards(`dedicated:${distro.distro.id}`)],
      fedStepDownIds: [],
      groupWatts: distro.totalWatts,
      mixedVoltage: distro.mixedVoltage,
      powerSupply: distro.powerSupply,
      count: distro.powerSupply ? 1 : 0,
      loadPercent: distro.psuLoadPercent,
      overloaded: distro.psuOverloaded || distro.inputOverloaded || distro.outputOverloaded,
      reason: distro.unsupportedVoltage ? 'Unsupported distro voltage' : undefined,
    }));
  const groups = [...autoGroups, ...instanceGroups, ...standaloneDistroGroups];
  const autoGroupByController = new Map(plan.powerPlan.psuGroups.filter((group) => group.powerSupply).flatMap((group) => group.poweredControllerIds.map((id) => [id, group.groupId] as const)));
  const autoFedDistroIds = new Set(plan.powerPlan.psuGroups.filter((group) => group.powerSupply).flatMap((group) => group.fedDistroIds));
  const controllers = project.controllers;
  const outputsByControllerId = new Map(controllers.map((controller) => [controller.id, controllerOutputs(controller, libraries)]));
  const controllerSlots = new Map(controllers.map(({ id, controllerLibraryId }) => {
    const outputs = outputsByControllerId.get(id);
    const direct = plan.dataPlan.portUsage.filter(usage => usage.controllerId === id && usage.runIds.length
      && !outputs?.find(output => output.port === usage.port)?.receiver).length;
    const capacity = libraries.controllers.find(product => product.id === controllerLibraryId)?.pixelPower?.outputs ?? 0;
    const power = new Set(project.runs.filter(run => run.powerControllerId === id)
      .map(run => run.controllerPowerOutput ?? 1).filter(output => output > 0 && output <= capacity));
    return [id, { direct, power: [...power].sort((a, b) => a - b) }];
  }));
  // Reserve separate slots for signal and fused power terminals.
  const controllerWidths = new Map([...controllerSlots].map(([id, { direct, power }]) =>
    [id, Math.max(MIN_CTRL_W, 76 + (direct + power.length - 1) * 36)]));
  const controllerRowWidth = [...controllerWidths.values()].reduce((sum, size) => sum + size + 40, 0);
  const projectControllerById = new Map(project.controllers.map((controller) => [controller.id, controller]));
  const validPoweredControllerCount = controllers.filter((controller) => {
    const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
    if (product?.acInput) return false;
    const source = projectControllerById.get(controller.id) ?? controller;
    if (source.powerDisconnected) return false;
    return Boolean(
      (source.powerPsuInstanceId && project.psus.some((psu) => psu.id === source.powerPsuInstanceId))
      || (source.powerDistroInstanceId && distroPlanById.has(source.powerDistroInstanceId))
      || stageByController.has(controller.id)
      || (!source.powerDisconnected && autoGroupByController.has(controller.id)),
    );
  }).length;
  const receiverInputCount = controllers.flatMap((controller) => controller.receivers ?? []).filter((board) => board.powerPsuInstanceId || board.powerDistroInstanceId || stageByReceiver.has(board.id)).length;
  const acControllerCount = controllers.filter((controller) => libraries.controllers.find((product) => product.id === controller.controllerLibraryId)?.acInput).length;
  const auxiliaryCount = validPoweredControllerCount + receiverInputCount;
  const LEFT_MARGIN = LABEL_MARGIN + (auxiliaryCount ? 42 + auxiliaryCount * 30 : 0);
  const rightMargin = RIGHT_MARGIN + (validPoweredControllerCount > 0 ? Math.max(168, 48 + validPoweredControllerCount * 30) : 0) + (receiverInputCount > 0 ? 48 + receiverInputCount * 30 : 0) + (acControllerCount > 0 ? 48 + acControllerCount * 30 : 0);
  const runs = receiverFedRuns(project.runs, plan.powerPlan.receiverPlans);
  const runById = new Map(runs.map((run) => [run.id, run]));
  const injectionByRun = new Map(plan.powerPlan.runPowerPlans.map((power) => [power.runId, power.injection]));
  const voltageByRun = new Map(plan.runLoads.map((load) => [load.runId, load.voltage]));
  const powerUpstream = (run: typeof runs[number] | undefined) => {
    if (!run) return undefined;
    const upstreamId = validUpstreamId(runs, run, 'powerFromRunId');
    return upstreamId && voltageByRun.get(upstreamId) === voltageByRun.get(run.id) ? upstreamId : undefined;
  };
  const pixelInputs = new Map(plan.dataPlan.cables.map(cable => [cable.runId, cable]));
  const pixelOutputs = new Set(plan.dataPlan.cables.filter(cable => cable.sourceKind === 'run').map(cable => cable.sourceId));
  const directData = plan.dataPlan.cables.filter(cable => cable.sourceKind !== 'run');
  const PSU_W = Math.max(280, ...groups.map(group => {
    const slots = group.directRunIds.reduce((n, id) =>
      n + Number(!powerUpstream(runById.get(id))) + Number(!!injectionByRun.get(id)?.injectionCount), 0);
    return 80 + 46 * (slots + group.fedDistroIds.length + (group.fedStepDownIds?.length ?? 0));
  }));
  const orderedRunIds: string[] = [];
  const pushRun = (runId: string) => {
    if (runById.has(runId) && !orderedRunIds.includes(runId)) orderedRunIds.push(runId);
  };
  autoGroups.forEach((group) => group.runIds.forEach(pushRun));
  plan.powerPlan.psuInstancePlans.forEach((instance) => {
    instance.directRunIds.forEach(pushRun);
    instance.fedDistroIds.forEach((distroId) => distroPlanById.get(distroId)?.runIds.forEach(pushRun));
    instance.stepDownRunIds.forEach(pushRun);
  });
  distroPlans
    .filter((distro) => !instanceFedDistroIds.has(distro.distro.id) && !autoFedDistroIds.has(distro.distro.id))
    .forEach((distro) => distro.runIds.forEach(pushRun));
  runs.forEach((run) => pushRun(run.id));
  const laidOutRuns = orderedRunIds.flatMap((runId) => {
    const run = runById.get(runId);
    return run ? [run] : [];
  });

  const pixelGrounds = new Map<string, { pin: string; label: string; port: number }[]>();
  const boardReturns = new Map<string, string>();
  const barSources = new Map<string, string | null>();
  for (const d of negativeBars) {
    const source = barSource(d);
    if (source?.startsWith('distro:')) boardReturns.set(d.id, source.slice(7));
    const branches = barBranches(project, plan.powerPlan, d);
    const grounds = [];
    for (const [pin, key] of Object.entries(d.busBar?.returns ?? {})) {
      const branch = branches.get(key);
      if (!branch) continue;
      if (branch.groundPort) {
        grounds.push({ pin, label: branch.label, port: branch.groundPort });
        continue;
      }
      if (branch.target.startsWith('distro:')) boardReturns.set(branch.target.slice(7), d.id);
      barSources.set(key, `distro:${d.id}`);
    }
    pixelGrounds.set(d.id, grounds);
  }
  for (const { label, port, distroId, output } of distroGroundLinks(project, plan.powerPlan)) {
    const grounds = pixelGrounds.get(distroId) ?? [];
    grounds.push({ pin: output ? String(output) : '', label: `${label} GND ${port}`, port });
    pixelGrounds.set(distroId, grounds);
  }
  const distroWidthById = new Map(distroPlans.map((distroPlan) => [
    distroPlan.distro.id,
    Math.max(296, distroPlan.runIds.length * 108 + 40, (pixelGrounds.get(distroPlan.distro.id)?.length ?? 0) * 150 + 24),
  ]));
  const maxDistroWidth = Math.max(296, ...distroWidthById.values());
  const mains = plan.powerPlan.mains;
  const feedCountByMain = new Map(mains.circuits.map((main) => [
    main.id,
    Math.max(1, mains.feeds.filter((feed) => feed.mainId === main.id).length),
  ]));
  const mainsWidthById = new Map(mains.circuits.map((main) => [
    main.id,
    Math.max(MAINS_W, (feedCountByMain.get(main.id) ?? 1) * 68 + 100),
  ]));
  const mainsGap = 48;
  const mainsTotalWidth = mains.circuits.reduce((sum, main) => sum + (mainsWidthById.get(main.id) ?? MAINS_W), 0) + Math.max(0, mains.circuits.length - 1) * mainsGap;
  const contentWidth = Math.max(
    980,
    laidOutRuns.length * PITCH + 80,
    groups.length * (PSU_W + psuGroundSpacing) + 80,
    controllerRowWidth + 80,
    controllers.reduce((count, controller) => count + (controller.receivers?.length ?? 0), 0) * 224 + 80,
    (distroPlans.length + stepDownPlans.length) * (maxDistroWidth + distroGroundSpacing) + 80,
    mainsTotalWidth + 80,
  );
  const width = LEFT_MARGIN + contentWidth + rightMargin;
  const centerX = LEFT_MARGIN + contentWidth / 2;
  const mainsCenters = new Map<string, number>();
  let mainsCursor = centerX - mainsTotalWidth / 2;
  for (const main of mains.circuits) {
    const mainWidth = mainsWidthById.get(main.id) ?? MAINS_W;
    mainsCenters.set(main.id, mainsCursor + mainWidth / 2);
    mainsCursor += mainWidth + mainsGap;
  }
  const lengthUnit = unitSystem === 'imperial' ? 'ft' : 'm';
  const len = (meters: number) => unitSystem === 'imperial' ? metersToFeet(meters) : meters;
  const background = forPrint ? '#ffffff' : colors.background;
  const colorForPort = (port: number) => port % 2 === 0 ? colors.dataB : colors.dataA;

  const runPositions = new Map<string, RunPosition>();
  const firstRunX = laidOutRuns.length > 0 ? centerX - ((laidOutRuns.length - 1) * PITCH) / 2 : centerX;
  laidOutRuns.forEach((run, index) => {
    const x = firstRunX + index * PITCH;
    const group = groups.find((candidate) => candidate.runIds.includes(run.id));
    runPositions.set(run.id, { x, groupId: group?.groupId });
  });

  const psuMinimum = LEFT_MARGIN + PSU_W / 2 + 8;
  const psuMaximum = width - rightMargin - PSU_W / 2 - 8;
  const groupDesired = groups.map((group, index) => {
    const xs = group.runIds.map((runId) => runPositions.get(runId)?.x).filter((x): x is number => x !== undefined);
    const desired = xs.length > 0
      ? xs.reduce((sum, x) => sum + x, 0) / xs.length
      : LEFT_MARGIN + (contentWidth * (index + 0.5)) / Math.max(1, groups.length);
    return { id: group.groupId, desired };
  });
  const groupX = spreadPositions(groupDesired, PSU_W + psuGroundSpacing, psuMinimum, psuMaximum);

  const distroMinimum = LEFT_MARGIN + maxDistroWidth / 2 + 8;
  const distroMaximum = width - rightMargin - maxDistroWidth / 2 - 8;
  const moduleCount = distroPlans.length + stepDownPlans.length;
  const moduleDesired = [
    ...distroPlans.map((distroPlan, index) => {
      const xs = distroPlan.runIds.map((runId) => runPositions.get(runId)?.x).filter((x): x is number => x !== undefined);
      const desired = xs.length > 0
        ? xs.reduce((sum, x) => sum + x, 0) / xs.length
        : LEFT_MARGIN + (contentWidth * (index + 0.5)) / Math.max(1, moduleCount);
      return { id: `distro:${distroPlan.distro.id}`, desired };
    }),
    ...stepDownPlans.map((stepDownPlan, index) => {
      const xs = stepDownPlan.runIds.map((runId) => runPositions.get(runId)?.x).filter((x): x is number => x !== undefined);
      const desired = xs.length > 0
        ? xs.reduce((sum, x) => sum + x, 0) / xs.length
        : LEFT_MARGIN + (contentWidth * (distroPlans.length + index + 0.5)) / Math.max(1, moduleCount);
      return { id: `stepDown:${stepDownPlan.stepDown.id}`, desired };
    }),
  ];
  const moduleX = spreadPositions(moduleDesired, maxDistroWidth + distroGroundSpacing, distroMinimum, distroMaximum);
  const distroX = new Map(distroPlans.map((distroPlan) => [distroPlan.distro.id, moduleX.get(`distro:${distroPlan.distro.id}`) ?? centerX]));
  const stepDownX = new Map(stepDownPlans.map((stepDownPlan) => [stepDownPlan.stepDown.id, moduleX.get(`stepDown:${stepDownPlan.stepDown.id}`) ?? centerX]));

  const groundCards = new Map<DcGroundNodeId, { tier: 'psu' | 'distro'; x: number; width: number; stepDown?: boolean }>();
  for (const terminal of plan.commonGround.dcGroundNodes) {
    const colon = terminal.indexOf(':');
    const kind = terminal.slice(0, colon);
    const id = terminal.slice(colon + 1);
    const groupId = kind === 'psu' ? `instance:${id}` : kind === 'dedicated' ? `distro:${id}` : id;
    const x = kind === 'distro' ? distroX.get(id) : kind === 'stepDown' ? stepDownX.get(id) : groupX.get(groupId);
    if (x === undefined) continue;
    groundCards.set(terminal, kind === 'distro' || kind === 'stepDown'
      ? { tier: 'distro', x, width: kind === 'stepDown' ? 296 : distroWidthById.get(id) ?? 296, stepDown: kind === 'stepDown' }
      : { tier: 'psu', x, width: PSU_W });
  }
  const groundRoutes = groundBonds.flatMap(bond => {
    const a = groundCards.get(bond.terminals[0]);
    const b = groundCards.get(bond.terminals[1]);
    return a && b ? [{ ...bond, a, b }] : [];
  });

  const patchByRunId = new Map(plan.dataPlan.patchTable.map((patch) => [patch.runId, patch]));
  const chainByRunId = new Map<string, ChainInfo>();
  for (const usage of plan.dataPlan.portUsage) {
    usage.runIds.forEach((runId, chainIndex) => {
      chainByRunId.set(runId, {
        port: usage.port,
        chainIndex,
        chainLength: usage.runIds.length,
        branched: usage.branched,
      });
    });
  }

  let underCardLanes = 0;
  const hopAdjacent = (runId: string, prevRunId: string) => {
    const pos = runPositions.get(runId);
    const prevPos = runPositions.get(prevRunId);
    if (!pos || !prevPos) return undefined;
    return {
      pos,
      prevPos,
      adjacent: pos.x > prevPos.x && !laidOutRuns.some((candidate) => {
        const candidateX = runPositions.get(candidate.id)?.x;
        return candidateX !== undefined && candidateX > prevPos.x && candidateX < pos.x;
      }),
    };
  };
  const powerHops: PowerChainHop[] = [];
  for (const run of laidOutRuns) {
    const prevRunId = powerUpstream(run);
    if (!prevRunId) continue;
    const hop = hopAdjacent(run.id, prevRunId);
    if (!hop) continue;
    powerHops.push({
      runId: run.id,
      prevRunId,
      adjacent: hop.adjacent,
      laneIndex: hop.adjacent ? undefined : underCardLanes++,
    });
  }
  const chainHops: ChainHop[] = [];
  for (const { runId, sourceKind, sourceId, port } of plan.dataPlan.cables) {
    if (sourceKind !== 'run') continue;
    const hop = hopAdjacent(runId, sourceId);
    if (!hop) continue;
    chainHops.push({
      runId,
      prevRunId: sourceId,
      port: port ?? 1,
      adjacent: hop.adjacent,
      laneIndex: hop.adjacent ? undefined : underCardLanes++,
    });
  }

  let idleEdge = width - rightMargin - 8;
  const controllerDesired = controllers.map(controller => {
    const fedXs = directData
      .filter(cable => cable.controllerId === controller.id)
      .map(({ runId }) => {
        const x = runPositions.get(runId)?.x;
        return x === undefined ? undefined : x - 138;
      })
      .filter((x): x is number => x !== undefined);
    const size = controllerWidths.get(controller.id) ?? MIN_CTRL_W;
    const desired = fedXs.length > 0
      ? fedXs.reduce((sum, x) => sum + x, 0) / fedXs.length
      : idleEdge - size / 2;
    if (!fedXs.length) idleEdge -= size + 36;
    return { id: controller.id, desired, size };
  }).sort((a, b) => a.desired - b.desired);
  const controllerX = new Map<string, number>();
  let leftEdge = LEFT_MARGIN + 8;
  let remainingWidth = controllerRowWidth;
  for (const { id, desired, size } of controllerDesired) {
    remainingWidth -= size + 40;
    const x = Math.max(leftEdge + size / 2, Math.min(desired, width - rightMargin - 8 - remainingWidth - size / 2));
    controllerX.set(id, x);
    leftEdge = x + size / 2 + 36;
  }

  // Long-range receiver boards: a reserved tier above the controllers with room for idle boards.
  const REC_W = 200;
  interface ReceiverCard {
    receiverId: string;
    controllerId: string;
    label: string;
    productName: string;
    receiverProductId: string;
    groundPorts: number;
    senderPort?: number;
    outputs: ControllerOutput[];
    disconnected: boolean;
  }
  const receiverCards: ReceiverCard[] = controllers.flatMap((controller) => {
    const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
    if (!product?.longRange) return [];
    return (controller.receivers ?? []).map((board) => {
      const receiverProduct = libraries.receivers.find((candidate) => candidate.id === board.receiverProductId);
      return {
        receiverId: board.id,
        controllerId: controller.id,
        label: board.label,
        productName: receiverProduct?.name ?? 'Missing receiver',
        receiverProductId: board.receiverProductId,
        groundPorts: plan.powerPlan.receiverGroundPorts[board.id] ?? 0,
        senderPort: board.senderPort,
        outputs: (outputsByControllerId.get(controller.id) ?? []).filter(output => output.receiver?.id === board.id),
        disconnected: board.senderPort === undefined,
      };
    });
  });
  const hasReceivers = receiverCards.length > 0;
  const REC_H = receiverCards.some(card => card.groundPorts) ? 110 : 92;
  // Spread every receiver card across the full content width so idle boards never clip
  // or overlap; cards stay ordered by sender then RJ45 port near their owning sender.
  const receiverX = spreadPositions(
    receiverCards.map((card) => ({
      id: card.receiverId,
      desired: (controllerX.get(card.controllerId) ?? centerX) + (card.senderPort ?? 0) * 12,
    })),
    REC_W + 24,
    LEFT_MARGIN + REC_W / 2 + 8,
    width - rightMargin - REC_W / 2 - 8,
  );
  const senderDistance = (card: ReceiverCard) =>
    Math.abs((receiverX.get(card.receiverId) ?? centerX) - (controllerX.get(card.controllerId) ?? centerX));
  const receiverLinks = receiverCards.filter(card => !card.disconnected).sort((a, b) => senderDistance(b) - senderDistance(a));
  // Local output pin x positions per receiver board, spread across the card width.
  const receiverPinX = new Map<string, Map<number, number>>();
  for (const card of receiverCards) {
    const cx = receiverX.get(card.receiverId) ?? centerX;
    const pins = new Map<number, number>();
    // Only real active output pins; disconnected or invalid boards expose none.
    const count = card.outputs.length;
    const powerCount = receiverPowerSpec(card.receiverProductId)?.outputs ?? 0;
    const slotCount = Math.max(1, count + powerCount);
    for (let output = 1; output <= count; output += 1) {
      pins.set(output, cx - REC_W / 2 + ((output - 0.5) * REC_W) / slotCount);
    }
    receiverPinX.set(card.receiverId, pins);
  }
  // Data (D1…Dn) and physical power (P1…Pn) pins share the receiver card's top edge in
  // equal slots — data first, then power — so badges never overlap regardless of counts.
  const receiverSlotCount = (card: ReceiverCard): number => {
    const dataCount = receiverPinX.get(card.receiverId)?.size ?? 0;
    const powerCount = receiverPowerSpec(card.receiverProductId)?.outputs ?? 0;
    return Math.max(1, dataCount + powerCount);
  };
  const receiverSlotX = (card: ReceiverCard, slotIndex: number): number => {
    const cx = receiverX.get(card.receiverId) ?? centerX;
    return cx - REC_W / 2 + ((slotIndex + 0.5) * REC_W) / receiverSlotCount(card);
  };
  const powerPinXFor = (card: ReceiverCard, output: number): number => {
    const dataCount = receiverPinX.get(card.receiverId)?.size ?? 0;
    return receiverSlotX(card, dataCount + (output - 1));
  };
  const controllerPinX = (controllerId: string, index: number): number => {
    const slots = controllerSlots.get(controllerId);
    const count = slots ? slots.direct + slots.power.length : 0;
    const cx = controllerX.get(controllerId) ?? centerX;
    const span = (controllerWidths.get(controllerId) ?? MIN_CTRL_W) - 76;
    return count <= 1 ? cx : cx - span / 2 + index * span / (count - 1);
  };
  const controllerPowerPinX = (controllerId: string, output: number): number => {
    const slots = controllerSlots.get(controllerId);
    return controllerPinX(controllerId, slots ? slots.direct + slots.power.indexOf(output) : 0);
  };

  const groupByKey = new Map(groups.map((group) => [group.groupId, group]));
  const acRoutes: AcRoute[] = [];
  const acControllerPins = new Map<string, number>();
  let nextAcLane = 0;
  for (const main of mains.circuits) {
    const mainCenter = mainsCenters.get(main.id) ?? centerX;
    const connected = mains.feeds
      .filter((feed) => feed.mainId === main.id)
      .flatMap((feed) => {
        const group = groupByKey.get(feed.key);
        return group ? [group] : [];
      })
      .sort((a, b) => (groupX.get(a.groupId) ?? 0) - (groupX.get(b.groupId) ?? 0) || a.groupId.localeCompare(b.groupId));
    const acControllers = controllers.filter(controller =>
      mains.feeds.some(feed => feed.mainId === main.id && feed.key === `controller:${controller.id}`))
      .sort((a, b) => (controllerX.get(a.id) ?? 0) - (controllerX.get(b.id) ?? 0));
    const exitAt = (index: number) => mainCenter + (index - (connected.length + acControllers.length - 1) / 2) * 68;
    acControllers.forEach((controller, index) => acControllerPins.set(controller.id, exitAt(connected.length + index)));
    const bundles = connected.map((group, index): AcRoute => {
      const psuX = groupX.get(group.groupId) ?? centerX;
      const exitX = exitAt(index);
      const side = psuX < exitX - 2 ? 'left' : psuX > exitX + 2 ? 'right' : 'center';
      return {
        groupId: group.groupId,
        mainId: main.id,
        psuX,
        exitX,
        side,
        laneIndex: 0,
      };
    });
    // The outermost conductor must turn first on both sides of the mains.
    const left = bundles.filter(route => route.side === 'left');
    const right = bundles.filter(route => route.side === 'right').reverse();
    for (const side of [left, right]) {
      side.forEach((route, index) => { route.laneIndex = nextAcLane + index; });
    }
    nextAcLane += Math.max(left.length, right.length);
    acRoutes.push(...bundles);
  }
  const auxiliaryGap = auxiliaryCount * 22;
  const acChannelH = (nextAcLane === 0 ? 52 : Math.max(64, nextAcLane * 34 + 34)) + auxiliaryGap + acControllerCount * 30;
  const PSU_Y = MAINS_Y + MAINS_H + acChannelH;

  const distroFeedGroupId = new Map<string, string>();
  for (const distroPlan of distroPlans) {
    if (distroPlan.distro.distroLibraryId === negativeBar) {
      const feed = groups.find(group => group.fedDistroIds.includes(distroPlan.distro.id));
      if (feed) distroFeedGroupId.set(distroPlan.distro.id, feed.groupId);
      continue;
    }
    if (distroPlan.distro.psuInstanceId) {
      const instance = plan.powerPlan.psuInstancePlans.find((candidate) => candidate.psu.id === distroPlan.distro.psuInstanceId);
      if (instance) distroFeedGroupId.set(distroPlan.distro.id, `instance:${instance.psu.id}`);
    } else {
      if (distroPlan.autoPsu?.powerSupply) distroFeedGroupId.set(distroPlan.distro.id, distroPlan.autoPsu.groupId);
      else if (distroPlan.powerSupply) distroFeedGroupId.set(distroPlan.distro.id, `distro:${distroPlan.distro.id}`);
    }
  }

  const directInjectionGroup = new Map(groups.flatMap((group) => group.directRunIds.filter((runId) => injectionByRun.get(runId)?.injectionCount).map((runId) => [runId, group.groupId] as const)));
  // Keep the right edge free for downstream DC and data jumpers.
  const topInjections = new Set([...powerHops, ...chainHops].map(hop => hop.prevRunId));
  // The feed specification ends at x + 23; distro output labels start at x + 63.
  const injectionX = (id: string, x: number) => topInjections.has(id) ? x + 42 : injectionTrunkX(x);
  const injectionRoutes = new Map<string, { groupId: string; sourceX: number; targetX: number; lane: number }>();

  const psuOutputRoutes: PsuOutputRoute[] = [];
  let maxPsuOutputLanes = 0;
  for (const group of groups) {
    const psuX = groupX.get(group.groupId) ?? centerX;
    type OutputTarget = {
      targetId: string;
      targetKind: 'run' | 'distro' | 'stepDown' | 'injection';
      targetX: number;
      sortX: number;
      posX: number;
      negX: number;
    };
    const targets: OutputTarget[] = [];
    for (const runId of group.directRunIds) {
      const runX = runPositions.get(runId)?.x;
      if (runX === undefined) continue;
      if (directInjectionGroup.get(runId) === group.groupId) {
        const x = injectionX(runId, runX);
        targets.push({ targetId: runId, targetKind: 'injection', targetX: x, sortX: x, posX: x, negX: x });
      }
      if (powerUpstream(runById.get(runId))) continue;
      targets.push({
        targetId: runId,
        targetKind: 'run',
        targetX: runX,
        sortX: runX - 156,
        posX: runX - 138,
        negX: runX - 174,
      });
    }
    for (const distroId of group.fedDistroIds) {
      const x = distroX.get(distroId);
      if (x === undefined || distroFeedGroupId.get(distroId) !== group.groupId) continue;
      targets.push({
        targetId: distroId,
        targetKind: 'distro',
        targetX: x,
        sortX: x,
        posX: x + 18,
        negX: x - 18,
      });
    }
    for (const stepDownId of group.fedStepDownIds ?? []) {
      const x = stepDownX.get(stepDownId);
      const feedingInstance = group.groupId.startsWith('instance:') && stepDownPlans.find((candidate) => candidate.stepDown.id === stepDownId)?.stepDown.psuInstanceId === group.groupId.slice(9);
      if (x === undefined || !feedingInstance) continue;
      targets.push({
        targetId: stepDownId,
        targetKind: 'stepDown',
        targetX: x,
        sortX: x,
        posX: x + 18,
        negX: x - 18,
      });
    }
    targets.sort((a, b) => a.sortX - b.sortX || a.targetId.localeCompare(b.targetId));
    if (targets.length === 0) continue;
    // Keep source pins in destination order, including injection-only chain members.
    // Turn the outermost leads first, on each side of their actual source pins.
    const stripSlots = new Map<number, number>();
    let slotCount = 0;
    const slots = targets.map(target => {
      const run = target.targetKind === 'run' ? runById.get(target.targetId) : undefined;
      const pin = run && (run.psuInstanceId ? run.psuOutput : project.autoSupplyPins?.[group.groupId]?.[`run:${run.id}`]);
      const slot = (pin ? stripSlots.get(pin) : undefined) ?? slotCount++;
      if (pin) stripSlots.set(pin, slot);
      return { target, slot };
    });
    const pins = slots.map(({ target, slot }) => ({ target, x: psuX + (slot - (slotCount - 1) / 2) * 46 }));
    const left = pins.filter(pin => pin.target.sortX < pin.x);
    const right = pins.filter(pin => pin.target.sortX >= pin.x).reverse();
    maxPsuOutputLanes = Math.max(maxPsuOutputLanes, left.length, right.length);
    const addRoute = ({ target, x: outputX }: typeof pins[number], side: PsuOutputRoute['side'], laneIndex: number) => {
      if (target.targetKind === 'injection') {
        injectionRoutes.set(target.targetId, { groupId: group.groupId, sourceX: outputX, targetX: target.targetX, lane: laneIndex });
        return;
      }
      psuOutputRoutes.push({
        targetId: target.targetId,
        targetKind: target.targetKind,
        groupId: group.groupId,
        targetX: target.targetX,
        sourcePosX: outputX + 11,
        sourceNegX: outputX - 11,
        posX: target.posX,
        negX: target.negX,
        side,
        laneIndex,
      });
    };
    left.forEach((pin, index) => addRoute(pin, 'left', index));
    right.forEach((pin, index) => addRoute(pin, 'right', index));
  }

  const distroOutputClusters = new Map<string, { posX: number; negX: number; injX?: number; repeated: boolean }>();
  const distroOutputRoutes: DistroOutputRoute[] = [];
  let maxDistroOutputLanes = 0;
  for (const distroPlan of distroPlans) {
    const x = distroX.get(distroPlan.distro.id) ?? centerX;
    const width = distroWidthById.get(distroPlan.distro.id) ?? 296;
    const distroRuns = distroPlan.runIds
      .map((runId) => ({ runId, x: runPositions.get(runId)?.x }))
      .filter((entry): entry is { runId: string; x: number } => entry.x !== undefined)
      .filter((entry) => distroPlan.outputAssignments.some((assignment) => assignment.runId === entry.runId))
      .sort((a, b) => a.x - b.x);
    if (distroRuns.length === 0) continue;
    const usableWidth = width - 48;
    const pinCenters = new Map<number, number>();
    distroRuns.forEach((entry, index) => {
      const centerX = (distroRuns.length === 1
        ? x
        : x - usableWidth / 2 + (usableWidth * (index + 0.5)) / distroRuns.length) - 38;
      const hasInjection = distroPlan.outputAssignments.some((assignment) => assignment.runId === entry.runId && assignment.kind === 'injection');
      const pin = distroPlan.outputAssignments.find(a => a.runId === entry.runId && a.kind === 'primary')?.output;
      const sharedCenter = pin ? pinCenters.get(pin) : undefined;
      if (pin && sharedCenter === undefined) pinCenters.set(pin, centerX);
      const cluster = {
        repeated: sharedCenter !== undefined,
        posX: (sharedCenter ?? centerX) + 18,
        negX: (sharedCenter ?? centerX) - 18,
        injX: hasInjection ? centerX + 52 : undefined,
      };
      distroOutputClusters.set(`${distroPlan.distro.id}:${entry.runId}`, cluster);
    });
    const nestedRuns = [...distroRuns]
      .sort((a, b) => Math.abs(b.x - x) - Math.abs(a.x - x) || a.x - b.x)
      .map((entry, laneIndex) => ({ ...entry, laneIndex }));
    maxDistroOutputLanes = Math.max(maxDistroOutputLanes, nestedRuns.length);
    const addRoute = (entry: { runId: string; x: number; laneIndex: number }, side: DistroOutputRoute['side']) => {
      const cluster = distroOutputClusters.get(`${distroPlan.distro.id}:${entry.runId}`);
      if (!cluster) return;
      const hasInjection = cluster.injX !== undefined;
      distroOutputRoutes.push({
        distroId: distroPlan.distro.id,
        runId: entry.runId,
        runX: entry.x,
        hasPrimary: distroPlan.outputAssignments.some((assignment) => assignment.runId === entry.runId && assignment.kind === 'primary'),
        sourcePosX: cluster.posX,
        sourceNegX: cluster.negX,
        sourceInjX: cluster.injX,
        posX: entry.x - 138,
        negX: entry.x - 174,
        injX: hasInjection ? injectionX(entry.runId, entry.x) : undefined,
        side,
        laneIndex: entry.laneIndex,
      });
    };
    nestedRuns.forEach((entry) => {
      const side = entry.x < x - 2 ? 'left' : entry.x > x + 2 ? 'right' : 'center';
      addRoute(entry, side);
    });
  }

  const stepDownOutputRoutes: PsuOutputRoute[] = [];
  for (const stage of stepDownPlans) {
    const stageX = stepDownX.get(stage.stepDown.id) ?? centerX;
    const stageRuns = stage.runIds
      .filter((runId) => !runById.get(runId)?.powerDisconnected)
      .filter((runId) => !powerUpstream(runById.get(runId)))
      .map((runId) => ({ runId, x: runPositions.get(runId)?.x }))
      .filter((entry): entry is { runId: string; x: number } => entry.x !== undefined)
      .sort((a, b) => a.x - b.x);
    maxDistroOutputLanes = Math.max(maxDistroOutputLanes, stageRuns.length);
    stageRuns.forEach((entry, laneIndex) => {
      stepDownOutputRoutes.push({
        groupId: stage.stepDown.id,
        targetKind: 'run',
        targetId: entry.runId,
        targetX: entry.x,
        posX: entry.x - 138,
        negX: entry.x - 174,
        sourcePosX: stageX + 18,
        sourceNegX: stageX - 18,
        side: entry.x < stageX ? 'left' : entry.x > stageX ? 'right' : 'center',
        laneIndex,
      });
    });
  }

  const powerBypasses = tierBypass([
    ...Array.from(distroX, ([id, x]) => ({ x, width: distroWidthById.get(id) ?? 296 })),
    ...Array.from(stepDownX.values(), x => ({ x, width: 296 })),
  ], [
    ...psuOutputRoutes.filter(route => route.targetKind === 'run').flatMap(route => [route.negX, route.posX]),
    ...Array.from(injectionRoutes.values(), route => route.targetX),
  ], LEFT_MARGIN, width - rightMargin);
  const psuOutputChannelH = (maxPsuOutputLanes === 0 ? 46 : Math.max(60, maxPsuOutputLanes * 30 + 34)) + boardReturns.size * 12;
  const distroOutputChannelH = hasPowerModules
    ? Math.max(54, maxDistroOutputLanes * 26 + 34, stepDownPlans.length > 0 ? 34 + maxDistroOutputLanes * 30 : 0)
    : 0;
  const psuGroundStripH = groundTopology === 'busbar_psu' && plan.commonGround.participatingPsuIds.length >= 3 ? 64 : 0;
  const distroGroundStripH = groundTopology === 'busbar_distro' && plan.commonGround.participatingDistroIds.length >= 3 ? 64 : 0;
  const distroBondCount = groundRoutes.filter(({ a, b }) => a.stepDown || b.stepDown || (a.tier === 'distro' && b.tier === 'distro')).length;
  const connectorChannel = (count: number) => count ? 26 + count * 16 : 0;
  const psuBondChannel = connectorChannel(groundRoutes.length - distroBondCount);
  const distroBondChannel = connectorChannel(distroBondCount);
  const PSU_BOTTOM_Y = PSU_Y + PSU_H;
  const DISTRO_Y = PSU_BOTTOM_Y + (hasPowerModules ? psuOutputChannelH + psuGroundStripH + psuBondChannel + auxiliaryGap : 0);
  const DISTRO_BOTTOM = DISTRO_Y + DISTRO_H;
  const FUSE_TOP_Y = hasPowerModules ? DISTRO_BOTTOM + distroOutputChannelH + distroGroundStripH + distroBondChannel + powerBypasses.size * 10 : PSU_BOTTOM_Y + psuOutputChannelH + psuGroundStripH + psuBondChannel;
  const RUN_Y = FUSE_TOP_Y + FUSE_BAND_H + 12;
  const runHeight = (count: number) => Math.max(RUN_H, 138 + count * 17);
  const RUN_BOTTOM = RUN_Y + runHeight(Math.max(0, ...plan.powerPlan.runPowerPlans.map((power) => power.injection.injectionCount)));
  const injectionTapY = (index: number) => RUN_Y + 135 + index * 17;
  const injectionEndY = (id: string) => topInjections.has(id) ? RUN_Y : injectionTapY(0);
  const stripY = RUN_Y + 114;
  const chainChannelH = underCardLanes > 0 ? 26 + underCardLanes * 28 + 16 : 0;

  const rawFeeds = directData.flatMap(({ runId, sourceKind, sourceId, output, controllerId, port }): ControllerFeed[] => {
    const pos = runPositions.get(runId);
    const patch = patchByRunId.get(runId);
    const usage = plan.dataPlan.portUsage.find(p => p.controllerId === controllerId && p.port === port);
    if (!pos || !patch || !controllerId || !port || !usage) return [];
    const endUniverse = patch.startUniverse + Math.max(0, usage.universesUsed - 1);
    const topology = usage.branched ? ' (split)' : usage.runIds.length > 1 ? ` (${usage.runIds.length} chained)` : '';
    return [{
      key: `${controllerId}:${port}:${runId}`,
      runId,
      controllerId,
      port,
      targetX: pos.x,
      endX: pos.x - 138,
      label: `P${port} · U${patch.startUniverse}–U${endUniverse}${topology}`,
      dataColor: colorForPort(port),
      startX: 0,
      lane: 0,
      receiverId: sourceKind === 'receiver' ? sourceId : undefined,
      receiverOutput: sourceKind === 'receiver' ? output : undefined,
    }];
  });

  const feedsByController = new Map<string, ControllerFeed[]>();
  rawFeeds.forEach((feed) => {
    feedsByController.set(feed.controllerId, [...(feedsByController.get(feed.controllerId) ?? []), feed]);
  });
  for (const controllerFeeds of feedsByController.values()) {
    controllerFeeds.sort((a, b) => a.targetX - b.targetX || a.port - b.port);
    const directFeeds = controllerFeeds.filter((feed) => !feed.receiverId);
    const ports = [...new Set(directFeeds.map(feed => feed.port))];
    directFeeds.forEach(feed => {
      feed.startX = controllerPinX(feed.controllerId, ports.indexOf(feed.port));
    });
    // Receiver-fed runs start at the receiver board's local output pin, never at fictitious sender pins.
    for (const feed of controllerFeeds) {
      if (!feed.receiverId) continue;
      feed.startX = receiverPinX.get(feed.receiverId)?.get(feed.receiverOutput ?? 1) ?? controllerX.get(feed.controllerId) ?? centerX;
    }
  }

  // Local data must pass between, not through, receiver cards in mixed installations.
  const direct = rawFeeds.filter(feed => !feed.receiverId);
  const dataBypasses = tierBypass(Array.from(receiverX.values(), x => ({ x, width: REC_W })),
    [...new Set(direct.map(feed => feed.startX))], LEFT_MARGIN, width - rightMargin);
  for (const feed of direct) feed.bypass = dataBypasses.get(feed.startX);
  const bypassCount = dataBypasses.size;
  const RJ45_CHANNEL_H = 46 + receiverInputCount * 22 + Math.max(0, receiverLinks.length - 1) * 20 + bypassCount * 10;
  const dataExit = (feed: ControllerFeed) => feed.bypass?.x ?? feed.startX;
  const laneIntervals: Array<Array<{ start: number; end: number }>> = [];
  // Lanes count downwards from the strips. Route inside-out so that long leads
  // turn closest to the controller, and never cut across the shorter leads.
  const feeds = [...rawFeeds].sort((a, b) =>
    Math.abs(a.endX - dataExit(a)) - Math.abs(b.endX - dataExit(b)) || a.startX - b.startX || a.key.localeCompare(b.key));
  for (const feed of feeds) {
    const labelHalfW = Math.max(42, feed.label.length * 3.1 + 12);
    const interval = {
      start: Math.min(dataExit(feed), feed.endX) - labelHalfW - 8,
      end: Math.max(dataExit(feed), feed.endX) + labelHalfW + 8,
    };
    let lane = laneIntervals.length;
    while (lane > 0 && !laneIntervals[lane - 1].some(existing => interval.start <= existing.end && existing.start <= interval.end)) lane--;
    if (lane === laneIntervals.length) laneIntervals.push([]);
    laneIntervals[lane].push(interval);
    feed.lane = lane;
  }
  const distroFedRunIds = new Set(distroPlans.flatMap((distroPlan) => distroPlan.runIds));
  const directOutputRunIds = new Set([...psuOutputRoutes.filter((route) => route.targetKind === 'run'), ...stepDownOutputRoutes].map((route) => route.targetId));
  const distroInjectionRuns = new Set(distroOutputRoutes.filter((route) => route.injX !== undefined).map((route) => route.runId));
  const stepDownInjectionRuns = new Set(stepDownPlans.flatMap((stage) => stage.runIds.filter((runId) => voltageByRun.get(runId) === stage.outputVoltage && (injectionByRun.get(runId)?.injectionCount ?? 0) > 0)));
  const hasInjectionCable = (runId: string) => directInjectionGroup.has(runId) || distroInjectionRuns.has(runId) || stepDownInjectionRuns.has(runId);
  const allRunsDistroFed = runs.length > 0 && runs.every((run) => distroFedRunIds.has(run.id));
  const numDataLanes = laneIntervals.length;
  // Receiver-fed runs draw their primary power up from the board through dedicated lanes
  // appended after the data lanes; chained children inherit through the power chain instead.
  const receiverPowerRuns = runs
    .filter((run) => run.powerReceiverId && !run.powerControllerId && !powerUpstream(run) && receiverCards.some((card) => card.receiverId === run.powerReceiverId))
    .map((run) => ({ run, x: runPositions.get(run.id)?.x }))
    .filter((entry): entry is { run: typeof runs[number]; x: number } => entry.x !== undefined)
    .sort((a, b) => a.x - b.x);
  const numReceiverPowerLanes = receiverPowerRuns.length;
  // Controller fused outputs use the same primary-power route pattern as receiver outputs,
  // in lanes after the receiver lanes. Power-chain children draw through their upstream strip.
  const controllerPowerRuns = runs
    .filter((run) => {
      if (!run.powerControllerId || powerUpstream(run)) return false;
      const controller = controllers.find((candidate) => candidate.id === run.powerControllerId);
      const product = controller ? libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId) : undefined;
      const output = run.controllerPowerOutput ?? 1;
      return Number.isInteger(output) && output >= 1 && output <= (product?.pixelPower?.outputs ?? 0);
    })
    .map((run) => ({ run, x: runPositions.get(run.id)?.x }))
    .filter((entry): entry is { run: typeof runs[number]; x: number } => entry.x !== undefined)
    .sort((a, b) => a.x - b.x);
  const numControllerPowerLanes = controllerPowerRuns.length;
  const dataChannelH = controllers.length > 0 ? Math.max(66, (numDataLanes + numReceiverPowerLanes + numControllerPowerLanes) * 28 + 46) : 0;
  const REC_Y = RUN_BOTTOM + chainChannelH + dataChannelH;
  const REC_TIER_H = hasReceivers ? REC_H + RJ45_CHANNEL_H : 0;
  const CTRL_Y = REC_Y + REC_TIER_H;
  for (const feed of rawFeeds) {
    feed.startY = feed.receiverId ? REC_Y : CTRL_Y;
  }
  const bottomOfContent = controllers.length > 0 ? CTRL_Y + CTRL_H + (validPoweredControllerCount + acControllerCount > 0 ? 32 + validPoweredControllerCount * 22 + acControllerCount * 32 : 0) : RUN_BOTTOM;
  const modules = plan.powerPlan.lightingModules;
  const stages = pwmStripPlan(modules);
  const pwm = decoderLoads(modules, stages);
  const leads = pwmLeadEstimates(project, stages);
  const lightingRows = modules.flatMap(module => {
    const feeds = module.inputs.map(i => {
      const source = modules.find(m => m.id === i.source);
      if (source?.kind === 'pwmLed') return `${truncate(source.label, 28)} PWM OUT → PWM IN`;
      return `${truncate(source?.label ?? '?', 28)} ${signalNames[i.signal]} ${i.output} → ${signalNames[i.signal]} ${i.input}`;
    });
    let spec: string;
    if (module.kind === 'pwmLed') {
      const load = stages.get(module.id)?.load ?? pwmLoad(module);
      spec = `PWM · ${load.count} LEDs · ${formatLength(load.meters, unitSystem)} · ${load.watts.toFixed(2)} W`;
      const lead = leads.get(module.id);
      if (lead?.drop !== undefined) {
        const end = lead.endVoltage;
        feeds.push(`${lead.awg ? formatWireGauge(lead.awg) : 'Unknown gauge'} · ${lead.drop.toFixed(3)} V drop · ${end === undefined ? 'Unknown at LED' : end < 0 ? 'Out of range' : `${end.toFixed(2)} V at LED`}`);
      }
    } else if (module.kind === 'decoder') {
      const psu = project.psus.find(p => p.id === module.psuInstanceId);
      const load = pwm.find(p => p.decoder.id === module.id);
      feeds.unshift(psu ? `${truncate(psu.label, 28)} ${module.psuOutput ?? ''} → DC` : 'No DC feed');
      const negative = barSources.get(returnKey(`decoder:${module.id}`));
      if (negative) feeds.push(`DC return → ${distroPlanById.get(negative.slice(7))?.distro.label ?? negative}`);
      spec = `${module.voltage} V in · ${module.pwmOut} PWM @ ${module.voltage} V · ${load?.amps.toFixed(2)} A in`;
    } else {
      const feed = mains.feeds.find(candidate => candidate.key === `${module.kind}:${module.id}`);
      const main = mains.circuits.find(candidate => candidate.id === feed?.mainId);
      feeds.unshift(main ? `${truncate(main.name, 24)} · ${main.voltage} V AC · ${networkPowerLabel(module)}` : 'No AC feed');
      spec = module.kind === 'showPc' ? `Show PC · ${module.artnetOut} Eth (Art-Net)`
        : module.kind === 'networkSwitch' ? `Network switch · Eth ${module.artnetIn} in / ${module.artnetOut} out`
        : `Art-Net ${module.artnetIn} in / ${module.artnetOut} out · DMX ${module.dmxIn} in / ${module.dmxOut} out`;
    }
    return (feeds.length ? feeds : ['No input connected']).map((feed, index) => ({
      label: index ? '' : module.label, spec: index ? '' : spec, feed,
    }));
  });
  for (const controller of controllers) {
    const source = ethernetSource(modules, controller.ethernetInput);
    if (!source || !controller.ethernetInput || !hasControllerEthernet(controller)) continue;
    lightingRows.push({
      label: controller.label, spec: `Ethernet · ${controller.protocol}`,
      feed: `${truncate(source.label, 28)} Eth ${controller.ethernetInput.output} → Eth`,
    });
  }
  const draft = draftNotice(plan);
  const groundRowsY = bottomOfContent + 32 + (lightingRows.length ? 52 + lightingRows.length * 22 : 0);
  const FOOTER_Y = groundRowsY + (project.groundLinks?.length ?? 0) * 20;
  const height = FOOTER_Y + 94;
  const mainsBottom = MAINS_Y + MAINS_H;
  const psuBottom = PSU_Y + PSU_H;
  const fuseCenterY = FUSE_TOP_Y + 36;
  const fuseTop = fuseCenterY - 16;
  const fuseBottom = fuseCenterY + 16;
  const dataLaneY = (lane: number) => RUN_BOTTOM + chainChannelH + 30 + lane * 28;

  const controllerPowerRoutes: ControllerPowerRoute[] = controllers.flatMap((controller): ControllerPowerRoute[] => {
    const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
    if (product?.acInput) return [];
    const source = projectControllerById.get(controller.id) ?? controller;
    if (source.powerDisconnected) return [];
    const ctrlX = controllerX.get(controller.id) ?? centerX;
    const stage = stageByController.get(controller.id);
    if (stage) return [{
      controllerId: controller.id, sourceKey: stage.stepDown.id, sourceKind: 'stepDown',
      sourceX: stepDownX.get(stage.stepDown.id) ?? centerX, sourceY: DISTRO_BOTTOM - 40,
      ctrlX, laneIndex: 0, label: `${stage.outputVoltage} V CTRL PWR`,
    }];
    if (source.powerDistroInstanceId) {
      const distroPlan = distroPlanById.get(source.powerDistroInstanceId);
      const sourceX = distroX.get(source.powerDistroInstanceId);
      if (!distroPlan || sourceX === undefined) return [];
      const assignment = distroPlan.outputAssignments.find((candidate) => candidate.controllerId === controller.id && candidate.kind === 'controller');
      return [{
        controllerId: controller.id,
        sourceKey: source.powerDistroInstanceId,
        sourceKind: 'distro' as const,
        output: assignment?.output,
        sourceX,
        sourceY: DISTRO_Y + 48,
        ctrlX,
        laneIndex: 0,
        label: `${assignment ? `O${assignment.output} · ` : ''}CTRL PWR`,
      }];
    }
    if (source.powerPsuInstanceId && project.psus.some((psu) => psu.id === source.powerPsuInstanceId)) {
      const sourceKey = `instance:${source.powerPsuInstanceId}`;
      const sourceX = groupX.get(sourceKey);
      if (sourceX === undefined) return [];
      return [{
        controllerId: controller.id,
        sourceKey,
        sourceKind: 'psu' as const,
        sourceX,
        sourceY: PSU_Y + 48,
        ctrlX,
        laneIndex: 0,
        label: 'CTRL PWR',
      }];
    }
    if (!source.powerDisconnected) {
      const sourceKey = autoGroupByController.get(controller.id);
      const sourceX = sourceKey ? groupX.get(sourceKey) : undefined;
      if (sourceKey && sourceX !== undefined) {
        return [{
          controllerId: controller.id,
          sourceKey,
          sourceKind: 'psu' as const,
          sourceX,
          sourceY: PSU_Y + 48,
          ctrlX,
          laneIndex: 0,
          label: 'CTRL PWR',
        }];
      }
    }
    return [];
  }).map((route, laneIndex) => ({ ...route, laneIndex }));

  interface ControllerAcRoute {
    controllerId: string;
    mainId: string;
    mainX: number;
    ctrlX: number;
    laneIndex: number;
  }
  const controllerAcRoutes: ControllerAcRoute[] = controllers.flatMap((controller): ControllerAcRoute[] => {
    const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
    if (!product?.acInput) return [];
    const feed = mains.feeds.find((candidate) => candidate.key === `controller:${controller.id}`);
    const mainX = acControllerPins.get(controller.id);
    const ctrlX = controllerX.get(controller.id);
    if (!feed?.mainId || mainX === undefined || ctrlX === undefined) return [];
    return [{ controllerId: controller.id, mainId: feed.mainId, mainX, ctrlX, laneIndex: 0 }];
  }).map((route, laneIndex) => ({ ...route, laneIndex }));

  // Controllers and receivers share the perimeter channels.
  interface ReceiverInputRoute {
    receiverId: string;
    sourceKey: string;
    sourceKind: 'psu' | 'distro' | 'stepDown';
    output?: number;
    sourceX: number;
    sourceY: number;
    recX: number;
    laneIndex: number;
    label: string;
  }
  const receiverInputRoutes: ReceiverInputRoute[] = receiverCards.flatMap((card): ReceiverInputRoute[] => {
    const board = controllers.flatMap((controller) => controller.receivers ?? []).find((candidate) => candidate.id === card.receiverId);
    const recX = receiverX.get(card.receiverId) ?? centerX;
    if (!board) return [];
    const stage = stageByReceiver.get(board.id);
    const awg = plan.powerPlan.receiverPlans.find(p => p.receiver.id === board.id)?.stepDownWire?.awg;
    if (stage) return [{
      receiverId: board.id, sourceKey: stage.stepDown.id, sourceKind: 'stepDown',
      sourceX: stepDownX.get(stage.stepDown.id) ?? centerX, sourceY: DISTRO_BOTTOM - 40,
      recX, laneIndex: 0, label: awg ? `${stage.outputVoltage} V · ${formatWireGauge(awg)}` : `${stage.outputVoltage} V RCVR PWR`,
    }];
    if (board.powerPsuInstanceId && project.psus.some((psu) => psu.id === board.powerPsuInstanceId)) {
      const sourceKey = `instance:${board.powerPsuInstanceId}`;
      const sourceX = groupX.get(sourceKey);
      if (sourceX === undefined) return [];
      return [{ receiverId: card.receiverId, sourceKey, sourceKind: 'psu', sourceX, sourceY: PSU_Y + 48, recX, laneIndex: 0, label: 'RCVR PWR' }];
    }
    if (board.powerDistroInstanceId) {
      const distroPlan = distroPlanById.get(board.powerDistroInstanceId);
      const sourceX = distroX.get(board.powerDistroInstanceId);
      if (!distroPlan || sourceX === undefined) return [];
      const assignment = distroPlan.outputAssignments.find((candidate) => candidate.receiverId === card.receiverId && candidate.kind === 'receiver');
      return [{ receiverId: card.receiverId, sourceKey: board.powerDistroInstanceId, sourceKind: 'distro', output: assignment?.output, sourceX, sourceY: DISTRO_Y + 48, recX, laneIndex: 0, label: `${assignment ? `O${assignment.output} · ` : ''}RCVR PWR` }];
    }
    return [];
  }).map((route, laneIndex) => ({ ...route, laneIndex: controllerPowerRoutes.length + laneIndex }));

  function powerLead(route: ControllerPowerRoute | ReceiverInputRoute) {
    const psu = route.sourceKind === 'psu';
    const target = 'ctrlX' in route ? route.ctrlX : route.recX;
    const left = route.sourceX + target < 2 * centerX;
    const direction = left ? -1 : 1;
    const halfWidth = psu ? PSU_W / 2 : (distroWidthById.get(route.sourceKey) ?? 296) / 2;
    const edge = route.sourceX + direction * halfWidth;
    const peers = psu ? groupX : moduleX;
    const blocked = [...peers.values()].some(x => (x - route.sourceX) * direction > 0);
    const inner = left ? LEFT_MARGIN - 30 - route.laneIndex * 30 : width - rightMargin + 48 + route.laneIndex * 30;
    const laneY = 'ctrlX' in route ? CTRL_Y + CTRL_H + 24 + route.laneIndex * 22
      : REC_Y + REC_H + 18 + (route.laneIndex - controllerPowerRoutes.length) * 22;
    const bottom = 'ctrlX' in route ? CTRL_Y + CTRL_H : REC_Y + REC_H;
    const wire = (positive: boolean) => {
      const start = route.sourceY + (positive ? -9 : 9);
      const end = target + direction * (positive ? -24 : 24);
      const channel = inner + direction * (positive ? 14 : 0);
      const y = laneY + (positive ? 8 : 0);
      const points: Array<[number, number]> = [[edge, start]];
      if (blocked) {
        // Escape between cards, then travel above the tier instead of through its neighbors.
        const bend = edge + direction * (positive ? 10 : 20);
        const gap = (psu ? PSU_Y : DISTRO_Y) - 16 - route.laneIndex * 22 - (positive ? 8 : 0);
        points.push([bend, start], [bend, gap], [channel, gap]);
      } else points.push([channel, start]);
      points.push([channel, y], [end, y], [end, bottom]);
      return pathFrom(points);
    };
    const paired = dcReturnOverride('controllerId' in route ? `controller:${route.controllerId}` : `receiver:${route.receiverId}`) === undefined;
    return <>
      <path d={wire(true)} fill="none" stroke={colors.dcPositive} strokeWidth="2.6" strokeLinejoin="round" />
      {paired && <path d={wire(false)} fill="none" stroke={colors.dcGround} strokeWidth="2.6" strokeLinejoin="round" />}
      {terminalBadge(edge, route.sourceY - 9, '+', colors.dcPositive)}
      {terminalBadge(edge, route.sourceY + 9, '-', colors.dcGround)}
      {terminalBadge(target - direction * 24, bottom, '+', colors.dcPositive)}
      {terminalBadge(target + direction * 24, bottom, '-', colors.dcGround)}
      {centeredPill((inner + target) / 2, laneY + 4, route.label, colors.dcPositive, 7.5)}
    </>;
  }

  const tierLabel = (label: string, y: number) => (
    <text x="24" y={round(y)} fill={colors.faint} fontFamily="sans-serif" fontSize="9" fontWeight="700" letterSpacing="1.2">{label}</text>
  );

  const acWire = (route: AcRoute, wire: 'L' | 'N' | 'G') => {
    const offset = wire === 'L' ? -22 : wire === 'G' ? 22 : 0;
    const color = wire === 'L' ? colors.mainsL : wire === 'N' ? colors.mainsN : colors.mainsG;
    const sourceX = route.exitX + offset;
    const targetX = route.psuX + offset;
    let laneY = mainsBottom + 18 + acControllerCount * 30;
    if (route.side === 'left') {
      laneY += route.laneIndex * 34 + (wire === 'L' ? 0 : wire === 'N' ? 7 : 14);
    } else if (route.side === 'right') {
      laneY += route.laneIndex * 34 + (wire === 'G' ? 0 : wire === 'N' ? 7 : 14);
    } else {
      laneY += 8;
    }
    const d = route.side === 'center' && Math.abs(sourceX - targetX) < 0.5
      ? pathFrom([[sourceX, mainsBottom], [targetX, PSU_Y]])
      : orthogonalDrop(sourceX, mainsBottom, targetX, PSU_Y, laneY);
    return <path key={`${route.groupId}-${wire}`} d={d} fill="none" stroke={color} strokeWidth="2.4" strokeLinejoin="round" />;
  };

  const directPowerDrop = (sourceX: number, targetX: number, endY: number, laneY: number) => {
    const bypass = powerBypasses.get(targetX);
    if (!bypass) return orthogonalDrop(sourceX, psuBottom, targetX, endY, laneY);
    const lowerY = FUSE_TOP_Y - 10 - bypass.lane * 10;
    return pathFrom([[sourceX, psuBottom], [sourceX, laneY], [bypass.x, laneY], [bypass.x, lowerY], [targetX, lowerY], [targetX, endY]]);
  };
  const psuOutputWire = (route: PsuOutputRoute, positive: boolean, sourceY = psuBottom, paired = false) => {
    if (route.targetKind === 'distro' && distroPlanById.get(route.targetId)?.distro.distroLibraryId === (positive ? negativeBar : positiveBar)) return null;
    if (!positive && !paired && dcReturnOverride(`${route.targetKind}:${route.targetId}`) !== undefined) return null;
    const sourceX = positive ? route.sourcePosX : route.sourceNegX;
    const targetX = positive ? route.posX : route.negX;
    const inputEdgeX = route.targetX - RUN_W / 2;
    const terminalY = positive ? RUN_Y + 50 : RUN_Y + 72;
    const endY = route.targetKind === 'distro' || route.targetKind === 'stepDown' ? DISTRO_Y : positive ? fuseTop : terminalY;
    const baseLaneY = sourceY + 18 + route.laneIndex * 30;
    let laneY = baseLaneY;
    if (route.side === 'left') laneY += positive ? 10 : 0;
    if (route.side === 'right') laneY += positive ? 0 : 10;
    if (route.side === 'center') laneY += positive ? 10 : 0;
    let d = sourceY === psuBottom && route.targetKind === 'run'
      ? directPowerDrop(sourceX, targetX, endY, laneY)
      : orthogonalDrop(sourceX, sourceY, targetX, endY, laneY);
    if (route.targetKind === 'run' && !positive) d = `${d} L ${round(inputEdgeX)} ${round(terminalY)}`;
    return (
      <path
        key={`${route.targetKind}-${route.targetId}-${positive ? 'pos' : 'neg'}`}
        d={d}
        fill="none"
        stroke={positive ? colors.dcPositive : colors.dcGround}
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
    );
  };

  const distroOutputWire = (route: DistroOutputRoute, wire: 'positive' | 'negative' | 'injection') => {
    if (wire === 'negative' && dcReturnOverride(`run:${route.runId}`) !== undefined) return null;
    const sourceX = wire === 'positive' ? route.sourcePosX : wire === 'negative' ? route.sourceNegX : route.sourceInjX;
    const targetX = wire === 'positive' ? route.posX : wire === 'negative' ? route.negX : route.injX;
    if (sourceX === undefined || targetX === undefined) return null;
    const inputEdgeX = route.runX - RUN_W / 2;
    const terminalY = wire === 'positive' ? RUN_Y + 50 : RUN_Y + 72;
    const endY = wire === 'injection' ? injectionEndY(route.runId) : terminalY;
    const baseLaneY = DISTRO_BOTTOM + 16 + route.laneIndex * 26;
    const leftward = route.posX < route.sourcePosX;
    const wireOrder = leftward
      ? { negative: 0, positive: 8, injection: 16 }
      : { injection: 0, positive: 8, negative: 16 };
    const laneY = baseLaneY + wireOrder[wire];
    const injection = wire === 'injection';
    let d = orthogonalDrop(sourceX, DISTRO_BOTTOM, targetX, endY, laneY);
    if (!injection) d = `${d} L ${round(inputEdgeX)} ${round(terminalY)}`;
    return (
      <path
        key={`${route.distroId}-${route.runId}-${wire}`}
        d={d}
        fill="none"
        stroke={injection ? colors.injection : wire === 'positive' ? colors.dcPositive : colors.dcGround}
        strokeWidth={injection ? 2.2 : 2.6}
        strokeDasharray={injection ? '4 3' : undefined}
        strokeLinejoin="round"
      />
    );
  };


  // ---- DC negative return overrides (project.dcReturns) ----
  // The default paired -V wire is suppressed wherever a custom override exists; alternates are
  // annotated with a dashed stub toward their source label and disconnected returns are flagged.
  const dcReturnColor = '#3d7be0';
  for (const board of distroPlans) {
    const d = board.distro;
    if (d.distroLibraryId !== positiveBar) continue;
    const source = d.psuInstanceId ? `psu:${d.psuInstanceId}` : board.autoPsu ? `group:${board.autoPsu.groupId}` : d.psuProductId ? `dedicated:${d.id}` : null;
    for (const output of board.outputAssignments) {
      const target = output.runId ? `run:${output.runId}` : output.controllerId ? `controller:${output.controllerId}` : `receiver:${output.receiverId}`;
      const key = returnKey(target, output.injectionKey);
      if (!barSources.has(key)) barSources.set(key, source);
    }
  }
  const hasCustomReturns = barSources.size > 0 || Boolean(project.dcReturns && Object.keys(project.dcReturns).length > 0) || project.controllers.some((controller) => controller.signalGround !== undefined);
  const dcReturnOverride = (target: string, injectionKey?: InjectionPointKey): string | null | undefined =>
    project.dcReturns?.[returnKey(target, injectionKey)] !== undefined ? project.dcReturns[returnKey(target, injectionKey)] : barSources.get(returnKey(target, injectionKey));
  const dcSourceLabel = (node: string): string => {
    const sep = node.indexOf(':');
    const kind = node.slice(0, sep);
    const key = node.slice(sep + 1);
    if (kind === 'run') return truncate(runById.get(key)?.name ?? 'run', 14);
    if (kind === 'controller') return truncate(projectControllerById.get(key)?.label ?? 'controller', 14);
    if (kind === 'receiver') return truncate(receiverCards.find(card => card.receiverId === key)?.label ?? 'receiver', 20);
    if (kind === 'decoder') return truncate(modules.find(m => m.id === key)?.label ?? 'decoder', 20);
    if (kind === 'distro') return truncate(distroPlanById.get(key)?.distro.label ?? 'distro', 14);
    if (kind === 'stepDown') return truncate(stepDownPlans.find((stage) => stage.stepDown.id === key)?.stepDown.label ?? 'step down', 14);
    if (kind === 'psu') return truncate(project.psus.find(p => p.id === key)?.label ?? 'PSU', 14);
    if (kind === 'group') {
      const group = plan.powerPlan.psuGroups.find(g => g.groupId === key);
      return truncate(group ? `${group.module ? `Auto ${group.module.index}` : 'Auto'} · ${group.powerSupply?.modelNumber ?? key}` : 'auto supply', 14);
    }
    if (kind === 'dedicated') {
      const distro = distroPlanById.get(key);
      return truncate(distro?.powerSupply?.modelNumber ?? 'dedicated PSU', 14);
    }
    return truncate(key, 14);
  };
  const dcOpenMark = (x: number, y: number, key: string) => (
    <g key={key} data-open-return="true">
      <circle cx={x} cy={y - 13} r="6.5" fill="#f59e0b" stroke="#ffffff" strokeWidth="1.4" />
      <text x={x} y={y - 9.5} fill="#ffffff" fontFamily="monospace" fontSize="9.5" fontWeight="700" textAnchor="middle">!</text>
      <title>Open negative return — no DC− connected. Verify a common DC reference before powering.</title>
    </g>
  );
  const dcAltStub = (x: number, y: number, key: string, source: string) => (
    <g key={key} data-alt-return="true">
      <path d={pathFrom([[x, y], [x, y + 15], [x + 26, y + 15]])} fill="none" stroke={dcReturnColor} strokeWidth="2" strokeDasharray="5 3" strokeLinejoin="round" />
      {centeredPill(x + 30, y + 15, `− → ${dcSourceLabel(source)}`, dcReturnColor, 7, 66)}
      <title>{`Negative return bonded to ${dcSourceLabel(source)} instead of the paired feed. Diagram-only notation; verify a common DC reference.`}</title>
    </g>
  );
  const dcOverlay = (target: string, injectionKey: InjectionPointKey | undefined, x: number, y: number, key: string) => {
    const value = dcReturnOverride(target, injectionKey);
    if (value === undefined) return null;
    if (value === null || !dcReturnNodeKnown(value)) return dcOpenMark(x, y, key);
    return dcAltStub(x, y, key, value);
  };
  function dcReturnNodeKnown(node: string) {
    const sep = node.indexOf(':');
    const kind = node.slice(0, sep);
    const key = node.slice(sep + 1);
    if (kind === 'run') return runById.has(key);
    if (kind === 'controller') return projectControllerById.has(key);
    if (kind === 'distro') return distroPlanById.has(key);
    if (kind === 'stepDown') return stepDownPlans.some((stage) => stage.stepDown.id === key);
    if (kind === 'psu') return project.psus.some(p => p.id === key);
    if (kind === 'group') return plan.powerPlan.psuGroups.some(g => g.groupId === key);
    if (kind === 'dedicated') return distroPlanById.has(key);
    return false;
  }


  return (
    <svg ref={svgRef} width={width} height={height} viewBox={`0 0 ${width} ${height}`} xmlns="http://www.w3.org/2000/svg" role="img" aria-label="LED installation wiring diagram">
      <rect x="0" y="0" width={width} height={height} fill={background} stroke="none" />
      <text x="24" y="34" fill={colors.text} fontFamily="sans-serif" fontSize="20" fontWeight="700">{forSharing ? 'LightCode Labs' : project.name} — Wiring Diagram</text>
      {tierLabel('MAINS AC', MAINS_Y + 50)}
      {tierLabel('POWER SUPPLIES', PSU_Y + 57)}
      {hasPowerModules && tierLabel('POWER DISTRO', DISTRO_Y + 61)}
      {tierLabel(hasPowerModules && allRunsDistroFed ? 'DC FEEDS' : 'FUSES & DC', FUSE_TOP_Y + 39)}
      {tierLabel('LED STRIPS', RUN_Y + 79)}
      {hasReceivers && tierLabel('RECEIVERS', REC_Y + 49)}
      {controllers.length > 0 && tierLabel('CONTROLLERS', CTRL_Y + 49)}

      {/* Routing channel A: planar mains AC bundles */}
      <g>
        {acRoutes.map((route) => (
          <g key={route.groupId} data-psu-ac-to={route.groupId}>
            {(['L', 'N', 'G'] as const).map((wire) => acWire(route, wire))}
          </g>
        ))}
        {controllerAcRoutes.map((route) => {
          const startX = route.mainX;
          const channelBaseX = width - rightMargin + 42 + (controllerPowerRoutes.length + receiverInputRoutes.length + route.laneIndex) * 30;
          const targetY = CTRL_Y + CTRL_H;
          const targetX = route.ctrlX + 68;
          const laneY = targetY + 26 + validPoweredControllerCount * 22 + route.laneIndex * 32;
          return (
            <g key={`${route.controllerId}-ac`} data-controller-ac={route.controllerId}>
              {(['L', 'N', 'G'] as const).map((wire, wireIndex) => {
                const color = wire === 'L' ? colors.mainsL : wire === 'N' ? colors.mainsN : colors.mainsG;
                const offset = wireIndex * 8;
                const x = startX + (wireIndex - 1) * 16;
                const exitY = mainsBottom + 12 + route.laneIndex * 30 + 16 - offset;
                const outer = channelBaseX + 16 - offset;
                const end = targetX + (wireIndex - 1) * 18;
                const y = laneY + 16 - offset;
                return <path key={wire} d={pathFrom([[x, mainsBottom], [x, exitY], [outer, exitY], [outer, y], [end, y], [end, targetY]])} fill="none" stroke={color} strokeWidth="2.4" strokeLinejoin="round" />;
              })}
              {centeredPill((channelBaseX + targetX) / 2, laneY + 8, truncate(`${mains.circuits.find((main) => main.id === route.mainId)?.name ?? 'AC mains'} AC`, 22).toUpperCase(), colors.mainsL, 7.5)}
              {terminalBadge(targetX - 18, targetY, 'L', colors.mainsL, 14, 13)}
              {terminalBadge(targetX, targetY, 'N', colors.mainsN, 14, 13)}
              {terminalBadge(targetX + 18, targetY, 'G', colors.mainsG, 14, 13)}
            </g>
          );
        })}
      </g>

      {/* Routing channel B: planar PSU output pairs and distro output clusters */}
      <g>
        {[...boardReturns].map(([to, from], i) => {
          const a = distroX.get(from), b = distroX.get(to);
          if (a === undefined || b === undefined) return null;
          return <path key={to} data-board-return={to} fill="none" stroke={colors.dcGround} strokeWidth="2.6" strokeLinejoin="round"
            d={orthogonalDrop(a - 18, DISTRO_Y, b - 18, DISTRO_Y, DISTRO_Y - 16 - i * 12)} />;
        })}
        {psuOutputRoutes.map((route) => (
          <g key={`${route.targetKind}-${route.targetId}-psu-output`} data-psu-dc-from={route.groupId} data-psu-dc-to={route.targetKind === 'distro' ? route.targetId : undefined} data-step-down-input={route.targetKind === 'stepDown' ? route.targetId : undefined}>
            {psuOutputWire(route, true)}
            {psuOutputWire(route, false)}
          </g>
        ))}
        {[...psuOutputRoutes.filter((route) => route.targetKind === 'run'), ...stepDownOutputRoutes].map((route) => (
          <path key={`${route.targetId}-fuse-out`} d={pathFrom([[route.posX, fuseBottom], [route.posX, RUN_Y + 50], [route.targetX - RUN_W / 2, RUN_Y + 50]])} fill="none" stroke={colors.dcPositive} strokeWidth="2.6" strokeLinejoin="round" />
        ))}
        {stepDownOutputRoutes.map((route) => (
          <g key={`${route.targetId}-step-down-output`} data-step-down-output={route.targetId}>
            {psuOutputWire(route, true, DISTRO_BOTTOM, true)}
            {psuOutputWire(route, false, DISTRO_BOTTOM, true)}
          </g>
        ))}
        {stepDownPlans.flatMap((stage) => {
          const stageX = stepDownX.get(stage.stepDown.id) ?? centerX;
          return stage.runIds.filter((runId) => stepDownInjectionRuns.has(runId)).map((runId) => {
            const pos = runPositions.get(runId);
            return pos ? <path key={`${runId}-step-down-injection`} data-step-down-injection={runId}
              d={orthogonalDrop(stageX + 18, DISTRO_BOTTOM, injectionX(runId, pos.x), injectionEndY(runId), DISTRO_BOTTOM + 10)}
              fill="none" stroke={colors.injection} strokeWidth="1.8" strokeDasharray="4 3" strokeLinejoin="round" /> : null;
          });
        })}
        {laidOutRuns.map((run) => {
          const route = injectionRoutes.get(run.id);
          if (!route || distroInjectionRuns.has(run.id)) return null;
          return <path key={`${run.id}-injection-feed`} data-direct-injection-feed={run.id}
            d={directPowerDrop(route.sourceX, route.targetX, injectionEndY(run.id), PSU_BOTTOM_Y + 18 + route.lane * 30)}
            fill="none" stroke={colors.injection} strokeWidth="1.8" strokeDasharray="4 3" strokeLinejoin="round" />;
        })}
        {distroOutputRoutes.map((route) => (
          <g key={`${route.distroId}-${route.runId}-distro-output`}>
            {route.hasPrimary && distroOutputWire(route, 'positive')}
            {route.hasPrimary && distroOutputWire(route, 'negative')}
            {distroOutputWire(route, 'injection')}
          </g>
        ))}
      </g>

      {/* Mains AC supplies */}
      {mains.circuits.map((main) => {
        const mainWidth = mainsWidthById.get(main.id) ?? MAINS_W;
        const mainCenter = mainsCenters.get(main.id) ?? centerX;
        const left = mainCenter - mainWidth / 2;
        const routes = acRoutes.filter((route) => route.mainId === main.id);
        const danger = main.overloaded;
        return (
          <g key={main.id} data-ac-main={main.id}>
            <rect x={left} y={MAINS_Y} width={mainWidth} height={MAINS_H} rx="10" fill={colors.panel} stroke="none" />
            <rect x={left + 1} y={MAINS_Y + 1} width={mainWidth - 2} height="26" rx="9" fill={danger ? '#fef2f2' : '#fffbeb'} stroke="none" />
            <rect x={left + 1} y={MAINS_Y + 15} width={mainWidth - 2} height="12" fill={danger ? '#fef2f2' : '#fffbeb'} stroke="none" />
            <rect x={left} y={MAINS_Y} width={mainWidth} height={MAINS_H} rx="10" fill="none" stroke={danger ? colors.danger : colors.mainsL} strokeWidth="2" />
            <text x={left + 16} y={MAINS_Y + 18} fill={colors.text} fontFamily="sans-serif" fontSize="12" fontWeight="700">{truncate(main.name, 34)}</text>
            <rect x={left + mainWidth - 104} y={MAINS_Y + 5} width="88" height="17" rx="8" fill="#ffffff" stroke={danger ? colors.danger : '#d97706'} strokeWidth="1" />
            <text x={left + mainWidth - 60} y={MAINS_Y + 17} fill={danger ? colors.danger : '#92400e'} fontFamily="sans-serif" fontSize="9" fontWeight="700" textAnchor="middle">{main.loadPercent.toFixed(1)}% / {Number((project.assumptions.breakerMaxLoadFactor * 100).toFixed(2))}% max</text>
            <text x={left + 16} y={MAINS_Y + 50} fill={colors.text} fontFamily="sans-serif" fontSize="11" fontWeight="600">{main.voltage}V · {main.breakerRatingAmps}A breaker</text>
            <text x={left + 16} y={MAINS_Y + 72} fill={colors.muted} fontFamily="monospace" fontSize="10">{main.acWatts.toFixed(0)}W AC · {main.mainsAmps.toFixed(2)}A / {main.breakerRatingAmps}A</text>
            <text
              x={(routes.length > 0 ? Math.min(...routes.map((route) => route.exitX - 22)) : left + 78) - 12}
              y={MAINS_Y + 88}
              fill={colors.faint}
              fontFamily="monospace"
              fontSize="8"
              textAnchor="end"
            >AC OUT</text>
            {routes.map((route) => (
              <g key={`${route.groupId}-mains-terminals`}>
                {terminalBadge(route.exitX - 22, mainsBottom, 'L', colors.mainsL)}
                {terminalBadge(route.exitX, mainsBottom, 'N', colors.mainsN)}
                {terminalBadge(route.exitX + 22, mainsBottom, 'G', colors.mainsG)}
              </g>
            ))}
            {controllerAcRoutes.filter(route => route.mainId === main.id).map(route => {
              const x = route.mainX;
              return <g key={route.controllerId}>
                {terminalBadge(x - 16, mainsBottom, 'L', colors.mainsL, 14, 13)}
                {terminalBadge(x, mainsBottom, 'N', colors.mainsN, 14, 13)}
                {terminalBadge(x + 16, mainsBottom, 'G', colors.mainsG, 14, 13)}
              </g>;
            })}
          </g>
        );
      })}

      {/* Power supplies */}
      {groups.map((group) => {
        const psuX = groupX.get(group.groupId) ?? centerX;
        const labelKey = group.groupId.startsWith('instance:') ? `psu:${group.groupId.slice(9)}`
          : group.groupId.startsWith('distro:') ? `dedicated:${group.groupId.slice(7)}` : `group:${group.groupId}`;
        const label = project.diagramLabels?.[labelKey]?.trim();
        const left = psuX - PSU_W / 2;
        const danger = group.mixedVoltage || group.overloaded;
        const loadWidth = Math.max(0, Math.min(120, (group.loadPercent / 100) * 120));
        const groupOutputRoutes = psuOutputRoutes.filter((route) => route.groupId === group.groupId).sort((a, b) => a.sourcePosX - b.sourcePosX);
        const acRoute = acRoutes.find((route) => route.groupId === group.groupId);
        return (
          <g key={group.groupId} data-psu-card={group.groupId}>
            <rect x={left} y={PSU_Y} width={PSU_W} height={PSU_H} rx="9" fill={colors.panel} stroke="none" />
            <rect x={left + 1} y={PSU_Y + 1} width={PSU_W - 2} height="26" rx="8" fill={danger ? '#fef2f2' : '#f1f5f9'} stroke="none" />
            <rect x={left + 1} y={PSU_Y + 15} width={PSU_W - 2} height="12" fill={danger ? '#fef2f2' : '#f1f5f9'} stroke="none" />
            <rect x={left} y={PSU_Y} width={PSU_W} height={PSU_H} rx="9" fill="none" stroke={danger ? colors.danger : colors.panelStroke} strokeWidth="2" />
            <text x={left + 14} y={PSU_Y + 18} fill={colors.text} fontFamily="sans-serif" fontSize="11" fontWeight="700">{truncate(label || group.powerSupply?.modelNumber || 'No PSU selected', 28)}</text>
            <rect x={left + PSU_W - 58} y={PSU_Y + 5} width="44" height="16" rx="8" fill="#ffffff" stroke={colors.panelStroke} strokeWidth="1" />
            <text x={left + PSU_W - 36} y={PSU_Y + 16.5} fill={colors.muted} fontFamily="monospace" fontSize="8.5" fontWeight="700" textAnchor="middle">{group.powerSupply?.ipRating ?? '—'}</text>
            <text x={left + 14} y={PSU_Y + 36} fill={colors.faint} fontFamily="monospace" fontSize="8">AC IN</text>
            <text x={left + 14} y={PSU_Y + 56} fill={colors.text} fontFamily="sans-serif" fontSize="10.5" fontWeight="600">{group.voltage ?? 'Mixed'}V · {group.powerSupply?.wattage ?? '?'}W{group.module ? ` · Auto PSU ${group.module.index} of ${group.module.total}` : ''}</text>
            <text x={left + 14} y={PSU_Y + 74} fill={colors.muted} fontFamily="monospace" fontSize="9.5">{group.groupWatts.toFixed(1)}W load · {group.loadPercent.toFixed(1)}%</text>
            <rect x={left + 14} y={PSU_Y + 83} width="120" height="6" rx="3" fill="#e2e8f0" stroke="none" />
            <rect x={left + 14} y={PSU_Y + 83} width={loadWidth} height="6" rx="3" fill={danger ? colors.danger : colors.ok} stroke="none" />
            {acRoute && <>
              {terminalBadge(psuX - 22, PSU_Y, 'L', colors.mainsL)}
              {terminalBadge(psuX, PSU_Y, 'N', colors.mainsN)}
              {terminalBadge(psuX + 22, PSU_Y, 'G', colors.mainsG)}
            </>}
            <text x={left + 14} y={psuBottom - 9} fill={colors.faint} fontFamily="monospace" fontSize="8">DC OUT</text>
            {groupOutputRoutes.length === 0 && !group.directRunIds.some(id => injectionRoutes.has(id)) ? (
              <g>
                {terminalBadge(psuX - 11, psuBottom, '-', colors.dcGround)}
                {terminalBadge(psuX + 11, psuBottom, '+', colors.dcPositive)}
              </g>
            ) : groupOutputRoutes.filter((route, i) => !i || route.sourcePosX !== groupOutputRoutes[i - 1].sourcePosX).map((route) => (
              <g key={`${route.targetKind}-${route.targetId}-psu-dc-terminals`}>
                {(route.targetKind !== 'distro' || distroPlanById.get(route.targetId)?.distro.distroLibraryId !== negativeBar) && terminalBadge(route.sourcePosX, psuBottom, '+', colors.dcPositive)}
                {(route.targetKind !== 'distro' || distroPlanById.get(route.targetId)?.distro.distroLibraryId !== positiveBar) && terminalBadge(route.sourceNegX, psuBottom, '-', colors.dcGround)}
              </g>
            ))}
            {group.directRunIds.map(id => {
              const route = injectionRoutes.get(id);
              return route?.groupId === group.groupId && <g key={id}>{terminalBadge(route.sourceX, psuBottom, 'INJ', colors.injection, 24, 14)}</g>;
            })}
          </g>
        );
      })}

      {/* Power distribution boards */}
      {hasDistros && distroPlans.map((distroPlan) => {
        const x = distroX.get(distroPlan.distro.id) ?? centerX;
        const distroWidth = distroWidthById.get(distroPlan.distro.id) ?? 296;
        const left = x - distroWidth / 2;
        const product = distroPlan.product;
        const bar = isBusBar(distroPlan.distro.distroLibraryId) ? barSettings(distroPlan.distro) : undefined;
        const negative = distroPlan.distro.distroLibraryId === negativeBar;
        const feed = negative ? distroPlan.voltage && { voltage: distroPlan.voltage } : distroPlan.powerSupply ?? distroPlan.autoPsu?.powerSupply;
        const danger = distroPlan.inputOverloaded || distroPlan.outputOverloaded || distroPlan.outputCountExceeded || distroPlan.mixedVoltage || distroPlan.unsupportedVoltage || distroPlan.psuVoltageMismatch || distroPlan.psuOverloaded || plan.validationIssues.some((issue) => issue.distroId === distroPlan.distro.id && issue.code === 'multiple-distro-power-sources') || !feed;
        const accent = danger ? colors.danger : '#4f46e5';
        const headerFill = danger ? '#fef2f2' : '#eef2ff';
        const title = project.diagramLabels?.[`distro:${distroPlan.distro.id}`]?.trim() || distroPlan.distro.label || product?.name || 'Power Distro';
        const showModel = Boolean(product?.name && product.name !== title);
        const loadWidth = Math.max(0, Math.min(120, (distroPlan.inputLoadPercent / 100) * 120));
        const sortedRuns = distroPlan.runIds
          .map((runId) => ({ runId, x: runPositions.get(runId)?.x }))
          .filter((entry): entry is { runId: string; x: number } => entry.x !== undefined)
          .filter((entry) => distroPlan.outputAssignments.some((assignment) => assignment.runId === entry.runId))
          .sort((a, b) => a.x - b.x);
        return (
          <g key={distroPlan.distro.id} data-distro-card={distroPlan.distro.id}>
            <rect x={left} y={DISTRO_Y} width={distroWidth} height={DISTRO_H} rx="9" fill={colors.panel} stroke="none" />
            <rect x={left + 1} y={DISTRO_Y + 1} width={distroWidth - 2} height="26" rx="8" fill={headerFill} stroke="none" />
            <rect x={left + 1} y={DISTRO_Y + 15} width={distroWidth - 2} height="12" fill={headerFill} stroke="none" />
            <rect x={left} y={DISTRO_Y} width={distroWidth} height={DISTRO_H} rx="9" fill="none" stroke={accent} strokeWidth="2" />
            <text x={left + 14} y={DISTRO_Y + 18} fill={colors.text} fontFamily="sans-serif" fontSize="11" fontWeight="700">{truncate(title, 26)}</text>
            <rect x={left + distroWidth - 88} y={DISTRO_Y + 5} width="74" height="16" rx="8" fill="#ffffff" stroke={distroPlan.outputCountExceeded ? colors.danger : accent} strokeWidth="1" />
            <text x={left + distroWidth - 51} y={DISTRO_Y + 16.5} fill={distroPlan.outputCountExceeded ? colors.danger : accent} fontFamily="monospace" fontSize="8" fontWeight="700" textAnchor="middle">{distroPlan.outputCountRequired}/{product?.outputCount ?? '?'} {bar ? 'branches' : 'fused'}</text>
            <text x={left + 14} y={DISTRO_Y + 36} fill={colors.faint} fontFamily="monospace" fontSize="8">DC IN{distroPlan.inputWire?.awg ? ` · ${formatWireGauge(distroPlan.inputWire.awg)}` : ''}</text>
            {product && product.inputCount > 1 && (
              <text x={left + distroWidth - 14} y={DISTRO_Y + 36} fill={accent} fontFamily="monospace" fontSize="7.5" fontWeight="700" textAnchor="end">{product.inputCount}×{product.inputMaxAmps}A parallel</text>
            )}
            {showModel && <text x={left + 14} y={DISTRO_Y + 53} fill={colors.muted} fontFamily="sans-serif" fontSize="9.5">{truncate(product?.name ?? '', 38)}</text>}
            <text x={left + 14} y={DISTRO_Y + 72} fill={colors.muted} fontFamily="monospace" fontSize="9.5">{distroPlan.voltage ?? feed?.voltage ?? (bar ? '?' : 'Mixed')}V · {distroPlan.totalWatts.toFixed(1)}W · {distroPlan.totalAmps.toFixed(1)}A / {Number(distroPlan.inputLimitAmps.toFixed(2))}A</text>
            {!feed && (
              <g>
                <rect x={left + distroWidth - 70} y={DISTRO_Y + 58} width="56" height="17" rx="8" fill="#fee2e2" stroke={colors.danger} strokeWidth="1" />
                <text x={left + distroWidth - 42} y={DISTRO_Y + 70} fill={colors.danger} fontFamily="monospace" fontSize="8" fontWeight="700" textAnchor="middle">No PSU</text>
              </g>
            )}
            <rect x={left + 14} y={DISTRO_Y + 81} width="120" height="6" rx="3" fill="#e2e8f0" stroke="none" />
            <rect x={left + 14} y={DISTRO_Y + 81} width={loadWidth} height="6" rx="3" fill={danger ? colors.danger : accent} stroke="none" />
            {(!bar || negative) && terminalBadge(x - 18, DISTRO_Y, '-', colors.dcGround)}
            {!negative && terminalBadge(x + 18, DISTRO_Y, '+', colors.dcPositive)}
            <text x={left + 14} y={DISTRO_BOTTOM - 9} fill={colors.faint} fontFamily="monospace" fontSize="8">{bar ? `${negative ? '-' : '+'} UNFUSED` : 'FUSED OUT'}</text>
            {negative && bar && <text x={x} y={DISTRO_BOTTOM - 14} fill={colors.dcGround} fontFamily="monospace" fontSize="9" textAnchor="middle">{bar.terminals} terminals · {bar.terminalAmps} A/branch</text>}
            {pixelGrounds.get(distroPlan.distro.id)?.map(({ pin, label, port }, i, grounds) => (
              <g key={pin || `common-${i}`} data-controller-ground={pin || 'common'}>
                <title>{`${pin ? `Negative ${pin}` : 'Common GND'} to ${label} (ground only)`}</title>
                <text x={x + (i - (grounds.length - 1) / 2) * 150} y={DISTRO_BOTTOM - 25} fill={dcReturnColor} fontFamily="monospace" fontSize="8" textAnchor="middle">
                  {`${pin ? `-${pin}` : 'GND'} : ${label.length > 23 ? `${truncate(label, 13)} GND ${port}` : label}`}
                </text>
              </g>
            ))}
            {sortedRuns.map(({ runId }) => {
              const cluster = distroOutputClusters.get(`${distroPlan.distro.id}:${runId}`);
              if (!cluster) return null;
              const primary = distroPlan.outputAssignments.find((assignment) => assignment.runId === runId && assignment.kind === 'primary');
              const injections = distroPlan.outputAssignments.filter((assignment) => assignment.runId === runId && assignment.kind === 'injection').sort((a, b) => a.output - b.output);
              const injectionLabel = fusedOutputs(injections);
              return (
                <g key={`${distroPlan.distro.id}-${runId}-outputs`}>
                  {primary && !cluster.repeated && (
                    <g data-distro-output={`${distroPlan.distro.id}:${primary.output}`}>
                      <text x={(cluster.posX + cluster.negX) / 2} y={DISTRO_BOTTOM - 18} fill={accent} fontFamily="monospace" fontSize="7.5" fontWeight="700" textAnchor="middle">O{primary.output}</text>
                      {terminalBadge(cluster.posX, DISTRO_BOTTOM, '+', colors.dcPositive)}
                      {!bar && terminalBadge(cluster.negX, DISTRO_BOTTOM, '-', colors.dcGround)}
                    </g>
                  )}
                  {cluster.injX !== undefined && injections.length > 0 && (
                    <g data-distro-output={`${distroPlan.distro.id}:${injections[0].output}`}>
                      <text x={cluster.injX} y={DISTRO_BOTTOM - 18} fill={colors.injection} fontFamily="monospace" fontSize="7.5" fontWeight="700" textAnchor="middle">{injectionLabel}</text>
                      {terminalBadge(cluster.injX, DISTRO_BOTTOM, 'INJ', colors.injection, 24, 14)}
                    </g>
                  )}
                </g>
              );
            })}
          </g>
        );
      })}

      {/* Step-down converter stages */}
      {stepDownPlans.map((stage) => {
        const x = stepDownX.get(stage.stepDown.id) ?? centerX;
        const left = x - 148;
        const danger = plan.validationIssues.some((issue) => issue.stepDownId === stage.stepDown.id && issue.severity === 'error');
        const accent = danger ? colors.danger : '#087f8c';
        const headerFill = danger ? '#fef2f2' : '#e6fffa';
        return (
          <g key={stage.stepDown.id} data-step-down-card={stage.stepDown.id}>
            <rect x={left} y={DISTRO_Y} width="296" height={DISTRO_H} rx="9" fill={colors.panel} stroke="none" />
            <rect x={left + 1} y={DISTRO_Y + 1} width="294" height="26" rx="8" fill={headerFill} stroke="none" />
            <rect x={left + 1} y={DISTRO_Y + 15} width="294" height="12" fill={headerFill} stroke="none" />
            <rect x={left} y={DISTRO_Y} width="296" height={DISTRO_H} rx="9" fill="none" stroke={accent} strokeWidth="2" />
            <text x={left + 14} y={DISTRO_Y + 18} fill={colors.text} fontFamily="sans-serif" fontSize="11" fontWeight="700">Step Down · {truncate(project.diagramLabels?.[`stepDown:${stage.stepDown.id}`]?.trim() || stage.stepDown.label, 19)}</text>
            <text x={left + 14} y={DISTRO_Y + 36} fill={colors.faint} fontFamily="monospace" fontSize="8">DC IN</text>
            <text x={left + 14} y={DISTRO_Y + 54} fill={colors.muted} fontFamily="sans-serif" fontSize="10">{stage.sourceVoltage ?? stage.stepDown.inputVoltage ?? '24/48'} V IN → {stage.outputVoltage} V OUT</text>
            <text x={left + 14} y={DISTRO_Y + 72} fill={colors.muted} fontFamily="monospace" fontSize="9.5">{stage.outputWatts.toFixed(1)} / {stage.stepDown.ratedOutputWatts} W out · {stage.outputAmps.toFixed(2)} A</text>
            <text x={left + 14} y={DISTRO_Y + 88} fill={colors.muted} fontFamily="monospace" fontSize="9.5">estimated {stage.inputWatts.toFixed(1)} W in{stage.inputWire?.awg ? ` · ${formatWireGauge(stage.inputWire.awg)}` : ''}</text>
            {terminalBadge(x - 18, DISTRO_Y, '-', colors.dcGround)}
            {terminalBadge(x + 18, DISTRO_Y, '+', colors.dcPositive)}
            <text x={left + 14} y={DISTRO_BOTTOM - 9} fill={colors.faint} fontFamily="monospace" fontSize="8">{stage.outputVoltage} V OUT</text>
            {(!stage.automatic || stage.runIds.length > 0) && terminalBadge(x - 18, DISTRO_BOTTOM, '-', colors.dcGround)}
            {(!stage.automatic || stage.runIds.length > 0) && terminalBadge(x + 18, DISTRO_BOTTOM, '+', colors.dcPositive)}
          </g>
        );
      })}

      {/* Inline fuses and feed-wire specification pills */}
      {laidOutRuns.map((run) => {
        const pos = runPositions.get(run.id);
        const power = plan.powerPlan.runPowerPlans.find((candidate) => candidate.runId === run.id);
        if (!pos || !power?.circuit) return null;
        const posX = pos.x - 138;
        const spec = `${formatWireGauge(power.recommendedWire.awg)} · ${len(run.feedWireLengthMeters).toFixed(1)}${lengthUnit} · ${power.voltage}V`;
        if (distroFedRunIds.has(run.id)) {
          const distroPlan = distroPlans.find((candidate) => candidate.runIds.includes(run.id));
          const primary = distroPlan?.outputAssignments.find((assignment) => assignment.runId === run.id && assignment.kind === 'primary');
          const injections = distroPlan?.outputAssignments.filter((assignment) => assignment.runId === run.id && assignment.kind === 'injection').sort((a, b) => a.output - b.output) ?? [];
          const injectionLabel = fusedOutputs(injections);
          if (!primary) {
            return power.injection.pixelPositions.length > 0 && injectionLabel
              ? <g key={`${run.id}-distro-feed-spec`}>{centeredPill(pos.x + 80, fuseCenterY, injectionLabel, colors.injection, 7.5, 34)}</g>
              : null;
          }
          return (
            <g key={`${run.id}-distro-feed-spec`}>
              <rect x={pos.x - 88} y={fuseCenterY - 15} width="104" height="30" rx="6" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1" />
              <text x={pos.x - 36} y={fuseCenterY - 3} fill="#4f46e5" fontFamily="monospace" fontSize="8.5" fontWeight="700" textAnchor="middle">O{primary.output} {distroPlan?.distro.distroLibraryId === positiveBar ? 'unfused' : 'fused'}</text>
              <text x={pos.x - 36} y={fuseCenterY + 9} fill={colors.muted} fontFamily="monospace" fontSize="8" textAnchor="middle">{formatWireGauge(power.recommendedWire.awg)} · {len(run.feedWireLengthMeters).toFixed(1)}{lengthUnit}</text>
              {power.injection.pixelPositions.length > 0 && injectionLabel && centeredPill(pos.x + 80, fuseCenterY, injectionLabel, colors.injection, 7.5, 34)}
            </g>
          );
        }
        if (!directOutputRunIds.has(run.id)) return null;
        return (
          <g key={`${run.id}-fuse`}>
            <rect x={posX - 26} y={fuseCenterY - 16} width="52" height="32" rx="16" fill="#fef3c7" stroke={colors.warning} strokeWidth="2" />
            <text x={posX} y={fuseCenterY - 1} fill={colors.text} fontFamily="monospace" fontSize="10" fontWeight="700" textAnchor="middle">{power.fuse.recommendedAmps}A</text>
            <text x={posX} y={fuseCenterY + 10} fill={colors.muted} fontFamily="sans-serif" fontSize="7.5" fontWeight="700" textAnchor="middle">FUSE</text>
            <rect x={pos.x - 95} y={fuseCenterY - 12} width="118" height="24" rx="6" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1" />
            <text x={pos.x - 36} y={fuseCenterY + 3.5} fill={colors.muted} fontFamily="monospace" fontSize="9.5" textAnchor="middle">{spec}</text>
          </g>
        );
      })}

      {/* Strip-to-strip power pass-through pairs */}
      {powerHops.map((hop) => {
        const pos = runPositions.get(hop.runId);
        const prevPos = runPositions.get(hop.prevRunId);
        if (!pos || !prevPos) return null;
        const run = runById.get(hop.runId);
        const power = plan.powerPlan.runPowerPlans.find((candidate) => candidate.runId === hop.runId);
        const left = pos.x - RUN_W / 2;
        const prevRight = prevPos.x + RUN_W / 2;
        const positiveY = RUN_Y + 50;
        const negativeY = RUN_Y + 72;
        const label = power?.circuit ? `${formatWireGauge(power.recommendedWire.awg).replace(' ', '')}·${len(run?.feedWireLengthMeters ?? 0).toFixed(1)}${lengthUnit}·${power.fuse.recommendedAmps}A` : 'Check wiring';
        if (hop.adjacent) {
          return (
            <g key={`${hop.prevRunId}-${hop.runId}-power-chain`} data-power-chain-hop={`${hop.prevRunId}->${hop.runId}`}>
              <line x1={prevRight} y1={positiveY} x2={left} y2={positiveY} stroke={colors.dcPositive} strokeWidth="2.6" />
              {dcReturnOverride(`run:${hop.runId}`) === undefined && <line x1={prevRight} y1={negativeY} x2={left} y2={negativeY} stroke={colors.dcGround} strokeWidth="2.6" />}
              {centeredPill((prevRight + left) / 2, (positiveY + negativeY) / 2, label, colors.dcPositive, 7.5)}
            </g>
          );
        }
        const routeY = RUN_BOTTOM + 26 + (hop.laneIndex ?? 0) * 28;
        const exitX = prevRight + 24;
        const enterX = left - 24;
        return (
          <g key={`${hop.prevRunId}-${hop.runId}-power-chain`} data-power-chain-hop={`${hop.prevRunId}->${hop.runId}`} data-power-chain-routed="true">
            <path d={pathFrom([[prevRight, positiveY], [exitX, positiveY], [exitX, routeY], [enterX, routeY], [enterX, positiveY], [left, positiveY]])} fill="none" stroke={colors.dcPositive} strokeWidth="2.6" strokeLinejoin="round" />
            {dcReturnOverride(`run:${hop.runId}`) === undefined && <path d={pathFrom([[prevRight, negativeY], [exitX + 8, negativeY], [exitX + 8, routeY + 9], [enterX - 8, routeY + 9], [enterX - 8, negativeY], [left, negativeY]])} fill="none" stroke={colors.dcGround} strokeWidth="2.6" strokeLinejoin="round" />}
            {centeredPill((exitX + enterX) / 2, routeY + 4, `PWR OUT→IN·${label}`, colors.dcPositive, 7.5)}
          </g>
        );
      })}

      {/* Daisy-chain jumpers */}
      {chainHops.map((hop) => {
        const pos = runPositions.get(hop.runId);
        const prevPos = runPositions.get(hop.prevRunId);
        if (!pos || !prevPos) return null;
        const dataColor = colorForPort(hop.port);
        const left = pos.x - RUN_W / 2;
        const prevRight = prevPos.x + RUN_W / 2;
        if (hop.adjacent) {
          const startX = prevRight + 16;
          const arrowTipX = left - 14;
          return (
            <g key={`${hop.prevRunId}-${hop.runId}-chain`} data-chain-hop={`${hop.prevRunId}->${hop.runId}`}>
              <line x1={startX} y1={stripY} x2={arrowTipX - 8} y2={stripY} stroke={dataColor} strokeWidth="2.5" />
              {centeredPill((prevRight + left) / 2, stripY, 'DOUT→DIN', dataColor, 8, 54)}
            </g>
          );
        }
        const routeY = RUN_BOTTOM + 26 + (hop.laneIndex ?? 0) * 28;
        const startX = prevRight + 16;
        const exitX = prevRight + (powerHops.some(p => p.prevRunId === hop.prevRunId) ? 40 : 24);
        const enterX = left - (powerHops.some(p => p.runId === hop.runId) ? 40 : 24);
        const arrowTipX = left - 14;
        return (
          <g key={`${hop.prevRunId}-${hop.runId}-chain`} data-chain-hop={`${hop.prevRunId}->${hop.runId}`} data-chain-routed="true">
            <path d={pathFrom([[startX, stripY], [exitX, stripY], [exitX, routeY], [enterX, routeY], [enterX, stripY], [arrowTipX - 8, stripY]])} fill="none" stroke={dataColor} strokeWidth="2.5" strokeLinejoin="round" />
            {centeredPill((exitX + enterX) / 2, routeY, `P${hop.port} DOUT→DIN`, dataColor, 8)}
          </g>
        );
      })}

      {/* Controller data distribution channel */}
      {rawFeeds.map((feed) => {
        const laneY = dataLaneY(feed.lane);
        const x = dataExit(feed);
        const points: Array<[number, number]> = [[feed.startX, feed.startY ?? CTRL_Y]];
        if (feed.bypass) {
          const bendY = CTRL_Y - 14 - feed.bypass.lane * 10;
          points.push([feed.startX, bendY], [x, bendY]);
        }
        points.push([x, laneY], [feed.endX, laneY], [feed.endX, stripY], [feed.endX + 4, stripY]);
        return (
          <g key={feed.key} data-controller-feed={feed.runId}>
            <path d={pathFrom(points)} fill="none" stroke={feed.dataColor} strokeWidth="2.4" strokeLinejoin="round" />
            {centeredPill((x + feed.endX) / 2, laneY, feed.label, feed.dataColor, 8.5)}
          </g>
        );
      })}

      {controllerPowerRoutes.map(route => (
        <g key={`${route.controllerId}-power`} data-controller-power={route.controllerId}>{powerLead(route)}</g>
      ))}
      {receiverInputRoutes.map(route => (
        <g key={`${route.receiverId}-power`} data-receiver-power={route.receiverId}>{powerLead(route)}</g>
      ))}

      {/* Receiver physical power outputs feeding run primary power */}
      {receiverPowerRuns.map((entry, index) => {
        const board = controllers.flatMap((controller) => controller.receivers ?? []).find((candidate) => candidate.id === entry.run.powerReceiverId);
        const card = receiverCards.find((candidate) => candidate.receiverId === entry.run.powerReceiverId);
        if (!board || !card) return null;
        const output = entry.run.receiverPowerOutput ?? 1;
        const spec = receiverPowerSpec(card.receiverProductId);
        if (!spec || output < 1 || output > spec.outputs) return null;
        const pinX = powerPinXFor(card, output);
        const laneY = RUN_BOTTOM + chainChannelH + 30 + (numDataLanes + index) * 28;
        const posX = entry.x - 138;
        const negX = entry.x - 174;
        const inputEdgeX = entry.x - RUN_W / 2;
        const terminalY = RUN_Y + 72;
        return (
          <g key={`${entry.run.id}-receiver-power`} data-receiver-power-output={`${board.id}:${output}`}>
            <path d={pathFrom([[pinX + 5, REC_Y], [pinX + 5, laneY + 7], [posX, laneY + 7], [posX, fuseTop]])} fill="none" stroke={colors.dcPositive} strokeWidth="2.6" strokeLinejoin="round" />
            <path d={pathFrom([[pinX - 5, REC_Y], [pinX - 5, laneY], [negX, laneY], [negX, terminalY]]) + ` L ${round(inputEdgeX)} ${round(terminalY)}`} fill="none" stroke={colors.dcGround} strokeWidth="2.6" strokeLinejoin="round" />
            {centeredPill((pinX + posX) / 2, laneY + 3, `${card.label} P${output}`, colors.dcPositive, 7.5, 74)}
          </g>
        );
      })}

      {/* Controller physical fused outputs feeding run primary power */}
      {controllerPowerRuns.map((entry, index) => {
        const controller = controllers.find((candidate) => candidate.id === entry.run.powerControllerId);
        const product = controller ? libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId) : undefined;
        const spec = product?.pixelPower;
        if (!controller || !spec) return null;
        const output = entry.run.controllerPowerOutput ?? 1;
        if (output < 1 || output > spec.outputs) return null;
        const pinX = controllerPowerPinX(controller.id, output);
        const laneY = RUN_BOTTOM + chainChannelH + 30 + (numDataLanes + numReceiverPowerLanes + index) * 28;
        const posX = entry.x - 138;
        const negX = entry.x - 174;
        const inputEdgeX = entry.x - RUN_W / 2;
        const terminalY = RUN_Y + 72;
        return (
          <g key={`${entry.run.id}-controller-power`} data-controller-power-output={`${controller.id}:${output}`}>
            <path d={pathFrom([[pinX + 5, CTRL_Y], [pinX + 5, laneY + 7], [posX, laneY + 7], [posX, RUN_Y + 50], [inputEdgeX, RUN_Y + 50]])} fill="none" stroke={colors.dcPositive} strokeWidth="2.6" strokeLinejoin="round" />
            {dcReturnOverride(`run:${entry.run.id}`) === undefined && <path d={pathFrom([[pinX - 5, CTRL_Y], [pinX - 5, laneY], [negX, laneY], [negX, terminalY]]) + ` L ${round(inputEdgeX)} ${round(terminalY)}`} fill="none" stroke={colors.dcGround} strokeWidth="2.6" strokeLinejoin="round" />}
            {dcOverlay(`run:${entry.run.id}`, undefined, inputEdgeX, terminalY, `${entry.run.id}-controller-dc-ret`)}
            {centeredPill((pinX + posX) / 2, laneY + 3, `${controller.label} PWR ${output}`, colors.dcPositive, 7.5, 86)}
          </g>
        );
      })}

      {/* Common DC ground bonding */}
      {(() => {
        const topology = plan.commonGround.topology;
        if (topology === 'none' && !groundRoutes.length) return null;
        const groundColor = '#334155';
        const gndBadge = (x: number, y: number) => terminalBadge(x, y, 'GND', groundColor, 26, 14);
        const psuParticipants = plan.commonGround.participatingPsuIds
          .map((id) => ({ id, x: groupX.get(id) }))
          .filter((entry): entry is { id: string; x: number } => entry.x !== undefined)
          .sort((a, b) => a.x - b.x);
        const distroParticipants = plan.commonGround.participatingDistroIds
          .map((id) => ({ id, x: distroX.get(id), width: distroWidthById.get(id) ?? 296 }))
          .filter((entry): entry is { id: string; x: number; width: number } => entry.x !== undefined)
          .sort((a, b) => a.x - b.x);
        const psuBondLaneY = PSU_BOTTOM_Y + psuOutputChannelH + psuGroundStripH;
        const distroBondLaneY = DISTRO_BOTTOM + distroOutputChannelH + distroGroundStripH;
        let psuLane = 0;
        let distroLane = 0;
        const renderBonds = (manual: boolean) => {
          const routes = groundRoutes.filter(route => route.automatic === !manual);
          if (!routes.length) return null;
          return (
            <g data-common-ground={manual ? 'manual' : topology}>
              {routes.map(({ terminals, a, b }) => {
                const pin = (card: typeof a) => ({
                  x: card.stepDown ? card.x - 18 : card.x - card.width / 2 + 18,
                  y: card.tier === 'psu' ? PSU_BOTTOM_Y : DISTRO_Y,
                });
                const start = pin(a);
                const end = pin(b);
                if (a.tier === 'distro' && b.tier === 'distro') {
                  // On the same distro tier, bond terminals on the output edge.
                  start.y = DISTRO_BOTTOM;
                  end.y = DISTRO_BOTTOM;
                }
                // A converter has isolated input/output domains; manual bonds always use its
                // 12V output edge even when the other endpoint is upstream at the PSU tier.
                if (a.stepDown) start.y = DISTRO_BOTTOM;
                if (b.stepDown) end.y = DISTRO_BOTTOM;
                const downstreamBond = a.stepDown || b.stepDown || (a.tier === 'distro' && b.tier === 'distro');
                const laneY = downstreamBond
                  ? distroBondLaneY + 14 + 16 * distroLane++
                  : psuBondLaneY + 14 + 16 * psuLane++;
                return (
                  <g key={JSON.stringify(terminals)} data-dc-ground-from={terminals[0]} data-dc-ground-to={terminals[1]}>
                    <path d={orthogonalDrop(start.x, start.y, end.x, end.y, laneY)} fill="none" stroke={commonGroundColor} strokeWidth="2.4" strokeDasharray={manual ? undefined : '6 3'} strokeLinejoin="round" />
                    {gndBadge(start.x, start.y)}
                    {gndBadge(end.x, end.y)}
                    <title>{`${manual ? 'Manual DC negative bond' : 'Automatic DC negative bridge'}: ${dcSourceLabel(terminals[0])} to ${dcSourceLabel(terminals[1])}`}</title>
                  </g>
                );
              })}
            </g>
          );
        };
        const renderBusbar = (participants: Array<{ id: string; x: number; width: number }>, tierY: number, tierH: number, key: string, outputChannelH = 0) => {
          if (participants.length < 2) return null;
          const y = tierY + tierH / 2;
          if (participants.length === 2) {
            const [first, second] = participants;
            const startX = first.x + first.width / 2;
            const endX = second.x - second.width / 2;
            const busX = (startX + endX) / 2;
            return (
              <g key={key} data-common-ground={topology}>
                <line x1={startX + 14} y1={y} x2={busX - 84} y2={y} stroke={commonGroundColor} strokeWidth="2.4" strokeDasharray="6 3" />
                <line x1={busX + 84} y1={y} x2={endX - 14} y2={y} stroke={commonGroundColor} strokeWidth="2.4" strokeDasharray="6 3" />
                {gndBadge(startX, y)}
                {gndBadge(endX, y)}
                <g data-ground-busbar="true">
                  <rect x={busX - 84} y={y - 22} width="168" height="44" rx="8" fill="#f1f5f9" stroke="#1e293b" strokeWidth="2" />
                  <text x={busX} y={y - 5} fill="#1e293b" fontFamily="sans-serif" fontSize="9" fontWeight="800" textAnchor="middle">GND BUS BAR</text>
                  <circle cx={busX - 48} cy={y + 10} r="5" fill="#ffffff" stroke={groundColor} strokeWidth="2" />
                  <circle cx={busX + 48} cy={y + 10} r="5" fill="#ffffff" stroke={groundColor} strokeWidth="2" />
                  <text x={busX - 48} y={y + 13} fill={groundColor} fontFamily="monospace" fontSize="8" fontWeight="700" textAnchor="middle">-</text>
                  <text x={busX + 48} y={y + 13} fill={groundColor} fontFamily="monospace" fontSize="8" fontWeight="700" textAnchor="middle">-</text>
                </g>
              </g>
            );
          }
          const busW = Math.max(220, participants.length * 54 + 76);
          const busY = tierY + tierH + outputChannelH + 8;
          const busX = centerX;
          return (
            <g key={key} data-common-ground={topology}>
              {participants.map((participant, index) => {
                const terminalX = busX - busW / 2 + 42 + index * 54;
                return (
                  <g key={`${key}-${participant.id}-spoke`}>
                    <path d={pathFrom([[participant.x, tierY + tierH], [participant.x, busY + 8 + index * 3], [terminalX, busY + 8 + index * 3], [terminalX, busY]])} fill="none" stroke={commonGroundColor} strokeWidth="2.4" strokeDasharray="6 3" strokeLinejoin="round" />
                    {gndBadge(participant.x, tierY + tierH)}
                  </g>
                );
              })}
              <g data-ground-busbar="true">
                <rect x={busX - busW / 2} y={busY} width={busW} height="46" rx="8" fill="#f1f5f9" stroke="#1e293b" strokeWidth="2" />
                <text x={busX} y={busY + 16} fill="#1e293b" fontFamily="sans-serif" fontSize="9" fontWeight="800" textAnchor="middle">COMMON DC GND BUS BAR</text>
                {participants.map((participant, index) => {
                  const terminalX = busX - busW / 2 + 42 + index * 54;
                  return <circle key={`${participant.id}-screw`} cx={terminalX} cy={busY + 31} r="6" fill="#ffffff" stroke={groundColor} strokeWidth="2" />;
                })}
              </g>
            </g>
          );
        };
        return (
          <g>
            {renderBonds(false)}{renderBonds(true)}
            {topology === 'busbar_psu' && renderBusbar(psuParticipants.map((entry) => ({ ...entry, width: PSU_W })), PSU_Y, PSU_H, 'psu-ground-busbar', psuOutputChannelH)}
            {topology === 'busbar_distro' && renderBusbar(distroParticipants, DISTRO_Y, DISTRO_H, 'distro-ground-busbar', distroOutputChannelH)}
          </g>
        );
      })()}

      {/* LED runs */}
      {laidOutRuns.map((run) => {
        const pos = runPositions.get(run.id);
        const power = plan.powerPlan.runPowerPlans.find((candidate) => candidate.runId === run.id);
        const load = plan.runLoads.find((candidate) => candidate.runId === run.id);
        const baseLed = libraries.leds.find((candidate) => candidate.id === run.ledProductId);
        const led = baseLed ? resolveEffectiveLedProduct(run, baseLed) : undefined;
        const patch = patchByRunId.get(run.id);
        if (!pos || !power || !load || !led) return null;
        const chain = chainByRunId.get(run.id);
        const dataColor = patch?.port !== undefined ? colorForPort(patch.port) : '#94a3b8';
        const hasPhysicalDataIn = pixelInputs.has(run.id);
        const hasPhysicalDataOut = pixelOutputs.has(run.id);
        const terminalDataColor = patch ? dataColor : hasPhysicalDataIn || hasPhysicalDataOut ? colorForPort(1) : '#94a3b8';
        const left = pos.x - RUN_W / 2;
        const right = pos.x + RUN_W / 2;
        const injectionPositions = power.injection.pixelPositions;
        const checkWiring = power.circuitWarning || power.noFeed;
        const inputWarning = runFeedWarning(power, power.circuit?.input, project.assumptions.feedDropBudgetRatio);
        const dropColor = checkWiring ? colors.muted : power.voltageDrop.exceedsLimit ? colors.danger : colors.ok;
        return (
          <g key={`${run.id}-run`}>
            <g onClick={() => onRunClick?.(run.id)} cursor={onRunClick ? 'pointer' : undefined}>
              <rect x={left} y={RUN_Y} width={RUN_W} height={runHeight(injectionPositions.length)} rx="10" fill={colors.panel} stroke={patch ? colors.panelStroke : colors.danger} strokeWidth="2" />
              <text x={left + 20} y={RUN_Y + 28} fill={colors.text} fontFamily="sans-serif" fontSize="12" fontWeight="700">{truncate(run.name, chain && chain.chainLength > 1 ? 21 : 30)}</text>
              {chain && chain.chainLength > 1 && (
                <g data-chain-badge={run.id}>
                  <rect x={left + RUN_W - 73} y={RUN_Y + 8} width="59" height="17" rx="8" fill="#ffffff" stroke={dataColor} strokeWidth="1.2" />
                  <text x={left + RUN_W - 43.5} y={RUN_Y + 20} fill={dataColor} fontFamily="monospace" fontSize="8" fontWeight="700" textAnchor="middle">{chain.branched ? `P${chain.port} split` : `P${chain.port} #${chain.chainIndex + 1}/${chain.chainLength}`}</text>
                </g>
              )}
              <text x={left + 20} y={RUN_Y + 48} fill={colors.muted} fontFamily="sans-serif" fontSize="10">{truncate(`${led.chip} · ${led.voltage}V · ${load.pixels}px · ${len(load.lengthMeters).toFixed(1)}${lengthUnit}`, 38)}</text>
              {inputWarning && <title>{inputWarning}</title>}
              <text x={left + 20} y={RUN_Y + 68} fill={inputWarning ? colors.danger : colors.muted} fontFamily="monospace" fontSize={power.circuit ? 8 : 10}>{power.watts.toFixed(1)}W · {power.amps.toFixed(2)}A{power.circuit ? ` · ${Math.abs(power.circuit.input.amps).toFixed(2)}A ${power.circuit.input.amps < 0 ? 'rev' : 'in'}` : ''}</text>
              <rect x={left + RUN_W - 82} y={RUN_Y + 54} width="66" height="18" rx="8" fill={checkWiring ? colors.panel : power.voltageDrop.exceedsLimit ? '#fee2e2' : '#dcfce7'} stroke={dropColor} strokeWidth="1" />
              <text x={left + RUN_W - 49} y={RUN_Y + 67} fill={dropColor} fontFamily="monospace" fontSize="9.5" fontWeight="700" textAnchor="middle">{checkWiring ? 'Check' : `ΔV ${power.voltageDrop.dropPercent.toFixed(1)}%`}</text>
              <line x1={left + 26} y1={stripY} x2={right - 26} y2={stripY} stroke={colors.dataB} strokeWidth="7" strokeLinecap="round" />
              <circle cx={left + 26} cy={stripY} r="4" fill="#ffffff" stroke={dataColor} strokeWidth="1.5" />
              <circle cx={right - 26} cy={stripY} r="4" fill="#ffffff" stroke={dataColor} strokeWidth="1.5" />
              <text x={left + 32} y={stripY - 10} fill={dataColor} fontFamily="monospace" fontSize="7">IN</text>
              <text x={right - 50} y={stripY - 10} fill={dataColor} fontFamily="monospace" fontSize="7">OUT</text>
              {injectionPositions.map((pixel, index) => {
                const positionMeters = power.injection.positionsMeters[index];
                const ratio = positionMeters !== undefined && load.lengthMeters > 0 ? positionMeters / load.lengthMeters : load.pixels > 0 ? pixel / load.pixels : 0;
                const x = left + 26 + Math.max(0, Math.min(1, ratio)) * (RUN_W - 52);
                return <circle key={`${pixel}-${index}`} cx={x} cy={stripY} r="5" fill={colors.injection} stroke="#ffffff" strokeWidth="1.5" />;
              })}
              {topInjections.has(run.id) && hasInjectionCable(run.id) && terminalBadge(injectionX(run.id, pos.x), RUN_Y, 'INJ', colors.injection, 26, 14)}
              {!topInjections.has(run.id) && injectionPositions.length > 1 && hasInjectionCable(run.id) && <path
                d={pathFrom([[injectionTrunkX(pos.x), injectionTapY(0)], [injectionTrunkX(pos.x), injectionTapY(injectionPositions.length - 1)]])}
                stroke={colors.injection} strokeWidth="1.8" strokeDasharray="4 3" fill="none" />}
              {power.injection.pointKeys.map((key, index) => {
                const y = injectionTapY(index);
                const cabled = hasInjectionCable(run.id);
                const tap = power.circuit?.injections[key];
                const warning = cabled ? runFeedWarning(power, tap, project.assumptions.feedDropBudgetRatio) : undefined;
                const distance = Number(len(power.injection.positionsMeters[index]).toFixed(2));
                return <g key={`tap-${key}`} data-injection-terminal={`${run.id}:${key}`}>
                  {warning && <title>{warning}</title>}
                  {cabled && !topInjections.has(run.id) && <line x1={injectionTrunkX(pos.x)} x2={right} y1={y} y2={y} stroke={colors.injection} strokeWidth="1.8" strokeDasharray="4 3" />}
                  <circle cx={right} cy={y} r="4" fill={cabled ? colors.injection : colors.panel} stroke={colors.injection} strokeWidth="1.4" />
                  <text x={right - 12} y={y + 3} fill={warning ? colors.danger : colors.injection} fontFamily="monospace" fontSize={cabled && tap ? 7.5 : 9} textAnchor="end">Injection at {distance} {lengthUnit}{cabled ? ' from start' : ' (no cable)'}{cabled && tap ? ` · ${tap.amps.toFixed(2)}A · ${formatWireGauge(tap.wire.awg).replace(' ', '')}` : ''}</text>
                </g>;
              })}
              <text x={left + 16} y={RUN_Y + 14} fill={colors.faint} fontFamily="monospace" fontSize="8">DC IN</text>
              {run.powerInputAtInjection && run.feedPosition === 'end' && <text data-primary-end-injection={run.id} x={left + 68} y={RUN_Y + 14} fill={colors.injection} fontFamily="monospace" fontSize="8" fontWeight="700">END INJECTION</text>}
              <text x={right - 16} y={RUN_Y + 14} fill={colors.faint} fontFamily="monospace" fontSize="8" textAnchor="end">DC OUT</text>
              {terminalBadge(left, RUN_Y + 50, '+', colors.dcPositive)}
              {terminalBadge(left, RUN_Y + 72, '-', colors.dcGround)}
              {terminalBadge(right, RUN_Y + 50, '+', colors.dcPositive)}
              {terminalBadge(right, RUN_Y + 72, '-', colors.dcGround)}
              {terminalBadge(left, stripY, 'DIN', hasPhysicalDataIn ? terminalDataColor : '#94a3b8', 28, 14)}
              {terminalBadge(right, stripY, 'DOUT', hasPhysicalDataOut ? terminalDataColor : '#e2e8f0', 32, 14, hasPhysicalDataOut ? terminalDataColor : '#cbd5e1', hasPhysicalDataOut ? '#ffffff' : colors.muted)}
            </g>
          </g>
        );
      })}

      {/* Explicit pixel-port signal grounds: reference-only dashed stubs at run GND. */}
      {laidOutRuns.map((run) => {
        const binding = resolvePixelSignalGround(run, plan.powerPlan);
        const pos = runPositions.get(run.id);
        if (!binding || !pos) return null;
        const x = pos.x - RUN_W / 2;
        const y = RUN_Y + 72;
        const source = truncate(dcSourceLabel(pixelSignalSource(binding)), 14);
        return (
          <g key={`${run.id}-pixel-signal-ground`} data-pixel-signal-ground={run.id}>
            <path d={pathFrom([[x, y], [x, y + 18], [x - 30, y + 18]])} fill="none" stroke={dcReturnColor} strokeWidth="1.8" strokeDasharray="4 3" strokeLinejoin="round" />
            {centeredPill(x - 34, y + 18, `SIG GND ← ${source} GND ${binding.port}`, dcReturnColor, 7, 116)}
            <title>{`Pixel signal ground — reference only from ${source} GND ${binding.port}; does not replace a power return.`}</title>
          </g>
        );
      })}

      {/* Visible direction arrowheads layered above the run cards without covering terminal text */}
      {chainHops.map((hop) => {
        const pos = runPositions.get(hop.runId);
        if (!pos) return null;
        const dataColor = colorForPort(hop.port);
        const arrowTipX = pos.x - RUN_W / 2 - 14;
        return <polygon key={`${hop.prevRunId}-${hop.runId}-visible-chain-arrow`} points={`${arrowTipX},${stripY} ${arrowTipX - 10},${stripY - 5} ${arrowTipX - 10},${stripY + 5}`} fill={dataColor} />;
      })}
      {rawFeeds.map((feed) => {
        const arrowTipX = feed.endX + 4;
        return <polygon key={`${feed.key}-visible-feed-arrow`} points={`${arrowTipX},${stripY} ${arrowTipX - 10},${stripY - 5} ${arrowTipX - 10},${stripY + 5}`} fill={feed.dataColor} />;
      })}

      {/* Long-range receiver boards and physical RJ45 sender links */}
      {hasReceivers && receiverCards.map((card) => {
        const cx = receiverX.get(card.receiverId) ?? centerX;
        const left = cx - REC_W / 2;
        const pins = receiverPinX.get(card.receiverId) ?? new Map<number, number>();
        const senderCx = controllerX.get(card.controllerId) ?? centerX;
        const controller = controllers.find((candidate) => candidate.id === card.controllerId);
        const product = controller ? libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId) : undefined;
        const activeSenderPorts = product && controller ? senderPortNumbers(product, controller) : [];
        const maxSenders = activeSenderPorts.length || (product?.longRange ? chainPortCount(product) : 1);
        const senderIndex = card.senderPort !== undefined && activeSenderPorts.length ? Math.max(0, activeSenderPorts.indexOf(card.senderPort)) : card.senderPort !== undefined ? card.senderPort - 1 : 0;
        const senderSpan = (controllerWidths.get(card.controllerId) ?? MIN_CTRL_W) - 76;
        const senderPinX = maxSenders <= 1 ? senderCx : senderCx - senderSpan / 2 + (senderSpan * senderIndex) / (maxSenders - 1);
        const chainedSender = Boolean(product && isChainSender(product));
        const f16Layout = product ? falconF16v4Layout(product, controller) : undefined;
        const f16Jack = f16Layout && card.senderPort !== undefined
          ? falconF16v4ChainPorts(f16Layout).find((jack) => jack.port === card.senderPort)
          : undefined;
        const chainSiblings = chainedSender && controller && card.senderPort !== undefined
          ? (controller.receivers ?? []).filter((candidate) => candidate.senderPort === card.senderPort)
          : [];
        const chainIndex = chainSiblings.findIndex((candidate) => candidate.id === card.receiverId);
        const upstreamCard = chainIndex > 0 ? receiverCards.find((candidate) => candidate.receiverId === chainSiblings[chainIndex - 1].id) : undefined;
        const upstreamX = upstreamCard ? receiverX.get(upstreamCard.receiverId) : undefined;
        const fromUpstream = upstreamX !== undefined;
        const linkY = CTRL_Y - 23 - bypassCount * 10 - Math.max(0, receiverLinks.indexOf(card)) * 20;
        return (
          <g key={`${card.receiverId}-receiver`} data-receiver-card={card.receiverId}>
            {pins.size > 0 && (
              <g data-rj45-link={`${card.controllerId}:${card.senderPort}`}>
                {fromUpstream ? (
                  <>
                    <path d={pathFrom([[upstreamX + 46, REC_Y + REC_H], [upstreamX + 46, linkY], [cx, linkY], [cx, REC_Y + REC_H]])} fill="none" stroke="#4385dc" strokeWidth="2.4" strokeLinejoin="round" />
                    {centeredPill((upstreamX + cx) / 2, linkY, `chain`, '#4385dc', 7.5)}
                  </>
                ) : (
                  <>
                    <path d={pathFrom([[senderPinX, CTRL_Y], [senderPinX, linkY], [cx, linkY], [cx, REC_Y + REC_H]])} fill="none" stroke="#4385dc" strokeWidth="2.4" strokeLinejoin="round" />
                    {centeredPill((senderPinX + cx) / 2, linkY, f16Jack ? `${f16Jack.shortLabel} · Cat` : chainedSender ? `Chain ${card.senderPort} · Cat` : `RJ45 ${card.senderPort} · Cat`, '#4385dc', 7.5)}
                  </>
                )}
              </g>
            )}
            <rect x={left} y={REC_Y} width={REC_W} height={REC_H} rx="9" fill={colors.panel} stroke="none" />
            <rect x={left + 1} y={REC_Y + 1} width={REC_W - 2} height="24" rx="8" fill="#eff6ff" stroke="none" />
            <rect x={left + 1} y={REC_Y + 13} width={REC_W - 2} height="12" fill="#eff6ff" stroke="none" />
            <rect x={left} y={REC_Y} width={REC_W} height={REC_H} rx="9" fill="none" stroke={card.disconnected ? colors.faint : '#4385dc'} strokeWidth="2" strokeDasharray={card.disconnected ? '5 3' : undefined} />
            <text x={left + 12} y={REC_Y + 17} fill={colors.text} fontFamily="sans-serif" fontSize="11" fontWeight="700">{truncate(card.label, 20)}</text>
            {card.disconnected && (
              <g>
                <rect x={left + REC_W - 82} y={REC_Y + 4} width="70" height="16" rx="8" fill="#f1f5f9" stroke={colors.faint} strokeWidth="1" />
                <text x={left + REC_W - 47} y={REC_Y + 15.5} fill={colors.muted} fontFamily="monospace" fontSize="7.5" fontWeight="700" textAnchor="middle">no RJ45</text>
              </g>
            )}
            <text x={left + 12} y={REC_Y + 40} fill={colors.muted} fontFamily="sans-serif" fontSize="9.5">{truncate(card.productName, 30)}</text>
            <text x={left + 12} y={REC_Y + 58} fill={colors.muted} fontFamily="monospace" fontSize="9">{card.disconnected ? 'no RJ45 link' : receiverDataLabel(card.outputs)}</text>
            {Array.from({ length: card.groundPorts }, (_, index) => (
              <g key={`gnd-${index}`} data-receiver-ground={`${card.receiverId}:${index + 1}`}>
                {terminalBadge(left + (index + 0.5) * REC_W / card.groundPorts, REC_Y + 91, `GND ${index + 1}`, colors.dcGround, 36, 13)}
              </g>
            ))}
            {[...pins.entries()].map(([output, pinX]) => (
              <g key={`${card.receiverId}-pin-${output}`}>
                {terminalBadge(pinX, REC_Y, `D${output}`, '#4385dc', 20, 13)}
              </g>
            ))}
            {(() => {
              const spec = receiverPowerSpec(card.receiverProductId);
              if (!spec) return null;
              const board = controllers.flatMap((controller) => controller.receivers ?? []).find((candidate) => candidate.id === card.receiverId);
              const stage = stageByReceiver.get(card.receiverId);
              const inputLabel = stage ? `PWR IN: ${stage.outputVoltage}V step down` : board?.powerPsuInstanceId
                ? `PWR IN: ${truncate(project.psus.find((psu) => psu.id === board.powerPsuInstanceId)?.label ?? 'PSU', 14)}`
                : board?.powerDistroInstanceId
                  ? `PWR IN: ${truncate(project.distros.find((distro) => distro.id === board.powerDistroInstanceId)?.label ?? 'distro', 14)}`
                  : 'PWR IN: none';
              return (
                <g>
                  <text x={left + 12} y={REC_Y + 74} fill={stage || board?.powerPsuInstanceId || board?.powerDistroInstanceId ? colors.muted : '#b45309'} fontFamily="monospace" fontSize="8.5">{inputLabel} · ≤{spec.outputs === 1 ? `${spec.maxAmps}A total` : `${spec.maxAmpsPerOutput}A/out`}</text>
                  {Array.from({ length: spec.outputs }, (_, index) => index + 1).map((output) => (
                    <g key={`${card.receiverId}-ppin-${output}`}>
                      {terminalBadge(powerPinXFor(card, output), REC_Y, `P${output}`, colors.dcPositive, 20, 13)}
                    </g>
                  ))}
                </g>
              );
            })()}
          </g>
        );
      })}

      {/* Controllers */}
      {controllers.map((controller) => {
        const ctrlX = controllerX.get(controller.id) ?? centerX;
        const CTRL_W = controllerWidths.get(controller.id) ?? MIN_CTRL_W;
        const left = ctrlX - CTRL_W / 2;
        const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
        const controllerFeeds = (feedsByController.get(controller.id) ?? []).slice().sort((a, b) => a.startX - b.startX);
        const portsUsed = new Set(plan.dataPlan.portUsage.filter((usage) => usage.controllerId === controller.id && usage.runIds.length > 0).map((usage) => usage.port)).size;
        const f16 = product ? falconF16v4Layout(product, controller) : undefined;
        const title = controller.label || product?.name || 'Controller';
        const showModel = Boolean(product?.name && controller.label && product.name !== controller.label);
        return (
          <g key={controller.id}>
            <rect x={left} y={CTRL_Y} width={CTRL_W} height={CTRL_H} rx="9" fill={colors.panel} stroke="none" />
            <rect x={left + 1} y={CTRL_Y + 1} width={CTRL_W - 2} height="26" rx="8" fill="#ecfdf5" stroke="none" />
            <rect x={left + 1} y={CTRL_Y + 15} width={CTRL_W - 2} height="12" fill="#ecfdf5" stroke="none" />
            <rect x={left} y={CTRL_Y} width={CTRL_W} height={CTRL_H} rx="9" fill="none" stroke={colors.dataA} strokeWidth="2" />
            <text x={left + 14} y={CTRL_Y + 18} fill={colors.text} fontFamily="sans-serif" fontSize="11" fontWeight="700">{truncate(title, 25)}</text>
            <rect x={left + CTRL_W - 68} y={CTRL_Y + 5} width="54" height="16" rx="8" fill="#ffffff" stroke={colors.dataA} strokeWidth="1" />
            <text x={left + CTRL_W - 41} y={CTRL_Y + 16.5} fill={colors.dataA} fontFamily="sans-serif" fontSize="8.5" fontWeight="700" textAnchor="middle">{truncate(controller.protocol, 9)}</text>
            {showModel ? (
              <>
                <text x={left + 14} y={CTRL_Y + 50} fill={colors.muted} fontFamily="sans-serif" fontSize="10">{truncate(product?.name ?? '', 34)}</text>
                <text x={left + 14} y={CTRL_Y + 67} fill={colors.muted} fontFamily="monospace" fontSize="9.5">{f16 ? `${f16.pixelPorts} firmware ports · ≤${controllerMaxPixelsPerPort(product, controller)}px/port` : `${portsUsed} / ${controllerPortCount(product, controller) || '?'} ports used`}</text>
              </>
            ) : (
              <text x={left + 14} y={CTRL_Y + 50} fill={colors.muted} fontFamily="monospace" fontSize="9.5">{portsUsed > 0 ? `${portsUsed} / ${controllerPortCount(product, controller) || '?'} ports used` : 'No strips assigned'}</text>
            )}
            {!forSharing && <text x={left + 14} y={CTRL_Y + 86} fill={colors.muted} fontFamily="monospace" fontSize="9.5">IP: {controller.ipAddress || 'not set'}</text>}
            <text x={left + 14} y={CTRL_Y + 36} fill={colors.faint} fontFamily="monospace" fontSize="8">{product?.longRange ? (isChainSender(product) && (product.longRange.localOutputs ?? 0) > 0 ? 'DATA OUT' : 'RJ45 OUT') : 'DATA OUT'}</text>
            {controllerFeeds.filter((feed, i) => !feed.receiverId && controllerFeeds[i - 1]?.port !== feed.port).map((feed) => (
              <g key={`${feed.key}-port`}>
                {terminalBadge(feed.startX, CTRL_Y, `P${feed.port}`, feed.dataColor, 26, 15)}
              </g>
            ))}
            {[...new Set(controllerPowerRuns.filter((entry) => entry.run.powerControllerId === controller.id).map((entry) => entry.run.controllerPowerOutput ?? 1))]
              .filter((output) => output >= 1 && output <= (product?.pixelPower?.outputs ?? 0))
              .map((output) => (
                <g key={`${controller.id}-pwr-${output}`}>
                  {terminalBadge(controllerPowerPinX(controller.id, output), CTRL_Y, `PWR${output}`, colors.dcPositive, 30, 15)}
                </g>
              ))}
          </g>
        );
      })}

      {/* DC negative return overrides annotated at the target terminals */}
      <g>
        {psuOutputRoutes.map((route) => {
          if (route.targetKind === 'distro' && boardReturns.has(route.targetId)) return null;
          const target = `${route.targetKind}:${route.targetId}`;
          const x = route.targetKind === 'run' ? route.targetX - RUN_W / 2 : route.negX;
          const y = route.targetKind === 'run' ? RUN_Y + 72 : DISTRO_Y;
          return dcOverlay(target, undefined, x, y, `psu-${route.targetKind}-${route.targetId}-dc-ret`);
        })}
        {distroOutputRoutes.filter((route) => route.hasPrimary).map((route) =>
          dcOverlay(`run:${route.runId}`, undefined, route.runX - RUN_W / 2, RUN_Y + 72, `${route.distroId}-${route.runId}-dc-ret`))}
        {powerHops.map((hop) => {
          const pos = runPositions.get(hop.runId);
          if (!pos) return null;
          return dcOverlay(`run:${hop.runId}`, undefined, pos.x - RUN_W / 2, RUN_Y + 72, `${hop.prevRunId}-${hop.runId}-dc-ret`);
        })}
        {controllerPowerRoutes.map((route) =>
          dcOverlay(`controller:${route.controllerId}`, undefined, route.ctrlX + (route.sourceX + route.ctrlX < 2 * centerX ? -24 : 24), CTRL_Y + CTRL_H, `${route.controllerId}-dc-ret`))}
        {receiverInputRoutes.map((route) =>
          dcOverlay(`receiver:${route.receiverId}`, undefined, route.recX + (route.sourceX + route.recX < 2 * centerX ? -24 : 24), REC_Y + REC_H, `receiver-${route.receiverId}-dc-ret`))}
        {laidOutRuns.map((run) => {
          const pos = runPositions.get(run.id);
          const power = plan.powerPlan.runPowerPlans.find((candidate) => candidate.runId === run.id);
          if (!pos || !power || !hasInjectionCable(run.id) || stepDownInjectionRuns.has(run.id)) return null;
          return power.injection.pointKeys.map((key, index) =>
            dcOverlay(`run:${run.id}`, key, pos.x + RUN_W / 2, injectionTapY(index), `${run.id}-inj-${key}-dc-ret`));
        })}
      </g>

      {/* Independent controller signal grounds (reference only, no load current) */}
      {project.controllers.map((controller) => {
        if (controller.signalGround === undefined) return null;
        const cx = controllerX.get(controller.id) ?? centerX;
        const bonded = typeof controller.signalGround === 'string' && dcReturnNodeKnown(controller.signalGround) ? controller.signalGround : undefined;
        const missing = typeof controller.signalGround === 'string' && !bonded;
        const y = CTRL_Y + CTRL_H;
        return (
          <g key={`${controller.id}-signal-ground`} data-signal-ground={controller.id}>
            <path d={pathFrom([[cx, y], [cx, y + 16], [cx + 30, y + 16]])} fill="none" stroke={dcReturnColor} strokeWidth="1.8" strokeDasharray="4 3" strokeLinejoin="round" />
            {centeredPill(cx + 34, y + 16, bonded ? `SIG GND → ${dcSourceLabel(bonded)}` : 'SIG GND', dcReturnColor, 7, 88)}
            {missing && dcOpenMark(cx + 30, y + 28, `${controller.id}-signal-ground-open`)}
            <title>Independent controller signal ground — reference only, does not carry load current. Verify a common DC reference.</title>
          </g>
        );
      })}

      {project.groundLinks?.map((link, index) => (
        <text key={index} data-ground-jumper={index} x={centerX} y={groundRowsY + index * 20 + 11}
          textAnchor="middle" fill={dcReturnColor} fontFamily="monospace" fontSize="10">
          {`Ground jumper: ${dcSourceLabel(link.source)} ${groundLabel(link.sourceHandle)} - ${dcSourceLabel(link.target)} ${groundLabel(link.targetHandle)}`}
        </text>
      ))}
      {/* Footer legend and disclaimer */}
      <g>
        {(() => {
          const legendWidth = Math.min(820, contentWidth);
          const legendLeft = centerX - legendWidth / 2;
          const colWidth = legendWidth / 4;
          return (
            <g>
              <rect x={legendLeft} y={FOOTER_Y} width={legendWidth} height="56" rx="8" fill={colors.panel} stroke={colors.panelStroke} strokeWidth="1.5" />
              <text x={legendLeft + 14} y={FOOTER_Y + 17} fill={colors.text} fontFamily="sans-serif" fontSize="10" fontWeight="700">LEGEND</text>
              {plan.dataPlan.splitOutputs.length > 0 && (
                <text x={legendLeft + 90} y={FOOTER_Y + 17} fill="#b45309" fontFamily="sans-serif" fontSize="10.5" fontWeight="700">Warning: {SPLIT_DATA_WARNING}</text>
              )}
              <g fontFamily="monospace" fontSize="8.5">
                <text x={legendLeft + 12} y={FOOTER_Y + 36} fill={colors.mainsL} fontWeight="700">L</text>
                <text x={legendLeft + 28} y={FOOTER_Y + 36} fill={colors.mainsN} fontWeight="700">N</text>
                <text x={legendLeft + 44} y={FOOTER_Y + 36} fill={colors.mainsG} fontWeight="700">G</text>
                <text x={legendLeft + 62} y={FOOTER_Y + 36} fill={colors.muted}>Mains AC</text>
                <text x={legendLeft + colWidth + 12} y={FOOTER_Y + 36} fill={colors.dcPositive} fontWeight="700">+V fused</text>
                <text x={legendLeft + colWidth + 68} y={FOOTER_Y + 36} fill={colors.dcGround} fontWeight="700">-V GND</text>
                <text x={legendLeft + colWidth + 122} y={FOOTER_Y + 36} fill={colors.muted}>DC power</text>
                <line x1={legendLeft + colWidth * 2 + 12} y1={FOOTER_Y + 33} x2={legendLeft + colWidth * 2 + 27} y2={FOOTER_Y + 33} stroke={colors.dataA} strokeWidth="2.5" />
                <line x1={legendLeft + colWidth * 2 + 27} y1={FOOTER_Y + 33} x2={legendLeft + colWidth * 2 + 42} y2={FOOTER_Y + 33} stroke={colors.dataB} strokeWidth="2.5" />
                <text x={legendLeft + colWidth * 2 + 50} y={FOOTER_Y + 36} fill={colors.muted}>DATA · DOUT→DIN</text>
                <line x1={legendLeft + colWidth * 3 + 12} y1={FOOTER_Y + 33} x2={legendLeft + colWidth * 3 + 42} y2={FOOTER_Y + 33} stroke={colors.injection} strokeWidth="2" strokeDasharray="4 3" />
                <text x={legendLeft + colWidth * 3 + 50} y={FOOTER_Y + 36} fill={colors.muted}>INJ power injection leads</text>
                {hasCustomReturns && (
                  <g>
                    <line x1={legendLeft + colWidth + 12} y1={FOOTER_Y + 48} x2={legendLeft + colWidth + 42} y2={FOOTER_Y + 48} stroke={dcReturnColor} strokeWidth="2" strokeDasharray="4 3" />
                    <text x={legendLeft + colWidth + 50} y={FOOTER_Y + 51} fill={colors.muted}>DC− custom return</text>
                    <circle cx={legendLeft + colWidth * 2 + 17} cy={FOOTER_Y + 45} r="5.5" fill="#f59e0b" />
                    <text x={legendLeft + colWidth * 2 + 17} y={FOOTER_Y + 48.5} fill="#ffffff" fontWeight="700" textAnchor="middle">!</text>
                    <text x={legendLeft + colWidth * 2 + 28} y={FOOTER_Y + 51} fill={colors.muted}>open DC− return</text>
                  </g>
                )}
                {(groundRoutes.length > 0 || hasGroundBusbar) && (
                  <g>
                    <line x1={legendLeft + colWidth * 3 + 12} y1={FOOTER_Y + 48} x2={legendLeft + colWidth * 3 + 42} y2={FOOTER_Y + 48} stroke="#334155" strokeWidth="2.4" strokeDasharray={hasGroundBusbar || groundRoutes.some(route => route.automatic) ? '6 3' : undefined} />
                    <text x={legendLeft + colWidth * 3 + 50} y={FOOTER_Y + 51} fill={colors.muted}>COMMON - GND</text>
                  </g>
                )}
              </g>
            </g>
          );
        })()}
      </g>
      {lightingRows.length > 0 && <g transform={`translate(${centerX - 480} ${bottomOfContent + 32})`} fontFamily="sans-serif" fontSize="12" fill={colors.text}>
        <text fontWeight="700" y="14">ART-NET / DMX / PWM</text>
        <text fontWeight="700" x="540" y="14">SOURCE OUTPUT → MODULE INPUT</text>
        {lightingRows.map(({ label, spec, feed }, index) => <g key={index} transform={`translate(0 ${24 + index * 22})`}>
          <rect width="960" height="21" fill={colors.panel} />
          <text x="6" y="15" fontWeight="700">{truncate(label, 26)}</text>
          <text x="216" y="15" fill={colors.muted}>{spec}</text>
          <text x="540" y="15">{feed}</text>
        </g>)}
      </g>}
      {draft && <text x={centerX} y={FOOTER_Y + 72} fill="#dc2626" fontFamily="sans-serif" fontSize="12" fontWeight="700" textAnchor="middle">{draft}</text>}
      <text x={centerX} y={FOOTER_Y + (draft ? 87 : 76)} fill={colors.muted} fontFamily="sans-serif" fontSize="11" textAnchor="middle">{disclaimer}</text>
    </svg>
  );
}
