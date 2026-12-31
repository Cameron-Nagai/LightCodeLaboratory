import type { ControllerPixelPowerSpec, ControllerProduct, Libraries, Project, ProjectController, ReceiverProduct, Voltage } from '../types/models';
import type { RunPowerPlan } from './powerPlan';

const pixelSignalGroundModels = new Set([
  'ctrl-advatek-pixlite-a4-s-mk3',
  'ctrl-advatek-pixlite-e4-s-mk3',
  'ctrl-advatek-pixlite-e16-s-mk3',
]);

/** Physical GND pins include signal-only boards and never double in expanded DATA mode. */
export function pixelGroundPortCount(product: ControllerProduct | ReceiverProduct | undefined): number {
  if (!product) return 0;
  if ('maxPixelsPerOutput' in product) return product.pixelGroundPorts ?? 0;
  return product.pixelPower?.outputs || (pixelSignalGroundModels.has(product.id) ? product.ports : 0);
}

export interface ControllerPowerOutputPlan {
  output: number;
  runIds: string[];
  amps: number;
  watts: number;
}

export interface ControllerPowerPlan {
  controller: ProjectController;
  spec: ControllerPixelPowerSpec;
  outputs: ControllerPowerOutputPlan[];
  runIds: string[];
  voltage?: Voltage;
  mixedVoltage: boolean;
  totalAmps: number;
  totalWatts: number;
  powered: boolean;
  inputVoltage?: Voltage;
}

/**
 * Physical fused pixel-power usage of direct controller boards. Every fed run is summed
 * exactly once at full plan load; chained children contribute their own load through the
 * root connector because inheritance copies this source onto them. Controller logic draw
 * is not estimated. Injection suggestions do not reduce connector load here because the
 * controller connector is the power source rather than a separate injection supply.
 */
export function calculateControllerPowerPlans(project: Project, libraries: Libraries, runPowerPlans: RunPowerPlan[]): ControllerPowerPlan[] {
  const powerByRun = new Map(runPowerPlans.map((plan) => [plan.runId, plan]));
  const plans: ControllerPowerPlan[] = [];
  for (const controller of project.controllers) {
    const product = libraries.controllers.find((candidate) => candidate.id === controller.controllerLibraryId);
    const spec = product?.pixelPower;
    if (!spec || spec.outputs <= 0) continue;
    const fedRuns = project.runs.filter((run) => {
      const output = run.controllerPowerOutput ?? 1;
      return run.powerControllerId === controller.id && Number.isInteger(output) && output >= 1 && output <= spec.outputs;
    });
    const byOutput = new Map<number, RunPowerPlan[]>();
    const voltages = new Set<Voltage>();
    let totalAmps = 0;
    let totalWatts = 0;
    for (const run of fedRuns) {
      const plan = powerByRun.get(run.id);
      if (!plan) continue;
      const output = run.controllerPowerOutput ?? 1;
      const list = byOutput.get(output) ?? [];
      list.push(plan);
      byOutput.set(output, list);
      voltages.add(plan.voltage);
      totalAmps += plan.amps;
      totalWatts += plan.watts;
    }
    const outputs: ControllerPowerOutputPlan[] = [...byOutput.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([output, outputPlans]) => ({
        output,
        runIds: outputPlans.map((plan) => plan.runId),
        amps: outputPlans.reduce((sum, plan) => sum + plan.amps, 0),
        watts: outputPlans.reduce((sum, plan) => sum + plan.watts, 0),
      }));
    plans.push({
      controller,
      spec,
      outputs,
      runIds: fedRuns.map((run) => run.id),
      voltage: voltages.size === 1 ? [...voltages][0] : undefined,
      mixedVoltage: voltages.size > 1,
      totalAmps,
      totalWatts,
      powered: false,
      inputVoltage: undefined,
    });
  }
  return plans;
}
