import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createExampleProject } from '../../data/exampleProject';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { CenterWorkspace } from '../layout/CenterWorkspace';

vi.mock('../layout/usePhoneLayout', () => ({ usePhoneLayout: () => true }));

describe('Phone workspace', () => {
  const project = createExampleProject();
  const libraries = createSeedLibraries();
  const plan = calculateProjectPlan(project, libraries);

  it('exposes all six views without overflow and starts on the strip editor', () => {
    const page = renderToStaticMarkup(<CenterWorkspace project={project} plan={plan} libraries={libraries} unitSystem="metric" />);
    const bar = page.match(/<nav [^>]*aria-label="Workspace views".*?<\/nav>/s)?.[0] ?? '';
    expect(Array.from(bar.matchAll(/<button [^>]*aria-label="([^"]+)"/g), match => match[1])).toEqual([
      'Project Setup', 'Wiring Diagram', 'Data Plan', 'Power Plan', 'Controllers', 'BOM &amp; Quote',
    ]);
    expect(page).toContain('Create My First Project');
    expect(page).toContain('Add Strip');
    expect(page).toContain('Add PWM LED');
    expect(page).toContain('aria-label="Rename ');
    expect(page).toContain('aria-label="Hardware section"');
    for (const id of ['mains', 'controllers', 'psus', 'distros', 'converters']) {
      expect(page).toContain(`<option value="${id}">`);
    }
  });
});
