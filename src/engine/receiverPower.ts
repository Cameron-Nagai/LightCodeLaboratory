import type { Libraries, Project, ProjectReceiver, Voltage } from '../types/models';
import type { RunPowerPlan } from './powerPlan';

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
  /** Voltage of the board's resolved supply input, when known. */
  inputVoltage?: Voltage;
  outputOverloaded: boolean;
  overloaded: boolean;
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
