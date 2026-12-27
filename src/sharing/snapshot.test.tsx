import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { WiringDiagramSvg } from '../components/diagram/WiringDiagramSvg';
import { editorGraph } from '../components/diagram/editorGraph';
import { createExampleProject } from '../data/exampleProject';
import { createSeedLibraries } from '../data/seedLibraries';
import { calculateProjectPlan } from '../engine';
import { diagramSnapshotPdf } from '../export/diagramExport';

it('keeps labels but not private fields in diagram snapshots, without changing the original schematic', () => {
  const project = createExampleProject();
  project.name = 'Private project';
  project.client = 'Private client';
  project.siteNotes = 'Private notes';
  project.controllers[0].ipAddress = '192.0.2.55';
  project.runs[0].name = 'Visible strip';
  const libraries = createSeedLibraries();
  const props = { project, plan: calculateProjectPlan(project, libraries), libraries, unitSystem: 'metric' as const };
  const shared = renderToStaticMarkup(<WiringDiagramSvg {...props} forSharing />);
  const editor = editorGraph(props).nodes.map(({ data }) => [data.label, data.caption, data.stats].join(' ')).join('\n');
  for (const image of [shared, editor]) {
    expect(image).toContain('Visible strip');
    expect(image).not.toMatch(/Private project|Private client|Private notes|192\.0\.2\.55/);
  }
  const normal = renderToStaticMarkup(<WiringDiagramSvg {...props} />);
  expect(normal).toContain(project.name);
  expect(normal).toContain(project.controllers[0].ipAddress);
});

it('shares a single image-only PDF without carrying over private file names or text', async () => {
  // A red pixel and a blue pixel, side by side.
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAARSURBVAiZY/jPwPCfgeH/fwAP+QP9dhJt3wAAAABJRU5ErkJggg==';
  const image = new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], 'Private project.png', { type: 'image/png' });
  const file = await diagramSnapshotPdf(image, 2, 1);
  expect(file).toMatchObject({ name: 'wiring-diagram.pdf', type: 'application/pdf' });
  const task = getDocument({ data: await file.arrayBuffer(), verbosity: 0 });
  try {
    const pdf = await task.promise;
    expect(pdf.numPages).toBe(1);
    expect(JSON.stringify((await pdf.getMetadata()).info)).not.toContain('Private project');
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    expect(viewport.width).toBeGreaterThan(viewport.height);
    expect((await page.getOperatorList()).fnArray).toContain(OPS.paintImageXObject);
    expect((await page.getTextContent()).items).toHaveLength(0);
    expect(await page.getAnnotations()).toHaveLength(0);
  } finally {
    await task.destroy();
  }
});
