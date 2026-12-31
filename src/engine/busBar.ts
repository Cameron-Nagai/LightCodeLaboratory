import type { DistroProduct, Project, ProjectDistro, Voltage } from '../types/models';
import type { PowerPlan } from './index';
import { decoderLoads } from './lighting';
import { linkedGroundPins, pixelGroundBoards } from './groundLinks';

export const positiveBar = 'bus-bar-positive';
export const negativeBar = 'bus-bar-negative';
export const isBusBar = (id: string) => id === positiveBar || id === negativeBar;
export const suppliesPower = (d: ProjectDistro) => d.distroLibraryId !== negativeBar;
export const barDefaults: NonNullable<ProjectDistro['busBar']> = {
  terminals: 9, maxVoltage: 48, continuousAmps: 60, terminalAmps: 10,
};

// Project-local templates, never candidates for automatic fused distribution.
export function barProduct(id: string, bar = barDefaults): DistroProduct {
  return {
    id, name: id === positiveBar ? 'Positive bus bar (+)' : 'Negative bus bar (-)',
    supportedVoltages: ([5, 12, 24, 48] as Voltage[]).filter(v => v <= bar.maxVoltage),
    continuousAmps: bar.continuousAmps, inputCount: 1, inputMaxAmps: bar.continuousAmps,
    outputCount: bar.terminals - 1, outputMaxAmps: bar.terminalAmps,
    price: 0, supplierLink: '', verified: false, isCustom: false, notes: 'Unfused. Verify ratings against the installed hardware.',
  };
}
export const barModels = [barProduct(positiveBar), barProduct(negativeBar)];

export function barSettings(d: ProjectDistro) {
  return d.busBar ?? barDefaults;
}

export function barSource(d: ProjectDistro) {
  const bar = barSettings(d);
  return bar.returnPsuId ? `psu:${bar.returnPsuId}` : bar.returnSource;
}

// Keep the original project PSU field so existing diagrams round-trip unchanged.
export function barSourceFields(source?: string) {
  return source?.startsWith('psu:')
    ? { returnPsuId: source.slice(4), returnSource: undefined }
    : { returnPsuId: undefined, returnSource: source };
}

// Preserve the original controller keys and keep a receiver's local GND distinct from its DC input return.
export const pixelGroundKey = (kind: 'controller' | 'receiver', id: string, port: number) => `${kind}-gnd:${port}:${id}`;
const pixelGroundPattern = /^(controller|receiver)-gnd:(\d+):(.+)$/;
export const isPixelGround = (key: string) => pixelGroundPattern.test(key);

export function groundOnlyReturns(bar: NonNullable<ProjectDistro['busBar']>) {
  const grounds = Object.entries(bar.returns ?? {}).filter(([, key]) => isPixelGround(key));
  return grounds.length ? Object.fromEntries(grounds) : undefined;
}

export function trimPixelGrounds(distro: ProjectDistro, valid: (node: string, handle: string) => boolean) {
  const bar = distro.busBar;
  if (!bar?.returns) return distro;
  const entries = Object.entries(bar.returns);
  const kept = entries.filter(([, key]) => {
    const match = pixelGroundPattern.exec(key);
    return !match || valid(`${match[1]}:${match[3]}`, `gnd:${match[2]}`);
  });
  return kept.length === entries.length ? distro : { ...distro, busBar: { ...bar, returns: Object.fromEntries(kept) } };
}

// A load has one return: a numbered bar terminal or a diagram override, not both.
export function returnPatch(project: Project, key: string, source?: string | null, terminal?: { id: string; pin: number }) {
  const dcReturns = { ...project.dcReturns };
  if (source === undefined) delete dcReturns[key];
  else dcReturns[key] = source;
  const distros = project.distros.map(d => {
    if (d.distroLibraryId !== negativeBar) return d;
    const bar = barSettings(d);
    const pin = Object.keys(bar.returns ?? {}).find(p => bar.returns?.[p] === key);
    if (!pin && terminal?.id !== d.id) return d;
    const returns = { ...bar.returns };
    if (pin) delete returns[pin];
    if (terminal?.id === d.id) returns[terminal.pin] = key;
    return { ...d, busBar: { ...bar, returns } };
  });
  return { distros, dcReturns };
}

export function barFeeds(power: PowerPlan) {
  const feeds = new Map<string, { label: string; voltage?: Voltage; runs?: string[]; controllers?: string[]; receivers?: string[] }>();
  for (const p of power.psuInstancePlans) {
    feeds.set(`psu:${p.psu.id}`, {
      label: p.psu.label, voltage: p.product?.voltage, runs: p.directRunIds,
      controllers: p.poweredControllerIds, receivers: p.fedReceiverIds,
    });
  }
  for (const group of power.psuGroups) {
    if (group.powerSupply) feeds.set(`group:${group.groupId}`, {
      label: group.powerSupply.modelNumber, voltage: group.powerSupply.voltage, runs: group.runIds, controllers: group.poweredControllerIds,
    });
  }
  for (const board of power.distroPlans) {
    const d = board.distro;
    if (d.psuProductId && !d.psuInstanceId && board.powerSupply) {
      feeds.set(`dedicated:${d.id}`, { label: `${d.label} PSU`, voltage: board.powerSupply.voltage });
    }
    if (board.product && !isBusBar(d.distroLibraryId)) {
      feeds.set(`distro:${d.id}`, { label: d.label, voltage: (board.powerSupply ?? board.autoPsu?.powerSupply)?.voltage });
    }
  }
  return feeds;
}

export function barBranches(project: Project, power: PowerPlan, bar: ProjectDistro) {
  const branches = new Map<string, { target: string; label: string; amps: number; unverified?: boolean; groundPort?: number }>();
  for (const { kind, board, ports } of pixelGroundBoards(project, power)) {
    const target = `${kind}:${board.id}`;
    const linked = linkedGroundPins(project, target);
    for (let port = 1; port <= ports; port++) {
      if (board.distroGrounds?.[port] || linked.has(port)) continue;
      branches.set(pixelGroundKey(kind, board.id, port), {
        target, label: `${board.label} GND ${port}`, groundPort: port, amps: 0,
      });
    }
  }
  const source = barSource(bar);
  const feed = source && barFeeds(power).get(source);
  if (!feed) return branches;
  function add(target: string, label: string, amps: number, key?: string | number, unverified?: boolean) {
    const input = JSON.stringify([target, key ?? null]);
    const override = project.dcReturns?.[input];
    if (override == null || override === source || override === `distro:${bar.id}`) branches.set(input, {
      target, label: key === undefined ? label : `${label} · injection ${key}`, amps: Math.abs(amps), unverified,
    });
  }
  // Match the resolved positive leads, including controllers with no modeled pixel load.
  for (const id of feed.controllers ?? []) {
    const controller = project.controllers.find(c => c.id === id);
    const load = power.controllerPlans.find(p => p.controller.id === id);
    if (controller) add(`controller:${id}`, controller.label, load?.totalAmps ?? 0, undefined, load?.mixedVoltage);
  }
  for (const id of feed.receivers ?? []) {
    const load = power.receiverPlans.find(p => p.receiver.id === id);
    if (load) add(`receiver:${id}`, load.receiver.label, load.input.amps, undefined, load.mixedVoltage);
  }
  if (source.startsWith('psu:')) {
    const psuId = source.slice(4);
    for (const { decoder, amps } of decoderLoads(power.lightingModules)) {
      if (decoder.psuInstanceId === psuId) add(`decoder:${decoder.id}`, decoder.label, amps, undefined, decoder.voltage !== feed.voltage);
    }
    for (const stage of power.stepDownPlans) {
      if (stage.stepDown.psuInstanceId === psuId) {
        add(`stepDown:${stage.stepDown.id}`, stage.stepDown.label, stage.inputAmps ?? 0, undefined, stage.inputAmps === undefined);
      }
    }
  }
  for (const board of power.distroPlans) {
    const d = board.distro;
    if (d.distroLibraryId === negativeBar) continue;
    const upstream = d.psuInstanceId ? `psu:${d.psuInstanceId}` : board.autoPsu ? `group:${board.autoPsu.groupId}` : `dedicated:${d.id}`;
    // A fused board can return its whole input to a PSU bar, or feed a bar
    // for its own outputs. Never count both paths on the same bar.
    if (upstream === source && board.product && d.distroLibraryId !== positiveBar) {
      add(`distro:${d.id}`, d.label, board.totalAmps, undefined, board.mixedVoltage || board.psuVoltageMismatch);
    }
    if (source !== `distro:${d.id}` && !(d.distroLibraryId === positiveBar && upstream === source)) continue;
    for (const out of board.outputAssignments) {
      const target = out.runId ? `run:${out.runId}` : out.controllerId ? `controller:${out.controllerId}` : `receiver:${out.receiverId}`;
      add(target, `${board.distro.label} +${out.output}`, out.amps, out.injectionKey, out.unverified);
    }
  }
  for (const run of project.runs) {
    if (!feed.runs?.includes(run.id) || run.powerDisconnected || run.distroInstanceId) continue;
    const plan = power.runPowerPlans.find(p => p.runId === run.id);
    if (!plan) continue;
    if (!run.powerFromRunId) add(`run:${run.id}`, run.name, plan.circuit?.input.amps ?? plan.amps, undefined, !plan.circuit);
    for (const key of plan.injection.pointKeys) {
      const tap = plan.circuit?.injections[key];
      add(`run:${run.id}`, run.name, tap?.amps ?? 0, key, !tap);
    }
  }
  return branches;
}

// Return currents are counted at the bar, never added to the PSU load a second time.
export function rateBusBars(project: Project, power: PowerPlan) {
  for (const plan of power.distroPlans) {
    const d = plan.distro;
    if (!isBusBar(d.distroLibraryId)) continue;
    const bar = barSettings(d);
    if (!suppliesPower(d)) {
      plan.voltage = barFeeds(power).get(barSource(d) ?? '')?.voltage;
      const branches = barBranches(project, power, d);
      const pins = Object.entries(bar.returns ?? {});
      const amps = pins.map(([, key]) => branches.get(key)?.amps ?? 0);
      plan.totalAmps = amps.reduce((a, b) => a + b, 0);
      plan.totalWatts = plan.totalAmps * (plan.voltage ?? 0);
      plan.maxEstimatedOutputAmps = Math.max(0, ...amps);
      const linked = linkedGroundPins(project, `distro:${d.id}`);
      plan.outputCountRequired = pins.length + linked.size;
      plan.outputCountExceeded = pins.some(([pin]) => +pin >= bar.terminals) || [...linked.keys()].some(pin => pin >= bar.terminals);
      plan.outputOverloaded = plan.maxEstimatedOutputAmps > bar.terminalAmps;
    }
    const v = plan.powerSupply?.voltage ?? plan.autoPsu?.powerSupply?.voltage ?? plan.voltage;
    plan.inputLimitAmps = Math.min(bar.continuousAmps, v && bar.ratedWatts ? bar.ratedWatts / v : Infinity);
    plan.inputLoadPercent = 100 * plan.totalAmps / plan.inputLimitAmps;
    plan.inputOverloaded = plan.totalAmps > plan.inputLimitAmps + 1e-8;
    if (v && v > bar.maxVoltage) plan.unsupportedVoltage = true;
  }
}
