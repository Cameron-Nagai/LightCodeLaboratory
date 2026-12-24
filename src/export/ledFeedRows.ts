import type { InjectionPointKey, ProjectPlan, RunPowerPlan } from '../engine';
import { runFeedEstimate, runFeedWarning } from '../engine/powerNetwork';
import { formatLength, formatWireGauge } from '../engine/units';
import type { Project, UnitSystem } from '../types/models';

export function ledVoltageSummary(power: RunPowerPlan | undefined, units: UnitSystem): [string, string] {
  if (!power?.circuit) return [power?.noFeed ? 'No feed' : 'Check wiring', '-'];
  const { totalDropVolts, dropPercent } = power.voltageDrop;
  const minimum = power.voltage - totalDropVolts;
  return [
    `${totalDropVolts.toFixed(3)} V (${dropPercent.toFixed(1)}%)`,
    minimum < 0 ? 'Out of range' : `${minimum.toFixed(2)} V at ${formatLength(power.circuit.worstPositionMeters, units)}`,
  ];
}

export function ledFeedRows(project: Project, plan: ProjectPlan, units: UnitSystem): string[][] {
  const byRun = new Map(plan.powerPlan.runPowerPlans.map(power => [power.runId, power]));
  return project.runs.flatMap(run => {
    const power = byRun.get(run.id);
    const row = (label: string, key?: InjectionPointKey): string[] => {
      const feed = power && runFeedEstimate(power, key);
      if (!feed) {
        const status = power?.noFeed ? 'No feed' : !power?.circuit ? 'Check wiring' : 'No cable';
        return [run.name, label, status, '-', '-', '-', '-', power?.circuitWarning ?? ''];
      }
      return [
        run.name, label, `${formatWireGauge(feed.wire.awg)} / ${formatLength(feed.lengthMeters, units)}`,
        `${Math.abs(feed.amps).toFixed(2)} A${feed.amps < 0 ? ' reverse' : ''}`, `${feed.fuse.recommendedAmps} A`,
        `${feed.wire.feedDropVolts.toFixed(3)} V`, feed.endVoltage < 0 ? 'Out of range' : `${feed.endVoltage.toFixed(2)} V`,
        runFeedWarning(power!, feed, project.assumptions.feedDropBudgetRatio) ?? '',
      ];
    };
    const input = run.powerFromRunId ? 'Jumper' : run.feedPosition === 'start' ? 'Input' : `Input (${run.feedPosition})`;
    return [row(input), ...(power?.injection.pointKeys.map((key, i) => row(`Tap at ${formatLength(power.injection.positionsMeters[i], units)}`, key)) ?? [])];
  });
}
