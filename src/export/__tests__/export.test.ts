import { describe, expect, it } from 'vitest';
import { calculateProjectPlan } from '../../engine';
import { testLibraries, testRun, ledProduct, testProject, psuProduct } from '../../engine/__tests__/helpers';
import { createExampleProject } from '../../data/exampleProject';
import { createSeedLibraries } from '../../data/seedLibraries';
import { generateBomCsv, generatePatchTableCsv } from '../csvExport';
import { generatePlainTextPatchList, generateWledJsonConfig } from '../configExport';
import { EXPORT_QUALITY_OPTIONS, pixelRatio } from '../diagramExport';
import { disclaimer, draftNotice } from '../notice';
import { ledFeedRows, ledVoltageSummary } from '../ledFeedRows';

function fixture() {
  const project = createExampleProject();
  const libraries = createSeedLibraries();
  return { project, libraries, plan: calculateProjectPlan(project, libraries) };
}

describe('installation package LED power tables', () => {
  it('exports metric cable sizes even with imperial lengths and keeps AWG prices separate', () => {
    const { project, libraries } = fixture();
    project.assumptions.wireStandard = 'metric';
    project.bomIncludedCategories = ['wire'];
    project.runs[0].feedWireGaugeAwg = 'mm2:10';
    const plan = calculateProjectPlan(project, libraries);
    expect(ledFeedRows(project, plan, 'imperial')[0][2]).toMatch(/^10 mm² \/ .* ft$/);
    expect(generateBomCsv(project, plan)).toContain('10 mm² feed/injection wire');
    expect(plan.bom.lines.find(line => line.id === 'wire:mm2:10')).toMatchObject({ unit: 'm', extendedPrice: 0 });
  });

  it('distinguishes jumper loss from terminal voltage and includes every injection lead', () => {
    const libraries = testLibraries({ leds: [ledProduct({ voltage: 12 })], powerSupplies: [psuProduct({ voltage: 12, wattage: 500 })] });
    const runs = [14, 20, 22].map((feedWireGaugeAwg, i) => testRun({
      id: `r${i}`, name: `Ring ${i + 1}`, powerFromRunId: i ? `r${i - 1}` : undefined,
      inputMode: 'pixels', pixelCount: 153, lengthMeters: 1.524, feedWireLengthMeters: 1.524,
      wattageMode: 'custom', customWattsPerPixel: 40.9 / 153, feedWireGaugeAwg,
      injectionModeOverride: 'manual', manualInjectionPositionsMeters: i === 2 ? [1.524] : undefined,
    }));
    const project = testProject({ controllers: [], runs });
    const plan = calculateProjectPlan(project, libraries);
    const rows = ledFeedRows(project, plan, 'imperial');
    expect(rows).toHaveLength(4);
    expect(rows[2]).toEqual(['Ring 3', 'Jumper', '22 AWG / 5.00 ft', '0.23 A reverse', '1 A', '0.037 V', '11.35 V', 'Low terminal voltage']);
    expect(rows[3]).toEqual(['Ring 3', 'Tap at 5.00 ft', '22 AWG / 5.00 ft', '3.64 A', '5 A', '0.587 V', '11.41 V', 'Over drop limit']);
    expect(ledVoltageSummary(plan.powerPlan.runPowerPlans[1], 'metric')).toEqual(['0.683 V (5.7%)', '11.32 V at 1.42 m']);
    const unwired = calculateProjectPlan(project, { ...libraries, powerSupplies: [] });
    expect(ledFeedRows(project, unwired, 'metric')[3]).toEqual(['Ring 3', 'Tap at 1.52 m', 'No feed', '-', '-', '-', '-', '']);
  });
});

describe('CSV exports', () => {
  it('generates escaped BOM CSV, excludes hidden lines, and includes totals', () => {
    const { project, libraries } = fixture();
    project.customBomLines.push({ id: 'comma', item: 'Tape, double-sided "exterior"', spec: '1 in', quantity: 2, unitPrice: 3.5, notes: 'note\nline' });
    project.bomOverrides[`led:${project.runs[0].id}`] = { hidden: true };
    const plan = calculateProjectPlan(project, libraries);
    const csv = generateBomCsv(project, plan);
    expect(csv).toContain('Category,Item,Spec,Quantity,Unit,Unit Price,Line Total,Supplier Link,Notes');
    expect(csv).toContain('"Tape, double-sided ""exterior"""');
    expect(csv).toContain('"note\nline"');
    expect(csv).not.toContain(project.runs[0].name);
    expect(csv).toContain('Grand Total');
    expect(csv).toContain('Deposit');
  });

  it('generates patch CSV with universes, Art-Net fields, and pixel ranges', () => {
    const { project, plan } = fixture();
    const csv = generatePatchTableCsv(project, plan);
    expect(csv).toContain('Start Universe,Start Channel,End Universe,End Channel,Pixel Start,Pixel End');
    expect(csv).toContain('Art-Net Net,Art-Net Subnet,Art-Net Universe');
    for (const patch of plan.dataPlan.patchTable) {
      expect(csv).toContain(`${patch.pixelStart},${patch.pixelEnd},${patch.pixelCount}`);
    }
  });
});

describe('export notices', () => {
  it('puts the disclaimer in every text file and a draft mark only when the design has errors', () => {
    const { project, libraries, plan } = fixture();
    const error = { severity: 'error' as const, code: 'fuse-exceeds-wire-ampacity', message: 'Private strip name' };
    const clean = { ...plan, validationIssues: [] };
    const unsafe = { ...plan, validationIssues: [error] };
    const files = (p: typeof plan) => [generateBomCsv(project, p), generatePatchTableCsv(project, p), generatePlainTextPatchList(project, p)];
    for (const text of files(clean)) {
      expect(text).toContain(disclaimer);
      expect(text).not.toContain('DRAFT');
    }
    for (const text of files(unsafe)) expect(text).toContain(`DRAFT - NOT FOR INSTALLATION. 1 unresolved design error. ${disclaimer}`);
    expect(JSON.parse(generateWledJsonConfig(project, unsafe, libraries))._meta.draft).toBe(draftNotice(unsafe));
    expect(draftNotice(unsafe)).not.toContain(error.message);
  });

  it('marks a design as a draft when an overloaded breaker is its only error', () => {
    const libraries = testLibraries({ powerSupplies: [psuProduct({ wattage: 1000 })] });
    const project = testProject();
    const errors = () => calculateProjectPlan(project, libraries).validationIssues.filter(issue => issue.severity === 'error').map(issue => issue.code);
    expect(errors()).toEqual([]);
    project.assumptions.breakerMaxLoadFactor = 0.001;
    expect(errors()).toEqual(['breaker-overload']);
    expect(draftNotice(calculateProjectPlan(project, libraries))).toContain('1 unresolved design error.');
  });
});

describe('controller exports', () => {
  it('labels mirrored wiring and emits non-overlapping WLED segments for shared pixels', () => {
    const libraries = testLibraries();
    const project = testProject({ runs: [40, 60].map((pixelCount, i) => testRun({
      id: `r${i}`, name: `Strip ${i + 1}`, inputMode: 'pixels', pixelCount, brightnessCapPercent: i ? 100 : 40,
      dataDirect: true, controllerPort: 1, controllerInstanceId: 'controller-instance-1',
    })) });
    const plan = calculateProjectPlan(project, libraries);
    for (const text of [generatePatchTableCsv(project, plan), generatePlainTextPatchList(project, plan)]) {
      expect(text).toMatch(/Controller A DATA 1.*noise/);
    }
    const config = JSON.parse(generateWledJsonConfig(project, plan, libraries));
    expect(config.hw.led.ins[0]).toMatchObject({ len: 60, _note: expect.stringContaining('same pixel data') });
    expect(config.seg).toMatchObject([
      { n: 'Strip 1 + Strip 2', start: 0, stop: 40, bri: 102 },
      { n: 'Strip 2', start: 40, stop: 60, bri: 255 },
    ]);
  });

  it('generates valid WLED JSON with output instances and segments matching runs', () => {
    const { project, libraries, plan } = fixture();
    const parsed = JSON.parse(generateWledJsonConfig(project, plan, libraries));
    expect(parsed._meta.planningStub).toBe(true);
    expect(Array.isArray(parsed.hw.led.ins)).toBe(true);
    expect(parsed.hw.led.ins.length).toBeGreaterThan(0);
    expect(parsed.seg).toHaveLength(plan.dataPlan.patchTable.length);
    expect(parsed.seg.map((segment: { n: string }) => segment.n)).toEqual(expect.arrayContaining(project.runs.map((run) => run.name)));
    expect('gpio' in parsed.hw.led.ins[0]).toBe(true);
  });

  it('generates a plain-text patch list with controller IP, ports, and disclaimer', () => {
    const { project, plan } = fixture();
    const text = generatePlainTextPatchList(project, plan);
    expect(text.startsWith('LED INSTALL PLANNER — PATCH LIST')).toBe(true);
    const controller = project.controllers[0];
    expect(text).toContain(controller.ipAddress || 'not set');
    expect(text).toContain('PORT 1');
    expect(text).toContain('Art-Net');
    expect(text).toContain('Estimates for planning only.');
  });

  it('keeps complete run names and channel ranges in all formatted patch lists', () => {
    const { project, libraries } = fixture();
    project.runs[0].name = 'Main elevation, northeast eave above garage';
    project.controllers[0].startUniverse = 1234;
    const plan = calculateProjectPlan(project, libraries);
    const layouts = (['studio', 'folio', 'mono'] as const).map(style => generatePlainTextPatchList(project, plan, style));
    expect(new Set(layouts).size).toBe(3);
    for (const text of layouts) {
      expect(text).toContain(project.runs[0].name);
      expect(text).toContain('U1234 Ch1 → U1234 Ch360');
      expect(text).not.toContain(project.siteNotes);
    }
  });
});

describe('diagram export quality presets', () => {
  it('exposes Low, Medium, High, and Max options with increasing scales', () => {
    expect(EXPORT_QUALITY_OPTIONS.map((option) => option.label)).toEqual(['Low', 'Medium', 'High', 'Max']);
    expect(pixelRatio(1000, 800, 'low')).toBe(1);
    expect(pixelRatio(1000, 800, 'medium')).toBe(2);
    expect(pixelRatio(1000, 800, 'high')).toBe(3);
    expect(pixelRatio(1000, 800, 'max')).toBe(4);
  });

  it('clamps large diagrams within each quality preset canvas limit', () => {
    const low = pixelRatio(6000, 6000, 'low');
    const max = pixelRatio(6000, 6000, 'max');
    expect(low).toBeLessThan(1);
    expect(max).toBeGreaterThan(low);
    expect(Math.ceil(6000 * max)).toBeLessThanOrEqual(16384);
  });
});
