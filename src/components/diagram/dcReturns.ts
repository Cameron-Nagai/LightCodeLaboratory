import type { Connection } from '@xyflow/react';
import { controllerGroundKey } from '../../engine/busBar';
import { groundPin, linkedGroundPins } from '../../engine/groundLinks';
import type { GroundLink, Project } from '../../types/models';
import type { HardwareNode, Kind } from './editorGraph';
import type { InjectionPointKey } from '../../engine/powerPlan';

/** Unique top input handle on run cards; the bottom source keeps the generic `gnd` id. */
export const RUN_GROUND_INPUT = 'gnd-in';

/** Neon blue reserved for common-ground bond wires; ordinary DC returns stay dark blue. */
export const commonGroundColor = '#00bfff';

/** Stable key for a negative return: target node and optional injection point key. */
export const returnKey = (target: string, injectionKey?: InjectionPointKey) => JSON.stringify([target, injectionKey ?? null]);

/** Node kinds that may serve as a negative return source. Mains carries AC only and is excluded. */
export const returnSourceKinds: Kind[] = ['psu', 'group', 'dedicated', 'distro', 'run', 'receiver'];

/** Node kinds exposing a GND terminal that controller signal grounds may bond to. Mains (AC) is excluded. */
export const bondTargetKinds: Kind[] = ['psu', 'group', 'dedicated', 'distro', 'stepDown', 'run', 'controller', 'receiver'];

type Device = HardwareNode['data'];

export function groundSocket(data: Device, handle: string) {
  if (data.barPolarity === 'positive') return false;
  if (handle === RUN_GROUND_INPUT) return data.kind === 'run';
  if (handle === 'gnd') {
    // IN - on a bus bar is the upstream return, not a spare branch.
    if (data.barPolarity === 'negative') return false;
    if (data.kind === 'receiver') return Boolean(data.receiverPowerCount);
    return data.kind === 'decoder' || bondTargetKinds.includes(data.kind);
  }
  const pin = groundPin(handle);
  if (!pin) return false;
  if (data.kind === 'distro') return pin <= (data.injectionOutputLimit ?? 0);
  return data.kind === 'controller' && pin <= (data.pixelGroundPortCount ?? 0);
}

export function groundPinTaken(project: Project, node: string, data: Device, handle: string) {
  const pin = groundPin(handle);
  if (!pin) return false;
  if (linkedGroundPins(project, node).has(pin)) return true;
  if (data.barPolarity === 'negative') return Boolean(project.distros.find(d => d.id === data.key)?.busBar?.returns?.[pin]);
  if (data.kind === 'distro') return project.controllers.some(c =>
    Object.values(c.distroGrounds ?? {}).some(g => g.distroId === data.key && g.output === pin));
  if (data.kind === 'controller') {
    const key = controllerGroundKey(data.key, pin);
    return Boolean(project.controllers.find(c => c.id === data.key)?.distroGrounds?.[pin])
      || project.distros.some(d => Object.values(d.busBar?.returns ?? {}).includes(key));
  }
  return false;
}

/** Standalone jumpers do not take over an existing load's return or signal-ground binding. */
export function groundJumper(connection: Connection, from: Device, to: Device): GroundLink | undefined {
  const { source, target, sourceHandle: a, targetHandle: b } = connection;
  if (!a || !b || !groundSocket(from, a) || !groundSocket(to, b)) return;
  if ((from.kind === 'controller' && a === 'gnd' && !from.signalGroundEnabled)
    || (to.kind === 'controller' && b === 'gnd' && !to.signalGroundEnabled)) return;
  // Keep a bus bar first in both drag directions, and input-only handles last.
  const rank = (data: Device, handle: string) => {
    if (data.barPolarity === 'negative') return 0;
    if (data.kind === 'distro') return 1;
    if (data.dcGroundNode || groundPin(handle)) return 2;
    if (data.kind === 'decoder' || handle === RUN_GROUND_INPUT) return 4;
    return 3;
  };
  const first = rank(from, a), second = rank(to, b);
  if (first === 4 && second === 4) return;
  if (first > second || (first === second && source > target)) {
    return groundJumper({ source: target, sourceHandle: b, target: source, targetHandle: a }, to, from);
  }
  if (from.kind === 'distro' && to.kind === 'controller' && groundPin(b)) return;
  if (from.barPolarity === 'negative') {
    const key = b === 'gnd' || b === RUN_GROUND_INPUT ? to.returnKeys?.power ?? to.returnKeys?.['injection:primary'] : undefined;
    // A matching load return is rated as before. Bridging another distro's common
    // ground must leave its own supply and return in place.
    if (key && (to.kind !== 'distro' || from.barInputs?.includes(key))) return;
    if (to.kind === 'stepDown' || (to.kind === 'run' && b === RUN_GROUND_INPUT && !to.powerDisconnected)) return;
  } else {
    if (from.dcGroundNode && to.dcGroundNode && a === 'gnd' && b === 'gnd') return;
    if ((from.kind === 'controller' && a === 'gnd') || (to.kind === 'controller' && b === 'gnd' && !groundPin(a))) return;
    if (from.kind === 'controller' && to.kind === 'run') return;
  }
  return { source, sourceHandle: a, target, targetHandle: b };
}
