import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { calculateProjectPlan } from '../../engine';
import { createExampleProject } from '../../data/exampleProject';
import { createSeedLibraries } from '../../data/seedLibraries';
import { WiringDiagramSvg } from '../diagram/WiringDiagramSvg';
import type { Project } from '../../types/models';

function createPortChainProject(ports: number[]): Project {
  const project = createExampleProject();
  const controller = project.controllers[0];
  return {
    ...project,
    runs: project.runs.slice(0, ports.length).map((run, index) => ({
      ...run,
      name: `Chain Run ${index + 1}`,
      inputMode: 'pixels' as const,
      lengthMeters: 1,
      pixelCount: 20,
      controllerInstanceId: controller.id,
      controllerPort: ports[index],
    })),
  };
}

function createDirectPsuProject(): Project {
  const project = createExampleProject();
  return {
    ...project,
    distros: [],
    psus: [],
    runs: project.runs.map((run) => ({ ...run, distroInstanceId: undefined })),
  };
}


function createInstanceDistroProject(): Project {
  const project = createExampleProject();
  return {
    ...project,
    distros: project.distros.map((distro) => ({
      ...distro,
      distroLibraryId: 'distro-quinled-dig-octa-power-7',
      label: 'Garage Power-7',
    })),
  };
}

function createMixedDirectDistroProject(): Project {
  const project = createInstanceDistroProject();
  const psu = project.psus[0];
  const distro = project.distros[0];
  const [first, second] = project.runs;
  const directRun = {
    ...first,
    name: 'Direct PSU Run',
    distroInstanceId: undefined,
    psuInstanceId: psu.id,
  };
  const distroRun = {
    ...second,
    name: 'Distro Fed Run',
    distroInstanceId: distro.id,
    psuInstanceId: undefined,
  };
  return { ...project, runs: [distroRun, directRun] };
}

function renderDiagram(project: Project): string {
  const libraries = createSeedLibraries();
  const plan = calculateProjectPlan(project, libraries);
  return renderToStaticMarkup(<WiringDiagramSvg project={project} plan={plan} libraries={libraries} unitSystem="imperial" />);
}

function svgHeight(markup: string): number {
  const match = markup.match(/<svg[^>]*height="([0-9.]+)"/);
  expect(match).not.toBeNull();
  return Number(match?.[1]);
}

describe('WiringDiagramSvg', () => {
  it('renders deterministic print-compatible SVG markup', () => {
    const project = createExampleProject();
    const libraries = createSeedLibraries();
    const plan = calculateProjectPlan(project, libraries);
    const first = renderToStaticMarkup(<WiringDiagramSvg project={project} plan={plan} libraries={libraries} unitSystem="imperial" forPrint />);
    const second = renderToStaticMarkup(<WiringDiagramSvg project={project} plan={plan} libraries={libraries} unitSystem="imperial" forPrint />);
    expect(first).toBe(second);
    expect(first).toContain('viewBox=');
    expect(first).toContain('Mains AC Supply');
    expect(first).toContain('Estimates for planning only.');
    expect(first).toContain('stroke="#dc2626"');
    expect(first).toContain('font-family="monospace"');
  });

  it('draws one controller feed and a daisy-chain jumper for chained runs, then flips with run order', () => {
    const project = createPortChainProject([1, 1]);
    const [first, second] = project.runs;
    const markup = renderDiagram(project).replace(/&gt;/g, '>');
    expect((markup.match(/data-controller-feed=/g) ?? [])).toHaveLength(1);
    expect(markup).toContain(`data-controller-feed="${first.id}"`);
    expect(markup).not.toContain(`data-controller-feed="${second.id}"`);
    expect((markup.match(/data-chain-hop=/g) ?? [])).toHaveLength(1);
    expect(markup).toContain(`data-chain-hop="${first.id}->${second.id}"`);
    expect(markup).toContain('DOUT→DIN');
    expect(markup).toContain('P1 #1/2');
    expect(markup).toContain('P1 #2/2');

    const reordered = { ...project, runs: [second, first] };
    const reorderedMarkup = renderDiagram(reordered).replace(/&gt;/g, '>');
    expect((reorderedMarkup.match(/data-controller-feed=/g) ?? [])).toHaveLength(1);
    expect(reorderedMarkup).toContain(`data-controller-feed="${second.id}"`);
    expect(reorderedMarkup).not.toContain(`data-controller-feed="${first.id}"`);
    expect(reorderedMarkup).toContain(`data-chain-hop="${second.id}->${first.id}"`);
  });

  it('routes a non-adjacent daisy-chain hop below the cards and expands the SVG height', () => {
    const project = createPortChainProject([1, 2, 1]);
    const [first, , third] = project.runs;
    const markup = renderDiagram(project).replace(/&gt;/g, '>');
    expect((markup.match(/data-controller-feed=/g) ?? [])).toHaveLength(2);
    expect(markup).toContain(`data-chain-hop="${first.id}->${third.id}"`);
    expect(markup).toContain('data-chain-routed="true"');
    expect(svgHeight(markup)).toBeGreaterThan(svgHeight(renderDiagram(createPortChainProject([1, 1, 1]))));
    expect(markup).toContain('P1 #1/2');
    expect(markup).toContain('P1 #2/2');
  });

  it('labels color-coded mains L, N, and G terminals and wires', () => {
    const markup = renderDiagram(createDirectPsuProject());
    expect((markup.match(/text-anchor="middle">L<\/text>/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect((markup.match(/text-anchor="middle">N<\/text>/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect((markup.match(/text-anchor="middle">G<\/text>/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(markup).toContain('stroke="#92400e"');
    expect(markup).toContain('stroke="#1d4ed8"');
    expect(markup).toContain('stroke="#15803d"');
  });

  it('labels PSU AC input, DC output, polarity, and run power/data terminals', () => {
    const markup = renderDiagram(createDirectPsuProject());
    expect(markup).toContain('AC IN');
    expect(markup).toContain('DC OUT');
    expect(markup).toContain('DC IN');
    expect(markup).toContain('>+</text>');
    expect(markup).toContain('>-</text>');
    expect(markup).toContain('>DIN</text>');
    expect(markup).toContain('>DOUT</text>');
  });

  it('labels controller data outputs without duplicating a matching model name', () => {
    const direct = createDirectPsuProject();
    const controller = direct.controllers[0];
    const project: Project = {
      ...direct,
      controllers: [{ ...controller, controllerLibraryId: 'ctrl-falcon-f16v5', label: 'Falcon F16V5' }],
      runs: direct.runs.map((run) => ({ ...run, controllerInstanceId: controller.id })),
    };
    const markup = renderDiagram(project);
    expect(markup).toContain('DATA OUT');
    expect((markup.match(/Falcon F16V5/g) ?? [])).toHaveLength(1);
  });

  it('uses active units and includes injection markers when present', () => {
    const project = createExampleProject();
    const libraries = createSeedLibraries();
    const plan = calculateProjectPlan(project, libraries);
    const markup = renderToStaticMarkup(<WiringDiagramSvg project={project} plan={plan} libraries={libraries} unitSystem="metric" />);
    expect(markup).toContain('AWG');
    expect(markup).toContain('Inj @');
  });

  it('omits the power distro tier entirely when no distros exist', () => {
    const markup = renderDiagram(createDirectPsuProject());
    expect(markup).not.toContain('POWER DISTRO');
    expect(markup).not.toContain('data-distro-card');
  });

  it('renders an instance-fed power distro with fused outputs and no standalone run fuses', () => {
    const project = createInstanceDistroProject();
    const distro = project.distros[0];
    const markup = renderDiagram(project);
    expect(markup).toContain('POWER DISTRO');
    expect(markup).toContain(`data-distro-card="${distro.id}"`);
    expect(markup).toContain('Garage Power-7');
    expect(markup).toContain('FUSED OUT');
    expect(markup).toContain('3×20A parallel');
    expect(markup).toContain('O1');
    expect(markup).toContain('O2');
    expect(markup).toContain(`data-distro-output="${distro.id}:1"`);
    expect(markup).toContain(`data-distro-output="${distro.id}:2"`);
    expect(markup).not.toContain('>FUSE</text>');
    expect(markup).toContain('DC FEEDS');
    expect(markup).toContain('>INJ</text>');
    expect(markup).toContain('DATA OUT');
    expect(markup).toContain('stroke="#92400e"');
    expect(markup).toContain('stroke="#1d4ed8"');
    expect(markup).toContain('stroke="#15803d"');
    expect(markup).toContain('>+</text>');
    expect(markup).toContain('>-</text>');
  });

  it('renders mixed distro-fed and direct PSU runs in contiguous direct-then-distro order', () => {
    const project = createMixedDirectDistroProject();
    const markup = renderDiagram(project);
    expect(markup).toContain('POWER DISTRO');
    expect(markup).toContain('data-distro-card');
    expect((markup.match(/>FUSE<\/text>/g) ?? [])).toHaveLength(1);
    expect(markup).toContain('FUSES &amp; DC');
    expect(markup.indexOf('Direct PSU Run')).toBeLessThan(markup.indexOf('Distro Fed Run'));
  });

});
