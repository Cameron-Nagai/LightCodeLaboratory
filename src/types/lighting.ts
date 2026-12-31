import { z } from 'zod';

export const maxLightingPorts = 64;
const count = z.number().int().min(0).max(maxLightingPorts);
const port = count.min(1);
const positive = z.number().finite().positive();
const signal = z.enum(['artnet', 'dmx', 'pwm']);
const base = z.object({
  id: z.string().min(1),
  label: z.string(),
  inputs: z.array(z.object({
    source: z.string().min(1), signal, output: port, input: port,
  })),
});
const board = base.extend({
  artnetIn: count, artnetOut: count, dmxIn: count, dmxOut: count,
});
const acRatings = { acWatts: positive.optional() };
export const lightingModuleSchema = z.preprocess(value => {
  // Keep the previous breaker allowance as a unity-power-factor estimate only when watts were never set.
  if (value && typeof value === 'object' && 'acVa' in value && !('acWatts' in value && value.acWatts !== undefined)) {
    return { ...value, acWatts: value.acVa };
  }
  return value;
}, z.discriminatedUnion('kind', [
  base.extend({ kind: z.literal('showPc'), artnetIn: z.literal(0), artnetOut: port, ...acRatings }),
  base.extend({ kind: z.literal('networkSwitch'), artnetIn: port, artnetOut: count, ...acRatings }),
  board.extend({ kind: z.literal('gateway'), ...acRatings }),
  board.extend({
    kind: z.literal('decoder'), pwmOut: count,
    voltage: z.union([z.literal(5), z.literal(12), z.literal(24), z.literal(48)]),
    autoInputVoltage: z.boolean().optional(),
    outputVoltage: positive.optional(),
    psuInstanceId: z.string().optional(), psuOutput: positive.int().optional(),
    dmxChannels: z.union([z.literal(3), z.literal(4)]).optional(),
    dmxUniverse: z.number().int().min(0).optional(),
    dmxStartChannel: z.number().int().min(1).max(512).optional(),
  }),
  base.extend({
    kind: z.literal('pwmLed'), sizing: z.enum(['length', 'count']),
    lengthMeters: positive, ledCount: positive.int(), ledsPerMeter: positive,
    wattsPerLed: positive, brightness: z.number().finite().min(0).max(100),
  }),
]));
export type LightingModule = z.infer<typeof lightingModuleSchema>;
export type LightingSignal = z.infer<typeof signal>;
export type LightingInput = LightingModule['inputs'][number];

export function isNetworkDevice(kind: string): kind is 'showPc' | 'networkSwitch' | 'gateway' {
  return kind === 'showPc' || kind === 'networkSwitch' || kind === 'gateway';
}
