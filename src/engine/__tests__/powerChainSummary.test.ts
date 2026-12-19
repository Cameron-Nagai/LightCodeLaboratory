import { describe, expect, it } from 'vitest';
import { calculateProjectPlan } from '../index';
import { buildPowerChainGroups } from '../powerChainSummary';
import { ledProduct, psuProduct, testLibraries, testProject, testRun } from './helpers';
import type { Project } from '../../types/models';

function chainPlan(project: Project) {
  const libraries = testLibraries({
    leds: [ledProduct(), ledProduct({ id: 'led-12v', voltage: 12 })],
    powerSupplies: [psuProduct(), psuProduct({ id: 'supply-12', voltage: 12, wattage: 300 })],
  });
  const plan = calculateProjectPlan(project, libraries);
  const groups = buildPowerChainGroups(project.runs, plan.powerPlan.runPowerPlans, plan.runLoads, libraries.leds);
  return { plan, groups };
}

describe('buildPowerChainGroups', () => {
  it('protects the 10.21 A chain input with 15 A wire but calculates drop at load current', () => {
    const project = testProject({
      runs: [1, 2, 3].map(i => testRun({
        id: `ring-${i}`, powerFromRunId: i > 1 ? `ring-${i - 1}` : undefined,
        ledProductId: 'led-12v', inputMode: 'pixels', pixelCount: 100,
        wattageMode: 'custom', customWattsPerPixel: 0.4084, feedWireLengthMeters: 3.048,
        injectionModeOverride: 'manual',
      })),
    });
    project.assumptions.voltageDropLimitPercent = 10;
    project.assumptions.feedDropBudgetRatio = 0.75;
    const { plan, groups } = chainPlan(project);
    expect(groups[0].summary!.inputAmps).toBeCloseTo(10.21);
    expect(groups[0].summary).toMatchObject({ feedWireAwg: 14, fuse: { recommendedAmps: 15, exceedsWireAmpacity: false } });
    expect(plan.powerPlan.runPowerPlans[0].voltageDrop.feedDropVolts).toBeCloseTo(0.516, 3);
    expect(plan.validationIssues.some(issue => issue.code === 'fuse-exceeds-wire-ampacity')).toBe(false);

    project.runs[0].feedWireGaugeAwg = 16;
    const manual = chainPlan(project);
    expect(manual.groups[0].summary!.feedWireAwg).toBe(16);
    expect(manual.plan.validationIssues).toContainEqual(expect.objectContaining({
      code: 'fuse-exceeds-wire-ampacity',
      runId: 'ring-1',
      explanation: expect.stringContaining('16 AWG'),
    }));
    expect(manual.plan.validationIssues.find(issue => issue.code === 'fuse-exceeds-wire-ampacity')?.explanation).toMatch(/overload above the wire's ampacity may heat the wire before the fuse opens/i);
    expect(manual.plan.validationIssues.find(issue => issue.code === 'fuse-exceeds-wire-ampacity')?.explanation).toContain('10.21 A × 1.25 = 12.76 A');
    expect(manual.plan.validationIssues.find(issue => issue.code === 'fuse-exceeds-wire-ampacity')?.explanation).toContain('16 AWG is 13 A');
  });

  it('groups a shuffled same-voltage chain in upstream order at its first occurrence', () => {
    const project = testProject({
      runs: [
        testRun({ id: 'run-b', name: 'B', lengthMeters: 1, powerFromRunId: 'run-a' }),
        testRun({ id: 'run-x', name: 'Unrelated' }),
        testRun({ id: 'run-a', name: 'A', lengthMeters: 1 }),
        testRun({ id: 'run-c', name: 'C', lengthMeters: 1, powerFromRunId: 'run-b' }),
      ],
    });
    const { plan, groups } = chainPlan(project);
    expect(groups).toHaveLength(2);
    const [chainGroup, singleton] = groups;
    expect(chainGroup.members.map(({ run }) => run.id)).toEqual(['run-a', 'run-b', 'run-c']);
    expect(singleton.members.map(({ run }) => run.id)).toEqual(['run-x']);
    expect(singleton.summary).toBeUndefined();

    const summary = chainGroup.summary!;
    const powerById = new Map(plan.powerPlan.runPowerPlans.map((power) => [power.runId, power]));
    const memberPowers = ['run-a', 'run-b', 'run-c'].map((id) => powerById.get(id)!);
    expect(summary.voltage).toBe(5);
    expect(summary.watts).toBeCloseTo(memberPowers.reduce((sum, power) => sum + power.watts, 0), 6);
    expect(summary.amps).toBeCloseTo(memberPowers.reduce((sum, power) => sum + power.amps, 0), 6);
    // The input fuse is the root run's fuse, not a sum of member fuses.
    expect(summary.fuse).toEqual(powerById.get('run-a')!.fuse);
    expect(summary.feedDropVolts).toBeCloseTo(memberPowers.reduce((sum, power) => sum + power.voltageDrop.feedDropVolts, 0), 6);
    // Three identical end-fed strips with no taps: each strip's own drop (0.5·I·R·L)
    // plus pass-through current over the full strip — 9× one member's local drop.
    expect(summary.seriesStripDropVolts).toBeCloseTo(9 * 0.5 * 3.6 * 0.02, 6);
    expect(summary.tapCount).toBe(0);
    expect(summary.stripCount).toBe(3);
  });

  it('flags combined drop against the root limit', () => {
    const project = testProject({
      runs: [
        testRun({ id: 'run-a', lengthMeters: 5, injectionModeOverride: 'manual' }),
        testRun({ id: 'run-b', lengthMeters: 5, powerFromRunId: 'run-a', injectionModeOverride: 'manual' }),
        testRun({ id: 'run-c', lengthMeters: 5, powerFromRunId: 'run-b', injectionModeOverride: 'manual' }),
      ],
    });
    const { groups } = chainPlan(project);
    const summary = groups[0].summary!;
    expect(summary.totalDropVolts).toBeCloseTo(summary.feedDropVolts + summary.seriesStripDropVolts, 6);
    expect(summary.totalDropVolts).toBeGreaterThan(summary.limitVolts);
    expect(summary.exceedsLimit).toBe(true);
  });

  it('sums tap counts and distinguishes chain input amps from summed load amps', () => {
    const project = testProject({
      runs: [
        testRun({ id: 'run-a', lengthMeters: 5, manualInjectionPositionsMeters: [2.5] }),
        testRun({ id: 'run-b', lengthMeters: 5, powerFromRunId: 'run-a' }),
      ],
    });
    const { plan, groups } = chainPlan(project);
    const summary = groups[0].summary!;
    const root = plan.powerPlan.runPowerPlans.find((power) => power.runId === 'run-a')!;
    const memberTaps = plan.powerPlan.runPowerPlans
      .filter((power) => ['run-a', 'run-b'].includes(power.runId))
      .reduce((sum, power) => sum + power.injection.injectionCount, 0);
    expect(summary.tapCount).toBe(memberTaps);
    expect(summary.tapCount).toBeGreaterThan(0);
    expect(root.injection.injectionCount).toBeGreaterThan(0);
    expect(summary.inputAmps).toBeCloseTo(root.chainInputAmps!, 6);
    expect(summary.inputAmps).toBeLessThan(summary.amps);
  });

  it('does not group data-only, conflicting, or voltage-mismatched links', () => {
    const project = testProject({
      runs: [
        testRun({ id: 'data-a' }),
        testRun({ id: 'data-b', dataFromRunId: 'data-a' }),
        testRun({ id: 'conflict-a' }),
        testRun({ id: 'conflict-b', powerFromRunId: 'conflict-a', powerDisconnected: true }),
        testRun({ id: 'v5', ledProductId: 'led-1' }),
        testRun({ id: 'v12', ledProductId: 'led-12v', powerFromRunId: 'v5' }),
      ],
    });
    const { groups } = chainPlan(project);
    expect(groups.every((group) => group.summary === undefined)).toBe(true);
    expect(groups).toHaveLength(6);
  });
});
