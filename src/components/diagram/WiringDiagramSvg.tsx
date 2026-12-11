import type { Ref } from 'react';
import type { ProjectPlan } from '../../engine';
import { resolveEffectiveLedProduct } from '../../engine/load';
import { metersToFeet } from '../../engine/units';
import type { Libraries, PowerSupplyProduct, Project, UnitSystem } from '../../types/models';

interface WiringDiagramSvgProps {
  project: Project;
  plan: ProjectPlan;
  libraries: Libraries;
  unitSystem: UnitSystem;
  svgRef?: Ref<SVGSVGElement>;
  forPrint?: boolean;
  onRunClick?: (runId: string) => void;
}

interface ChainInfo {
  controllerId: string;
  port: number;
  chainIndex: number;
  chainLength: number;
  prevRunId?: string;
  nextRunId?: string;
  portStartUniverse: number;
  portEndUniverse: number;
}

interface ChainHop {
  runId: string;
  prevRunId: string;
  port: number;
  chainIndex: number;
  adjacent: boolean;
  laneIndex?: number;
}

interface RunPosition {
  x: number;
  groupId?: string;
}

interface AcRoute {
  groupId: string;
  psuX: number;
  exitX: number;
  side: 'left' | 'center' | 'right';
  laneIndex: number;
}

interface PsuOutputRoute {
  targetId: string;
  targetKind: 'run' | 'distro';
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
  voltage?: number;
  runIds: string[];
  directRunIds: string[];
  fedDistroIds: string[];
  groupWatts: number;
  mixedVoltage: boolean;
  powerSupply?: PowerSupplyProduct;
  count: number;
  loadPercent: number;
  overloaded: boolean;
  reason?: string;
}

interface ControllerFeed {
  key: string;
  runId: string;
  controllerId: string;
  port: number;
  targetX: number;
  endX: number;
  startUniverse: number;
  endUniverse: number;
  chainLength: number;
  label: string;
  dataColor: string;
  startX: number;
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

const LEFT_MARGIN = 112;
const RIGHT_MARGIN = 56;
const RUN_W = 244;
const RUN_H = 158;
const PITCH = 304;
const PSU_W = 280;
const PSU_H = 114;
const DISTRO_H = 122;
const CTRL_W = 256;
const CTRL_H = 98;
const MAINS_W = 320;
const MAINS_Y = 64;
const MAINS_H = 92;
const FUSE_BAND_H = 78;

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

export function WiringDiagramSvg({ project, plan, libraries, unitSystem, svgRef, forPrint = false, onRunClick }: WiringDiagramSvgProps) {
  const distroPlans = plan.powerPlan.distroPlans;
  const hasDistros = distroPlans.length > 0;
  const distroPlanById = new Map(distroPlans.map((distro) => [distro.distro.id, distro]));
  const instanceFedDistroIds = new Set(plan.powerPlan.psuInstancePlans.flatMap((instance) => instance.fedDistroIds));

  const instanceGroups: PsuCardGroup[] = plan.powerPlan.psuInstancePlans.map((instance) => {
    const distroRunIds = instance.fedDistroIds.flatMap((distroId) => distroPlanById.get(distroId)?.runIds ?? []);
    return {
      groupId: `instance:${instance.psu.id}`,
      voltage: instance.voltage ?? instance.product?.voltage,
      runIds: [...new Set([...instance.directRunIds, ...distroRunIds])],
      directRunIds: instance.directRunIds,
      fedDistroIds: instance.fedDistroIds,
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
    directRunIds: group.runIds,
    fedDistroIds: [],
  }));
  const standaloneDistroGroups: PsuCardGroup[] = distroPlans
    .filter((distro) => !distro.distro.psuInstanceId && distro.powerSupply && !instanceFedDistroIds.has(distro.distro.id))
    .map((distro) => ({
      groupId: `distro:${distro.distro.id}`,
      voltage: distro.voltage ?? distro.powerSupply?.voltage,
      runIds: distro.runIds,
      directRunIds: [],
      fedDistroIds: [distro.distro.id],
      groupWatts: distro.totalWatts,
      mixedVoltage: distro.mixedVoltage,
      powerSupply: distro.powerSupply,
      count: distro.powerSupply ? 1 : 0,
      loadPercent: distro.psuLoadPercent,
      overloaded: distro.psuOverloaded || distro.inputOverloaded || distro.outputOverloaded,
      reason: distro.unsupportedVoltage ? 'Unsupported distro voltage' : undefined,
    }));
  const groups = [...autoGroups, ...instanceGroups, ...standaloneDistroGroups];
  const controllers = plan.effectiveProject.controllers;
  const runs = project.runs;
  const runById = new Map(runs.map((run) => [run.id, run]));
  const orderedRunIds: string[] = [];
  const pushRun = (runId: string) => {
    if (runById.has(runId) && !orderedRunIds.includes(runId)) orderedRunIds.push(runId);
  };
  plan.powerPlan.psuGroups.forEach((group) => group.runIds.forEach(pushRun));
  plan.powerPlan.psuInstancePlans.forEach((instance) => {
    instance.directRunIds.forEach(pushRun);
    instance.fedDistroIds.forEach((distroId) => distroPlanById.get(distroId)?.runIds.forEach(pushRun));
  });
  distroPlans
    .filter((distro) => !instanceFedDistroIds.has(distro.distro.id))
    .forEach((distro) => distro.runIds.forEach(pushRun));
  runs.forEach((run) => pushRun(run.id));
  const laidOutRuns = orderedRunIds.flatMap((runId) => {
    const run = runById.get(runId);
    return run ? [run] : [];
  });

  const distroWidthById = new Map(distroPlans.map((distroPlan) => [
    distroPlan.distro.id,
    Math.max(296, distroPlan.runIds.length * 108 + 40),
  ]));
  const maxDistroWidth = Math.max(296, ...distroWidthById.values());
  const contentWidth = Math.max(
    960,
    laidOutRuns.length * PITCH + 40,
    groups.length * 324 + 40,
    controllers.length * 296 + 40,
    distroPlans.length * (maxDistroWidth + 32) + 40,
  );
  const width = LEFT_MARGIN + contentWidth + RIGHT_MARGIN;
  const centerX = LEFT_MARGIN + contentWidth / 2;
  const lengthUnit = unitSystem === 'imperial' ? 'ft' : 'm';
  const len = (meters: number) => unitSystem === 'imperial' ? metersToFeet(meters) : meters;
  const background = forPrint ? '#ffffff' : colors.background;
  const mains = plan.powerPlan.mains;
  const colorForPort = (port: number) => port % 2 === 0 ? colors.dataB : colors.dataA;

  const runPositions = new Map<string, RunPosition>();
  const firstRunX = laidOutRuns.length > 0 ? centerX - ((laidOutRuns.length - 1) * PITCH) / 2 : centerX;
  laidOutRuns.forEach((run, index) => {
    const x = firstRunX + index * PITCH;
    const group = groups.find((candidate) => candidate.runIds.includes(run.id));
    runPositions.set(run.id, { x, groupId: group?.groupId });
  });

  const psuMinimum = LEFT_MARGIN + PSU_W / 2 + 8;
  const psuMaximum = width - RIGHT_MARGIN - PSU_W / 2 - 8;
  const groupDesired = groups.map((group, index) => {
    const xs = group.runIds.map((runId) => runPositions.get(runId)?.x).filter((x): x is number => x !== undefined);
    const desired = xs.length > 0
      ? xs.reduce((sum, x) => sum + x, 0) / xs.length
      : LEFT_MARGIN + (contentWidth * (index + 0.5)) / Math.max(1, groups.length);
    return { id: group.groupId, desired };
  });
  const groupX = spreadPositions(groupDesired, PSU_W + 32, psuMinimum, psuMaximum);

  const distroMinimum = LEFT_MARGIN + maxDistroWidth / 2 + 8;
  const distroMaximum = width - RIGHT_MARGIN - maxDistroWidth / 2 - 8;
  const distroDesired = distroPlans.map((distroPlan, index) => {
    const xs = distroPlan.runIds.map((runId) => runPositions.get(runId)?.x).filter((x): x is number => x !== undefined);
    const desired = xs.length > 0
      ? xs.reduce((sum, x) => sum + x, 0) / xs.length
      : LEFT_MARGIN + (contentWidth * (index + 0.5)) / Math.max(1, distroPlans.length);
    return { id: distroPlan.distro.id, desired };
  });
  const distroX = spreadPositions(distroDesired, maxDistroWidth + 32, distroMinimum, distroMaximum);

  const patchByRunId = new Map(plan.dataPlan.patchTable.map((patch) => [patch.runId, patch]));
  const chainByRunId = new Map<string, ChainInfo>();
  for (const usage of plan.dataPlan.portUsage) {
    const firstPatch = usage.runIds.length > 0 ? patchByRunId.get(usage.runIds[0]) : undefined;
    const lastPatch = usage.runIds.length > 0 ? patchByRunId.get(usage.runIds[usage.runIds.length - 1]) : undefined;
    usage.runIds.forEach((runId, chainIndex) => {
      chainByRunId.set(runId, {
        controllerId: usage.controllerId,
        port: usage.port,
        chainIndex,
        chainLength: usage.runIds.length,
        prevRunId: chainIndex > 0 ? usage.runIds[chainIndex - 1] : undefined,
        nextRunId: chainIndex < usage.runIds.length - 1 ? usage.runIds[chainIndex + 1] : undefined,
        portStartUniverse: firstPatch?.startUniverse ?? 0,
        portEndUniverse: lastPatch?.endUniverse ?? 0,
      });
    });
  }

  let underCardLanes = 0;
  const chainHops: ChainHop[] = [];
  for (const usage of plan.dataPlan.portUsage) {
    usage.runIds.forEach((runId, chainIndex) => {
      if (chainIndex === 0) return;
      const prevRunId = usage.runIds[chainIndex - 1];
      const pos = runPositions.get(runId);
      const prevPos = runPositions.get(prevRunId);
      if (!pos || !prevPos) return;
      const adjacent = pos.x > prevPos.x && !laidOutRuns.some((candidate) => {
        const candidateX = runPositions.get(candidate.id)?.x;
        return candidateX !== undefined && candidateX > prevPos.x && candidateX < pos.x;
      });
      chainHops.push({
        runId,
        prevRunId,
        port: usage.port,
        chainIndex,
        adjacent,
        laneIndex: adjacent ? undefined : underCardLanes++,
      });
    });
  }

  const controllerDesired = controllers.map((controller, index) => {
    const fedXs = plan.dataPlan.portUsage
      .filter((usage) => usage.controllerId === controller.id && usage.runIds.length > 0)
      .map((usage) => runPositions.get(usage.runIds[0])?.x)
      .filter((x): x is number => x !== undefined);
    const unassignedIndex = controllers.slice(0, index).filter((candidate) => !plan.dataPlan.portUsage.some((usage) => usage.controllerId === candidate.id && usage.runIds.length > 0)).length;
    const desired = fedXs.length > 0
      ? fedXs.reduce((sum, x) => sum + x, 0) / fedXs.length
      : width - RIGHT_MARGIN - CTRL_W / 2 - 8 - unassignedIndex * (CTRL_W + 36);
    return { id: controller.id, desired };
  });
  const controllerX = spreadPositions(
    controllerDesired,
    CTRL_W + 36,
    LEFT_MARGIN + CTRL_W / 2 + 8,
    width - RIGHT_MARGIN - CTRL_W / 2 - 8,
  );

  const groupsByX = [...groups].sort((a, b) => (groupX.get(a.groupId) ?? 0) - (groupX.get(b.groupId) ?? 0));
  const acRoutes: AcRoute[] = [];
  if (groupsByX.length === 1) {
    const group = groupsByX[0];
    const psuX = groupX.get(group.groupId) ?? centerX;
    acRoutes.push({ groupId: group.groupId, psuX, exitX: psuX, side: 'center', laneIndex: 0 });
  } else {
    const bundleSpacing = 68;
    const exitByGroup = new Map<string, number>();
    groupsByX.forEach((group, index) => {
      exitByGroup.set(group.groupId, centerX + (index - (groupsByX.length - 1) / 2) * bundleSpacing);
    });
    const leftGroups = groupsByX.filter((group) => (groupX.get(group.groupId) ?? centerX) < centerX - 2).sort((a, b) => (groupX.get(a.groupId) ?? 0) - (groupX.get(b.groupId) ?? 0));
    const rightGroups = groupsByX.filter((group) => (groupX.get(group.groupId) ?? centerX) > centerX + 2).sort((a, b) => (groupX.get(b.groupId) ?? 0) - (groupX.get(a.groupId) ?? 0));
    const centerGroups = groupsByX.filter((group) => Math.abs((groupX.get(group.groupId) ?? centerX) - centerX) < 2);
    leftGroups.forEach((group, laneIndex) => {
      const psuX = groupX.get(group.groupId) ?? centerX;
      acRoutes.push({ groupId: group.groupId, psuX, exitX: exitByGroup.get(group.groupId) ?? centerX, side: 'left', laneIndex });
    });
    rightGroups.forEach((group, laneIndex) => {
      const psuX = groupX.get(group.groupId) ?? centerX;
      acRoutes.push({ groupId: group.groupId, psuX, exitX: exitByGroup.get(group.groupId) ?? centerX, side: 'right', laneIndex });
    });
    centerGroups.forEach((group) => {
      const psuX = groupX.get(group.groupId) ?? centerX;
      acRoutes.push({ groupId: group.groupId, psuX, exitX: exitByGroup.get(group.groupId) ?? psuX, side: 'center', laneIndex: 0 });
    });
  }
  const leftAcCount = acRoutes.filter((route) => route.side === 'left').length;
  const rightAcCount = acRoutes.filter((route) => route.side === 'right').length;
  const acChannelH = groups.length <= 1 ? 52 : Math.max(64, Math.max(leftAcCount, rightAcCount) * 34 + 34);
  const PSU_Y = MAINS_Y + MAINS_H + acChannelH;

  const distroFeedGroupId = new Map<string, string>();
  for (const distroPlan of distroPlans) {
    if (distroPlan.distro.psuInstanceId) {
      const instance = plan.powerPlan.psuInstancePlans.find((candidate) => candidate.psu.id === distroPlan.distro.psuInstanceId);
      if (instance) distroFeedGroupId.set(distroPlan.distro.id, `instance:${instance.psu.id}`);
    } else if (distroPlan.powerSupply) {
      distroFeedGroupId.set(distroPlan.distro.id, `distro:${distroPlan.distro.id}`);
    }
  }

  const psuOutputRoutes: PsuOutputRoute[] = [];
  let maxPsuOutputLanes = 0;
  for (const group of groups) {
    const psuX = groupX.get(group.groupId) ?? centerX;
    type OutputTarget = {
      targetId: string;
      targetKind: 'run' | 'distro';
      targetX: number;
      sortX: number;
      posX: number;
      negX: number;
    };
    const targets: OutputTarget[] = [];
    for (const runId of group.directRunIds) {
      const runX = runPositions.get(runId)?.x;
      if (runX === undefined) continue;
      targets.push({
        targetId: runId,
        targetKind: 'run',
        targetX: runX,
        sortX: runX - 38,
        posX: runX - 56,
        negX: runX - 20,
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
        posX: x - 18,
        negX: x + 18,
      });
    }
    targets.sort((a, b) => a.sortX - b.sortX || a.targetId.localeCompare(b.targetId));
    if (targets.length === 0) continue;
    const pairSpacing = targets.length <= 1 ? 0 : Math.min(52, (PSU_W - 48) / (targets.length - 1));
    const outputCenter = new Map<string, number>();
    targets.forEach((target, index) => {
      outputCenter.set(`${target.targetKind}:${target.targetId}`, psuX + (index - (targets.length - 1) / 2) * pairSpacing);
    });
    const leftTargets = targets.filter((target) => target.sortX < psuX - 2).sort((a, b) => a.sortX - b.sortX);
    const rightTargets = targets.filter((target) => target.sortX > psuX + 2).sort((a, b) => b.sortX - a.sortX);
    const centerTargets = targets.filter((target) => Math.abs(target.sortX - psuX) <= 2);
    maxPsuOutputLanes = Math.max(maxPsuOutputLanes, leftTargets.length, rightTargets.length, centerTargets.length > 0 ? 1 : 0);
    const addRoute = (target: OutputTarget, side: PsuOutputRoute['side'], laneIndex: number) => {
      const outputX = outputCenter.get(`${target.targetKind}:${target.targetId}`) ?? psuX;
      psuOutputRoutes.push({
        targetId: target.targetId,
        targetKind: target.targetKind,
        groupId: group.groupId,
        targetX: target.targetX,
        sourcePosX: outputX - 11,
        sourceNegX: outputX + 11,
        posX: target.posX,
        negX: target.negX,
        side,
        laneIndex,
      });
    };
    leftTargets.forEach((target, index) => addRoute(target, 'left', index));
    rightTargets.forEach((target, index) => addRoute(target, 'right', index));
    centerTargets.forEach((target, index) => addRoute(target, 'center', index));
  }

  const distroOutputClusters = new Map<string, { centerX: number; posX: number; negX: number; injX?: number }>();
  const distroOutputRoutes: DistroOutputRoute[] = [];
  let maxDistroOutputLanes = 0;
  for (const distroPlan of distroPlans) {
    const x = distroX.get(distroPlan.distro.id) ?? centerX;
    const width = distroWidthById.get(distroPlan.distro.id) ?? 296;
    const distroRuns = distroPlan.runIds
      .map((runId) => ({ runId, x: runPositions.get(runId)?.x }))
      .filter((entry): entry is { runId: string; x: number } => entry.x !== undefined)
      .sort((a, b) => a.x - b.x);
    if (distroRuns.length === 0) continue;
    const usableWidth = width - 48;
    distroRuns.forEach((entry, index) => {
      const centerX = (distroRuns.length === 1
        ? x
        : x - usableWidth / 2 + (usableWidth * (index + 0.5)) / distroRuns.length) - 38;
      const hasInjection = distroPlan.outputAssignments.some((assignment) => assignment.runId === entry.runId && assignment.kind === 'injection');
      const cluster = {
        centerX,
        posX: centerX - 18,
        negX: centerX + 18,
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
        sourcePosX: cluster.posX,
        sourceNegX: cluster.negX,
        sourceInjX: cluster.injX,
        posX: entry.x - 56,
        negX: entry.x - 20,
        injX: hasInjection ? entry.x + 84 : undefined,
        side,
        laneIndex: entry.laneIndex,
      });
    };
    nestedRuns.forEach((entry) => {
      const side = entry.x < x - 2 ? 'left' : entry.x > x + 2 ? 'right' : 'center';
      addRoute(entry, side);
    });
  }

  const psuOutputChannelH = maxPsuOutputLanes === 0 ? 46 : Math.max(60, maxPsuOutputLanes * 30 + 34);
  const distroOutputChannelH = hasDistros ? Math.max(54, maxDistroOutputLanes * 26 + 34) : 0;
  const PSU_BOTTOM_Y = PSU_Y + PSU_H;
  const DISTRO_Y = PSU_BOTTOM_Y + (hasDistros ? psuOutputChannelH : 0);
  const DISTRO_BOTTOM = DISTRO_Y + DISTRO_H;
  const FUSE_TOP_Y = hasDistros ? DISTRO_BOTTOM + distroOutputChannelH : PSU_BOTTOM_Y + psuOutputChannelH;
  const RUN_Y = FUSE_TOP_Y + FUSE_BAND_H + 12;
  const RUN_BOTTOM = RUN_Y + RUN_H;
  const stripY = RUN_Y + 112;
  const chainChannelH = underCardLanes > 0 ? 26 + underCardLanes * 28 + 16 : 0;

  const rawFeeds = plan.dataPlan.portUsage.flatMap((usage) => {
    const runId = usage.runIds[0];
    const pos = runId ? runPositions.get(runId) : undefined;
    const patch = runId ? patchByRunId.get(runId) : undefined;
    if (!runId || !pos || !patch) return [];
    const chain = chainByRunId.get(runId);
    const startUniverse = chain?.portStartUniverse ?? patch.startUniverse;
    const endUniverse = chain?.portEndUniverse ?? patch.endUniverse;
    const label = `P${usage.port} · U${startUniverse}–U${endUniverse}${usage.runIds.length > 1 ? ` (${usage.runIds.length} chained)` : ''}`;
    return [{
      key: `${usage.controllerId}:${usage.port}:${runId}`,
      runId,
      controllerId: usage.controllerId,
      port: usage.port,
      targetX: pos.x,
      endX: pos.x - 74,
      startUniverse,
      endUniverse,
      chainLength: usage.runIds.length,
      label,
      dataColor: colorForPort(usage.port),
      startX: 0,
      lane: 0,
    } satisfies ControllerFeed];
  });

  const feedsByController = new Map<string, ControllerFeed[]>();
  rawFeeds.forEach((feed) => {
    feedsByController.set(feed.controllerId, [...(feedsByController.get(feed.controllerId) ?? []), feed]);
  });
  for (const controllerFeeds of feedsByController.values()) {
    controllerFeeds.sort((a, b) => a.targetX - b.targetX || a.port - b.port);
    const usableWidth = CTRL_W - 76;
    controllerFeeds.forEach((feed, index) => {
      feed.startX = controllerFeeds.length === 1
        ? controllerX.get(feed.controllerId) ?? centerX
        : (controllerX.get(feed.controllerId) ?? centerX) - usableWidth / 2 + (usableWidth * index) / (controllerFeeds.length - 1);
    });
  }

  const laneIntervals: Array<Array<{ start: number; end: number }>> = [];
  const feeds = [...rawFeeds].sort((a, b) => b.startX - a.startX || b.endX - a.endX || a.key.localeCompare(b.key));
  for (const feed of feeds) {
    const labelHalfW = Math.max(42, feed.label.length * 3.1 + 12);
    const interval = {
      start: Math.min(feed.startX, feed.endX) - labelHalfW - 8,
      end: Math.max(feed.startX, feed.endX) + labelHalfW + 8,
    };
    let lane = laneIntervals.findIndex((intervals) => !intervals.some((existing) => interval.start <= existing.end && existing.start <= interval.end));
    if (lane === -1) {
      lane = laneIntervals.length;
      laneIntervals.push([]);
    }
    laneIntervals[lane].push(interval);
    feed.lane = lane;
  }
  const feedByKey = new Map(feeds.map((feed) => [feed.key, feed]));
  rawFeeds.forEach((feed) => {
    feed.lane = feedByKey.get(feed.key)?.lane ?? 0;
  });
  const distroFedRunIds = new Set(distroPlans.flatMap((distroPlan) => distroPlan.runIds));
  const directOutputRunIds = new Set(psuOutputRoutes.filter((route) => route.targetKind === 'run').map((route) => route.targetId));
  const allRunsDistroFed = runs.length > 0 && runs.every((run) => distroFedRunIds.has(run.id));
  const numDataLanes = laneIntervals.length;
  const dataChannelH = controllers.length > 0 ? Math.max(66, numDataLanes * 28 + 46) : 0;
  const CTRL_Y = RUN_BOTTOM + chainChannelH + dataChannelH;
  const bottomOfContent = controllers.length > 0 ? CTRL_Y + CTRL_H : RUN_BOTTOM;
  const FOOTER_Y = bottomOfContent + 32;
  const height = FOOTER_Y + 94;
  const mainsBottom = MAINS_Y + MAINS_H;
  const psuBottom = PSU_Y + PSU_H;
  const fuseCenterY = FUSE_TOP_Y + 36;
  const fuseTop = fuseCenterY - 16;
  const fuseBottom = fuseCenterY + 16;
  const dataLaneY = (lane: number) => RUN_BOTTOM + chainChannelH + 30 + lane * 28;

  const tierLabel = (label: string, y: number) => (
    <text x="24" y={round(y)} fill={colors.faint} fontFamily="sans-serif" fontSize="9" fontWeight="700" letterSpacing="1.2">{label}</text>
  );

  const acWire = (route: AcRoute, wire: 'L' | 'N' | 'G') => {
    const offset = wire === 'L' ? -22 : wire === 'G' ? 22 : 0;
    const color = wire === 'L' ? colors.mainsL : wire === 'N' ? colors.mainsN : colors.mainsG;
    const sourceX = route.exitX + offset;
    const targetX = route.psuX + offset;
    let laneY = mainsBottom + 18;
    if (route.side === 'left') {
      laneY += route.laneIndex * 34 + (wire === 'L' ? 0 : wire === 'N' ? 7 : 14);
    } else if (route.side === 'right') {
      laneY += route.laneIndex * 34 + (wire === 'G' ? 0 : wire === 'N' ? 7 : 14);
    } else {
      laneY += 8;
    }
    const d = groups.length <= 1 || (route.side === 'center' && Math.abs(sourceX - targetX) < 0.5)
      ? pathFrom([[sourceX, mainsBottom], [targetX, PSU_Y]])
      : orthogonalDrop(sourceX, mainsBottom, targetX, PSU_Y, laneY);
    return <path key={`${route.groupId}-${wire}`} d={d} fill="none" stroke={color} strokeWidth="2.4" strokeLinejoin="round" />;
  };

  const psuOutputWire = (route: PsuOutputRoute, positive: boolean) => {
    const sourceX = positive ? route.sourcePosX : route.sourceNegX;
    const targetX = positive ? route.posX : route.negX;
    const endY = route.targetKind === 'distro' ? DISTRO_Y : positive ? fuseTop : RUN_Y;
    const baseLaneY = psuBottom + 18 + route.laneIndex * 30;
    let laneY = baseLaneY;
    if (route.side === 'left') laneY += positive ? 0 : 10;
    if (route.side === 'right') laneY += positive ? 10 : 0;
    if (route.side === 'center') laneY += 4;
    return (
      <path
        key={`${route.targetKind}-${route.targetId}-${positive ? 'pos' : 'neg'}`}
        d={orthogonalDrop(sourceX, psuBottom, targetX, endY, laneY)}
        fill="none"
        stroke={positive ? colors.dcPositive : colors.dcGround}
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
    );
  };

  const distroOutputWire = (route: DistroOutputRoute, wire: 'positive' | 'negative' | 'injection') => {
    const sourceX = wire === 'positive' ? route.sourcePosX : wire === 'negative' ? route.sourceNegX : route.sourceInjX;
    const targetX = wire === 'positive' ? route.posX : wire === 'negative' ? route.negX : route.injX;
    if (sourceX === undefined || targetX === undefined) return null;
    const baseLaneY = DISTRO_BOTTOM + 16 + route.laneIndex * 26;
    let laneY = baseLaneY;
    if (route.side === 'left') laneY += wire === 'positive' ? 0 : wire === 'negative' ? 8 : 16;
    if (route.side === 'right') laneY += wire === 'injection' ? 0 : wire === 'negative' ? 8 : 16;
    if (route.side === 'center') laneY += wire === 'positive' ? 0 : wire === 'negative' ? 8 : 16;
    const injection = wire === 'injection';
    return (
      <path
        key={`${route.distroId}-${route.runId}-${wire}`}
        d={orthogonalDrop(sourceX, DISTRO_BOTTOM, targetX, RUN_Y, laneY)}
        fill="none"
        stroke={injection ? colors.injection : wire === 'positive' ? colors.dcPositive : colors.dcGround}
        strokeWidth={injection ? 2.2 : 2.6}
        strokeDasharray={injection ? '4 3' : undefined}
        strokeLinejoin="round"
      />
    );
  };


  return (
    <svg ref={svgRef} width={width} height={height} viewBox={`0 0 ${width} ${height}`} xmlns="http://www.w3.org/2000/svg" role="img" aria-label="LED installation wiring diagram">
      <rect x="0" y="0" width={width} height={height} fill={background} stroke="none" />
      <text x="24" y="34" fill={colors.text} fontFamily="sans-serif" fontSize="20" fontWeight="700">{project.name} — Wiring Diagram</text>
      {tierLabel('MAINS AC', MAINS_Y + 50)}
      {tierLabel('POWER SUPPLIES', PSU_Y + 57)}
      {hasDistros && tierLabel('POWER DISTRO', DISTRO_Y + 61)}
      {tierLabel(hasDistros && allRunsDistroFed ? 'DC FEEDS' : 'FUSES & DC', FUSE_TOP_Y + 39)}
      {tierLabel('LED RUNS', RUN_Y + 79)}
      {controllers.length > 0 && tierLabel('CONTROLLERS', CTRL_Y + 49)}

      {/* Routing channel A: planar mains AC bundles */}
      <g>
        {acRoutes.map((route) => (['L', 'N', 'G'] as const).map((wire) => acWire(route, wire)))}
      </g>

      {/* Routing channel B: planar PSU output pairs and distro output clusters */}
      <g>
        {psuOutputRoutes.map((route) => (
          <g key={`${route.targetKind}-${route.targetId}-psu-output`}>
            {psuOutputWire(route, true)}
            {psuOutputWire(route, false)}
          </g>
        ))}
        {psuOutputRoutes.filter((route) => route.targetKind === 'run').map((route) => (
          <line key={`${route.targetId}-fuse-out`} x1={route.posX} y1={fuseBottom} x2={route.posX} y2={RUN_Y} stroke={colors.dcPositive} strokeWidth="2.6" />
        ))}
        {laidOutRuns.map((run) => {
          const pos = runPositions.get(run.id);
          const power = plan.powerPlan.runPowerPlans.find((candidate) => candidate.runId === run.id);
          if (!pos || !power || power.injection.pixelPositions.length === 0 || distroFedRunIds.has(run.id)) return null;
          const injX = pos.x + 84;
          return (
            <path key={`${run.id}-injection-feed`} d={pathFrom([[pos.x - 56, fuseBottom], [pos.x - 56, FUSE_TOP_Y + 64], [injX, FUSE_TOP_Y + 64], [injX, RUN_Y]])} fill="none" stroke={colors.injection} strokeWidth="1.8" strokeDasharray="4 3" strokeLinejoin="round" />
          );
        })}
        {distroOutputRoutes.map((route) => (
          <g key={`${route.distroId}-${route.runId}-distro-output`}>
            {distroOutputWire(route, 'positive')}
            {distroOutputWire(route, 'negative')}
            {distroOutputWire(route, 'injection')}
          </g>
        ))}
      </g>

      {/* Mains AC supply */}
      <g>
        <rect x={centerX - MAINS_W / 2} y={MAINS_Y} width={MAINS_W} height={MAINS_H} rx="10" fill={colors.panel} stroke="none" />
        <rect x={centerX - MAINS_W / 2 + 1} y={MAINS_Y + 1} width={MAINS_W - 2} height="26" rx="9" fill="#fffbeb" stroke="none" />
        <rect x={centerX - MAINS_W / 2 + 1} y={MAINS_Y + 15} width={MAINS_W - 2} height="12" fill="#fffbeb" stroke="none" />
        <rect x={centerX - MAINS_W / 2} y={MAINS_Y} width={MAINS_W} height={MAINS_H} rx="10" fill="none" stroke={colors.mainsL} strokeWidth="2" />
        <text x={centerX - MAINS_W / 2 + 16} y={MAINS_Y + 18} fill={colors.text} fontFamily="sans-serif" fontSize="12" fontWeight="700">Mains AC Supply</text>
        <rect x={centerX + MAINS_W / 2 - 104} y={MAINS_Y + 5} width="88" height="17" rx="8" fill="#ffffff" stroke="#d97706" strokeWidth="1" />
        <text x={centerX + MAINS_W / 2 - 60} y={MAINS_Y + 17} fill="#92400e" fontFamily="sans-serif" fontSize="9" fontWeight="700" textAnchor="middle">{mains.circuitsNeeded} circuit{mains.circuitsNeeded === 1 ? '' : 's'}</text>
        <text x={centerX - MAINS_W / 2 + 16} y={MAINS_Y + 50} fill={colors.text} fontFamily="sans-serif" fontSize="11" fontWeight="600">{project.mainsVoltage}V · {project.breakerRatingAmps}A breaker</text>
        <text x={centerX - MAINS_W / 2 + 16} y={MAINS_Y + 72} fill={colors.muted} fontFamily="monospace" fontSize="10">{mains.acWatts.toFixed(0)}W AC · {mains.mainsAmps.toFixed(2)}A</text>
        <text
          x={(acRoutes.length > 0 ? Math.min(...acRoutes.map((route) => route.exitX - 22)) : centerX - MAINS_W / 2 + 78) - 12}
          y={MAINS_Y + 88}
          fill={colors.faint}
          fontFamily="monospace"
          fontSize="8"
          textAnchor="end"
        >AC OUT</text>
        {acRoutes.map((route) => (
          <g key={`${route.groupId}-mains-terminals`}>
            {terminalBadge(route.exitX - 22, mainsBottom, 'L', colors.mainsL)}
            {terminalBadge(route.exitX, mainsBottom, 'N', colors.mainsN)}
            {terminalBadge(route.exitX + 22, mainsBottom, 'G', colors.mainsG)}
          </g>
        ))}
      </g>

      {/* Power supplies */}
      {groups.map((group) => {
        const psuX = groupX.get(group.groupId) ?? centerX;
        const left = psuX - PSU_W / 2;
        const danger = group.mixedVoltage || group.overloaded;
        const loadWidth = Math.max(0, Math.min(120, (group.loadPercent / 100) * 120));
        const groupOutputRoutes = psuOutputRoutes.filter((route) => route.groupId === group.groupId).sort((a, b) => a.sourcePosX - b.sourcePosX);
        return (
          <g key={group.groupId}>
            <rect x={left} y={PSU_Y} width={PSU_W} height={PSU_H} rx="9" fill={colors.panel} stroke="none" />
            <rect x={left + 1} y={PSU_Y + 1} width={PSU_W - 2} height="26" rx="8" fill={danger ? '#fef2f2' : '#f1f5f9'} stroke="none" />
            <rect x={left + 1} y={PSU_Y + 15} width={PSU_W - 2} height="12" fill={danger ? '#fef2f2' : '#f1f5f9'} stroke="none" />
            <rect x={left} y={PSU_Y} width={PSU_W} height={PSU_H} rx="9" fill="none" stroke={danger ? colors.danger : colors.panelStroke} strokeWidth="2" />
            <text x={left + 14} y={PSU_Y + 18} fill={colors.text} fontFamily="sans-serif" fontSize="11" fontWeight="700">{group.powerSupply ? truncate(group.powerSupply.modelNumber, 28) : 'No PSU selected'}</text>
            <rect x={left + PSU_W - 58} y={PSU_Y + 5} width="44" height="16" rx="8" fill="#ffffff" stroke={colors.panelStroke} strokeWidth="1" />
            <text x={left + PSU_W - 36} y={PSU_Y + 16.5} fill={colors.muted} fontFamily="monospace" fontSize="8.5" fontWeight="700" textAnchor="middle">{group.powerSupply?.ipRating ?? '—'}</text>
            <text x={left + 14} y={PSU_Y + 36} fill={colors.faint} fontFamily="monospace" fontSize="8">AC IN</text>
            <text x={left + 14} y={PSU_Y + 56} fill={colors.text} fontFamily="sans-serif" fontSize="10.5" fontWeight="600">{group.voltage ?? 'Mixed'}V · {group.powerSupply?.wattage ?? '?'}W · qty {group.count || '—'}</text>
            <text x={left + 14} y={PSU_Y + 74} fill={colors.muted} fontFamily="monospace" fontSize="9.5">{group.groupWatts.toFixed(1)}W load · {group.loadPercent.toFixed(1)}%</text>
            <rect x={left + 14} y={PSU_Y + 83} width="120" height="6" rx="3" fill="#e2e8f0" stroke="none" />
            <rect x={left + 14} y={PSU_Y + 83} width={loadWidth} height="6" rx="3" fill={danger ? colors.danger : colors.ok} stroke="none" />
            {terminalBadge(psuX - 22, PSU_Y, 'L', colors.mainsL)}
            {terminalBadge(psuX, PSU_Y, 'N', colors.mainsN)}
            {terminalBadge(psuX + 22, PSU_Y, 'G', colors.mainsG)}
            <text x={left + 14} y={psuBottom - 9} fill={colors.faint} fontFamily="monospace" fontSize="8">DC OUT</text>
            {groupOutputRoutes.length === 0 ? (
              <g>
                {terminalBadge(psuX - 11, psuBottom, '+', colors.dcPositive)}
                {terminalBadge(psuX + 11, psuBottom, '-', colors.dcGround)}
              </g>
            ) : groupOutputRoutes.map((route) => (
              <g key={`${route.targetKind}-${route.targetId}-psu-dc-terminals`}>
                {terminalBadge(route.sourcePosX, psuBottom, '+', colors.dcPositive)}
                {terminalBadge(route.sourceNegX, psuBottom, '-', colors.dcGround)}
              </g>
            ))}
          </g>
        );
      })}

      {/* Power distribution boards */}
      {hasDistros && distroPlans.map((distroPlan) => {
        const x = distroX.get(distroPlan.distro.id) ?? centerX;
        const distroWidth = distroWidthById.get(distroPlan.distro.id) ?? 296;
        const left = x - distroWidth / 2;
        const product = distroPlan.product;
        const danger = distroPlan.inputOverloaded || distroPlan.outputOverloaded || distroPlan.outputCountExceeded || distroPlan.mixedVoltage || distroPlan.unsupportedVoltage || distroPlan.psuVoltageMismatch || !distroPlan.powerSupply;
        const accent = danger ? colors.danger : '#4f46e5';
        const headerFill = danger ? '#fef2f2' : '#eef2ff';
        const title = distroPlan.distro.label || product?.name || 'Power Distro';
        const showModel = Boolean(product?.name && distroPlan.distro.label && product.name !== distroPlan.distro.label);
        const loadWidth = Math.max(0, Math.min(120, (distroPlan.inputLoadPercent / 100) * 120));
        const sortedRuns = distroPlan.runIds
          .map((runId) => ({ runId, x: runPositions.get(runId)?.x }))
          .filter((entry): entry is { runId: string; x: number } => entry.x !== undefined)
          .sort((a, b) => a.x - b.x);
        return (
          <g key={distroPlan.distro.id} data-distro-card={distroPlan.distro.id}>
            <rect x={left} y={DISTRO_Y} width={distroWidth} height={DISTRO_H} rx="9" fill={colors.panel} stroke="none" />
            <rect x={left + 1} y={DISTRO_Y + 1} width={distroWidth - 2} height="26" rx="8" fill={headerFill} stroke="none" />
            <rect x={left + 1} y={DISTRO_Y + 15} width={distroWidth - 2} height="12" fill={headerFill} stroke="none" />
            <rect x={left} y={DISTRO_Y} width={distroWidth} height={DISTRO_H} rx="9" fill="none" stroke={accent} strokeWidth="2" />
            <text x={left + 14} y={DISTRO_Y + 18} fill={colors.text} fontFamily="sans-serif" fontSize="11" fontWeight="700">{truncate(title, 26)}</text>
            <rect x={left + distroWidth - 88} y={DISTRO_Y + 5} width="74" height="16" rx="8" fill="#ffffff" stroke={distroPlan.outputCountExceeded ? colors.danger : accent} strokeWidth="1" />
            <text x={left + distroWidth - 51} y={DISTRO_Y + 16.5} fill={distroPlan.outputCountExceeded ? colors.danger : accent} fontFamily="monospace" fontSize="8" fontWeight="700" textAnchor="middle">{distroPlan.outputCountRequired}/{product?.outputCount ?? '?'} fused</text>
            <text x={left + 14} y={DISTRO_Y + 36} fill={colors.faint} fontFamily="monospace" fontSize="8">DC IN</text>
            {product && product.inputCount > 1 && (
              <text x={left + distroWidth - 14} y={DISTRO_Y + 36} fill={accent} fontFamily="monospace" fontSize="7.5" fontWeight="700" textAnchor="end">{product.inputCount}×{product.inputMaxAmps}A parallel</text>
            )}
            {showModel && <text x={left + 14} y={DISTRO_Y + 53} fill={colors.muted} fontFamily="sans-serif" fontSize="9.5">{truncate(product?.name ?? '', 38)}</text>}
            <text x={left + 14} y={DISTRO_Y + 72} fill={colors.muted} fontFamily="monospace" fontSize="9.5">{distroPlan.voltage ?? 'Mixed'}V · {distroPlan.totalWatts.toFixed(1)}W · {distroPlan.totalAmps.toFixed(1)}A / {distroPlan.inputLimitAmps}A</text>
            {!distroPlan.powerSupply && (
              <g>
                <rect x={left + distroWidth - 70} y={DISTRO_Y + 58} width="56" height="17" rx="8" fill="#fee2e2" stroke={colors.danger} strokeWidth="1" />
                <text x={left + distroWidth - 42} y={DISTRO_Y + 70} fill={colors.danger} fontFamily="monospace" fontSize="8" fontWeight="700" textAnchor="middle">No PSU</text>
              </g>
            )}
            <rect x={left + 14} y={DISTRO_Y + 81} width="120" height="6" rx="3" fill="#e2e8f0" stroke="none" />
            <rect x={left + 14} y={DISTRO_Y + 81} width={loadWidth} height="6" rx="3" fill={danger ? colors.danger : accent} stroke="none" />
            {terminalBadge(x - 18, DISTRO_Y, '+', colors.dcPositive)}
            {terminalBadge(x + 18, DISTRO_Y, '-', colors.dcGround)}
            <text x={left + 14} y={DISTRO_BOTTOM - 9} fill={colors.faint} fontFamily="monospace" fontSize="8">FUSED OUT</text>
            {sortedRuns.map(({ runId }) => {
              const cluster = distroOutputClusters.get(`${distroPlan.distro.id}:${runId}`);
              if (!cluster) return null;
              const primary = distroPlan.outputAssignments.find((assignment) => assignment.runId === runId && assignment.kind === 'primary');
              const injections = distroPlan.outputAssignments.filter((assignment) => assignment.runId === runId && assignment.kind === 'injection').sort((a, b) => a.output - b.output);
              const injectionLabel = injections.length === 1 ? `O${injections[0].output}` : injections.length > 1 ? `O${injections[0].output}–O${injections[injections.length - 1].output}` : '';
              return (
                <g key={`${distroPlan.distro.id}-${runId}-outputs`}>
                  {primary && (
                    <g data-distro-output={`${distroPlan.distro.id}:${primary.output}`}>
                      <text x={(cluster.posX + cluster.negX) / 2} y={DISTRO_BOTTOM - 18} fill={accent} fontFamily="monospace" fontSize="7.5" fontWeight="700" textAnchor="middle">O{primary.output}</text>
                      {terminalBadge(cluster.posX, DISTRO_BOTTOM, '+', colors.dcPositive)}
                      {terminalBadge(cluster.negX, DISTRO_BOTTOM, '-', colors.dcGround)}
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

      {/* Inline fuses and feed-wire specification pills */}
      {laidOutRuns.map((run) => {
        const pos = runPositions.get(run.id);
        const power = plan.powerPlan.runPowerPlans.find((candidate) => candidate.runId === run.id);
        if (!pos || !power) return null;
        const posX = pos.x - 56;
        const spec = `${power.recommendedWire.awg} AWG · ${len(run.feedWireLengthMeters).toFixed(1)}${lengthUnit} · ${power.voltage}V`;
        if (distroFedRunIds.has(run.id)) {
          const distroPlan = distroPlans.find((candidate) => candidate.runIds.includes(run.id));
          const primary = distroPlan?.outputAssignments.find((assignment) => assignment.runId === run.id && assignment.kind === 'primary');
          const injections = distroPlan?.outputAssignments.filter((assignment) => assignment.runId === run.id && assignment.kind === 'injection').sort((a, b) => a.output - b.output) ?? [];
          const injectionLabel = injections.length === 1 ? `O${injections[0].output}` : injections.length > 1 ? `O${injections[0].output}–O${injections[injections.length - 1].output}` : '';
          return (
            <g key={`${run.id}-distro-feed-spec`}>
              <rect x={pos.x - 15} y={fuseCenterY - 15} width="94" height="30" rx="6" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1" />
              <text x={pos.x + 32} y={fuseCenterY - 3} fill="#4f46e5" fontFamily="monospace" fontSize="8.5" fontWeight="700" textAnchor="middle">{primary ? `O${primary.output}` : '—'} fused</text>
              <text x={pos.x + 32} y={fuseCenterY + 9} fill={colors.muted} fontFamily="monospace" fontSize="8" textAnchor="middle">{power.recommendedWire.awg} AWG · {len(run.feedWireLengthMeters).toFixed(1)}{lengthUnit}</text>
              {power.injection.pixelPositions.length > 0 && injectionLabel && centeredPill(pos.x + 84, fuseCenterY + 27, injectionLabel, colors.injection, 7.5, 34)}
            </g>
          );
        }
        if (!directOutputRunIds.has(run.id)) return null;
        return (
          <g key={`${run.id}-fuse`}>
            <rect x={posX - 28} y={fuseCenterY - 16} width="56" height="32" rx="16" fill="#fef3c7" stroke={colors.warning} strokeWidth="2" />
            <text x={posX} y={fuseCenterY - 1} fill={colors.text} fontFamily="monospace" fontSize="10" fontWeight="700" textAnchor="middle">{power.fuse.recommendedAmps}A</text>
            <text x={posX} y={fuseCenterY + 10} fill={colors.muted} fontFamily="sans-serif" fontSize="7.5" fontWeight="700" textAnchor="middle">FUSE</text>
            <rect x={pos.x + 2} y={fuseCenterY - 12} width="118" height="24" rx="6" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1" />
            <text x={pos.x + 61} y={fuseCenterY + 3.5} fill={colors.muted} fontFamily="monospace" fontSize="9.5" textAnchor="middle">{spec}</text>
          </g>
        );
      })}

      {/* Daisy-chain jumpers */}
      {chainHops.map((hop) => {
        const pos = runPositions.get(hop.runId);
        const prevPos = runPositions.get(hop.prevRunId);
        if (!pos || !prevPos) return null;
        const dataColor = colorForPort(hop.port);
        if (hop.adjacent) {
          const x1 = prevPos.x + 94;
          const arrowTipX = pos.x - 98;
          return (
            <g key={`${hop.prevRunId}-${hop.runId}-chain`} data-chain-hop={`${hop.prevRunId}->${hop.runId}`}>
              <line x1={x1} y1={stripY} x2={arrowTipX} y2={stripY} stroke={dataColor} strokeWidth="2.5" />
              {centeredPill((prevPos.x + pos.x) / 2, stripY - 13, 'DOUT→DIN', dataColor, 8, 54)}
            </g>
          );
        }
        const routeY = RUN_BOTTOM + 26 + (hop.laneIndex ?? 0) * 28;
        const startX = prevPos.x + 74;
        const endX = pos.x - 74;
        return (
          <g key={`${hop.prevRunId}-${hop.runId}-chain`} data-chain-hop={`${hop.prevRunId}->${hop.runId}`} data-chain-routed="true">
            <path d={pathFrom([[startX, RUN_BOTTOM], [startX, routeY], [endX, routeY], [endX, RUN_BOTTOM + 9]])} fill="none" stroke={dataColor} strokeWidth="2.5" strokeLinejoin="round" />
            {centeredPill((startX + endX) / 2, routeY, `P${hop.port} DOUT→DIN`, dataColor, 8)}
          </g>
        );
      })}

      {/* Controller data distribution channel */}
      {rawFeeds.map((feed) => {
        const laneY = dataLaneY(feed.lane);
        return (
          <g key={feed.key} data-controller-feed={feed.runId}>
            <path d={pathFrom([[feed.startX, CTRL_Y], [feed.startX, laneY], [feed.endX, laneY], [feed.endX, RUN_BOTTOM + 7]])} fill="none" stroke={feed.dataColor} strokeWidth="2.4" strokeLinejoin="round" />
            {centeredPill((feed.startX + feed.endX) / 2, laneY, feed.label, feed.dataColor, 8.5)}
          </g>
        );
      })}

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
        const left = pos.x - RUN_W / 2;
        const injectionPositions = power.injection.pixelPositions;
        const injectionSummary = injectionPositions.length > 0
          ? `Inj @ px ${injectionPositions.slice(0, 3).join(', ')}${injectionPositions.length > 3 ? ` +${injectionPositions.length - 3}` : ''}`
          : '';
        return (
          <g key={`${run.id}-run`}>
            <g onClick={() => onRunClick?.(run.id)} cursor={onRunClick ? 'pointer' : undefined}>
              <rect x={left} y={RUN_Y} width={RUN_W} height={RUN_H} rx="10" fill={colors.panel} stroke={patch ? colors.panelStroke : colors.danger} strokeWidth="2" />
              <text x={left + 16} y={RUN_Y + 28} fill={colors.text} fontFamily="sans-serif" fontSize="12" fontWeight="700">{truncate(run.name, chain && chain.chainLength > 1 ? 21 : 30)}</text>
              {chain && chain.chainLength > 1 && (
                <g data-chain-badge={run.id}>
                  <rect x={left + RUN_W - 73} y={RUN_Y + 8} width="59" height="17" rx="8" fill="#ffffff" stroke={dataColor} strokeWidth="1.2" />
                  <text x={left + RUN_W - 43.5} y={RUN_Y + 20} fill={dataColor} fontFamily="monospace" fontSize="8" fontWeight="700" textAnchor="middle">{`P${chain.port} #${chain.chainIndex + 1}/${chain.chainLength}`}</text>
                </g>
              )}
              <text x={left + 16} y={RUN_Y + 48} fill={colors.muted} fontFamily="sans-serif" fontSize="10">{truncate(`${led.chip} · ${led.voltage}V · ${load.pixels}px · ${len(load.lengthMeters).toFixed(1)}${lengthUnit}`, 38)}</text>
              <text x={left + 16} y={RUN_Y + 68} fill={colors.muted} fontFamily="monospace" fontSize="10">{power.watts.toFixed(1)}W · {power.amps.toFixed(2)}A</text>
              <rect x={left + RUN_W - 82} y={RUN_Y + 54} width="66" height="18" rx="8" fill={power.voltageDrop.exceedsLimit ? '#fee2e2' : '#dcfce7'} stroke={power.voltageDrop.exceedsLimit ? colors.danger : colors.ok} strokeWidth="1" />
              <text x={left + RUN_W - 49} y={RUN_Y + 67} fill={power.voltageDrop.exceedsLimit ? colors.danger : colors.ok} fontFamily="monospace" fontSize="9.5" fontWeight="700" textAnchor="middle">ΔV {power.voltageDrop.dropPercent.toFixed(1)}%</text>
              <line x1={pos.x - 94} y1={stripY} x2={pos.x + 94} y2={stripY} stroke={colors.dataB} strokeWidth="7" strokeLinecap="round" />
              <circle cx={pos.x - 94} cy={stripY} r="4" fill="#ffffff" stroke={dataColor} strokeWidth="1.5" />
              <circle cx={pos.x + 94} cy={stripY} r="4" fill="#ffffff" stroke={dataColor} strokeWidth="1.5" />
              <text x={pos.x - 88} y={stripY - 10} fill={dataColor} fontFamily="monospace" fontSize="7">IN</text>
              <text x={pos.x + 70} y={stripY - 10} fill={dataColor} fontFamily="monospace" fontSize="7">OUT</text>
              {injectionPositions.map((pixel, index) => {
                const positionMeters = power.injection.positionsMeters[index];
                const ratio = positionMeters !== undefined && load.lengthMeters > 0 ? positionMeters / load.lengthMeters : load.pixels > 0 ? pixel / load.pixels : 0;
                const x = pos.x - 94 + Math.max(0, Math.min(1, ratio)) * 188;
                return <circle key={`${pixel}-${index}`} cx={x} cy={stripY} r="5" fill={colors.injection} stroke="#ffffff" strokeWidth="1.5" />;
              })}
              {injectionSummary && (
                <text x={pos.x} y={RUN_Y + 132} fill={colors.injection} fontFamily="monospace" fontSize="8.5" textAnchor="middle">{injectionSummary}</text>
              )}
              <text x={left + 16} y={RUN_Y + 11} fill={colors.faint} fontFamily="monospace" fontSize="8">DC IN</text>
              {terminalBadge(pos.x - 56, RUN_Y, '+', colors.dcPositive)}
              {terminalBadge(pos.x - 20, RUN_Y, '-', colors.dcGround)}
              {injectionPositions.length > 0 && terminalBadge(pos.x + 84, RUN_Y, 'INJ', colors.injection, 30, 14)}
              {terminalBadge(pos.x - 74, RUN_BOTTOM, 'DIN', patch ? dataColor : '#94a3b8', 28, 14)}
              {terminalBadge(pos.x + 74, RUN_BOTTOM, 'DOUT', chain?.nextRunId ? dataColor : '#e2e8f0', 32, 14, chain?.nextRunId ? dataColor : '#cbd5e1', chain?.nextRunId ? '#ffffff' : colors.muted)}
            </g>
          </g>
        );
      })}

      {/* Visible direction arrowheads layered above the run cards without covering terminal text */}
      {chainHops.map((hop) => {
        const pos = runPositions.get(hop.runId);
        if (!pos) return null;
        const dataColor = colorForPort(hop.port);
        if (hop.adjacent) {
          const arrowTipX = pos.x - 98;
          return <polygon key={`${hop.prevRunId}-${hop.runId}-visible-chain-arrow`} points={`${arrowTipX},${stripY} ${arrowTipX - 10},${stripY - 5} ${arrowTipX - 10},${stripY + 5}`} fill={dataColor} />;
        }
        return <polygon key={`${hop.prevRunId}-${hop.runId}-visible-chain-arrow`} points={`${pos.x - 74},${RUN_BOTTOM + 8} ${pos.x - 78},${RUN_BOTTOM + 17} ${pos.x - 70},${RUN_BOTTOM + 17}`} fill={dataColor} />;
      })}
      {rawFeeds.map((feed) => (
        <polygon key={`${feed.key}-visible-feed-arrow`} points={`${feed.endX},${RUN_BOTTOM + 8} ${feed.endX - 4},${RUN_BOTTOM + 17} ${feed.endX + 4},${RUN_BOTTOM + 17}`} fill={feed.dataColor} />
      ))}

      {/* Controllers */}
      {controllers.map((controller) => {
        const ctrlX = controllerX.get(controller.id) ?? centerX;
        const left = ctrlX - CTRL_W / 2;
        const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
        const controllerFeeds = (feedsByController.get(controller.id) ?? []).slice().sort((a, b) => a.startX - b.startX);
        const portsUsed = new Set(plan.dataPlan.portUsage.filter((usage) => usage.controllerId === controller.id && usage.runIds.length > 0).map((usage) => usage.port)).size;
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
                <text x={left + 14} y={CTRL_Y + 67} fill={colors.muted} fontFamily="monospace" fontSize="9.5">{portsUsed} / {product?.ports ?? '?'} ports used</text>
              </>
            ) : (
              <text x={left + 14} y={CTRL_Y + 50} fill={colors.muted} fontFamily="monospace" fontSize="9.5">{portsUsed > 0 ? `${portsUsed} / ${product?.ports ?? '?'} ports used` : 'No runs assigned'}</text>
            )}
            <text x={left + 14} y={CTRL_Y + 86} fill={colors.muted} fontFamily="monospace" fontSize="9.5">IP: {controller.ipAddress || 'not set'}</text>
            <text x={left + 14} y={CTRL_Y + 36} fill={colors.faint} fontFamily="monospace" fontSize="8">DATA OUT</text>
            {controllerFeeds.map((feed) => (
              <g key={`${feed.key}-port`}>
                {terminalBadge(feed.startX, CTRL_Y, `P${feed.port}`, feed.dataColor, 26, 15)}
              </g>
            ))}
          </g>
        );
      })}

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
                <text x={legendLeft + colWidth * 3 + 50} y={FOOTER_Y + 36} fill={colors.muted}>INJ power injection</text>
              </g>
            </g>
          );
        })()}
      </g>
      <text x={centerX} y={FOOTER_Y + 76} fill={colors.muted} fontFamily="sans-serif" fontSize="11" textAnchor="middle">Estimates for planning only. Verify against manufacturer datasheets and local electrical code before installation.</text>
    </svg>
  );
}
