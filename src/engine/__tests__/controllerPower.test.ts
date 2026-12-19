import { describe, expect, it } from 'vitest';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '..';
import { controllerMaxPixelsPerPort, controllerOutputs, controllerPortCount } from '../receivers';
import { DEFAULT_ASSUMPTIONS } from '../constants';
import type { Project, ProjectController, Run } from '../../types/models';

const libraries = createSeedLibraries();
const RUGGED = 'ctrl-advatek-pixlite-4-rugged';
const PNP = 'ctrl-sheet-advatek-pixlite-16-plug-and-play-mk2';
const LED12 = 'led-ws2815-12v-60-dual-data-strip';

function controller(id: string, libraryId: string, overrides: Partial<ProjectController> = {}): ProjectController {
  return {
    id,
    controllerLibraryId: libraryId,
    label: id,
    protocol: 'Art-Net',
    ipAddress: '',
    startUniverse: 0,
    ...overrides,
  };
}

function run(id: string, pixels: number, overrides: Partial<Run> = {}): Run {
  return {
    id,
    projectId: 'project-1',
    name: id,
    ledProductId: LED12,
    inputMode: 'pixels',
    lengthMeters: pixels / 60,
    pixelCount: pixels,
    brightnessCapPercent: 100,
    wattageMode: 'product_default',
    feedPosition: 'start',
    feedWireLengthMeters: 1,
    ...overrides,
  };
}

function project(runs: Run[], controllers: ProjectController[], overrides: Partial<Project> = {}): Project {
  return {
    id: 'project-1',
    schemaVersion: 1,
    name: 'Controller power test',
    client: '',
    siteNotes: '',
    mainsVoltage: 120,
    breakerRatingAmps: 15,
    currency: 'USD',
    markupPercent: 0,
    laborHours: 0,
    laborRate: 0,
    taxPercent: 0,
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    controllers,
    psus: [],
    distros: [],
    runs,
    bomOverrides: {},
    customBomLines: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function ruggedPoweredProject(overrides: Partial<ProjectController> = {}): Project {
  return project([
    run('root', 100, { powerControllerId: 'ctrl-1', controllerPowerOutput: 1, controllerInstanceId: 'ctrl-1', controllerPort: 1 }),
    run('second', 100, { powerControllerId: 'ctrl-1', controllerPowerOutput: 1, controllerInstanceId: 'ctrl-1', controllerPort: 2 }),
    run('child', 100, { powerFromRunId: 'root', dataFromRunId: 'root' }),
  ], [controller('ctrl-1', RUGGED, overrides)]);
}

function controllerPlanOf(p: Project, controllerId = 'ctrl-1') {
  return calculateProjectPlan(p, libraries).powerPlan.controllerPlans.find((plan) => plan.controller.id === controllerId);
}

describe('controller pixel-power capabilities', () => {
  it('seeds the Rugged as 4×680 px / 2720 px with expanded 8×340 DATA but still only four physical power outputs', () => {
    const product = libraries.controllers.find((candidate) => candidate.id === RUGGED)!;
    expect(product).toMatchObject({
      name: 'Advatek PixLite 4 Rugged Mk2',
      ports: 4,
      maxPixelsPerPort: 680,
      maxPixelsTotal: 2720,
      outputVoltages: [5, 12],
      supportsExpandedMode: true,
      pixelPower: { outputs: 4, maxAmpsPerOutput: 5, maxAmps: 30 },
    });
    const instance = controller('ctrl-1', RUGGED, { expandedMode: true });
    expect(controllerPortCount(product, instance)).toBe(8);
    expect(controllerMaxPixelsPerPort(product, instance)).toBe(340);
    expect(product.pixelPower?.outputs).toBe(4);
  });

  it('refuses clocked SPI pixels on expanded data-only outputs', () => {
    const spi = libraries.leds.find((candidate) => candidate.protocol === 'spi')!;
    const p = project([
      run('spi-run', 20, { ledProductId: spi.id, controllerInstanceId: 'ctrl-1', controllerPort: 1, powerDisconnected: true }),
    ], [controller('ctrl-1', RUGGED, { expandedMode: true })]);
    const assignment = calculateProjectPlan(p, libraries).dataPlan.assignments.find((candidate) => candidate.runId === 'spi-run');
    expect(assignment?.assigned).toBe(false);
    expect(assignment?.reason).toContain('not a data-only port');
  });

  it('accepts clocked SPI on F16V5 local DATA/CLK outputs but rejects it on SRx receiver outputs', () => {
    const spi = libraries.leds.find((candidate) => candidate.protocol === 'spi')!;
    const localProject = project([
      run('spi-local', 20, { ledProductId: spi.id, controllerInstanceId: 'ctrl-1', controllerPort: 1, powerDisconnected: true }),
    ], [controller('ctrl-1', 'ctrl-falcon-f16v5')]);
    expect(calculateProjectPlan(localProject, libraries).dataPlan.assignments.find((candidate) => candidate.runId === 'spi-local')?.assigned).toBe(true);

    const ctrl = controller('ctrl-1', 'ctrl-falcon-f16v5', {
      receivers: [{ id: 'board-1', label: 'SRx1 1', receiverProductId: 'rcvr-falcon-srx1-v5', senderPort: 1 }],
    });
    const receiverPort = controllerOutputs(ctrl, libraries).find((output) => output.receiver)?.port;
    expect(receiverPort).toBeDefined();
    const receiverProject = project([
      run('spi-receiver', 20, { ledProductId: spi.id, controllerInstanceId: 'ctrl-1', controllerPort: receiverPort, powerDisconnected: true }),
    ], [ctrl]);
    const assignment = calculateProjectPlan(receiverProject, libraries).dataPlan.assignments.find((candidate) => candidate.runId === 'spi-receiver');
    expect(assignment?.assigned).toBe(false);
    expect(assignment?.reason).toContain('not a data-only port');
  });

  it('counts two direct runs and a power-chain child once each on one physical output and flags the stock fuse overload', () => {
    const p = ruggedPoweredProject();
    p.runs.find(run => run.id === 'child')!.manualInjectionPositionsMeters = [0.5];
    const plan = calculateProjectPlan(p, libraries);
    const childPlan = plan.powerPlan.runPowerPlans.find((runPlan) => runPlan.runId === 'child')!;
    expect(childPlan.injection.positionsMeters).toContain(0.5);
    expect(childPlan.primaryAmps).toBeCloseTo(childPlan.amps);
    expect(plan.validationIssues.some(issue => issue.code === 'manual-injection-unwired' && issue.runId === 'child')).toBe(true);
    const controllerPlan = plan.powerPlan.controllerPlans[0];
    expect(controllerPlan).toBeDefined();
    expect(controllerPlan.runIds.sort()).toEqual(['child', 'root', 'second']);
    expect(controllerPlan.outputs).toHaveLength(1);
    expect(controllerPlan.outputs[0].output).toBe(1);
    expect(controllerPlan.outputs[0].runIds.sort()).toEqual(['child', 'root', 'second']);
    const expectedAmps = plan.powerPlan.runPowerPlans.reduce((sum, runPlan) => sum + runPlan.amps, 0);
    const expectedWatts = plan.powerPlan.runPowerPlans.reduce((sum, runPlan) => sum + runPlan.watts, 0);
    expect(controllerPlan.outputs[0].amps).toBeCloseTo(expectedAmps, 6);
    expect(controllerPlan.totalAmps).toBeCloseTo(expectedAmps, 6);
    expect(controllerPlan.totalWatts).toBeCloseTo(expectedWatts, 6);
    expect(controllerPlan.totalAmps).toBeGreaterThan(5);
    expect(plan.validationIssues.some((issue) => issue.code === 'controller-output-overload' && issue.controllerId === 'ctrl-1')).toBe(true);
  });

  it('validates a stale power pin without budgeting load on a nonexistent physical output', () => {
    const p = project([
      run('bad-pin', 100, { powerControllerId: 'ctrl-1', controllerPowerOutput: 5 }),
    ], [controller('ctrl-1', RUGGED, { expandedMode: true })]);
    const plan = calculateProjectPlan(p, libraries);
    expect(plan.powerPlan.controllerPlans[0]).toMatchObject({ outputs: [], runIds: [], totalWatts: 0 });
    expect(plan.powerPlan.psuGroups.some((group) => group.runIds.includes('bad-pin'))).toBe(false);
    expect(plan.validationIssues.some((issue) => issue.code === 'invalid-controller-power-output' && issue.runId === 'bad-pin')).toBe(true);
  });

  it('does not attach controller power to E-series data-only controllers', () => {
    const p = project([
      run('run-1', 50, { powerControllerId: 'ctrl-1', controllerPowerOutput: 1, controllerInstanceId: 'ctrl-1', controllerPort: 1 }),
    ], [controller('ctrl-1', 'ctrl-advatek-pixlite-e4-s-mk3')]);
    const plan = calculateProjectPlan(p, libraries);
    expect(plan.powerPlan.controllerPlans).toHaveLength(0);
    expect(plan.validationIssues.some((issue) => issue.code === 'controller-power-unsupported' && issue.runId === 'run-1')).toBe(true);
  });

  it('exposes sixteen powered outputs on F16v5 and four onboard powered outputs on F48v5', () => {
    for (const [libraryId, output, count] of [['ctrl-falcon-f16v5', 16, 16], ['ctrl-falcon-f48v5', 4, 4]] as const) {
      const p = project([
        run('run-1', 30, { powerControllerId: 'ctrl-1', controllerPowerOutput: output, controllerInstanceId: 'ctrl-1', controllerPort: 1 }),
      ], [controller('ctrl-1', libraryId)]);
      const controllerPlan = calculateProjectPlan(p, libraries).powerPlan.controllerPlans[0];
      expect(controllerPlan?.spec.outputs).toBe(count);
      expect(controllerPlan?.outputs[0]?.output).toBe(output);
    }
  });
});

describe('controller upstream power resolution', () => {
  it('requires the DC input return before crediting downstream controller feeds', () => {
    const p = ruggedPoweredProject({ powerPsuInstanceId: 'psu-1' });
    p.psus = [{ id: 'psu-1', psuProductId: 'psu-lrs-350-12', label: 'PSU 1' }];
    p.bomIncludedCategories = ['wire', 'fuse'];
    const key = JSON.stringify(['controller:ctrl-1', null]);
    p.dcReturns = { [key]: null };
    const plan = calculateProjectPlan(p, libraries);
    expect(plan.powerPlan.controllerPlans[0].powered).toBe(false);
    expect(plan.powerPlan.runPowerPlans.every(power => power.noFeed && !power.circuit)).toBe(true);
    expect(plan.bom.lines.some(line => line.category === 'wire' || line.category === 'fuse')).toBe(false);
    p.dcReturns = { [key]: 'psu:psu-1' };
    expect(controllerPlanOf(p)?.powered).toBe(true);
  });

  it('uses an explicit PSU instance as the controller DC input and counts the pixel load once upstream', () => {
    const p = ruggedPoweredProject({ powerPsuInstanceId: 'psu-1' });
    p.psus = [{ id: 'psu-1', psuProductId: 'psu-lrs-350-12', label: 'PSU 1' }];
    const plan = calculateProjectPlan(p, libraries);
    const controllerPlan = controllerPlanOf(p)!;
    expect(controllerPlan.powered).toBe(true);
    expect(controllerPlan.inputVoltage).toBe(12);
    const instancePlan = plan.powerPlan.psuInstancePlans.find((candidate) => candidate.psu.id === 'psu-1')!;
    expect(instancePlan.poweredControllerIds).toEqual(['ctrl-1']);
    expect(instancePlan.totalWatts).toBeCloseTo(controllerPlan.totalWatts, 6);
    expect(instancePlan.directRunIds).toHaveLength(0);
    expect(plan.validationIssues.some((issue) => issue.code === 'controller-output-unpowered')).toBe(false);

    p.disconnectedMains = ['instance:psu-1'];
    expect(controllerPlanOf(p)?.powered).toBe(false);
  });

  it('reports conflicting upstream bindings and counts the controller through the valid distro only', () => {
    const p = ruggedPoweredProject({ powerPsuInstanceId: 'psu-1', powerDistroInstanceId: 'distro-1', distroOutput: 2 });
    p.psus = [{ id: 'psu-1', psuProductId: 'psu-lrs-350-12', label: 'PSU 1' }];
    p.distros = [{ id: 'distro-1', distroLibraryId: 'distro-quinled-dig-octa-power-5', label: 'Distro 1', psuProductId: 'psu-lrs-350-12' }];
    const plan = calculateProjectPlan(p, libraries);
    const controllerPlan = controllerPlanOf(p)!;
    expect(plan.validationIssues.some((issue) => issue.code === 'conflicting-controller-power' && issue.controllerId === 'ctrl-1')).toBe(true);
    expect(plan.powerPlan.distroPlans.find((candidate) => candidate.distro.id === 'distro-1')?.totalWatts).toBeCloseTo(controllerPlan.totalWatts, 6);
    const psuPlan = plan.powerPlan.psuInstancePlans.find((candidate) => candidate.psu.id === 'psu-1');
    expect(psuPlan?.poweredControllerIds).toEqual([]);
    expect(psuPlan?.totalWatts).toBe(0);
  });

  it('uses one distro output for the controller feed with the actual summed controller amps', () => {
    const p = ruggedPoweredProject({ powerDistroInstanceId: 'distro-1', distroOutput: 7 });
    p.distros = [{ id: 'distro-1', distroLibraryId: 'distro-quinled-dig-octa-power-5', label: 'Distro 1', psuProductId: 'psu-lrs-350-12' }];
    const plan = calculateProjectPlan(p, libraries);
    const controllerPlan = controllerPlanOf(p)!;
    expect(controllerPlan.powered).toBe(true);
    expect(controllerPlan.inputVoltage).toBe(12);
    const distroPlan = plan.powerPlan.distroPlans.find((candidate) => candidate.distro.id === 'distro-1')!;
    const assignment = distroPlan.outputAssignments.find((candidate) => candidate.kind === 'controller' && candidate.controllerId === 'ctrl-1');
    expect(assignment?.output).toBe(7);
    expect(assignment?.amps).toBeCloseTo(controllerPlan.totalAmps, 6);
    expect(distroPlan.totalWatts).toBeCloseTo(controllerPlan.totalWatts, 6);
    expect(distroPlan.runIds).toHaveLength(0);
  });

  it('automatic PSU grouping follows the powered pixel voltage rather than the first logic voltage', () => {
    const p = ruggedPoweredProject();
    const plan = calculateProjectPlan(p, libraries);
    const group = plan.powerPlan.psuGroups.find((candidate) => candidate.poweredControllerIds.includes('ctrl-1'));
    expect(group).toBeDefined();
    expect(group?.voltage).toBe(12);
    expect(group?.powerSupply?.voltage).toBe(12);
    expect(group?.runIds).toHaveLength(0);
    expect(group?.groupWatts).toBeCloseTo(controllerPlanOf(p)!.totalWatts, 6);
    expect(controllerPlanOf(p)?.powered).toBe(true);
    expect(controllerPlanOf(p)?.inputVoltage).toBe(12);
  });

  it('never sizes a pinned incompatible automatic controller group from the load voltage', () => {
    const p = ruggedPoweredProject({ autoSupply: { groupId: 'voltage:5', voltage: 5 } });
    const plan = calculateProjectPlan(p, libraries);
    const group = plan.powerPlan.psuGroups.find((candidate) => candidate.poweredControllerIds.includes('ctrl-1'));
    expect(group).toMatchObject({ groupId: 'voltage:5', mixedVoltage: true });
    expect(group?.powerSupply).toBeUndefined();
    expect(plan.powerPlan.controllerPlans[0].powered).toBe(false);
    expect(plan.validationIssues.some((issue) => issue.code === 'controller-auto-supply-voltage-mismatch')).toBe(true);
  });

  it('reports an unpowered controller feed when automatic sizing is off, without treating the run as unassigned', () => {
    const p = ruggedPoweredProject();
    p.assumptions.autoPsuEnabled = false;
    const plan = calculateProjectPlan(p, libraries);
    expect(plan.powerPlan.controllerPlans[0].powered).toBe(false);
    expect(plan.validationIssues.some((issue) => issue.code === 'controller-output-unpowered' && issue.controllerId === 'ctrl-1')).toBe(true);
    expect(plan.validationIssues.some((issue) => issue.code === 'unassigned-run-power' && ['root', 'second', 'child'].includes(issue.runId ?? ''))).toBe(false);
  });


  it('reports an unsupported load voltage before any compatible upstream source can be chosen', () => {
    const led24 = libraries.leds.find((candidate) => candidate.voltage === 24)!;
    const p = project([
      run('run-24', 20, { ledProductId: led24.id, powerControllerId: 'ctrl-1', controllerPowerOutput: 1 }),
    ], [controller('ctrl-1', RUGGED)]);
    const plan = calculateProjectPlan(p, libraries);
    expect(plan.validationIssues.some((issue) => issue.code === 'controller-power-unsupported' && issue.controllerId === 'ctrl-1')).toBe(true);
    expect(plan.powerPlan.psuGroups.every((group) => !group.poweredControllerIds.includes('ctrl-1'))).toBe(true);
  });

  it('checks contiguous Falcon bank current separately from per-output and whole-board limits', () => {
    const runs = Array.from({ length: 8 }, (_, index) => run(`bank-${index + 1}`, 160, {
      powerControllerId: 'ctrl-1',
      controllerPowerOutput: index + 1,
    }));
    const p = project(runs, [controller('ctrl-1', 'ctrl-falcon-f16v5')]);
    const plan = calculateProjectPlan(p, libraries);
    const controllerPlan = plan.powerPlan.controllerPlans[0];
    expect(controllerPlan.totalAmps).toBeGreaterThan(30);
    expect(controllerPlan.totalAmps).toBeLessThan(60);
    expect(Math.max(...controllerPlan.outputs.map((output) => output.amps))).toBeLessThan(5);
    expect(plan.validationIssues.some((issue) => issue.code === 'controller-power-bank-overload' && issue.controllerId === 'ctrl-1')).toBe(true);
    expect(plan.validationIssues.some((issue) => issue.code === 'controller-output-overload' && issue.controllerId === 'ctrl-1')).toBe(false);
    expect(plan.validationIssues.some((issue) => issue.code === 'controller-power-overload' && issue.controllerId === 'ctrl-1')).toBe(false);
  });

  it('reports upstream supply insufficiency and voltage mismatch instead of silently accepting them', () => {
    const p = ruggedPoweredProject({ powerPsuInstanceId: 'psu-1' });
    p.psus = [{ id: 'psu-1', psuProductId: 'psu-lrs-100-12', label: 'Small PSU' }];
    const overloaded = calculateProjectPlan(p, libraries);
    expect(overloaded.validationIssues.some((issue) => issue.code === 'psu-instance-overload')).toBe(true);

    p.psus = [{ id: 'psu-1', psuProductId: 'psu-lrs-350-5', label: '5V PSU' }];
    const mismatch = calculateProjectPlan(p, libraries);
    expect(mismatch.validationIssues.some((issue) => issue.code === 'controller-output-voltage-mismatch' && issue.controllerId === 'ctrl-1')).toBe(true);
  });
});

describe('AC plug-and-play controller power', () => {
  function pnpProject(internalSupplyVoltage?: 5 | 12): Project {
    return project([
      run('run-1', 50, { powerControllerId: 'ctrl-1', controllerPowerOutput: 1, controllerInstanceId: 'ctrl-1', controllerPort: 1 }),
    ], [controller('ctrl-1', PNP, { internalSupplyVoltage })]);
  }

  it('uses the selected factory internal voltage and a named/automatic AC mains feed', () => {
    const p = pnpProject(12);
    const plan = calculateProjectPlan(p, libraries);
    const controllerPlan = plan.powerPlan.controllerPlans[0];
    expect(controllerPlan.powered).toBe(true);
    expect(controllerPlan.inputVoltage).toBe(12);
    const feed = plan.powerPlan.mains.feeds.find((candidate) => candidate.key === 'controller:ctrl-1');
    expect(feed).toBeDefined();
    expect(feed?.mainId).toBeDefined();
    expect(feed?.dcWatts).toBeCloseTo(controllerPlan.totalWatts, 6);
    expect(plan.powerPlan.psuGroups.every((group) => !group.poweredControllerIds.includes('ctrl-1'))).toBe(true);
    expect(plan.validationIssues.some((issue) => issue.code === 'controller-output-unpowered')).toBe(false);
    expect(plan.validationIssues.some((issue) => issue.code === 'controller-internal-supply-unselected')).toBe(false);
  });

  it('requires the factory 5V/12V internal supply version before accepting powered pixel loads', () => {
    const plan = calculateProjectPlan(pnpProject(), libraries);
    expect(plan.powerPlan.controllerPlans[0].powered).toBe(false);
    expect(plan.validationIssues.some((issue) => issue.code === 'controller-internal-supply-unselected' && issue.controllerId === 'ctrl-1')).toBe(true);
    expect(plan.validationIssues.some((issue) => issue.code === 'controller-output-unpowered' && issue.controllerId === 'ctrl-1')).toBe(true);
  });


  it('ignores obsolete saved DC input bindings on AC controllers for common-ground resolution', () => {
    const p = pnpProject(12);
    p.psus = [{ id: 'psu-1', psuProductId: 'psu-lrs-350-12', label: 'Obsolete PSU' }];
    p.controllers[0].powerPsuInstanceId = 'psu-1';
    const plan = calculateProjectPlan(p, libraries);
    expect(plan.validationIssues.some((issue) => issue.code === 'controller-power-ac-dc-assignment')).toBe(true);
    expect(plan.powerPlan.psuInstancePlans.find((instance) => instance.psu.id === 'psu-1')?.poweredControllerIds).toEqual([]);
    expect(plan.commonGround.groups.every((group) => group.controllerId !== 'ctrl-1')).toBe(true);
  });

  it('keeps AC transmitter logic as a VA mains feed even though it has no pixel-power outputs', () => {
    const p = project([], [controller('ctrl-1', 'ctrl-advatek-pixlite-t8-s-mk3', { receivers: [] })]);
    const plan = calculateProjectPlan(p, libraries);
    const feed = plan.powerPlan.mains.feeds.find((candidate) => candidate.key === 'controller:ctrl-1');
    expect(feed).toMatchObject({ dcWatts: 0, acVa: 50 });
    expect(feed?.mainId).toBeDefined();
    const circuit = plan.powerPlan.mains.circuits.find((main) => main.id === feed?.mainId);
    // The VA rating is pre-multiplied before the existing DC-to-AC efficiency conversion,
    // so a 50VA transmitter is not double-converted to a larger phantom load.
    expect(circuit?.acWatts).toBeCloseTo(50, 5);
    expect(circuit?.mainsAmps).toBeCloseTo(50 / 120);
    expect(circuit?.hasRatedVa).toBe(true);
    expect(plan.powerPlan.controllerPlans).toHaveLength(0);
  });
});
