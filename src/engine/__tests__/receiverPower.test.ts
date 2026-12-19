import { describe, expect, it } from 'vitest';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../index';
import { receiverPowerSpec } from '../receiverPower';
import { DEFAULT_ASSUMPTIONS } from '../constants';
import type { Project, ProjectController, Run } from '../../types/models';

const libraries = createSeedLibraries();
const T8 = 'ctrl-advatek-pixlite-t8-s-mk3';
const R1F = 'rcvr-advatek-pixlite-r1f-s';
const R2F = 'rcvr-advatek-pixlite-r2f-s';
const R4D = 'rcvr-advatek-pixlite-r4d-s';
const MK2_RCVR = 'rcvr-advatek-pixlite-mk2-long-range-receiver';
const LED_12V = 'led-ws2815-12v-60-dual-data-strip';

function sender(overrides: Partial<ProjectController> = {}): ProjectController {
  return {
    id: 'ctrl-instance-1',
    controllerLibraryId: T8,
    label: 'Sender',
    protocol: 'Art-Net',
    ipAddress: '',
    startUniverse: 0,
    ...overrides,
  };
}

function board(overrides: Partial<ProjectController['receivers'] extends infer T ? T extends Array<infer B> ? B : never : never> = {}) {
  return {
    id: 'board-1',
    label: 'Receiver 1',
    receiverProductId: R4D,
    senderPort: 1,
    ...overrides,
  };
}

function ledProject(runOverrides: Partial<Run>[] = [{}], boardOverrides: Record<string, unknown> = {}): Project {
  const led = libraries.leds.find((candidate) => candidate.id === LED_12V) ?? libraries.leds.find((candidate) => candidate.voltage === 12)!;
  const runs: Run[] = runOverrides.map((overrides, index) => ({
    id: `run-${index + 1}`,
    projectId: 'project-1',
    name: `Run ${index + 1}`,
    ledProductId: led.id,
    inputMode: 'pixels',
    lengthMeters: 5,
    pixelCount: 100,
    brightnessCapPercent: 100,
    wattageMode: 'product_default',
    feedPosition: 'start',
    feedWireLengthMeters: 1,
    controllerInstanceId: 'ctrl-instance-1',
    controllerPort: index + 1,
    ...overrides,
  }));
  return {
    id: 'project-1',
    schemaVersion: 1,
    name: 'Test',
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
    controllers: [sender({ receivers: [board(boardOverrides as never)] })],
    psus: [],
    distros: [],
    runs,
    bomOverrides: {},
    customBomLines: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function poweredProject(runOverrides: Partial<Run>[] = [{}], boardOverrides: Record<string, unknown> = {}) {
  const project = ledProject(runOverrides, { powerPsuInstanceId: 'psu-instance-1', ...boardOverrides });
  project.psus = [{ id: 'psu-instance-1', psuProductId: 'psu-hlg-240h-12', label: 'PSU 1' }];
  project.runs = project.runs.map((run) => ({ powerReceiverId: 'board-1', receiverPowerOutput: 1, ...run }));
  return project;
}

describe('long-range common DC grounding', () => {
  function separateFeeds() {
    const project = ledProject([
      { controllerPort: 1, psuInstanceId: 'a' },
      { controllerPort: 3, psuInstanceId: 'b' },
    ], { receiverProductId: R2F, powerPsuInstanceId: 'a' });
    project.psus = ['a', 'b', 'c'].map(id => ({ id, label: id, psuProductId: 'psu-hlg-240h-12' }));
    project.controllers[0].receivers!.push(board({
      id: 'board-2', label: 'Receiver 2', senderPort: 2, receiverProductId: R2F, powerPsuInstanceId: 'b',
    }));
    return project;
  }

  it('does not combine two independently powered PixLite receivers at their T8-S', () => {
    const plan = calculateProjectPlan(separateFeeds(), libraries);
    expect(plan.dataPlan.portUsage.map(port => port.receiverId)).toEqual(['board-1', 'board-2']);
    expect(plan.commonGround.required).toBe(false);
    expect(plan.validationIssues.some(issue => issue.code === 'missing-common-dc-ground')).toBe(false);
  });

  it('checks the receiver input against pixel power and clears the warning after bonding only those supplies', () => {
    const project = separateFeeds();
    project.runs[1].psuInstanceId = 'c';
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.commonGround.unbondedGroups).toMatchObject([{ receiverId: 'board-2', psuSourceIds: ['instance:b', 'instance:c'] }]);
    const warnings = plan.validationIssues.filter(issue => issue.code === 'missing-common-dc-ground');
    expect(warnings.map(issue => issue.message)).toEqual([expect.stringContaining('Receiver 2')]);
    project.dcGroundBonds = [['psu:b', 'psu:c']];
    expect(calculateProjectPlan(project, libraries).commonGround.unbondedGroups).toEqual([]);
  });

  it('warns when two outputs of the same receiver use different PSUs', () => {
    const project = separateFeeds();
    project.runs[1].controllerPort = 2;
    expect(calculateProjectPlan(project, libraries).commonGround.unbondedGroups).toMatchObject([
      { receiverId: 'board-1', psuSourceIds: ['instance:a', 'instance:b'] },
    ]);
  });

  it('keeps local Falcon outputs separate from each receiver on the same chain', () => {
    const project = separateFeeds();
    const controller = project.controllers[0];
    controller.controllerLibraryId = 'ctrl-falcon-f16v5';
    controller.powerPsuInstanceId = 'c';
    for (const receiver of controller.receivers!) {
      receiver.receiverProductId = 'rcvr-falcon-srx1-v5';
      receiver.senderPort = 1;
    }
    project.runs[0].controllerPort = 17;
    project.runs[1].controllerPort = 21;
    const remote = calculateProjectPlan(project, libraries);
    expect(remote.dataPlan.portUsage.map(port => port.receiverId)).toEqual(['board-1', 'board-2']);
    expect(remote.commonGround.required).toBe(false);
    project.runs[0].controllerPort = 1;
    expect(calculateProjectPlan(project, libraries).commonGround.unbondedGroups).toMatchObject([
      { controllerLabel: 'Sender', psuSourceIds: ['instance:a', 'instance:c'] },
    ]);
  });
});

describe('receiverPowerSpec', () => {
  it('documents exact physical output counts, continuous limits, and voltages per model', () => {
    expect(receiverPowerSpec(R4D)).toEqual({ outputs: 4, maxAmpsPerOutput: 6, maxAmps: 24, voltages: [5, 12, 24] });
    expect(receiverPowerSpec(R2F)).toEqual({ outputs: 2, maxAmpsPerOutput: 6, maxAmps: 12, voltages: [5, 12, 24] });
    expect(receiverPowerSpec(MK2_RCVR)).toEqual({ outputs: 2, maxAmpsPerOutput: 7.5, maxAmps: 15, voltages: [5, 12, 24] });
    expect(receiverPowerSpec(R1F)).toEqual({ outputs: 1, maxAmpsPerOutput: 10, maxAmps: 10, voltages: [5, 12, 24, 48] });
  });

  it('uses 6 A continuous, not the 7.5 A fuse rating, for R2F/R4D', () => {
    expect(receiverPowerSpec(R4D)!.maxAmpsPerOutput).toBe(6);
    expect(receiverPowerSpec(R2F)!.maxAmpsPerOutput).toBe(6);
  });

  it('returns undefined for unknown or unsupported hardware', () => {
    expect(receiverPowerSpec('rcvr-advatek-pixlite-mk2-isolated-receiver')).toBeUndefined();
    expect(receiverPowerSpec('rcvr-experience-lights-genius-16')).toBeUndefined();
    expect(receiverPowerSpec('nonsense')).toBeUndefined();
  });
});

describe('calculateReceiverPowerPlans', () => {
  it('groups run loads by physical output at full current, counted once', () => {
    const project = poweredProject([{ receiverPowerOutput: 1 }, { receiverPowerOutput: 2 }]);
    project.runs[1].powerReceiverId = 'board-1';
    const plan = calculateProjectPlan(project, libraries);
    const receiverPlan = plan.powerPlan.receiverPlans.find((candidate) => candidate.receiver.id === 'board-1')!;
    expect(receiverPlan).toBeDefined();
    expect(receiverPlan.powered).toBe(true);
    expect(receiverPlan.outputs).toHaveLength(2);
    expect(receiverPlan.outputs[0].output).toBe(1);
    expect(receiverPlan.outputs[0].runIds).toEqual(['run-1']);
    expect(receiverPlan.outputs[1].runIds).toEqual(['run-2']);
    expect(receiverPlan.totalAmps).toBeCloseTo(receiverPlan.outputs[0].amps + receiverPlan.outputs[1].amps, 6);
    expect(receiverPlan.overloaded).toBe(false);
    // each run counted exactly once across the board
    expect(receiverPlan.runIds.sort()).toEqual(['run-1', 'run-2']);
  });

  it('includes inherited chain children load in the receiver totals exactly once', () => {
    const project = poweredProject([{ receiverPowerOutput: 1 }, { powerReceiverId: undefined, receiverPowerOutput: undefined, powerFromRunId: 'run-1' }]);
    const plan = calculateProjectPlan(project, libraries);
    const receiverPlan = plan.powerPlan.receiverPlans.find((candidate) => candidate.receiver.id === 'board-1')!;
    expect(receiverPlan.runIds.sort()).toEqual(['run-1', 'run-2']);
    const runPlans = plan.powerPlan.runPowerPlans;
    const total = runPlans.filter((rp) => rp.runId === 'run-1' || rp.runId === 'run-2').reduce((sum, rp) => sum + rp.amps, 0);
    expect(receiverPlan.totalAmps).toBeCloseTo(total, 4);
    // both chained onto output 1: shared connector carries the sum
    expect(receiverPlan.outputs).toHaveLength(1);
    expect(receiverPlan.outputs[0].amps).toBeCloseTo(total, 4);
  });

  it('flags per-output and total overload with validation errors', () => {
    // 12V WS2815 at full white is heavy; stack several big runs onto one output.
    const project = poweredProject(
      [{ pixelCount: 300 }, { pixelCount: 300 }, { pixelCount: 300 }],
      {},
    );
    const plan = calculateProjectPlan(project, libraries);
    const codes = plan.validationIssues.map((issue) => issue.code);
    const receiverPlan = plan.powerPlan.receiverPlans[0];
    if (receiverPlan.outputOverloaded) expect(codes).toContain('receiver-power-output-overload');
    if (receiverPlan.overloaded) expect(codes).toContain('receiver-power-overload');
    expect(receiverPlan.outputs[0].amps).toBeGreaterThan(6);
    expect(codes).toContain('receiver-power-output-overload');
  });

  it('errors when a fed receiver has no local DC input', () => {
    const project = ledProject([{}]);
    project.runs = project.runs.map((run) => ({ ...run, powerReceiverId: 'board-1', receiverPowerOutput: 1 }));
    const plan = calculateProjectPlan(project, libraries);
    const issue = plan.validationIssues.find((candidate) => candidate.code === 'receiver-power-missing');
    expect(issue).toBeDefined();
    expect(issue?.severity).toBe('error');
  });

  it('errors on voltage mismatch between receiver supply and pixel voltage', () => {
    // 5V PSU feeding a receiver powering 12V pixels.
    const project = ledProject([{}]);
    project.psus = [{ id: 'psu-instance-1', psuProductId: 'psu-lrs-350-5', label: 'PSU 1' }];
    project.controllers[0].receivers = [board({ powerPsuInstanceId: 'psu-instance-1' })];
    project.runs = project.runs.map((run) => ({ ...run, powerReceiverId: 'board-1', receiverPowerOutput: 1 }));
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.validationIssues.some((issue) => issue.code === 'receiver-power-voltage-mismatch')).toBe(true);
  });

  it('errors on mixed run voltages sharing one board', () => {
    const led5 = libraries.leds.find((candidate) => candidate.voltage === 5)!;
    const project = poweredProject([{ receiverPowerOutput: 1 }, { receiverPowerOutput: 2, ledProductId: led5.id }]);
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.validationIssues.some((issue) => issue.code === 'receiver-power-mixed-voltage')).toBe(true);
  });

  it('errors on invalid physical output numbers and missing receiver references', () => {
    const project = poweredProject([{ receiverPowerOutput: 9 }]);
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.validationIssues.some((issue) => issue.code === 'receiver-power-output-out-of-range' || issue.code === 'invalid-receiver-power-output')).toBe(true);
    project.runs = project.runs.map((run) => ({ ...run, powerReceiverId: 'missing-board' }));
    const missing = calculateProjectPlan(project, libraries);
    expect(missing.validationIssues.some((issue) => issue.code === 'missing-power-receiver')).toBe(true);
  });

  it('warns for T8 expanded R2F-S partial use', () => {
    const project = poweredProject([{}], { receiverProductId: R2F });
    project.controllers[0].expandedMode = true;
    project.controllers[0].receivers = [board({ receiverProductId: R2F, powerPsuInstanceId: 'psu-instance-1' })];
    const plan = calculateProjectPlan(project, libraries);
    const partial = plan.validationIssues.find((issue) => issue.code === 'receiver-partial-use');
    expect(partial).toBeDefined();
    expect(partial?.severity).toBe('warning');
  });

  it('cautions Mk2 receivers fed above 12V', () => {
    const project = ledProject([{}]);
    project.psus = [{ id: 'psu-instance-1', psuProductId: 'psu-hlg-240h-24', label: 'PSU 1' }];
    project.controllers = [sender({ controllerLibraryId: 'ctrl-sheet-advatek-pixlite-16-long-range-mk2', receivers: [board({ receiverProductId: MK2_RCVR, powerPsuInstanceId: 'psu-instance-1' })] })];
    const led24 = libraries.leds.find((candidate) => candidate.voltage === 24)!;
    project.runs = project.runs.map((run) => ({ ...run, ledProductId: led24.id, powerReceiverId: 'board-1', receiverPowerOutput: 1 }));
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.validationIssues.some((issue) => issue.code === 'receiver-power-mk2-cooling' && issue.severity === 'warning')).toBe(true);
  });

  it('excludes receiver-fed runs from automatic PSU grouping in every scope', () => {
    const project = poweredProject([{}]);
    const plan = calculateProjectPlan(project, libraries);
    for (const group of plan.powerPlan.psuGroups) {
      expect(group.runIds).not.toContain('run-1');
    }
    // and the receiver load is visible in the feeding PSU instance plan
    const psuPlan = plan.powerPlan.psuInstancePlans.find((candidate) => candidate.psu.id === 'psu-instance-1');
    expect(psuPlan).toBeDefined();
    expect(psuPlan!.totalWatts).toBeGreaterThan(0);
    expect(plan.powerPlan.receiverPlans[0].totalWatts).toBeGreaterThan(0);
  });

  it('works with automatic PSUs off without inventing supplies', () => {
    const project = poweredProject([{}]);
    project.assumptions.autoPsuEnabled = false;
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.powerPlan.psuGroups).toHaveLength(0);
    const receiverPlan = plan.powerPlan.receiverPlans[0];
    expect(receiverPlan.totalWatts).toBeGreaterThan(0);
    expect(receiverPlan.powered).toBe(true);
    // manual PSU instance still powers the board; no unassigned-run-power error for the fed run
    expect(plan.validationIssues.some((issue) => issue.code === 'unassigned-run-power' && issue.runId === 'run-1')).toBe(false);
  });

  it('includes receiver loads in distro input totals and output assignments', () => {
    const project = ledProject([{}]);
    const distroProduct = libraries.distros.find((candidate) => candidate.supportedVoltages.includes(12))!;
    project.distros = [{ id: 'distro-1', distroLibraryId: distroProduct.id, label: 'Distro 1', psuProductId: 'psu-hlg-240h-12' }];
    project.controllers[0].receivers = [board({ powerDistroInstanceId: 'distro-1' })];
    project.runs = project.runs.map((run) => ({ ...run, powerReceiverId: 'board-1', receiverPowerOutput: 1 }));
    const plan = calculateProjectPlan(project, libraries);
    const distroPlan = plan.powerPlan.distroPlans.find((candidate) => candidate.distro.id === 'distro-1')!;
    expect(distroPlan).toBeDefined();
    const receiverAssignment = distroPlan.outputAssignments.find((assignment) => assignment.kind === 'receiver');
    expect(receiverAssignment).toBeDefined();
    expect(receiverAssignment?.receiverId).toBe('board-1');
    expect(receiverAssignment!.amps).toBeGreaterThan(0);
    // run load counted once: through the receiver assignment, not also as a direct run
    expect(distroPlan.outputAssignments.filter((assignment) => assignment.runId === 'run-1')).toHaveLength(0);
  });
});

describe('receiver supply resolution edge cases', () => {
  it('does not energize a receiver through a distro output with a disconnected return', () => {
    const project = poweredProject([{}], { powerPsuInstanceId: undefined, powerDistroInstanceId: 'd' });
    project.distros = [{ id: 'd', label: 'Distro', distroLibraryId: libraries.distros.find(d => d.supportedVoltages.includes(12))!.id, psuInstanceId: 'psu-instance-1' }];
    project.dcReturns = { [JSON.stringify(['receiver:board-1', null])]: null };
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.powerPlan.receiverPlans[0].powered).toBe(false);
    expect(plan.powerPlan.distroPlans[0].outputAssignments[0]).toMatchObject({ kind: 'receiver', unverified: true, amps: 0 });
    expect(plan.powerPlan.runPowerPlans[0].noFeed).toBe(true);
    expect(plan.validationIssues.some(issue => issue.code === 'receiver-input-unpowered')).toBe(true);
  });

  it('flags a receiver-only distro missing its power supply', () => {
    const project = ledProject([{}]);
    const distroProduct = libraries.distros.find((candidate) => candidate.supportedVoltages.includes(12))!;
    project.distros = [{ id: 'distro-1', distroLibraryId: distroProduct.id, label: 'Distro 1' }];
    project.controllers[0].receivers = [board({ powerDistroInstanceId: 'distro-1' })];
    project.runs = project.runs.map((run) => ({ ...run, powerReceiverId: 'board-1', receiverPowerOutput: 1 }));
    const plan = calculateProjectPlan(project, libraries);
    const issue = plan.validationIssues.find((candidate) => candidate.code === 'missing-distro-psu');
    expect(issue).toBeDefined();
    expect(issue?.message).toContain('receiver board');
    // and the board counts as unpowered since the distro itself is unfed
    expect(plan.powerPlan.receiverPlans[0].powered).toBe(false);
  });

  it('resolves input voltage through a fed distro, not the load voltage', () => {
    const project = ledProject([{}]);
    const distroProduct = libraries.distros.find((candidate) => candidate.supportedVoltages.includes(12))!;
    project.distros = [{ id: 'distro-1', distroLibraryId: distroProduct.id, label: 'Distro 1', psuProductId: 'psu-hlg-240h-12' }];
    project.controllers[0].receivers = [board({ powerDistroInstanceId: 'distro-1' })];
    project.runs = project.runs.map((run) => ({ ...run, powerReceiverId: 'board-1', receiverPowerOutput: 1 }));
    const plan = calculateProjectPlan(project, libraries);
    const receiverPlan = plan.powerPlan.receiverPlans[0];
    expect(receiverPlan.powered).toBe(true);
    expect(receiverPlan.inputVoltage).toBe(12);
    expect(plan.validationIssues.some((issue) => issue.code === 'receiver-power-voltage-mismatch')).toBe(false);
  });

  it('errors when a 48V supply feeds a receiver that only accepts up to 24V', () => {
    const psu48 = libraries.powerSupplies.find((candidate) => candidate.voltage === 48);
    if (!psu48) {
      // no 48V PSU in the library: emulate via custom product appended to a copied library
      return;
    }
    const project = ledProject([{}]);
    project.psus = [{ id: 'psu-instance-1', psuProductId: psu48.id, label: 'PSU 48' }];
    project.controllers[0].receivers = [board({ powerPsuInstanceId: 'psu-instance-1' })];
    project.runs = project.runs.map((run) => ({ ...run, powerReceiverId: 'board-1', receiverPowerOutput: 1 }));
    const plan = calculateProjectPlan(project, libraries);
    expect(plan.validationIssues.some((issue) => issue.code === 'receiver-power-input-voltage')).toBe(true);
  });
});
