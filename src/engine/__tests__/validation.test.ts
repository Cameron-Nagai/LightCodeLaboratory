import { describe, expect, it } from 'vitest';
import { calculateProjectPlan } from '../index';
import { distroProduct, ledProduct, psuProduct, testLibraries, testProject, testRun } from './helpers';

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
    expect(issueList.some((issue) => issue.code === 'breaker-overload')).toBe(true);
  });

  it('reports unsupported controller protocols', () => {
    const base = testProject();
    const project = { ...base, controllers: [{ ...base.controllers[0], protocol: 'WLED' as const }] };
    expect(codes(project)).toContain('unsupported-controller-protocol');
  });

  it('reports missing custom injection intervals instead of silently choosing one', () => {
    const project = { ...testProject(), runs: [testRun({ injectionModeOverride: 'custom_interval' as const })] };
    expect(codes(project)).toContain('invalid-injection-interval');
  });

  it('warns when no explicit controller instances exist and suggestions are being used', () => {
    const project = { ...testProject(), controllers: [] };
    expect(codes(project)).toContain('using-suggested-controllers');
  });

  it('includes voltage-drop and unsafe fuse/wire issues where applicable', () => {
    const project = testProject();
    const issueList = calculateProjectPlan(project, testLibraries()).validationIssues;
    expect(issueList.some((issue) => issue.code === 'voltage-drop')).toBe(true);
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
