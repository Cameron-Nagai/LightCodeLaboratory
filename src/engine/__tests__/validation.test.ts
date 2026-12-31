import { describe, expect, it } from 'vitest';
import { calculateProjectPlan } from '../index';
import { distroProduct, ledProduct, psuProduct, receiverProduct, testLibraries, testProject, testRun } from './helpers';

function codes(project: ReturnType<typeof testProject>, libraries = testLibraries()): string[] {
  return calculateProjectPlan(project, libraries).validationIssues.map((issue) => issue.code);
}

describe('validateProjectPlan', () => {
  it('reports missing LED products with an actionable fix', () => {
    const project = { ...testProject(), runs: [testRun({ ledProductId: 'missing' })] };
    const issues = calculateProjectPlan(project, testLibraries()).validationIssues;
    expect(issues.some((issue) => issue.code === 'missing-led-product' && issue.severity === 'error' && issue.runId === 'run-1')).toBe(true);
    expect(issues.find((issue) => issue.code === 'missing-led-product')?.suggestedFix).toBeTruthy();
  });

  it('warns when custom or preset wattage configuration is incomplete', () => {
    const customProject = { ...testProject(), runs: [testRun({ wattageMode: 'custom' as const })] };
    const presetProject = { ...testProject(), runs: [testRun({ wattageMode: 'preset' as const, wattagePresetId: 'unknown' })] };
    expect(codes(customProject)).toContain('missing-custom-wattage');
    expect(codes(presetProject)).toContain('missing-wattage-preset');
  });

  it('reports port overloads and low FPS warnings', () => {
    const run = testRun({ inputMode: 'pixels', pixelCount: 1500, lengthMeters: 25, controllerInstanceId: 'controller-instance-1', controllerPort: 1 });
    const baseLibraries = testLibraries();
    const libraries = { ...baseLibraries, controllers: [{ ...baseLibraries.controllers[0], maxPixelsPerPort: 1000, maxPixelsTotal: 8000 }] };
    const project = { ...testProject(), runs: [run] };
    const issueList = calculateProjectPlan(project, libraries).validationIssues;
    expect(issueList.some((issue) => issue.code === 'port-overload' && issue.severity === 'error')).toBe(true);
    expect(issueList.some((issue) => issue.code === 'low-fps' && issue.severity === 'warning')).toBe(true);
  });

  it('reports unassignable auto runs when controller capacity is insufficient', () => {
    const runs = [
      testRun({ id: 'run-a', inputMode: 'pixels', pixelCount: 500, lengthMeters: 8.34 }),
      testRun({ id: 'run-b', inputMode: 'pixels', pixelCount: 500, lengthMeters: 8.34 }),
      testRun({ id: 'run-c', inputMode: 'pixels', pixelCount: 500, lengthMeters: 8.34 }),
      testRun({ id: 'run-d', inputMode: 'pixels', pixelCount: 500, lengthMeters: 8.34 }),
      testRun({ id: 'run-e', inputMode: 'pixels', pixelCount: 1, lengthMeters: 0.02 }),
    ];
    const project = { ...testProject(), runs };
    expect(codes(project)).toContain('unassigned-run');
  });

  it('detects mixed voltages in manual PSU groups', () => {
    const libraries = testLibraries({
      leds: [ledProduct(), ledProduct({ id: 'led-12', voltage: 12 })],
      powerSupplies: [psuProduct(), psuProduct({ id: 'psu-12', voltage: 12 })],
    });
    const runs = [
      testRun({ id: 'run-a', psuGroupId: 'shared' }),
      testRun({ id: 'run-b', ledProductId: 'led-12', psuGroupId: 'shared' }),
    ];
    const project = { ...testProject(), runs };
    const issueList = calculateProjectPlan(project, libraries).validationIssues;
    expect(issueList.some((issue) => issue.code === 'mixed-voltage-psu-group' && issue.severity === 'error')).toBe(true);
  });

  it('warns when total mains current exceeds one breaker continuous limit', () => {
    const run = testRun({ inputMode: 'pixels', pixelCount: 4500, lengthMeters: 75 });
    const project = { ...testProject(), controllers: [], runs: [run] };
    const libraries = testLibraries();
    const issueList = calculateProjectPlan(project, libraries).validationIssues;
    expect(issueList.some((issue) => issue.code === 'breaker-overload' && issue.severity === 'error')).toBe(true);
  });

  it('reports unsupported controller protocols', () => {
    const base = testProject();
    const project = { ...base, controllers: [{ ...base.controllers[0], protocol: 'WLED' as const }] };
    expect(codes(project)).toContain('unsupported-controller-protocol');
  });

  it('explains when a standalone controller cannot receive network data', () => {
    const base = testProject();
    const libraries = testLibraries();
    libraries.controllers = libraries.controllers.map((product) => ({ ...product, protocolsSupported: [] }));
    const project = { ...base, controllers: [{ ...base.controllers[0], protocol: 'Art-Net' as const }] };
    const issueList = calculateProjectPlan(project, libraries).validationIssues;
    const protocolIssue = issueList.find((issue) => issue.code === 'unsupported-controller-protocol');
    expect(protocolIssue).toBeDefined();
    expect(protocolIssue!.message).toContain('standalone/local-control device');
    expect(protocolIssue!.message).not.toContain('does not list support');
  });

  it('reports missing custom injection intervals instead of silently choosing one', () => {
    const project = { ...testProject(), runs: [testRun({ injectionModeOverride: 'custom_interval' as const })] };
    expect(codes(project)).toContain('invalid-injection-interval');
  });

  it('warns when no controller instances are defined', () => {
    const project = { ...testProject(), controllers: [] };
    expect(codes(project)).toContain('no-controllers-defined');
  });

  it('includes voltage-drop and unsafe fuse/wire issues where applicable', () => {
    const project = testProject({ runs: [testRun({ injectionModeOverride: 'manual' })] });
    const issueList = calculateProjectPlan(project, testLibraries()).validationIssues;
    expect(issueList.some((issue) => issue.code === 'voltage-drop')).toBe(true);
  });

  it('reports an unsupported injection gauge without crediting that feed', () => {
    const project = testProject({ runs: [testRun({
      injectionModeOverride: 'manual', manualInjectionPositionsMeters: [5], injectionGaugesAwg: { 'manual:5': 19 },
    })] });
    const plan = calculateProjectPlan(project, testLibraries());
    expect(plan.validationIssues.some((issue) => issue.code === 'power-sharing-unverified')).toBe(true);
    expect(plan.powerPlan.runPowerPlans[0].chainInputAmps).toBeCloseTo(18);
  });

  it('does not credit a tap with an open return', () => {
    const project = testProject({
      runs: [testRun({ injectionModeOverride: 'manual', manualInjectionPositionsMeters: [5] })],
      dcReturns: { [JSON.stringify(['run:run-1', 'manual:5'])]: null },
    });
    const plan = calculateProjectPlan(project, testLibraries());
    expect(plan.powerPlan.runPowerPlans[0].circuit).toBeUndefined();
    expect(plan.powerPlan.runPowerPlans[0].chainInputAmps).toBeCloseTo(18);
    expect(plan.validationIssues).toContainEqual(expect.objectContaining({ code: 'power-sharing-unverified', runId: 'run-1' }));
  });

  it('requires a feeding PSU once runs are assigned to a distro', () => {
    const project = testProject({
      distros: [{ id: 'distro-instance-1', distroLibraryId: 'distro-1', label: 'Distro A' }],
      runs: [testRun({ distroInstanceId: 'distro-instance-1' })],
    });
    const issueList = calculateProjectPlan(project, testLibraries()).validationIssues;
    expect(issueList.some((issue) => issue.code === 'missing-distro-psu' && issue.severity === 'error' && issue.distroId === 'distro-instance-1')).toBe(true);
  });

  it('does not require a PSU for an empty distro and accepts a complete assignment', () => {
    const base = testLibraries();
    const project = testProject({
      distros: [
        { id: 'distro-instance-1', distroLibraryId: 'distro-1', label: 'Empty Distro' },
        { id: 'distro-instance-2', distroLibraryId: 'distro-1', label: 'Loaded Distro', psuProductId: base.powerSupplies[0].id },
      ],
      runs: [testRun({ distroInstanceId: 'distro-instance-2' })],
    });
    const issueList = calculateProjectPlan(project, testLibraries()).validationIssues;
    expect(issueList.some((issue) => issue.code === 'missing-distro-psu')).toBe(false);
  });

  it('reports runs referencing missing distro instances', () => {
    const project = testProject({ runs: [testRun({ distroInstanceId: 'gone' })] });
    expect(codes(project)).toContain('missing-distro-instance');
  });

  it('reports mixed voltages and PSU voltage mismatches on distros', () => {
    const libraries = testLibraries({
      leds: [ledProduct(), ledProduct({ id: 'led-12', voltage: 12 })],
      powerSupplies: [psuProduct(), psuProduct({ id: 'psu-12', voltage: 12 })],
    });
    const mixedProject = testProject({
      distros: [{ id: 'distro-instance-1', distroLibraryId: 'distro-1', label: 'D', psuProductId: 'psu-100-5' }],
      runs: [
        testRun({ id: 'run-a', distroInstanceId: 'distro-instance-1' }),
        testRun({ id: 'run-b', ledProductId: 'led-12', distroInstanceId: 'distro-instance-1' }),
      ],
    });
    expect(codes(mixedProject, libraries)).toContain('mixed-voltage-distro');

    const mismatchProject = testProject({
      distros: [{ id: 'distro-instance-1', distroLibraryId: 'distro-1', label: 'D', psuProductId: 'psu-12' }],
      runs: [testRun({ distroInstanceId: 'distro-instance-1' })],
    });
    expect(codes(mismatchProject, libraries)).toContain('distro-psu-voltage-mismatch');
  });

  it('reports distro output count, per-output current, input, and PSU overloads', () => {
    const libraries = testLibraries({
      powerSupplies: [psuProduct({ id: 'psu-small', wattage: 10 })],
      distros: [distroProduct({ outputCount: 2 })],
    });
    const project = testProject({
      distros: [{ id: 'distro-instance-1', distroLibraryId: 'distro-1', label: 'D', psuProductId: 'psu-small' }],
      runs: [testRun({ inputMode: 'pixels', pixelCount: 300, lengthMeters: 5, injectionModeOverride: 'common_rule', distroInstanceId: 'distro-instance-1' })],
    });
    const issueList = calculateProjectPlan(project, libraries).validationIssues;
    const issueCodes = issueList.map((issue) => issue.code);
    expect(issueCodes).toContain('distro-output-count-exceeded');
    expect(issueCodes).toContain('distro-psu-overload');
  });

  it('reports runs referencing missing PSU instances and conflicting power assignments', () => {
    const missingProject = testProject({ runs: [testRun({ psuInstanceId: 'gone' })] });
    expect(codes(missingProject)).toContain('missing-psu-instance');

    const conflictProject = testProject({
      psus: [{ id: 'inst-1', psuProductId: 'psu-100-5', label: 'S' }],
      distros: [{ id: 'distro-instance-1', distroLibraryId: 'distro-1', label: 'D', psuProductId: 'psu-100-5' }],
      runs: [testRun({ psuInstanceId: 'inst-1', distroInstanceId: 'distro-instance-1' })],
    });
    expect(codes(conflictProject)).toContain('conflicting-power-assignment');
  });

  it('reports PSU instance overload, voltage mismatch, and missing products', () => {
    const libraries = testLibraries({ powerSupplies: [psuProduct({ id: 'psu-small', wattage: 10 })] });
    const overloaded = testProject({
      psus: [{ id: 'inst-1', psuProductId: 'psu-small', label: 'Small' }],
      runs: [testRun({ psuInstanceId: 'inst-1' })],
    });
    expect(codes(overloaded, libraries)).toContain('psu-instance-overload');

    const mismatchLibraries = testLibraries({
      leds: [ledProduct(), ledProduct({ id: 'led-12', voltage: 12 })],
      powerSupplies: [psuProduct()],
    });
    const mismatch = testProject({
      psus: [{ id: 'inst-1', psuProductId: 'psu-100-5', label: 'S' }],
      runs: [testRun({ ledProductId: 'led-12', psuInstanceId: 'inst-1' })],
    });
    expect(codes(mismatch, mismatchLibraries)).toContain('psu-instance-voltage-mismatch');

    const missingProduct = testProject({
      psus: [{ id: 'inst-1', psuProductId: 'missing-product', label: 'S' }],
      runs: [],
    });
    expect(codes(missingProduct)).toContain('missing-psu-instance-product');
  });

  it('reports distros referencing missing PSU instances', () => {
    const project = testProject({
      distros: [{ id: 'distro-instance-1', distroLibraryId: 'distro-1', label: 'D', psuInstanceId: 'gone' }],
      runs: [testRun({ distroInstanceId: 'distro-instance-1' })],
    });
    expect(codes(project)).toContain('missing-distro-psu-instance');
  });

  it('accepts a valid distro fed by a PSU instance without legacy product errors', () => {
    const base = testLibraries({ powerSupplies: [psuProduct({ id: 'psu-big', wattage: 300 })] });
    const project = testProject({
      psus: [{ id: 'inst-1', psuProductId: 'psu-big', label: 'S' }],
      distros: [{ id: 'distro-instance-1', distroLibraryId: 'distro-1', label: 'D', psuInstanceId: 'inst-1' }],
      runs: [testRun({ distroInstanceId: 'distro-instance-1' })],
    });
    const issueCodes = codes(project, base);
    expect(issueCodes).not.toContain('missing-distro-psu');
    expect(issueCodes).not.toContain('missing-distro-psu-instance');
    expect(issueCodes).not.toContain('missing-distro-psu-product');
    expect(issueCodes).not.toContain('psu-instance-overload');
  });

  it('reports missing distro library products and missing distro controllers', () => {
    const missingProduct = testProject({
      distros: [{ id: 'distro-instance-1', distroLibraryId: 'missing-product', label: 'D' }],
      runs: [],
    });
    expect(codes(missingProduct)).toContain('missing-distro-product');

    const missingController = testProject({
      distros: [{ id: 'distro-instance-1', distroLibraryId: 'distro-1', label: 'D', controllerInstanceId: 'missing-controller' }],
      runs: [],
    });
    expect(codes(missingController)).toContain('missing-distro-controller');
  });
});

describe('controller power and common DC ground validation', () => {
  function multiPsuProject(topology?: 'none' | 'bridge_psu' | 'busbar_psu') {
    const base = testProject();
    const controller = base.controllers[0];
    return testProject({
      dcGroundTopology: topology,
      psus: [
        { id: 'psu-a', psuProductId: 'psu-100-5', label: 'PSU A' },
        { id: 'psu-b', psuProductId: 'psu-100-5', label: 'PSU B' },
      ],
      runs: [
        testRun({ id: 'run-a', psuInstanceId: 'psu-a', controllerInstanceId: controller.id, controllerPort: 1 }),
        testRun({ id: 'run-b', psuInstanceId: 'psu-b', controllerInstanceId: controller.id, controllerPort: 2 }),
      ],
    });
  }

  it('reports missing and conflicting controller power assignments', () => {
    const base = testProject();
    const missingPsu = testProject({ controllers: [{ ...base.controllers[0], powerPsuInstanceId: 'missing-psu' }] });
    const missingDistro = testProject({ controllers: [{ ...base.controllers[0], powerDistroInstanceId: 'missing-distro' }] });
    const conflicting = testProject({
      psus: [{ id: 'psu-a', psuProductId: 'psu-100-5', label: 'PSU A' }],
      distros: [{ id: 'distro-a', distroLibraryId: 'distro-1', label: 'Distro A' }],
      controllers: [{ ...base.controllers[0], powerPsuInstanceId: 'psu-a', powerDistroInstanceId: 'distro-a' }],
    });
    expect(codes(missingPsu)).toContain('missing-controller-power-psu');
    expect(codes(missingDistro)).toContain('missing-controller-power-distro');
    expect(codes(conflicting)).toContain('conflicting-controller-power');
  });

  it('warns when controller power voltage is unsupported', () => {
    const libraries = testLibraries({
      controllers: [{ ...testLibraries().controllers[0], outputVoltages: [5] }],
      powerSupplies: [psuProduct({ id: 'psu-12', voltage: 12 })],
    });
    const base = testProject();
    const project = testProject({
      psus: [{ id: 'psu-a', psuProductId: 'psu-12', label: '12V PSU' }],
      controllers: [{ ...base.controllers[0], powerPsuInstanceId: 'psu-a' }],
    });
    expect(calculateProjectPlan(project, libraries).validationIssues).toContainEqual(expect.objectContaining({ code: 'controller-power-voltage-mismatch', severity: 'error' }));
  });

  it('uses the automatic group voltage for a controller powered through an empty auto-fed distro', () => {
    const libraries = testLibraries({
      controllers: [{ ...testLibraries().controllers[0], outputVoltages: [12] }],
    });
    const base = testProject();
    const project = testProject({
      runs: [],
      distros: [{ id: 'distro-a', distroLibraryId: 'distro-1', label: 'Distro A', autoSupply: { groupId: 'voltage:5', voltage: 5 } }],
      controllers: [{ ...base.controllers[0], powerDistroInstanceId: 'distro-a' }],
    });
    expect(calculateProjectPlan(project, libraries).validationIssues).toContainEqual(expect.objectContaining({ code: 'controller-power-voltage-mismatch', severity: 'error' }));
  });

  it('warns for a multi-supply controller with no common ground and clears when bonded', () => {
    expect(codes(multiPsuProject())).toContain('missing-common-dc-ground');
    expect(codes(multiPsuProject('none'))).toContain('missing-common-dc-ground');
    expect(codes(multiPsuProject('bridge_psu'))).not.toContain('missing-common-dc-ground');
    expect(codes(multiPsuProject('busbar_psu'))).not.toContain('missing-common-dc-ground');
  });
});

describe('data line length validation', () => {
  function issuesFor(project: ReturnType<typeof testProject>, libraries = testLibraries()) {
    return calculateProjectPlan(project, libraries).validationIssues;
  }

  it('does not report a data-line issue below the default 12 ft warning length', () => {
    const project = testProject({ runs: [testRun({ feedWireLengthMeters: 11 / 3.280839895 })] });
    const issueCodes = issuesFor(project).map((issue) => issue.code);
    expect(issueCodes).not.toContain('data-line-length-warning');
    expect(issueCodes).not.toContain('data-line-length-exceeded');
  });

  it.each([12, 14])('warns at %i ft when below the default 16 ft maximum', (feet) => {
    const project = testProject({ runs: [testRun({ feedWireLengthMeters: feet / 3.280839895 })] });
    const issue = issuesFor(project).find((candidate) => candidate.code === 'data-line-length-warning');
    expect(issue?.severity).toBe('warning');
    expect(issue?.runId).toBe('run-1');
    expect(issue?.message).toContain(`${feet.toFixed(1)} ft`);
    expect(issuesFor(project).some((candidate) => candidate.code === 'data-line-length-exceeded')).toBe(false);
  });

  it.each([16, 20])('errors at %i ft because it is at or above the default 16 ft maximum', (feet) => {
    const project = testProject({ runs: [testRun({ feedWireLengthMeters: feet / 3.280839895 })] });
    const issue = issuesFor(project).find((candidate) => candidate.code === 'data-line-length-exceeded');
    expect(issue?.severity).toBe('error');
    expect(issue?.message).toContain(`${feet.toFixed(1)} ft`);
    expect(issuesFor(project).some((candidate) => candidate.code === 'data-line-length-warning')).toBe(false);
  });

  it('uses custom warning and maximum thresholds from project assumptions', () => {
    const base = testProject();
    const project = testProject({
      assumptions: {
        ...base.assumptions,
        dataLineWarningLengthMeters: 1,
        dataLineMaxLengthMeters: 2,
      },
      runs: [testRun({ feedWireLengthMeters: 1.5 })],
    });
    const issueList = issuesFor(project);
    expect(issueList.some((issue) => issue.code === 'data-line-length-warning')).toBe(true);
    expect(issueList.some((issue) => issue.code === 'data-line-length-exceeded')).toBe(false);

    const errorProject = { ...project, runs: [testRun({ feedWireLengthMeters: 2.5 })] };
    expect(issuesFor(errorProject).some((issue) => issue.code === 'data-line-length-exceeded')).toBe(true);
  });

  it('uses an explicit data wire length instead of the feed wire length', () => {
    const shorterDataLead = testProject({
      runs: [testRun({ feedWireLengthMeters: 20 / 3.280839895, dataWireLengthMeters: 8 / 3.280839895 })],
    });
    const shorterCodes = issuesFor(shorterDataLead).map((issue) => issue.code);
    expect(shorterCodes).not.toContain('data-line-length-warning');
    expect(shorterCodes).not.toContain('data-line-length-exceeded');

    const longerDataLead = testProject({
      runs: [testRun({ feedWireLengthMeters: 8 / 3.280839895, dataWireLengthMeters: 12 / 3.280839895 })],
    });
    expect(issuesFor(longerDataLead).some((issue) => issue.code === 'data-line-length-warning')).toBe(true);
  });

  it('skips implicit length checks for daisy-chained secondary runs but validates explicit overrides', () => {
    const base = testProject();
    const controllerId = base.controllers[0].id;
    const chainedProject = testProject({
      runs: [
        testRun({ id: 'run-primary', name: 'Primary', controllerInstanceId: controllerId, controllerPort: 1 }),
        testRun({ id: 'run-secondary', name: 'Secondary', feedWireLengthMeters: 20 / 3.280839895, controllerInstanceId: controllerId, controllerPort: 1 }),
      ],
    });
    const issueList = issuesFor(chainedProject);
    expect(issueList.some(issue => issue.code === 'split-data-output')).toBe(false);
    expect(issueList.some((issue) => issue.code === 'data-line-length-exceeded' && issue.runId === 'run-secondary')).toBe(false);
    expect(issueList.some((issue) => issue.code === 'data-line-length-exceeded' && issue.runId === 'run-primary')).toBe(false);

    const explicitProject = {
      ...chainedProject,
      runs: chainedProject.runs.map((run) => run.id === 'run-secondary' ? { ...run, dataWireLengthMeters: 20 / 3.280839895 } : run),
    };
    expect(issuesFor(explicitProject).some((issue) => issue.code === 'data-line-length-exceeded' && issue.runId === 'run-secondary')).toBe(true);

    const split = { ...chainedProject, runs: chainedProject.runs.map(run => ({ ...run, dataDirect: true })) };
    const issues = issuesFor(split);
    expect(issues.find(i => i.code === 'split-data-output')).toMatchObject({ severity: 'warning', controllerId, port: 1 });
    expect(issues.some(i => i.code === 'data-line-length-exceeded' && i.runId === 'run-secondary')).toBe(true);
    expect(issues.some(i => i.code === 'port-overload')).toBe(false);
  });

  it('skips implicit length checks for long-range controller runs but validates explicit overrides', () => {
    const libraries = testLibraries({
      controllers: [{ ...testLibraries().controllers[0], longRange: { maxReceivers: 2, receiverProductIds: ['receiver-1'] } }],
      receivers: [receiverProduct({ id: 'receiver-1' })],
    });
    const longRangeControllers = [{
      ...testProject().controllers[0],
      receivers: [{ id: 'board-1', label: 'Receiver 1', receiverProductId: 'receiver-1', senderPort: 1 }],
    }];
    const project = testProject({ controllers: longRangeControllers, runs: [testRun({ feedWireLengthMeters: 20 / 3.280839895 })] });
    expect(issuesFor(project, libraries).some((issue) => issue.code === 'data-line-length-exceeded')).toBe(false);

    const explicitProject = testProject({ controllers: longRangeControllers, runs: [testRun({ feedWireLengthMeters: 1, dataWireLengthMeters: 20 / 3.280839895 })] });
    expect(issuesFor(explicitProject, libraries).some((issue) => issue.code === 'data-line-length-exceeded')).toBe(true);
  });
});

describe('explicit run chain validation', () => {
  function issuesFor(project: ReturnType<typeof testProject>, libraries = testLibraries()) {
    return calculateProjectPlan(project, libraries).validationIssues;
  }

  it('warns once per power chain and links to its first strip regardless of run order', () => {
    const ring = (n: number, source?: number) => testRun({
      id: `ring-${n}`, name: `Ring ${n}`, powerFromRunId: source ? `ring-${source}` : undefined,
      inputMode: 'pixels', pixelCount: 100, wattageMode: 'custom', customWattsPerPixel: 0.4084,
      injectionModeOverride: 'manual', feedWireLengthMeters: 3.048, feedWireGaugeAwg: 14,
    });
    const project = testProject({ runs: [
      ring(3, 2), ring(5, 4), ring(1), ring(4), ring(2, 1), ring(6, 5),
      testRun({ id: 'data-only', dataFromRunId: 'ring-3' }),
    ] });
    const libraries = testLibraries({ leds: [ledProduct({ voltage: 12 })], powerSupplies: [psuProduct({ voltage: 12, wattage: 300 })] });
    const warnings = issuesFor(project, libraries).filter((issue) => issue.code === 'power-chain-pass-through-unrated');
    expect(warnings).toHaveLength(2);
    for (const start of [1, 4]) {
      const warning = warnings.find((issue) => issue.runId === `ring-${start}`);
      expect(warning?.severity).toBe('warning');
      expect(warning?.message).toContain(`"Ring ${start}" to "Ring ${start + 2}"`);
      expect(warning?.message).toContain('copper traces or connectors');
      expect(warning?.message).toContain('10.21 A in, 6.81 A passed on');
    }
  });

  it('reports reverse current from a downstream injection in the first strip pass-through estimate', () => {
    const project = testProject({ runs: [
      testRun({ id: 'a', lengthMeters: 1, injectionModeOverride: 'manual' }),
      testRun({ id: 'b', lengthMeters: 1, powerFromRunId: 'a', injectionModeOverride: 'manual', manualInjectionPositionsMeters: [0.5] }),
    ] });
    const warnings = issuesFor(project).filter((issue) => issue.code === 'power-chain-pass-through-unrated');
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toContain('3.52 A in, 0.08 A flowing back from the next strip');
  });

  it('rejects power chains across effective voltage mismatches', () => {
    const libraries = testLibraries({ leds: [ledProduct({ id: 'led-5', voltage: 5 }), ledProduct({ id: 'led-12', voltage: 12 })] });
    const project = testProject({
      runs: [
        testRun({ id: 'run-a', name: 'A', ledProductId: 'led-5' }),
        testRun({ id: 'run-b', name: 'B', ledProductId: 'led-12', powerFromRunId: 'run-a' }),
      ],
    });
    const issues = issuesFor(project, libraries);
    expect(issues.some((issue) => issue.code === 'power-chain-voltage-mismatch' && issue.runId === 'run-b')).toBe(true);
    expect(issues.some((issue) => issue.code === 'power-chain-pass-through-unrated')).toBe(false);
  });

  it('warns once per shared data output, including when the upstream strip is disconnected', () => {
    const project = testProject({
      runs: [
        testRun({ id: 'run-a', name: 'A', lengthMeters: 1 }),
        ...['b', 'c', 'd'].map(id => testRun({ id, lengthMeters: 1, dataFromRunId: 'run-a' })),
      ],
    });
    for (const dataDisconnected of [false, true]) {
      project.runs[0].dataDisconnected = dataDisconnected;
      const issues = issuesFor(project);
      expect(issues.filter(i => i.code === 'split-data-output')).toEqual([expect.objectContaining({
        severity: 'warning', runId: 'run-a', message: expect.stringMatching(/A DOUT feeds 3 cables.*noise.*same pixel data/i),
      })]);
      expect(issues.some(i => i.code === 'invalid-data-chain')).toBe(false);
    }
  });

  it('rejects cyclic and direct-conflicting links with actionable messages', () => {
    const cyclic = testProject({
      runs: [
        testRun({ id: 'run-a', name: 'A', powerFromRunId: 'run-b' }),
        testRun({ id: 'run-b', name: 'B', powerFromRunId: 'run-a' }),
      ],
    });
    const cyclicIssue = issuesFor(cyclic).find((issue) => issue.code === 'invalid-power-chain');
    expect(cyclicIssue?.suggestedFix).toContain('each power chain');
    expect(cyclicIssue?.suggestedFix).not.toContain('${kind}');

    const directConflict = testProject({
      runs: [
        testRun({ id: 'run-a', name: 'A' }),
        testRun({ id: 'run-b', name: 'B', powerFromRunId: 'run-a', distroInstanceId: 'distro-instance-1' }),
      ],
    });
    expect(issuesFor(directConflict).some((issue) => issue.code === 'conflicting-power-chain' && issue.runId === 'run-b')).toBe(true);
    for (const project of [cyclic, directConflict]) {
      expect(codes(project)).not.toContain('power-chain-pass-through-unrated');
    }
  });
});
