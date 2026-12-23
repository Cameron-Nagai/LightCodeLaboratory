import type { LightingInput, LightingModule, LightingSignal } from '../types/lighting';

export const lightingTitles = { gateway: 'Art-Net / DMX', decoder: 'PWM decoder', pwmLed: 'PWM LED' };
export const signalNames = { artnet: 'Art-Net', dmx: 'DMX', pwm: 'PWM' };

export function newLightingModule(kind: LightingModule['kind'], modules: LightingModule[]): LightingModule {
  let number = modules.filter(m => m.kind === kind).length + 1;
  while (modules.some(m => m.label === `${lightingTitles[kind]} ${number}`)) number++;
  const base = {
    id: crypto.randomUUID(), label: `${lightingTitles[kind]} ${number}`, inputs: [],
  };
  if (kind === 'pwmLed') return {
    ...base, kind, sizing: 'length', lengthMeters: 5, ledCount: 300, ledsPerMeter: 60, wattsPerLed: 0.24, brightness: 100,
  };
  if (kind === 'decoder') return {
    ...base, kind, voltage: 12, dmxIn: 1, dmxOut: 1, artnetIn: 0, artnetOut: 0, pwmOut: 4,
  };
  return { ...base, kind, artnetIn: 1, artnetOut: 1, dmxIn: 1, dmxOut: 2 };
}

export function lightingPorts(module: LightingModule, side: 'In' | 'Out') {
  const sockets: { signal: LightingSignal; port: number }[] = [];
  const add = (signal: LightingSignal, count: number) => {
    for (let port = 1; port <= count; port++) sockets.push({ signal, port });
  };
  if (module.kind === 'pwmLed') {
    if (side === 'In') add('pwm', 1);
  } else {
    add('artnet', module[`artnet${side}`]);
    add('dmx', module[`dmx${side}`]);
    if (side === 'Out' && module.kind === 'decoder') add('pwm', module.pwmOut);
  }
  return sockets;
}

function hasPort(module: LightingModule, side: 'In' | 'Out', signal: LightingSignal, port: number) {
  return lightingPorts(module, side).some(socket => socket.signal === signal && socket.port === port);
}

// Removing a board or reducing a port count also removes its dangling leads.
export function pruneLightingInputs(modules: LightingModule[]): LightingModule[] {
  const byId = new Map(modules.map(m => [m.id, m]));
  return modules.map(target => ({
    ...target,
    inputs: target.inputs.filter(({ source, signal, input, output }) => {
      const from = byId.get(source);
      return from && hasPort(from, 'Out', signal, output) && hasPort(target, 'In', signal, input);
    }),
  }));
}

export function wireLighting(modules: LightingModule[], targetId: string, link: LightingInput): LightingModule[] | undefined {
  const byId = new Map(modules.map(m => [m.id, m]));
  const target = byId.get(targetId);
  const source = byId.get(link.source);
  if (!target || !source || !hasPort(source, 'Out', link.signal, link.output)
    || !hasPort(target, 'In', link.signal, link.input)) return;
  if (modules.some(m => m.inputs.some(i =>
    i.source === link.source && i.signal === link.signal && i.output === link.output))) return;
  // A DMX thru or network pass-through must not close a loop.
  const upstream = new Set([source.id]);
  for (const id of upstream) {
    if (id === target.id) return;
    byId.get(id)?.inputs.forEach(i => upstream.add(i.source));
  }
  const inputs = target.inputs.filter(i => i.signal !== link.signal || i.input !== link.input);
  return modules.map(m => m === target ? { ...m, inputs: [...inputs, link] } : m);
}

export function pwmLoad(strip: Extract<LightingModule, { kind: 'pwmLed' }>) {
  const raw = strip.lengthMeters * strip.ledsPerMeter;
  const count = strip.sizing === 'count' ? strip.ledCount : Math.max(1, Math.ceil(raw - Number.EPSILON * raw));
  const meters = strip.sizing === 'length' ? strip.lengthMeters : count / strip.ledsPerMeter;
  const fullWatts = count * strip.wattsPerLed;
  return { count, meters, fullWatts, watts: fullWatts * strip.brightness / 100 };
}

export function decoderLoads(modules: LightingModule[] = []) {
  const watts = new Map<string, number>();
  for (const strip of modules) {
    if (strip.kind !== 'pwmLed') continue;
    const input = strip.inputs.find(i => i.signal === 'pwm');
    if (input) watts.set(input.source, (watts.get(input.source) ?? 0) + pwmLoad(strip).watts);
  }
  return modules.flatMap(module => {
    if (module.kind !== 'decoder') return [];
    const load = watts.get(module.id) ?? 0;
    return [{ decoder: module, voltage: module.voltage, watts: load, amps: load / module.voltage }];
  });
}
