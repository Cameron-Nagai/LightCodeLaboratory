import { describe, expect, it } from 'vitest';
import type { Libraries, Project } from '../../types/models';
import type { StorageRepository, UiPrefs } from '../../data/repository';
import { createSeedLibraries } from '../../data/seedLibraries';
import { createAppStore } from '../useAppStore';

class MemoryRepository implements StorageRepository {
  projects: Project[] = [];
  libraries: Libraries = createSeedLibraries();
  prefs: UiPrefs = { theme: 'dark', unitSystem: 'imperial' };
  projectSaves = 0;
  librarySaves = 0;
  prefSaves = 0;
  loadProjects(): Project[] { return structuredClone(this.projects); }
  saveProjects(projects: Project[]): void { this.projectSaves += 1; this.projects = structuredClone(projects); }
  loadLibraries(): Libraries { return structuredClone(this.libraries); }
  saveLibraries(libraries: Libraries): void { this.librarySaves += 1; this.libraries = structuredClone(libraries); }
  loadUiPrefs(): UiPrefs { return { ...this.prefs }; }
  saveUiPrefs(prefs: UiPrefs): void { this.prefSaves += 1; this.prefs = { ...prefs }; }
}

describe('useAppStore', () => {
  it('creates projects, adds and updates runs, and autosaves mutations', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject({ name: 'Test' });
    const runId = store.getState().addRun(projectId, { name: 'Front Eave', pixelCount: 100, inputMode: 'pixels' });
    store.getState().updateRun(projectId, runId, { brightnessCapPercent: 80 });
    const project = store.getState().projects.find((candidate) => candidate.id === projectId);
    expect(project?.runs).toHaveLength(1);
    expect(project?.runs[0]).toMatchObject({ id: runId, name: 'Front Eave', brightnessCapPercent: 80, projectId });
    expect(repository.projectSaves).toBeGreaterThan(0);
    expect(repository.projects[0].runs).toHaveLength(1);
  });

  it('loads the example project and exports/imports valid project JSON', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().loadExampleProject();
    const exported = store.getState().exportProjectJson(projectId);
    expect(exported).toContain('House Roofline Holiday');
    const result = store.getState().importProjectJson(exported ?? '');
    expect(result.success).toBe(true);
    expect(store.getState().projects).toHaveLength(1);
    expect(store.getState().projects[0].runs).toHaveLength(3);
  });

  it('reorders runs, persists the new order, and no-ops invalid moves', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject();
    const firstId = store.getState().addRun(projectId, { name: 'First' });
    const secondId = store.getState().addRun(projectId, { name: 'Second' });
    const thirdId = store.getState().addRun(projectId, { name: 'Third' });

    store.getState().reorderRuns(projectId, 0, 2);
    expect(store.getState().projects[0].runs.map((run) => run.id)).toEqual([secondId, thirdId, firstId]);
    expect(repository.projects[0].runs.map((run) => run.id)).toEqual([secondId, thirdId, firstId]);

    const savesBeforeInvalidMoves = repository.projectSaves;
    store.getState().reorderRuns(projectId, 0, 0);
    store.getState().reorderRuns(projectId, -1, 1);
    store.getState().reorderRuns(projectId, 0, 3);
    store.getState().reorderRuns('missing-project', 0, 1);
    expect(store.getState().projects[0].runs.map((run) => run.id)).toEqual([secondId, thirdId, firstId]);
    expect(repository.projectSaves).toBe(savesBeforeInvalidMoves);
  });

  it('duplicates and bulk-updates runs without changing their ids', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject();
    const firstId = store.getState().addRun(projectId, { name: 'A' });
    const copyId = store.getState().duplicateRun(projectId, firstId);
    store.getState().bulkUpdateRuns(projectId, [firstId, copyId ?? ''], { brightnessCapPercent: 60 });
    const runs = store.getState().projects[0].runs;
    expect(runs).toHaveLength(2);
    expect(copyId).toBeTruthy();
    expect(store.getState().selectedRunId).toBe(copyId);
    expect(runs.map((run) => run.brightnessCapPercent)).toEqual([60, 60]);
  });

  it('manages controller instances and clears their run assignments on delete', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject();
    const runId = store.getState().addRun(projectId);
    const controllerId = store.getState().addProjectController(projectId, { label: 'Main' });
    store.getState().updateRun(projectId, runId, { controllerInstanceId: controllerId, controllerPort: 1 });
    store.getState().deleteProjectController(projectId, controllerId);
    const project = store.getState().projects[0];
    expect(project.controllers).toHaveLength(0);
    expect(project.runs[0].controllerInstanceId).toBeUndefined();
    expect(project.runs[0].controllerPort).toBeUndefined();
  });

  it('manages distro instances and clears their run assignments on delete', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject();
    const runId = store.getState().addRun(projectId);
    const distroId = store.getState().addProjectDistro(projectId, { label: 'Main Board' });
    const psuId = store.getState().libraries.powerSupplies[0]?.id;

    expect(store.getState().projects[0].distros).toHaveLength(1);
    expect(store.getState().projects[0].distros[0].distroLibraryId).toBe(store.getState().libraries.distros[0]?.id);

    store.getState().updateProjectDistro(projectId, distroId, { label: 'Renamed', psuProductId: psuId });
    expect(store.getState().projects[0].distros[0]).toMatchObject({ id: distroId, label: 'Renamed', psuProductId: psuId });

    const controllerId = store.getState().addProjectController(projectId, { powerDistroInstanceId: distroId });
    store.getState().updateRun(projectId, runId, { distroInstanceId: distroId });
    store.getState().deleteProjectDistro(projectId, distroId);
    const project = store.getState().projects[0];
    expect(project.distros).toHaveLength(0);
    expect(project.runs[0].distroInstanceId).toBeUndefined();
    expect(project.controllers.find((controller) => controller.id === controllerId)?.powerDistroInstanceId).toBeUndefined();
  });

  it('manages PSU instances and clears run and distro references on delete', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject();
    const runId = store.getState().addRun(projectId);
    const distroId = store.getState().addProjectDistro(projectId);
    const psuId = store.getState().addProjectPsu(projectId, { label: 'Bench Supply' });

    expect(store.getState().projects[0].psus).toHaveLength(1);
    expect(store.getState().projects[0].psus[0].psuProductId).toBe(store.getState().libraries.powerSupplies[0]?.id);

    const productId = store.getState().libraries.powerSupplies[1]?.id ?? store.getState().libraries.powerSupplies[0]?.id;
    store.getState().updateProjectPsu(projectId, psuId, { label: 'Renamed', psuProductId: productId });
    expect(store.getState().projects[0].psus[0]).toMatchObject({ id: psuId, label: 'Renamed', psuProductId: productId });

    const controllerId = store.getState().addProjectController(projectId, { powerPsuInstanceId: psuId });
    store.getState().updateRun(projectId, runId, { psuInstanceId: psuId });
    store.getState().updateProjectDistro(projectId, distroId, { psuInstanceId: psuId });
    store.getState().deleteProjectPsu(projectId, psuId);
    const project = store.getState().projects[0];
    expect(project.psus).toHaveLength(0);
    expect(project.runs[0].psuInstanceId).toBeUndefined();
    expect(project.distros[0].psuInstanceId).toBeUndefined();
    expect(project.controllers.find((controller) => controller.id === controllerId)?.powerPsuInstanceId).toBeUndefined();
  });

  it('upserts and deletes distro library products', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const customDistro = { ...store.getState().libraries.distros[0], id: 'custom-distro', name: 'Custom Distro', isCustom: true };
    store.getState().upsertDistro(customDistro);
    expect(store.getState().libraries.distros.some((distro) => distro.id === 'custom-distro')).toBe(true);
    store.getState().upsertDistro({ ...customDistro, outputCount: 24 });
    expect(store.getState().libraries.distros.find((distro) => distro.id === 'custom-distro')?.outputCount).toBe(24);
    store.getState().deleteDistro('custom-distro');
    expect(store.getState().libraries.distros.some((distro) => distro.id === 'custom-distro')).toBe(false);
  });

  it('manages BOM overrides and custom lines', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const projectId = store.getState().createProject();
    store.getState().setBomOverride(projectId, 'wire:18', { quantity: 10, unitPrice: 2 });
    const customId = store.getState().addCustomBomLine(projectId, { item: 'Lift rental', quantity: 1, unitPrice: 300 });
    store.getState().updateCustomBomLine(projectId, customId, { quantity: 2 });
    let project = store.getState().projects[0];
    expect(project.bomOverrides['wire:18']).toMatchObject({ quantity: 10, unitPrice: 2 });
    expect(project.customBomLines[0]).toMatchObject({ item: 'Lift rental', quantity: 2 });
    store.getState().clearBomOverride(projectId, 'wire:18');
    store.getState().deleteCustomBomLine(projectId, customId);
    project = store.getState().projects[0];
    expect(project.bomOverrides['wire:18']).toBeUndefined();
    expect(project.customBomLines).toHaveLength(0);
  });

  it('upserts and deletes library products, persists libraries, and resets defaults', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    const customLed = { ...store.getState().libraries.leds[0], id: 'custom-led', name: 'Custom', isCustom: true };
    store.getState().upsertLed(customLed);
    expect(store.getState().libraries.leds.some((led) => led.id === 'custom-led')).toBe(true);
    expect(repository.librarySaves).toBeGreaterThan(0);
    store.getState().deleteLed('custom-led');
    expect(store.getState().libraries.leds.some((led) => led.id === 'custom-led')).toBe(false);
    store.getState().resetLibrariesToDefaults();
    expect(store.getState().libraries).toEqual(createSeedLibraries());
  });

  it('stores UI preferences and active tab state', () => {
    const repository = new MemoryRepository();
    const store = createAppStore(repository);
    expect(store.getState().activeTab).toBe('setup');
    store.getState().setActiveTab('data');
    expect(store.getState().activeTab).toBe('data');
    store.getState().setTheme('light');
    store.getState().setUnitSystem('metric');
    store.getState().setActiveTab('bom');
    expect(store.getState().theme).toBe('light');
    expect(store.getState().unitSystem).toBe('metric');
    expect(store.getState().activeTab).toBe('bom');
    expect(repository.prefs).toMatchObject({ theme: 'light', unitSystem: 'metric' });
  });
});
