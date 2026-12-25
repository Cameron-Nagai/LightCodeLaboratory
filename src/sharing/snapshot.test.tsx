import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { WiringDiagramSvg } from '../components/diagram/WiringDiagramSvg';
import { editorGraph } from '../components/diagram/editorGraph';
import { createExampleProject } from '../data/exampleProject';
import { createSeedLibraries } from '../data/seedLibraries';
import { calculateProjectPlan } from '../engine';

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
