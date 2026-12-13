import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { calculateProjectPlan } from '../../engine';
import { createExampleProject } from '../../data/exampleProject';
import { createSeedLibraries } from '../../data/seedLibraries';
import { buildNewRunInput } from '../runs/runDefaults';
import { RunCard } from '../runs/RunCard';
import { RunInlineEditor } from '../runs/RunInlineEditor';
import { ProjectSetupView } from '../views/ProjectSetupView';

function fixture() {
  const project = createExampleProject();
  const libraries = createSeedLibraries();
  return { project, libraries, plan: calculateProjectPlan(project, libraries) };
}

describe('buildNewRunInput', () => {
  it('returns default parameters when project.runs is empty', () => {
    const { project, libraries } = fixture();
    const emptyProject = { ...project, runs: [] };
    expect(buildNewRunInput(emptyProject, libraries)).toEqual({
      name: 'Run 1',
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
    expect(input.name).toBe(`Run ${project.runs.length + 1}`);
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
      expect(input.name).toBe(`Run ${project.runs.length + 1}`);
      expect(input.ledProductId).toBe(last.ledProductId);
      expect(input.feedPosition).toBe(last.feedPosition);
      expect(input.inputMode).toBe(last.inputMode);
    }
  });
});

describe('ProjectSetupView inline run editing', () => {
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
    for (const title of ['General &amp; Product', 'LED Spec &amp; Sizing', 'Power &amp; Brightness', 'Wiring &amp; Injection', 'Controller &amp; Power']) {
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
        onSelect={() => undefined}
        onDragStart={() => undefined}
        onDragOver={() => undefined}
        onDrop={() => undefined}
        onDragEnd={() => undefined}
        onQuickAddController={() => undefined}
      />,
    );
  }

  it('renders stat tiles, actions, and parameter sections when expanded', () => {
    const markup = renderCard(true);
    for (const text of ['Pixels', 'Length', 'Watts', 'Pix/m', 'Amps', 'Voltage', 'Duplicate', 'Delete', 'General &amp; Product', 'LED Spec &amp; Sizing', 'Power &amp; Brightness', 'Wiring &amp; Injection', 'Controller &amp; Power']) {
      expect(markup).toContain(text);
    }
    expect(markup).not.toContain('channels');
    expect(markup).toContain('aria-label="Collapse details for ');
    // The five parameter sections themselves start minimized inside the expanded card.
    expect(markup.match(/aria-expanded="false"/g)).toHaveLength(5);
  });

  it('renders only the header summary when collapsed', () => {
    const markup = renderCard(false);
    expect(markup).toContain('px/m');
    expect(markup).not.toContain('<dl');
    expect(markup).toContain('aria-label="Duplicate ');
    expect(markup).not.toContain('General &amp; Product');
    expect(markup).toContain('aria-label="Expand details for ');
  });
});

describe('RunInlineEditor', () => {
  it('renders all parameter inputs when every section is opened by default', () => {
    const { project, libraries } = fixture();
    const run = project.runs[0];
    const markup = renderToStaticMarkup(
      <RunInlineEditor
        project={project}
        run={run}
        libraries={libraries}
        unitSystem="imperial"
        defaultOpenSections={['general', 'spec', 'power', 'wiring', 'assignment']}
      />,
    );
    for (const text of [
      'Run name',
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
      'Manual wire gauge override (AWG, blank = Auto)',
      'Injection mode',
      'Controller &amp; port',
      'Power supply (direct feed)',
      'Power distro (feeds this run)',
      'Preferred PSU override',
      'Manual PSU group ID',
    ]) {
      expect(markup).toContain(text);
    }
    expect(markup).toContain('value="48"');
    expect(markup).toContain('Product default');
    expect(markup).toContain('Pixel wattage preset');
    expect(markup).toContain('Custom W/pixel');
    expect(markup).toContain('Inherit project default');
    expect(markup).toContain('Auto voltage drop');
    expect(markup).toContain('Common pixel rule');
    expect(markup).toContain('Custom interval');
    expect(markup.match(/aria-expanded="true"/g)).toHaveLength(5);
  });
});
