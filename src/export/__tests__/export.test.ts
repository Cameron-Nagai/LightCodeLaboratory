import { describe, expect, it } from 'vitest';
import { calculateProjectPlan } from '../../engine';
import { createExampleProject } from '../../data/exampleProject';
import { createSeedLibraries } from '../../data/seedLibraries';
import { generateBomCsv, generatePatchTableCsv } from '../csvExport';
import { generatePlainTextPatchList, generateWledJsonConfig } from '../configExport';

function fixture() {
  const project = createExampleProject();
  const libraries = createSeedLibraries();
  return { project, libraries, plan: calculateProjectPlan(project, libraries) };
}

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

describe('controller exports', () => {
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
    const controller = plan.effectiveProject.controllers[0];
    expect(text).toContain(controller.ipAddress || 'not set');
    expect(text).toContain('PORT 1');
    expect(text).toContain('Art-Net');
    expect(text).toContain('Estimates for planning only.');
  });
});
