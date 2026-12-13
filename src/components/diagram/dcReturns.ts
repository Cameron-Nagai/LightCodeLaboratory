import type { Kind } from './editorGraph';

/** Stable key for a negative return: the positive edge target node id plus injection pixel for injections. */
export const returnKey = (target: string, pixel?: number) => JSON.stringify([target, pixel ?? null]);

/** Node kinds that may serve as a negative return source. Mains carries AC only and is excluded. */
export const returnSourceKinds: Kind[] = ['psu', 'group', 'dedicated', 'distro', 'run', 'receiver'];

/** Node kinds exposing a GND terminal that controller signal grounds may bond to. Mains (AC) is excluded. */
export const bondTargetKinds: Kind[] = ['psu', 'group', 'dedicated', 'distro', 'run', 'controller', 'receiver'];
