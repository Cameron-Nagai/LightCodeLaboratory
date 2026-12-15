import type { Kind } from './editorGraph';
import type { InjectionPointKey } from '../../engine/powerPlan';

/** Stable key for a negative return: target node and optional injection point key. */
export const returnKey = (target: string, injectionKey?: InjectionPointKey) => JSON.stringify([target, injectionKey ?? null]);

/** Node kinds that may serve as a negative return source. Mains carries AC only and is excluded. */
export const returnSourceKinds: Kind[] = ['psu', 'group', 'dedicated', 'distro', 'run', 'receiver'];

/** Node kinds exposing a GND terminal that controller signal grounds may bond to. Mains (AC) is excluded. */
export const bondTargetKinds: Kind[] = ['psu', 'group', 'dedicated', 'distro', 'stepDown', 'run', 'controller', 'receiver'];
