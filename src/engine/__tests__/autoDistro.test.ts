import { describe, expect, it } from 'vitest';
import type { Run } from '../../types/models';
import { DEFAULT_ASSUMPTIONS } from '../constants';
import { calculateProjectPlan } from '../index';
import { applyDistroAssignments, planAutoDistroAssignments } from '../autoDistro';
import { editorGraph, nodeId } from '../../components/diagram/editorGraph';
import { distroProduct, ledProduct, psuProduct, testLibraries, testProject, testRun } from './helpers';

const supply = psuProduct({ id: 'psu-300', voltage: 12, wattage: 300 });
const libraries = testLibraries({ leds: [ledProduct({ voltage: 12 })], powerSupplies: [supply], distros: [distroProduct()] });
const assumptions = { ...DEFAULT_ASSUMPTIONS, autoPsuEnabled: false };
const psu = (id: string, psuProductId = supply.id) => ({ id, label: id, psuProductId });
const distro = (id: string, psuInstanceId: string) => ({ id, label: id, distroLibraryId: 'distro-1', psuInstanceId });
function run(id: string, watts: number, patch: Partial<Run> = {}) {
  return testRun({ id, name: id, inputMode: 'pixels', pixelCount: 100, feedWireLengthMeters: 0, wattageMode: 'custom', customWattsPerPixel: watts / 100, injectionModeOverride: 'manual', ...patch });
}

describe('auto-assign strips to distros', () => {
  it('fills independent powered boards without moving pinned or disconnected wiring', () => {
    const project = testProject({
      controllers: [], assumptions,
      psus: [psu('s1'), psu('s2')],
      distros: [distro('d1', 's1'), distro('d2', 's2')],
      runs: [
        run('fixed', 32.16, { distroInstanceId: 'd1', distroOutput: 12 }),
        ...Array.from({ length: 9 }, (_, i) => run(`strip-${i}`, 32.16, i === 1 ? { dataFromRunId: 'strip-0' } : {})),
        run('wrong-voltage', 32.16, { voltageOverride: 5 }),
        run('off', 32.16, { powerDisconnected: true }),
      ],
    });
    const plan = calculateProjectPlan(project, libraries);
    const preview = planAutoDistroAssignments(project, plan.powerPlan, libraries);
    expect(preview.eligibleRunCount).toBe(10);
    expect(preview.distroByRun.size).toBe(9);
    const chosen = [...preview.distroByRun.values()];
    expect(chosen.filter((id) => id === 'd1')).toHaveLength(6);
    expect(chosen.filter((id) => id === 'd2')).toHaveLength(3);
    expect(preview.distroByRun.has('wrong-voltage')).toBe(false);
    expect(preview.distroByRun.has('fixed')).toBe(false);

    const assigned = applyDistroAssignments(project.runs, preview.distroByRun);
    expect(assigned.find(({ id }) => id === 'fixed')).toBe(project.runs.find(({ id }) => id === 'fixed'));
    expect(assigned.find(({ id }) => id === 'strip-1')?.dataFromRunId).toBe('strip-0');
    expect(assigned.find(({ id }) => id === 'wrong-voltage')?.distroInstanceId).toBeUndefined();
    expect(assigned.find(({ id }) => id === 'off')?.distroInstanceId).toBeUndefined();

    const updatedProject = { ...project, runs: assigned };
    const updated = calculateProjectPlan(updatedProject, libraries);
    for (const board of updated.powerPlan.distroPlans) {
      expect(board.totalWatts).toBeLessThanOrEqual(240);
    }
    const instanceDc = updated.powerPlan.mains.feeds.filter((feed) => feed.key.startsWith('instance:')).reduce((sum, feed) => sum + feed.dcWatts, 0);
    expect(instanceDc).toBeCloseTo(321.6);
    const d1 = updated.powerPlan.distroPlans.find((board) => board.distro.id === 'd1')!;
    expect(d1.outputAssignments).toContainEqual(expect.objectContaining({ runId: 'fixed', output: 12 }));

    const graph = editorGraph({ project: updatedProject, plan: updated, libraries, unitSystem: 'metric' });
    for (const [runId, boardId] of preview.distroByRun) {
      expect(graph.edges.filter((e) => e.target === nodeId('run', runId) && e.data!.kind === 'power').map((e) => e.source))
        .toEqual([nodeId('distro', boardId)]);
    }
  });

  it('reserves injection outputs and the shared PSU headroom', () => {
    const small = { ...libraries, powerSupplies: [{ ...supply, wattage: 100 }], distros: [distroProduct({ outputCount: 2 })] };
    const project = testProject({
      controllers: [], assumptions,
      psus: [psu('s1')],
      distros: [distro('d1', 's1'), distro('d2', 's1')],
      runs: [
        run('direct', 40, { psuInstanceId: 's1' }),
        run('pinned', 12, { distroInstanceId: 'd1', distroOutput: 2 }),
        run('tap', 24, { manualInjectionPositionsMeters: [0.5] }),
        run('overflow', 12),
      ],
    });
    const preview = planAutoDistroAssignments(project, calculateProjectPlan(project, small).powerPlan, small);
    expect([...preview.distroByRun.entries()]).toEqual([['tap', 'd2']]);
    const updated = calculateProjectPlan({ ...project, runs: applyDistroAssignments(project.runs, preview.distroByRun) }, small);
    expect(updated.powerPlan.distroPlans.find((board) => board.distro.id === 'd2')?.outputCountRequired).toBe(2);
    expect(updated.powerPlan.psuInstancePlans[0].totalWatts).toBeCloseTo(76);
  });

  it('checks the highest actual feed when previewing an unassigned injected strip', () => {
    const project = testProject({
      controllers: [], assumptions, psus: [psu('s1')], distros: [distro('d1', 's1')],
      runs: [run('unequal', 144, { manualInjectionPositionsMeters: [0.5] })],
    });
    const preview = () => planAutoDistroAssignments(project, calculateProjectPlan(project, libraries).powerPlan, libraries);
    // The 0.5 m tap on a 5 m strip supplies 11.4 A, not 6 A.
    const rejected = preview();
    expect(rejected.distroByRun.size).toBe(0);
    expect(rejected.layoutBlocked).toBeUndefined();
    project.runs[0].manualInjectionPositionsMeters = [5];
    expect(preview().distroByRun.get('unequal')).toBe('d1');
  });

  it('rejects an oversized board input or individual output, even with PSU headroom', () => {
    const tight = { ...libraries, distros: [distroProduct({ inputCount: 1, inputMaxAmps: 3, outputMaxAmps: 2 })] };
    const project = testProject({
      controllers: [], assumptions,
      psus: [psu('s1')],
      distros: [distro('d1', 's1')],
      runs: [
        run('bad-input', 48, { manualInjectionPositionsMeters: [0.5] }),
        run('bad-output', 30),
        run('fits', 24),
      ],
    });
    const preview = planAutoDistroAssignments(project, calculateProjectPlan(project, tight).powerPlan, tight);
    expect([...preview.distroByRun.entries()]).toEqual([['fits', 'd1']]);
    const offline = { ...project, disconnectedMains: ['instance:s1'] };
    expect(planAutoDistroAssignments(offline, calculateProjectPlan(offline, tight).powerPlan, tight).distroByRun.size).toBe(0);
  });

  it('does not double-count a strip moved onto the distro of its existing automatic supply', () => {
    const autoSupplyProject = testProject({
      controllers: [],
      assumptions: { ...DEFAULT_ASSUMPTIONS, autoPsuScope: 'global' as const, preferredPsuId: supply.id },
      distros: [{ id: 'd1', label: 'D1', distroLibraryId: 'distro-1', autoSupply: { groupId: 'voltage:12', voltage: 12 } }],
      runs: [run('a', 50), run('b', 30)],
    });
    const autoLibraries = { ...libraries, powerSupplies: [{ ...supply, wattage: 100 }] };
    const preview = planAutoDistroAssignments(autoSupplyProject, calculateProjectPlan(autoSupplyProject, autoLibraries).powerPlan, autoLibraries);
    expect([...preview.distroByRun.entries()].sort()).toEqual([['a', 'd1'], ['b', 'd1']]);
    const updated = calculateProjectPlan({ ...autoSupplyProject, runs: applyDistroAssignments(autoSupplyProject.runs, preview.distroByRun) }, autoLibraries);
    expect(updated.powerPlan.psuGroups).toHaveLength(1);
    expect(updated.powerPlan.psuGroups[0].groupWatts).toBeCloseTo(80);
    expect(updated.powerPlan.psuGroups[0].overloaded).toBe(false);
    const board = updated.powerPlan.distroPlans.find((candidate) => candidate.distro.id === 'd1')!;
    expect(board.runIds.sort()).toEqual(['a', 'b']);
  });
  it('keeps a strip on a deliberately disconnected automatic supply untouched', () => {
    const known = { ...libraries, powerSupplies: [{ ...supply, wattage: 100 }] };
    const project = testProject({
      controllers: [], assumptions: { ...DEFAULT_ASSUMPTIONS, preferredPsuId: supply.id },
      psus: [psu('manual')], distros: [distro('manual-board', 'manual')],
      disconnectedMains: ['voltage:12'], runs: [run('off', 30)],
    });
    const preview = planAutoDistroAssignments(project, calculateProjectPlan(project, known).powerPlan, known);
    expect(preview.eligibleRunCount).toBe(0);
    expect(preview.distroByRun.size).toBe(0);
  });

  it('rejects an assignment that would move the target board onto an offline module', () => {
    const known = { ...libraries, powerSupplies: [{ ...supply, wattage: 100 }] };
    const secondKey = 'auto-unit:voltage%3A12:2';
    const project = testProject({
      controllers: [], assumptions: { ...DEFAULT_ASSUMPTIONS, preferredPsuId: supply.id },
      disconnectedMains: ['voltage:12'], mainsAssignments: { [secondKey]: 'auto' },
      distros: [{ id: 'auto-board', label: 'Auto', distroLibraryId: 'distro-1', autoSupply: { groupId: 'voltage:12', voltage: 12 } }],
      runs: [run('off', 72), run('live', 52), run('fixed', 21, { distroInstanceId: 'auto-board' })],
    });
    const before = calculateProjectPlan(project, known).powerPlan;
    expect(before.distroPlans[0]?.autoPsu?.groupId).toBe(secondKey);
    expect(before.mains.feeds.find((feed) => feed.key === secondKey)?.mainId).toBe('ac');
    const preview = planAutoDistroAssignments(project, before, known);
    expect(preview.layoutBlocked).toBe(true);
    expect(preview.distroByRun.size).toBe(0);
  });

  it('does not energize a different disconnected board while moving a strip to a manual board', () => {
    const known = { ...libraries, powerSupplies: [{ ...supply, wattage: 100 }] };
    const secondKey = 'auto-unit:voltage%3A12:2';
    const project = testProject({
      controllers: [], assumptions: { ...DEFAULT_ASSUMPTIONS, preferredPsuId: supply.id },
      disconnectedMains: [secondKey], psus: [psu('manual')],
      distros: [distro('manual-board', 'manual'), { id: 'auto-board', label: 'Auto', distroLibraryId: 'distro-1', autoSupply: { groupId: 'voltage:12', voltage: 12 } }],
      runs: [run('live', 60), run('off', 30), run('fixed', 30, { distroInstanceId: 'auto-board' })],
    });
    const before = calculateProjectPlan(project, known).powerPlan;
    expect(before.distroPlans[1]?.autoPsu?.groupId).toBe(secondKey);
    const preview = planAutoDistroAssignments(project, before, known);
    expect(preview.layoutBlocked).toBe(true);
    expect(preview.distroByRun.size).toBe(0);
  });
});
