import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it, vi } from 'vitest';
import { createExampleProject } from '../../data/exampleProject';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { testLibraries, testProject } from '../../engine/__tests__/helpers';
import { formatCurrency } from '../../engine/units';
import { projectSchema } from '../../types/schemas';
import { drawDiagram } from '../diagramExport';
import { disclaimer, draftNotice } from '../notice';
import { projectDocument } from '../pdfExport';
import { createReport } from '../pdfLayout';

// Only the SVG-to-PDF step requires a live browser. Inspect the real SVG input
// separately from the text and link annotations of the generated PDF pages.
vi.mock('../diagramExport', () => ({ drawDiagram: vi.fn() }));

async function readPdf(file: File) {
  const task = getDocument({ data: await file.arrayBuffer(), verbosity: 0 });
  const pages: string[] = [];
  const links: string[] = [];
  try {
    const pdf = await task.promise;
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      pages.push(content.items.map(item => 'str' in item ? item.str : '').join(' ').replace(/\s+/g, ' '));
      for (const annotation of await page.getAnnotations()) if (annotation.url) links.push(annotation.url);
    }
    return { pages, text: pages.join(' '), links };
  } finally {
    await task.destroy();
  }
}

const details = {
  preparedBy: 'Park Lighting', proposalScope: 'Illuminate the courtyard.', crewInstructions: 'Access via east gate.',
  siteNotes: 'Private site note $345', laborCostRate: 30, depositPercent: 25,
  customBomLines: [
    { id: 'kit', item: 'Seal kit', spec: 'Outdoor', quantity: 2, unitPrice: 50, supplierLink: 'https://parts.example/kit', notes: 'Private discount' },
    { id: 'spare', item: 'Hidden spare', spec: 'Optional', quantity: 1, unitPrice: 999 },
  ],
  bomOverrides: { 'custom:spare': { hidden: true } },
};

function quote() {
  const project = testProject({ ...details, runs: [], controllers: [] });
  const libraries = testLibraries();
  return { project, libraries, plan: calculateProjectPlan(project, libraries), unitSystem: 'metric' as const };
}

describe('project documents', () => {
  it('round-trips document fields and leaves legacy projects valid', () => {
    const original = createExampleProject();
    expect(projectSchema.parse(original).laborCostRate).toBeUndefined();
    const settings = { ...details, includeCustomerSignature: false };
    expect(projectSchema.parse({ ...original, ...settings })).toMatchObject(settings);
    expect(projectSchema.safeParse({ ...original, laborCostRate: -1 }).success).toBe(false);
  });

  it('keeps purchasing details and crew notes out of the signed customer price', async () => {
    const { text, links } = await readPdf(await projectDocument('proposal', 'folio', quote()));
    expect(text).toContain('Customer Proposal');
    expect(text).toContain(details.preparedBy);
    expect(text).toContain(details.proposalScope);
    expect(text).toContain(`INSTALLED TOTAL ${formatCurrency(291.60)}`);
    expect(text).toContain(`DEPOSIT (25%) ${formatCurrency(72.90)}`);
    expect(text).toContain(`BALANCE AFTER DEPOSIT ${formatCurrency(218.70)}`);
    expect(text).toContain('Customer signature Date');
    expect(text).not.toMatch(/east gate|Private|Hidden spare|Seal kit|parts\.example|markup|labor|supplier|profit/i);
    expect(links).toEqual([]);
  });

  it('requires the installer name on proposals and never substitutes LightCode Labs', async () => {
    const { project, ...rest } = quote();
    for (const preparedBy of [undefined, '  ']) {
      await expect(projectDocument('proposal', 'studio', { ...rest, project: { ...project, preparedBy } })).rejects.toThrow('business name');
    }
    const { text } = await readPdf(await projectDocument('estimate', 'studio', { ...rest, project: { ...project, preparedBy: undefined } }));
    expect(text).not.toContain('LightCode');
  });

  it('leaves out the deposit and balance when no deposit is set', async () => {
    const { project, libraries, unitSystem } = quote();
    const unpaid = { ...project, depositPercent: 0 };
    const { text } = await readPdf(await projectDocument('proposal', 'folio', { project: unpaid, libraries, unitSystem, plan: calculateProjectPlan(unpaid, libraries) }));
    expect(text).toContain('INSTALLED TOTAL');
    expect(text).not.toMatch(/deposit/i);
  });

  it('marks every page as a draft in each template while the design has errors', async () => {
    const project = { ...createExampleProject(), ...details };
    project.runs = project.runs.map(run => ({ ...run, feedWireGaugeAwg: 22 as const, inputMode: 'length' as const, lengthMeters: 40, brightnessCapPercent: 100 }));
    const libraries = createSeedLibraries();
    const plan = calculateProjectPlan(project, libraries);
    const props = { project, plan, libraries, unitSystem: 'imperial' as const };
    const draft = draftNotice(plan)!;
    expect(draft).toMatch(/^DRAFT - NOT FOR INSTALLATION\. \d+ unresolved design errors\.$/);
    for (const template of ['studio', 'folio', 'mono'] as const) {
      for (const kind of ['proposal', 'estimate', 'installation'] as const) {
        const { pages } = await readPdf(await projectDocument(kind, template, props));
        for (const page of pages) {
          expect(page).toContain(draft);
          expect(page).toContain(disclaimer);
        }
      }
    }
    const report = await createReport('studio', { title: 'Plan', projectName: 'Test', draft, compact: true });
    report.page();
    const { pages } = await readPdf(report.file('original.pdf', true));
    expect(pages).toHaveLength(2);
    for (const page of pages) expect(page).toContain(`${draft} ${disclaimer}`);
    expect(draftNotice({ ...plan, validationIssues: plan.validationIssues.filter(issue => issue.severity !== 'error') })).toBeUndefined();
  });

  it('omits both signing lines while retaining the revised price and payment schedule', async () => {
    const { project, libraries, unitSystem } = quote();
    const revised = { ...project, includeCustomerSignature: false, taxPercent: 6.5, depositPercent: 30 };
    const plan = calculateProjectPlan(revised, libraries);
    const { text } = await readPdf(await projectDocument('proposal', 'mono', { project: revised, plan, libraries, unitSystem }));
    expect(text).not.toMatch(/Customer signature|\bDate\b/);
    expect(text).toContain(`Tax (6.5%) ${formatCurrency(17.55)}`);
    expect(text).toContain(`INSTALLED TOTAL ${formatCurrency(287.55)}`);
    expect(text).toContain(`DEPOSIT (30%) ${formatCurrency(86.27)}`);
    expect(text).toContain(`BALANCE AFTER DEPOSIT ${formatCurrency(201.28)}`);
  });

  it('makes the printed deposit and balance add up when the deposit has a half cent', async () => {
    const project = testProject({
      controllers: [], runs: [], markupPercent: 0, laborHours: 1, laborRate: 2.01, taxPercent: 0, depositPercent: 50, preparedBy: 'Park Lighting',
    });
    const libraries = testLibraries();
    const { text } = await readPdf(await projectDocument('proposal', 'studio', {
      project, libraries, plan: calculateProjectPlan(project, libraries), unitSystem: 'metric',
    }));
    expect(text).toContain(`DEPOSIT (50%) ${formatCurrency(1.01)}`);
    expect(text).toContain(`BALANCE AFTER DEPOSIT ${formatCurrency(1)}`);
  });

  it('keeps supplier links and labor economics in the internal estimate', async () => {
    const { text, links } = await readPdf(await projectDocument('estimate', 'mono', quote()));
    expect(text).toContain('Internal Estimate');
    expect(text).toContain(`Material cost ${formatCurrency(100)}`);
    expect(text).toContain(`Markup (20%) ${formatCurrency(20)}`);
    expect(text).toContain(`Labor billed (2 h x ${formatCurrency(75)}) ${formatCurrency(150)}`);
    expect(text).toContain(`Labor cost (2 h x ${formatCurrency(30)}) ${formatCurrency(60)}`);
    expect(text).toContain(`EST. GROSS PROFIT ${formatCurrency(110)}`);
    expect(text).toContain('GROSS MARGIN 40.7%');
    expect(text).toContain('Private discount');
    expect(text).not.toMatch(/Hidden spare|east gate|courtyard/);
    expect(links).toEqual(['https://parts.example/kit']);
  });

  it('includes the drawing, instructions, pull list and matching cable tags without pricing', async () => {
    const project = { ...createExampleProject(), ...details };
    const libraries = createSeedLibraries();
    const plan = calculateProjectPlan(project, libraries);
    const { text, links, pages } = await readPdf(await projectDocument('installation', 'studio', {
      project, plan, libraries, unitSystem: 'imperial',
    }));
    const svg = vi.mocked(drawDiagram).mock.calls[0][1];
    expect(svg).toContain('Wiring Diagram');
    expect(svg).toContain(project.controllers[0].label);
    expect(text).toContain('Crew installation checklist');
    expect(text).toContain(details.crewInstructions);
    expect(text).toContain('Feeds & injection points');
    expect(text).toContain('Seal kit');
    expect(text).toContain(project.controllers[0].ipAddress);
    const schedule = pages.filter(page => !page.includes('Cable labels')).join(' ').match(/C-\d{3}/g) ?? [];
    const labels = pages.filter(page => page.includes('Cable labels')).join(' ').match(/C-\d{3}/g);
    expect(schedule.length).toBeGreaterThan(0);
    expect(labels).toEqual(schedule.flatMap(tag => [tag, tag]));
    expect(`${text} ${svg}`).not.toMatch(/[$£€]|courtyard|Private|Hidden spare|parts\.example|markup|labor cost|profit|deposit/i);
    expect(links).toEqual([]);
  });
});
