import type { Libraries, Project, ProjectReceiver, Run, Voltage } from '../types/models';
import { explicitPowerNodes, POWER_CAPACITY_EPSILON } from './autoPowerAllocation';
import { autoPsuScope } from './autoPsu';
import type { DataPlan } from './dataPlan';
import { controllerOutputs } from './receivers';
import { recommendWireGauge, type RunPowerPlan } from './powerPlan';
import { WIRE_SPECS } from './constants';
import { DEFAULT_STEP_DOWN_DROP_PERCENT } from './stepDown';

export interface ReceiverPowerSpec {
  /** Physical power-output connectors on the receiver board (P1…Pn). */
  outputs: number;
  /** Safe continuous current per power-output connector (amps). */
  maxAmpsPerOutput: number;
  /** Safe continuous total current across the whole board (amps). */
  maxAmps: number;
  voltages: Voltage[];
}

/**
 * Continuous DC power ratings for built-in long-range receivers. The 7.5 A fuse fitted on
 * R2F-S/R4D-S outputs is NOT a safe continuous rating — use 6 A continuous (2026 guidance).
 * References: R2F-S manual §§5.7/7.1
 * (https://cdn.sanity.io/files/3y31615s/production/998c559b45c755ce42ab64e039e82d319334248e.pdf),
 * R4D-S manual §7.1 (…/3535517b933116f3f9cdde8e9f8a84cd9dc3e66c.pdf),
 * Mk2 receiver manual §§4,7 (…/b5aa5a891c6f9aa1e4aeb76c233354ae96385dd6.pdf).
 * The Mk2 Isolated receiver is distinct hardware with unpublished ratings — intentionally unsupported.
 */
export function receiverPowerSpec(id: string): ReceiverPowerSpec | undefined {
  switch (id) {
    case 'rcvr-advatek-pixlite-r4d-s':
      return { outputs: 4, maxAmpsPerOutput: 6, maxAmps: 24, voltages: [5, 12, 24] };
    case 'rcvr-advatek-pixlite-r2f-s':
      return { outputs: 2, maxAmpsPerOutput: 6, maxAmps: 12, voltages: [5, 12, 24] };
    case 'rcvr-advatek-pixlite-mk2-long-range-receiver':
      // Mk2 manual §§4,7: 7.5 A per output, 15 A total; caution required above 12 V (cooling).
      return { outputs: 2, maxAmpsPerOutput: 7.5, maxAmps: 15, voltages: [5, 12, 24] };
    case 'rcvr-advatek-pixlite-r1f-s':
      return { outputs: 1, maxAmpsPerOutput: 10, maxAmps: 10, voltages: [5, 12, 24, 48] };
    // Falcon smart receivers power every string output (1 power output per data output).
    // Per-output continuous ratings are unconfirmed — 5 A is a conservative estimate;
    // the 30 A board total is the documented input-lug maximum draw.
    case 'rcvr-falcon-srx1-v5':
      return { outputs: 4, maxAmpsPerOutput: 5, maxAmps: 30, voltages: [5, 12] };
    case 'rcvr-falcon-srx2':
      return { outputs: 8, maxAmpsPerOutput: 5, maxAmps: 30, voltages: [5, 12] };
    case 'rcvr-falcon-srx4':
      // SRx4 input configuration is unconfirmed; treat as one 30 A feed until documented.
      return { outputs: 16, maxAmpsPerOutput: 5, maxAmps: 30, voltages: [5, 12] };
    default:
      return undefined;
  }
}

export interface ReceiverPowerOutputPlan {
  /** Physical power connector number (P1…Pn). */
  output: number;
  runIds: string[];
  amps: number;
  watts: number;
}

export interface ReceiverPowerPlan {
  receiver: ProjectReceiver;
  controllerId: string;
  controllerLabel: string;
  spec: ReceiverPowerSpec;
  /** Single shared run voltage; undefined when mixed or unloaded. */
  voltage?: Voltage;
  mixedVoltage: boolean;
  /** Every run powered from this board exactly once, including inherited chain children. */
  runIds: string[];
  outputs: ReceiverPowerOutputPlan[];
  totalAmps: number;
  totalWatts: number;
  /** Board has an effective local DC input (existing source that is itself fed). Finalized by the project plan once supply groups are sized. */
  powered: boolean;
  stepDownId?: string;
  stepDownWire?: ReturnType<typeof sizeReceiverFeed>;
  /** Voltage of the board's resolved supply input, when known. */
  inputVoltage?: Voltage;
  outputOverloaded: boolean;
  overloaded: boolean;
}

export function sizeReceiverFeed(project: Project, stageId: string, receiverId: string, voltage: Voltage, amps: number) {
  const cableId = JSON.stringify([`stepDown:${stageId}`, `receiver:${receiverId}`, 'power', null]);
  const length = project.cableLengthsMeters?.[cableId];
  const manual = project.cableGauges?.[cableId];
  const limitPercent = project.assumptions.autoStepDown?.maxVoltageDropPercent ?? DEFAULT_STEP_DOWN_DROP_PERCENT;
  const budget = voltage * limitPercent / 100;
  const recommendation = length !== undefined && amps > 0 ? recommendWireGauge(amps, length, voltage, budget) : undefined;
  const autoAwg = recommendation?.exceedsMaxGauge ? undefined : recommendation?.awg;
  const awg = manual ?? autoAwg;
  const spec = WIRE_SPECS.find(w => w.awg === awg);
  const drop = spec && length !== undefined && amps > 0 ? 2 * length * amps * spec.ohmsPerMeter : undefined;
  const warning = manual && !spec ? 'Manual gauge is outside the wire table; verify its rating.'
    : spec && amps > spec.ampacityAmps ? 'Current exceeds the selected wire rating.'
    : drop !== undefined && drop > budget ? 'Voltage drop exceeds the project limit.'
    : !manual && recommendation?.exceedsMaxGauge ? 'No listed gauge meets both limits, including 8 AWG.' : undefined;
  return { awg, autoAwg, amps, limitPercent, drop, dropPercent: drop === undefined ? undefined : drop * 100 / voltage, warning };
}

/** Expose planned feeds to diagram views without pinning them in the saved project. */
export function receiverFedRuns(runs: Run[], plans: ReceiverPowerPlan[]): Run[] {
  const feeds = new Map<string, { powerReceiverId: string; receiverPowerOutput: number }>();
  for (const plan of plans) {
    if (!plan.stepDownId) continue;
    for (const output of plan.outputs) {
      for (const id of output.runIds) feeds.set(id, { powerReceiverId: plan.receiver.id, receiverPowerOutput: output.output });
    }
  }
  return runs.map(run => {
    const feed = feeds.get(run.id);
    return feed && !run.powerFromRunId ? { ...run, ...feed } : run;
  });
}

/** Match automatic power to the receiver's physical connector, reserving explicit loads first. */
export function withReceiverFeeds(project: Project, libraries: Libraries, data: DataPlan, loads: RunPowerPlan[], roots: Map<string, string>) {
  const branches = new Map<string, RunPowerPlan[][]>();
  const step = project.assumptions.autoStepDown;
  if (!step?.enabled || project.assumptions.autoPsuEnabled === false) return { project, branches };
  const pinned = explicitPowerNodes(project);
  const perRun = autoPsuScope(project) === 'perRun';
  const boards = new Map(calculateReceiverPowerPlans(project, libraries, loads).map(plan => [plan.receiver.id, plan]));
  const outputs = new Map(project.controllers.map(c => [c.id, controllerOutputs(c, libraries)]));
  const runs = new Map(project.runs.map(run => [run.id, run]));
  const chains = new Map<string, RunPowerPlan[]>();
  for (const load of loads) {
    const root = roots.get(load.runId) ?? load.runId;
    const chain = chains.get(root) ?? [];
    chain.push(load);
    chains.set(root, chain);
  }
  const voltage = new Map(loads.map(load => [load.runId, load.voltage]));
  const feeds = new Map<string, Pick<Run, 'powerReceiverId' | 'receiverPowerOutput'>>();
  for (const port of data.portUsage) {
    const ports = outputs.get(port.controllerId);
    const pin = ports?.find(candidate => candidate.port === port.port);
    if (!pin?.receiver || !ports || !port.runIds.length) continue;
    const board = pin.receiver;
    const plan = boards.get(board.id);
    if (!plan || board.powerPsuInstanceId || board.powerDistroInstanceId || board.psuOutput !== undefined
      || board.distroOutput !== undefined || pinned.has(`receiver:${board.id}`) || plan.mixedVoltage
      || !plan.spec.voltages.includes(step.outputVoltage) || (plan.voltage && plan.voltage !== step.outputVoltage)) continue;
    // Expanded data ports can share a single fused connector (e.g. R2F-S D1/D2 on P1).
    const count = ports.filter(p => p.receiver?.id === board.id).length;
    const output = Math.ceil(pin.output / Math.max(1, Math.round(count / plan.spec.outputs)));
    if (output > plan.spec.outputs) continue;
    const connector = plan.outputs.find(p => p.output === output) ?? { output, amps: 0, watts: 0, runIds: [] };
    if (!plan.outputs.includes(connector)) plan.outputs.push(connector);
    for (const id of port.runIds) {
      const run = runs.get(id);
      if (!run || run.powerFromRunId || run.powerDisconnected || run.powerReceiverId || run.powerControllerId
        || run.powerStepDownId || run.psuInstanceId || run.distroInstanceId || run.psuGroupId || (perRun && run.preferredPsuId)
        || run.psuOutput !== undefined || run.distroOutput !== undefined || run.receiverPowerOutput !== undefined
        || run.controllerPowerOutput !== undefined || run.powerInputAtInjection || voltage.get(id) !== step.outputVoltage) continue;
      const chain = chains.get(id) ?? [];
      const demand = chain.reduce((sum, load) => sum + load.amps, 0);
      if (chain.some(load => pinned.has(`run:${load.runId}`) || Object.keys(runs.get(load.runId)?.injectionOutputs ?? {}).length)) continue;
      // A receiver's fuse is not a distribution bus. Keep the entire chain on
      // the converter side when it needs a separate branch or explicit taps.
      if (connector.amps + demand > plan.spec.maxAmpsPerOutput + POWER_CAPACITY_EPSILON
        || plan.totalAmps + demand > plan.spec.maxAmps + POWER_CAPACITY_EPSILON
        || (plan.totalAmps + demand) * step.outputVoltage > step.ratedOutputWatts + POWER_CAPACITY_EPSILON
        || chain.some(load => runs.get(load.runId)?.manualInjectionPositionsMeters?.length)) {
        const direct = branches.get(board.id) ?? [];
        direct.push(chain);
        branches.set(board.id, direct);
        continue;
      }
      connector.amps += demand;
      plan.totalAmps += demand;
      feeds.set(id, { powerReceiverId: board.id, receiverPowerOutput: output });
    }
  }
  if (!feeds.size) return { project, branches };
  const planned = project.runs.map(run => {
    const feed = feeds.get(roots.get(run.id) ?? run.id);
    return feed ? { ...run, ...feed } : run;
  });
  return { project: { ...project, runs: planned }, branches };
}

/**
 * Physical power-output usage of receiver boards. Runs are grouped by physical connector
 * and summed at full plan current — injection suggestions do not reduce connector load
 * because all current passes through the board unless an external supply is explicitly
 * modeled. Receiver logic current draw is not estimated; verify extra headroom.
 */
export function calculateReceiverPowerPlans(project: Project, libraries: Libraries, runPowerPlans: RunPowerPlan[]): ReceiverPowerPlan[] {
  void libraries;
  const powerByRun = new Map(runPowerPlans.map((plan) => [plan.runId, plan]));
  const plans: ReceiverPowerPlan[] = [];
  for (const controller of project.controllers) {
    for (const receiver of controller.receivers ?? []) {
      const spec = receiverPowerSpec(receiver.receiverProductId);
      if (!spec) continue;
      const fedRuns = project.runs.filter((run) => run.powerReceiverId === receiver.id);
      const byOutput = new Map<number, RunPowerPlan[]>();
      const voltages = new Set<Voltage>();
      let totalAmps = 0;
      let totalWatts = 0;
      for (const run of fedRuns) {
        const plan = powerByRun.get(run.id);
        if (!plan) continue;
        const output = run.receiverPowerOutput ?? 1;
        const list = byOutput.get(output) ?? [];
        list.push(plan);
        byOutput.set(output, list);
        voltages.add(plan.voltage);
        totalAmps += plan.amps;
        totalWatts += plan.watts;
      }
      const outputs: ReceiverPowerOutputPlan[] = [...byOutput.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([output, outputPlans]) => ({
          output,
          runIds: outputPlans.map((plan) => plan.runId),
          amps: outputPlans.reduce((sum, plan) => sum + plan.amps, 0),
          watts: outputPlans.reduce((sum, plan) => sum + plan.watts, 0),
        }));
      plans.push({
        receiver,
        controllerId: controller.id,
        controllerLabel: controller.label,
        spec,
        voltage: voltages.size === 1 ? [...voltages][0] : undefined,
        mixedVoltage: voltages.size > 1,
        runIds: fedRuns.map((run) => run.id),
        outputs,
        totalAmps,
        totalWatts,
        powered: Boolean(receiver.powerPsuInstanceId || receiver.powerDistroInstanceId),
        outputOverloaded: outputs.some((output) => output.amps > spec.maxAmpsPerOutput),
        overloaded: totalAmps > spec.maxAmps,
      });
    }
  }
  return plans;
}
