import type { Kind } from './editorGraph';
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
