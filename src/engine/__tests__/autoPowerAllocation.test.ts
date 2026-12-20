import { describe, expect, it } from 'vitest';
import type { ProjectDistro, Run } from '../../types/models';
import { DEFAULT_ASSUMPTIONS } from '../constants';
import { calculateProjectPlan } from '../index';
import { setMainSource } from '../mains';
import { distroProduct, ledProduct, psuProduct, testLibraries, testProject, testRun } from './helpers';

const psu = psuProduct({ id: 'psu-300', voltage: 12, wattage: 300, modelNumber: 'LED-DRJ-300-12' });
const board: ProjectDistro = { id: 'board', label: 'Distro 1', distroLibraryId: 'distro-1', autoSupply: { groupId: 'voltage:12', voltage: 12 } };
const libraries = testLibraries({ powerSupplies: [psu], distros: [distroProduct()], leds: [ledProduct({ voltage: 12 })] });
const assumptions = { ...DEFAULT_ASSUMPTIONS, autoPsuScope: 'global' as const, preferredPsuId: psu.id };
function run(id: string, watts: number, patch: Partial<Run> = {}) {
  return testRun({ id, name: id, distroInstanceId: board.id, inputMode: 'pixels', pixelCount: 100, feedWireLengthMeters: 0,
    wattageMode: 'custom', customWattsPerPixel: watts / 100, injectionModeOverride: 'manual', ...patch });
}

describe('physical automatic PSU allocation', () => {
  it('overrides only the selected split PSU and warns instead of silently repacking it', () => {
    const runs = Array.from({ length: 10 }, (_, i) => run(`run-${i}`, 32.16));
    const project = testProject({ distros: [board], runs, assumptions, controllers: [] });
    const small = { ...psu, id: 'small', wattage: 50 };
    const products = { ...libraries, powerSupplies: [psu, small] };
    const groups = () => calculateProjectPlan(project, products).powerPlan.psuGroups;
    const original = groups();
    expect(original).toHaveLength(2);
    project.autoPsuOverrides = { [`group:${original[1].groupId}`]: small.id };
    const result = groups();
    expect(result[0]).toEqual(original[0]);
    expect(result[1]).toMatchObject({ powerSupply: small, overloaded: true, runIds: original[1].runIds });
    delete project.autoPsuOverrides;
    expect(groups()).toEqual(original);
  });

  it('splits 321.6 W across two independently supplied distros, with no duplicate loads or purchases', () => {
    const runs = Array.from({ length: 10 }, (_, i) => run(`run-${i + 1}`, 32.16));
    const [controller] = testProject().controllers;
    const project = testProject({ distros: [board], runs, assumptions, controllers: [{ ...controller, powerDistroInstanceId: board.id, distroOutput: 12 }] });
    const plan = calculateProjectPlan(project, libraries);
    const { psuGroups, distroPlans, mains } = plan.powerPlan;
    expect(psuGroups).toHaveLength(2);
    expect(distroPlans).toHaveLength(2);
    expect(psuGroups.map(({ count }) => count)).toEqual([1, 1]);
    expect(psuGroups.every((group) => group.powerSupply?.id === psu.id && group.groupWatts <= 240 && !group.overloaded)).toBe(true);
    expect(new Set(psuGroups.map(({ groupId }) => groupId)).size).toBe(2);
    expect(psuGroups.map(({ fedDistroIds }) => fedDistroIds)).toEqual(distroPlans.map(({ distro }) => [distro.id]));
    expect(distroPlans[1].autoSplitFrom).toBe(board.id);
    expect(distroPlans[0].outputAssignments).toContainEqual(expect.objectContaining({ controllerId: controller.id, output: 12 }));
    expect(distroPlans[1].poweredControllerIds).toEqual([]);
    expect(distroPlans.flatMap(({ runIds }) => runIds).sort()).toEqual(runs.map(({ id }) => id).sort());
    for (const distro of distroPlans) {
      expect(distro.outputAssignments.filter(({ kind }) => kind === 'primary').map(({ runId }) => runId)).toEqual(distro.runIds);
      expect(distro.totalWatts).toBeCloseTo(distro.runIds.length * 32.16);
    }
    expect(mains.feeds.map(({ key }) => key)).toEqual(psuGroups.map(({ groupId }) => groupId));
    expect(mains.feeds.reduce((sum, feed) => sum + feed.dcWatts, 0)).toBeCloseTo(321.6);
    expect(plan.bom.lines.find((line) => line.id === `psu:${psu.id}`)?.quantity).toBe(2);
    expect(plan.bom.lines.find((line) => line.id === 'distro:distro-1')?.quantity).toBe(2);
    expect(plan.validationIssues.some(({ code }) => code === 'distro-single-psu-overload' || code === 'multiple-distro-power-sources')).toBe(false);
    expect(plan.commonGround.groups.some(({ psuSourceIds }) => psuSourceIds.length === 2)).toBe(true);
    expect(project.distros).toEqual([board]);
    expect(project.runs.every(({ distroInstanceId }) => distroInstanceId === board.id)).toBe(true);
    expect(calculateProjectPlan(project, libraries).powerPlan.psuGroups.map(({ groupId }) => groupId)).toEqual(psuGroups.map(({ groupId }) => groupId));
  });

  it('keeps a DC power chain and its injection points together, and leaves pinned loads on the original board', () => {
    const runs = [
      run('pin', 100, { distroOutput: 8 }),
      run('root', 100, { manualInjectionPositionsMeters: [0.5] }),
      run('child', 90, { distroInstanceId: undefined, powerFromRunId: 'root', manualInjectionPositionsMeters: [0.5] }),
    ];
    const project = testProject({ controllers: [], distros: [board], runs, assumptions });
    // The downstream tap carries more than half of the load, even on its own board.
    const rejected = calculateProjectPlan(project, libraries);
    expect(rejected.powerPlan.distroPlans).toHaveLength(1);
    expect(rejected.powerPlan.distroPlans[0].maxEstimatedOutputAmps).toBeCloseTo(10.8375, 6);
    expect(rejected.powerPlan.distroPlans[0].outputOverloaded).toBe(true);
    expect(rejected.validationIssues).toContainEqual(expect.objectContaining({ code: 'distro-output-overload', distroId: board.id }));
    const { powerPlan } = calculateProjectPlan(project, { ...libraries, distros: [distroProduct({ outputMaxAmps: 12 })] });
    expect(powerPlan.distroPlans).toHaveLength(2);
    const [original, split] = powerPlan.distroPlans;
    expect(original.outputAssignments).toMatchObject([{ runId: 'pin', output: 8 }]);
    expect(split.runIds).toEqual(['root', 'child']);
    expect(split.outputAssignments.map(({ runId, kind }) => [runId, kind])).toEqual([['root', 'primary'], ['root', 'injection'], ['child', 'injection']]);
  });

  it('rates the distro using just the connected pair of feeds', () => {
    const project = testProject({
      controllers: [], distros: [board], assumptions, runs: [run('dual', 144, { manualInjectionPositionsMeters: [5] })],
    });
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.powerPlan.distroPlans[0].maxEstimatedOutputAmps).toBeCloseTo(6);
    expect(plan.powerPlan.distroPlans[0].outputOverloaded).toBe(false);
    expect(plan.powerPlan.distroPlans[0].totalAmps).toBeCloseTo(12);
    expect(plan.validationIssues.some((issue) => issue.code === 'distro-output-overload' || issue.code.startsWith('power-feed-loss'))).toBe(false);
  });

  it('warns for an oversized indivisible board instead of paralleling supplies or splitting the run', () => {
    const project = testProject({ controllers: [], assumptions, distros: [board], runs: [run('long', 321.6)] });
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.powerPlan.distroPlans).toHaveLength(1);
    expect(plan.powerPlan.psuGroups).toHaveLength(1);
    expect(plan.powerPlan.psuGroups[0]).toMatchObject({ count: 1, overloaded: true, fedDistroIds: [board.id] });
    expect(plan.validationIssues).toContainEqual(expect.objectContaining({ severity: 'error', code: 'distro-single-psu-overload', distroId: board.id }));
  });

  it('honors a legacy mains disconnect and lets each physical module be switched independently', () => {
    const runs = Array.from({ length: 10 }, (_, i) => run(`run-${i + 1}`, 32.16));
    const project = testProject({ controllers: [], distros: [board], runs, assumptions });
    const off = { ...project, disconnectedMains: ['voltage:12'] };
    const feeds = (p: typeof project) => calculateProjectPlan(p, libraries).powerPlan.mains.feeds;
    const [first, second] = feeds(off);
    expect([first.mainId, second.mainId]).toEqual([undefined, undefined]);
    const childOn = { ...off, ...setMainSource(off, second.key, 'auto', feeds(off)) };
    expect(feeds(childOn).map(({ mainId }) => mainId)).toEqual([undefined, 'ac']);
    const firstOff = { ...project, ...setMainSource(project, first.key, 'off', feeds(project)) };
    expect(feeds(firstOff).map(({ mainId }) => mainId)).toEqual([undefined, 'ac']);
  });

  it.each([
    { code: 'distro-auto-supply-voltage-mismatch', extra: [] },
    { code: 'mixed-voltage-distro', extra: [run('twelve', 32.16)] },
  ])('leaves the invalid board unfed ($code) without losing matching loads', ({ code, extra }) => {
    const project = testProject({ controllers: [], distros: [board], assumptions, runs: [
      run('five', 20, { voltageOverride: 5 }), ...extra, run('direct', 30, { distroInstanceId: undefined }),
    ] });
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.powerPlan.psuGroups).toMatchObject([{ runIds: ['direct'], fedDistroIds: [], powerSupply: { id: psu.id } }]);
    expect(plan.powerPlan.mains.feeds[0].runIds).toEqual(['direct']);
    expect(plan.validationIssues).toContainEqual(expect.objectContaining({ code, distroId: board.id, severity: 'error' }));
  });

  it('reports conflicting stored distro sources while drawing from only the existing physical instance', () => {
    const project = testProject({ controllers: [], assumptions, psus: [{ id: 'manual', label: 'Manual PSU', psuProductId: psu.id }],
      distros: [{ ...board, psuInstanceId: 'manual', psuProductId: psu.id }], runs: [run('light', 30)] });
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.powerPlan.psuInstancePlans[0].fedDistroIds).toEqual([board.id]);
    expect(plan.powerPlan.psuGroups).toEqual([]);
    expect(plan.powerPlan.mains.feeds.map(({ key }) => key)).toEqual(['instance:manual']);
    expect(plan.validationIssues).toContainEqual(expect.objectContaining({ severity: 'error', code: 'multiple-distro-power-sources', distroId: board.id }));
  });
});
