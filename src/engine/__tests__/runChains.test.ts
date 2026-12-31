import { describe, expect, it } from 'vitest';
import { calculateProjectPlan } from '..';
import { calculateDataPlan } from '../dataPlan';
import { calculateRunLoad } from '../load';
import { canLink, linkPatch } from '../runChains';
import { controllerProduct, distroProduct, psuProduct, testLibraries, testProject, testRun } from './helpers';

function chainedDataProject(reverseOrder = false) {
  const runs = [
    testRun({
      id: 'run-a',
      name: 'A',
      inputMode: 'pixels',
      pixelCount: 100,
      lengthMeters: 1.67,
      controllerInstanceId: 'controller-instance-1',
      controllerPort: 1,
    }),
    testRun({ id: 'run-b', name: 'B', inputMode: 'pixels', pixelCount: 75, lengthMeters: 1.25, dataFromRunId: 'run-a' }),
    testRun({ id: 'run-c', name: 'C', inputMode: 'pixels', pixelCount: 50, lengthMeters: 0.84, dataFromRunId: 'run-b' }),
  ];
  if (reverseOrder) runs.reverse();
  return testProject({ runs });
}

describe('run chain topology', () => {
  it('allows more than one child but rejects self-links and cycles', () => {
    const runs = chainedDataProject().runs;
    expect(canLink(runs, 'run-a', 'run-c', 'powerFromRunId')).toBe(true);
    expect(canLink(runs, 'run-a', 'run-a', 'powerFromRunId')).toBe(false);
    expect(canLink(runs, 'run-c', 'run-a', 'dataFromRunId')).toBe(false);
    expect(canLink(runs, 'run-a', 'run-c', 'dataFromRunId')).toBe(true);
  });

  it('linkPatch clears the conflicting direct settings for each chain kind', () => {
    expect(linkPatch('powerFromRunId', 'run-a')).toEqual({
      powerFromRunId: 'run-a',
      psuInstanceId: undefined,
      distroInstanceId: undefined,
      distroOutput: undefined,
      powerDisconnected: undefined,
    });
    expect(linkPatch('dataFromRunId', 'run-a')).toEqual({
      dataFromRunId: 'run-a',
      controllerInstanceId: undefined,
      controllerPort: undefined,
      dataDisconnected: undefined,
    });
  });
});

describe('explicit data chains', () => {
  it('orders reverse-declared chains contiguously and uses summed pixels for the shared port', () => {
    const project = chainedDataProject(true);
    const libraries = testLibraries();
    const loads = project.runs.map((run) => calculateRunLoad(run, libraries.leds[0]));
    const plan = calculateDataPlan(project, libraries, loads);

    expect(plan.assignments.map((assignment) => assignment.runId)).toEqual(['run-a', 'run-b', 'run-c']);
    expect(plan.assignments.every((assignment) => assignment.port === 1 && assignment.assigned)).toBe(true);
    expect(plan.patchTable.map((patch) => [patch.runId, patch.pixelStart, patch.pixelEnd])).toEqual([
      ['run-a', 1, 100],
      ['run-b', 101, 175],
      ['run-c', 176, 225],
    ]);
    expect(plan.portUsage).toHaveLength(1);
    expect(plan.portUsage[0]).toMatchObject({ port: 1, runIds: ['run-a', 'run-b', 'run-c'], pixelCount: 225 });
    expect(plan.splitOutputs).toEqual([]);
  });

  it('fits a split after a strip using the longest path, starting both branches after the parent', () => {
    const project = chainedDataProject(true);
    project.runs[0].dataFromRunId = 'run-a';
    Object.assign(project.runs[2], { controllerInstanceId: undefined, controllerPort: undefined });
    const libraries = testLibraries({ controllers: [controllerProduct({ ports: 1, maxPixelsPerPort: 175, maxPixelsTotal: 175 })] });
    const { dataPlan } = calculateProjectPlan(project, libraries);
    expect(dataPlan.unassignedRunIds).toEqual([]);
    expect(dataPlan.portUsage[0]).toMatchObject({ pixelCount: 175, channels: 525, branched: true, overloaded: false });
    expect(dataPlan.patchTable.map(p => [p.runId, p.pixelStart, p.pixelEnd, p.startChannel])).toEqual([
      ['run-a', 1, 100, 1], ['run-c', 101, 150, 301], ['run-b', 101, 175, 301],
    ]);
  });

  it('does not bridge a chain when a middle run is missing its load calculation', () => {
    const project = chainedDataProject(true);
    const libraries = testLibraries();
    const loads = project.runs
      .filter((run) => run.id !== 'run-b')
      .map((run) => calculateRunLoad(run, libraries.leds[0]));
    const plan = calculateDataPlan(project, libraries, loads);

    expect(plan.assignments).toHaveLength(3);
    expect(plan.assignments.every((assignment) => !assignment.assigned)).toBe(true);
    expect(plan.assignments.every((assignment) => assignment.reason === 'Missing LED product or load calculation')).toBe(true);
    expect(plan.patchTable).toEqual([]);
  });

  it('keeps manual overload validation on the summed chain load', () => {
    const runs = [
      testRun({ id: 'run-a', inputMode: 'pixels', pixelCount: 201, lengthMeters: 3.35, controllerInstanceId: 'controller-instance-1', controllerPort: 1 }),
      testRun({ id: 'run-b', inputMode: 'pixels', pixelCount: 200, lengthMeters: 3.34, dataFromRunId: 'run-a' }),
      testRun({ id: 'run-c', inputMode: 'pixels', pixelCount: 100, lengthMeters: 1.67, dataFromRunId: 'run-b' }),
    ];
    const libraries = testLibraries({ controllers: [controllerProduct({ maxPixelsPerPort: 500, maxPixelsTotal: 2000 })] });
    const project = testProject({ runs });
    const loads = runs.map((run) => calculateRunLoad(run, libraries.leds[0]));
    const plan = calculateDataPlan(project, libraries, loads);
    expect(plan.assignments[0]).toMatchObject({ runId: 'run-a', assigned: true, manual: true, port: 1 });
    expect(plan.portUsage[0]).toMatchObject({ pixelCount: 501, overloaded: true });
  });
});

describe('explicit power chains', () => {
  function chainedPowerProject() {
    const psu = psuProduct({ id: 'psu-300-5', voltage: 5, wattage: 300 });
    const distro = distroProduct({ outputMaxAmps: 20 });
    const libraries = testLibraries({ powerSupplies: [psu], distros: [distro] });
    const runs = [
      testRun({ id: 'run-a', lengthMeters: 1, pixelCount: 60, distroInstanceId: 'distro-instance-1' }),
      testRun({ id: 'run-b', lengthMeters: 1, pixelCount: 60, powerFromRunId: 'run-a' }),
      testRun({ id: 'run-c', lengthMeters: 1, pixelCount: 60, powerFromRunId: 'run-b' }),
    ];
    const project = testProject({
      distros: [{ id: 'distro-instance-1', distroLibraryId: distro.id, label: 'Distro A', psuProductId: psu.id }],
      runs,
    });
    return { project, libraries };
  }

  it('counts each chained load once, rolls downstream current into the root feed, and emits one primary output', () => {
    const { project, libraries } = chainedPowerProject();
    const plan = calculateProjectPlan(project, libraries);
    const runPlans = plan.powerPlan.runPowerPlans;
    const root = runPlans.find((run) => run.runId === 'run-a')!;
    const middle = runPlans.find((run) => run.runId === 'run-b')!;
    const tail = runPlans.find((run) => run.runId === 'run-c')!;

    expect(root.primaryAmps).toBeCloseTo(3.6);
    expect(root.chainInputAmps).toBeCloseTo(10.8);
    expect(middle.chainInputAmps).toBeCloseTo(7.2);
    expect(tail.chainInputAmps).toBeCloseTo(3.6);
    expect(root.fuse.recommendedAmps).toBe(15);
    expect(middle.fuse.recommendedAmps).toBe(10);
    expect(tail.fuse.recommendedAmps).toBe(5);

    const [distro] = plan.powerPlan.distroPlans;
    expect(distro.totalWatts).toBeCloseTo(54);
    expect(distro.totalAmps).toBeCloseTo(10.8);
    expect(distro.outputAssignments.filter((output) => output.kind === 'primary')).toHaveLength(1);
    expect(distro.outputAssignments.find((output) => output.kind === 'primary')).toMatchObject({ runId: 'run-a', amps: 10.8 });
    expect(distro.outputAssignments).toHaveLength(1);
  });

  it('sums both branches at the upstream strip without routing current or voltage drop through a sibling', () => {
    const { project, libraries } = chainedPowerProject();
    project.runs[2].powerFromRunId = 'run-a';
    const { powerPlan, validationIssues } = calculateProjectPlan(project, libraries);
    const [head, left, right] = powerPlan.runPowerPlans;
    expect(head.circuit?.input.amps).toBeCloseTo(10.8);
    expect(left.circuit?.input.amps).toBeCloseTo(3.6);
    expect(right.circuit?.input.amps).toBeCloseTo(3.6);
    expect(left.voltageDrop.totalDropVolts).toBeCloseTo(right.voltageDrop.totalDropVolts, 8);
    expect(powerPlan.distroPlans[0].outputAssignments).toHaveLength(1);
    expect(powerPlan.distroPlans[0].maxEstimatedOutputAmps).toBeCloseTo(10.8);
    expect(validationIssues.find(i => i.code === 'power-chain-pass-through-unrated')?.message).toContain('7.20 A passed on');
    expect(validationIssues.some(i => i.code === 'split-data-output')).toBe(false);
  });

  it('retains injection outputs on chained downstream runs while suppressing only their primary outputs', () => {
    const { project, libraries } = chainedPowerProject();
    libraries.leds[0] = { ...libraries.leds[0], maxRunLengthBeforeInjectionMeters: 0.5 };
    const plan = calculateProjectPlan(project, libraries);
    const [distro] = plan.powerPlan.distroPlans;
    expect(distro.outputAssignments.filter((output) => output.kind === 'primary')).toHaveLength(1);
    expect(distro.outputAssignments.filter((output) => output.kind === 'injection').map((output) => output.runId)).toEqual(['run-a', 'run-b', 'run-c']);
  });

  it('lets power and data chains independently follow opposite directions', () => {
    const runs = [
      testRun({ id: 'run-a', lengthMeters: 1, pixelCount: 60, distroInstanceId: 'distro-instance-1', dataFromRunId: 'run-b' }),
      testRun({ id: 'run-b', lengthMeters: 1, pixelCount: 60, powerFromRunId: 'run-a', controllerInstanceId: 'controller-instance-1', controllerPort: 1 }),
    ];
    const project = testProject({
      distros: [{ id: 'distro-instance-1', distroLibraryId: 'distro-1', label: 'Distro A', psuProductId: 'psu-100-5' }],
      runs,
    });
    const plan = calculateProjectPlan(project, testLibraries());
    expect(plan.dataPlan.patchTable.map((patch) => patch.runId)).toEqual(['run-b', 'run-a']);
    expect(plan.powerPlan.runPowerPlans.find((run) => run.runId === 'run-a')?.chainInputAmps).toBeCloseTo(7.2);
  });
});
