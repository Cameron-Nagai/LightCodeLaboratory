import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { calculateProjectPlan } from '../../engine';
import { createExampleProject } from '../../data/exampleProject';
import { createSeedLibraries } from '../../data/seedLibraries';
import { BomView } from '../views/BomView';
import type { Project } from '../../types/models';

function renderBom(project: Project): string {
  const libraries = createSeedLibraries();
  const plan = calculateProjectPlan(project, libraries);
  return renderToStaticMarkup(<BomView project={project} plan={plan} />);
}

function labelMarkup(markup: string, label: string): string {
  const match = markup.match(new RegExp(`<label[^>]*><input[^>]*/>${label}</label>`));
  expect(match, `missing checkbox label ${label}`).not.toBeNull();
  return match?.[0] ?? '';
}

describe('BomView optional materials toolbar', () => {
  it('renders every optional material checkbox plus All and None controls', () => {
    const markup = renderBom(createExampleProject());
    expect(markup).toContain('Include Optional Materials');
    for (const label of ['Wire', 'Fuses', 'Fuse Holders', 'Connectors', 'Enclosures', 'Mounting Clips', 'Other']) {
      expect(labelMarkup(markup, label)).toContain('type="checkbox"');
    }
    expect((markup.match(/type="checkbox"/g) ?? [])).toHaveLength(7);
    expect(markup).toContain('>All</button>');
    expect(markup).toContain('>None</button>');
  });

  it('reflects project.bomIncludedCategories in checkbox state', () => {
    const project = { ...createExampleProject(), bomIncludedCategories: ['wire', 'fuse'] as Project['bomIncludedCategories'] };
    const markup = renderBom(project);
    expect(labelMarkup(markup, 'Wire')).toContain('checked');
    expect(labelMarkup(markup, 'Fuses')).toContain('checked');
    expect(labelMarkup(markup, 'Connectors')).not.toContain('checked');
    expect(labelMarkup(markup, 'Other')).not.toContain('checked');
  });
});
