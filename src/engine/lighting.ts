import { isNetworkDevice, type LightingInput, type LightingModule, type LightingSignal } from '../types/lighting';
import type { ArtNetIndexing, Libraries, Project } from '../types/models';
import { toArtNetAddress, type ArtNetAddress } from './dataPlan';

export const lightingTitles = { showPc: 'Show PC', networkSwitch: 'Network switch', gateway: 'Art-Net / DMX', decoder: 'PWM decoder', pwmLed: 'PWM LED' };
export const signalNames = { artnet: 'Art-Net', dmx: 'DMX', pwm: 'PWM' };

export function networkPowerLabel(module: { acWatts?: number }) {
  return module.acWatts ? `${module.acWatts} W` : 'Power: — W';
}

export function newLightingModule(kind: LightingModule['kind'], modules: LightingModule[]): LightingModule {
  let number = modules.filter(m => m.kind === kind).length + 1;
  while (modules.some(m => m.label === `${lightingTitles[kind]} ${number}`)) number++;
  const base = {
    id: crypto.randomUUID(), label: `${lightingTitles[kind]} ${number}`, inputs: [],
  };
  if (kind === 'showPc') return { ...base, kind, artnetIn: 0, artnetOut: 1 };
  if (kind === 'networkSwitch') return { ...base, kind, artnetIn: 1, artnetOut: 7 };
  if (kind === 'pwmLed') return {
    ...base, kind, sizing: 'length', lengthMeters: 5, ledCount: 300, ledsPerMeter: 60, wattsPerLed: 0.24, brightness: 100,
  };
  if (kind === 'decoder') return {
    ...base, kind, voltage: 12, autoInputVoltage: true, dmxIn: 1, dmxOut: 1, artnetIn: 0, artnetOut: 0, pwmOut: 4, dmxChannels: 3,
  };
  return { ...base, kind, artnetIn: 1, artnetOut: 1, dmxIn: 1, dmxOut: 2 };
}

export function lightingPorts(module: LightingModule, side: 'In' | 'Out') {
  const sockets: { signal: LightingSignal; port: number }[] = [];
  const add = (signal: LightingSignal, count: number) => {
    for (let port = 1; port <= count; port++) sockets.push({ signal, port });
  };
  if (module.kind === 'pwmLed') {
    add('pwm', 1);
  } else {
    add('artnet', module[`artnet${side}`]);
    if ('dmxIn' in module) add('dmx', module[`dmx${side}`]);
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
  // A pass-through must not close a loop.
  const upstream = new Set([source.id]);
  for (const id of upstream) {
    if (id === target.id) return;
    byId.get(id)?.inputs.forEach(i => upstream.add(i.source));
  }
  const inputs = target.inputs.filter(i => i.signal !== link.signal || i.input !== link.input);
  return modules.map(m => m === target ? { ...m, inputs: [...inputs, link] } : m);
}

type PwmStrip = Extract<LightingModule, { kind: 'pwmLed' }>;
type Decoder = Extract<LightingModule, { kind: 'decoder' }>;

export function followsPsuVoltage(decoder: Decoder) {
  // Older projects always started at 12 V. Other values were selected manually.
  return decoder.autoInputVoltage ?? (decoder.voltage === 12);
}

export function withDecoderVoltages(project: Project, libraries: Libraries): Project {
  if (!project.lightingModules?.some(m => m.kind === 'decoder' && m.psuInstanceId && followsPsuVoltage(m))) return project;
  const products = new Map(libraries.powerSupplies.map(p => [p.id, p.voltage]));
  const supplies = new Map(project.psus.map(p => [p.id, products.get(p.psuProductId)]));
  let changed = false;
  const lightingModules = project.lightingModules.map(module => {
    if (module.kind !== 'decoder' || !module.psuInstanceId || !followsPsuVoltage(module)) return module;
    const voltage = supplies.get(module.psuInstanceId);
    if (!voltage || voltage === module.voltage) return module;
    changed = true;
    return { ...module, voltage, autoInputVoltage: true };
  });
  return changed ? { ...project, lightingModules } : project;
}

export function pwmLoad(strip: PwmStrip, brightness = strip.brightness) {
  const raw = strip.lengthMeters * strip.ledsPerMeter;
  const count = strip.sizing === 'count' ? strip.ledCount : Math.max(1, Math.ceil(raw - Number.EPSILON * raw));
  const meters = strip.sizing === 'length' ? strip.lengthMeters : count / strip.ledsPerMeter;
  const fullWatts = count * strip.wattsPerLed;
  return { count, meters, fullWatts, watts: fullWatts * brightness / 100 };
}

interface PwmStage {
  head: PwmStrip;
  decoder?: Decoder;
  source?: Decoder | PwmStrip;
  input?: LightingInput;
  load: ReturnType<typeof pwmLoad>;
  throughFullWatts: number;
}

/** One PWM output drives one duty cycle. Keep individual caps intact for when a chain is split. */
export function pwmStripPlan(modules: LightingModule[] = []) {
  const byId = new Map(modules.map(m => [m.id, m]));
  const next = new Map<string, PwmStrip>();
  const heads: PwmStrip[] = [];
  for (const strip of modules) {
    if (strip.kind !== 'pwmLed') continue;
    const input = strip.inputs.find(i => i.signal === 'pwm');
    if (input && byId.get(input.source)?.kind === 'pwmLed') next.set(input.source, strip);
    else heads.push(strip);
  }
  const stages = new Map<string, PwmStage>();
  for (const head of heads) {
    const feed = head.inputs.find(i => i.signal === 'pwm');
    const board = feed && byId.get(feed.source);
    const decoder = board?.kind === 'decoder' && feed && feed.output <= board.pwmOut ? board : undefined;
    let source: PwmStage['source'] = decoder;
    const chain: PwmStage[] = [];
    for (let strip: PwmStrip | undefined = head; strip && !stages.has(strip.id); strip = next.get(strip.id)) {
      const input = strip.inputs.find(i => i.signal === 'pwm');
      const stage = { head, decoder, source, input, load: pwmLoad(strip, head.brightness), throughFullWatts: 0 };
      stages.set(strip.id, stage);
      chain.push(stage);
      source = strip;
    }
    let watts = 0;
    for (const stage of chain.reverse()) {
      watts += stage.load.fullWatts;
      stage.throughFullWatts = watts;
    }
  }
  return stages;
}

export function decoderLoads(modules: LightingModule[] = [], stages = pwmStripPlan(modules)) {
  const watts = new Map<string, number>();
  for (const { decoder, load } of stages.values()) {
    if (decoder) watts.set(decoder.id, (watts.get(decoder.id) ?? 0) + load.watts);
  }
  return modules.flatMap(module => {
    if (module.kind !== 'decoder') return [];
    const load = watts.get(module.id) ?? 0;
    return [{ decoder: module, voltage: module.voltage, watts: load, amps: load / module.voltage }];
  });
}

export interface DecoderDmxPatch {
  decoderId: string;
  label: string;
  channels: 3 | 4;
  universe: number;
  startChannel: number;
  endChannel: number;
  sourceLabel: string;
  chainId: string;
  chainIndex: number;
  isAutoAddress: boolean;
  isAutoUniverse: boolean;
  overflow: boolean;
  overlap: boolean;
  artNet: ArtNetAddress;
}

export function calculateDecoderDmxPlan(
  modules: LightingModule[] = [],
  defaultStartUniverse = 0,
  indexing: ArtNetIndexing = 'zero_based',
): DecoderDmxPatch[] {
  const byId = new Map(modules.map((m) => [m.id, m]));
  const decoders = modules.filter((m): m is Extract<LightingModule, { kind: 'decoder' }> => m.kind === 'decoder');
  if (decoders.length === 0) return [];

  const signalInput = (m: LightingModule) =>
    m.inputs.find((i) => i.signal === 'dmx') ?? m.inputs.find((i) => i.signal === 'artnet');

  const hasDownstreamDecoder = new Set(
    decoders.flatMap((d) => {
      const input = signalInput(d);
      return input ? [input.source] : [];
    }),
  );

  const chainInfo = (decoder: Extract<LightingModule, { kind: 'decoder' }>) => {
    const visited = new Set<string>([decoder.id]);
    let current: LightingModule = decoder;
    let chainIndex = 1;
    let rootGateway: { module: LightingModule; port: number; signal: LightingSignal } | undefined;
    for (;;) {
      const input = signalInput(current);
      if (!input) break;
      const upstream = byId.get(input.source);
      if (!upstream || visited.has(upstream.id)) break;
      visited.add(upstream.id);
      if (isNetworkDevice(upstream.kind)) {
        rootGateway = { module: upstream, port: input.output, signal: input.signal };
        break;
      }
      if (upstream.kind === 'decoder') {
        chainIndex += 1;
        current = upstream;
      } else {
        break;
      }
    }
    if (rootGateway) {
      const sig = rootGateway.signal === 'artnet' ? 'Eth' : 'DMX OUT';
      return {
        chainId: `${rootGateway.module.kind}:${rootGateway.module.id}:${rootGateway.signal}:${rootGateway.port}`,
        sourceLabel: `${rootGateway.module.label} · ${sig} ${rootGateway.port}`,
        chainIndex,
        connected: true,
      };
    }
    if (signalInput(decoder) || hasDownstreamDecoder.has(decoder.id)) {
      return {
        chainId: `chain:${current.id}`,
        sourceLabel: `${current.label} chain`,
        chainIndex,
        connected: true,
      };
    }
    return {
      chainId: 'unconnected',
      sourceLabel: 'Unconnected',
      chainIndex: 0,
      connected: false,
    };
  };

  const groups = new Map<string, { sourceLabel: string; connected: boolean; items: { decoder: Extract<LightingModule, { kind: 'decoder' }>; chainIndex: number; order: number }[] }>();
  decoders.forEach((decoder, order) => {
    const info = chainInfo(decoder);
    const group = groups.get(info.chainId) ?? { sourceLabel: info.sourceLabel, connected: info.connected, items: [] };
    group.items.push({ decoder, chainIndex: info.chainIndex || order + 1, order });
    groups.set(info.chainId, group);
  });

  const patches: DecoderDmxPatch[] = [];
  let nextUniverse = defaultStartUniverse;

  const sortedGroups = [...groups.entries()].sort(([, a], [, b]) => {
    if (a.connected !== b.connected) return a.connected ? -1 : 1;
    return a.items[0].order - b.items[0].order;
  });

  for (const [chainId, group] of sortedGroups) {
    group.items.sort((a, b) => a.chainIndex - b.chainIndex || a.order - b.order);
    let currentUniverse = nextUniverse;
    let cursor = 1;
    let usedAutoUniverse = false;

    group.items.forEach(({ decoder }, idx) => {
      const channels: 3 | 4 = decoder.dmxChannels === 4 ? 4 : 3;
      const isAutoUniverse = decoder.dmxUniverse === undefined;
      const isAutoAddress = decoder.dmxStartChannel === undefined;
      let universe = isAutoUniverse ? currentUniverse : decoder.dmxUniverse!;
      let startChannel = isAutoAddress ? cursor : decoder.dmxStartChannel!;

      if (isAutoAddress && startChannel + channels - 1 > 512) {
        universe = isAutoUniverse ? universe + 1 : universe;
        startChannel = 1;
      }
      const endChannel = startChannel + channels - 1;
      const overflow = endChannel > 512;

      if (isAutoUniverse) {
        usedAutoUniverse = true;
        currentUniverse = universe;
      }
      cursor = endChannel + 1;

      patches.push({
        decoderId: decoder.id,
        label: decoder.label,
        channels,
        universe,
        startChannel,
        endChannel,
        sourceLabel: group.sourceLabel,
        chainId,
        chainIndex: idx + 1,
        isAutoAddress,
        isAutoUniverse,
        overflow,
        overlap: false,
        artNet: toArtNetAddress(universe, indexing),
      });
    });

    if (usedAutoUniverse) {
      nextUniverse = currentUniverse + 1;
    }
  }

  // Flag overlapping channel ranges within the same universe.
  for (let i = 0; i < patches.length; i += 1) {
    for (let j = i + 1; j < patches.length; j += 1) {
      const a = patches[i];
      const b = patches[j];
      if (a.universe === b.universe && a.startChannel <= b.endChannel && b.startChannel <= a.endChannel) {
        a.overlap = true;
        b.overlap = true;
      }
    }
  }

  return patches;
}
