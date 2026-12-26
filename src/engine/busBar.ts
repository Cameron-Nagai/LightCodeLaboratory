import type { DistroProduct, Project, ProjectDistro, Voltage } from '../types/models';
import type { DistroPlan, RunPowerPlan } from './powerPlan';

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

export function barBranches(project: Project, boards: DistroPlan[], runs: RunPowerPlan[], psuId: string) {
  const branches = new Map<string, { label: string; amps: number; unverified?: boolean }>();
  if (!psuId || !project.psus.some(p => p.id === psuId)) return branches;
  function add(target: string, label: string, amps: number, key?: string | number, unverified?: boolean) {
    const input = JSON.stringify([target, key ?? null]);
    if (project.dcReturns?.[input] === undefined) branches.set(input, {
      label: key === undefined ? label : `${label} · injection ${key}`, amps: Math.abs(amps), unverified,
    });
  }
  for (const board of boards) {
    if (board.distro.distroLibraryId !== positiveBar || board.distro.psuInstanceId !== psuId) continue;
    for (const out of board.outputAssignments) {
      const target = out.runId ? `run:${out.runId}` : out.controllerId ? `controller:${out.controllerId}` : `receiver:${out.receiverId}`;
      add(target, `${board.distro.label} +${out.output}`, out.amps, out.injectionKey, out.unverified);
    }
  }
  for (const run of project.runs) {
    if (run.psuInstanceId !== psuId || run.powerDisconnected || run.distroInstanceId) continue;
    const plan = runs.find(p => p.runId === run.id);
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
export function rateBusBars(project: Project, boards: DistroPlan[], runs: RunPowerPlan[]) {
  for (const plan of boards) {
    const d = plan.distro;
    if (!isBusBar(d.distroLibraryId)) continue;
    const bar = barSettings(d);
    const v = plan.powerSupply?.voltage ?? plan.autoPsu?.powerSupply?.voltage ?? plan.voltage;
    if (!suppliesPower(d)) {
      const branches = barBranches(project, boards, runs, bar.returnPsuId ?? '');
      const pins = Object.entries(bar.returns ?? {});
      const amps = pins.map(([, key]) => branches.get(key)?.amps ?? 0);
      plan.totalAmps = amps.reduce((a, b) => a + b, 0);
      plan.totalWatts = plan.totalAmps * (v ?? 0);
      plan.maxEstimatedOutputAmps = Math.max(0, ...amps);
      plan.outputCountRequired = pins.length;
      plan.outputCountExceeded = pins.some(([pin]) => +pin >= bar.terminals);
      plan.outputOverloaded = plan.maxEstimatedOutputAmps > bar.terminalAmps;
    }
    plan.inputLimitAmps = Math.min(bar.continuousAmps, v && bar.ratedWatts ? bar.ratedWatts / v : Infinity);
    plan.inputLoadPercent = 100 * plan.totalAmps / plan.inputLimitAmps;
    plan.inputOverloaded = plan.totalAmps > plan.inputLimitAmps + 1e-8;
    if (v && v > bar.maxVoltage) plan.unsupportedVoltage = true;
  }
}
