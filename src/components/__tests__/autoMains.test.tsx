import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createSeedLibraries } from '../../data/seedLibraries';
import { DEFAULT_ASSUMPTIONS } from '../../engine/constants';
import { createAppStore } from '../../store/useAppStore';
import type { Libraries, Project } from '../../types/models';
import type { StorageRepository, UiPrefs } from '../../data/repository';
import { AutoMainsPreferences } from '../MainsSettings';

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

function fixtureProject(assumptions: Partial<Project['assumptions']> = {}): Project {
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
    controllers: [],
    psus: [],
    distros: [],
    runs: [],
    bomOverrides: {},
    customBomLines: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function renderPanel(project: Project) {
  const store = createAppStore(new MemoryRepository(project));
  return renderToStaticMarkup(createElement(AutoMainsPreferences, { project: store.getState().projects[0] }));
}

describe('AutoMainsPreferences panel', () => {
  it('renders the toggle with Off pressed for legacy defaults and hides the preferred specs', () => {
    const html = renderPanel(fixtureProject());
    expect(html).toContain('Automatic AC mains');
    expect(html).toContain('Turn on to add circuits automatically as loads grow.');
    expect(html).not.toContain('Preferred voltage');
  });

  it('shows the preferred voltage and breaker selects when enabled', () => {
    const html = renderPanel(fixtureProject({ autoMainsEnabled: true }));
    expect(html).toContain('Automatic AC mains');
    expect(html).toContain('Preferred voltage');
    expect(html).toContain('Preferred breaker');
    expect(html).toContain('new circuits are added at the preferred specs');
    // Defaults follow the project legacy fields.
    expect(html).toContain('<option value="120" selected="">120 V</option>');
    expect(html).toContain('<option value="15" selected="">15 A</option>');
  });

  it('reflects saved preferred specs in the selects', () => {
    const html = renderPanel(fixtureProject({ autoMainsEnabled: true, autoMainsVoltage: 240, autoMainsBreakerAmps: 20 }));
    expect(html).toContain('<option value="240" selected="">240 V</option>');
    expect(html).toContain('<option value="20" selected="">20 A</option>');
  });
});
