import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { calculateProjectPlan } from '../../engine';
import { createExampleProject } from '../../data/exampleProject';
import { createSeedLibraries } from '../../data/seedLibraries';
import { newLightingModule } from '../../engine/lighting';
import { buildNewRunInput } from '../runs/runDefaults';
import { selectRun } from '../runs/runSelection';
import { RunCard } from '../runs/RunCard';
import { RunInlineEditor } from '../runs/RunInlineEditor';
import { ProjectSetupView } from '../views/ProjectSetupView';

function fixture() {
  const project = createExampleProject();
  const libraries = createSeedLibraries();
  return { project, libraries, plan: calculateProjectPlan(project, libraries) };
}

describe('buildNewRunInput', () => {
  it('starts new strips on the project default without copying intervals or removed feeds', () => {
    const { project, libraries } = fixture();
    const template = project.runs[0];
    template.injectionModeOverride = 'custom_interval';
    template.customInjectionIntervalPixels = 30;
    template.omittedInjectionPixels = [60];
    template.manualInjectionPositionsMeters = [1];
    project.assumptions.newStripInjectionMode = 'manual';
    const input = buildNewRunInput(project, libraries, template.id);
    expect(input.injectionModeOverride).toBeUndefined();
    expect(input.customInjectionIntervalPixels).toBeUndefined();
    expect(input.omittedInjectionPixels).toBeUndefined();
    expect(input.manualInjectionPositionsMeters).toBeUndefined();
  });

  it('uses the selected mode even on the first strip and when a template has a different mode', () => {
    const { project, libraries } = fixture();
    project.assumptions.autoInjectionEnabled = true;
    project.runs[0].injectionModeOverride = 'common_rule';
    for (const mode of [undefined, 'auto_voltage_drop', 'manual', 'common_rule', 'custom_interval'] as const) {
      project.assumptions.newStripInjectionMode = mode;
      expect(buildNewRunInput({ ...project, runs: [] }, libraries).injectionModeOverride).toBe(mode);
      expect(buildNewRunInput(project, libraries, project.runs[0].id).injectionModeOverride).toBe(mode);
    }
  });

  it('returns default parameters when project.runs is empty', () => {
    const { project, libraries } = fixture();
    const emptyProject = { ...project, runs: [] };
    expect(buildNewRunInput(emptyProject, libraries)).toEqual({
      name: 'Strip 1',
      ledProductId: libraries.leds[0]?.id ?? '',
      inputMode: 'length',
      lengthMeters: 5,
      pixelCount: 0,
      brightnessCapPercent: 100,
      wattageMode: 'product_default',
      feedPosition: 'start',
      feedWireLengthMeters: 3,
    });
  });

  it('copies the selected run, sequentializes the name, omits id, and clears manual controller assignment', () => {
    const { project, libraries } = fixture();
    const template = project.runs[1];
    const input = buildNewRunInput(project, libraries, template.id);
    expect(input.id).toBeUndefined();
    expect(input.projectId).toBe(project.id);
    expect(input.name).toBe(`Strip ${project.runs.length + 1}`);
    expect(input.controllerInstanceId).toBeUndefined();
    expect(input.controllerPort).toBeUndefined();
    expect(input.ledProductId).toBe(template.ledProductId);
    expect(input.group).toBe(template.group);
    expect(input.inputMode).toBe(template.inputMode);
    expect(input.lengthMeters).toBe(template.lengthMeters);
    expect(input.pixelCount).toBe(template.pixelCount);
    expect(input.brightnessCapPercent).toBe(template.brightnessCapPercent);
    expect(input.wattageMode).toBe(template.wattageMode);
    expect(input.wattagePresetId).toBe(template.wattagePresetId);
    expect(input.feedPosition).toBe(template.feedPosition);
    expect(input.feedWireLengthMeters).toBe(template.feedWireLengthMeters);
    expect(input.distroInstanceId).toBe(template.distroInstanceId);
    expect(input.notes).toBe(template.notes);
  });

  it('falls back to the last run when lastUsedRunId is undefined or not found', () => {
    const { project, libraries } = fixture();
    const last = project.runs[project.runs.length - 1];
    for (const lastUsedRunId of [undefined, 'missing-run-id']) {
      const input = buildNewRunInput(project, libraries, lastUsedRunId);
      expect(input.name).toBe(`Strip ${project.runs.length + 1}`);
      expect(input.ledProductId).toBe(last.ledProductId);
      expect(input.feedPosition).toBe(last.feedPosition);
      expect(input.inputMode).toBe(last.inputMode);
    }
  });
});

describe('selectRun', () => {
  const order = ['a', 'b', 'c', 'd', 'e'];

  it('replace selects only the clicked run and sets it as anchor', () => {
    const result = selectRun(order, { ids: new Set(['a', 'c']), anchorId: 'a' }, 'd', 'replace');
    expect([...result.ids]).toEqual(['d']);
    expect(result.anchorId).toBe('d');
  });

  it('toggle adds and removes individual runs and sets the anchor', () => {
    const added = selectRun(order, { ids: new Set(['a']), anchorId: 'a' }, 'c', 'toggle');
    expect([...added.ids].sort()).toEqual(['a', 'c']);
    expect(added.anchorId).toBe('c');
    const removed = selectRun(order, added, 'a', 'toggle');
    expect([...removed.ids]).toEqual(['c']);
    expect(removed.anchorId).toBe('a');
  });

  it('range is inclusive in current order for reverse ranges, preserves outside picks, and keeps the anchor stable', () => {
    const selection = { ids: new Set<string>(['e']), anchorId: 'd' };
    const result = selectRun(order, selection, 'b', 'range');
    expect([...result.ids].sort()).toEqual(['b', 'c', 'd', 'e']);
    expect(result.anchorId).toBe('d');
  });

  it('range falls back when the anchor is missing or no longer in the order', () => {
    const noAnchor = selectRun(order, { ids: new Set(['a']) }, 'c', 'range');
    expect([...noAnchor.ids]).toEqual(['c']);
    expect(noAnchor.anchorId).toBe('c');
    const staleAnchor = selectRun(order, { ids: new Set(['a']), anchorId: 'removed' }, 'c', 'range', 'toggle');
    expect([...staleAnchor.ids].sort()).toEqual(['a', 'c']);
    expect(staleAnchor.anchorId).toBe('c');
  });

  it('returns the existing selection for an invalid target', () => {
    const selection = { ids: new Set(['a']), anchorId: 'a' };
    expect(selectRun(order, selection, 'missing', 'replace')).toBe(selection);
    expect(selectRun(order, selection, 'missing', 'range')).toBe(selection);
  });
});

it('shows automatic step downs after the distro section even with automatic distros off', () => {
  const { project, libraries } = fixture();
  project.assumptions.autoDistroEnabled = false;
  const plan = calculateProjectPlan(project, libraries);
  const markup = renderToStaticMarkup(<ProjectSetupView project={project} plan={plan} libraries={libraries} unitSystem="imperial" />);
  expect(markup).toMatch(/id="setup-distros".*?>Power Distribution Boards<\/h2>.*?id="setup-converters"><section aria-label="Automatic Step Downs"/s);
  const section = markup.split('aria-label="Automatic Step Downs"')[1].split('</section>')[0];
  expect(section).toMatch(/aria-pressed="false"[^>]*>On<\/button>/);
  expect(section).toMatch(/aria-pressed="true"[^>]*>Off<\/button>/);
});

describe('ProjectSetupView run multi-selection markup', () => {
  it('renders a Select all control and a selection checkbox per run', () => {
    const { project, libraries, plan } = fixture();
    const markup = renderToStaticMarkup(<ProjectSetupView project={project} plan={plan} libraries={libraries} unitSystem="imperial" />);
    expect(markup).toContain('Select all');
    expect(markup.match(/aria-label="Select /g)).toHaveLength(project.runs.length);
    for (const run of project.runs) {
      expect(markup).toContain(`aria-label="Select ${run.name.replace(/&/g, '&amp;')}"`);
    }
  });
});

describe('ProjectSetupView inline run editing', () => {
  it('links all six setup sections and includes automatic supplies in the hardware counts', () => {
    const { project, libraries, plan } = fixture();
    const markup = renderToStaticMarkup(<ProjectSetupView project={project} plan={plan} libraries={libraries} unitSystem="metric" />);
    const shortcuts = markup.split('aria-label="Project setup sections"')[1].split('</nav>')[0];
    const targets = Array.from(shortcuts.matchAll(/aria-controls="(setup-[^"]+)"/g), match => match[1]);
    expect(targets).toEqual(['setup-settings', 'setup-mains', 'setup-controllers', 'setup-psus', 'setup-distros', 'setup-converters']);
    for (const id of targets) expect(markup.split(`id="${id}"`)).toHaveLength(2);
    expect(project.psus).toHaveLength(1);
    expect(shortcuts).toContain('PSUs<span>2</span>');
    expect(shortcuts).toContain('Step Downs<span>0</span>');
  });

  it('lists wired and disconnected PWM LEDs without treating them as pixel runs or listing their decoder as a strip', () => {
    const { project, libraries } = fixture();
    const decoder = newLightingModule('decoder', []);
    const panel = newLightingModule('pwmLed', []);
    const spare = newLightingModule('pwmLed', [panel]);
    panel.inputs = [{ signal: 'pwm', input: 1, source: decoder.id, output: 3 }];
    project.runs = [];
    project.lightingModules = [decoder, panel, spare];
    const markup = renderToStaticMarkup(<ProjectSetupView project={project} plan={calculateProjectPlan(project, libraries)} libraries={libraries} unitSystem="metric" />);
    expect(markup).not.toContain('No strips yet');
    expect(markup).toContain(`Expand details for ${panel.label}`);
    expect(markup).toContain(`Select ${spare.label}`);
    expect(markup).not.toContain(`Select ${decoder.label}`);
    expect(markup).toContain(`${decoder.label} · PWM 3`);
    expect(markup).toContain('No decoder assigned');
    expect(markup).toContain('Bulk Edit PWM (2)');
  });

  it('renders data line length settings in Project Settings with imperial defaults', () => {
    const { project, libraries, plan } = fixture();
    const markup = renderToStaticMarkup(<ProjectSetupView project={project} plan={plan} libraries={libraries} unitSystem="imperial" />);
    expect(markup).toContain('Data line warning (ft)');
    expect(markup).toContain('Max data line (ft)');
    expect(markup).toContain('id="project-data-line-warn"');
    expect(markup).toContain('id="project-data-line-max"');
    expect(markup).toContain('value="12"');
    expect(markup).toContain('value="16"');
  });

  it('collapses run cards to name and compact summary by default', () => {
    const { project, libraries, plan } = fixture();
    const markup = renderToStaticMarkup(<ProjectSetupView project={project} plan={plan} libraries={libraries} unitSystem="imperial" />);
    // Each card has a master expand toggle, all collapsed.
    expect(markup.match(/aria-label="Expand details for /g)).toHaveLength(project.runs.length);
    // Compact per-strip summaries: type, voltage, px/m, length, total pixels, watts.
    expect(markup).toContain('px/m');
    expect(markup).toContain('ft');
    expect(markup).toMatch(/· \d+ px ·/);
    expect(markup).toMatch(/\d+\.\d W/);
    // None of the expanded-only content renders while collapsed.
    expect(markup).not.toContain('<dl');
    expect(markup).toContain('aria-label="Duplicate ');
    for (const title of ['General &amp; Product', 'LED Power Spec', 'Wiring &amp; Injection', 'Controller &amp; Power']) {
      expect(markup).not.toContain(title);
    }
    // List-level expand/collapse control is available.
    expect(markup).toContain('Expand all');
  });

  it('does not render the per-run Edit modal button or RunFormModal dialog', () => {
    const { project, libraries, plan } = fixture();
    const markup = renderToStaticMarkup(<ProjectSetupView project={project} plan={plan} libraries={libraries} unitSystem="imperial" />);
    expect(markup).not.toContain('>Edit</button>');
    expect(markup).not.toContain('role="dialog"');
    expect(markup).not.toContain('run-form-title');
  });
});

describe('RunCard', () => {
  function renderCard(expanded: boolean) {
    const { project, libraries, plan } = fixture();
    const run = project.runs[0];
    return renderToStaticMarkup(
      <RunCard
        project={project}
        run={run}
        index={0}
        runCount={project.runs.length}
        libraries={libraries}
        unitSystem="imperial"
        load={plan.runLoads.find((load) => load.runId === run.id)}
        selected={false}
        expanded={expanded}
        dragging={false}
        dropBefore={false}
        dropAfter={false}
        onToggleExpanded={() => undefined}
        onDuplicate={() => undefined}
        onSelect={() => undefined}
        onDragStart={() => undefined}
        onDragOver={() => undefined}
        onDrop={() => undefined}
        onDragEnd={() => undefined}
        onQuickAddController={() => undefined}
      />,
    );
  }

  it('renders editable quick tiles, actions, and parameter sections when expanded', () => {
    const markup = renderCard(true);
    for (const text of ['Length (ft)', 'Pix/m', 'LEDs/Px', 'Voltage', 'Feed Wire (ft)', 'LED Product', 'Duplicate', 'Delete', 'General', 'LED Power Spec', 'Wiring &amp; Injection', 'Controller &amp; Power']) {
      expect(markup).toContain(text);
    }
    expect(markup).not.toContain('General &amp; Product');
    expect(markup).not.toContain('channels');
    expect(markup).toContain('aria-label="Collapse details for ');
    expect(markup).toContain('aria-haspopup="listbox"');
    expect(markup.match(/aria-expanded="false" aria-controls="run-/g)).toHaveLength(4);
  });

  it('renders only the header summary when collapsed', () => {
    const markup = renderCard(false);
    expect(markup).toContain('px/m');
    expect(markup).not.toContain('Quick settings for');
    expect(markup).not.toContain('Feed Wire (ft)');
    expect(markup).not.toContain('LED Product');
    expect(markup).toContain('aria-label="Duplicate ');
    expect(markup).not.toContain('General &amp; Product');
    expect(markup).toContain('aria-label="Expand details for ');
  });
});

describe('RunInlineEditor', () => {
  it('marks only the data-only R1F-S ports on a mixed T8-S and lets the user request an explanation', () => {
    const { project, libraries } = fixture();
    project.controllers = [{
      id: 't8', controllerLibraryId: 'ctrl-advatek-pixlite-t8-s-mk3', label: 'T8', protocol: 'Art-Net', ipAddress: '', startUniverse: 0,
      receivers: [
        { id: 'slim', label: 'Slim', receiverProductId: 'rcvr-advatek-pixlite-r1f-s', senderPort: 1 },
        { id: 'dual', label: 'Dual', receiverProductId: 'rcvr-advatek-pixlite-r2f-s', senderPort: 2 },
      ],
    }];
    const noClockPorts = (protocol: 'spi' | 'single_wire') => {
      const run = { ...project.runs[0], ledProductId: libraries.leds.find(led => led.protocol === protocol)!.id };
      const html = renderToStaticMarkup(<RunInlineEditor project={project} run={run} libraries={libraries} unitSystem="metric" defaultOpenSections={['assignment']} />);
      expect(html).not.toMatch(/<option value="t8:\d+"[^>]*disabled/);
      return [...html.matchAll(/<option value="t8:(\d+)"[^>]*>[^<]*\(no clock\)/g)].map(match => match[1]);
    };
    expect(noClockPorts('spi')).toEqual(['1', '2']);
    expect(noClockPorts('single_wire')).toEqual([]);
  });

  it('renders all parameter inputs when every section is opened by default', () => {
    const { project, libraries } = fixture();
    const run = project.runs[0];
    const markup = renderToStaticMarkup(
      <RunInlineEditor
        project={project}
        run={run}
        libraries={libraries}
        unitSystem="imperial"
        defaultOpenSections={['general', 'spec', 'wiring', 'assignment']}
      />,
    );
    for (const text of [
      'Strip name',
      'Group tag',
      'LED product',
      'Notes',
      'Type',
      'Voltage',
      'Px / m',
      'LEDs / px',
      'Input mode',
      'Pixel count',
      'Brightness cap',
      'Wattage mode',
      'Feed position',
      'Feed wire length (ft)',
      'Feed wire gauge - input only',
      'Injection mode',
      'Controller &amp; port',
      'Power supply (direct feed)',
      'Power distro (feeds this strip)',
      'Preferred PSU override',
      'Manual PSU group ID',
    ]) {
      expect(markup).toContain(text);
    }
    expect(markup).toContain('value="48"');
    expect(markup).toContain('Product default');
    expect(markup).toContain('Pixel wattage preset');
    expect(markup).toContain('Custom W/addressable pixel');
    expect(markup).toContain('Custom W/physical LED');
    expect(markup).toContain('Inherit project default');
    expect(markup).toContain('Auto voltage drop');
    expect(markup).toContain('Common pixel rule');
    expect(markup).toContain('Custom interval');
    expect(markup.match(/aria-expanded="true"/g)).toHaveLength(4);
  });

  it.each(['pixels', 'length'] as const)('keeps one set of quick fields and all other settings in %s mode', (inputMode) => {
    const { project, libraries } = fixture();
    const run = { ...project.runs[0], inputMode, pixelCount: 120, lengthMeters: inputMode === 'pixels' ? 0 : 6, pixelsPerMeterOverride: 40, ledsPerPixelOverride: 3, voltageOverride: 24 as const };
    const markup = renderToStaticMarkup(
      <RunInlineEditor
        quickEdit
        project={project}
        run={run}
        libraries={libraries}
        unitSystem="metric"
        defaultOpenSections={['general', 'spec', 'wiring', 'assignment']}
      />,
    );
    const start = markup.indexOf(`aria-controls="run-${run.id}-general"`);
    expect(start).toBeGreaterThan(0);
    for (const prefix of ['length', 'density', 'leds-per-pixel', 'voltage', 'feed-wire', 'led-product']) {
      const id = `id="${prefix}-${run.id}"`;
      expect(markup.slice(0, start)).toContain(id);
      expect(markup.slice(start)).not.toContain(id);
    }
    expect(markup).toMatch(new RegExp(`id="length-${run.id}"[^>]*value="${inputMode === 'pixels' ? 3 : 6}"`));
    expect(markup).toMatch(new RegExp(`id="feed-wire-${run.id}"[^>]*value="4.5"`));
    expect(markup.includes(`id="pixel-count-${run.id}"`)).toBe(inputMode === 'pixels');
    for (const prefix of ['type', 'run-notes', 'brightness', 'data-wire', 'wire-gauge', 'injection-mode', 'assignment']) expect(markup.slice(start)).toContain(`id="${prefix}-${run.id}"`);
    expect(markup).toContain('Reset specs');
  });
});

describe('ProjectPowerSupplies section', () => {
  function automaticFixture(scope: 'global' | 'perRun') {
    const { project, libraries } = fixture();
    const automatic = {
      ...project,
      assumptions: { ...project.assumptions, autoPsuScope: scope },
      runs: project.runs.map((run, index) => ({
        ...run,
        distroInstanceId: undefined,
        controllerInstanceId: undefined,
        controllerPort: undefined,
        preferredPsuId: index === 0 && scope === 'perRun' ? 'psu-lrs-350-12' : undefined,
      })),
    };
    return { project: automatic, libraries, plan: calculateProjectPlan(automatic, libraries) };
  }

  it('renders the Power Supplies section with manual cards, scope controls, and automatic groups in global scope', () => {
    const { project, libraries, plan } = automaticFixture('global');
    const markup = renderToStaticMarkup(<ProjectSetupView project={project} plan={plan} libraries={libraries} unitSystem="imperial" />);
    expect(markup).toContain('Power Supplies');
    expect(markup).toContain('Add PSU');
    expect(markup).toContain('Project-wide');
    expect(markup).toContain('Per LED strip');
    expect(markup).toContain('Automatic (best fit)');
    expect(markup).toContain('Garage LRS-350-12');
    expect(markup).toContain('Automatic sizing');
    expect(markup).toContain('Automatic supplies (planned)');
    expect(markup).toContain('LRS-350-12');
    // Per-run override list is hidden in global scope.
    expect(markup).not.toContain('Per-strip preferred models');
    // Global fallback explanation present.
    expect(markup).toContain('use automatic best-fit sizing');
  });

  it('renders per-run preferred dropdowns for automatic runs and exclusions note in per-run scope', () => {
    const { project, libraries, plan } = automaticFixture('perRun');
    const markup = renderToStaticMarkup(<ProjectSetupView project={project} plan={plan} libraries={libraries} unitSystem="imperial" />);
    expect(markup).toContain('Per-strip preferred models');
    expect(markup).toContain(`aria-label="Preferred PSU for ${project.runs[0].name}"`);
    // No chained or disconnected runs in this fixture, so no exclusion note.
    expect(markup).not.toContain('excluded —');
  });

  it('communicates exclusions for chained, direct-fed, distro-fed, and disconnected runs', () => {
    const { project, libraries } = fixture();
    const custom = {
      ...project,
      assumptions: { ...project.assumptions, autoPsuScope: 'perRun' as const },
      runs: project.runs.map((run) => ({ ...run, controllerInstanceId: undefined, controllerPort: undefined })),
    };
    // Runs stay distro-fed in the example, so every run is excluded.
    const customPlan = calculateProjectPlan(custom, libraries);
    const markup = renderToStaticMarkup(<ProjectSetupView project={custom} plan={customPlan} libraries={libraries} unitSystem="imperial" />);
    expect(markup).toContain('No automatically powered strips');
    expect(markup).toContain('excluded —');
  });

  it('shows the global scope inherited summary in the run editor without a select', () => {
    const { project, libraries } = fixture();
    const run = { ...project.runs[0], distroInstanceId: undefined, preferredPsuId: 'psu-lrs-350-12' };
    const globalProject = { ...project, assumptions: { ...project.assumptions, autoPsuScope: 'global' as const, preferredPsuId: 'psu-lrs-350-12' } };
    const markup = renderToStaticMarkup(
      <RunInlineEditor project={globalProject} run={run} libraries={libraries} unitSystem="imperial" defaultOpenSections={['assignment']} />,
    );
    expect(markup).toContain('Project-wide scope: inherits');
    expect(markup).toContain('your saved override is kept');
    expect(markup).not.toMatch(/id="preferred-psu-[^"]+"[^>]*aria-haspopup="listbox"/);
  });

  it('shows a voltage-filtered select in per-run scope and disables excluded runs', () => {
    const { project, libraries } = fixture();
    const perRunProject = { ...project, assumptions: { ...project.assumptions, autoPsuScope: 'perRun' as const } };
    const editable = renderToStaticMarkup(
      <RunInlineEditor project={perRunProject} run={{ ...project.runs[0], distroInstanceId: undefined }} libraries={libraries} unitSystem="imperial" defaultOpenSections={['assignment']} />,
    );
    expect(editable).toMatch(/id="preferred-psu-[^"]+"[^>]*aria-haspopup="listbox"/);
    expect(editable).not.toContain('(wrong voltage)');
    const chained = renderToStaticMarkup(
      <RunInlineEditor project={perRunProject} run={{ ...project.runs[0], distroInstanceId: undefined, powerFromRunId: 'some-root' }} libraries={libraries} unitSystem="imperial" defaultOpenSections={['assignment']} />,
    );
    expect(chained).toContain('chained strips inherit their root feed');
  });

  it('persists preferred PSU choices through schema round-trips in both scopes', async () => {
    const { projectSchema } = await import('../../types/schemas');
    const { project } = fixture();
    const legacy = {
      ...project,
      assumptions: { ...project.assumptions, autoPsuScope: 'perRun' as const, preferredPsuId: 'psu-lrs-350-12' },
      runs: project.runs.map((run) => ({ ...run, preferredPsuId: 'psu-lrs-350-12' })),
    };
    const roundTripped = projectSchema.parse(JSON.parse(JSON.stringify(legacy)));
    expect(roundTripped.assumptions.autoPsuScope).toBe('perRun');
    expect(roundTripped.assumptions.preferredPsuId).toBe('psu-lrs-350-12');
    expect(roundTripped.runs[0].preferredPsuId).toBe('psu-lrs-350-12');
  });

  it('never claims a wrong-voltage inherited model in the global summary', () => {
    const { project, libraries } = fixture();
    // Global preferred model is 5V while the run strip is 12V — the summary must fall
    // back to automatic best fit instead of claiming the mismatched model.
    const mismatched = {
      ...project,
      assumptions: { ...project.assumptions, autoPsuScope: 'global' as const, preferredPsuId: 'psu-lrs-350-5' },
    };
    const run = { ...project.runs[0], distroInstanceId: undefined };
    const markup = renderToStaticMarkup(
      <RunInlineEditor project={mismatched} run={run} libraries={libraries} unitSystem="imperial" defaultOpenSections={['assignment']} />,
    );
    expect(markup).toContain('automatic best fit');
    expect(markup).not.toMatch(/inherits <strong>LRS-350-5/);
  });

  it('shows the exclusion reason instead of an inheritance claim for distro-fed runs in global scope', () => {
    const { project, libraries } = fixture();
    const globalProject = { ...project, assumptions: { ...project.assumptions, autoPsuScope: 'global' as const } };
    const markup = renderToStaticMarkup(
      <RunInlineEditor project={globalProject} run={project.runs[0]} libraries={libraries} unitSystem="imperial" defaultOpenSections={['assignment']} />,
    );
    expect(markup).toContain('distro-fed strips are powered by their distribution board');
    expect(markup).not.toContain('Project-wide scope: inherits');
  });

  it('by-series mode rendering: scope button, series select, helper, and no exact-model override UI', () => {
    const { project, libraries } = fixture();
    const seriesProject = {
      ...project,
      assumptions: { ...project.assumptions, autoPsuScope: 'series' as const, autoPsuSeries: 'HLG' as never },
      runs: project.runs.map((run) => ({ ...run, distroInstanceId: undefined, controllerInstanceId: undefined, controllerPort: undefined })),
    };
    const plan = calculateProjectPlan(seriesProject, libraries);
    const markup = renderToStaticMarkup(<ProjectSetupView project={seriesProject} plan={plan} libraries={libraries} unitSystem="imperial" />);
    expect(markup).toContain('By series');
    expect(markup).toContain('PSU series');
    expect(markup).toContain('Voltage follows the LEDs');
    expect(markup).toContain('80% limit');
    // No per-run exact override list in series scope.
    expect(markup).not.toContain('Per-strip preferred models');
    // Automatic group lines distinguish rated watts per unit from demanded load.
    expect(markup).toMatch(/[^<]+ \(\d+ W\) · load \d+\.\d W/);

    // Run editor shows the read-only series summary instead of a select.
    const editor = renderToStaticMarkup(
      <RunInlineEditor project={seriesProject} run={seriesProject.runs[0]} libraries={libraries} unitSystem="imperial" defaultOpenSections={['assignment']} />,
    );
    expect(editor).toContain('By-series scope: automatic');
    expect(editor).toContain('HLG');
    expect(editor).not.toMatch(/id="preferred-psu-[^"]+"[^>]*aria-haspopup="listbox"/);
  });

  it('persists autoPsuSeries through schema round-trips', async () => {
    const { projectSchema } = await import('../../types/schemas');
    const { project } = fixture();
    const seriesProject = {
      ...project,
      assumptions: { ...project.assumptions, autoPsuScope: 'series' as const, autoPsuSeries: 'HLG' as const },
    };
    const roundTripped = projectSchema.parse(JSON.parse(JSON.stringify(seriesProject)));
    expect(roundTripped.assumptions.autoPsuScope).toBe('series');
    expect(roundTripped.assumptions.autoPsuSeries).toBe('HLG');
    // Legacy series filter remains independent so leaving series mode is unconstrained.
    expect(roundTripped.assumptions.preferredPsuSeries).toBe(project.assumptions.preferredPsuSeries);
  });

  it('automatic PSUs off state: persisted, manual controls remain, model preferences hidden', async () => {
    const { projectSchema } = await import('../../types/schemas');
    const { project, libraries } = fixture();
    const off = {
      ...project,
      assumptions: { ...project.assumptions, autoPsuEnabled: false },
      runs: project.runs.map((run) => ({ ...run, distroInstanceId: undefined, controllerInstanceId: undefined, controllerPort: undefined })),
    };
    const plan = calculateProjectPlan(off, libraries);
    expect(plan.powerPlan.psuGroups).toEqual([]);
    const markup = renderToStaticMarkup(<ProjectSetupView project={off} plan={plan} libraries={libraries} unitSystem="imperial" />);
    expect(markup).toContain('Automatic PSUs are off. Assign a power supply or distribution board manually. Your automatic settings are saved.');
    expect(markup).toContain('aria-pressed="true"');
    // Manual controls remain available.
    expect(markup).toContain('Add PSU');
    expect(markup).toContain('Garage LRS-350-12');
    // Scope/model preference controls are replaced while off.
    expect(markup).not.toContain('Automatic PSU model');
    expect(markup).not.toContain('Per-strip preferred models');
    // Schema persists the flag; legacy projects without it still parse and default to on.
    const roundTripped = projectSchema.parse(JSON.parse(JSON.stringify(off)));
    expect(roundTripped.assumptions.autoPsuEnabled).toBe(false);
    const legacy = projectSchema.parse(JSON.parse(JSON.stringify(project)));
    expect(legacy.assumptions.autoPsuEnabled).toBeUndefined();

    // Run editor: manual guidance and manual-only dropdown labels.
    const editor = renderToStaticMarkup(
      <RunInlineEditor project={off} run={off.runs[0]} libraries={libraries} unitSystem="imperial" defaultOpenSections={['assignment']} />,
    );
    expect(editor).toContain('Automatic PSUs are off — assign a power supply or distribution board manually');
    expect(editor).toContain('None — manual only');
    expect(editor).not.toContain('None — automatic grouping');
  });
});

describe('RunInlineEditor combined run chaining', () => {
  it('shows the eligible shared upstream selection in quick-edit wiring and names it in the collapsed wiring summary', () => {
    const { project, libraries } = fixture();
    const source = project.runs[0];
    const linked = {
      ...project.runs[1],
      powerFromRunId: source.id,
      dataFromRunId: source.id,
      controllerInstanceId: undefined,
      controllerPort: undefined,
      distroInstanceId: undefined,
    };
    const chainedProject = { ...project, runs: project.runs.map((run) => run.id === linked.id ? linked : run) };
    const open = renderToStaticMarkup(
      <RunInlineEditor
        quickEdit
        project={chainedProject}
        run={linked}
        libraries={libraries}
        unitSystem="imperial"
        defaultOpenSections={['wiring']}
      />,
    );
    expect(open).toContain(`id="chain-${linked.id}-both"`);
    expect(open).toContain(`<option value="${source.id}" selected="">${source.name}</option>`);
    expect(open.indexOf(`id="chain-${linked.id}-both"`)).toBeLessThan(open.indexOf('Manual power injection'));

    const collapsed = renderToStaticMarkup(
      <RunInlineEditor
        quickEdit
        project={chainedProject}
        run={linked}
        libraries={libraries}
        unitSystem="imperial"
      />,
    );
    expect(collapsed).toContain(`Power &amp; data from ${source.name}`);
  });
});
