import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createSeedLibraries } from '../../data/seedLibraries';
import { calculateProjectPlan } from '../../engine';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import { createAppStore } from '../../store/useAppStore';
import { calculationAssumptionsSchema, projectSchema, runSchema } from '../../types/schemas';
import type { Libraries, Project, Run } from '../../types/models';
import type { StorageRepository, UiPrefs } from '../../data/repository';
import { AutoControllerPreferences, RunControllerPreference } from '../controllers/AutoControllerPreferences';

const libraries = createSeedLibraries();
const DIG_QUAD = 'ctrl-quinled-dig-quad';
const PIXLITE4 = 'ctrl-advatek-pixlite-4-rugged';

class MemoryRepository implements StorageRepository {
  projects: Project[];
  libraries: Libraries = createSeedLibraries();
  prefs: UiPrefs = { theme: 'dark', unitSystem: 'imperial' };
  constructor(project?: Project) { this.projects = project ? [project] : []; }
  loadProjects(): Project[] { return structuredClone(this.projects); }
  saveProjects(projects: Project[]): void { this.projects = structuredClone(projects); }
  loadLibraries(): Libraries { return structuredClone(this.libraries); }
  saveLibraries(libraries: Libraries): void { this.libraries = structuredClone(libraries); }
  loadUiPrefs(): UiPrefs { return { ...this.prefs }; }
  saveUiPrefs(prefs: UiPrefs): void { this.prefs = { ...prefs }; }
}

function fixtureProject(assumptions: Partial<Project['assumptions']> = {}, runOverrides: Partial<Run>[] = [{}]): Project {
  const led = libraries.leds.find((candidate) => candidate.voltage === 12)!;
  return {
    id: 'project-1',
    schemaVersion: 1,
    name: 'Test',
    client: '',
    siteNotes: '',
    mainsVoltage: 120,
    breakerRatingAmps: 15,
    currency: 'USD',
    markupPercent: 0,
    laborHours: 0,
    laborRate: 0,
    taxPercent: 0,
    assumptions: { ...DEFAULT_ASSUMPTIONS, ...assumptions },
    controllers: [{ id: 'ctrl-1', controllerLibraryId: DIG_QUAD, label: 'Quad', protocol: 'Art-Net', ipAddress: '', startUniverse: 0 }],
    psus: [],
    distros: [],
    runs: runOverrides.map((overrides, index) => ({
      id: `run-${index + 1}`,
      projectId: 'project-1',
      name: `Run ${index + 1}`,
      ledProductId: led.id,
      inputMode: 'pixels',
      lengthMeters: 5,
      pixelCount: 100,
      brightnessCapPercent: 100,
      wattageMode: 'product_default',
      feedPosition: 'start',
      feedWireLengthMeters: 1,
      ...overrides,
    })),
    bomOverrides: {},
    customBomLines: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function renderPanel(project: Project) {
  const store = createAppStore(new MemoryRepository(project));
  const current = store.getState().projects[0];
  return renderToStaticMarkup(createElement(AutoControllerPreferences, {
    project: current,
    libraries,
    plan: calculateProjectPlan(current, libraries),
  }));
}

describe('AutoControllerPreferences panel', () => {
  it('offers only receivers for the preferred sender and current output mode', () => {
    const sender = 'ctrl-advatek-pixlite-t8-s-mk3';
    const normal = renderPanel(fixtureProject({ preferredControllerId: sender }));
    expect(normal).toContain('aria-label="Preferred receiver"');
    expect(normal).toContain('rcvr-advatek-pixlite-r1f-s');
    expect(normal).not.toContain('rcvr-advatek-pixlite-r4d-s');
    const expanded = renderPanel(fixtureProject({ preferredControllerId: sender, autoControllerExpandedMode: true }));
    expect(expanded).toContain('rcvr-advatek-pixlite-r4d-s');
    expect(expanded).not.toContain('rcvr-advatek-pixlite-r1f-s');
    expect(renderPanel(fixtureProject({ preferredControllerId: DIG_QUAD }))).not.toContain('Preferred receiver');
  });

  it('renders on/off and the three scope buttons pressed-state for legacy defaults', () => {
    const html = renderPanel(fixtureProject());
    expect(html).toContain('Automatic controller assignment');
    expect(html).toContain('aria-pressed="true"'); // On + Automatic pressed
    expect(html).toContain('Automatic</button>');
    expect(html).toContain('Project-wide');
    expect(html).toContain('Per LED strip');
    expect(html).toContain('first compatible controller');
  });

  it('offers both output modes and reflects the saved selection', () => {
    const defaults = renderPanel(fixtureProject());
    expect(defaults).toContain('<option value="daisyChain" selected="">Daisy chain strips when possible</option>');
    expect(defaults).toContain('<option value="onePerOutput">Assign each strip to its own output</option>');
    const separate = renderPanel(fixtureProject({ autoControllerPortMode: 'onePerOutput' }));
    expect(separate).toContain('<option value="onePerOutput" selected="">Assign each strip to its own output</option>');
  });

  it('off state replaces scope controls with manual guidance', () => {
    const html = renderPanel(fixtureProject({ autoControllerEnabled: false }));
    expect(html).toContain('Automatic controller assignment is off. Choose a controller and port for each strip manually.');
    expect(html).toContain('Your automatic settings are saved.');
    expect(html).not.toContain('Preferred controller');
  });

  it('shows the preferred controller dropdown in the default automatic scope', () => {
    // Discoverability: users must not need to switch scopes to find the preference that
    // drives automatic instance creation.
    const html = renderPanel(fixtureProject());
    expect(html).toContain('Preferred controller');
    expect(html).toContain('Any compatible controller');
    const withPreference = renderPanel(fixtureProject({ preferredControllerId: PIXLITE4 }));
    expect(withPreference).toContain('instances are added automatically as capacity is needed');
    expect(withPreference).toContain('+ Add Advatek PixLite 4 Rugged');
  });

  it('shows the expanded-mode auto-add option only when an active preferred model supports it', () => {
    const html = renderPanel(fixtureProject({ preferredControllerId: PIXLITE4 }));
    expect(html).toContain('Auto-add in expanded mode');
    expect(html).toContain('double the data outputs at half the per-port pixel capacity');
    const wled = renderPanel(fixtureProject());
    expect(wled).not.toContain('Auto-add in expanded mode');
    // Dig-Quad has no expanded mode — the option stays hidden for it.
    const digquad = renderPanel(fixtureProject({ preferredControllerId: DIG_QUAD }));
    expect(digquad).not.toContain('Auto-add in expanded mode');
  });

  it('project-wide scope shows the selected controller in the library picker', () => {
    const html = renderPanel(fixtureProject({ autoControllerScope: 'global', preferredControllerId: PIXLITE4 }));
    expect(html).toContain('Preferred controller');
    expect(html).toMatch(/aria-label="Preferred controller" aria-haspopup="listbox"[^>]*title="Advatek PixLite 4 Rugged/);
    expect(html).toContain('no silent fallback');
  });

  it('missing preferred instances explain automatic creation and offer early manual add', () => {
    const html = renderPanel(fixtureProject({ autoControllerScope: 'global', preferredControllerId: PIXLITE4 }));
    expect(html).toContain('+ Add Advatek PixLite 4 Rugged');
    expect(html).toContain('one is added automatically when a strip needs it');
  });

  it('per-run scope lists eligible roots and hides manually wired runs', () => {
    const html = renderPanel(fixtureProject({ autoControllerScope: 'perRun' }, [{}, { controllerInstanceId: 'ctrl-1', controllerPort: 1 }]));
    expect(html).toContain('Preferred controller for Run 1');
    expect(html).not.toContain('Preferred controller for Run 2'); // manually wired — not listed
    expect(html).toContain('model preference, not a wiring assignment');
  });

  it('per-run preference on manually wired runs does not generate an add button', () => {
    // The only run preferring PixLite 4 is manually wired (not eligible) — no missing-instance prompt.
    const html = renderPanel(fixtureProject({ autoControllerScope: 'perRun' }, [
      { controllerInstanceId: 'ctrl-1', controllerPort: 1, preferredControllerId: PIXLITE4 },
      {},
    ]));
    expect(html).not.toContain('+ Add Advatek PixLite 4 Rugged');
  });

  it('per-run list resolves the assigned instance and port', () => {
    const html = renderPanel(fixtureProject({ autoControllerScope: 'perRun' }, [{ preferredControllerId: DIG_QUAD }]));
    expect(html).toContain('Quad P1');
  });
});

describe('RunControllerPreference in run editors', () => {
  const baseProject = fixtureProject();
  const run = baseProject.runs[0];

  it('per-run scope renders an editable picker for eligible roots', () => {
    const p = fixtureProject({ autoControllerScope: 'perRun' });
    const html = renderToStaticMarkup(createElement(RunControllerPreference, {
      project: p, libraries, run: p.runs[0], onChange: () => {},
    }));
    expect(html).toContain('aria-haspopup="listbox"');
    expect(html).toContain('Any compatible controller');
  });

  it('project-wide scope shows inherited model read-only', () => {
    const p = fixtureProject({ autoControllerScope: 'global', preferredControllerId: PIXLITE4 });
    const html = renderToStaticMarkup(createElement(RunControllerPreference, {
      project: p, libraries, run: p.runs[0],
    }));
    expect(html).not.toContain('aria-haspopup="listbox"');
    expect(html).toContain('Project-wide scope');
    expect(html).toContain('Advatek PixLite 4 Rugged');
  });

  it('off state shows manual guidance and preserves saved preference note', () => {
    const p = fixtureProject({ autoControllerEnabled: false }, [{ preferredControllerId: DIG_QUAD }]);
    const html = renderToStaticMarkup(createElement(RunControllerPreference, {
      project: p, libraries, run: p.runs[0],
    }));
    expect(html).toContain('Automatic controller assignment is off');
    expect(html).toContain('your saved preference is kept');
  });

  it('manual instance with no port renders as manual, not automatic', () => {
    const html = renderToStaticMarkup(createElement(RunControllerPreference, {
      project: baseProject, libraries, run: { ...run, controllerInstanceId: 'ctrl-1' },
    }));
    expect(html).toContain('Manually assigned to a controller (no port chosen)');
  });

  it('chained and disconnected runs explain themselves', () => {
    const chained = renderToStaticMarkup(createElement(RunControllerPreference, {
      project: baseProject, libraries, run: { ...run, dataFromRunId: 'other' }, chained: true,
    }));
    expect(chained).toContain('Chained strips follow their root');
    const disconnected = renderToStaticMarkup(createElement(RunControllerPreference, {
      project: baseProject, libraries, run: { ...run, dataDisconnected: true },
    }));
    expect(disconnected).toContain('Data disconnected');
  });

  it('missing preferred model in project-wide scope never claims automatic best-fit', () => {
    expect(run.id).toBe('run-1'); // fixture sanity
    const p = fixtureProject({ autoControllerScope: 'global', preferredControllerId: 'ctrl-does-not-exist' });
    const html = renderToStaticMarkup(createElement(RunControllerPreference, {
      project: p, libraries, run: p.runs[0],
    }));
    expect(html).toContain('missing controller model');
    expect(html).not.toContain('automatic best-fit');
    expect(html).not.toContain('any compatible controller');
  });
});

describe('schema round-trip', () => {
  it('persists autoController fields on assumptions and runs', () => {
    const assumptions = calculationAssumptionsSchema.parse({
      ...DEFAULT_ASSUMPTIONS,
      autoControllerEnabled: false,
      autoControllerScope: 'perRun',
      preferredControllerId: DIG_QUAD,
    });
    expect(assumptions.autoControllerEnabled).toBe(false);
    expect(assumptions.autoControllerScope).toBe('perRun');
    expect(assumptions.preferredControllerId).toBe(DIG_QUAD);
    const parsed = runSchema.parse({
      id: 'r', projectId: 'p', name: 'R', ledProductId: 'l', inputMode: 'pixels', lengthMeters: 1,
      pixelCount: 10, brightnessCapPercent: 100, wattageMode: 'product_default', feedPosition: 'start',
      feedWireLengthMeters: 1, preferredControllerId: PIXLITE4,
    });
    expect(parsed.preferredControllerId).toBe(PIXLITE4);
  });

  it('legacy projects without the fields parse with automatic assignment on', () => {
    const legacy = calculationAssumptionsSchema.parse({ ...DEFAULT_ASSUMPTIONS });
    expect(legacy.autoControllerEnabled).toBeUndefined();
    expect(legacy.autoControllerScope).toBeUndefined();
    expect(legacy.preferredControllerId).toBeUndefined();
  });

  it('keeps the separate-output policy after reloading project JSON', () => {
    const project = fixtureProject({ autoControllerPortMode: 'onePerOutput' }, [{}, {}]);
    const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
    expect(saved.assumptions.autoControllerPortMode).toBe('onePerOutput');
    expect(calculateProjectPlan(saved, libraries).dataPlan.assignments.map(({ port }) => port)).toEqual([1, 2]);
  });
});
