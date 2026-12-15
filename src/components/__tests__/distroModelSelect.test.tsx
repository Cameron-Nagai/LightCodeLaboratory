import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createExampleProject } from '../../data/exampleProject';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { AutoDistroSettings } from '../power/AutoDistroSettings';
import { DistroSection } from '../power/DistroSection';
import { HardwareInspector } from '../diagram/HardwareInspector';

function fixture() {
  const libraries = createSeedLibraries();
  const example = createExampleProject();
  const modelId = libraries.distros[0].id;
  const project = {
    ...example,
    assumptions: { ...example.assumptions, autoDistroEnabled: true, preferredDistroId: modelId },
    distros: example.distros.map((distro) => ({ ...distro, distroLibraryId: modelId })),
  };
  const plan = calculateProjectPlan(project, libraries);
  return { libraries, project, plan, modelId };
}

function selectMarkup(markup: string, ariaLabel: string): string {
  const match = markup.match(new RegExp(`<select[^>]*aria-label="${ariaLabel}"[\\s\\S]*?</select>`));
  expect(match).not.toBeNull();
  return match![0];
}

function optionValues(markup: string, ariaLabel: string): string[] {
  return [...selectMarkup(markup, ariaLabel).matchAll(/<option value="([^"]*)"/g)].map((match) => match[1]);
}

describe('distro model selectors', () => {
  it('offers custom creation in manual cards and automatic preferences while preserving selected models and option formatting', () => {
    const { libraries, project, plan, modelId } = fixture();
    const markup = renderToStaticMarkup(<DistroSection project={project} powerPlan={plan.powerPlan} libraries={libraries} unitSystem="imperial" />);

    expect(selectMarkup(markup, 'Distro board')).toContain('+ Add custom distribution board...');
    expect(selectMarkup(markup, 'Distro board')).toContain(`<option value="product:${modelId}" selected="">${libraries.distros[0].name} — ${libraries.distros[0].outputCount} outputs · ${libraries.distros[0].continuousAmps}A</option>`);
    expect(optionValues(markup, 'Distro board')).toEqual([
      ...libraries.distros.map((product) => `product:${product.id}`),
      'action:add-custom-distro',
    ]);

    expect(selectMarkup(markup, 'Preferred distro')).toContain('+ Add custom distribution board...');
    expect(selectMarkup(markup, 'Preferred distro')).toContain(`<option value="product:${modelId}" selected="">${libraries.distros[0].name} - ${libraries.distros[0].outputCount} outputs, ${libraries.distros[0].supportedVoltages.join('/')} V</option>`);
    expect(optionValues(markup, 'Preferred distro')).toEqual([
      '',
      ...libraries.distros.map((product) => `product:${product.id}`),
      'action:add-custom-distro',
    ]);
  });

  it('keeps the automatic blank and missing-product fallbacks', () => {
    const { libraries, project, plan } = fixture();
    const automatic = {
      ...project,
      assumptions: { ...project.assumptions, preferredDistroId: undefined },
    };
    const automaticMarkup = renderToStaticMarkup(<AutoDistroSettings project={automatic} powerPlan={plan.powerPlan} libraries={libraries} />);
    expect(selectMarkup(automaticMarkup, 'Preferred distro')).toContain('<option value="" selected="">Automatic (by voltage)</option>');

    const missing = {
      ...project,
      assumptions: { ...project.assumptions, preferredDistroId: 'missing-distro-product' },
    };
    const missingMarkup = renderToStaticMarkup(<AutoDistroSettings project={missing} powerPlan={plan.powerPlan} libraries={libraries} />);
    expect(selectMarkup(missingMarkup, 'Preferred distro')).toContain('<option value="product:missing-distro-product" selected="">Missing product — choose replacement</option>');
    expect(missingMarkup).toContain('The preferred distro is missing. A compatible library board is used if available.');
  });

  it('offers custom creation with simple model names in the diagram board inspector', () => {
    const { libraries, project, plan, modelId } = fixture();
    const board = project.distros[0];
    const markup = renderToStaticMarkup(
      <HardwareInspector
        project={project}
        plan={plan}
        libraries={libraries}
        unitSystem="imperial"
        item={{ kind: 'distro', key: board.id, label: board.label, model: libraries.distros[0].name, detail: '', caption: '', stats: '', showPorts: false }}
        close={() => undefined}
      />,
    );
    expect(selectMarkup(markup, 'Board model')).toContain('+ Add custom distribution board...');
    expect(selectMarkup(markup, 'Board model')).toContain(`<option value="product:${modelId}" selected="">${libraries.distros[0].name}</option>`);
    expect(optionValues(markup, 'Board model')).toEqual([
      ...libraries.distros.map((product) => `product:${product.id}`),
      'action:add-custom-distro',
    ]);
  });
});
