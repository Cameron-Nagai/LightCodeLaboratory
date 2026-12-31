import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { calculateProjectPlan } from '../../engine';
import { createExampleProject } from '../../data/exampleProject';
import { createSeedLibraries } from '../../data/seedLibraries';
import { WiringDiagramSvg } from '../diagram/WiringDiagramSvg';
import type { Project } from '../../types/models';
import { testLibraries, testProject, testRun } from '../../engine/__tests__/helpers';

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


function createExplicitPowerChainProject(): Project {
  const project = createExampleProject();
  const [first, second, third] = project.runs;
  return {
    ...project,
    runs: [
      first,
      { ...second, distroInstanceId: undefined, powerFromRunId: first.id },
      { ...third, distroInstanceId: undefined, powerFromRunId: second.id },
    ],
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

function renderDiagram(project: Project, libraries = createSeedLibraries()): string {
  const plan = calculateProjectPlan(project, libraries);
  return renderToStaticMarkup(<WiringDiagramSvg project={project} plan={plan} libraries={libraries} unitSystem="imperial" />);
}

function svgHeight(markup: string): number {
  const match = markup.match(/<svg[^>]*height="([0-9.]+)"/);
  expect(match).not.toBeNull();
  return Number(match?.[1]);
}

function cablePaths(svg: string, attribute: string) {
  return Array.from(svg.matchAll(new RegExp(`<g ${attribute}="[^"]+">((?:<path [^>]+>(?:</path>)?)+)`, 'g')), group =>
    Array.from(group[1].matchAll(/ d="([^"]+)"/g), path =>
      Array.from(path[1].matchAll(/[ML] ([\d.]+) ([\d.]+)/g), point => ({ x: Number(point[1]), y: Number(point[2]) })))
  ).flat();
}

function crossings(paths: ReturnType<typeof cablePaths>) {
  const segments = paths.flatMap(path => path.slice(1).map((end, i) => ({ start: path[i], end, path })));
  const vertical = segments.filter(({ start, end }) => start.x === end.x);
  const horizontal = segments.filter(({ start, end }) => start.y === end.y);
  const between = (x: number, a: number, b: number) => Math.min(a, b) < x && x < Math.max(a, b);
  return vertical.flatMap(v => horizontal.filter(h => h.path !== v.path &&
    between(v.start.x, h.start.x, h.end.x) && between(h.start.y, v.start.y, v.end.y)));
}

describe('WiringDiagramSvg', () => {
  it('routes injection beside the DC pair and above outgoing strip jumpers', () => {
    const project = createDirectPsuProject();
    project.psus = [{ id: 'supply', psuProductId: 'psu-lrs-350-12', label: 'Shared PSU' }];
    project.runs = ['a', 'b', 'c'].map((id, i) => ({
      ...project.runs[0], id, lengthMeters: 5, pixelCount: 100,
      psuInstanceId: i === 2 ? undefined : 'supply',
      powerFromRunId: i === 2 ? 'b' : undefined,
      injectionModeOverride: 'manual', manualInjectionPositionsMeters: [1, 3],
      controllerPort: i + 1,
    }));
    const svg = renderDiagram(project);
    const dc = cablePaths(svg, 'data-psu-dc-from');
    const injections = Array.from(svg.matchAll(/data-direct-injection-feed="([^"]+)" d="([^"]+)"/g), match => ({
      id: match[1], path: Array.from(match[2].matchAll(/[ML] ([\d.]+) ([\d.]+)/g), point => ({ x: Number(point[1]), y: Number(point[2]) })),
    }));
    expect(dc).toHaveLength(4);
    expect(injections).toHaveLength(3);
    expect(crossings([...dc, ...injections.map(i => i.path)])).toHaveLength(0);
    const jumper = svg.replace(/&gt;/g, '>').match(/data-power-chain-hop="b->c"><line x1="([\d.]+)" y1="([\d.]+)"/);
    expect(jumper).not.toBeNull();
    const landing = injections.find(i => i.id === 'b')!.path.at(-1)!;
    expect(landing.y).toBeLessThan(Number(jumper![2]));
    expect(landing.x).toBeLessThan(Number(jumper![1]));
  });

  it('keeps interior PSU leads clear of adjacent supplies with multiple controllers', () => {
    const project = createDirectPsuProject();
    project.psus = ['left', 'middle', 'right'].map(id => ({ id, label: id, psuProductId: 'psu-lrs-350-12' }));
    project.controllers = ['middle', 'right'].map(id => ({
      ...project.controllers[0], id: `ctrl-${id}`, powerPsuInstanceId: id,
    }));
    project.runs = project.psus.map(({ id }, index) => ({
      ...project.runs[0], id: `strip-${id}`, controllerInstanceId: index < 2 ? 'ctrl-middle' : 'ctrl-right',
      controllerPort: index === 1 ? 2 : 1, psuInstanceId: id,
    }));
    const svg = renderDiagram(project);
    const leads = cablePaths(svg, 'data-controller-power');
    expect(leads).toHaveLength(4);
    const cards = Array.from(svg.matchAll(/data-psu-card="[^"]+"><rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g),
      match => match.slice(1).map(Number));
    expect(cards).toHaveLength(3);
    for (const path of leads) {
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1], b = path[i];
        for (const [x, y, w, h] of cards) {
          expect(Math.max(a.x, b.x) <= x || Math.min(a.x, b.x) >= x + w
            || Math.max(a.y, b.y) <= y || Math.min(a.y, b.y) >= y + h).toBe(true);
        }
      }
    }
  });

  it.each([4, 15, 32])('fans out %i direct feeds without crossing or crowding port badges', count => {
    const project = createDirectPsuProject();
    const controller = project.controllers[0];
    controller.controllerLibraryId = 'ctrl-advatek-pixlite-e16-s-mk3';
    controller.expandedMode = true;
    controller.protocol = 'Art-Net';
    project.psus = Array.from({ length: Math.ceil(count / 4) }, (_, i) => ({
      id: `s${i}`, label: `PSU ${i + 1}`, psuProductId: 'psu-lrs-350-12',
    }));
    controller.powerPsuInstanceId = 's0';
    project.runs = Array.from({ length: count }, (_, i) => ({
      ...project.runs[0], id: `r${i}`, pixelCount: 30, controllerPort: count - i, psuInstanceId: `s${Math.floor(i / 4)}`,
    }));
    const svg = renderDiagram(project);
    const data = cablePaths(svg, 'data-controller-feed');
    const ac = cablePaths(svg, 'data-psu-ac-to');
    expect(data).toHaveLength(count);
    expect(ac).toHaveLength(project.psus.length * 3);
    expect(crossings(data)).toHaveLength(0);
    expect(crossings(ac)).toHaveLength(0);
    const pins = data.map(path => path[0].x).sort((a, b) => a - b);
    for (let i = 1; i < pins.length; i++) expect(pins[i] - pins[i - 1]).toBeGreaterThan(26);
    if (project.psus.length > 1) {
      const power = cablePaths(svg, 'data-controller-power');
      expect(power).toHaveLength(2);
      for (const path of power) expect(path[1].x).toBeLessThan(path[0].x);
    }
  });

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
    expect(markup).not.toContain('noise or flicker');

    const reordered = { ...project, runs: [second, first] };
    const reorderedMarkup = renderDiagram(reordered).replace(/&gt;/g, '>');
    expect((reorderedMarkup.match(/data-controller-feed=/g) ?? [])).toHaveLength(1);
    expect(reorderedMarkup).toContain(`data-controller-feed="${second.id}"`);
    expect(reorderedMarkup).not.toContain(`data-controller-feed="${first.id}"`);
    expect(reorderedMarkup).toContain(`data-chain-hop="${second.id}->${first.id}"`);
  });

  it('draws two direct leads, a shared power pin and the split-data warning instead of a jumper', () => {
    const project = createPortChainProject([1, 1]);
    project.runs.forEach(run => Object.assign(run, { dataDirect: true, distroInstanceId: project.distros[0].id, distroOutput: 1 }));
    const markup = renderDiagram(project);
    expect(markup.match(/data-controller-feed=/g)).toHaveLength(2);
    expect(markup).not.toContain('data-chain-hop=');
    expect(markup).toContain('P1 split');
    expect(markup).toContain('noise or flicker');
    expect(markup.split(`data-distro-output="${project.distros[0].id}:1"`)).toHaveLength(2);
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


  it('draws explicit strip-to-strip power pairs and suppresses misleading direct/distro primary feed specs', () => {
    const project = createExplicitPowerChainProject();
    const [first, second, third] = project.runs;
    const markup = renderDiagram(project).replace(/&gt;/g, '>');
    expect(markup).toContain(`data-power-chain-hop="${first.id}->${second.id}"`);
    expect(markup).toContain(`data-power-chain-hop="${second.id}->${third.id}"`);
    expect((markup.match(/data-power-chain-hop=/g) ?? [])).toHaveLength(2);
    expect(markup).toContain('DC OUT');
    expect(markup).not.toContain('— fused');
    expect(markup).toMatch(/\d+AWG·[0-9.]+ft·\d+A/);
  });

  it('draws an explicit data chain even when its head is disconnected from a controller', () => {
    const project = createExampleProject();
    const [first, second] = project.runs;
    const chained: Project = {
      ...project,
      runs: [
        { ...first, controllerInstanceId: undefined, controllerPort: undefined, dataDisconnected: true },
        { ...second, controllerInstanceId: undefined, controllerPort: undefined, dataFromRunId: first.id },
        project.runs[2],
      ],
    };
    const markup = renderDiagram(chained).replace(/&gt;/g, '>');
    expect(markup).toContain(`data-chain-hop="${first.id}->${second.id}"`);
    expect(markup).not.toContain(`data-controller-feed="${first.id}"`);
    expect(markup).not.toContain(`data-controller-feed="${second.id}"`);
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


  it('renders each named AC main with its own terminals and routed supply feeds', () => {
    const libraries = testLibraries();
    const project = testProject({
      controllers: [],
      acMains: [
        { id: 'main-120', name: 'Garage 120', voltage: 120, breakerRatingAmps: 15 },
        { id: 'main-240', name: 'Rack 240', voltage: 240, breakerRatingAmps: 20 },
      ],
      mainsAssignments: { 'instance:psu-a': 'main-120', 'instance:psu-b': 'main-240' },
      psus: [
        { id: 'psu-a', psuProductId: 'psu-100-5', label: 'PSU A' },
        { id: 'psu-b', psuProductId: 'psu-100-5', label: 'PSU B' },
      ],
      runs: [
        testRun({ id: 'run-a', psuInstanceId: 'psu-a', dataDisconnected: true }),
        testRun({ id: 'run-b', psuInstanceId: 'psu-b', dataDisconnected: true }),
      ],
    });
    const markup = renderDiagram(project, libraries);
    expect((markup.match(/data-ac-main=/g) ?? [])).toHaveLength(2);
    expect(markup).toContain('data-ac-main="main-120"');
    expect(markup).toContain('data-ac-main="main-240"');
    expect(markup).toContain('Garage 120');
    expect(markup).toContain('Rack 240');
    expect(markup).toContain('120V · 15A breaker');
    expect(markup).toContain('240V · 20A breaker');
    expect((markup.match(/AC OUT/g) ?? [])).toHaveLength(2);
    expect((markup.match(/stroke="#92400e" stroke-width="2.4"/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect((markup.match(/stroke="#1d4ed8" stroke-width="2.4"/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect((markup.match(/stroke="#15803d" stroke-width="2.4"/g) ?? []).length).toBeGreaterThanOrEqual(2);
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

  it('places run power input and DIN on the left edge with DOUT on the right edge', () => {
    const project = createDirectPsuProject();
    const firstRunName = project.runs[0].name;
    const secondRunName = project.runs[1].name;
    const markup = renderDiagram(project);
    const start = markup.indexOf(firstRunName);
    const end = markup.indexOf(secondRunName, start);
    expect(start).toBeGreaterThanOrEqual(0);
    const section = markup.slice(start, end > start ? end : undefined);
    const xFor = (label: string) => section.match(new RegExp(`<text x="([0-9.]+)"[^>]*>${label}<\\/text>`))?.[1];
    const plusX = xFor('\\+');
    const minusX = xFor('-');
    const dinX = xFor('DIN');
    const doutX = xFor('DOUT');
    expect(plusX).toBeDefined();
    expect(minusX).toBe(plusX);
    expect(dinX).toBe(plusX);
    expect(doutX).toBeDefined();
    expect(Number(doutX)).toBeGreaterThan(Number(plusX));
  });

  it('uses active units and includes injection markers when present', () => {
    const project = createExampleProject();
    const libraries = createSeedLibraries();
    const plan = calculateProjectPlan(project, libraries);
    const markup = renderToStaticMarkup(<WiringDiagramSvg project={project} plan={plan} libraries={libraries} unitSystem="metric" />);
    expect(markup).toContain('AWG');
    expect(markup).toContain('Injection at');
  });

  it('labels every manual injection terminal in feet on the run in the schematic', () => {
    const project = createInstanceDistroProject();
    const run = project.runs[0];
    run.injectionModeOverride = 'manual';
    run.manualInjectionPositionsMeters = [0.9144, 2.7432];
    const markup = renderDiagram(project);
    expect(markup.match(new RegExp(`data-injection-terminal="${run.id}:`, 'g'))).toHaveLength(2);
    expect(markup).toContain('Injection at 3 ft from start');
    expect(markup).toContain('Injection at 9 ft from start');
    const landing = markup.match(new RegExp(`<g data-injection-terminal="${run.id}:[^"]+"><line x1="([\\d.]+)" x2="([\\d.]+)" y1="([\\d.]+)" y2="([\\d.]+)"`));
    expect(landing).not.toBeNull();
    expect(Number(landing?.[1])).toBeGreaterThan(Number(landing?.[2]));
    expect(landing?.[3]).toBe(landing?.[4]);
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

  it('renders a valid auto-fed distro without a No PSU badge and uses feed voltage for an empty board', () => {
    const localLibraries = testLibraries();
    const base = testProject();
    const distro = { id: 'distro-a', distroLibraryId: 'distro-1', label: 'Distro A', autoSupply: { groupId: 'voltage:5' as const, voltage: 5 as const } };
    const loaded = testProject({
      controllers: [{ ...base.controllers[0], powerDisconnected: true }],
      distros: [distro],
      runs: [testRun({ id: 'run-a', distroInstanceId: 'distro-a', inputMode: 'pixels', pixelCount: 10, lengthMeters: 0.2, feedWireLengthMeters: 0 })],
    });
    const loadedMarkup = renderDiagram(loaded, localLibraries);
    expect(loadedMarkup).toContain('data-distro-card="distro-a"');
    expect(loadedMarkup).not.toContain('>No PSU</text>');

    const empty = testProject({
      controllers: [{ ...base.controllers[0], powerDisconnected: true }],
      distros: [distro],
      runs: [],
    });
    const emptyMarkup = renderDiagram(empty, localLibraries);
    expect(emptyMarkup).not.toContain('>No PSU</text>');
    expect(emptyMarkup).toContain('5V · 0.0W');
    expect(emptyMarkup).not.toContain('MixedV · 0.0W');
  });

  it('renders controller power from an automatic supply group without an explicit power assignment', () => {
    const project = createDirectPsuProject();
    const controller = project.controllers[0];
    expect(controller.powerPsuInstanceId).toBeUndefined();
    expect(controller.powerDistroInstanceId).toBeUndefined();
    const markup = renderDiagram(project);
    expect(markup).toContain(`data-controller-power="${controller.id}"`);
    expect(markup).toContain('CTRL PWR');
  });

});

describe('WiringDiagramSvg controller power and common DC grounding', () => {
  function createMultiPsuDirectProject(topology: Project['dcGroundTopology']): Project {
    const base = createExampleProject();
    const controller = base.controllers[0];
    const psuA = base.psus[0];
    const psuB = { ...psuA, id: 'psu-b-test', label: 'PSU B' };
    const [runA, runB] = base.runs;
    return {
      ...base,
      dcGroundTopology: topology,
      distros: [],
      psus: [psuA, psuB],
      controllers: [{ ...controller, powerPsuInstanceId: psuA.id }],
      runs: [
        { ...runA, name: 'PSU A Run', distroInstanceId: undefined, psuInstanceId: psuA.id, controllerInstanceId: controller.id, controllerPort: 1 },
        { ...runB, name: 'PSU B Run', distroInstanceId: undefined, psuInstanceId: psuB.id, controllerInstanceId: controller.id, controllerPort: 2 },
      ],
    };
  }

  function createMultiDistroProject(topology: Project['dcGroundTopology']): Project {
    const base = createExampleProject();
    const controller = base.controllers[0];
    const psuA = base.psus[0];
    const psuB = { ...psuA, id: 'psu-b-test', label: 'PSU B' };
    // Fixed id (sorting before distro-b-test) keeps the normalized bond pair direction deterministic:
    // random UUIDs starting with e/f would flip the cosmetic from/to ends and flake the assertions.
    const distroA = { ...base.distros[0], id: 'distro-a-test', label: 'Distro 1' };
    const distroB = { ...base.distros[0], id: 'distro-b-test', label: 'Distro 2', psuInstanceId: psuB.id };
    const [runA, runB] = base.runs;
    return {
      ...base,
      dcGroundTopology: topology,
      psus: [psuA, psuB],
      distros: [distroA, distroB],
      controllers: [{ ...controller, powerDistroInstanceId: distroA.id }],
      runs: [
        { ...runA, name: 'Distro 1 Run', distroInstanceId: distroA.id, psuInstanceId: undefined, controllerInstanceId: controller.id, controllerPort: 1 },
        { ...runB, name: 'Distro 2 Run', distroInstanceId: distroB.id, psuInstanceId: undefined, controllerInstanceId: controller.id, controllerPort: 2 },
      ],
    };
  }

  it('renders PSU-powered controller input and a bridge_psu common ground', () => {
    const project = createMultiPsuDirectProject('bridge_psu');
    const controller = project.controllers[0];
    const markup = renderDiagram(project);
    expect(markup).toContain(`data-controller-power="${controller.id}"`);
    expect(markup).toContain('CTRL PWR');
    expect(markup).toContain('data-common-ground="bridge_psu"');
    expect(markup).toContain('COMMON - GND');
    expect(markup).toContain('>GND</text>');
    expect(markup).toContain(`data-dc-ground-from="psu:${project.psus[0].id}"`);
    expect(markup).toContain('data-dc-ground-to="psu:psu-b-test"');
  });

  it('strokes common ground bond wires neon blue while terminals stay dark', () => {
    const auto = renderDiagram(createMultiPsuDirectProject('bridge_psu'));
    // Bond wire is neon common-ground blue and still dashed for automatic bridges.
    expect(auto).toMatch(/data-dc-ground-from="psu:[^"]+"[^>]*><path d="[^"]*" fill="none" stroke="#00bfff" stroke-width="2.4" stroke-dasharray="6 3"/);
    // GND badges and ordinary DC− wiring keep the dark slate tone.
    expect(auto).toContain('stroke="#334155"');
    const base = createMultiDistroProject('none');
    const distroB = base.distros[1];
    const manual = renderDiagram({ ...base, dcGroundBonds: [[`psu:${base.psus[0].id}`, `distro:${distroB.id}`]] });
    // Explicit manual bonds use the same blue but stay solid.
    expect(manual).toContain('stroke="#00bfff"');
    expect(manual).not.toMatch(/stroke="#00bfff"[^>]*stroke-dasharray/);
  });

  it('renders busbar_psu with a spiderweb ground bus bar', () => {
    const markup = renderDiagram(createMultiPsuDirectProject('busbar_psu'));
    expect(markup).toContain('data-common-ground="busbar_psu"');
    expect(markup).toContain('data-ground-busbar="true"');
    expect(markup).toContain('GND BUS BAR');
  });

  it('renders distro-powered controller input and busbar_distro common ground', () => {
    const project = createMultiDistroProject('busbar_distro');
    const controller = project.controllers[0];
    const markup = renderDiagram(project);
    expect(markup).toContain(`data-controller-power="${controller.id}"`);
    expect(markup).toContain('CTRL PWR');
    expect(markup).toContain('data-common-ground="busbar_distro"');
    expect(markup).toContain('data-ground-busbar="true"');
    expect(markup).toContain('GND BUS BAR');
    expect(markup).toContain('COMMON - GND');
  });

  it('renders bridge_distro common ground bonding', () => {
    const markup = renderDiagram(createMultiDistroProject('bridge_distro'));
    expect(markup).toContain('data-common-ground="bridge_distro"');
    expect(markup).toContain('COMMON - GND');
    expect(markup).toContain('>GND</text>');
    expect(markup).toContain('data-dc-ground-to="distro:distro-b-test"');
  });

  it('renders a manual PSU to distro bond with topology none and no automatic bridge', () => {
    const base = createMultiDistroProject('none');
    const psuA = base.psus[0];
    const distroB = base.distros[1];
    const project: Project = { ...base, dcGroundBonds: [[`psu:${psuA.id}`, `distro:${distroB.id}`]] };
    const markup = renderDiagram(project);
    expect(markup).toContain('data-common-ground="manual"');
    expect(markup).toContain(`data-dc-ground-from="distro:${distroB.id}"`);
    expect(markup).toContain(`data-dc-ground-to="psu:${psuA.id}"`);
    expect(markup).not.toContain('data-common-ground="none"');
    expect(markup).not.toContain('data-common-ground="bridge_psu"');
    expect(markup).not.toContain('data-common-ground="bridge_distro"');
    expect(markup).toMatch(/data-dc-ground-to="psu:[^"]+"[^>]*><path\b/);
  });

  it('suppresses the paired negative and labels alternates with the real device name', () => {
    const project = createExampleProject();
    const run = project.runs[0];
    const psu = project.psus[0];
    project.dcReturns = { [JSON.stringify([`run:${run.id}`, null])]: `psu:${psu.id}` };
    const markup = renderDiagram(project);
    expect(markup).toContain('data-alt-return="true"');
    expect(markup).toContain(psu.label.slice(0, 10));
    expect(markup).toContain('DC− custom return');
    // The default negative wire for that run is suppressed.
    const plain = renderDiagram(createExampleProject());
    expect((plain.match(/data-open-return|data-alt-return/g) ?? [])).toHaveLength(0);
    expect(markup.length).toBeLessThan(plain.length + 4000);
  });

  it('flags disconnected returns with an open marker instead of a negative wire', () => {
    const project = createExampleProject();
    const run = project.runs[0];
    project.dcReturns = { [JSON.stringify([`run:${run.id}`, null])]: null };
    const markup = renderDiagram(project);
    expect(markup).toContain('data-open-return="true"');
    expect(markup).not.toContain('data-alt-return="true"');
    expect(markup).toContain('open DC− return');
    // Missing devices are open as well.
    const missing = createExampleProject();
    missing.dcReturns = { [JSON.stringify([`run:${missing.runs[0].id}`, null])]: 'psu:no-such-device' };
    expect(renderDiagram(missing)).toContain('data-open-return="true"');
  });

  it('annotates a primary feed that enters through end injection', () => {
    const project = createExampleProject();
    project.runs[0].feedPosition = 'end';
    project.runs[0].powerInputAtInjection = true;
    const markup = renderDiagram(project);
    expect(markup).toContain(`data-primary-end-injection="${project.runs[0].id}"`);
    expect(markup).toContain('END INJECTION');
  });

  it('draws independent controller signal grounds only when enabled', () => {
    const project = createExampleProject();
    // Disabled: nothing rendered.
    expect(renderDiagram(project)).not.toContain('data-signal-ground=');
    // Enabled but unbonded: dashed stub with the plain SIG GND label.
    const unbonded = createExampleProject();
    unbonded.controllers[0].signalGround = null;
    const unbondedMarkup = renderDiagram(unbonded);
    expect(unbondedMarkup).toContain(`data-signal-ground="${unbonded.controllers[0].id}"`);
    expect(unbondedMarkup).toContain('SIG GND');
    expect(unbondedMarkup).not.toContain('SIG GND →');
    // Bonded: label carries the real device name.
    const bonded = createExampleProject();
    const bondedPsu = bonded.psus[0];
    bonded.controllers[0].signalGround = `psu:${bondedPsu.id}`;
    const bondedMarkup = renderDiagram(bonded);
    expect(bondedMarkup).toContain('SIG GND →');
    expect(bondedMarkup).toContain(bondedPsu.label.slice(0, 10));
    // Missing bond target: open marker shown.
    const missing = createExampleProject();
    missing.controllers[0].signalGround = 'psu:gone';
    expect(renderDiagram(missing)).toContain('data-open-return="true"');
  });
});
